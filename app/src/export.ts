/**
 * Static copy of the app for GitHub Pages, which cannot run a server. The data file is the
 * validated response of the same Elysia route the server uses.
 */
import { build } from "./build";
import { createApi } from "./server";

await build();
const response = await createApi().handle(new Request("http://localhost/api/forecast.json"));
if (!response.ok) throw new Error(`Invalid forecast data: ${await response.text()}`);
await Bun.write(`${import.meta.dir}/../dist/api/forecast.json`, await response.text());
