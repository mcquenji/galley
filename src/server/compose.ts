import path from "node:path";
import type { Deps } from "./api.js";
import {
  AccessService,
  DEFAULT_OUTAGE_GRACE_MS,
  DEFAULT_RECHECK_MS,
  ZITADEL_PROVIDER_ID,
} from "./auth/access.js";
import { createAuth } from "./auth/auth.js";
import { providersFrom } from "./auth/providers.js";
import { createZitadelRefresher } from "./auth/zitadel.js";
import type { Db } from "./db/index.js";
import type { Env } from "./env.js";
import type { Logger } from "./logger.js";
import { Exports } from "./projects/exports.js";
import { Projects } from "./projects/service.js";
import { Starters } from "./projects/starters.js";
import { Universe } from "./projects/universe.js";
import { Versions } from "./projects/versions.js";
import { Rooms } from "./rooms/rooms.js";
import { createTickets } from "./tickets.js";
import { Engines } from "./tools/engines.js";
import { Runner } from "./tools/runner.js";

/** Builds every service from the configuration. */
export async function compose(env: Env, db: Db, log: Logger): Promise<Deps> {
  const runner = new Runner({
    toolsDir: path.resolve(env.TOOLS_DIR),
    dataDir: path.resolve(env.DATA_DIR),
  });
  await runner.init();
  const engines = new Engines(runner);

  const providers = providersFrom(env);
  const access = new AccessService(
    db,
    {
      projectId: env.ZITADEL_PROJECT_ID ?? null,
      roles: env.ACCESS_ROLES,
      providers: providers.list.map((p) => p.id).filter((id) => id !== ZITADEL_PROVIDER_ID),
      emails: env.ACCESS_EMAILS,
      recheckAfterMs: DEFAULT_RECHECK_MS,
      outageGraceMs: DEFAULT_OUTAGE_GRACE_MS,
    },
    log,
  );
  if (env.ZITADEL_ISSUER && env.ZITADEL_CLIENT_ID)
    access.refreshIdToken = createZitadelRefresher({
      db,
      issuer: env.ZITADEL_ISSUER,
      clientId: env.ZITADEL_CLIENT_ID,
    });
  if (access.isOpen)
    log.warn("everyone with an account at a sign-in provider can use Galley: see ACCESS_EMAILS");
  const auth = createAuth({
    db,
    access,
    baseURL: env.BETTER_AUTH_URL,
    secret: env.BETTER_AUTH_SECRET,
    providers,
    rateLimit: env.NODE_ENV !== "test",
  });

  const rooms = new Rooms({ db, log, engines, tinymistMaxMb: env.TINYMIST_MAX_MB });
  access.onRevoked = (userId) => {
    void rooms.all().then((all) => {
      for (const r of all) r.disconnect((c) => c.userId === userId, "Your access ended.");
    });
  };
  const starters = new Starters(path.resolve(env.STARTERS_DIR), engines);
  const universe = new Universe(engines.typst);
  const projects = new Projects(db, rooms, starters, universe, !access.isOpen);
  const versions = new Versions(db, rooms, log, env.VERSION_IDLE_MINUTES * 60_000);
  return {
    db,
    auth,
    signInProviders: providers.list,
    access,
    rooms,
    projects,
    versions,
    exports: new Exports(engines, versions),
    starters,
    universe,
    tickets: createTickets(env.BETTER_AUTH_SECRET),
    baseURL: env.BETTER_AUTH_URL,
    log,
  };
}
