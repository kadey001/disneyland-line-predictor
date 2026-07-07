"""Ad-hoc live prediction against the public wait-times-api — no DB needed.

Fetches a ride's current posted wait + recent history from the deployed API,
builds the same features as the batch job, and prints the trained model's
P25/P50/P75 forecast at each horizon. Handy for eyeballing the model on live
data before the Cloud SQL prediction pipeline is deployed.

Only the 6 DCA rides in rides.py are valid — the model was trained on the DCA
CSV and ride_id is a categorical feature. Disneyland Park rides (e.g. Big
Thunder) are out of domain and are rejected rather than silently guessed.

Usage:  .venv/Scripts/python predict_live.py "Radiator Springs Racers"
        .venv/Scripts/python predict_live.py <ride_uuid>
"""

from __future__ import annotations

import json
import sys
import urllib.request
from datetime import datetime, timedelta
from pathlib import Path
from zoneinfo import ZoneInfo

import numpy as np
import pandas as pd

from features import CLOSE_HOUR, HORIZONS_MIN, INTRADAY_FEATURES, OPEN_HOUR, calendar_features, is_holiday, is_school_break
from predict import load_artifacts
from rides import CSV_NAME_TO_RIDE_ID, RIDE_ID_TO_NAME

API = "https://wait-times-api-602235714983.us-west2.run.app"
PACIFIC = ZoneInfo("America/Los_Angeles")


def resolve_ride(arg: str) -> str:
    if arg in RIDE_ID_TO_NAME:
        return arg
    for name, rid in CSV_NAME_TO_RIDE_ID.items():
        if arg.strip().lower() == name.lower():
            return rid
    matches = [rid for name, rid in CSV_NAME_TO_RIDE_ID.items() if arg.strip().lower() in name.lower()]
    if len(matches) == 1:
        return matches[0]
    print(f"'{arg}' is not a trained DCA ride. The model only knows:")
    for name in CSV_NAME_TO_RIDE_ID:
        print(f"  - {name}")
    sys.exit(2)


def fetch(ride_id: str) -> tuple[float, list[dict]]:
    with urllib.request.urlopen(f"{API}/wait-times?ride_id={ride_id}", timeout=20) as r:
        data = json.load(r)
    live = next((e for e in data["liveWaitTime"] if e["rideId"] == ride_id), None)
    if not live:
        sys.exit(f"No live entry for {ride_id}")
    if live["status"] != "OPERATING":
        print(f"Note: ride status is {live['status']} — posted wait may not be meaningful.")
    history = data.get("groupedRidesHistory", {}).get(ride_id, [])
    return float(live["waitTime"]), history


def trend_60m(posted_now: float, history: list[dict], now_utc: datetime) -> float:
    """posted_now minus the posted wait ~60 min ago (nearest snapshot in a
    45-75 min window); 0 if we can't find one."""
    target = now_utc - timedelta(minutes=60)
    best, best_gap = None, timedelta(minutes=15)
    for h in history:
        t = datetime.fromisoformat(h["snapshotTime"].replace("Z", "+00:00"))
        gap = abs(t - target)
        if gap <= best_gap:
            best, best_gap = h, gap
    return posted_now - float(best["waitTime"]) if best else 0.0


def main() -> None:
    if len(sys.argv) < 2:
        sys.exit("Usage: predict_live.py <ride name or uuid>")
    ride_id = resolve_ride(" ".join(sys.argv[1:]))
    name = RIDE_ID_TO_NAME[ride_id]
    meta, models, crowd_model, crowd_dist = load_artifacts()

    posted_now, history = fetch(ride_id)
    now_utc = datetime.now(ZoneInfo("UTC"))
    now_local = now_utc.astimezone(PACIFIC)
    trend = trend_60m(posted_now, history, now_utc)

    # Crowd index for today from calendar features only.
    today = pd.Series([now_local.date()])
    cp = crowd_model.predict(calendar_features(today))
    crowd_index = float(np.round(np.searchsorted(crowd_dist, cp[0]) / max(len(crowd_dist), 1) * 10, 1))

    print(f"\n{name}")
    print(f"  now: {now_local:%Y-%m-%d %H:%M} PT  |  posted {posted_now:.0f}m  |  60-min trend {trend:+.0f}m"
          f"  |  crowd index {crowd_index}/10  |  model {meta['model_version']}")
    print(f"\n  {'target time':>16} {'horizon':>8} {'P25':>5} {'P50':>5} {'P75':>5}")

    rows = []
    for h in HORIZONS_MIN:
        tt = now_local + timedelta(minutes=h)
        if not (OPEN_HOUR <= tt.hour < CLOSE_HOUR):
            print(f"  {tt:%H:%M} PT (+{h:>3}m): outside park-hours window, skipped")
            continue
        mso = (tt.hour - OPEN_HOUR) * 60 + tt.minute
        frac = mso / ((CLOSE_HOUR - OPEN_HOUR) * 60)
        d = pd.Series([tt.date()])
        rows.append({
            "ride_id": ride_id, "horizon_min": h, "posted_now": posted_now, "trend_60m": trend,
            "minutes_since_open": mso, "tod_sin": np.sin(2 * np.pi * frac), "tod_cos": np.cos(2 * np.pi * frac),
            "day_of_week": tt.weekday(), "is_holiday": int(is_holiday(d).iloc[0]),
            "is_school_break": int(is_school_break(d).iloc[0]), "crowd_index": crowd_index,
            "_tt": tt,
        })
    if not rows:
        return
    feats = pd.DataFrame(rows)
    tts = feats.pop("_tt")
    feats["ride_id"] = pd.Categorical(feats["ride_id"], categories=meta["ride_ids"])
    p25 = np.maximum(models["p25"].predict(feats[INTRADAY_FEATURES]), 0)
    p50 = np.maximum(models["p50"].predict(feats[INTRADAY_FEATURES]), 0)
    p75 = np.maximum(models["p75"].predict(feats[INTRADAY_FEATURES]), 0)
    lo, hi = np.minimum(p25, p50), np.maximum(p75, p50)
    for i, tt in enumerate(tts):
        print(f"  {tt:%H:%M} PT (+{feats['horizon_min'].iloc[i]:>3}m) "
              f"{lo[i]:>5.0f} {p50[i]:>5.0f} {hi[i]:>5.0f}")
    print()


if __name__ == "__main__":
    main()
