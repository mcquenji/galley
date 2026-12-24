/**
 * The strip of figures scrolls by itself, by touch, wheel or keyboard. This adds
 * the buttons, marks the name of the figure in view, and keeps the page still
 * when a name is clicked.
 */
const strip = document.getElementById("strip");
const slides = [...strip.children];
const names = [...document.querySelectorAll(".kinds a")];
const [back, next] = document.querySelectorAll(".turn button");
const calm = matchMedia("(prefers-reduced-motion: reduce)");

/** Where the strip stands when a slide is at its start. The last ones cannot get there. */
const placeOf = (i) =>
  Math.min(slides[i].offsetLeft - slides[0].offsetLeft, strip.scrollWidth - strip.clientWidth);
const go = (i) => strip.scrollTo({ left: placeOf(i), behavior: calm.matches ? "auto" : "smooth" });

let current = 0;
function mark() {
  const off = (i) => Math.abs(placeOf(i) - strip.scrollLeft);
  current = slides.reduce((best, _, i) => (off(i) < off(best) ? i : best), 0);
  names.forEach((a, i) => {
    if (i === current) a.setAttribute("aria-current", "true");
    else a.removeAttribute("aria-current");
  });
  back.disabled = current === 0;
  next.disabled = current === slides.length - 1;
}

names.forEach((a, i) => {
  a.addEventListener("click", (e) => {
    e.preventDefault();
    go(i);
  });
});
back.addEventListener("click", () => go(Math.max(current - 1, 0)));
next.addEventListener("click", () => go(Math.min(current + 1, slides.length - 1)));
strip.addEventListener("scroll", mark, { passive: true });
addEventListener("resize", mark);
document.querySelector(".turn").hidden = false;
mark();
