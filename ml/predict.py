"""Phase 0 batch prediction job: read recent posted waits from
ride_data_history, run the trained quantile GBMs, and upsert rows into
ride_prediction for wait-times-api to serve (design doc section 12, Phase 0).

Run on a schedule (e.g. every 15 min alongside /collect):
    DATABASE_URL=... .venv/Scripts/python predict.py

Only DCA rides are predicted for now — the model is trained on the DCA CSV.
Disneyland Park joins once its live ride_data_history is deep enough to train.
inflated_flag / drop_soon_score are Phase 2/3 outputs and are written as
false / 0.0 placeholders.
"""

from __future__ import annotations

import json
import os
import sys
from datetime import datetime, timedelta
from pathlib import Path
from zoneinfo import ZoneInfo

import lightgbm as lgb
import numpy as np
import pandas as pd
import pg8000.native

from features import (
    GRID_MINUTES,
    HORIZONS_MIN,
    INTRADAY_FEATURES,
    OPEN_HOUR,
    CLOSE_HOUR,
    calendar_features,
    is_holiday,
    is_school_break,
)
from rides import CSV_NAME_TO_RIDE_ID, DCA_PARK_ID

PACIFIC = ZoneInfo("America/Los_Angeles")
ARTIFACTS = Path(__file__).parent / "artifacts"


def load_artifacts():
    meta = json.loads((ARTIFACTS / "metadata.json").read_text())
    models = {q: lgb.Booster(model_file=str(ARTIFACTS / f"intraday_{q}.txt"))
              for q in ("p25", "p50", "p75")}
    crowd = lgb.Booster(model_file=str(ARTIFACTS / "crowd_index.txt"))
    dist = np.load(ARTIFACTS / "crowd_index_train_dist.npy")
    return meta, models, crowd, dist


def connect() -> pg8000.native.Connection:
    url = os.environ.get("DATABASE_URL")
    if not url:
        sys.exit("DATABASE_URL is required")
    from urllib.parse import urlparse, unquote
    p = urlparse(url)
    return pg8000.native.Connection(
        user=unquote(p.username or ""), password=unquote(p.password or ""),
        host=p.hostname, port=p.port or 5432, database=p.path.lstrip("/"),
    )


def recent_waits(db: pg8000.native.Connection, ride_ids: list[str]) -> pd.DataFrame:
    """Latest ~2h of posted standby per ride, to derive posted_now + trend."""
    rows = db.run(
        """
        SELECT ride_id, last_updated, standby_wait_time
        FROM ride_data_history
        WHERE ride_id = ANY(:ids)
          AND last_updated > NOW() - INTERVAL '2 hours'
          AND standby_wait_time IS NOT NULL
          AND status = 'OPERATING'
        ORDER BY ride_id, last_updated
        """,
        ids=ride_ids,
    )
    return pd.DataFrame(rows, columns=["ride_id", "last_updated", "standby_wait_time"])


def main() -> None:
    meta, models, crowd_model, crowd_dist = load_artifacts()
    now_local = datetime.now(PACIFIC)
    if not (OPEN_HOUR <= now_local.hour < CLOSE_HOUR):
        print(f"Outside park-hours window ({now_local:%H:%M} local); nothing to predict.")
        return

    ride_ids = list(CSV_NAME_TO_RIDE_ID.values())
    db = connect()
    try:
        waits = recent_waits(db, ride_ids)
        if waits.empty:
            print("No recent OPERATING posted waits for DCA rides; skipping run.")
            return

        # Crowd index for today, from calendar features only.
        today = pd.Series([now_local.date()])
        pred = crowd_model.predict(calendar_features(today))
        crowd_index = float(np.round(
            np.searchsorted(crowd_dist, pred[0]) / max(len(crowd_dist), 1) * 10, 1))

        grid_now = now_local.replace(second=0, microsecond=0)
        grid_now -= timedelta(minutes=grid_now.minute % GRID_MINUTES)

        feature_rows, key_rows = [], []
        for ride_id, g in waits.groupby("ride_id"):
            g = g.sort_values("last_updated")
            posted_now = float(g["standby_wait_time"].iloc[-1])
            hour_ago = g[g["last_updated"] <= g["last_updated"].iloc[-1] - timedelta(minutes=55)]
            trend = posted_now - float(hour_ago["standby_wait_time"].iloc[-1]) if not hour_ago.empty else 0.0
            for h in HORIZONS_MIN:
                tt = grid_now + timedelta(minutes=h)
                if not (OPEN_HOUR <= tt.hour < CLOSE_HOUR):
                    continue
                minutes_since_open = (tt.hour - OPEN_HOUR) * 60 + tt.minute
                tod_frac = minutes_since_open / ((CLOSE_HOUR - OPEN_HOUR) * 60)
                d = pd.Series([tt.date()])
                feature_rows.append({
                    "ride_id": ride_id,
                    "horizon_min": h,
                    "posted_now": posted_now,
                    "trend_60m": trend,
                    "minutes_since_open": minutes_since_open,
                    "tod_sin": np.sin(2 * np.pi * tod_frac),
                    "tod_cos": np.cos(2 * np.pi * tod_frac),
                    "day_of_week": tt.weekday(),
                    "is_holiday": int(is_holiday(d).iloc[0]),
                    "is_school_break": int(is_school_break(d).iloc[0]),
                    "crowd_index": crowd_index,
                })
                key_rows.append((ride_id, tt.astimezone(ZoneInfo("UTC")), h))

        if not feature_rows:
            print("All target times fall outside park hours; nothing to write.")
            return

        feats = pd.DataFrame(feature_rows)
        # Categories must match training; unseen rides would silently mispredict.
        feats["ride_id"] = pd.Categorical(feats["ride_id"], categories=meta["ride_ids"])
        feats = feats[INTRADAY_FEATURES]
        p25 = np.maximum(models["p25"].predict(feats), 0)
        p50 = np.maximum(models["p50"].predict(feats), 0)
        p75 = np.maximum(models["p75"].predict(feats), 0)
        # Quantile models are trained independently; enforce ordering.
        lo = np.minimum(p25, p50)
        hi = np.maximum(p75, p50)

        written = 0
        for i, (ride_id, target_utc, h) in enumerate(key_rows):
            db.run(
                """
                INSERT INTO ride_prediction
                  (ride_id, target_time, horizon_min, predicted_wait, lower_wait,
                   upper_wait, inflated_flag, drop_soon_score, model_version, computed_at)
                VALUES (:rid, :tt, :h, :p50, :lo, :hi, FALSE, 0.0, :ver, NOW())
                ON CONFLICT (ride_id, target_time, horizon_min) DO UPDATE SET
                  predicted_wait = EXCLUDED.predicted_wait,
                  lower_wait = EXCLUDED.lower_wait,
                  upper_wait = EXCLUDED.upper_wait,
                  model_version = EXCLUDED.model_version,
                  computed_at = NOW()
                """,
                rid=ride_id, tt=target_utc, h=h,
                p50=int(round(p50[i])), lo=int(round(lo[i])), hi=int(round(hi[i])),
                ver=meta["model_version"],
            )
            written += 1
        print(f"Wrote {written} predictions (crowd index {crowd_index}/10, "
              f"model {meta['model_version']}).")
    finally:
        db.close()


if __name__ == "__main__":
    main()
