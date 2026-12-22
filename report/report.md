# Forecasting tomorrow's electricity price in Norway

<p class="by">Santiago Jensen Castellanos · December 2026 · <a href="https://stiago0120-bit.github.io/norway-power-forecast/">Live app</a> · <a href="https://github.com/stiago0120-bit/norway-power-forecast">Code</a> · <a href="https://stiago0120-bit.github.io/norway-power-forecast/report.pdf">PDF</a></p>

## Summary

Powercast forecasts the hourly day-ahead electricity price in Norway's five price zones before the auction that sets it. It combines six statistical and machine-learning models, and gives every hour a range as well as a number. A web app updates every morning and afternoon.

On {{days}} days that were not used for tuning ({{first_day}} to {{last_day}}, {{hours}} hourly prices):

- The average miss was **{{o.mae}} EUR/MWh**, against {{o.mae_yesterday}} for assuming tomorrow repeats today. That is **{{o.improvement%}} less error**, and the gain holds in all five zones and in both years.
- The 80% range contained the real price **{{o.cover80%1}}** of the time. The 50% and 90% ranges held {{o.cover50%1}} and {{o.cover90%1}}.
- For days with a larger-than-usual change in average price, the direction was right **{{o.direction_big_moves%}}** of the time.
- Running a flexible load in the four hours the forecast ranked cheapest captured **{{o.saving_share%}}** of the saving available with perfect knowledge.

The main weakness is sudden price spikes. The worst 1% of hours make up 11% of all error, and no model saw the largest ones coming.

## 1. The problem

Every day at noon, buyers and sellers bid for each hour of the next day. The result is published around 13:00. Anyone who has to decide before then, or who plans further than the published day, needs a forecast.

Norway is hard to forecast for three reasons. About nine tenths of its power is hydropower, so the price reflects what stored water is expected to be worth later, which nobody observes. The country is split into five zones that can have very different prices when the grid between them is full. And cables to Denmark, Germany, the Netherlands and Britain bring European prices into the south.

![Monthly average price per zone](figures/prices.svg)

The figure shows why a single fixed model will not do. Prices in the south averaged more than 190 EUR/MWh in 2022, around 40 to 50 in 2024, and above 120 in 2026. In the north they were close to zero for long periods.

## 2. Data, and what may be used when

| Source | What | Used for |
|---|---|---|
| Hva koster strømmen.no | Hourly prices, five Norwegian zones, from December 2021 | Target and price history |
| SMARD.de via Energy-Charts | Prices in Germany, western Denmark and the Netherlands | European influence |
| NVE | Weekly reservoir levels per zone | Water scarcity |
| Open-Meteo | Archived weather forecasts at 12 places | Demand, wind, solar, inflow |

All of it is stored in a DuckDB database and turned into features with SQL.

The most common way to get a flattering result in this field is to let the model see something it could not have known. The rules here are strict:

- Prices are used up to the day before the delivery day, which are public from 13:00 two days ahead of delivery.
- Weather is always a *forecast*, never the weather that occurred. In the test period it is the forecast issued 48 hours before each hour, which is always before the auction. This is stricter than necessary, because a morning run in the live app can use fresher forecasts. Forecasts that old were not archived before March 2024, so earlier training data uses forecasts with a shorter lead time.
- Reservoir levels are used five days after the week they describe, since NVE publishes them after three.
- The German transmission operators' wind and solar forecasts were left out. They are good predictors, but are normally published after the auction.

An automated test replaces every price from the forecast day onwards with nonsense and checks that no forecast changes.

Reservoir levels enter as the deviation from normal for the season, where normal is the median of the same week in the ten preceding years.

## 3. Models

Let $y_{d,h}$ be the price on day $d$ in hour $h$ for one zone. Each zone has its own models, but each model sees the prices of all zones.

### 3.1 Sparse regression (LEAR)

Price distributions have heavy tails and can be negative, so a logarithm is not possible. Prices are first transformed with the inverse hyperbolic sine, which acts as a logarithm for large values and is linear near zero:

$$ z_{d,h} = \operatorname{asinh}\left(\frac{y_{d,h}-m}{s}\right) $$

where $m$ is the median and $s$ the scaled median absolute deviation in the training window. Each hour then has its own linear regression on about 160 inputs, with an absolute-value penalty that sets most coefficients to exactly zero:

$$ \hat{\beta}_h = \underset{\beta}{\operatorname{argmin}}\; \frac{1}{2n}\sum_{d}\left(z_{d,h}-x_{d,h}^{\top}\beta\right)^2 + \lambda_h \sum_j |\beta_j| $$

