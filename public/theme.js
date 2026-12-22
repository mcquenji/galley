// Runs before the first paint, so the page never flashes in the wrong colors.
(() => {
  let t = null;
  try {
    t = localStorage.getItem("theme");
  } catch {}
  if (t === "light" || t === "dark") document.documentElement.dataset.theme = t;
})();
