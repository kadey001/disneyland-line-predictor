"""Feature engineering shared by training and the batch prediction job.

Implements the design doc's feature table (docs/crowdsourced-wait-times-design.md
section 9.3): cyclical time-of-day, day-of-week, holiday flags + cyclical
day-of-year, school-break windows, daily crowd index, recent trend, and the
current posted wait as the persistence anchor.
"""

from __future__ import annotations

import numpy as np
import pandas as pd
import holidays as holidays_lib

PACIFIC_TZ = "America/Los_Angeles"

# Park-open window used to grid observations and score days. DCA hours vary;
# this brackets them so before-open zeros don't poison the model.
OPEN_HOUR = 8
CLOSE_HOUR = 23

GRID_MINUTES = 15

# Prediction lookaheads, in minutes. 0 is trained on but excluded from
# baseline comparisons (persistence is exact there by construction).
HORIZONS_MIN = [30, 60, 120, 240]

_US_HOLIDAYS = holidays_lib.UnitedStates(subdiv="CA", years=range(2018, 2032))


def is_holiday(dates: pd.Series) -> pd.Series:
    return dates.map(lambda d: d in _US_HOLIDAYS)


def is_school_break(dates: pd.Series) -> pd.Series:
    """Approximate SoCal school-break windows: summer, winter, spring,
    Thanksgiving week. Coarse on purpose — the crowd-index model only needs
    the broad shape."""

    def check(d) -> bool:
        m, day = d.month, d.day
        if m in (6, 7) or (m == 8 and day <= 15):  # summer
            return True
        if (m == 12 and day >= 15) or (m == 1 and day <= 7):  # winter
            return True
        if m == 3 and 25 <= day or m == 4 and day <= 15:  # spring (approx)
            return True
        if m == 11 and 22 <= day <= 30:  # Thanksgiving week
            return True
        return False

    return dates.map(check)


def calendar_features(dates: pd.Series) -> pd.DataFrame:
    """Per-day features for the crowd-index model. `dates` holds datetime.date."""
    dt = pd.to_datetime(dates)
    doy = dt.dt.dayofyear
    return pd.DataFrame(
        {
            "day_of_week": dt.dt.dayofweek,
            "doy_sin": np.sin(2 * np.pi * doy / 365.25),
            "doy_cos": np.cos(2 * np.pi * doy / 365.25),
            "is_holiday": is_holiday(dates).astype(int),
            "is_school_break": is_school_break(dates).astype(int),
        }
    )


def build_grid(df: pd.DataFrame) -> pd.DataFrame:
    """Regularize raw observations onto a 15-min grid per ride within park
    hours. `df` needs columns: ride_id, observed_at (tz-aware), wait_min.
    Returns ride_id, slot (tz-naive local), wait_min."""
    local = df.copy()
    local["observed_at"] = local["observed_at"].dt.tz_convert(PACIFIC_TZ).dt.tz_localize(None)
    local = local[
        (local["observed_at"].dt.hour >= OPEN_HOUR)
        & (local["observed_at"].dt.hour < CLOSE_HOUR)
    ]
    local["slot"] = local["observed_at"].dt.floor(f"{GRID_MINUTES}min")
    grid = (
        local.groupby(["ride_id", "slot"], as_index=False)["wait_min"]
        .mean()
        .sort_values(["ride_id", "slot"])
    )
    return grid


def daily_crowd_aggregate(grid: pd.DataFrame) -> pd.DataFrame:
    """Stage-1 target: per-day median posted wait across rides during core
    hours (10:00-20:00) — the park-busyness proxy from section 9.2."""
    core = grid[(grid["slot"].dt.hour >= 10) & (grid["slot"].dt.hour < 20)].copy()
    core["date"] = core["slot"].dt.date
    return core.groupby("date", as_index=False)["wait_min"].median().rename(
        columns={"wait_min": "daily_median_wait"}
    )


def intraday_rows(grid: pd.DataFrame, horizons: list[int]) -> pd.DataFrame:
    """Build (t0, horizon) supervised rows per ride. Features are frozen at
    t0 (posted wait, 60-min trend); the target is the posted wait at
    t0 + horizon. Rows where the target slot is missing are dropped."""
    frames = []
    for ride_id, g in grid.groupby("ride_id"):
        g = g.set_index("slot").sort_index()
        # Reindex to a contiguous grid within each day so shift() is time-true.
        full_idx = pd.date_range(g.index.min(), g.index.max(), freq=f"{GRID_MINUTES}min")
        wait = g["wait_min"].reindex(full_idx)
        steps_per_hour = 60 // GRID_MINUTES
        trend = wait - wait.shift(steps_per_hour)  # 60-min slope
        for h in horizons:
            steps = h // GRID_MINUTES
            target = wait.shift(-steps)
            f = pd.DataFrame(
                {
                    "ride_id": ride_id,
                    "t0": full_idx,
                    "target_time": full_idx + pd.Timedelta(minutes=h),
                    "horizon_min": h,
                    "posted_now": wait.values,
                    "trend_60m": trend.values,
                    "target_wait": target.values,
                }
            )
            frames.append(f)
    rows = pd.concat(frames, ignore_index=True)
    rows = rows.dropna(subset=["posted_now", "target_wait"])
    # Keep targets inside park hours (shift can cross the close boundary).
    rows = rows[
        (rows["target_time"].dt.hour >= OPEN_HOUR)
        & (rows["target_time"].dt.hour < CLOSE_HOUR)
    ]
    rows["trend_60m"] = rows["trend_60m"].fillna(0.0)
    return rows


def attach_intraday_features(rows: pd.DataFrame, crowd_index: pd.Series) -> pd.DataFrame:
    """Add calendar/time features and the (predicted) crowd index. `crowd_index`
    is indexed by date; days without an index get the median (5.0)."""
    out = rows.copy()
    tt = out["target_time"]
    minutes_since_open = (tt.dt.hour - OPEN_HOUR) * 60 + tt.dt.minute
    tod_frac = minutes_since_open / ((CLOSE_HOUR - OPEN_HOUR) * 60)
    out["minutes_since_open"] = minutes_since_open
    out["tod_sin"] = np.sin(2 * np.pi * tod_frac)
    out["tod_cos"] = np.cos(2 * np.pi * tod_frac)
    out["day_of_week"] = tt.dt.dayofweek
    dates = tt.dt.date
    out["is_holiday"] = is_holiday(dates).astype(int)
    out["is_school_break"] = is_school_break(dates).astype(int)
    out["crowd_index"] = dates.map(crowd_index).fillna(5.0)
    out["ride_id"] = out["ride_id"].astype("category")
    return out


INTRADAY_FEATURES = [
    "ride_id",
    "horizon_min",
    "posted_now",
    "trend_60m",
    "minutes_since_open",
    "tod_sin",
    "tod_cos",
    "day_of_week",
    "is_holiday",
    "is_school_break",
    "crowd_index",
]
