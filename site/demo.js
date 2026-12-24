/**
 * Types the source on the light table. Every page beside it is what Typst made
 * of the text so far (scripts/site-demo.ts), so the page only changes when
 * the text compiles, as in the app.
 */
const source = document.getElementById("source");
const page = document.getElementById("page");
const state = document.getElementById("state");
const range = document.getElementById("typed");
const play = document.getElementById("play");

// The preamble of main.typ is not shown, so positions in steps.json are shifted by it.
const [steps, file] = await Promise.all([
  fetch("demo/steps.json").then((r) => r.json()),
  fetch("demo/main.typ").then((r) => r.text()),
]);
const offset = file.indexOf("= Heat");

const chars = [];
const walker = document.createTreeWalker(source, NodeFilter.SHOW_TEXT);
const texts = [];
while (walker.nextNode()) texts.push(walker.currentNode);
for (const t of texts) {
  const spans = [...t.data].map((ch) => {
    const s = document.createElement("span");
    s.textContent = ch;
    return s;
  });
  chars.push(...spans);
  t.replaceWith(...spans);
}

const images = steps.map((s) => {
  const img = new Image();
  img.src = `demo/${s.page}`;
  return img;
});

let at = chars.length;
let timer = 0;
function show(n) {
  at = n;
  chars.forEach((c, i) => {
    c.classList.toggle("later", i >= n);
    c.classList.toggle("caret", i === n - 1 && n < chars.length);
  });
  range.value = String(n);
  let k = -1;
  while (k + 1 < steps.length && steps[k + 1].from - offset <= n) k++;
  const src = images[Math.max(k, 0)].src;
  if (page.src !== src) page.src = src;
  // Out of register while words are typed that are not on the page yet.
  const next = steps[k + 1];
  state.classList.toggle("set", !next || n - (steps[Math.max(k, 0)].from - offset) < 12);
}

function stop() {
  clearTimeout(timer);
  timer = 0;
  play.textContent = at < chars.length ? "Keep typing" : "Type it again";
}
function type() {
  if (at >= chars.length) return stop();
  show(at + 1);
  const ch = chars[at - 1].textContent;
  timer = setTimeout(type, ch === "\n" ? 110 : ch === " " ? 45 : 24);
}
function start() {
  if (at >= chars.length) show(0);
  play.textContent = "Pause";
  type();
}

range.max = String(chars.length);
range.addEventListener("input", () => {
  show(Number(range.value));
  stop();
});
play.addEventListener("click", () => (timer ? stop() : start()));
document.getElementById("scrub").hidden = false;
show(chars.length);

// Once, when it is in view. People who prefer less motion start it themselves.
if (!matchMedia("(prefers-reduced-motion: reduce)").matches) {
  const seen = new IntersectionObserver(
    ([e]) => {
      if (!e.isIntersecting) return;
      seen.disconnect();
      if (at === chars.length && !timer) start();
    },
    { threshold: 0.35 },
  );
  seen.observe(source);
}
