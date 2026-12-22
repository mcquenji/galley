import { defineConfig } from "tsdown";

// Bundle the server into one file so the image needs no node_modules.
export default defineConfig({
  entry: { index: "src/server/index.ts" },
  format: "esm",
  platform: "node",
  target: "node26",
  outDir: "dist/server",
  clean: true,
  sourcemap: true,
  noExternal: [/.*/],
  // Dev-only log prettifier, loaded by pino in a worker when LOG_LEVEL output is pretty.
  external: ["pino-pretty"],
});
