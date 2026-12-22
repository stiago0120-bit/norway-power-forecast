import { build } from "./build";
import { createServer } from "./server";

if (!(await Bun.file(`${import.meta.dir}/../dist/index.html`).exists())) await build();
const server = (await createServer()).listen(Number(process.env.PORT ?? 3000));
console.log(`Powercast on http://localhost:${server.server?.port}, API docs at /openapi`);
