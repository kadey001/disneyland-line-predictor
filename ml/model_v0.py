"""v0 Disneyland baseline: a per-ride day-tier x time-of-day quantile
climatology. With only ~8 weeks of dense data a full GBM would overfit, so v0
is an interpretable "typical wait curve per day type" — the honest model the
data currently supports. It emits P25/P50/P75 to match the ride_prediction
schema and is horizon-independent (predicts the wait *at* a target time), which
is exactly the "predicted wait ahead / best time to ride" shape.

Thin cells partial-pool up a fallback hierarchy (design doc section 9.5):
  (ride, day_tier, tod)  ->  (ride, weekend?, tod)  ->  (ride, tod)
"""

from __future__ import annotations

import numpy as np
import pandas as pd

from features import GRID_MINUTES, OPEN_HOUR, CLOSE_HOUR

TOD_BUCKET_MIN = 30      # time-of-day resolution
MIN_CELL = 5            # samples below which we back off to a coarser table
QUANTS = {"p25": 0.25, "p50": 0.50, "p75": 0.75}


def day_tier(weekday: pd.Series) -> pd.Series:
    """Mon-Thu / Fri / Sat / Sun — the coarsest split that still separates the
    days that actually behave differently at a SoCal park."""
    return np.select([weekday <= 3, weekday == 4, weekday == 5], [0, 1, 2], default=3)


def _key_cols(local: pd.Series) -> pd.DataFrame:
    minutes_since_open = (local.dt.hour - OPEN_HOUR) * 60 + local.dt.minute
    return pd.DataFrame({
        "day_tier": day_tier(local.dt.dayofweek),
        "weekend": (local.dt.dayofweek >= 5).astype(int),
        "tod": (minutes_since_open // TOD_BUCKET_MIN).astype(int),
    })


def _quantile_table(df: pd.DataFrame, keys: list[str]) -> pd.DataFrame:
    g = df.groupby(["ride_id"] + keys)["wait_min"]
    out = g.quantile(list(QUANTS.values())).unstack()
    out.columns = list(QUANTS.keys())
    out["n"] = g.size()
    return out.reset_index()


class V0Climatology:
    def __init__(self) -> None:
        self.full: pd.DataFrame | None = None       # ride, day_tier, tod
        self.by_weekend: pd.DataFrame | None = None  # ride, weekend, tod
        self.by_tod: pd.DataFrame | None = None      # ride, tod
        self.ride_median: pd.DataFrame | None = None  # ride
        self.global_median: float = 0.0             # backstop for unseen rides

    def fit(self, grid: pd.DataFrame) -> "V0Climatology":
        """`grid` needs ride_id, slot (tz-naive local), wait_min."""
        df = grid.copy()
        keys = _key_cols(df["slot"])
        df = pd.concat([df, keys], axis=1)
        self.full = _quantile_table(df, ["day_tier", "tod"])
        self.by_weekend = _quantile_table(df, ["weekend", "tod"]).rename(
            columns={q: f"{q}_w" for q in list(QUANTS) + ["n"]})
        self.by_tod = _quantile_table(df, ["tod"]).rename(
            columns={q: f"{q}_t" for q in list(QUANTS) + ["n"]})
        self.ride_median = df.groupby("ride_id")["wait_min"].median().rename("p50_r").reset_index()
        self.global_median = float(df["wait_min"].median())
        return self

    def predict(self, ride_id: pd.Series, local_time: pd.Series) -> pd.DataFrame:
        """Hierarchical lookup; returns p25/p50/p75 aligned to the inputs."""
        base = _key_cols(local_time)
        base["ride_id"] = ride_id.to_numpy()
        base["_i"] = np.arange(len(base))

        m = base.merge(self.full, on=["ride_id", "day_tier", "tod"], how="left")
        m = m.merge(self.by_weekend, on=["ride_id", "weekend", "tod"], how="left")
        m = m.merge(self.by_tod, on=["ride_id", "tod"], how="left")
        m = m.merge(self.ride_median, on="ride_id", how="left")

        out = {}
        for q in QUANTS:
            # full cell if dense enough, else weekend table, else tod table, else ride median
            val = m[q].where(m["n"] >= MIN_CELL)
            val = val.fillna(m[f"{q}_w"].where(m["n_w"] >= MIN_CELL))
            val = val.fillna(m[f"{q}_t"])
            val = val.fillna(m["p50_r"])
            val = val.fillna(self.global_median)  # ride absent from this training window
            out[q] = np.maximum(val.to_numpy(), 0)
        res = pd.DataFrame(out)
        # enforce monotone quantiles
        res["p25"] = np.minimum(res["p25"], res["p50"])
        res["p75"] = np.maximum(res["p75"], res["p50"])
        return res
