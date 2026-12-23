import { expect, test } from "vitest";
import {
  addArg,
  apply,
  type Call,
  children,
  contentOf,
  dropArgs,
  isExpression,
  markupOf,
  parse,
  plain,
  readCall,
  readValue,
  setArgs,
  unplain,
} from "./code";

const call = (src: string): Call => {
  const node = children(parse(src).topNode)[1];
  const c = node && readCall(src, node);
  if (!c) throw new Error("no call");
  return c;
};
const value = (code: string) => call(`#f(${code})`).args[0]?.value;

test("reads values", () => {
  expect(value("-1.5")).toMatchObject({ type: "number", value: -1.5, unit: "" });
  expect(value(".5cm")).toMatchObject({ type: "number", value: 0.5, unit: "cm" });
  expect(value('"a\\"b"')).toMatchObject({ type: "string", value: 'a"b' });
  expect(value("<a-1>")).toMatchObject({ type: "label", value: "a-1" });
  expect(value("(1, 2)")).toMatchObject({ type: "array", items: [{ value: 1 }, { value: 2 }] });
  expect(value('(end: ">")')).toMatchObject({ type: "dict", entries: { end: { value: ">" } } });
  expect(value("blue.lighten(80%)")).toMatchObject({ type: "other" });
  expect(call("#f(1)[a][b]").args).toHaveLength(3);
  expect(call("#f[a]").inside).toBeNull();
});

test("changes, adds and removes arguments, and leaves the rest alone", () => {
  const src = `#node(\n  (0, 0), // the start\n  [A],\n  fill: red,\n  odd: x => x,\n)`;
  const c = call(src);
  expect(apply(src, setArgs(src, c, { fill: "blue", shape: '"pill"' }))).toBe(
    `#node(\n  (0, 0), // the start\n  [A],\n  fill: blue,\n  odd: x => x, shape: "pill",\n)`,
  );
  expect(apply(src, setArgs(src, c, { fill: null }))).toBe(
    `#node(\n  (0, 0), // the start\n  [A],\n  odd: x => x,\n)`,
  );
  const short = "#f(a, b: 1)";
  expect(apply(short, setArgs(short, call(short), { b: null }))).toBe("#f(a)");
  expect(apply(short, setArgs(short, call(short), { b: null, c: "2" }))).toBe("#f(a, c: 2)");
  const many = "#f(a, b: 1, [x], c: 2)";
  expect(apply(many, setArgs(many, call(many), { b: null, c: null }))).toBe("#f(a, [x])");
  const only = "#f(b: 1)";
  expect(apply(only, setArgs(only, call(only), { b: null }))).toBe("#f()");
  expect(apply("#f()", [addArg(call("#f()"), "1")])).toBe("#f(1)");
  expect(apply("#f[a]", [addArg(call("#f[a]"), "b: 1")])).toBe("#f(b: 1)[a]");
  const first = call(short);
  expect(apply(short, dropArgs(short, first, first.args.slice(0, 1)))).toBe("#f(b: 1)");
});

test("labels are typed as markup, with real line breaks", () => {
  for (const [code, markup] of [
    ["[a \\ b]", "a\nb"],
    ["$x^2$", "$x^2$"],
    ["[Is $x > 0$?]", "Is $x > 0$?"],
    ["[\\+ id \\ \\- name]", "+ id\n- name"],
    ["[]", ""],
  ] as const) {
    expect(markupOf(value(code))).toBe(markup);
    expect(contentOf(markup)).toBe(code);
  }
  expect(markupOf(value("[\n  one\n  two\n]"))).toBe("one two");
  expect(markupOf(value("[\n  - one\n  - two\n]"))).toBeNull();
  expect(contentOf("a $x")).toBeNull();
  expect(contentOf("a ] b")).toBeNull();
  expect(contentOf("a #(")).toBeNull();
});

test("plain text survives", () => {
  for (const t of ["+ get(): List<String>", "- a_b * c #1", 'say "hi"', "~x", "a@b.c"]) {
    const c = readValue(`[${plain(t)}]`, children(parse(`#[${plain(t)}]`).topNode)[1] as never);
    expect(c.type).toBe("content");
    expect(unplain(plain(t))).toBe(t);
  }
});

test("tells complete expressions from broken ones", () => {
  for (const ok of ["1", "red", "(1, 2)", "x => x", 'rgb("#fff")'])
    expect(isExpression(ok)).toBe(true);
  for (const no of ["", "(", "1)", "a b", "[x"]) expect(isExpression(no)).toBe(false);
});
