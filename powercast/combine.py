"""Combine the experts and attach calibrated uncertainty, both learned online.

Arrays are indexed (day, ..., zone, hour). Row t of every output uses only rows before t.
"""

from __future__ import annotations

import numpy as np
from scipy.optimize import minimize

LEVELS = np.array([0.05, 0.10, 0.25, 0.50, 0.75, 0.90, 0.95])
CALM, STRESSED = 0, 1


def expert_weights(
    actual: np.ndarray, experts: np.ndarray, rate: float = 10.0, half_life: float = 30.0
) -> np.ndarray:
    """Exponentially weighted aggregation. Returns (day, expert, zone, hour) weights.

    Each expert is weighted by exp(-rate * its recent loss relative to the average expert), with
    losses pooled over neighbouring hours and discounted so weights can follow a regime change.
    """
    n, m, zones, _ = experts.shape
    decay = 0.5 ** (1 / half_life)
    kernel = np.exp(
        -0.5 * (np.minimum(d := np.abs(np.subtract.outer(range(24), range(24))), 24 - d) / 2.0) ** 2
    )
    loss = np.zeros((m, zones, 24))
    weights = np.empty((n, m, zones, 24))
    for t in range(n):
        smooth = loss @ kernel
        average = smooth.mean(0)
        relative = np.divide(smooth, average, out=np.ones_like(smooth), where=average > 0)
        w = np.exp(-rate * (relative - relative.min(0)))
        weights[t] = w / w.sum(0)
        if not np.isnan(actual[t]).any():
            loss = decay * loss + np.abs(experts[t] - actual[t])
    return weights


def combine(weights: np.ndarray, experts: np.ndarray) -> np.ndarray:
    return (weights * experts).sum(1)


class MarkovVolatility:
    """Two-state hidden Markov model for the daily log error size: calm or stressed market.

    Fitted by Baum-Welch; the forward filter gives the probability that tomorrow is stressed.
    """

    def __init__(self, x: np.ndarray, iterations: int = 60):
        lo, hi = np.quantile(x, [0.3, 0.8])
        self.mean, self.sd = np.array([lo, hi]), np.full(2, x.std())
        self.move = np.array([[0.93, 0.07], [0.15, 0.85]])
        self.start = np.array([0.7, 0.3])
        for _ in range(iterations):
            self._em_step(x)

    def _density(self, x):
        z = (np.asarray(x)[..., None] - self.mean) / self.sd
        return np.exp(-0.5 * z**2) / self.sd + 1e-12

    def _em_step(self, x) -> None:
        b, n = self._density(x), len(x)
        alpha, beta, c = np.empty((n, 2)), np.ones((n, 2)), np.empty(n)
        alpha[0] = self.start * b[0]
        c[0] = alpha[0].sum()
        alpha[0] /= c[0]
        for t in range(1, n):
            alpha[t] = (alpha[t - 1] @ self.move) * b[t]
            c[t] = alpha[t].sum()
            alpha[t] /= c[t]
        for t in range(n - 2, -1, -1):
            beta[t] = self.move @ (b[t + 1] * beta[t + 1]) / c[t + 1]
        gamma = alpha * beta
        pair = np.einsum("ti,ij,tj,t->ij", alpha[:-1], self.move, b[1:] * beta[1:], 1 / c[1:])
        # Dirichlet prior keeps both states alive.
        pair += np.array([[9.0, 1.0], [1.0, 5.0]])
        self.move = pair / pair.sum(1, keepdims=True)
        self.start = gamma[0] / gamma[0].sum()
        total = gamma.sum(0)
        self.mean = gamma.T @ x / total
        self.sd = np.sqrt((gamma * (x[:, None] - self.mean) ** 2).sum(0) / total + 1e-3)
        if self.mean[CALM] > self.mean[STRESSED]:
            self.mean, self.sd = self.mean[::-1], self.sd[::-1]
            self.move, self.start = self.move[::-1, ::-1], self.start[::-1]

    def step(self, belief: np.ndarray, x: float) -> np.ndarray:
        """Update today's state belief with x and move it one day ahead."""
        b = belief * self._density(x)
        return b / b.sum() @ self.move

    def expected(self, belief: np.ndarray) -> float:
        return float(belief @ np.exp(self.mean + self.sd**2 / 2))


