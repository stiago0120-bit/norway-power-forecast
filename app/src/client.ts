import { treaty } from "@elysiajs/eden";
import type { Api } from "./server";

/** Typed client for the API. Dates stay the strings the schema promises, not Date objects. */
export const createClient = (base: string) => treaty<Api>(base, { parseDate: false }).api;
