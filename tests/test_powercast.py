import json

import numpy as np
import pandas as pd
import pytest

from powercast import data, forecast
from powercast.combine import (
    LEVELS,
    STRESSED,
    MarkovVolatility,
    combine,
    conformal,
    error_drivers,
    error_scale,
    expert_weights,
)
from powercast.data import SITES, WEATHER_VARS, ZONES, connect
from powercast.evaluate import diebold_mariano, flexible_saving
from powercast.features import ALL_ZONES, Panel, easter, load_panel
from powercast.models import (
    boost_design,
    boost_fit,
    boost_predict,
    dynamic_path,
    lasso_aicc,
    lear,
    lear_design,
    net_forecast,
)

T = 170


def make_panel(n: int = 180) -> Panel:
    rng = np.random.default_rng(3)
    days = pd.date_range("2024-01-01", periods=n)
    level = 50 + np.cumsum(rng.normal(0, 4, (n, len(ALL_ZONES), 1)), axis=0)
    price = level + 8 * np.sin(np.arange(24) / 24 * 2 * np.pi) + rng.normal(0, 2, (n, 8, 24))
    calendar = np.column_stack(
        [days.dayofweek == d for d in range(7)] + [np.zeros(n), np.zeros(n), np.ones(n)]
    ).astype(float)
    weather = rng.gamma(2, 3, (n, len(SITES), len(WEATHER_VARS), 24))
    return Panel(days, price, weather, rng.random((n, len(ZONES), 3)), calendar, 11.0)


def all_models(p: Panel, zone: int, t: int) -> np.ndarray:
    design = boost_design(p, zone)
    return np.stack(
        [
            lear(lear_design(p), p, zone, t, 120),
            dynamic_path(p, zone)[t],
            boost_predict(boost_fit(design, p, zone, t), design, t),
            net_forecast(design, p, zone, t, t + 1)[0],
        ]
    )


@pytest.mark.parametrize("future", [1e4, np.nan])
def test_no_model_sees_prices_from_the_forecast_day_or_later(future):
    p = make_panel()
    before = all_models(p, 1, T)
    p.price[T:] = future
    p.weather[T + 1 :] = 99.0
    np.testing.assert_array_equal(all_models(p, 1, T), before)
    assert np.isfinite(before).all()


def test_weights_scale_and_intervals_use_only_the_past():
    rng = np.random.default_rng(0)
    actual = rng.normal(50, 10, (150, 2, 24))
    experts = actual[:, None] + rng.normal(0, [[[2.0]], [[6.0]]], (150, 2, 2, 24))

    def run(y):
        w = expert_weights(y, experts)
        c = combine(w, experts)
        s = error_scale(y, c, error_drivers(y, c, experts)[0])
        return w, c, s, conformal(y, c, s)

    before = run(actual)
    changed = actual.copy()
    changed[120:] = np.nan
    for a, b in zip(before, run(changed), strict=True):
        np.testing.assert_array_equal(a[: 120 + 1], b[: 120 + 1])
    assert before[0][100, 0].mean() > 0.9  # the accurate expert dominates


def test_intervals_keep_their_promise_when_volatility_jumps():
    rng = np.random.default_rng(1)
    n = 900
    size = np.where(np.arange(n) < 500, 2.0, 9.0)[:, None, None]
    actual = 40 + size * rng.standard_t(4, (n, 2, 24))
    centre = np.full_like(actual, 40.0)
    q = conformal(actual, centre, np.ones_like(actual), gain=0.02)
    inside = (actual >= q[:, 1]) & (actual <= q[:, 5])
    assert LEVELS[1] == 0.10 and LEVELS[5] == 0.90
    assert inside[600:].mean() == pytest.approx(0.80, abs=0.03)


def test_markov_model_separates_calm_from_stressed():
    rng = np.random.default_rng(2)
    state = np.repeat([0, 1, 0, 1, 0], 80)
    x = np.where(state == 1, 3.0, 1.0) + rng.normal(0, 0.3, len(state))
    model = MarkovVolatility(x)
    belief = model.start
    guess = []
    for value in x:
        belief = model.step(belief, value)
        guess.append(belief[STRESSED] > 0.5)
    assert np.mean(np.array(guess) == (state == 1)) > 0.97


def test_lasso_survives_identical_columns():
    rng = np.random.default_rng(4)
    x = rng.normal(size=(100, 5))
    x -= x.mean(0)
    x = np.column_stack([x, x])  # Oslo and Bergen often have the same price
    coef, intercept = lasso_aicc(x, 3 + 2 * x[:, 0])
    np.testing.assert_allclose(x @ coef + intercept, 3 + 2 * x[:, 0], atol=0.1)


