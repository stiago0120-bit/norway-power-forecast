import { type Static, t } from "elysia";

const hours = t.Array(t.Number(), { minItems: 24, maxItems: 24 });
const nullableHours = t.Union([hours, t.Null()]);

/** One delivery day. Prices are EUR/MWh; `actual` is null until the auction has set them. */
export const Day = t.Object({
  day: t.String({ format: "date" }),
  forecast: hours,
  q10: hours,
  q25: hours,
  q75: hours,
  q90: hours,
  actual: nullableHours,
  mean: t.Number(),
  mean_low: t.Number(),
  mean_high: t.Number(),
});

export const ZoneId = t.UnionEnum(["NO1", "NO2", "NO3", "NO4", "NO5"]);

const Zone = t.Object({
  city: t.String(),
  vat: t.Number(),
  confidence: t.UnionEnum(["High", "Medium", "Low"]),
  typical_error: t.Number(),
  reservoir: t.Array(t.Number(), { minItems: 3 }),
  weights: t.Record(t.String(), t.Number()),
  days: t.Array(Day, { minItems: 1 }),
});

const ZoneScore = t.Object({
  mean_price: t.Number(),
  mae: t.Number(),
  mae_yesterday: t.Number(),
  improvement: t.Number(),
  cover80: t.Number(),
  direction_big_moves: t.Number(),
  saving: t.Number(),
  saving_perfect: t.Number(),
});

const perZone = <T extends Parameters<typeof t.Object>[0][string]>(schema: T) =>
  t.Object({ NO1: schema, NO2: schema, NO3: schema, NO4: schema, NO5: schema });

/** The file written by `python -m powercast.forecast`. Fields not listed here are dropped. */
export const Forecast = t.Object({
  issued: t.String(),
  target: t.String({ format: "date" }),
  nok_per_eur: t.Number(),
  zones: perZone(Zone),
  scores: t.Object({
    first_day: t.String(),
    last_day: t.String(),
    days: t.Number(),
    zones: perZone(ZoneScore),
  }),
  live: t.Object({
    days: t.Number(),
    mae: t.Optional(t.Number()),
    mae_yesterday: t.Optional(t.Number()),
    cover80: t.Optional(t.Number()),
  }),
});

export const PlanQuery = t.Object({
  zone: ZoneId,
  day: t.Optional(t.String({ format: "date", description: "Defaults to the forecast day" })),
  hours: t.Integer({ minimum: 1, maximum: 12, default: 4 }),
  kwh: t.Number({ minimum: 0, maximum: 1000, default: 20 }),
  from: t.Integer({ minimum: 0, maximum: 23, default: 0 }),
  to: t.Integer({ minimum: 1, maximum: 24, default: 24 }),
  vat: t.Boolean({ default: true }),
});

export const Plan = t.Object({
  start: t.Integer(),
  end: t.Integer(),
  cost: t.Number({ description: "NOK for the cheapest window" }),
  usual: t.Number({ description: "NOK at the day's average price" }),
});

export type Day = Static<typeof Day>;
export type Zone = Static<typeof Zone>;
export type ZoneId = Static<typeof ZoneId>;
export type Forecast = Static<typeof Forecast>;
export type Plan = Static<typeof Plan>;
