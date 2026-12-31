"""Shared model fitting + metrics for the Phase 0 pipeline, so train.py and
backtest.py use one definition of the models rather than drifting copies.

Two stages (design doc section 9.2): a daily crowd-index regressor and three
intraday quantile GBMs (P25/P50/P75). See features.py for the feature build.
"""

from __future__ import annotations

import lightgbm as lgb
import numpy as np
import pandas as pd

from features import INTRADAY_FEATURES, calendar_features

QUANTILES = {"p25": 0.25, "p50": 0.50, "p75": 0.75}

LGB_PARAMS = dict(
    objective="quantile",
    learning_rate=0.05,
    num_leaves=63,
    min_data_in_leaf=100,
    feature_fraction=0.9,
    bagging_fraction=0.8,
    bagging_freq=1,
    verbosity=-1,
)

CROWD_ROUNDS = 300
INTRADAY_ROUNDS = 600


def fit_crowd_index(daily_train: pd.DataFrame) -> tuple[lgb.Booster, np.ndarray]:
    """Stage 1. `daily_train` needs columns date, daily_median_wait. Returns the
    booster and its in-sample predictions (the distribution used to rank days)."""
    cal = calendar_features(daily_train["date"])
    model = lgb.train(
        {**LGB_PARAMS, "objective": "regression", "min_data_in_leaf": 20},
        lgb.Dataset(cal, label=daily_train["daily_median_wait"]),
        num_boost_round=CROWD_ROUNDS,
    )
    return model, model.predict(cal)


def crowd_index_series(model: lgb.Booster, train_pred: np.ndarray, dates: pd.Series) -> pd.Series:
    """Map calendar features -> a 0-10 index via percentile rank against the
    training-day predictions, so "8/10 crowd day" is stable across retrains.
    Pure calendar inputs + train-only distribution => no target leakage."""
    pred = model.predict(calendar_features(dates))
    ranks = np.searchsorted(np.sort(train_pred), pred) / max(len(train_pred), 1)
    return pd.Series(np.round(ranks * 10, 1), index=pd.Index(dates))


def fit_intraday_quantiles(train: pd.DataFrame) -> dict[str, lgb.Booster]:
    """Stage 2. Three independent quantile boosters over INTRADAY_FEATURES."""
    dataset = lgb.Dataset(
        train[INTRADAY_FEATURES], label=train["target_wait"],
        categorical_feature=["ride_id"], free_raw_data=False,
    )
    return {
        name: lgb.train({**LGB_PARAMS, "alpha": q}, dataset, num_boost_round=INTRADAY_ROUNDS)
        for name, q in QUANTILES.items()
    }


def predict_quantiles(models: dict[str, lgb.Booster], rows: pd.DataFrame) -> dict[str, np.ndarray]:
    """Predict all quantiles, clamp at 0, and enforce P25<=P50<=P75 (the three
    models are fit independently and can cross)."""
    p25 = np.maximum(models["p25"].predict(rows[INTRADAY_FEATURES]), 0)
    p50 = np.maximum(models["p50"].predict(rows[INTRADAY_FEATURES]), 0)
    p75 = np.maximum(models["p75"].predict(rows[INTRADAY_FEATURES]), 0)
    return {"p25": np.minimum(p25, p50), "p50": p50, "p75": np.maximum(p75, p50)}


def pinball_loss(y: np.ndarray, pred: np.ndarray, q: float) -> float:
    diff = y - pred
    return float(np.mean(np.maximum(q * diff, (q - 1) * diff)))


def horizon_metrics(y: np.ndarray, preds: dict[str, np.ndarray], baseline: np.ndarray) -> dict:
    """MAE for the P50 point forecast vs a baseline, interval coverage, and
    pinball loss — the section 9.6 metric set for one horizon slice."""
    mae_model = float(np.mean(np.abs(preds["p50"] - y)))
    mae_base = float(np.mean(np.abs(baseline - y)))
    cover = float(np.mean((y >= preds["p25"]) & (y <= preds["p75"])))
    return {
        "n": int(len(y)),
        "model_mae": round(mae_model, 3),
        "baseline_mae": round(mae_base, 3),
        "improvement_pct": round((1 - mae_model / mae_base) * 100, 2) if mae_base else 0.0,
        "coverage_p25_p75": round(cover, 3),
        "pinball_p50": round(pinball_loss(y, preds["p50"], 0.5), 3),
    }
