"""Point-forecast models. Each returns a (24,) price vector for one zone and one day."""

from __future__ import annotations

import warnings

import lightgbm as lgb
import numpy as np
from sklearn.exceptions import ConvergenceWarning
from sklearn.linear_model import lasso_path
from sklearn.neural_network import MLPRegressor

from .data import SITES, WEATHER_VARS, ZONES
from .features import ALL_ZONES, Panel, _shift, asinh_scale, weather_block

LEAR_WINDOWS = (120, 365, 1000)
DISCOUNT = 0.998  # chosen on 2024
FOREIGN_IDX = [ALL_ZONES.index(z) for z in ("DE-LU", "DK1", "NL")]


def naive(p: Panel, zone: int) -> np.ndarray:
    """Tuesday to Friday repeat yesterday; Monday, Saturday and Sunday repeat last week."""
    y = p.price[:, zone]
    weekly = np.isin(p.days.dayofweek, [0, 5, 6])[:, None]
    return np.where(weekly, _shift(y, 7), _shift(y, 1))


# --- LEAR: LASSO-estimated autoregression, one sparse regression per hour ----------------------


def lear_design(p: Panel) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    """Price lags shared by all hours, price lags at the target hour, and exogenous drivers."""
    lag1, lag2, lag3, lag7 = (_shift(p.price, k) for k in (1, 2, 3, 7))
    norway = slice(0, len(ZONES))
    shared = np.concatenate(
        [
            lag1[:, norway].reshape(len(p.days), -1),  # every zone, every hour of yesterday
            lag1.mean(2),
            lag2.mean(2),
            lag7[:, norway].mean(2),
            lag1[:, :, 23],
            lag1[:, norway].min(2),
            lag1[:, norway].max(2),
        ],
        axis=1,
    )
    at_hour = np.stack([lag1, lag2, lag3, lag7], axis=1).reshape(len(p.days), -1, 24)
    exogenous = np.concatenate(
        [weather_block(p)[0], p.reservoir.reshape(len(p.days), -1), p.calendar], axis=1
    )
    return shared, at_hour, exogenous


def lear(design, p: Panel, zone: int, t: int, window: int) -> np.ndarray:
    shared, at_hour, exogenous = design
    start = max(7, t - window)
    rows = np.arange(start, t + 1)
    m, s = asinh_scale(p.price[start:t, zone])
    y = np.arcsinh((p.price[start:t, zone] - m) / s)
    own = slice(24 * zone, 24 * zone + 24)
    # Yesterday's full profile only for the zone itself; other zones enter through summaries.
    prices = np.concatenate([shared[rows, own], shared[rows, 24 * len(ZONES) :]], axis=1)
    prices = np.arcsinh((prices - m) / s)
    drivers = exogenous[rows]
    out = np.empty(24)
    for h in range(24):
        x = np.concatenate([prices, np.arcsinh((at_hour[rows, :, h] - m) / s), drivers], axis=1)
        mean, sd = x[:-1].mean(0), x[:-1].std(0)
        x = (x - mean) / np.where(sd > 1e-9, sd, np.inf)
        coef, intercept = lasso_aicc(x[:-1], y[:, h])
        z = np.clip(x[-1] @ coef + intercept, y[:, h].min() - 1, y[:, h].max() + 1)
        out[h] = m + s * np.sinh(z)
    return out


def lasso_aicc(x: np.ndarray, y: np.ndarray) -> tuple[np.ndarray, float]:
    """LASSO by coordinate descent; the penalty minimises the small-sample-corrected AIC."""
    n, centre = len(y), y.mean()
    target = y - centre
    top = np.abs(x.T @ target).max() / n
    if top < 1e-12:
        return np.zeros(x.shape[1]), centre
    grid = top * np.logspace(0, -3, 30)
    with warnings.catch_warnings():
        warnings.simplefilter("ignore", ConvergenceWarning)
        _, path, _ = lasso_path(x, target, alphas=grid, precompute=True, max_iter=300, tol=1e-3)
    rss = ((target[:, None] - x @ path) ** 2).sum(0)
    k = (path != 0).sum(0) + 2
    usable = k < n - 2
    aicc = np.full(len(grid), np.inf)
    aicc[usable] = n * np.log(rss[usable] / n + 1e-9) + 2 * k[usable] * n / (n - k[usable] - 1)
    return path[:, np.argmin(aicc)], centre


# --- Bayesian dynamic linear model: coefficients follow a random walk ---------------------------


