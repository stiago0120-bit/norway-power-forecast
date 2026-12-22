# Powercast

**Hour-by-hour electricity price forecasts for Norway's five price zones, made before the auction and published with measured accuracy.**

### [Open the live app](https://stiago0120-bit.github.io/norway-power-forecast/) · [Read the report](https://stiago0120-bit.github.io/norway-power-forecast/report.html)

![Average error per model](app/public/figures/models.svg)

## Results

Tested on 721 days (January 2025 to December 2026) that were not used for tuning:

| | Powercast | Same as yesterday |
|---|--:|--:|
| Average miss, EUR/MWh | **10.6** | 15.7 |
| Average miss for the daily mean, EUR/MWh | **7.9** | 12.7 |
| Saving captured by using the 4 cheapest hours | **82%** | 66% |

- 32% less error overall, and 28% to 35% in each zone (Diebold-Mariano p < 0.0001)
- The 80% range held the real price 79.9% of the time
- Weakness: sudden price spikes. The [report](https://stiago0120-bit.github.io/norway-power-forecast/report.html) shows the worst misses.

## How it works

1. **Data.** Prices, reservoir levels and archived weather forecasts go into DuckDB. Only information available before the auction is used, and a test enforces it.
2. **Six models.** Three sparse regressions (LEAR), a Bayesian dynamic linear model, gradient boosting and a neural network.
3. **Combination.** Models are weighted by their recent accuracy, for each zone and hour.
4. **Uncertainty.** Error size is modelled from recent errors, model disagreement and a hidden Markov model, then calibrated with adaptive conformal prediction.
5. **App.** TypeScript on Bun: an Elysia API with validated, typed routes and a Chakra UI front end that shares its types. The public site is a static export of the same app.
6. **Automation.** GitHub Actions refits everything, publishes the app and commits each forecast to [`forecasts/`](forecasts) before its auction, so the live record can be checked.

## Run it

Needs [uv](https://docs.astral.sh/uv/).

```sh
uv run python -m powercast.data       # download the data (about 8 minutes)
uv run python -m powercast.backtest   # replay July 2023 to today (about 30 minutes on 10 cores)
uv run python -m powercast.forecast   # forecast the next day and write app/data.json
uv run pytest                         # tests
```

The app needs [Bun](https://bun.sh). Without a local forecast it reads the published one, so this also works on its own:

```sh
cd app && bun install
bun run dev                           # http://localhost:3000, API docs at /openapi
bun test
```

To skip the first two steps, download `power.duckdb.zst` from the [state release](https://github.com/stiago0120-bit/norway-power-forecast/releases/tag/state) and unpack it with `zstd -d`.

| Path | Content |
|---|---|
| `powercast/data.py`, `features.py` | Download, SQL, and what was known when |
| `powercast/models.py` | The six models |
| `powercast/combine.py` | Weights, volatility and calibrated ranges |
| `powercast/evaluate.py`, `backtest.py` | Accuracy, reliability and practical value |
| `powercast/forecast.py` | Daily job |
| `app/src/server.ts` | Elysia API: `/api/forecast.json` and `/api/plan` |
| `app/src/ui/` | React interface with Chakra UI |
| `report/` | Report source and build |

## Sources

Electricity prices from [Hva koster strømmen.no](https://www.hvakosterstrommen.no). Neighbouring prices from Bundesnetzagentur | [SMARD.de](https://www.smard.de) via [Energy-Charts](https://energy-charts.info) (CC BY 4.0). Reservoir levels from [NVE](https://www.nve.no). Weather from [Open-Meteo](https://open-meteo.com) (CC BY 4.0).

By Santiago Jensen Castellanos.