The penalty $\lambda_h$ is chosen for every hour and day by the corrected Akaike criterion, so nothing is set by hand. Three versions are trained, on the last 120, 365 and 1000 days. The short one adapts fast and the long one is more stable. This is the LEAR model that Lago et al. (2021) recommend as a benchmark that new methods must beat.

### 3.2 Bayesian dynamic model

The effect of a cold day on price is not the same in a wet year as in a dry one. This model lets the coefficients drift. All 24 hours are modelled together as a vector $y_t$:

$$ y_t = B_t^{\top}x_t + \varepsilon_t, \qquad B_t = B_{t-1} + \Omega_t $$

Coefficients follow a random walk. After each day the belief about them is updated in closed form, as in a Kalman filter:

$$ R_t = \frac{C_{t-1}}{\delta}, \qquad q_t = 1 + x_t^{\top}R_t x_t, \qquad k_t = \frac{R_t x_t}{q_t} $$

$$ B_t = B_{t-1} + w_t\,k_t e_t^{\top}, \qquad C_t = R_t - q_t k_t k_t^{\top} $$

Here $e_t$ is the forecast error and $\delta = 0.998$ is the discount factor, which decides how quickly old evidence fades. The weight $w_t \le 1$ limits how much one extreme day can move the coefficients.

### 3.3 Gradient boosting

An ensemble of 350 small decision trees captures interactions that a linear model cannot, such as cold weather mattering more when reservoirs are low. Trees cannot predict values outside the range they were trained on, which is a serious problem when the price level triples. The target is therefore the price relative to yesterday, in units of recent variability:

$$ u_{d,h} = \frac{y_{d,h} - \bar{y}_{d-1}}{s_d} $$

Recent days count more, with a half-life of one year, and the model minimises absolute error.

### 3.4 Neural network

A network with two hidden layers (96 and 48 units) predicts all 24 hours at once from the same inputs, so it can learn the shape of the day. Forecasts from four random starts are averaged.

### 3.5 Combining them

Each model $i$ is weighted by its recent losses $L_i$, where a loss 30 days old counts half:

$$ w_i = \frac{\exp\left(-\eta\,L_i/\bar{L}\right)}{\sum_j \exp\left(-\eta\,L_j/\bar{L}\right)}, \qquad \eta = 10 $$

Weights are separate for each zone and hour and change daily. If one model stops working in a new market situation, its influence shrinks within weeks without anyone stepping in.

## 4. Uncertainty

A forecast of 150 is worth more if you know whether to expect 145 to 155 or 80 to 250. The range is built in two steps.

**How uncertain is this day?** The expected error size $\sigma_{d,h}$ is a non-negative mix of recent errors at that hour, recent errors overall, how much the six models disagree, and the output of a two-state hidden Markov model that estimates the probability of a stressed market. The mix is fitted by maximum likelihood under a Laplace distribution:

$$ \underset{\theta \ge 0}{\operatorname{minimise}}\; \sum_{d,h}\left(\log\sigma_{d,h} + \frac{|y_{d,h}-\hat{y}_{d,h}|}{\sigma_{d,h}}\right), \qquad \sigma_{d,h} = \theta^{\top}v_{d,h} $$

**How wide must the range be?** Quantiles are taken from the past year's scaled errors, without assuming a distribution. The level $\alpha$ is then adjusted after every outcome (Gibbs & Candès, 2021):

$$ \alpha_{t+1} = \alpha_t + \gamma\left(\alpha - \mathbf{1}\{y_t \le \hat{q}_t\}\right) $$

If prices fall outside too often, the range widens until it is right again. This makes long-run coverage correct even when the market changes character.

The range for the *daily average* is calibrated separately. Errors in neighbouring hours are related, so it cannot be derived from the hourly ranges.

## 5. How it was tested

The backtest replays history. For each day, the models are fitted on earlier days only and forecast the next one. Regressions are refitted daily, the trees and the network weekly. In the live app everything is refitted at every run.

Every choice of settings was made on 2024: the discount factor, the combination rule, the range method, and whether to include the neural network. A booster trained on all zones together was tried and dropped, because it was no better. The years 2025 and 2026 were kept for the final test. The test-year scores of individual models were visible while the last model was being added, but no decision was based on them.

