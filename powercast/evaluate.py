"""Accuracy, reliability and practical value of the forecasts on days never used for tuning."""

from __future__ import annotations

from dataclasses import dataclass

import numpy as np
import pandas as pd
from scipy.stats import norm

from .combine import (
    LEVELS,
    combine,
    conformal,
    error_drivers,
    error_scale,
    expert_weights,
    pinball,
)
from .data import ZONES
from .features import Panel, _shift
from .models import naive

TEST_START = "2025-01-01"
I05, I10, I25, _, I75, I90, I95 = range(len(LEVELS))
FLEX_HOURS = 4


@dataclass
class Forecasts:
    """Every array starts with the day axis; actual prices are NaN for days not yet auctioned."""

    days: pd.DatetimeIndex
    actual: np.ndarray
    experts: np.ndarray
    weights: np.ndarray
    centre: np.ndarray
    scale: np.ndarray
    quantiles: np.ndarray
    stressed: np.ndarray
    daily: np.ndarray  # (day, [10 %, 90 %], zone) interval for the day's average price
    yesterday: np.ndarray
    weekly: np.ndarray


def assemble(p: Panel, days: pd.DatetimeIndex, experts: np.ndarray) -> Forecasts:
    rows = p.days.get_indexer(days)
    zones = len(ZONES)
    actual = p.price[rows, :zones]
    weights = expert_weights(actual, experts)
    centre = combine(weights, experts)
    drivers, stressed = error_drivers(actual, centre, experts)
    scale = error_scale(actual, centre, drivers)
    return Forecasts(
        days=days,
        actual=actual,
        experts=experts,
        weights=weights,
        centre=centre,
        scale=scale,
        quantiles=conformal(actual, centre, scale),
        stressed=stressed,
        daily=daily_interval(actual, centre, scale),
        yesterday=_shift(p.price, 1)[rows, :zones],
        weekly=np.stack([naive(p, z)[rows] for z in range(zones)], axis=1),
    )


def daily_interval(actual, centre, scale, window: int = 365) -> np.ndarray:
    """80 % interval for the daily average. Hourly errors move together, so it is calibrated on
    past daily averages instead of being derived from the hourly intervals."""
    ratio = (actual - centre).mean(2) / scale.mean(2)
    out = np.full((len(actual), 2, actual.shape[1]), np.nan)
    for t in range(60, len(actual)):
        past = ratio[max(0, t - window) : t]
        q = np.nanquantile(past, [0.1, 0.9], axis=0)
        out[t] = centre[t].mean(1) + q * scale[t].mean(1)
    return out


def diebold_mariano(loss_a: np.ndarray, loss_b: np.ndarray, lags: int = 7) -> float:
    """One-sided p-value for 'a is more accurate than b' on daily losses, with a
    Newey-West variance because errors on neighbouring days are related."""
    d = loss_b - loss_a
    n, c = len(d), d - d.mean()
    variance = c @ c / n
    for k in range(1, lags + 1):
        variance += 2 * (1 - k / (lags + 1)) * (c[k:] @ c[:-k]) / n
    return float(norm.sf(d.mean() / np.sqrt(variance / n)))


def flexible_saving(price: np.ndarray, signal: np.ndarray, hours: int = FLEX_HOURS) -> np.ndarray:
    """Saving per MWh, against the day's average, of running in the hours `signal` ranks lowest."""
    chosen = np.argsort(signal, axis=-1, kind="stable")[..., :hours]
    return price.mean(-1) - np.take_along_axis(price, chosen, -1).mean(-1)


