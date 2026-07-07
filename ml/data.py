"""CSV loading for the DCA training data, shared by train.py and backtest.py."""

from __future__ import annotations

from pathlib import Path

import pandas as pd

from rides import CSV_NAME_TO_RIDE_ID


def load_csv(path: Path) -> pd.DataFrame:
    """Load ride-data/disney_wait_times.csv, keep only the filtered DCA rides,
    and return ride_id, observed_at (tz-aware UTC), wait_min."""
    df = pd.read_csv(path, usecols=["Ride", "Wait Time", "Local Time"])
    df = df[df["Ride"].isin(CSV_NAME_TO_RIDE_ID)].copy()
    df["ride_id"] = df["Ride"].map(CSV_NAME_TO_RIDE_ID)
    df["observed_at"] = pd.to_datetime(df["Local Time"], utc=True, format="mixed")
    df = df.rename(columns={"Wait Time": "wait_min"})[["ride_id", "observed_at", "wait_min"]]
    return df.dropna(subset=["wait_min"])
