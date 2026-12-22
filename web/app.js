"use strict";
const $ = (id) => document.getElementById(id);
const FMT = new Intl.NumberFormat("en-GB", { maximumFractionDigits: 0 });
const pct = (x) => `${Math.round(x * 100)}%`;
const hour = (h) => `${String(h).padStart(2, "0")}:00`;
const state = { zone: localStorage.getItem("zone") || "NO1", day: null, vat: true };
let data;

const zone = () => data.zones[state.zone];
// EUR/MWh to øre/kWh, with VAT where it applies.
const factor = () => (data.nok_per_eur / 10) * (state.vat ? 1 + zone().vat : 1);
const ore = (x) => FMT.format(x * factor()).replace("-0", "0");

function osloDate(offset = 0) {
  const now = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Oslo" }).format(new Date());
  const d = new Date(`${now}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + offset);
  return d.toISOString().slice(0, 10);
}
function dayName(iso) {
  const text = new Date(`${iso}T12:00:00Z`).toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" });
  const i = [-1, 0, 1].map(osloDate).indexOf(iso);
  return i < 0 ? text : `${["Yesterday", "Today", "Tomorrow"][i]}, ${text}`;
}
const shownDays = () => zone().days.slice(-4);
const current = () => zone().days.find((d) => d.day === state.day);
const average = (a) => a.reduce((s, x) => s + x, 0) / a.length;

function ticks(lo, hi) {
  const raw = (hi - lo) / 4 || 1, base = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 5, 10].map((k) => k * base).find((s) => s >= raw);
  const out = [];
  for (let v = Math.floor(lo / step) * step; v < hi + step; v += step) out.push(Math.round(v * 1e6) / 1e6);
  return out;
}

/* One SVG chart for both the hourly view (steps) and the daily track record (line). */
function chart(el, { low, high, low2, high2, forecast, actual, labels, step, label, onHover, mark }) {
  const W = 860, H = step ? 330 : 230, L = 48, R = 8, T = 10, B = 30, n = forecast.length, k = factor();
  const all = [...low, ...high, ...forecast, ...actual.filter((x) => x !== null)].map((x) => x * k);
  const ys = ticks(Math.min(0, ...all), Math.max(...all)), y0 = ys[0], y1 = ys.at(-1);
  const x = (i) => L + ((W - L - R) * i) / (step ? n : n - 1);
  const y = (v) => T + (H - T - B) * (1 - (v * k - y0) / (y1 - y0));
  const pts = (a, back) => {
    const p = a.flatMap((v, i) => (v === null ? [] : step ? [[x(i), y(v)], [x(i + 1), y(v)]] : [[x(i), y(v)]]));
    return (back ? p.reverse() : p).map((q) => q.map((c) => c.toFixed(1)).join()).join(" ");
  };
  const band = (a, b, c) => `<polygon class="${c}" points="${pts(a)} ${pts(b, true)}"/>`;
  const known = actual.some((v) => v !== null);
  el.innerHTML = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${label}">
    ${ys.map((v) => `<line class="${v === 0 ? "zero" : "grid"}" x1="${L}" x2="${W - R}" y1="${y(v / k)}" y2="${y(v / k)}"/><text x="${L - 7}" y="${y(v / k) + 4}" text-anchor="end">${FMT.format(v)}</text>`).join("")}
    ${band(low, high, "b80")}${low2 ? band(low2, high2, "b50") : ""}
    ${mark ? `<rect class="window" x="${x(mark[0])}" width="${x(mark[1]) - x(mark[0])}" y="${T}" height="${H - T - B}"/>` : ""}
    <polyline class="f" points="${pts(forecast)}"/>${known ? `<polyline class="a" points="${pts(actual)}"/>` : ""}
    ${labels.map(([i, t]) => `<text x="${x(i)}" y="${H - 8}" text-anchor="${x(i) > W - 30 ? "end" : "middle"}">${t}</text>`).join("")}
    <rect class="cursor" y="${T}" height="${H - T - B}" width="0"/></svg>`;
  if (!onHover) return;
  const svg = el.firstChild, cursor = svg.querySelector(".cursor");
  const move = (e) => {
    const r = svg.getBoundingClientRect(), i = Math.floor((((e.clientX - r.left) / r.width) * W - L) / ((W - L - R) / n));
    if (i < 0 || i >= n) return;
    cursor.setAttribute("x", x(i)); cursor.setAttribute("width", x(i + 1) - x(i)); onHover(i);
  };
  svg.addEventListener("pointermove", move); svg.addEventListener("pointerdown", move);
  svg.addEventListener("pointerleave", () => { cursor.setAttribute("width", 0); onHover(null); });
}

function plan(d) {
  const price = d.actual || d.forecast, need = Math.min(12, Math.max(1, Math.round(+$("hours").value || 1)));
  const energy = Math.max(0, +$("energy").value || 0), from = +$("from").value, to = +$("to").value;
  if (to - from < need) return null;
  let best = null;
  for (let s = from; s + need <= to; s++) {
    const mean = average(price.slice(s, s + need));
    if (!best || mean < best.mean) best = { s, e: s + need, mean };
  }
  const kr = (x) => ((x * factor() * energy) / 100).toFixed(2);
  return { ...best, cost: kr(best.mean), usual: kr(average(price)), saves: average(price) - best.mean, kr, energy };
}

function render() {
  const z = zone(), d = current(), known = d.actual !== null, s = data.scores.zones[state.zone];
  $("zones").innerHTML = Object.entries(data.zones).map(([id, q]) => `<button role="radio" aria-checked="${id === state.zone}" data-zone="${id}">${q.city}<small>${id}</small></button>`).join("");
  $("days").innerHTML = shownDays().map((q) => {
    const short = dayName(q.day).split(",")[0].split(" ")[0];
    return `<button role="tab" aria-selected="${q.day === state.day}" data-day="${q.day}">${short}<small>${q.actual ? "price set" : "forecast"}</small></button>`;
  }).join("");
  $("title").textContent = `${dayName(d.day)} in ${z.city}`;
  $("mean").textContent = ore(known ? average(d.actual) : d.mean);
  $("range").textContent = known
    ? `The price is set. From data available before the auction the model says ${ore(d.mean)}, ${ore(Math.abs(d.mean - average(d.actual)))} øre too ${d.mean > average(d.actual) ? "high" : "low"}.`
    : `80% likely to land between ${ore(d.mean_low)} and ${ore(d.mean_high)}.`;
  const price = d.actual || d.forecast, cheap = price.indexOf(Math.min(...price)), dear = price.indexOf(Math.max(...price));
  const facts = [["Cheapest hour", `${hour(cheap)}, ${ore(price[cheap])} øre`], ["Dearest hour", `${hour(dear)}, ${ore(price[dear])} øre`]];
  if (!known) facts.push(["Confidence", z.confidence], ["Typical error per hour", `${ore(z.typical_error)} øre`]);
  facts.push(["Reservoirs", `${pct(z.reservoir[0])} full`]);
  $("facts").innerHTML = facts.map(([a, b]) => `<dt>${a}</dt><dd>${b}</dd>`).join("");
  $("legend").innerHTML = `${known ? '<span class="key actual"></span>Actual price' : ""}<span class="key forecast"></span>Forecast<span class="key band50"></span>50% range<span class="key band80"></span>80% range<span class="key pick"></span>Cheapest window<span>(øre/kWh)</span>`;

  const p = plan(d);
  const readout = (i) => {
    $("readout").textContent = i === null ? "Point at the chart to read an hour."
      : `${hour(i)} to ${hour(i + 1)}: ${known ? `price ${ore(d.actual[i])}, ` : ""}forecast ${ore(d.forecast[i])}, 80% range ${ore(d.q10[i])} to ${ore(d.q90[i])} øre/kWh`;
  };
  chart($("chart"), {
    low: d.q10, high: d.q90, low2: d.q25, high2: d.q75, forecast: d.forecast, actual: d.actual || [], step: true, onHover: readout,
    mark: p && [p.s, p.e], labels: [0, 3, 6, 9, 12, 15, 18, 21, 24].map((h) => [h, String(h).padStart(2, "0")]),
    label: `Hourly price in ${z.city}, ${dayName(d.day)}`,
  });
  readout(null);

  $("advice").innerHTML = p
    ? `Run it from <strong>${hour(p.s)} to ${hour(p.e)}</strong>: about <strong>${p.cost} kr</strong> for ${p.energy} kWh, against ${p.usual} kr at the day's average price.`
    : "That does not fit. Allow more time or fewer hours.";
  $("advice-note").textContent = known ? "Based on prices already set for this day."
    : `Based on the forecast. In testing, running in the 4 hours the forecast ranked cheapest captured ${pct(s.saving / s.saving_perfect)} of the saving possible in ${z.city} with perfect knowledge.`;

  const o = data.scores.overall, test = data.scores;
  $("accuracy-text").innerHTML = `Tested on ${FMT.format(test.days)} days the models were not tuned on. In ${z.city} the forecast missed the hourly price by <strong>${ore(s.mae)} øre</strong> on average, when prices averaged ${ore(s.mean_price)} øre. Assuming tomorrow repeats today missed by ${ore(s.mae_yesterday)} øre, so the forecast is <strong>${pct(s.improvement)} better</strong>. The 80% range held the real price ${pct(s.cover80)} of the time. It called the direction of larger price moves right ${pct(s.direction_big_moves)} of the time.`;
  const past = z.days.slice(-31), stride = 5;
  chart($("track"), {
    low: past.map((q) => q.mean_low), high: past.map((q) => q.mean_high), forecast: past.map((q) => q.mean),
    actual: past.map((q) => (q.actual ? average(q.actual) : null)), step: false, label: `Forecast and actual daily average in ${z.city}, last 30 days`,
    labels: past.map((q, i) => [i, `${+q.day.slice(8)}/${+q.day.slice(5, 7)}`]).filter(([i]) => i % stride === 0 && i > 0),
  });
  $("scores").innerHTML = `<tr><th>Zone</th><th>Average miss, øre</th><th>Same as yesterday</th><th>Better by</th><th>80% range held</th></tr>` +
    Object.entries(test.zones).map(([id, q]) => {
      const f = (data.nok_per_eur / 10) * (state.vat ? 1 + data.zones[id].vat : 1);
      return `<tr class="${id === state.zone ? "on" : ""}"><td>${data.zones[id].city}</td><td>${(q.mae * f).toFixed(1)}</td><td>${(q.mae_yesterday * f).toFixed(1)}</td><td>${pct(q.improvement)}</td><td>${pct(q.cover80)}</td></tr>`;
    }).join("");
  $("live").textContent = `Test period ${test.first_day} to ${test.last_day}, converted at today's exchange rate. ` + (data.live.days
    ? `Since launch: ${data.live.days} days logged before their auction, average miss ${((data.live.mae * data.nok_per_eur) / 10).toFixed(1)} øre before VAT against ${((data.live.mae_yesterday * data.nok_per_eur) / 10).toFixed(1)} for "same as yesterday".`
    : "Live forecasts are logged before each auction and will be scored here as prices come in.");
  $("weights").innerHTML = `<p>How much each model counts in ${z.city} now</p>` + Object.entries(z.weights).sort((a, b) => b[1] - a[1])
    .map(([n, w]) => `<span>${n.replace("LEAR", "Regression,").replace("d", (m, i, t) => (/\d$/.test(t.slice(0, i)) ? " days" : m))}</span><i style="width:${w * 100}%"></i><span>${pct(w)}</span>`).join("");
  $("issued").textContent = `Updated ${new Date(data.issued).toLocaleString("en-GB", { dateStyle: "long", timeStyle: "short", timeZone: "Europe/Oslo" })} Oslo time.`;
}

function start(json) {
  data = json;
  if (!data.zones[state.zone]) state.zone = "NO1";
  const days = shownDays().map((d) => d.day);
  state.day = days.includes(osloDate(1)) ? osloDate(1) : days.at(-1);
  const options = (a, b, on) => Array.from({ length: b - a + 1 }, (_, i) => `<option value="${a + i}"${a + i === on ? " selected" : ""}>${hour(a + i)}</option>`).join("");
  $("from").innerHTML = options(0, 23, 0); $("to").innerHTML = options(1, 24, 24);
  document.addEventListener("click", (e) => {
    const b = e.target.closest("button[data-zone],button[data-day]");
    if (!b) return;
    const key = b.dataset.zone ? "zone" : "day";
    state[key] = b.dataset[key];
    if (key === "zone") localStorage.setItem("zone", state.zone);
    render();
    document.querySelector(`[data-${key}="${state[key]}"]`).focus();
  });
  $("vat").addEventListener("change", (e) => { state.vat = e.target.checked; render(); });
  $("plan").addEventListener("input", render);
  render();
}

fetch("data.json", { cache: "no-cache" }).then((r) => {
  if (!r.ok) throw new Error(r.status);
  return r.json();
}).then(start).catch(() => { document.querySelector("main").innerHTML = "<h1>The forecast could not be loaded. Try again in a few minutes.</h1>"; });
