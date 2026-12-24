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

/** Unset and empty mean the same, as Docker Compose passes on empty variables. */
const optional = <S extends z.ZodType>(s: S) =>
  z.preprocess((v) => (v === "" ? undefined : v), s.optional());
const id = optional(z.string());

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
  ZITADEL_ISSUER: optional(z.url()),
  ZITADEL_CLIENT_ID: id,
  /** The Zitadel project that carries the roles below. */
  ZITADEL_PROJECT_ID: id,
  /** Any one of these roles lets a user in through Zitadel. */
  ACCESS_ROLES: list.default(["student", "admin"]),
  /** Any other OpenID Connect server. Without a secret, it is a public client with PKCE. */
  OIDC_ISSUER: optional(z.url()),
  OIDC_CLIENT_ID: id,
  OIDC_CLIENT_SECRET: id,
  OIDC_CLIENT_AUTH: z
    .enum(["client_secret_basic", "client_secret_post"])
    .default("client_secret_basic"),
  /** On the sign-in button: "Continue with …". */
  OIDC_NAME: z.string().default("single sign-on"),
  GOOGLE_CLIENT_ID: id,
  GOOGLE_CLIENT_SECRET: id,
  MICROSOFT_CLIENT_ID: id,
  MICROSOFT_CLIENT_SECRET: id,
  MICROSOFT_TENANT_ID: z.string().default("common"),
  GITHUB_CLIENT_ID: id,
  GITHUB_CLIENT_SECRET: id,
  GITLAB_CLIENT_ID: id,
  GITLAB_CLIENT_SECRET: id,
  GITLAB_ISSUER: z.url().default("https://gitlab.com"),
  DISCORD_CLIENT_ID: id,
  DISCORD_CLIENT_SECRET: id,
  /** Who may sign in other than through Zitadel: addresses and `@domains`. Empty: everyone. */
  ACCESS_EMAILS: z
    .string()
    .default("")
    .transform((v) =>
      v
        .split(",")
        .map((s) => s.trim().toLowerCase())
        .filter(Boolean),
    )
    .refine((v) => v.every((s) => /^[^@\s]*@[^@\s]+$/.test(s)), {
      message: "takes addresses (alex@example.com) and domains (@example.com)",
    }),
  /** Minutes without edits after which a new version is saved. */
  VERSION_IDLE_MINUTES: z.coerce.number().positive().default(5),
  /** A language server using more memory than this is restarted. */
  TINYMIST_MAX_MB: z.coerce.number().int().min(256).default(3072),
});

/** Variables that only work together. */
const SETS = [
  ["ZITADEL_ISSUER", "ZITADEL_CLIENT_ID", "ZITADEL_PROJECT_ID"],
  ["OIDC_ISSUER", "OIDC_CLIENT_ID"],
  ["GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET"],
  ["MICROSOFT_CLIENT_ID", "MICROSOFT_CLIENT_SECRET"],
  ["GITHUB_CLIENT_ID", "GITHUB_CLIENT_SECRET"],
  ["GITLAB_CLIENT_ID", "GITLAB_CLIENT_SECRET"],
  ["DISCORD_CLIENT_ID", "DISCORD_CLIENT_SECRET"],
] as const;

const checked = schema.superRefine((env, ctx) => {
  for (const set of SETS) {
    const missing = set.filter((k) => !env[k]);
    if (missing.length && missing.length < set.length)
      for (const k of missing)
        ctx.addIssue({ code: "custom", path: [k], message: `is needed with ${set[0]}` });
  }
  if (env.NODE_ENV === "production" && SETS.every((set) => !env[set[0]]))
    ctx.addIssue({ code: "custom", message: "set up at least one way to sign in" });
});

export type Env = z.infer<typeof schema>;

export function loadEnv(source: NodeJS.ProcessEnv = process.env): Env {
  const parsed = checked.safeParse(source);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `  ${i.path.join(".")}: ${i.message}`).join("\n");
    throw new Error(`Invalid environment:\n${issues}`);
  }
  return parsed.data;
}
