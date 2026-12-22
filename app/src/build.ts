import { cp, rm } from "node:fs/promises";

const root = `${import.meta.dir}/..`;

/** Bundle the UI and copy the report into dist/. */
export async function build(): Promise<void> {
  await rm(`${root}/dist`, { recursive: true, force: true });
  await Bun.build({
    entrypoints: [`${root}/src/ui/index.html`],
    outdir: `${root}/dist`,
    minify: true,
    define: { "process.env.NODE_ENV": '"production"' },
  });
  await cp(`${root}/public`, `${root}/dist`, { recursive: true });
}

if (import.meta.main) await build();
