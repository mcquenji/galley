/**
 * The page that shows a LaTeX document. It runs in a sandboxed frame without
 * access to the session, and speaks the same language with the editor as
 * Galley's additions to Tinymist's preview (see rooms/preview.ts).
 *
 * The PDF comes over the socket, again after every run. Pages are drawn when
 * they come into view, and keep their old picture until the new one is ready.
 */
const STYLE = `
:root { color-scheme: light; }
html, body { margin: 0; height: 100%; background: var(--table, #dfe7ea); }
#main { height: 100%; overflow: auto; overscroll-behavior: contain; touch-action: pan-x pan-y;
  scrollbar-width: thin; scrollbar-color: var(--thumb, #9fb2b9) transparent; }
#pages { display: flex; flex-direction: column; gap: 10px; width: max-content; min-width: 100%;
  box-sizing: border-box; padding: 10px 0; }
.page { position: relative; margin: 0 auto; background: #fff; box-shadow: 0 1px 4px #0003; cursor: pointer; }
.page canvas { position: absolute; inset: 0; width: 100%; height: 100%; }
html.dim .page { filter: invert(0.9) hue-rotate(180deg); }
.page a { position: absolute; z-index: 2; border-radius: 2px; }
.page a:hover { background: #00a0c622; }
#galley-aim { position: fixed; z-index: 9; pointer-events: none; border-radius: 3px; background: #00a0c633; box-shadow: 0 0 0 3px #00a0c633; }
.here { position: absolute; z-index: 3; pointer-events: none; border-radius: 3px; background: #00a0c6; animation: here 1.4s ease-out forwards; }
@keyframes here { from { opacity: 0.45; } to { opacity: 0; } }
@media (prefers-reduced-motion: reduce) { .here { animation-timing-function: step-end; opacity: 0.3; } }
.text { position: absolute; inset: 0; overflow: clip; line-height: 1; text-align: initial; text-size-adjust: none;
  -webkit-text-size-adjust: none; forced-color-adjust: none; transform-origin: 0 0; z-index: 1;
  --scale-round-x: 1px; --scale-round-y: 1px; --min-font-size: 1;
  --text-scale-factor: calc(var(--total-scale-factor) * var(--min-font-size));
  --min-font-size-inv: calc(1 / var(--min-font-size)); }
.text :is(span, br) { color: transparent; position: absolute; white-space: pre; transform-origin: 0% 0%; }
.text > :not(.markedContent), .text .markedContent span:not(.markedContent) { z-index: 1; --font-height: 0;
  font-size: calc(var(--text-scale-factor) * var(--font-height)); --scale-x: 1; --rotate: 0deg;
  transform: rotate(var(--rotate)) scaleX(var(--scale-x)) scale(var(--min-font-size-inv)); }
.text .markedContent { display: contents; }
.text ::selection { background: #00a0c655; }
`;