def error_drivers(actual, centre, experts) -> tuple[np.ndarray, np.ndarray]:
    """Signals for how large the next error will be, shape (day, signal, zone, hour), and the
    probability of the stressed regime, shape (day, zone)."""
    n, zones = actual.shape[0], actual.shape[1]
    error = np.abs(actual - centre)
    daily = error.mean(2)
    out = np.empty((n, 5, zones, 24))
    stressed = np.full((n, zones), np.nan)
    slow, fast = np.full((zones, 24), 5.0), np.full(zones, 5.0)
    models, beliefs = [None] * zones, [np.array([0.7, 0.3])] * zones
    for t in range(n):
        out[t, 0] = 1.0
        out[t, 1] = slow
        out[t, 2] = fast[:, None]
        out[t, 3] = experts[t].std(0)
        for z in range(zones):
            if t >= 90 and (t - 90) % 30 == 0:
                # Refit monthly on the past, then replay the filter to today's belief.
                past = np.log(daily[:t, z] + 0.5)
                models[z] = MarkovVolatility(past)
                belief = models[z].start
                for value in past:
                    belief = models[z].step(belief, value)
                beliefs[z] = belief
            out[t, 4, z] = models[z].expected(beliefs[z]) if models[z] else fast[z]
            if models[z]:
                stressed[t, z] = beliefs[z][STRESSED]
        if not np.isnan(actual[t]).any():
            slow = 0.97 * slow + 0.03 * error[t]
            fast = 0.8 * fast + 0.2 * daily[t]
            for z in range(zones):
                if models[z]:
                    beliefs[z] = models[z].step(beliefs[z], np.log(daily[t, z] + 0.5))
    return out, stressed


def error_scale(actual, centre, drivers, columns=(0, 1, 2, 3, 4), window: int = 365) -> np.ndarray:
    """Expected absolute error: a non-negative mix of the drivers, refitted every 14 days by
    maximum likelihood under a Laplace error distribution."""
    n, zones = actual.shape[0], actual.shape[1]
    columns = list(columns)
    error = np.abs(actual - centre)
    out = np.empty((n, zones, 24))
    for z in range(zones):
        theta = np.full(len(columns), 1 / len(columns))
        for t in range(n):
            if t >= 60 and t % 14 == 0:
                rows = slice(max(0, t - window), t)
                x = drivers[rows][:, columns, z].transpose(0, 2, 1).reshape(-1, len(columns))
                e = error[rows, z].ravel()

                def nll(theta, x=x, e=e):
                    s = x @ theta + 0.05
                    return np.mean(np.log(s) + e / s), x.T @ (1 / s - e / s**2) / len(e)

                theta = minimize(
                    nll, theta, jac=True, bounds=[(0, None)] * len(columns), method="L-BFGS-B"
                ).x
            out[t, z] = np.einsum("c,ch->h", theta, drivers[t, columns, z]) + 0.05
    return out


def conformal(actual, centre, scale, levels=LEVELS, window: int = 365, gain: float = 0.005):
    """Adaptive conformal quantiles (Gibbs & Candes, 2021).

    Quantiles of past scaled errors, pooled over neighbouring hours. The requested level itself
    moves up or down after every miss, so long-run coverage is correct even when markets drift.
    """
    n, zones = actual.shape[0], actual.shape[1]
    ratio = (actual - centre) / scale
    out = np.full((n, len(levels), zones, 24), np.nan)
    near = np.array([[(h + k) % 24 for k in (-1, 0, 1)] for h in range(24)])
    level = np.tile(levels[:, None, None], (1, zones, 24)).astype(float)
    target = levels[:, None, None]
    for t in range(60, n):
        past = ratio[max(0, t - window) : t]
        past = past[~np.isnan(past).any((1, 2))]
        pooled = np.sort(past[:, :, near].transpose(0, 3, 1, 2).reshape(-1, zones, 24), axis=0)
        rank = np.clip(level, 0.002, 0.998) * (len(pooled) - 1)
        low = rank.astype(int)
        z, h = np.meshgrid(range(zones), range(24), indexing="ij")
        a, b = pooled[low, z, h], pooled[np.minimum(low + 1, len(pooled) - 1), z, h]
        q = np.sort(a + (rank - low) * (b - a), axis=0)
        out[t] = centre[t] + q * scale[t]
        if not np.isnan(actual[t]).any():
            level = np.clip(level + gain * (target - (actual[t] <= out[t])), 0.002, 0.998)
    return out


def pinball(actual, quantiles, levels=LEVELS) -> np.ndarray:
    """Mean quantile loss; twice its mean over levels approximates the CRPS."""
    d = actual[:, None] - quantiles
    a = levels[None, :, None, None]
    return np.maximum(a * d, (a - 1) * d)
