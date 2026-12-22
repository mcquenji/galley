import { expect, test } from "vitest";
import { drawioForTypst } from "./diagram.js";

test("a draw.io file keeps its shapes and texts, and loses what Typst cannot draw", () => {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" style="background: transparent; color-scheme: light dark;" width="122px" height="62px" content="&lt;mxfile&gt;&lt;/mxfile&gt;"><style type="text/css">@supports (color: light-dark(#000, #fff)) { #a { --bg: #fff; } }</style><g><rect width="120" height="60" fill="#ffffff" style="fill: var(--ge-adaptive-bg, #ffffff); stroke: light-dark(rgb(0, 0, 0), rgb(255, 255, 255));"/><switch><foreignObject requiredFeatures="x"><div xmlns="http://www.w3.org/1999/xhtml">Start here</div></foreignObject><text x="60" y="34" font-family="Helvetica" style="fill: var(--ge-adaptive-fg, #000000);">Start here</text></switch></g><switch><g requiredFeatures="http://www.w3.org/TR/SVG11/feature#Extensibility"/><a><text>Text is not SVG - cannot display</text></a></switch></svg>`;
  const out = drawioForTypst(svg);
  expect(out).toContain('style="fill: #ffffff; stroke: rgb(0, 0, 0)"');
  expect(out).toContain('style="fill: #000000">Start here</text>');
  expect(out).toContain('font-family="Liberation Sans');
  expect(out).not.toMatch(/foreignObject|cannot display|mxfile|var\(|<style|switch/);
});