const SCRIPT = String.raw`
const { base, socket } = JSON.parse(document.getElementById("setup").textContent);
const main = document.getElementById("main");
const list = document.getElementById("pages");
const root = document.documentElement;
const tell = (m) => parent.postMessage({ galley: true, ...m }, "*");

// Listens from the start: the editor sends its colors as soon as it hears from here.
addEventListener("message", (e) => {
  if (e.source !== parent) return;
  const m = e.data || {};
  if (m.type === "zoom") zoomTo(zoom * (m.dir > 0 ? 1.15 : 1 / 1.15));
  if (m.type === "fit") fit();
  if (m.type === "aim") mark(m.y === undefined ? null : nearest(m.x, m.y));
  if (m.type === "find") {
    const b = nearest(m.x, m.y)?.getBoundingClientRect();
    if (b) ask(b.x + Math.min(4, b.width / 2), b.y + b.height / 2);
  }
  if (m.type === "theme") {
    root.style.setProperty("--table", m.table);
    root.style.setProperty("--thumb", m.thumb);
    root.classList.toggle("dim", !!m.dim);
  }
});

// ── Pages ────────────────────────────────────────────────────────────────

let pdfjs = null, pdf = null, ws = null;
/** Counts the documents, so that nothing of an old one is shown in a new one. */
let version = 0;
/** 1 is as wide as the window. */
let zoom = 0;
let pages = [];
let widest = 1;
const MAX_PIXELS = 24e6;
const scaleOf = () => (zoom * main.clientWidth) / widest;

const near = new IntersectionObserver((entries) => {
  for (const e of entries) {
    const p = pages.find((p) => p.box === e.target);
    if (!p) continue;
    p.near = e.isIntersecting;
    if (p.near) void draw(p);
    else forget(p);
  }
}, { root: main, rootMargin: "1200px 0px" });

function forget(p) {
  p.task?.cancel();
  p.box.replaceChildren();
  p.canvas = p.text = null;
  p.drawn = "";
}

function layout() {
  const scale = scaleOf();
  for (const p of pages) {
    p.box.style.width = p.width * scale + "px";
    p.box.style.height = p.height * scale + "px";
    p.box.style.setProperty("--total-scale-factor", scale);
  }
}

async function draw(p) {
  const key = () => version + "@" + scaleOf().toFixed(4) + "x" + devicePixelRatio;
  const now = key();
  if (!p.near || p.drawn === now || p.wanted === now) return;
  p.wanted = now;
  p.task?.cancel();
  const doc = pdf;
  try {
    const page = await doc.getPage(p.number);
    if (key() !== now || !p.near) return;
    const scale = scaleOf();
    const viewport = page.getViewport({ scale });
    const sharp = Math.min(devicePixelRatio || 1, Math.sqrt(MAX_PIXELS / (viewport.width * viewport.height)));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.floor(viewport.width * sharp));
    canvas.height = Math.max(1, Math.floor(viewport.height * sharp));
    p.task = page.render({ canvas, viewport, transform: [sharp, 0, 0, sharp, 0, 0] });
    await p.task.promise;
    if (key() !== now || !p.near) return;
    if (p.canvas) p.canvas.replaceWith(canvas);
    else p.box.prepend(canvas);
    p.canvas = canvas;
    p.drawn = now;
    // The text stretches along with the page, so it is only needed once per document.
    if (p.textOf !== version || !p.text) {
      const text = document.createElement("div");
      text.className = "text";
      const layer = new pdfjs.TextLayer({ textContentSource: page.streamTextContent(), container: text, viewport });
      p.box.append(text);
      const old = p.text;
      p.text = text;
      p.textOf = version;
      await layer.render().catch(() => {});
      old?.remove();
      await links(p, page, doc);
    }
  } catch (e) {
    if (e?.name !== "RenderingCancelledException" && doc === pdf) console.warn(e);
  } finally {
    if (p.wanted === now) p.wanted = "";
    if (p.near && p.drawn !== key() && pdf) setTimeout(() => void draw(p), 50);
  }
}

async function links(p, page, doc) {
  const found = await page.getAnnotations();
  if (doc !== pdf) return;
  for (const a of p.box.querySelectorAll("a")) a.remove();
  const view = page.getViewport({ scale: 1 });
  for (const a of found) {
    if (a.subtype !== "Link" || !(a.url || a.dest)) continue;
    const [x1, y1] = view.convertToViewportPoint(a.rect[0], a.rect[1]);
    const [x2, y2] = view.convertToViewportPoint(a.rect[2], a.rect[3]);
    const link = document.createElement("a");
    const share = (v, of) => (100 * v) / of + "%";
    link.style.left = share(Math.min(x1, x2), view.width);
    link.style.top = share(Math.min(y1, y2), view.height);
    link.style.width = share(Math.abs(x2 - x1), view.width);
    link.style.height = share(Math.abs(y2 - y1), view.height);
    if (a.url) {
      if (!/^(https?|mailto):/i.test(a.url)) continue;
      link.href = a.url;
      link.target = "_blank";
      link.rel = "noopener noreferrer";
      link.title = a.url;
    } else {
      link.href = "#";
      link.onclick = (e) => {
        e.preventDefault();
        void follow(a.dest);
      };
    }
    p.box.append(link);
  }
}

async function follow(dest) {
  const target = typeof dest === "string" ? await pdf.getDestination(dest) : dest;
  if (!Array.isArray(target)) return;
  const index = typeof target[0] === "number" ? target[0] : await pdf.getPageIndex(target[0]);
  const page = await pdf.getPage(index + 1);
  const y = target[1]?.name === "XYZ" ? target[3] : /^FitB?H$/.test(target[1]?.name) ? target[2] : null;
  const top = typeof y === "number" ? page.getViewport({ scale: 1 }).convertToViewportPoint(0, y)[1] : 0;
  const box = pages[index]?.box;
  if (box) main.scrollTo({ top: box.offsetTop + top * scaleOf() - 24 });
}

let next = null, loading = false;
async function show(data) {
  next = data;
  if (loading) return;
  loading = true;
  try {
    while (next) {
      const data = next;
      next = null;
      const task = pdfjs.getDocument({
        data, cMapUrl: base + "cmaps/", standardFontDataUrl: base + "standard_fonts/",
        wasmUrl: base + "wasm/", iccUrl: base + "iccs/",
      });
      let doc, sizes;
      try {
        doc = await task.promise;
        sizes = await Promise.all(Array.from({ length: doc.numPages }, async (_, i) => {
          const { width, height } = (await doc.getPage(i + 1)).getViewport({ scale: 1 });
          return { width, height };
        }));
      } catch (e) {
        console.warn(e);
        continue;
      }
      const old = pdf;
      pdf = doc;
      version++;
      for (const p of pages.splice(sizes.length)) {
        near.unobserve(p.box);
        p.task?.cancel();
        p.box.remove();
      }
      sizes.forEach((s, i) => {
        if (pages[i]) return void Object.assign(pages[i], s);
        const box = document.createElement("div");
        box.className = "page";
        pages.push({ ...s, box, number: i + 1, near: false, drawn: "", wanted: "", canvas: null, text: null, task: null });
        list.append(box);
      });
      widest = Math.max(...sizes.map((s) => s.width));
      if (!zoom) fit();
      layout();
      for (const p of pages) {
        near.observe(p.box);
        void draw(p);
      }
      void old?.loadingTask.destroy();
    }
  } finally {
    loading = false;
  }
}

// ── Zoom ─────────────────────────────────────────────────────────────────

let settle = 0;
function zoomTo(to, x = main.clientWidth / 2, y = main.clientHeight / 2) {
  const before = zoom;
  zoom = Math.min(10, Math.max(0.1, to));
  if (!before || before === zoom) return layout();
  // What is under the pointer stays there. The gaps between the pages do not grow.
  const at = pages.findLast((p) => p.box.offsetTop <= main.scrollTop + y) ?? pages[0];
  const dy = at ? main.scrollTop + y - at.box.offsetTop : 0;
  const dx = at ? main.scrollLeft + x - at.box.offsetLeft : 0;
  layout();
  if (at) {
    main.scrollTop = at.box.offsetTop + (dy * zoom) / before - y;
    main.scrollLeft = at.box.offsetLeft + (dx * zoom) / before - x;
  }
  clearTimeout(settle);
  settle = setTimeout(() => pages.forEach((p) => void draw(p)), 120);
}
// Where there is room, the table shows around the page.
const fit = () => zoomTo(innerWidth > 500 ? 0.94 : 1);
main.addEventListener("wheel", (e) => {
  if (!e.ctrlKey && !e.metaKey) return;
  e.preventDefault();
  zoomTo(zoom * Math.exp(-Math.max(-60, Math.min(60, e.deltaY)) * 0.004), e.clientX, e.clientY);
}, { passive: false });
let start = 0;
const gap = (t) => Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY);
addEventListener("touchstart", (e) => { if (e.touches.length === 2) start = gap(e.touches); }, { passive: true });
addEventListener("touchmove", (e) => {
  if (e.touches.length !== 2 || !start) return;
  e.preventDefault();
  const now = gap(e.touches);
  zoomTo((zoom * now) / start, (e.touches[0].clientX + e.touches[1].clientX) / 2, (e.touches[0].clientY + e.touches[1].clientY) / 2);
  start = now;
}, { passive: false });
new ResizeObserver(() => {
  layout();
  clearTimeout(settle);
  settle = setTimeout(() => pages.forEach((p) => void draw(p)), 120);
}).observe(main);

// ── Between page and source ──────────────────────────────────────────────

const under = (x, y) => pages.find((p) => {
  const b = p.box.getBoundingClientRect();
  return x >= b.left && x <= b.right && y >= b.top && y <= b.bottom;
});
/** The word at a place, which says more than the line that SyncTeX knows. */
function wordAt(x, y) {
  const at = document.caretPositionFromPoint?.(x, y);
  const range = at ? null : document.caretRangeFromPoint?.(x, y);
  const node = at?.offsetNode ?? range?.startContainer;
  const offset = at?.offset ?? range?.startOffset ?? 0;
  if (node?.nodeType !== Node.TEXT_NODE || !node.parentElement?.closest(".text")) return "";
  const b = node.parentElement.getBoundingClientRect();
  if (x < b.left - 3 || x > b.right + 3 || y < b.top - 3 || y > b.bottom + 3) return "";
  const text = node.data;
  const left = /[\p{L}\p{N}]*$/u.exec(text.slice(0, offset))[0];
  const right = /^[\p{L}\p{N}]*/u.exec(text.slice(offset))[0];
  return (left + right).slice(0, 80);
}
/** Asks which source is at a place in the window. */
function ask(x, y) {
  const p = under(x, y);
  if (!p || ws?.readyState !== WebSocket.OPEN) return;
  const b = p.box.getBoundingClientRect();
  const scale = b.width / p.width;
  ws.send(JSON.stringify({ page: p.number, x: (x - b.left) / scale, y: (y - b.top) / scale, word: wordAt(x, y) }));
}
let down = null;
let marked = false;
addEventListener("pointerdown", (e) => {
  down = [e.clientX, e.clientY];
  marked = !getSelection().isCollapsed;
}, true);
addEventListener("click", (e) => {
  if (e.button !== 0 || e.target.closest?.("a") || marked || !getSelection().isCollapsed) return;
  // Whoever drags wants to mark text.
  if (down && Math.hypot(e.clientX - down[0], e.clientY - down[1]) > 4) return;
  ask(e.clientX, e.clientY);
});
// The editor shows its own menu, except where the browser's has more to offer:
// on links and marked text, and with Shift.
addEventListener("contextmenu", (e) => {
  if (marked || e.shiftKey || e.pointerType === "touch" || e.target.closest?.("a")) return;
  e.preventDefault();
  tell({ type: "menu", x: e.clientX, y: e.clientY });
});
function jump({ page, x, y, width, height }) {
  const p = pages[page - 1];
  if (!p) return;
  const scale = scaleOf();
  const top = p.box.offsetTop + y * scale;
  if (top < main.scrollTop + 20 || top + height * scale > main.scrollTop + main.clientHeight - 20)
    main.scrollTo({ top: top - main.clientHeight * 0.4 });
  const here = document.createElement("div");
  here.className = "here";
  const share = (v, of) => (100 * v) / of + "%";
  here.style.left = share(x, p.width);
  here.style.top = share(y - 2, p.height);
  here.style.width = share(Math.max(6, Math.min(width, p.width - x)), p.width);
  here.style.height = share(height + 4, p.height);
  p.box.append(here);
  setTimeout(() => here.remove(), 1500);
}

// The line that something dropped here would follow.
function nearest(x, y) {
  const far = (b) => 3 * Math.max(b.top - y, y - b.bottom, 0) + Math.max(b.left - x, x - b.right, 0);
  const pick = (all) => {
    let best = null, least = Infinity;
    for (const [e, b] of all) if (far(b) < least) { best = e; least = far(b); }
    return best;
  };
  const boxes = (all) => [...all].map((e) => [e, e.getBoundingClientRect()]).filter(([, b]) => b.width && b.height);
  const page = pick(boxes(pages.map((p) => p.box)));
  if (!page) return null;
  const all = boxes(page.querySelectorAll(".text span:not(.markedContent)"));
  return pick(all.filter(([, b]) => b.top <= y)) ?? pick(all) ?? page;
}
function mark(e) {
  let m = document.getElementById("galley-aim");
  if (!e) return m?.remove();
  if (!m) { m = document.createElement("div"); m.id = "galley-aim"; document.body.append(m); }
  const b = e.getBoundingClientRect();
  m.style.cssText = "left:" + b.x + "px;top:" + b.y + "px;width:" + b.width + "px;height:" + b.height + "px";
}

let last = "";
setInterval(() => {
  if (!pages.length) return;
  const mid = main.scrollTop + main.clientHeight / 2;
  const current = (pages.findLast((p) => p.box.offsetTop <= mid) ?? pages[0]).number;
  const scale = Math.round(zoom * 100);
  const now = current + "/" + pages.length + "/" + scale;
  if (now === last) return;
  last = now;
  tell({ type: "pages", current, total: pages.length, scale });
}, 250);

// ── Start ────────────────────────────────────────────────────────────────

const waiting = [];
ws = new WebSocket(socket);
ws.binaryType = "arraybuffer";
ws.onmessage = (e) => {
  if (typeof e.data === "string") jump(JSON.parse(e.data));
  else if (pdfjs) void show(e.data);
  else waiting[0] = e.data;
};
tell({ type: "loaded" });
// A page without an origin can only start a plain worker, from a file that it
// made itself, and that one loads the real one. It says when it is ready.
const starter = new Blob(["import(" + JSON.stringify(base + "pdf.worker.mjs") +
  ").catch((e) => setTimeout(() => { throw e; }))"], { type: "text/javascript" });
const worker = new Worker(URL.createObjectURL(starter));
const [library, works] = await Promise.all([
  import(base + "pdf.mjs"),
  new Promise((done) => {
    worker.onmessage = () => done(true);
    worker.onerror = () => done(false);
    setTimeout(done, 10_000, false);
  }),
]);
worker.onmessage = worker.onerror = null;
// Without a worker it still works, only less smoothly.
library.GlobalWorkerOptions.workerSrc = base + "pdf.worker.mjs";
if (works) library.GlobalWorkerOptions.workerPort = worker;
pdfjs = library;
if (waiting[0]) void show(waiting[0]);
`;

/** `origin` is Galley's own address, and `socket` where the PDF comes from. */
export const viewerPage = (origin: string, socket: string) => `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Preview</title>
<style>${STYLE}</style>
</head>
<body>
<div id="main"><div id="pages"></div></div>
<script type="application/json" id="setup">${JSON.stringify({ base: `${origin}/pdfjs/`, socket }).replace(/</g, "\\u003c")}</script>
<script type="module">${SCRIPT}</script>
</body>
</html>`;

/** The page may only load the viewer's own files, and talk to its socket. */
export const viewerPolicy = (origin: string, socketOrigin: string) =>
  [
    "sandbox allow-scripts allow-popups allow-popups-to-escape-sandbox",
    "default-src 'none'",
    `script-src 'unsafe-inline' 'wasm-unsafe-eval' blob: ${origin}/pdfjs/`,
    "worker-src blob:",
    "style-src 'unsafe-inline'",
    "img-src data: blob:",
    "font-src data: blob:",
    `connect-src ${socketOrigin} ${origin}/pdfjs/ data: blob:`,
    "frame-ancestors 'self'",
  ].join("; ");