class DynamicModel:
    """Matrix-variate dynamic linear model for the 24 hours of one zone (West & Harrison, 1997).

    y_t = B_t' x_t + e_t,  e_t ~ N(0, S);   B_t = B_{t-1} + W_t.
    The random-walk variance is set by a discount factor, so the update is closed form and the
    model keeps relearning how prices respond to their drivers.
    """

    def __init__(self, p: Panel, zone: int, discount: float = DISCOUNT):
        self.discount = discount
        self.x, self.scale = self._design(p, zone)
        self.y = p.price[:, zone]
        k = self.x.shape[1]
        self.coef = np.zeros((k, 24))
        self.coef[1] = 1.0  # prior: tomorrow's level equals today's
        self.cov = np.eye(k) * 0.1
        self.cov[0, 0] = 1.0

    @staticmethod
    def _design(p: Panel, zone: int) -> tuple[np.ndarray, np.ndarray]:
        n = len(p.days)
        lag1, lag7 = _shift(p.price, 1), _shift(p.price, 7)
        level = _shift(p.price[:, zone], 1).mean(1)
        # Scale by the recent price range so one prior suits every zone and year.
        trend = np.full(n, np.nan)
        for t in range(8, n):
            trend[t] = max(np.mean(np.abs(p.price[max(0, t - 60) : t, zone])), 5.0)
        daily = p.weather.mean(3)
        site = {s: i for i, s in enumerate(SITES)}
        temp, wind, rain, sun = (daily[:, :, i] for i in range(len(WEATHER_VARS)))
        home = [s for s in site if s not in ("german_bight", "central_germany")]
        cold = temp[:, [site[s] for s in home]].mean(1)
        bight = wind[:, site["german_bight"]]
        fosen = wind[:, [site["fosen"], site["north_sweden"]]].mean(1)
        sunny = sun[:, site["central_germany"]]
        wet = rain[:, [site["bergen"], site["hardangervidda"]]].mean(1)

        def change(a, unit):
            return (a - _shift(a, 1)) / unit

        price_cols = [
            level,
            lag1[:, zone, 20:].mean(1) - level,
            lag1[:, zone, 6:10].mean(1) - level,
            lag1[:, zone, :5].mean(1) - level,
            lag7[:, zone].mean(1) - level,
            _shift(p.price[:, zone], 2).mean(1) - level,
            lag1[:, FOREIGN_IDX].mean((1, 2)) - level,
            lag1[:, FOREIGN_IDX].mean((1, 2)) - _shift(p.price, 2)[:, FOREIGN_IDX].mean((1, 2)),
        ]
        drivers = [
            change(cold, 5.0),
            (cold - 5) / 10,
            change(bight, 15.0),
            (bight - 25) / 15,
            change(fosen, 10.0),
            change(sunny, 100.0),
            wet - 0.2,
            p.reservoir[:, zone, 1] * 5,
        ]
        dow = p.calendar[:, :7]
        yesterday_off = np.roll(np.maximum(p.calendar[:, 7], dow[:, 5:7].max(1)), 1)
        today_off = np.maximum(p.calendar[:, 7], dow[:, 5:7].max(1))
        x = np.column_stack(
            [np.ones(n)]
            + [c / trend for c in price_cols]
            + drivers
            + [dow[:, 0], dow[:, 5], dow[:, 6], p.calendar[:, 7], today_off - yesterday_off]
        )
        return x, trend

    def predict(self, t: int) -> np.ndarray:
        return (self.x[t] @ self.coef) * self.scale[t]

    def update(self, t: int) -> None:
        x, y = self.x[t], np.clip(self.y[t] / self.scale[t], -5, 10)
        prior = self.cov / self.discount
        q = 1.0 + x @ prior @ x
        gain = prior @ x / q
        error = y - x @ self.coef
        # Huber weight: a price spike moves the coefficients less than a normal day.
        size = np.sqrt(np.mean(error**2))
        weight = min(1.0, 0.6 / max(size, 1e-9))
        self.coef += weight * np.outer(gain, error)
        self.cov = prior - np.outer(gain, gain) * q
        # Directions without information must not grow without bound.
        d = np.sqrt(np.diag(self.cov))
        shrink = np.minimum(1.0, 1.0 / d)
        self.cov *= np.outer(shrink, shrink)


def dynamic_path(p: Panel, zone: int, discount: float = DISCOUNT) -> np.ndarray:
    """One-day-ahead forecasts for every day, each using only earlier prices."""
    model = DynamicModel(p, zone, discount)
    out = np.full((len(p.days), 24), np.nan)
    for t in range(9, len(p.days)):
        out[t] = model.predict(t)
        if not np.isnan(p.price[t, zone]).any():
            model.update(t)
    return out


# --- Gradient boosting: nonlinear effects and interactions --------------------------------------

