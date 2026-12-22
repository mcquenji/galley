import { WebSocket } from "ws";
import type { Logger } from "../logger.js";
import type { Room } from "./room.js";

/**
 * Galley's additions to the page Tinymist serves: our colors, pinch to zoom,
 * and a small message channel to the editor. The page runs in a sandboxed
 * frame, so nothing in a document can reach the user's session.
 */
const STYLE = `
:root { --typst-preview-background-color: var(--table, #dfe7ea) !important; color-scheme: light; }
html, body { background: var(--table, #dfe7ea) !important; margin: 0; overscroll-behavior: contain; }
#typst-app { background: transparent !important; }
#typst-container-main { scrollbar-width: thin; scrollbar-color: var(--thumb, #9fb2b9) transparent; touch-action: pan-x pan-y; }
#typst-top-toolbar, #typst-help-panel { display: none !important; }
html.dim #typst-app .typst-doc { filter: invert(0.9) hue-rotate(180deg); }
.typst-jump-ripple { border-color: #00a0c6 !important; }
`;
const SCRIPT = `
(() => {
  const main = () => document.getElementById("typst-container-main");
  const app = () => document.getElementById("typst-app");
  const root = document.documentElement;
  const tell = (m) => parent.postMessage({ galley: true, ...m }, "*");
  const zoom = (dir, x, y) => document.body.dispatchEvent(new WheelEvent("wheel", {
    ctrlKey: true, deltaY: -20 * dir, bubbles: true, cancelable: true,
    clientX: x ?? innerWidth / 2, clientY: y ?? innerHeight / 2 }));
  const scale = () => { const s = app()?.firstElementChild, m = main(); return s && m ? s.getBoundingClientRect().width / m.clientWidth : 1; };
  addEventListener("message", (e) => {
    if (e.source !== parent) return;
    const m = e.data || {};
    if (m.type === "zoom") zoom(m.dir);
    if (m.type === "fit") fit();
    if (m.type === "theme") {
      root.style.setProperty("--table", m.table);
      root.style.setProperty("--thumb", m.thumb);
      root.classList.toggle("dim", !!m.dim);
    }
  });
  // Where there is room, the table shows around the page.
  const fit = () => {
    for (let i = 0; i < 40 && Math.abs(scale() - 1) > 0.02; i++) zoom(scale() > 1 ? -1 : 1);
    if (innerWidth > 500) zoom(-1);
  };
  let last = "", fresh = true;
  const report = () => {
    const pages = [...document.querySelectorAll("#typst-app .typst-page")];
    if (!pages.length) return;
    if (fresh) { fresh = false; fit(); }
    const mid = innerHeight / 2;
    let current = 1;
    pages.forEach((p, i) => { if (p.getBoundingClientRect().top <= mid) current = i + 1; });
    const now = current + "/" + pages.length + "/" + Math.round(scale() * 100);
    if (now === last) return;
    last = now;
    tell({ type: "pages", current, total: pages.length, scale: Math.round(scale() * 100) });
  };
  setInterval(report, 250);
  let start = 0;
  const gap = (t) => Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY);
  addEventListener("touchstart", (e) => { if (e.touches.length === 2) start = gap(e.touches); }, { passive: true });
  addEventListener("touchmove", (e) => {
    if (e.touches.length !== 2) return;
    e.preventDefault();
    const now = gap(e.touches), ratio = now / start;
    if (ratio < 1.12 && ratio > 0.89) return;
    zoom(ratio > 1 ? 1 : -1, (e.touches[0].clientX + e.touches[1].clientX) / 2, (e.touches[0].clientY + e.touches[1].clientY) / 2);
    start = now;
  }, { passive: false });
  tell({ type: "loaded" });
})();
`;

const SOCKET_URL = 'let urlObject = new URL("/", window.location.href);';

export async function previewPage(port: number, socketUrl: string): Promise<string> {
  const res = await fetch(`http://127.0.0.1:${port}/`, { signal: AbortSignal.timeout(10_000) });
  return patchPreviewPage(await res.text(), socketUrl);
}

export function patchPreviewPage(html: string, socketUrl: string) {
  if (!html.includes(SOCKET_URL))
    throw new Error(
      "The preview page of this Tinymist version has changed; update patchPreviewPage.",
    );
  return html
    .replace(SOCKET_URL, () => `let urlObject = new URL(${JSON.stringify(socketUrl)});`)
    .replace("</head>", () => `<style>${STYLE}</style></head>`)
    .replace(/<\/body>(?![\s\S]*<\/body>)/, () => `<script>${SCRIPT}</script></body>`);
}

/** Connects a browser's preview to the language server's preview of the same project. */
export function proxyPreview(
  room: Room,
  ws: WebSocket,
  connection: string,
  log: Logger,
  onClose: () => void,
) {
  const port = room.preview?.port;
  if (!port) {
    ws.close(1013, "preview not ready");
    onClose();
    return;
  }
  const upstream = new WebSocket(`ws://127.0.0.1:${port}/`, {
    origin: `http://127.0.0.1:${port}`,
    maxPayload: 512 * 1024 * 1024,
  });
  const early: { data: Buffer; isBinary: boolean }[] = [];
  upstream.on("open", () => {
    for (const m of early.splice(0)) upstream.send(m.data, { binary: m.isBinary });
  });
  ws.on("message", (data: Buffer, isBinary) => {
    if (data.subarray(0, 4).toString() === "src-") room.lastPreviewClick = connection;
    if (upstream.readyState === WebSocket.OPEN) upstream.send(data, { binary: isBinary });
    else if (early.length < 50) early.push({ data, isBinary });
  });
  upstream.on("message", (data: Buffer, isBinary) => {
    // Every open preview gets every jump. Only the one whose user asked should move.
    if (data.subarray(0, 5).toString() === "jump,") {
      const t = room.scrollTarget;
      if (t?.connection !== connection || t.until < Date.now()) return;
    }
    if (ws.readyState === WebSocket.OPEN) ws.send(data, { binary: isBinary });
  });
  let done = false;
  const end = () => {
    if (done) return;
    done = true;
    ws.close();
    upstream.close();
    onClose();
  };
  ws.on("close", end);
  ws.on("error", end);
  upstream.on("close", end);
  upstream.on("error", (err) => {
    log.debug({ err }, "preview connection failed");
    end();
  });
}
