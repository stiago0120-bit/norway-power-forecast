"""Download prices, reservoir levels and weather forecasts into a DuckDB database."""

from __future__ import annotations

import time
from concurrent.futures import ThreadPoolExecutor
from datetime import date, datetime, timedelta
from pathlib import Path
from zoneinfo import ZoneInfo

import duckdb
import httpx
import pandas as pd

OSLO = ZoneInfo("Europe/Oslo")
DB_PATH = Path("power.duckdb")
FIRST_DAY = date(2021, 12, 1)  # the price API guarantees data from here
SAFE_WEATHER_FROM = date(2024, 3, 8)  # forecasts issued 48 h ahead are complete from here

ZONES = ["NO1", "NO2", "NO3", "NO4", "NO5"]
FOREIGN = ["DE-LU", "DK1", "NL"]  # neighbours published under CC BY 4.0 (SMARD.de)

# name: (latitude, longitude)
SITES = {
    "oslo": (59.91, 10.75),
    "kristiansand": (58.15, 8.00),
    "stavanger": (58.97, 5.73),
    "bergen": (60.39, 5.32),
    "trondheim": (63.43, 10.40),
    "bodo": (67.28, 14.40),
    "tromso": (69.65, 18.96),
    "fosen": (63.90, 10.20),
    "hardangervidda": (60.20, 7.50),
    "north_sweden": (64.00, 17.50),
    "german_bight": (54.20, 8.50),
    "central_germany": (51.00, 10.00),
}
WEATHER_VARS = ["temperature_2m", "wind_speed_10m", "precipitation", "shortwave_radiation"]

SCHEMA = """
CREATE TABLE IF NOT EXISTS price (
    zone VARCHAR, ts TIMESTAMPTZ, eur_mwh DOUBLE, PRIMARY KEY (zone, ts));
CREATE TABLE IF NOT EXISTS exchange_rate (day DATE PRIMARY KEY, nok_per_eur DOUBLE);
CREATE TABLE IF NOT EXISTS reservoir (
    zone VARCHAR, week_ending DATE, fill DOUBLE, capacity_twh DOUBLE,
    PRIMARY KEY (zone, week_ending));
CREATE TABLE IF NOT EXISTS weather (
    site VARCHAR, ts TIMESTAMPTZ, temperature_2m DOUBLE, wind_speed_10m DOUBLE,
    precipitation DOUBLE, shortwave_radiation DOUBLE, PRIMARY KEY (site, ts));
"""


class Unavailable(RuntimeError):
    """A source kept answering with rate limits or server errors."""


def connect(path: Path = DB_PATH, read_only: bool = False) -> duckdb.DuckDBPyConnection:
    con = duckdb.connect(str(path), read_only=read_only)
    con.execute("SET TimeZone = 'Europe/Oslo'")
    if not read_only:
        con.execute(SCHEMA)
    return con


def _get(client: httpx.Client, url: str, params: dict | None = None) -> httpx.Response:
    """GET with backoff on rate limits and server errors. 404 is returned to the caller."""
    for attempt in range(7):
        try:
            r = client.get(url, params=params)
        except httpx.TransportError:
            if attempt == 6:
                raise
        else:
            if r.status_code != 429 and r.status_code < 500:
                if r.status_code != 404:
                    r.raise_for_status()
                return r
        time.sleep(min(60, 3 * 2**attempt))
    raise Unavailable(f"{url} kept failing (last status {r.status_code})")


def _upsert(con: duckdb.DuckDBPyConnection, table: str, frame: pd.DataFrame) -> None:
    if len(frame):
        con.register("frame", frame)
        con.execute(f"INSERT OR REPLACE INTO {table} BY NAME SELECT * FROM frame")
        con.unregister("frame")


def _days(start: date, end: date) -> list[date]:
    return [start + timedelta(i) for i in range((end - start).days + 1)]


def update_norwegian_prices(con, client, end: date) -> None:
    known = {
        (z, d)
        for z, d in con.execute(
            "SELECT DISTINCT zone, ts::DATE FROM price WHERE zone LIKE 'NO%'"
        ).fetchall()
    }
    todo = [(z, d) for d in _days(FIRST_DAY, end) for z in ZONES if (z, d) not in known]

    def fetch(job):
        zone, day = job
        url = f"https://www.hvakosterstrommen.no/api/v1/prices/{day:%Y/%m-%d}_{zone}.json"
        r = _get(client, url)
        return zone, day, [] if r.status_code == 404 else r.json()

    prices, rates = [], {}
    with ThreadPoolExecutor(8) as pool:
        for zone, day, rows in pool.map(fetch, todo):
            for row in rows:
                prices.append((zone, row["time_start"], row["EUR_per_kWh"] * 1000))
                rates[day] = row["EXR"]
    frame = pd.DataFrame(prices, columns=["zone", "ts", "eur_mwh"])
    if len(frame):
        # Prices moved to 15-minute steps in October 2025; the hourly mean keeps one series.
        frame["ts"] = pd.to_datetime(frame.ts, utc=True).dt.floor("h")
        frame = frame.groupby(["zone", "ts"], as_index=False).eur_mwh.mean()
    _upsert(con, "price", frame)
    _upsert(con, "exchange_rate", pd.DataFrame(rates.items(), columns=["day", "nok_per_eur"]))


