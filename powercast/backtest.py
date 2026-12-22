"""Rolling-origin backtest: every forecast uses only data available before its auction."""

from __future__ import annotations

import os
from concurrent.futures import ProcessPoolExecutor

import numpy as np
import pandas as pd

from .data import ZONES, connect
from .features import Panel, load_panel
from .models import (
    LEAR_WINDOWS,
    boost_design,
    boost_fit,
    boost_predict,
    dynamic_path,
    lear,
    lear_design,
    net_forecast,
)

EXPERTS = [f"LEAR {w}d" for w in LEAR_WINDOWS] + ["Dynamic", "Boosting", "Neural net"]
START = "2023-07-01"
REFIT_DAYS = 7
_state: dict = {}


def _init(p: Panel) -> None:
    _state["p"] = p
    _state["lear"] = lear_design(p)
    _state["boost"] = {}


def _lear_job(job):
    zone, t = job
    return [lear(_state["lear"], _state["p"], zone, t, w) for w in LEAR_WINDOWS]


def _learner_job(job):
    zone, t, stop = job
    p = _state["p"]
    if zone not in _state["boost"]:
        _state["boost"][zone] = boost_design(p, zone)
    design = _state["boost"][zone]
    booster = boost_fit(design, p, zone, t)
    trees = np.array([boost_predict(booster, design, d) for d in range(t, stop)])
    return np.stack([trees, net_forecast(design, p, zone, t, stop)], axis=1)


def expert_forecast(zone: int, t: int) -> np.ndarray:
    """All experts, freshly fitted, for one zone and day. Shape (expert, hour)."""
    p = _state["p"]
    return np.stack(
        [
            *_lear_job((zone, t)),
            dynamic_path(p, zone)[t],
            *_learner_job((zone, t, t + 1))[0],
        ]
    )


def save_history(con, days: pd.DatetimeIndex, experts: np.ndarray) -> None:
    con.execute(
        "CREATE TABLE IF NOT EXISTS expert_forecast (day DATE, model VARCHAR, zone VARCHAR, "
        "hour TINYINT, eur_mwh FLOAT, PRIMARY KEY (day, model, zone, hour))"
    )
    index = pd.MultiIndex.from_product(
        [days, EXPERTS, ZONES, range(24)], names=["day", "model", "zone", "hour"]
    )
    frame = pd.DataFrame({"eur_mwh": experts.ravel()}, index=index).reset_index()
    con.register("frame", frame)
    con.execute("INSERT OR REPLACE INTO expert_forecast BY NAME SELECT * FROM frame")
    con.unregister("frame")


def load_history(con) -> tuple[pd.DatetimeIndex, np.ndarray]:
    frame = con.execute("SELECT * FROM expert_forecast").df()
    columns = pd.MultiIndex.from_product([EXPERTS, ZONES, range(24)])
    wide = frame.pivot(index="day", columns=["model", "zone", "hour"], values="eur_mwh")[columns]
    days = pd.DatetimeIndex(pd.to_datetime(wide.index))
    return days, wide.to_numpy(dtype=float).reshape(len(days), len(EXPERTS), len(ZONES), 24)


def fit_and_forecast(p: Panel, days: list[int]) -> np.ndarray:
    """Expert forecasts for a few days, refitted for each. Shape (day, expert, zone, hour)."""
    jobs = [(z, t) for t in days for z in range(len(ZONES))]
    with ProcessPoolExecutor(initializer=_init, initargs=(p,)) as pool:
        fresh = np.array(list(pool.map(expert_forecast, *zip(*jobs, strict=True))))
    return fresh.reshape(len(days), len(ZONES), len(EXPERTS), 24).transpose(0, 2, 1, 3)


def run() -> None:
    with connect(read_only=True) as con:
        p = load_panel(con)
    first, last = p.index(START), len(p.days) - 1  # the final day has no price yet
    n = last - first
    out = np.full((n, len(EXPERTS), len(ZONES), 24), np.nan)
    with ProcessPoolExecutor(os.cpu_count(), initializer=_init, initargs=(p,)) as pool:
        jobs = [(z, t) for z in range(len(ZONES)) for t in range(first, last)]
        for (z, t), f in zip(jobs, pool.map(_lear_job, jobs, chunksize=20), strict=True):
            out[t - first, : len(LEAR_WINDOWS), z] = f
        blocks = [
            (z, t, min(t + REFIT_DAYS, last))
            for z in range(len(ZONES))
            for t in range(first, last, REFIT_DAYS)
        ]
        for (z, t, stop), f in zip(blocks, pool.map(_learner_job, blocks), strict=True):
            out[t - first : stop - first, -2:, z] = f
    for z in range(len(ZONES)):
        out[:, -3, z] = dynamic_path(p, z)[first:last]
    with connect() as con:
        save_history(con, p.days[first:last], out)


if __name__ == "__main__":
    for name in ("OPENBLAS_NUM_THREADS", "OMP_NUM_THREADS", "VECLIB_MAXIMUM_THREADS"):
        os.environ[name] = "1"
    run()