BOOST_PARAMS = {
    "objective": "l1",
    "learning_rate": 0.04,
    "num_leaves": 24,
    "min_data_in_leaf": 60,
    "feature_fraction": 0.5,
    "bagging_fraction": 0.7,
    "bagging_freq": 1,
    "lambda_l2": 5.0,
    "verbosity": -1,
    "seed": 7,
    "deterministic": True,
    "force_row_wise": True,
}
BOOST_ROUNDS = 350


def boost_design(p: Panel, zone: int) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    """One row per (day, hour). Prices are expressed relative to yesterday's level and spread,
    so trees fitted in one price regime carry over to another."""
    n = len(p.days)
    lag1, lag2, lag7 = (_shift(p.price, k) for k in (1, 2, 7))
    level = lag1[:, zone].mean(1)
    spread = np.full(n, np.nan)
    for t in range(8, n):
        past = p.price[max(0, t - 28) : t, zone]
        spread[t] = max(np.mean(np.abs(past - past.mean(1, keepdims=True))), 0.0) + max(
            np.mean(np.abs(np.diff(past.mean(1)))), 2.0
        )

    def rel(a):
        return (a - level[:, None]) / spread[:, None]

    zones = [z for z in range(len(ALL_ZONES)) if z != zone]
    hourly = [
        rel(lag1[:, zone]),
        rel(lag2[:, zone]),
        rel(lag7[:, zone]),
        *(rel(lag1[:, z]) for z in zones),
        p.weather[:, list(SITES).index("german_bight"), 1],
        p.weather[:, list(SITES).index("central_germany"), 3],
        p.weather[:, list(SITES).index("oslo"), 0],
        p.weather[:, list(SITES).index("fosen"), 1],
        np.tile(np.arange(24.0), (n, 1)),
    ]
    weather, names = weather_block(p)
    today = [i for i, name in enumerate(names) if "last 14 days" not in name]
    daily = np.column_stack(
        [
            level,
            spread,
            rel(lag1.mean(2)),
            rel(lag2.mean(2)),
            rel(lag1[:, :5, 23]),
            weather,
            weather[:, today] - _shift(weather[:, today], 1),
            p.reservoir.reshape(n, -1),
            p.calendar[:, 7:],
            _shift(p.calendar[:, 7:8], 1),
            p.days.dayofweek,
        ]
    )
    x = np.concatenate([np.stack(hourly, 2), np.repeat(daily[:, None], 24, 1)], axis=2)
    return x.astype(np.float32), level, spread


def boost_fit(design, p: Panel, zone: int, t: int, half_life: float = 365.0, threads: int = 1):
    x, level, spread = design
    rows = np.arange(8, t)
    y = np.clip((p.price[rows, zone] - level[rows, None]) / spread[rows, None], -8, 8)
    weight = np.repeat(0.5 ** ((t - rows) / half_life), 24)
    data = lgb.Dataset(x[rows].reshape(-1, x.shape[2]), y.ravel(), weight=weight)
    return lgb.train({**BOOST_PARAMS, "num_threads": threads}, data, BOOST_ROUNDS)


def boost_predict(booster, design, t: int) -> np.ndarray:
    x, level, spread = design
    return level[t] + spread[t] * booster.predict(x[t])


# --- Neural network: all 24 hours at once, averaged over random starts ---------------------------

NET_WINDOW = 900
NET_MEMBERS = 4


def net_forecast(design, p: Panel, zone: int, t: int, stop: int) -> np.ndarray:
    """Fit on the days before t and forecast days t to stop - 1. Shares the boosting design."""
    x, level, spread = design
    hour_column = len(ALL_ZONES) + 6  # columns before it vary by hour, columns after it by day
    hourly = x[:, :, :hour_column].transpose(0, 2, 1).reshape(len(x), -1)
    features = np.concatenate([hourly, x[:, 0, hour_column + 1 :]], axis=1)
    rows = np.arange(max(8, t - NET_WINDOW), t)
    mean, sd = features[rows].mean(0), features[rows].std(0) + 1e-6
    z = np.clip((features - mean) / sd, -4, 4)
    y = np.arcsinh((p.price[rows, zone] - level[rows, None]) / spread[rows, None])
    guess = np.zeros((stop - t, 24))
    with warnings.catch_warnings():
        warnings.simplefilter("ignore", ConvergenceWarning)
        for seed in range(NET_MEMBERS):
            net = MLPRegressor(
                hidden_layer_sizes=(96, 48),
                alpha=3.0,
                batch_size=32,
                max_iter=40,
                random_state=seed,
            )
            guess += net.fit(z[rows], y).predict(z[t:stop]) / NET_MEMBERS
    return level[t:stop, None] + spread[t:stop, None] * np.sinh(np.clip(guess, -3, 3))