The benchmark is "same as yesterday". The benchmark often used in the literature, which repeats last week on Mondays and weekends, was weaker here ({{o.mae_weekly}} EUR/MWh), so using it would have made the results look better than they are.

## 6. Results

### 6.1 Accuracy

{{zone_table}}

*Average miss (mean absolute error) in EUR/MWh. The improvement over "same as yesterday" is statistically significant in every zone (Diebold-Mariano test with autocorrelation-robust variance, p < 0.0001).*

At an exchange rate of 10.7, one EUR/MWh is about 1.1 øre/kWh before VAT. The average miss in Oslo is therefore about 13 øre/kWh, or 16 with VAT. Half of all hours in Oslo were missed by less than {{z.NO1.median_error}} EUR/MWh. The average is higher because of a few large errors.

![Average error per model](figures/models.svg)

The combination beats every single model, and also a plain average of them. Boosting and the neural network contribute most: removing them raises the error by 2.0% and 1.2%. Removing any one of the others changes it by less than 0.4%, so a simpler system with fewer regressions would do nearly as well.

![Error per quarter](figures/quarters.svg)

Errors were larger in 2026 because prices were. Relative to the benchmark the gain was stable: 31% in 2025 and 33% in 2026.

### 6.2 Reliability

![Promised and actual coverage](figures/reliability.svg)

The ranges do what they promise, both overall and in each zone. For individual combinations of zone and hour, coverage of the 80% range lies between 78% and 81%.

The app also labels each forecast with high, medium or low confidence. The label is informative: in Tromsø, days in the most confident third had an average miss of {{z.NO4.error_by_confidence.0}} EUR/MWh, against {{z.NO4.error_by_confidence.2}} in the least confident third. In Oslo the figures were {{z.NO1.error_by_confidence.0}} and {{z.NO1.error_by_confidence.2}}.

Disagreement between the models turned out to be the best warning sign. The hidden Markov model adds almost nothing once disagreement is included (CRPS 6.782 with it and 6.784 without). It was kept because it costs nothing, but it does not improve the forecast.

### 6.3 Practical value

{{saving_table}}

*Saving per MWh from running in the four hours ranked cheapest, compared with spreading use evenly over the day.*

For someone charging an electric car or running a heat store, getting the order of the hours right matters more than getting the level right. The forecast is better at this than at the level itself.

## 7. When it fails

![A good day and the worst day](figures/examples.svg)

The worst miss was Tromsø on 26 November 2026. The average price rose from 61 to 267 EUR/MWh, and the forecast was 68. On 4 December the south went from about 230 to 370 while the forecast barely moved. The models only see prices, weather and reservoirs. A likely explanation for jumps like these is an outage or reduced grid capacity, which is announced in market messages that the models do not read, but this has not been verified.

Other limits:

- **It forecasts one day.** Accuracy further ahead has not been measured.
- **Coverage is an average.** The 80% range is right 80% of the time over many days. On the days with spikes, most hours fall outside it at once.
- **Five years is short.** It contains one energy crisis and one very wet period in the north. A new kind of situation will be handled worse until the models have adapted.
- **It depends on free data services.** If one of them changes, the daily update stops until it is fixed.

## 8. What would improve it

1. **Grid and outage messages** from the transmission operators, aimed at the spikes in section 7. This is likely to be the largest gain.
2. **Snow storage.** Snow in the mountains is next summer's water, and reservoir levels do not show it.
3. **Planned cable capacity** for each day, which decides how strongly European prices reach the south.
4. **More days ahead**, with ranges that widen accordingly.

## References

- Diebold, F. X. & Mariano, R. S. (1995). Comparing predictive accuracy. *Journal of Business & Economic Statistics*, 13(3), 253–263.
- Gibbs, I. & Candès, E. (2021). Adaptive conformal inference under distribution shift. *Advances in Neural Information Processing Systems*, 34.
- Lago, J., Marcjasz, G., De Schutter, B. & Weron, R. (2021). Forecasting day-ahead electricity prices: A review of state-of-the-art algorithms, best practices and an open-access benchmark. *Applied Energy*, 293, 116983.
- West, M. & Harrison, J. (1997). *Bayesian Forecasting and Dynamic Models* (2nd ed.). Springer.

<p class="by">Electricity prices from <a href="https://www.hvakosterstrommen.no">Hva koster strømmen.no</a>. Neighbouring prices from Bundesnetzagentur | SMARD.de via Energy-Charts (CC BY 4.0). Reservoir data from NVE. Weather data from Open-Meteo (CC BY 4.0).</p>