def fill_database(path, start: str, end: str, norway_until: str | None = None):
    con = connect(path)
    ts = pd.date_range(start, end, freq="h", tz="Europe/Oslo", inclusive="left")
    prices = pd.concat([pd.DataFrame({"zone": z, "ts": ts, "eur_mwh": 50.0}) for z in ALL_ZONES])
    if norway_until:
        late = prices.zone.isin(ZONES) & (prices.ts >= pd.Timestamp(norway_until, tz="Europe/Oslo"))
        prices = prices[~late]
    weather = pd.concat(
        [pd.DataFrame({"site": s, "ts": ts, **dict.fromkeys(WEATHER_VARS, 1.0)}) for s in SITES]
    )
    weeks = pd.date_range("2015-01-04", end, freq="7D")
    levels = pd.concat(
        [
            pd.DataFrame({"zone": z, "week_ending": weeks, "fill": 0.5, "capacity_twh": 9.0})
            for z in ZONES
        ]
    )
    for table, frame in [("price", prices), ("weather", weather), ("reservoir", levels)]:
        con.register("frame", frame)
        con.execute(f"INSERT INTO {table} BY NAME SELECT * FROM frame")
        con.unregister("frame")
    con.execute("INSERT INTO exchange_rate VALUES ('2025-01-01', 11.5)")
    return con


@pytest.mark.parametrize("change", ["2025-03-30", "2025-10-26"])
def test_clock_changes_still_give_24_hours(tmp_path, change):
    day = pd.Timestamp(change)
    start, end = (str((day + pd.Timedelta(days=k)).date()) for k in (-10, 3))
    with fill_database(tmp_path / "x.duckdb", start, end) as con:
        p = load_panel(con)
    np.testing.assert_array_equal(p.price[p.index(change)], 50.0)
    assert np.isnan(p.price[-1]).all()


def test_forecast_day_waits_for_norwegian_prices(tmp_path):
    con = fill_database(tmp_path / "x.duckdb", "2025-05-01", "2025-05-20", "2025-05-19")
    with con:
        p = load_panel(con)
    assert p.days[-1] == pd.Timestamp("2025-05-19")
    assert np.isnan(p.price[-1]).all()


def test_live_score_ignores_days_without_prices(tmp_path, monkeypatch):
    monkeypatch.setattr(forecast, "LOG", tmp_path)
    p = make_panel()
    p.price[-1] = np.nan
    for t in (-2, -1):
        zones = {
            z: {"forecast": [0.0] * 24, "low80": [-1e6] * 24, "high80": [1e6] * 24} for z in ZONES
        }
        day = str(p.days[t].date())
        (tmp_path / f"{day}.json").write_text(json.dumps({"day": day, "zones": zones}))
    score = forecast.live_score(p)
    assert score["days"] == 1
    assert score["mae"] == pytest.approx(np.abs(p.price[-2, :5]).mean())
    assert score["cover80"] == 1.0


def test_flexible_saving_and_significance():
    price = np.array([[10.0, 20.0, 30.0, 40.0]])
    assert flexible_saving(price, price, 1)[0] == 15.0
    assert flexible_saving(price, -price, 1)[0] == -15.0
    noise = np.random.default_rng(5).normal(0, 1, 400)
    assert diebold_mariano(1 + noise, 2 + noise[::-1]) < 0.001
    assert diebold_mariano(2 + noise, 1 + noise[::-1]) > 0.999


@pytest.mark.parametrize("year,day", [(2024, "03-31"), (2025, "04-20"), (2026, "04-05")])
def test_easter(year, day):
    assert easter(year) == pd.Timestamp(f"{year}-{day}")


def test_input_outages_do_not_stop_the_update(tmp_path, monkeypatch, capsys):
    ran = []

    def down(*_):
        raise data.Unavailable("504")

    monkeypatch.setattr(data, "update_norwegian_prices", lambda *_: None)
    monkeypatch.setattr(data, "update_foreign_prices", down)
    monkeypatch.setattr(data, "update_reservoirs", down)
    monkeypatch.setattr(data, "update_weather", lambda *_: ran.append("weather"))
    data.update(tmp_path / "power.duckdb")
    assert ran == ["weather"]
    assert "Neighbouring prices not updated" in capsys.readouterr().out

    # Without Norwegian prices there is nothing to forecast from, so that still fails.
    monkeypatch.setattr(data, "update_norwegian_prices", down)
    with pytest.raises(data.Unavailable):
        data.update(tmp_path / "power.duckdb")
