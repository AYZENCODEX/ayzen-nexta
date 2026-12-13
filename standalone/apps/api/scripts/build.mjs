import path from "node:path";
import { build } from "esbuild";

/**
 * API build: one bundled ESM file at dist/index.mjs.
 * `pg` and `express` stay external (native/CJS), everything else is inlined —
 * the same shape the monolith's artifacts/api-server build.mjs uses, minus the
 * pnpm alias table that bundled every monolith internal package.
 */
const root = path.resolve(import.meta.dirname, "..");

await build({
  entryPoints: [path.join(root, "src/index.ts")],
  outfile: path.join(root, "dist/index.mjs"),
  bundle: true,
  platform: "node",
  target: "node20",
  format: "esm",
  sourcemap: true,
  external: ["pg", "express", "drizzle-orm"],
  banner: {
    js: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);",
  },
  logLevel: "info",
});
