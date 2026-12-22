import { existsSync } from "node:fs";
import { openapi } from "@elysiajs/openapi";
import { staticPlugin } from "@elysiajs/static";
import { Elysia, status, t } from "elysia";
import { bestKnown, cheapestWindow, orePerKwh } from "./price";
import { Forecast, Plan, PlanQuery } from "./schema";

const LOCAL = `${import.meta.dir}/../data.json`;
const DIST = `${import.meta.dir}/../dist`;
const PUBLISHED = "https://stiago0120-bit.github.io/norway-power-forecast/api/forecast.json";
const MAX_AGE_MS = 10 * 60 * 1000;

/** Reads the newest forecast: a local file next to the Python job, else the published one. */
export function forecastSource(url = process.env.DATA_URL): () => Promise<Forecast> {
  if (!url && existsSync(LOCAL)) return () => Bun.file(LOCAL).json();
  let cached: { at: number; data: Forecast } | undefined;
  return async () => {
    if (cached && Date.now() - cached.at < MAX_AGE_MS) return cached.data;
    const response = await fetch(url ?? PUBLISHED);
    if (!response.ok) throw new Error(`Forecast source answered ${response.status}`);
    cached = { at: Date.now(), data: (await response.json()) as Forecast };
    return cached.data;
  };
}

export const createApi = (load = forecastSource()) =>
  new Elysia({ prefix: "/api" })
    .get("/forecast.json", load, {
      response: Forecast,
      detail: { summary: "Forecasts, recent prices and measured accuracy for all zones" },
    })
    .get(
      "/plan",
      async ({ query }) => {
        const data = await load();
        const zone = data.zones[query.zone];
        const day = zone.days.find((d) => d.day === (query.day ?? data.target));
        if (!day) return status(404, "No data for that day");
        const factor = orePerKwh(data.nok_per_eur, query.vat ? zone.vat : 0);
        return (
          cheapestWindow(bestKnown(day), query, factor) ??
          status(422, "The hours do not fit between from and to")
        );
      },
      {
        query: PlanQuery,
        response: { 200: Plan, 404: t.String(), 422: t.String() },
        detail: { summary: "Cheapest consecutive hours to use power" },
      },
    );

export type Api = ReturnType<typeof createApi>;

export const createServer = async () =>
  new Elysia()
    .use(openapi({ documentation: { info: { title: "Powercast API", version: "1.0.0" } } }))
    .use(createApi())
    .use(await staticPlugin({ assets: DIST, prefix: "/", directive: "no-cache", maxAge: 0 }));
