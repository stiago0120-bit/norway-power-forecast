"""Build the report page, its figures and the PDF from the backtest. Run from the repo root."""

import re
import subprocess
from pathlib import Path

import latex2mathml.converter
import markdown
import matplotlib
import numpy as np
import pandas as pd

from powercast.backtest import EXPERTS, load_history
from powercast.data import ZONES, connect
from powercast.evaluate import TEST_START, assemble, report
from powercast.features import load_panel
from powercast.forecast import CITIES

matplotlib.use("svg")
import matplotlib.pyplot as plt  # noqa: E402

WEB = Path("web")
TEST_END = "2026-12-23"
ACCENT, WARM, GREY = "#0b6e69", "#c2410c", "#9aa8a5"
plt.rcParams.update(
    {
        "font.family": "sans-serif",
        "font.size": 10,
        "axes.spines.top": False,
        "axes.spines.right": False,
        "axes.edgecolor": GREY,
        "axes.grid": True,
        "axes.axisbelow": True,
        "grid.color": "#e3e9e7",
        "svg.fonttype": "path",
        "svg.hashsalt": "powercast",
        "figure.constrained_layout.use": True,
    }
)


def save(fig, name: str) -> None:
    (WEB / "figures").mkdir(exist_ok=True)
    fig.savefig(WEB / "figures" / f"{name}.svg", metadata={"Date": None})
    plt.close(fig)


def figures(p, f, scores) -> None:
    keep = (f.days >= TEST_START) & (f.days < TEST_END)
    y, c, q = f.actual[keep], f.centre[keep], f.quantiles[keep]

    fig, ax = plt.subplots(figsize=(8, 3))
    monthly = pd.DataFrame(p.price[:-1, :5].mean(2), index=p.days[:-1]).resample("MS").mean()
    colours = ["#0b6e69", "#c2410c", "#4f6fad", "#8a5fa8", "#6ba39e"]
    for z, city in enumerate(CITIES):
        ax.plot(monthly.index, monthly[z], color=colours[z], label=f"{city} ({ZONES[z]})", lw=1.8)
    ax.set_ylabel("EUR/MWh")
    ax.legend(frameon=False, ncols=3, fontsize=9)
    save(fig, "prices")

    rows = {
        "Same as yesterday": scores["overall"]["mae_yesterday"],
        **dict(sorted(scores["models"].items(), key=lambda kv: -kv[1])),
    }
    names = {f"LEAR {w}d": f"Regression, {w} days" for w in (120, 365, 1000)}
    fig, ax = plt.subplots(figsize=(8, 3.2))
    labels = [names.get(k, k) for k in rows]
    colour = [GREY] + ["#9ccbc6"] * (len(rows) - 2) + [ACCENT]
    bars = ax.barh(labels[::-1], list(rows.values())[::-1], color=colour[::-1])
    ax.bar_label(bars, fmt="%.1f", padding=4)
    ax.grid(axis="y", visible=False)
    ax.set_xlabel("Average miss, EUR/MWh")
    save(fig, "models")

    quarter = pd.PeriodIndex(f.days[keep], freq="Q").astype(str)
    table = (
        pd.DataFrame(
            {
                "naive": np.abs(f.yesterday[keep] - y).mean((1, 2)),
                "model": np.abs(c - y).mean((1, 2)),
            }
        )
        .groupby(np.array(quarter))
        .mean()
    )
    fig, ax = plt.subplots(figsize=(8, 2.8))
    x = np.arange(len(table))
    ax.bar(x - 0.2, table.naive, 0.38, color=GREY, label="Same as yesterday")
    ax.bar(x + 0.2, table.model, 0.38, color=ACCENT, label="Powercast")
    ax.set_xticks(x, [t.replace("Q", " Q") for t in table.index])
    ax.grid(axis="x", visible=False)
    ax.set_ylabel("Average miss, EUR/MWh")
    ax.legend(frameon=False)
    save(fig, "quarters")

    fig, axes = plt.subplots(1, 2, figsize=(8, 3.3), width_ratios=[1, 1.2])
    levels = [("cover50", 50), ("cover80", 80), ("cover90", 90)]
    axes[0].plot([40, 100], [40, 100], color=GREY, lw=1)
    for zone in scores["zones"].values():
        axes[0].plot(
            [v for _, v in levels], [zone[k] * 100 for k, _ in levels], "o", color=ACCENT, alpha=0.5
        )
    axes[0].set(xlabel="Promised coverage, %", ylabel="Actual coverage, %", title="Five zones")
    error = np.abs(c - y)
    for k, (name, colour) in enumerate([("High", ACCENT), ("Medium", "#9ccbc6"), ("Low", WARM)]):
        values = [scores["zones"][z]["error_by_confidence"][k] for z in ZONES]
        axes[1].bar(np.arange(5) + (k - 1) * 0.27, values, 0.25, color=colour, label=name)
    axes[1].set_xticks(range(5), CITIES, fontsize=7.5)
    axes[1].set(ylabel="Average miss, EUR/MWh", title="Error by stated confidence")
    axes[1].grid(axis="x", visible=False)
    axes[1].set_ylim(0, 22)
    axes[1].legend(frameon=False, fontsize=9, ncols=3, loc="upper center")
    save(fig, "reliability")

    # A typical day (error closest to the median) next to the worst one.
    daily = error.mean(2)
    typical = np.unravel_index(np.argmin(np.abs(daily - np.median(daily))), daily.shape)
    worst = np.unravel_index(np.argmax(daily), daily.shape)
    fig, axes = plt.subplots(1, 2, figsize=(8, 3.1))
    for ax, (t, z), kind in zip(axes, [typical, worst], ["Typical", "Worst"], strict=True):
        edge = np.arange(25)
        ax.stairs(
            q[t, 5, z], edge, baseline=q[t, 1, z], fill=True, color="#cfe5e2", label="80% range"
        )
        ax.stairs(c[t, z], edge, baseline=None, color=ACCENT, lw=2, label="Forecast")
        ax.stairs(y[t, z], edge, baseline=None, color=WARM, lw=2, label="Actual")
        day = f.days[keep][t]
        ax.set_title(f"{kind}: {CITIES[z]}, {day.day} {day:%B %Y}", fontsize=10)
        ax.set_xticks(range(0, 25, 6))
        ax.set_xlabel("Hour")
    axes[0].set_ylabel("EUR/MWh")
    axes[0].legend(frameon=False, fontsize=9)
    save(fig, "examples")


