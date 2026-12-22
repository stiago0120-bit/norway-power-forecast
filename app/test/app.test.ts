import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { treaty } from "@elysiajs/eden";
import { createClient } from "../src/client";
import { cheapestWindow, hourTones, orePerKwh } from "../src/price";
import type { Day, Forecast } from "../src/schema";
import { createApi, forecastSource } from "../src/server";

const flat = (value: number) => Array<number>(24).fill(value);
const day = (date: string, actual: number[] | null): Day => ({
  day: date,
  forecast: flat(100).with(5, 40).with(6, 60),
  q10: flat(80),
  q25: flat(90),
  q75: flat(110),
  q90: flat(120),
  actual,
  mean: 95,
  mean_low: 85,
  mean_high: 105,
});
const zone = (city: string, vat: number) => ({
  city,
  vat,
  confidence: "High" as const,
  typical_error: 5,
  reservoir: [0.6, -0.1, 0],
  weights: { Boosting: 1 },
  days: [day("2026-03-01", flat(50).with(20, 10)), day("2026-03-02", null)],
});
const score = {
  mean_price: 50,
  mae: 5,
  mae_yesterday: 8,
  improvement: 0.375,
  cover80: 0.8,
  direction_big_moves: 0.9,
  saving: 8,
  saving_perfect: 10,
};
const each = <T>(value: T) => ({ NO1: value, NO2: value, NO3: value, NO4: value, NO5: value });
const data: Forecast = {
  issued: "2026-03-01T14:00+01:00",
  target: "2026-03-02",
  nok_per_eur: 10,
  zones: { ...each(zone("Oslo", 0.25)), NO4: zone("Tromsø", 0) },
  scores: { first_day: "2025-01-01", last_day: "2026-02-28", days: 424, zones: each(score) },
  live: { days: 0 },
};
const api = treaty(createApi(async () => data)).api;

describe("cheapest window", () => {
  const all = { hours: 2, kwh: 10, from: 0, to: 24 };
  test("finds the lowest consecutive hours inside the limits", () => {
    const prices = flat(100).with(3, 10).with(10, 40).with(11, 40);
    expect(cheapestWindow(prices, { ...all, hours: 1 }, 1)?.start).toBe(3);
    expect(cheapestWindow(prices, all, 1)?.start).toBe(10);
    expect(cheapestWindow(prices, { ...all, from: 6 }, 1)).toMatchObject({ start: 10, end: 12 });
  });
  test("may end at midnight but never after the limit", () => {
    const prices = flat(100).with(22, 1).with(23, 1);
    expect(cheapestWindow(prices, all, 1)).toMatchObject({ start: 22, end: 24 });
    expect(cheapestWindow(prices, { ...all, to: 23 }, 1)?.end).toBeLessThanOrEqual(23);
    expect(cheapestWindow(prices, { ...all, from: 20, to: 21 }, 1)).toBeNull();
  });
  test("handles negative prices", () => {
    const plan = cheapestWindow(flat(-20).with(4, -80), { ...all, hours: 1 }, 1);
    expect(plan).toMatchObject({ start: 4, cost: -8 });
  });
});

test("hours are ranked within the day, and a level day has no cheap or dear hours", () => {
  expect(hourTones([10, 50, 100])).toEqual(["cheap", "normal", "dear"]);
  expect(hourTones([-30, 0, 5])).toEqual(["cheap", "dear", "dear"]);
  expect(hourTones([100, 102, 105])).toEqual(["normal", "normal", "normal"]);
  expect(hourTones([0, 0, 0])).toEqual(["normal", "normal", "normal"]);
});

test("EUR/MWh converts to øre/kWh", () => {
  expect(orePerKwh(10, 0.25) * 80).toBe(100); // 80 EUR/MWh = 800 NOK/MWh = 80 øre, 100 with VAT
});

describe("API", () => {
  test("plan defaults to the forecast day and includes VAT", async () => {
    const { data: plan } = await api.plan.get({
      query: { zone: "NO1", hours: 2, kwh: 10, from: 0, to: 24, vat: true },
    });
    expect(plan).toMatchObject({ start: 5, end: 7 });
    expect(plan?.cost).toBeCloseTo(6.25); // 50 EUR/MWh = 62.5 øre with VAT
  });
  test("plan uses the set price when it exists", async () => {
    const response = await createApi(async () => data).handle(
      new Request("http://x/api/plan?zone=NO4&day=2026-03-01&hours=1&kwh=100"),
    );
    expect(await response.json()).toMatchObject({ start: 20, cost: 10 });
  });
  test.each([
    ["zone=NO9", 422],
    ["zone=NO1&hours=99", 422],
    ["zone=NO1&from=20&to=21&hours=4", 422],
    ["zone=NO1&day=2020-01-01", 404],
  ])("plan rejects %s with %d", async (query, code) => {
    const request = new Request(`http://x/api/plan?${query}`);
    expect((await createApi(async () => data).handle(request)).status).toBe(code);
  });
  test("refuses to serve malformed data", async () => {
    const broken = async () => ({ ...data, target: "soon" });
    const request = new Request("http://x/api/forecast.json");
    expect((await createApi(broken).handle(request)).ok).toBe(false);
  });
});

test("the browser client receives exactly what the server sent", async () => {
  const server = createApi(async () => data).listen(0);
  const client = createClient(`http://localhost:${server.server?.port}`);
  expect((await client["forecast.json"].get()).data).toEqual(data);
  await server.stop();
});

describe("remote source", () => {
  let hits = 0;
  const upstream = Bun.serve({
    port: 0,
    fetch: () => (++hits === 1 ? new Response("no", { status: 503 }) : Response.json(data)),
  });
  let load: () => Promise<Forecast>;
  beforeAll(() => {
    load = forecastSource(upstream.url.href);
  });
  afterAll(() => upstream.stop());
  test("reports a failure, recovers, then caches", async () => {
    await expect(load()).rejects.toThrow("503");
    expect((await load()).target).toBe(data.target);
    await load();
    expect(hits).toBe(2);
  });
});
