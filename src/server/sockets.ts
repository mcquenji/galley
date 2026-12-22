import { randomUUID } from "node:crypto";
import type { IncomingMessage, Server } from "node:http";
import type { Duplex } from "node:stream";
import { WebSocketServer } from "ws";
import type { Role } from "../shared/protocol.js";
import { authenticate, type Deps } from "./api.js";
import { proxyPreview } from "./rooms/preview.js";

const PING_MS = 25_000;
const RECHECK_MS = 60_000;

/** The two sockets: one per open editor, one per open preview. */
export function mountSockets(server: Server, deps: Deps, recheckMs = RECHECK_MS) {
  const wss = new WebSocketServer({ noServer: true, maxPayload: 32 * 1024 * 1024 });
  const origin = new URL(deps.baseURL).origin;

  const refuse = (socket: Duplex, status: string) => {
    socket.end(`HTTP/1.1 ${status}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
  };

  server.on("upgrade", (req: IncomingMessage, socket: Duplex, head: Buffer) => {
    socket.on("error", () => {});
    void upgrade(req, socket, head).catch((err) => {
      deps.log.error({ err }, "socket failed");
      refuse(socket, "500 Internal Server Error");
    });
  });

  /** Why an open editor has to close, if it does. */
  async function accessEnded(headers: Headers, project: string, role: Role) {
    const a = await authenticate(deps, headers);
    if (!a.ok) return a.status === 401 ? "You signed out." : a.message;
    const now = await deps.projects.roleOf(a.me.id, project);
    if (!now) return "You no longer have access to this project.";
    return now === role ? null : "Your access to this project changed.";
  }

  async function upgrade(req: IncomingMessage, socket: Duplex, head: Buffer) {
    const { pathname } = new URL(req.url ?? "/", "http://localhost");

    const project = /^\/api\/projects\/([0-9a-f-]{36})\/socket$/.exec(pathname)?.[1];
    if (project) {
      if (req.headers.origin !== origin) return refuse(socket, "403 Forbidden");
      const headers = new Headers({ cookie: req.headers.cookie ?? "" });
      const a = await authenticate(deps, headers);
      if (!a.ok) return refuse(socket, `${a.status} Denied`);
      const role = await deps.projects.roleOf(a.me.id, project);
      if (!role) return refuse(socket, "404 Not Found");
      const { room, release } = await deps.rooms.hold(project);
      // Also covers a handshake that `ws` turns down.
      socket.once("close", release);
      if (socket.destroyed) return release();
      wss.handleUpgrade(req, socket, head, (ws) => {
        const conn = {
          id: randomUUID(),
          ws,
          userId: a.me.id,
          name: a.me.name,
          role,
          clients: new Set<number>(),
        };
        keepAlive(ws);
        // Signing out, or losing a role in Zitadel or in the project, ends open editors, too.
        const recheck = setInterval(() => {
          void accessEnded(headers, project, role)
            .then((reason) => reason && room.disconnect((c) => c.id === conn.id, reason))
            .catch((err) => deps.log.warn({ err }, "checking an open editor failed, trying again"));
        }, recheckMs);
        ws.on("close", () => {
          clearInterval(recheck);
          room.leave(conn);
        });
        ws.on("error", () => ws.close());
        room.join(conn);
      });
      return;
    }

    const ticket = /^\/api\/preview\/([\w.-]+)$/.exec(pathname)?.[1];
    if (ticket) {
      const t = deps.tickets.read("preview", ticket);
      if (!t?.project || !t.user || !t.connection) return refuse(socket, "403 Forbidden");
      const { room, release } = await deps.rooms.hold(t.project);
      socket.once("close", release);
      // The preview belongs to an open editor, which has been checked and stays checked.
      const conn = room.connections.get(t.connection);
      if (conn?.userId !== t.user || conn.ended || socket.destroyed) {
        release();
        return refuse(socket, "409 Conflict");
      }
      wss.handleUpgrade(req, socket, head, (ws) => {
        keepAlive(ws);
        const end = () => ws.close();
        conn.ws.on("close", end);
        ws.on("close", () => conn.ws.off("close", end));
        proxyPreview(room, ws, conn.id, deps.log);
      });
      return;
    }
    refuse(socket, "404 Not Found");
  }

  /** Proxies close idle connections, some after 100 seconds; dead ones should go sooner. */
  function keepAlive(ws: import("ws").WebSocket) {
    let alive = true;
    ws.on("pong", () => {
      alive = true;
    });
    const timer = setInterval(() => {
      if (!alive) return ws.terminate();
      alive = false;
      ws.ping();
    }, PING_MS);
    ws.on("close", () => clearInterval(timer));
  }
  return wss;
}
