"""Turn the database into arrays of what was known before each day's auction.

Information set for delivery day D, valid from 14:00 on day D-2 until the auction at noon on D-1:
prices up to and including D-1, reservoir levels for weeks that ended by D-5 (published three days
after the week ends), and weather forecasts for D issued 48 hours ahead.
"""

from __future__ import annotations

from dataclasses import dataclass

import numpy as np
import pandas as pd

from .data import FOREIGN, SITES, WEATHER_VARS, ZONES

ALL_ZONES = ZONES + FOREIGN

# Hourly values on local time. The repeated hour in October is averaged.
HOURLY_SQL = """
SELECT {key}, ts::DATE AS day, hour(ts) AS hour, {values}
FROM {table} GROUP BY ALL ORDER BY day, hour
"""

# Reservoir level against the median for the same week in the ten preceding years.
RESERVOIR_SQL = """
WITH normal AS (
    SELECT a.zone, a.week_ending, median(b.fill) AS usual
    FROM reservoir a JOIN reservoir b
      ON a.zone = b.zone AND weekofyear(a.week_ending) = weekofyear(b.week_ending)
     AND b.week_ending < a.week_ending AND b.week_ending > a.week_ending - INTERVAL 3700 DAY
    GROUP BY ALL
)
SELECT r.zone, r.week_ending, r.fill, r.fill - n.usual AS anomaly,
       r.fill - lag(r.fill, 4) OVER (PARTITION BY r.zone ORDER BY r.week_ending) AS change_4w
FROM reservoir r JOIN normal n USING (zone, week_ending)
WHERE r.week_ending > '2021-01-01' ORDER BY r.week_ending
"""
RESERVOIR_DELAY_DAYS = 5


