import type { Server } from "node:http";
import path from "node:path";
import { serve } from "@hono/node-server";
import { createApp } from "./app.js";
import { deleteUnusedClients } from "./auth/connections.js";
import { compose } from "./compose.js";
import { createDb, runMigrations } from "./db/index.js";
import { loadEnv } from "./env.js";
import { createLogger } from "./logger.js";
import { mountSockets } from "./sockets.js";

const env = loadEnv();
const log = createLogger(env.LOG_LEVEL, env.NODE_ENV === "development");
const { db, pool } = createDb(env.DATABASE_URL);
pool.on("error", (err) => log.error({ err }, "database connection lost"));

// The old container keeps serving during a deployment, so migrations must stay additive.
await runMigrations(db, path.resolve(env.MIGRATIONS_DIR));

const deps = await compose(env, db, log);

let stopping = false;
const app = createApp({
  deps,
  publicDir: path.resolve(env.PUBLIC_DIR),
  drawioDir: path.resolve(env.TOOLS_DIR, "drawio"),
  pdfjsDir: path.resolve(env.TOOLS_DIR, "pdfjs"),
  ready: async () => {
    if (stopping) return false;
    return pool.query("select 1").then(
      () => true,
      () => false,
    );
  },
});
const server = serve({ fetch: app.fetch, port: env.PORT }, (info) =>
  log.info({ port: info.port }, "Galley is listening"),
) as Server;
mountSockets(server, deps);
deps.versions.start();
const cleanup = setInterval(
  () => {
    void deleteUnusedClients(db).catch((err) => log.error({ err }, "cleanup failed"));
  },
  6 * 60 * 60_000,
);

// One forgotten promise must not take everybody's open documents down.
process.on("unhandledRejection", (err) => log.error({ err }, "unhandled rejection"));

// Containers are stopped with SIGTERM: save every open document first.
for (const signal of ["SIGTERM", "SIGINT"] as const)
  process.on(signal, () => {
    if (stopping) return;
    stopping = true;
    clearInterval(cleanup);
    deps.versions.stop();
    server.close();
    void deps.rooms
      .shutdown()
      .catch((err) => log.error({ err }, "shutdown failed"))
      .then(() => pool.end())
      .finally(() => process.exit(0));
    setTimeout(() => process.exit(1), 9_000).unref();
  });
