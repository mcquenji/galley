import { describe, expect, test } from "vitest";
import { microsoftVerified, providersFrom } from "./auth/providers.js";
import { loadEnv } from "./env.js";

const base = {
  NODE_ENV: "production",
  DATABASE_URL: "postgres://localhost/galley",
  BETTER_AUTH_URL: "https://galley.example.com",
  BETTER_AUTH_SECRET: "x".repeat(32),
};
const names = (more: Record<string, string>) =>
  providersFrom(loadEnv({ ...base, ...more })).list.map((p) => p.name);

describe("sign-in configuration", () => {
  test("offers what is set up, and treats empty as unset", () => {
    expect(
      names({
        ZITADEL_ISSUER: "",
        OIDC_ISSUER: "https://idp.example.com/realms/x/",
        OIDC_CLIENT_ID: "a",
        OIDC_NAME: "Keycloak",
        GITHUB_CLIENT_ID: "a",
        GITHUB_CLIENT_SECRET: "b",
      }),
    ).toEqual(["Keycloak", "GitHub"]);
  });
  test("half a provider, or none, stops the start", () => {
    expect(() => names({ GITHUB_CLIENT_ID: "a" })).toThrow(/GITHUB_CLIENT_SECRET/);
    expect(() => names({ ZITADEL_ISSUER: "https://idp.example.com" })).toThrow(/ZITADEL_CLIENT_ID/);
    expect(() => names({})).toThrow(/at least one way to sign in/);
  });
  test("a typo in the allowlist does not open or close the door silently", () => {
    const github = { GITHUB_CLIENT_ID: "a", GITHUB_CLIENT_SECRET: "b" };
    expect(() => names({ ...github, ACCESS_EMAILS: "example.com" })).toThrow(/ACCESS_EMAILS/);
    expect(loadEnv({ ...base, ...github, ACCESS_EMAILS: " @Example.com, a@b.c " })).toMatchObject({
      ACCESS_EMAILS: ["@example.com", "a@b.c"],
    });
  });
  test("Microsoft addresses count only where Microsoft or the host vouches for them", () => {
    expect(microsoftVerified({ tid: "other" }, "common")).toBe(false);
    expect(microsoftVerified({ tid: "other", xms_edov: "1" }, "common")).toBe(true);
    expect(microsoftVerified({ tid: "9188040d-6c67-4c5b-b112-36a304b66dad" }, "common")).toBe(true);
    expect(microsoftVerified({ tid: "mine" }, "mine")).toBe(true);
  });
});
