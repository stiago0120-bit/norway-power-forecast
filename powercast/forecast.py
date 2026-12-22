"""Daily job: refresh the data, forecast the next unpublished day and write the app's data file."""

from __future__ import annotations

import json
from datetime import datetime
from pathlib import Path

import numpy as np
import pandas as pd

from .backtest import EXPERTS, fit_and_forecast, load_history, save_history
from .data import OSLO, ZONES, connect, update
from .evaluate import I10, I25, I75, I90, Forecasts, assemble, report
from .features import Panel, load_panel

LOG = Path("forecasts")
APP_DATA = Path("app/data.json")
HISTORY_DAYS = 45
CITIES = ["Oslo", "Kristiansand", "Trondheim", "Tromsø", "Bergen"]


def extend_history(con, p: Panel) -> tuple[pd.DatetimeIndex, np.ndarray]:
    """Forecast every day after the stored history, up to the first day without prices.

    The newest stored day is redone while its price is unknown, so a morning run can use a
    fresher weather forecast than the afternoon before.
    """
    days, experts = load_history(con)
    published = ~np.isnan(p.price[p.days.get_indexer(days), : len(ZONES)]).any((1, 2))
    days, experts = days[published], experts[published]
    todo = list(range(p.index(days[-1]) + 1, len(p.days)))
    fresh = fit_and_forecast(p, todo)
    save_history(con, p.days[todo], fresh)
    return days.append(p.days[todo]), np.concatenate([experts, fresh])


def write_log(f: Forecasts, issued: datetime) -> None:
    """Record the forecast before the auction. Git history proves when it was made."""
    LOG.mkdir(exist_ok=True)
    day = f.days[-1].date()
    zones = {
        zone: {
            "forecast": f.centre[-1, z].round(2).tolist(),
            "low80": f.quantiles[-1, I10, z].round(2).tolist(),
            "high80": f.quantiles[-1, I90, z].round(2).tolist(),
        }
        for z, zone in enumerate(ZONES)
    }
    body = {
        "day": str(day),
        "issued": issued.isoformat(timespec="minutes"),
        "unit": "EUR/MWh",
        "zones": zones,
    }
    (LOG / f"{day}.json").write_text(json.dumps(body, indent=1) + "\n")


def live_score(p: Panel) -> dict:
    """Score only the forecasts that were logged before their auction."""
    errors, simple, inside = [], [], []
    for path in sorted(LOG.glob("*.json")):
        body = json.loads(path.read_text())
        t = p.index(body["day"]) if pd.Timestamp(body["day"]) in p.days else None
        if t is None or np.isnan(p.price[t, : len(ZONES)]).any():
            continue
        for z, zone in enumerate(ZONES):
            made, y = body["zones"][zone], p.price[t, z]
            errors.append(np.abs(np.array(made["forecast"]) - y).mean())
            simple.append(np.abs(p.price[t - 1, z] - y).mean())
            inside.append(((y >= made["low80"]) & (y <= made["high80"])).mean())
    if not errors:
        return {"days": 0}
    return {
        "days": len(errors) // len(ZONES),
        "mae": float(np.mean(errors)),
        "mae_yesterday": float(np.mean(simple)),
        "cover80": float(np.mean(inside)),
    }


def _rounded(value, digits: int = 4):
    if isinstance(value, dict):
        return {k: _rounded(v, digits) for k, v in value.items()}
    if isinstance(value, list):
        return [_rounded(v, digits) for v in value]
    if isinstance(value, float | np.floating):
        return None if np.isnan(value) else round(float(value), digits)
    return value


def app_data(p: Panel, f: Forecasts, issued: datetime) -> dict:
    scores = report(f, EXPERTS)
    known = f.scale[-366:-1].mean(2)
    zones = {}
    for z, zone in enumerate(ZONES):
        days = []
        for t in range(len(f.days) - HISTORY_DAYS, len(f.days)):
            actual = f.actual[t, z]
            days.append(
                {
                    "day": str(f.days[t].date()),
                    "forecast": f.centre[t, z].round(1).tolist(),
                    "q10": f.quantiles[t, I10, z].round(1).tolist(),
                    "q25": f.quantiles[t, I25, z].round(1).tolist(),
                    "q75": f.quantiles[t, I75, z].round(1).tolist(),
                    "q90": f.quantiles[t, I90, z].round(1).tolist(),
                    "actual": None if np.isnan(actual).any() else actual.round(1).tolist(),
                    "mean": f.centre[t, z].mean(),
                    "mean_low": f.daily[t, 0, z],
                    "mean_high": f.daily[t, 1, z],
                }
            )
        rank = float((known[:, z] < f.scale[-1, z].mean()).mean())
        confidence = min(2, int(rank * 3))
        zones[zone] = {
            "city": CITIES[z],
            "vat": 0.0 if zone == "NO4" else 0.25,
            "confidence": ["High", "Medium", "Low"][confidence],
            "typical_error": scores["zones"][zone]["error_by_confidence"][confidence],
            "stressed": f.stressed[-1, z],
            "reservoir": p.reservoir[-1, z].tolist(),
            "weights": dict(zip(EXPERTS, f.weights[-1, :, z].mean(1).tolist(), strict=True)),
            "days": days,
        }
    return _rounded(
        {
            "issued": issued.isoformat(timespec="minutes"),
            "target": str(f.days[-1].date()),
            "nok_per_eur": p.nok_per_eur,
            "zones": zones,
            "scores": scores,
            "live": live_score(p),
        }
    )


def main() -> None:
    update()
    with connect() as con:
        p = load_panel(con)
        days, experts = extend_history(con, p)
    f = assemble(p, days, experts)
    issued = datetime.now(OSLO)
    write_log(f, issued)
    APP_DATA.write_text(json.dumps(app_data(p, f, issued), separators=(",", ":")))
    print(f"Forecast for {f.days[-1].date()} issued {issued:%Y-%m-%d %H:%M}")
    for z, zone in enumerate(ZONES):
        print(f"  {zone}: {f.centre[-1, z].mean():6.1f} EUR/MWh")


if __name__ == "__main__":
    main()
