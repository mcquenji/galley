import { expect, test } from "vitest";
import { apply, named } from "./code";
import { append, type Figure, figuresIn, readFigure } from "./figure";
import { formulaCode, formulaText, numberCode, readFormula } from "./formula";
import {
  changeKind,
  EMPTY,
  legendCode,
  limitsCode,
  namesCode,
  newSeries,
  paste,
  plotProblem,
  readLegend,
  readLimits,
  readNames,
  readSeries,
  readTable,
  setCell,
  setFormula,
  setOption,
  setRange,
  setRows,
  usualColor,
} from "./plot";

function open(args: string, head = '"@preview/lilaq:0.7.0" as lq', call = "lq.diagram"): Figure {
  const src = `#import ${head}\n#${call}(${args})`;
  const found = figuresIn(src)[0];
  const f = found && readFigure(src.slice(found.from, found.to), found.source);
  if (!f) throw new Error("unreadable");
  return f;
}
function series(code: string) {
  const f = open(code);
  const s = f.items[0] && readSeries(f.items[0]);
  if (!s) throw new Error("no series");
  const after = (edits: ReturnType<typeof setRows>) =>
    apply(f.text, edits).slice("#lq.diagram(".length, -1);
  return { f, s, after };
}

test.each([
  ["sin(x)", "calc.sin(x)", "sin(x)"],
  ["2x^2 + 1", "2 * calc.pow(x, 2) + 1", "2x^2 + 1"],
  ["-x^2", "-calc.pow(x, 2)", "-x^2"],
  ["(-x)^2", "calc.pow(-x, 2)", "(-x)^2"],
  ["2^-x", "calc.pow(2, -x)", "2^(-x)"],
  ["2^3^x", "calc.pow(2, calc.pow(3, x))", "2^(3^x)"],
  ["3(x+1)/2", "3 * (x + 1) / 2", "3 * (x + 1) / 2"],
  ["1 - (x - 2)", "1 - (x - 2)", "1 - (x - 2)"],
  ["x / (2 * x)", "x / (2 * x)", "x / (2x)"],
  ["-(x + 1)", "-(x + 1)", "-(x + 1)"],
  ["e^(-x)", "calc.exp(-x)", "exp(-x)"],
  ["2 sin(2πx)", "2 * calc.sin(2 * calc.pi * x)", "2 sin(2pi * x)"],
  ["log(x, 2)", "calc.log(x, base: 2)", "log(x, 2)"],
  ["arctan(x)", "calc.atan(x).rad()", "atan(x)"],
  [".5x", "0.5 * x", "0.5x"],
])("reads the formula %s", (typed, code, text) => {
  const f = readFormula(typed, "x");
  expect(f && formulaCode(f, "x")).toBe(code);
  const again = readFormula(code, "x");
  expect(again && formulaText(again)).toBe(text);
  // What is shown means the same when it is typed.
  const shown = readFormula(text, "x");
  expect(shown && formulaCode(shown, "x")).toBe(code);
});
test.each(["", "sin(", "2 +", "y", "sin", "x)", "sin(x, 2)", "constructor(x)", "x 2", "#x"])(
  "refuses %s",
  (typed) => expect(readFormula(typed, "x")).toBeNull(),
);
test("reads single numbers", () => {
  expect(numberCode("2,5")).toBe("2.5");
  expect(numberCode("-2pi")).toBe("-2 * calc.pi");
  expect(numberCode("x")).toBeNull();
});

test("functions", () => {
  const { f, s, after } = series(
    "lq.plot(lq.linspace(-1, 2 * calc.pi, num: 80), t => calc.pow(t, 2), mark: none)",
  );
  expect(s.kind).toBe("function");
  expect(s.curve).toEqual({
    variable: "t",
    formula: "t^2",
    from: "-1",
    to: "2 * calc.pi",
    count: 80,
  });
  expect(after(setFormula(s, "2t") ?? [])).toContain("t => 2 * t, mark: none)");
  expect(setFormula(s, "2x")).toBeNull();
  expect(after(setRange(f, s, { from: "0" }))).toContain("lq.linspace(0, 2 * calc.pi, num: 80), t");
  expect(series("lq.plot-function((0, 1), calc.sin)").s.curve?.formula).toBe("sin(x)");
  const g = series("lq.plot-function((0, 1), calc.sin)");
  expect(g.after(setRange(g.f, g.s, { to: "2", count: 90 }))).toBe(
    "lq.plot-function((0, 2), calc.sin, samples: 90)",
  );
  expect(series("lq.plot(lq.linspace(0, 1), x => { x })").s.curve?.formula).toBeNull();
});

test("tables", () => {
  const { s, after } = series("lq.plot((0, 1, 2), (1, 1/3, float.nan), color: red)");
  expect(s.rows).toEqual([
    ["0", "1"],
    ["1", "1/3"],
    ["2", EMPTY],
  ]);
  expect(after(setCell(s, 2, 1, "7"))).toBe("lq.plot((0, 1, 2), (1, 1/3, 7), color: red)");
  expect(after(setCell(s, 3, 0, "3"))).toBe(
    "lq.plot((0, 1, 2, 3), (1, 1/3, float.nan, float.nan), color: red)",
  );
  // A row without anything is no row.
  expect(after(setCell(s, 2, 0, EMPTY))).toBe("lq.plot((0, 1), (1, 1/3), color: red)");
  expect(after(setRows(s, [["4", "5"]]))).toBe("lq.plot((4,), (5,), color: red)");
  expect(after(setRows(s, []))).toBe("lq.plot((), (), color: red)");
  expect(series("lq.bar((), ())").s.rows).toEqual([]);
  expect(series("lq.plot(xs, (1, 2))").s.rows).toBeNull();
});

