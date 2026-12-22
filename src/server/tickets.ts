import { createHmac, timingSafeEqual } from "node:crypto";

/**
 * Short-lived signed links, for places that cannot send a session cookie: the
 * sandboxed preview frame, and downloads handed out by agents.
 */
export function createTickets(secret: string, now: () => number = Date.now) {
  const sign = (body: string) =>
    createHmac("sha256", secret).update(`ticket:${body}`).digest("base64url");
  return {
    issue(kind: string, data: Record<string, string>, ttlMs: number) {
      const body = Buffer.from(JSON.stringify({ ...data, kind, exp: now() + ttlMs })).toString(
        "base64url",
      );
      return `${body}.${sign(body)}`;
    },
    read(kind: string, ticket: string): Record<string, string> | null {
      const [body, mac] = ticket.split(".");
      if (!body || !mac) return null;
      const want = Buffer.from(sign(body));
      const have = Buffer.from(mac);
      if (want.length !== have.length || !timingSafeEqual(want, have)) return null;
      const data = JSON.parse(Buffer.from(body, "base64url").toString()) as {
        kind: string;
        exp: number;
      } & Record<string, string>;
      return data.kind === kind && data.exp > now() ? data : null;
    },
  };
}
export type Tickets = ReturnType<typeof createTickets>;
