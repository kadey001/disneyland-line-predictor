"""Phase 0 batch prediction job: read recent posted waits from
ride_data_history, run the trained quantile GBMs, and upsert forward forecasts
into ride_prediction for wait-times-api to serve (design doc section 12).

Two model bundles are served:
  - DCA: trained on the historical CSV (artifacts/dca), 6 rides.
  - DL : trained on our own live collection (artifacts/dl), 11 rides — Plan 2.

Run on a schedule (e.g. every 15 min alongside /collect):
    DATABASE_URL=... .venv/Scripts/python predict.py [--dry-run]

--dry-run prints what would be written and needs no database.
inflated_flag / drop_soon_score are Phase 2/3 outputs, written as false / 0.
"""

from __future__ import annotations

import argparse
import json
import os
import sys
from dataclasses import dataclass
from datetime import datetime, timedelta
from pathlib import Path
from zoneinfo import ZoneInfo

import lightgbm as lgb
import numpy as np
import pandas as pd

from features import CLOSE_HOUR, HORIZONS_MIN, INTRADAY_FEATURES, OPEN_HOUR, GRID_MINUTES, calendar_features, is_holiday, is_school_break
from live_data import DL_RIDES
from rides import CSV_NAME_TO_RIDE_ID, DCA_PARK_ID

PACIFIC = ZoneInfo("America/Los_Angeles")
UTC = ZoneInfo("UTC")
DL_PARK_ID = "7340550b-c14d-4def-80bb-acdb51d49a66"
ARTIFACTS = Path(__file__).parent / "artifacts"

# The collector writes at least every ~5 min while a ride is open, so a newest
# reading older than this means the feed stalled for that ride; forecasting off
# it would anchor "posted now" on a stale number.
MAX_READING_AGE = timedelta(minutes=30)


@dataclass
class Bundle:
    name: str
    art_dir: str
    park_id: str
    ride_ids: list[str]


BUNDLES = [
    Bundle("DCA", "dca", DCA_PARK_ID, list(CSV_NAME_TO_RIDE_ID.values())),
    Bundle("DL", "dl", DL_PARK_ID, list(DL_RIDES.values())),
]


def load_bundle(art_dir: str):
    d = ARTIFACTS / art_dir
    meta = json.loads((d / "metadata.json").read_text())
    models = {q: lgb.Booster(model_file=str(d / f"intraday_{q}.txt")) for q in ("p25", "p50", "p75")}
    crowd = lgb.Booster(model_file=str(d / "crowd_index.txt"))
    dist = np.load(d / "crowd_index_train_dist.npy")
    return meta, models, crowd, dist


def connect():
    url = os.environ.get("DATABASE_URL")
    if not url:
        sys.exit("DATABASE_URL is required (or pass --dry-run)")
    import pg8000.native
    from urllib.parse import urlparse, unquote
    p = urlparse(url)
    return pg8000.native.Connection(
        user=unquote(p.username or ""), password=unquote(p.password or ""),
        host=p.hostname, port=p.port or 5432, database=p.path.lstrip("/"),
    )


def recent_waits(db, ride_ids: list[str]) -> pd.DataFrame:
    # All statuses, not just OPERATING: usable_waits() needs each ride's newest
    # status to tell "open now" from "closed since its last open reading".
    rows = db.run(
        """
        SELECT ride_id, last_updated, standby_wait_time, status
        FROM ride_data_history
        WHERE ride_id = ANY(:ids)
          AND last_updated > NOW() - INTERVAL '2 hours'
        ORDER BY ride_id, last_updated
        """,
        ids=ride_ids,
    )
    return pd.DataFrame(rows, columns=["ride_id", "last_updated", "standby_wait_time", "status"])


def usable_waits(waits: pd.DataFrame, now_utc: datetime) -> pd.DataFrame:
    """Keep the OPERATING, non-null readings of rides that are open *now* with a
    fresh reading. A ride whose newest row is closed/down, or whose newest
    reading is older than MAX_READING_AGE, gets no forecast this tick rather
    than one anchored on an out-of-date posted wait. last_updated is UTC (naive
    from the DB's timestamp column, tz-aware from the API)."""
    if waits.empty:
        return waits
    w = waits.copy()
    w["last_updated"] = pd.to_datetime(w["last_updated"], utc=True)
    w = w.sort_values(["ride_id", "last_updated"])
    newest = w.groupby("ride_id").tail(1)
    ok = newest[
        (newest["status"] == "OPERATING")
        & newest["standby_wait_time"].notna()
        & (pd.Timestamp(now_utc) - newest["last_updated"] <= MAX_READING_AGE)
    ]["ride_id"]
    return w[
        w["ride_id"].isin(ok) & (w["status"] == "OPERATING") & w["standby_wait_time"].notna()
    ].reset_index(drop=True)


