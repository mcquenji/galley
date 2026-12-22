import pino from "pino";

/**
 * Secrets must never reach the logs. Redaction is the backstop; code should
 * not log credential material in the first place.
 */
export const REDACT_PATHS = [
  "password",
  "*.password",
  "totp",
  "*.totp",
  "secret",
  "*.secret",
  "token",
  "*.token",
  "accessToken",
  "*.accessToken",
  "refreshToken",
  "*.refreshToken",
  "idToken",
  "*.idToken",
  "req.headers.authorization",
  "req.headers.cookie",
  'res.headers["set-cookie"]',
];

export function createLogger(level = "info", pretty = false) {
  return pino({
    level,
    redact: { paths: REDACT_PATHS, censor: "[redacted]" },
    ...(pretty ? { transport: { target: "pino-pretty", options: { colorize: true } } } : {}),
  });
}

export type Logger = pino.Logger;