test("pastes from spreadsheets", () => {
  expect(readTable("Time\tValue\n1\t2,5\n2\t\n")).toEqual([
    ["1", "2.5"],
    ["2", EMPTY],
  ]);
  expect(readTable("1;2,5\n3;4")).toEqual([
    ["1", "2.5"],
    ["3", "4"],
  ]);
  expect(readTable("1,2\n3,4")).toEqual([
    ["1", "2"],
    ["3", "4"],
  ]);
  expect(readTable("1, 2\n3, .5e3")).toEqual([
    ["1", "2"],
    ["3", "0.5e3"],
  ]);
  expect(readTable("5\n6")).toEqual([["5"], ["6"]]);
  expect(paste([["1", "2"]], [["5"], ["6"]], 0, 1)).toEqual([
    ["1", "5"],
    [EMPTY, "6"],
  ]);
});

test("adds data and shows it in another way", () => {
  const f = open("\n  width: 6cm,\n  lq.plot((0, 5), (1, 2), color: red, mark: none),\n");
  expect(newSeries(f, "bars")).toBe("lq.bar((0, 5), (3, 5))");
  expect(apply(f.text, append(f, [newSeries(f, "function")]))).toContain(
    "mark: none),\n  lq.plot(lq.linspace(-5, 5, num: 200), x => calc.sin(x), mark: none),\n)",
  );
  const behind = open("width: 1cm,\n  lq.plot((0, 5), (1, 2)),\n");
  expect(apply(behind.text, append(behind, ["lq.a()"]))).toContain("\n  lq.a(),\n)");
  const { f: g, s, after } = series("lq.plot((0, 5), (1, 2), color: red, mark: none, label: [A])");
  expect(after(changeKind(g, s, "bars"))).toBe("lq.bar((0, 5), (1, 2), fill: red, label: [A])");
  const some = open("plot((1, 2), (3, 4))", '"@preview/lilaq:0.7.0": diagram, plot', "diagram");
  expect(some.items[0] && readSeries(some.items[0])?.kind).toBe("line");
  expect(newSeries(some, "line")).toMatch(/^plot\(/);
});

test("knows the color that comes next", () => {
  const f = open("lq.plot((1,), (1,)), lq.bar((1,), (1,)), lq.vlines(3), lq.plot((1,), (1,))");
  expect(usualColor(f, 0)).toBe('rgb("#3f90da")');
  expect(usualColor(f, 1)).toBe('rgb("#ffa90e")');
  expect(usualColor(f, 3)).toBeNull();
  expect(usualColor(open("..more, lq.plot((1,), (1,))"), 0)).toBeNull();
});

test("settings of the plot", () => {
  const f = open(
    'xlim: (0, auto), legend: (fill: red, position: left + top), xaxis: (ticks: ("A", [B]).enumerate(), subticks: none, position: 0)',
  );
  const [lim, legend, axis] = ["xlim", "legend", "xaxis"].map((n) => named(f.call, n));
  expect(readLimits(lim)).toEqual(["0", null]);
  expect(limitsCode([null, null])).toBeNull();
  expect(limitsCode([null, "3"])).toBe("(auto, 3)");
  expect(readLegend(legend)).toBe("left top");
  expect(legendCode(legend, "right top")).toBe("(fill: red)");
  expect(legendCode(legend, "bottom left")).toBe("(position: bottom + left, fill: red)");
  expect(legendCode(undefined, "beside")).toBe("(position: left + horizon, dx: 100%)");
  expect(readNames(axis)?.map((n) => n.code)).toEqual(['"A"', "[B]"]);
  expect(namesCode(axis, [])).toBe("(position: 0)");
  expect(namesCode(undefined, ["[Mon]"])).toBe("(ticks: ([Mon],).enumerate(), subticks: none)");
});

test("puts new settings above the data", () => {
  const f = open("\n  width: 6cm,\n  lq.plot((1,), (1,)),\n");
  expect(apply(f.text, setOption(f, "title", "[A]"))).toBe(
    "#lq.diagram(\n  width: 6cm,\n  title: [A],\n  lq.plot((1,), (1,)),\n)",
  );
  expect(apply(f.text, setOption(f, "width", null))).toBe(
    "#lq.diagram(\n  lq.plot((1,), (1,)),\n)",
  );
  const line = open("lq.plot((1,), (1,))");
  expect(apply(line.text, setOption(line, "title", "[A]"))).toBe(
    "#lq.diagram(title: [A], lq.plot((1,), (1,)))",
  );
  const empty = open("");
  expect(apply(empty.text, setOption(empty, "title", "[A]"))).toBe("#lq.diagram(title: [A])");
});

test("explains errors", () => {
  const error = "value must be strictly positive";
  expect(plotProblem(open('yscale: "log"'), error)).toContain("log scale");
  expect(plotProblem(open(""), error)).toContain("From and To");
  expect(plotProblem(open(""), "unknown variable: a")).toBe("unknown variable: a");
});