def build_predictions(bundle: Bundle, waits: pd.DataFrame, now_local: datetime) -> list[dict]:
    """One forward curve per ride (P50/P25/P75 at each horizon), from the trained
    bundle. Returns rows ready to upsert into ride_prediction."""
    meta, models, crowd_model, crowd_dist = load_bundle(bundle.art_dir)

    today = pd.Series([now_local.date()])
    cp = crowd_model.predict(calendar_features(today))
    crowd_index = float(np.round(np.searchsorted(crowd_dist, cp[0]) / max(len(crowd_dist), 1) * 10, 1))

    grid_now = now_local.replace(second=0, microsecond=0)
    grid_now -= timedelta(minutes=grid_now.minute % GRID_MINUTES)

    feats, keys = [], []
    for ride_id, g in waits.groupby("ride_id"):
        g = g.sort_values("last_updated")
        posted_now = float(g["standby_wait_time"].iloc[-1])
        hour_ago = g[g["last_updated"] <= g["last_updated"].iloc[-1] - timedelta(minutes=55)]
        trend = posted_now - float(hour_ago["standby_wait_time"].iloc[-1]) if not hour_ago.empty else 0.0
        for h in HORIZONS_MIN:
            tt = grid_now + timedelta(minutes=h)
            if not (OPEN_HOUR <= tt.hour < CLOSE_HOUR):
                continue
            mso = (tt.hour - OPEN_HOUR) * 60 + tt.minute
            frac = mso / ((CLOSE_HOUR - OPEN_HOUR) * 60)
            d = pd.Series([tt.date()])
            feats.append({
                "ride_id": ride_id, "horizon_min": h, "posted_now": posted_now, "trend_60m": trend,
                "minutes_since_open": mso, "tod_sin": np.sin(2 * np.pi * frac), "tod_cos": np.cos(2 * np.pi * frac),
                "day_of_week": tt.weekday(), "is_holiday": int(is_holiday(d).iloc[0]),
                "is_school_break": int(is_school_break(d).iloc[0]), "crowd_index": crowd_index,
            })
            keys.append((ride_id, tt.astimezone(UTC), h))

    if not feats:
        return []
    fdf = pd.DataFrame(feats)
    fdf["ride_id"] = pd.Categorical(fdf["ride_id"], categories=meta["ride_ids"])
    fdf = fdf[INTRADAY_FEATURES]
    p25 = np.maximum(models["p25"].predict(fdf), 0)
    p50 = np.maximum(models["p50"].predict(fdf), 0)
    p75 = np.maximum(models["p75"].predict(fdf), 0)
    lo, hi = np.minimum(p25, p50), np.maximum(p75, p50)

    out = []
    for i, (ride_id, target_utc, h) in enumerate(keys):
        out.append({"ride_id": ride_id, "target_time": target_utc, "horizon_min": h,
                    "predicted_wait": int(round(p50[i])), "lower_wait": int(round(lo[i])),
                    "upper_wait": int(round(hi[i])), "model_version": meta["model_version"],
                    "crowd_index": crowd_index})
    return out


def upsert(db, rows: list[dict]) -> int:
    for r in rows:
        db.run(
            """
            INSERT INTO ride_prediction
              (ride_id, target_time, horizon_min, predicted_wait, lower_wait,
               upper_wait, inflated_flag, drop_soon_score, model_version, computed_at)
            VALUES (:rid, :tt, :h, :p50, :lo, :hi, FALSE, 0.0, :ver, NOW())
            ON CONFLICT (ride_id, target_time, horizon_min) DO UPDATE SET
              predicted_wait = EXCLUDED.predicted_wait, lower_wait = EXCLUDED.lower_wait,
              upper_wait = EXCLUDED.upper_wait, model_version = EXCLUDED.model_version,
              computed_at = NOW()
            """,
            rid=r["ride_id"], tt=r["target_time"], h=r["horizon_min"],
            p50=r["predicted_wait"], lo=r["lower_wait"], hi=r["upper_wait"], ver=r["model_version"],
        )
    return len(rows)


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--dry-run", action="store_true", help="print predictions instead of writing to the DB")
    args = ap.parse_args()

    now_local = datetime.now(PACIFIC)
    if not (OPEN_HOUR <= now_local.hour < CLOSE_HOUR):
        print(f"Outside park-hours window ({now_local:%H:%M} local); nothing to predict.")
        return

    db = None if args.dry_run else connect()
    try:
        total = 0
        for b in BUNDLES:
            if args.dry_run:
                # In dry-run we can't read the DB; source live posted waits from
                # the public API instead so the path is still exercisable.
                from live_data import API
                import urllib.request
                waits_rows = []
                for rid in b.ride_ids:
                    with urllib.request.urlopen(f"{API}/wait-times?ride_id={rid}&window_hours=2", timeout=30) as resp:
                        data = json.load(resp)
                    for e in data.get("groupedRidesHistory", {}).get(rid, []):
                        waits_rows.append({"ride_id": rid, "last_updated": pd.Timestamp(e["snapshotTime"]),
                                           "standby_wait_time": e.get("waitTime"), "status": e.get("status")})
                waits = pd.DataFrame(waits_rows)
            else:
                waits = recent_waits(db, b.ride_ids)

            waits = usable_waits(waits, now_local.astimezone(UTC))
            if waits.empty:
                print(f"[{b.name}] no rides open with a fresh posted wait; skipping.")
                continue
            rows = build_predictions(b, waits, now_local)
            if args.dry_run:
                ci = rows[0]["crowd_index"] if rows else "?"
                print(f"[{b.name}] crowd index {ci}/10, {len(rows)} predictions for "
                      f"{waits['ride_id'].nunique()} rides ({rows[0]['model_version'] if rows else '-'}):")
                for r in rows[:8]:
                    tt = r["target_time"].astimezone(PACIFIC)
                    print(f"    {r['ride_id'][:8]} +{r['horizon_min']:>3}m @ {tt:%H:%M} PT: "
                          f"{r['lower_wait']}/{r['predicted_wait']}/{r['upper_wait']}m")
                if len(rows) > 8:
                    print(f"    ... {len(rows)-8} more")
            else:
                total += upsert(db, rows)
        if not args.dry_run:
            print(f"Wrote {total} predictions across {len(BUNDLES)} bundles.")
    finally:
        if db is not None:
            db.close()


if __name__ == "__main__":
    main()