def report(f: Forecasts, names: list[str], start: str = TEST_START, end: str | None = None) -> dict:
    keep = (f.days >= start) & ~np.isnan(f.actual).any((1, 2))
    if end:
        keep &= f.days < end
    y, c, q = f.actual[keep], f.centre[keep], f.quantiles[keep]
    yesterday, weekly, experts = f.yesterday[keep], f.weekly[keep], f.experts[keep]
    error = np.abs(c - y)
    mae = error.mean((0, 2))
    simple = np.abs(yesterday - y).mean((0, 2))

    def cover(lo, hi):
        return (y >= q[:, lo]) & (y <= q[:, hi])

    daily_y, daily_c = y.mean(2), c.mean(2)
    daily_in = (daily_y >= f.daily[keep, 0]) & (daily_y <= f.daily[keep, 1])
    moved = daily_y - yesterday.mean(2)
    big = np.abs(moved) > np.median(np.abs(moved), axis=0)
    right = np.sign(moved) == np.sign(daily_c - yesterday.mean(2))
    perfect = flexible_saving(y, y).mean(0)
    # Does a narrow interval really mean a small error?
    width = f.scale[keep].mean(2)
    tercile = np.stack([np.digitize(w, np.quantile(w, [1 / 3, 2 / 3])) for w in width.T], axis=1)
    zone_rows = {}
    for z, zone in enumerate(ZONES):
        zone_rows[zone] = {
            "mean_price": y[:, z].mean(),
            "mae": mae[z],
            "median_error": np.median(error[:, z]),
            "rmse": np.sqrt(((c - y)[:, z] ** 2).mean()),
            "mae_yesterday": simple[z],
            "mae_weekly": np.abs(weekly - y)[:, z].mean(),
            "improvement": 1 - mae[z] / simple[z],
            "r2": 1 - ((c - y)[:, z] ** 2).sum() / ((y[:, z] - y[:, z].mean()) ** 2).sum(),
            "dm_p": diebold_mariano(error[:, z].mean(1), np.abs(yesterday - y)[:, z].mean(1)),
            "cover50": cover(I25, I75)[:, z].mean(),
            "cover80": cover(I10, I90)[:, z].mean(),
            "cover90": cover(I05, I95)[:, z].mean(),
            "width80": (q[:, I90] - q[:, I10])[:, z].mean(),
            "daily_mae": np.abs(daily_c - daily_y)[:, z].mean(),
            "daily_mae_yesterday": np.abs(moved[:, z]).mean(),
            "daily_cover80": daily_in[:, z].mean(),
            "direction": right[:, z].mean(),
            "direction_big_moves": right[big[:, z], z].mean(),
            "saving": flexible_saving(y, c).mean(0)[z],
            "saving_yesterday": flexible_saving(y, yesterday).mean(0)[z],
            "saving_perfect": perfect[z],
            "error_by_confidence": [error[tercile[:, z] == k, z].mean() for k in range(3)],
        }
    return {
        "first_day": str(f.days[keep][0].date()),
        "last_day": str(f.days[keep][-1].date()),
        "days": int(keep.sum()),
        "hours": int(y.size),
        "overall": {
            "mae": mae.mean(),
            "mae_yesterday": simple.mean(),
            "mae_weekly": np.abs(weekly - y).mean(),
            "improvement": 1 - mae.mean() / simple.mean(),
            "rmse": np.sqrt(((c - y) ** 2).mean()),
            "cover50": cover(I25, I75).mean(),
            "cover80": cover(I10, I90).mean(),
            "cover90": cover(I05, I95).mean(),
            "crps": 2 * pinball(y, q).mean(),
            "daily_mae": np.abs(daily_c - daily_y).mean(),
            "daily_mae_yesterday": np.abs(moved).mean(),
            "daily_cover80": daily_in.mean(),
            "direction": right.mean(),
            "direction_big_moves": right[big].mean(),
            "saving_share": flexible_saving(y, c).mean() / perfect.mean(),
            "saving_share_yesterday": flexible_saving(y, yesterday).mean() / perfect.mean(),
            "dm_p": diebold_mariano(error.mean((1, 2)), np.abs(yesterday - y).mean((1, 2))),
        },
        "models": {
            **{n: float(np.abs(experts[:, i] - y).mean()) for i, n in enumerate(names)},
            "Plain average": float(np.abs(experts.mean(1) - y).mean()),
            "Combined": float(mae.mean()),
        },
        "dm_vs_models": {
            n: diebold_mariano(error.mean((1, 2)), np.abs(experts[:, i] - y).mean((1, 2)))
            for i, n in enumerate(names)
        },
        "zones": zone_rows,
    }