def zone_table(scores) -> str:
    head = (
        "| Zone | Mean price | Powercast | Same as yesterday | Improvement "
        "| Daily average | 80% range held |\n|---|--:|--:|--:|--:|--:|--:|\n"
    )
    return head + "\n".join(
        f"| {city} ({zone}) | {s['mean_price']:.1f} | **{s['mae']:.1f}** "
        f"| {s['mae_yesterday']:.1f} | {s['improvement']:.0%} | {s['daily_mae']:.1f} "
        f"| {s['cover80']:.1%} |"
        for city, (zone, s) in zip(CITIES, scores["zones"].items(), strict=True)
    )


def saving_table(scores) -> str:
    head = (
        "| Zone | Perfect knowledge | Powercast | Yesterday's order | Share captured |\n"
        "|---|--:|--:|--:|--:|\n"
    )
    return head + "\n".join(
        f"| {city} ({zone}) | {s['saving_perfect']:.1f} | **{s['saving']:.1f}** "
        f"| {s['saving_yesterday']:.1f} | {s['saving'] / s['saving_perfect']:.0%} |"
        for city, (zone, s) in zip(CITIES, scores["zones"].items(), strict=True)
    )


def fill(text: str, scores: dict) -> str:
    """Replace {{path}} with a number from the scores, so text and results cannot disagree."""
    tables = {"zone_table": zone_table(scores), "saving_table": saving_table(scores)}

    def value(match):
        key = match[1]
        if key in tables:
            return tables[key]
        path, percent, digits = re.fullmatch(r"([\w.]+)(%?)(\d?)", key).groups()
        node = {**scores, "o": scores["overall"], "z": scores["zones"]}
        for part in path.split("."):
            node = node[int(part)] if isinstance(node, list) else node[part]
        if isinstance(node, str):
            return node
        if percent:
            return f"{node:.{digits or 0}%}"
        return f"{node:,}" if isinstance(node, int) else f"{node:.1f}"

    return re.sub(r"\{\{([\w.%]+)\}\}", value, text)


def render(text: str) -> str:
    math = []

    def keep(match):
        block = match[1] is not None
        source = match[1] or match[2]
        math.append(
            latex2mathml.converter.convert(source.strip(), display="block" if block else "inline")
        )
        return f"\n\nMATH{len(math) - 1}END\n\n" if block else f"MATH{len(math) - 1}END"

    text = re.sub(r"\$\$(.+?)\$\$|\$([^$\n]+?)\$", keep, text, flags=re.S)
    html = markdown.markdown(text, extensions=["tables"])
    html = re.sub(r"<p>(MATH\d+END)</p>", r'<div class="math">\1</div>', html)
    html = re.sub(r"<p><img (.+?)></p>", r"<figure><img \1></figure>", html)
    html = html.replace("<table>", '<div class="table"><table>').replace(
        "</table>", "</table></div>"
    )
    return re.sub(r"MATH(\d+)END", lambda m: math[int(m[1])], html)


PAGE = """<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Forecasting tomorrow's electricity price in Norway</title>
<link rel="stylesheet" href="style.css"><link rel="stylesheet" href="report.css"></head>
<body><header><a class="brand" href="./"><svg viewBox="0 0 16 16" aria-hidden="true">
<path d="M9 1 3 9h4l-1 6 7-9H9z"/></svg>Powercast</a></header>
<main class="report">{body}</main></body></html>
"""


def main() -> None:
    with connect(read_only=True) as con:
        p = load_panel(con)
        days, experts = load_history(con)
    f = assemble(p, days, experts)
    scores = report(f, EXPERTS, end=TEST_END)
    figures(p, f, scores)
    text = fill(Path("report/report.md").read_text(), scores)
    (WEB / "report.html").write_text(PAGE.format(body=render(text)))
    subprocess.run(
        [
            "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
            "--headless=new",
            "--no-pdf-header-footer",
            f"--print-to-pdf={WEB / 'report.pdf'}",
            str((WEB / "report.html").resolve().as_uri()),
        ],
        check=True,
        capture_output=True,
    )


if __name__ == "__main__":
    main()