def easter(year: int) -> pd.Timestamp:
    a, b, c = year % 19, year // 100, year % 100
    d = (19 * a + b - b // 4 - (b - (b + 8) // 25 + 1) // 3 + 15) % 30
    e = (32 + 2 * (b % 4) + 2 * (c // 4) - d - c % 4) % 7
    f = d + e - 7 * ((a + 11 * d + 22 * e) // 451) + 114
    return pd.Timestamp(year, f // 31, f % 31 + 1)


def holidays(years) -> set[pd.Timestamp]:
    """Norwegian public holidays plus Christmas Eve and New Year's Eve."""
    days = set()
    for y in years:
        fixed = [(1, 1), (5, 1), (5, 17), (12, 24), (12, 25), (12, 26), (12, 31)]
        days |= {pd.Timestamp(y, m, d) for m, d in fixed}
        days |= {easter(y) + pd.Timedelta(days=k) for k in (-3, -2, 0, 1, 39, 49, 50)}
    return days


@dataclass
class Panel:
    days: pd.DatetimeIndex
    price: np.ndarray  # (day, zone, hour) EUR/MWh; NaN where not yet published
    weather: np.ndarray  # (day, site, variable, hour)
    reservoir: np.ndarray  # (day, zone, [fill, anomaly, change over 4 weeks])
    calendar: np.ndarray  # (day, [weekday dummies, holiday, season])
    nok_per_eur: float

    def index(self, day) -> int:
        return self.days.get_loc(pd.Timestamp(day))


def _cube(frame: pd.DataFrame, key: str, names: list[str], value: str, days) -> np.ndarray:
    wide = frame.pivot(index="day", columns=[key, "hour"], values=value)
    wide.index = pd.to_datetime(wide.index)
    wide = wide.reindex(
        index=days, columns=pd.MultiIndex.from_product([names, range(24)], names=[key, "hour"])
    )
    cube = wide.to_numpy().reshape(len(days), len(names), 24)
    # The hour skipped in March takes the hour before it.
    skipped = np.isnan(cube[..., 2]) & ~np.isnan(cube[..., 1])
    cube[..., 2] = np.where(skipped, cube[..., 1], cube[..., 2])
    return cube


def _fill_days(cube: np.ndarray, upto: int) -> None:
    """Replace days missing from a source with the day before, in place."""
    for t in range(1, upto):
        gap = np.isnan(cube[t])
        cube[t][gap] = cube[t - 1][gap]


def load_panel(con) -> Panel:
    prices = con.execute(
        HOURLY_SQL.format(key="zone", values="avg(eur_mwh) AS eur_mwh", table="price")
    ).df()
    values = ", ".join(f"avg({v}) AS {v}" for v in WEATHER_VARS)
    weather = con.execute(HOURLY_SQL.format(key="site", values=values, table="weather")).df()
    reservoir = con.execute(RESERVOIR_SQL).df()
    rate = con.execute(
        "SELECT nok_per_eur FROM exchange_rate ORDER BY day DESC LIMIT 1"
    ).fetchall()[0][0]

    # The forecast day is the first one without prices in every Norwegian zone. Neighbours can
    # publish minutes earlier, so their newest day is ignored until Norway's is out.
    norwegian = prices[prices.zone.isin(ZONES)]
    first = pd.Timestamp(prices.day.min())
    last = pd.Timestamp(norwegian.groupby("zone").day.max().min())
    prices = prices[pd.to_datetime(prices.day) <= last]
    days = pd.date_range(first, last + pd.Timedelta(days=1))
    price = _cube(prices, "zone", ALL_ZONES, "eur_mwh", days)
    _fill_days(price, len(days) - 1)
    sky = np.stack([_cube(weather, "site", list(SITES), v, days) for v in WEATHER_VARS], axis=2)
    _fill_days(sky, len(days))

    asof = pd.DataFrame({"known": days - pd.Timedelta(days=RESERVOIR_DELAY_DAYS)})
    levels = []
    reservoir["week_ending"] = pd.to_datetime(reservoir.week_ending)
    for zone in ZONES:
        own = reservoir[reservoir.zone == zone].drop(columns="zone")
        joined = pd.merge_asof(
            asof.astype("datetime64[ns]"),
            own.astype({"week_ending": "datetime64[ns]"}),
            left_on="known",
            right_on="week_ending",
        )
        levels.append(joined[["fill", "anomaly", "change_4w"]].to_numpy())

    off = holidays(range(days[0].year, days[-1].year + 1))
    angle = 2 * np.pi * days.dayofyear.to_numpy() / 365.25
    calendar = np.column_stack(
        [days.dayofweek == d for d in range(7)]
        + [days.isin(list(off)), np.sin(angle), np.cos(angle)]
    ).astype(float)
    return Panel(days, price, sky, np.stack(levels, axis=1), calendar, rate)


def _shift(a: np.ndarray, k: int) -> np.ndarray:
    out = np.full_like(a, np.nan)
    out[k:] = a[:-k]
    return out


def weather_block(p: Panel) -> tuple[np.ndarray, list[str]]:
    """Daily weather drivers: levels for the day and the accumulated rain and melt before it."""
    daily = p.weather.mean(axis=3)
    v = {name: i for i, name in enumerate(WEATHER_VARS)}
    cols, names = [], []
    for s, site in enumerate(SITES):
        abroad = site in ("german_bight", "central_germany")
        for var in WEATHER_VARS:
            if var == "precipitation" and abroad or var == "shortwave_radiation" and not abroad:
                continue
            cols.append(daily[:, s, v[var]])
            names.append(f"{site} {var}")
    rain = daily[:, :, v["precipitation"]]
    for site in ("bergen", "hardangervidda", "trondheim", "bodo", "oslo"):
        series = pd.Series(rain[:, list(SITES).index(site)])
        cols.append(series.shift(1).rolling(14, min_periods=1).sum().bfill().to_numpy())
        names.append(f"{site} rain last 14 days")
    return np.column_stack(cols), names


def asinh_scale(train: np.ndarray) -> tuple[float, float]:
    """Median and spread for the variance-stabilising transform asinh((y - m) / s)."""
    m = float(np.median(train))
    return m, max(float(np.median(np.abs(train - m))) * 1.4826, 1.0)
