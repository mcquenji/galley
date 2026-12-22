import { z } from "zod";

const list = z
  .string()
  .transform((v) =>
    v
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean),
  )
  .refine((v) => v.length > 0, "needs at least one value");

const schema = z.object({
  NODE_ENV: z.enum(["development", "production", "test"]).default("development"),
  PORT: z.coerce.number().int().positive().default(3000),
  LOG_LEVEL: z.enum(["fatal", "error", "warn", "info", "debug", "trace"]).default("info"),
  PUBLIC_DIR: z.string().default("dist/public"),
  MIGRATIONS_DIR: z.string().default("drizzle"),
  STARTERS_DIR: z.string().default("starters"),
  /** Holds the `typst` and `tinymist` binaries and the `drawio` web app. */
  TOOLS_DIR: z.string().default(".tools"),
  /** Package cache and working copies. Everything in it can be rebuilt. */
  DATA_DIR: z.string().default(".data"),
  DATABASE_URL: z.url(),
  /** Public origin, e.g. https://galley.example.com. Used for redirects, cookies and OAuth. */
  BETTER_AUTH_URL: z.url(),
  BETTER_AUTH_SECRET: z.string().min(32),
  ZITADEL_ISSUER: z.url(),
  ZITADEL_CLIENT_ID: z.string().min(1),
  /** The Zitadel project that carries the roles below. */
  ZITADEL_PROJECT_ID: z.string().min(1),
  /** Any one of these roles lets a user in. */
  ACCESS_ROLES: list.default(["student", "admin"]),
  /** Minutes without edits after which a new version is saved. */
  VERSION_IDLE_MINUTES: z.coerce.number().positive().default(5),
  /** A language server using more memory than this is restarted. */
  TINYMIST_MAX_MB: z.coerce.number().int().min(256).default(3072),
});

export type Env = z.infer<typeof schema>;

export function loadEnv(source: NodeJS.ProcessEnv = process.env): Env {
  const parsed = schema.safeParse(source);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `  ${i.path.join(".")}: ${i.message}`).join("\n");
    throw new Error(`Invalid environment:\n${issues}`);
  }
  return parsed.data;
}
