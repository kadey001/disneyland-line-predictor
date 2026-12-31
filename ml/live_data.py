"""Load Disneyland Park wait-time history from our own collection, via the
public wait-times-api, in the same (ride_id, observed_at, wait_min) shape as
data.load_csv. This is the Plan 2 training source — our ride_data_history,
which for DL rides is continuously dense from ~2026-05-08 (earlier months are
sparse/gappy and excluded by DENSE_SINCE).

No DB needed: the API's window_hours param exposes the full series. A local
cache under artifacts/ avoids re-fetching during iteration.
"""

from __future__ import annotations

import json
import urllib.request
from pathlib import Path

import pandas as pd

API = "https://wait-times-api-602235714983.us-west2.run.app"

# Disneyland Park rides (UUIDs match go-services/shared/filtered_rides.go).
DL_RIDES = {
    "Big Thunder Mountain Railroad": "0de1413a-73ee-46cf-af2e-c491cc7c7d3b",
    "Haunted Mansion Holiday": "ff52cb64-c1d5-4feb-9d43-5dbd429bac81",
    "Indiana Jones™ Adventure": "2aedc657-1ee2-4545-a1ce-14753f28cc66",
    "Jungle Cruise": "1b83fda8-d60e-48e4-9a3d-90ddcbcd1001",
    "Matterhorn Bobsleds": "faaa8be9-cc1e-4535-ac20-04a535654bd0",
    "Mickey & Minnie's Runaway Railway": "cd670bff-81d1-4f34-8676-7bafdf49220a",
    "Millennium Falcon: Smugglers Run": "b2c2549c-e9da-4fdd-98ea-1dcff596fed7",
    "Pirates of the Caribbean": "82aeb29b-504a-416f-b13f-f41fa5b766aa",
    "Space Mountain": "9167db1d-e5e7-46da-a07f-ae30a87bc4c4",
    "Star Wars: Rise of the Resistance": "34b1d70f-11c4-42df-935e-d5582c9f1a8e",
    "Tiana's Bayou Adventure": "a9076acd-7630-4bad-a8da-e6bd689ddcac",
}
RIDE_ID_TO_NAME = {v: k for k, v in DL_RIDES.items()}

# Continuous dense collection for DL rides starts here (see the feasibility
# probe: Dec 2025-Apr 2026 is a collection gap). Training before this date
# would train on noise.
DENSE_SINCE = "2026-05-08"

_CACHE = Path(__file__).parent / "artifacts" / "dl_live_cache.parquet"


def _fetch_ride(ride_id: str) -> pd.DataFrame:
    url = f"{API}/wait-times?ride_id={ride_id}&window_hours=200000"
    with urllib.request.urlopen(url, timeout=90) as r:
        data = json.load(r)
    hist = data.get("groupedRidesHistory", {}).get(ride_id, [])
    rows = [
        {"ride_id": ride_id, "observed_at": e["snapshotTime"], "wait_min": e["waitTime"]}
        for e in hist
        if e.get("status") == "OPERATING" and e.get("waitTime") is not None
    ]
    return pd.DataFrame(rows)


def load_live(since: str = DENSE_SINCE, use_cache: bool = True, refresh: bool = False) -> pd.DataFrame:
    """Return ride_id, observed_at (tz-aware UTC), wait_min for all DL rides
    from `since` onward. Caches the raw pull under artifacts/."""
    if use_cache and not refresh and _CACHE.exists():
        df = pd.read_parquet(_CACHE)
    else:
        frames = [_fetch_ride(rid) for rid in DL_RIDES.values()]
        df = pd.concat([f for f in frames if not f.empty], ignore_index=True)
        df["observed_at"] = pd.to_datetime(df["observed_at"], utc=True, format="ISO8601")
        if use_cache:
            _CACHE.parent.mkdir(exist_ok=True)
            df.to_parquet(_CACHE)
    df["observed_at"] = pd.to_datetime(df["observed_at"], utc=True)
    df = df.dropna(subset=["wait_min"])
    return df[df["observed_at"] >= pd.Timestamp(since, tz="UTC")].reset_index(drop=True)