def update_foreign_prices(con, client, end: date) -> None:
    for zone in FOREIGN:
        last = con.execute("SELECT max(ts)::DATE FROM price WHERE zone = ?", [zone]).fetchall()[0][
            0
        ]
        start = last - timedelta(3) if last else FIRST_DAY
        while start <= end:
            stop = min(end, start + timedelta(180))
            r = _get(
                client,
                "https://api.energy-charts.info/price",
                {"bzn": zone, "start": str(start), "end": str(stop)},
            )
            start = stop + timedelta(1)
            if r.status_code == 404:
                continue
            body = r.json()
            if "CC BY" not in body["license_info"]:
                raise RuntimeError(f"{zone} is no longer openly licensed: {body['license_info']}")
            frame = pd.DataFrame({"ts": body["unix_seconds"], "eur_mwh": body["price"]}).dropna()
            frame["ts"] = pd.to_datetime(frame.ts, unit="s", utc=True).dt.floor("h")
            frame = frame.groupby("ts", as_index=False).eur_mwh.mean().assign(zone=zone)
            _upsert(con, "price", frame)
            time.sleep(4)


def update_reservoirs(con, client) -> None:
    base = "https://biapi.nve.no/magasinstatistikk/api/Magasinstatistikk/"
    filled = con.execute("SELECT count(*) FROM reservoir").fetchall()[0][0]
    latest = con.execute("SELECT max(week_ending) FROM reservoir").fetchall()[0][0]
    recent = filled and (datetime.now(OSLO).date() - latest).days < 14
    rows = _get(client, base + ("HentOffentligDataSisteUke" if recent else "HentOffentligData"))
    frame = pd.DataFrame(rows.json()).query("omrType == 'EL'")
    _upsert(
        con,
        "reservoir",
        pd.DataFrame(
            {
                "zone": "NO" + frame.omrnr.astype(str),
                "week_ending": pd.to_datetime(frame.dato_Id).dt.date,
                "fill": frame.fyllingsgrad,
                "capacity_twh": frame.kapasitet_TWh,
            }
        ).drop_duplicates(["zone", "week_ending"]),
    )


def _weather(client, url: str, suffix: str, params: dict) -> pd.DataFrame:
    names, points = list(SITES), list(SITES.values())
    r = _get(
        client,
        url,
        {
            "latitude": ",".join(str(p[0]) for p in points),
            "longitude": ",".join(str(p[1]) for p in points),
            "hourly": ",".join(v + suffix for v in WEATHER_VARS),
            "timezone": "GMT",
            **params,
        },
    )
    frames = []
    for name, body in zip(names, r.json(), strict=True):
        frame = pd.DataFrame(body["hourly"]).rename(columns={v + suffix: v for v in WEATHER_VARS})
        frame["ts"] = pd.to_datetime(frame.pop("time"), utc=True)
        frames.append(frame.assign(site=name).dropna())
    return pd.concat(frames)


def update_weather(con, client, end: date) -> None:
    """Store, for each hour, the forecast that was available before the auction.

    From March 2024 this is the forecast issued 48 hours before the hour it describes, which
    always predates the noon auction. Older hours only exist as short-lead forecasts; they are
    used for training and never for evaluation. Hours without a 48-hour-old forecast yet (the
    future) use the newest forecast.
    """
    last = con.execute("SELECT max(ts)::DATE FROM weather").fetchall()[0][0]
    today = datetime.now(OSLO).date()
    start = last - timedelta(8) if last else FIRST_DAY - timedelta(45)
    while start < SAFE_WEATHER_FROM:
        stop = min(SAFE_WEATHER_FROM - timedelta(1), start + timedelta(150))
        span = {"start_date": str(start), "end_date": str(stop)}
        url = "https://historical-forecast-api.open-meteo.com/v1/forecast"
        _upsert(con, "weather", _weather(client, url, "", span))
        start = stop + timedelta(1)
        time.sleep(2)
    live = _weather(
        client, "https://api.open-meteo.com/v1/forecast", "", {"past_days": 3, "forecast_days": 7}
    )
    _upsert(con, "weather", live)
    while start <= today:
        stop = min(today, start + timedelta(150))
        span = {"start_date": str(start), "end_date": str(stop)}
        url = "https://previous-runs-api.open-meteo.com/v1/forecast"
        _upsert(con, "weather", _weather(client, url, "_previous_day2", span))
        start = stop + timedelta(1)
        time.sleep(2)


def update(path: Path = DB_PATH) -> None:
    tomorrow = datetime.now(OSLO).date() + timedelta(1)
    with connect(path) as con, httpx.Client(timeout=120, follow_redirects=True) as client:
        update_norwegian_prices(con, client, tomorrow)
        # These are model inputs only. During an outage the forecast uses what is stored:
        # load_panel fills the missing days and a later run downloads them.
        for name, refresh in (
            ("Neighbouring prices", lambda: update_foreign_prices(con, client, tomorrow)),
            ("Reservoir levels", lambda: update_reservoirs(con, client)),
            ("Weather", lambda: update_weather(con, client, tomorrow)),
        ):
            try:
                refresh()
            except (httpx.TransportError, Unavailable) as error:
                print(f"::warning::{name} not updated: {error}")


if __name__ == "__main__":
    update()
