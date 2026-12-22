/**
 * draw.io writes labels as HTML inside `foreignObject`, with a plain SVG text
 * as fallback, and colors as CSS variables for dark mode. Typst knows neither,
 * so the copy it compiles keeps only what it can draw. The original, which
 * holds the editable diagram, is not touched.
 */
export function drawioForTypst(svg: string) {
  return svg
    .replace(/<foreignObject\b[^>]*>[\s\S]*?<\/foreignObject>/g, "")
    .replace(/<switch>\s*<g requiredFeatures="[^"]*Extensibility"\s*\/>[\s\S]*?<\/switch>/g, "")
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/g, "")
    .replace(/<\/?switch>/g, "")
    .replace(/ content="[^"]*"/, "")
    .replace(/ style="([^"]*)"/g, (_, css: string) => {
      const plain = css.replace(
        /light-dark\(((?:[^(),]|\([^()]*\))*),(?:[^()]|\([^()]*\))*\)/g,
        "$1",
      );
      const kept = plain
        .split(";")
        .map((d) => d.replace(/var\(\s*--[\w-]+\s*,\s*((?:[^()]|\([^()]*\))*)\)/g, "$1").trim())
        .filter((d) => d && !d.includes("var(") && !d.startsWith("background"));
      return kept.length ? ` style="${kept.join("; ")}"` : "";
    })
    .replace(
      /font-family="(Helvetica|Arial)[^"]*"/g,
      'font-family="Liberation Sans, Helvetica, Arial"',
    );
}
