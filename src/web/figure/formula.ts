/**
 * Formulas as people type them, such as `2x^2 + sin(x)`, and as Typst code,
 * such as `2 * calc.pow(x, 2) + calc.sin(x)`. The reader accepts both.
 */
export type Formula =
  | { type: "number"; text: string }
  | { type: "name"; name: string }
  | { type: "minus"; of: Formula }
  | { type: "op"; op: "+" | "-" | "*" | "/" | "^"; a: Formula; b: Formula }
  | { type: "call"; name: string; args: Formula[] };

/** Functions and how many values they take. */
const FUNCTIONS: Record<string, [number, number]> = {
  sin: [1, 1],
  cos: [1, 1],
  tan: [1, 1],
  asin: [1, 1],
  acos: [1, 1],
  atan: [1, 1],
  sinh: [1, 1],
  cosh: [1, 1],
  tanh: [1, 1],
  sqrt: [1, 1],
  abs: [1, 1],
  exp: [1, 1],
  ln: [1, 1],
  log: [1, 2],
  floor: [1, 1],
  ceil: [1, 1],
  round: [1, 1],
  min: [1, 9],
  max: [1, 9],
  pow: [2, 2],
};
const ALIASES: Record<string, string> = { arcsin: "asin", arccos: "acos", arctan: "atan" };
/** These give Typst an angle, which is not a number yet. */
const ANGLES = new Set(["asin", "acos", "atan"]);
const CONSTANTS = new Set(["pi", "e", "tau", "inf"]);
const SAME: Record<string, string> = { "−": "-", "–": "-", "·": "*", "×": "*", "÷": "/" };

const TOKEN =
  /\s*(?:(\d+(?:\.\d+)?(?:e[+-]?\d+)?|\.\d+(?:e[+-]?\d+)?)|(?:calc\.)?([a-z]+)|(\.rad\(\))|(\S))/giy;

/** Null if the text is not a complete formula. */
export function readFormula(source: string, variable: string | null): Formula | null {
  const text = source.replace(/[−–·×÷]/g, (c) => SAME[c] ?? c).replace(/π/g, " pi ");
  const tokens: { type: "number" | "word" | "rad" | "sign"; text: string }[] = [];
  TOKEN.lastIndex = 0;
  while (TOKEN.lastIndex < text.trimEnd().length) {
    const m = TOKEN.exec(text);
    if (!m) return null;
    if (m[1]) tokens.push({ type: "number", text: m[1] });
    else if (m[2]) tokens.push({ type: "word", text: m[2] });
    else if (m[3]) tokens.push({ type: "rad", text: m[3] });
    else tokens.push({ type: "sign", text: m[4] ?? "" });
  }
  let at = 0;
  const is = (sign: string) => tokens[at]?.type === "sign" && tokens[at]?.text === sign;
  const eat = (sign: string) => {
    if (!is(sign)) return false;
    at++;
    return true;
  };
  const stop = (): never => {
    throw new SyntaxError();
  };
  const sum = (): Formula => {
    let a = product();
    for (;;) {
      if (eat("+")) a = { type: "op", op: "+", a, b: product() };
      else if (eat("-")) a = { type: "op", op: "-", a, b: product() };
      else return a;
    }
  };
  const product = (): Formula => {
    let a = signed();
    for (;;) {
      if (eat("*")) a = { type: "op", op: "*", a, b: signed() };
      else if (eat("/")) a = { type: "op", op: "/", a, b: signed() };
      // "2x" and "3(x + 1)"
      else if (tokens[at]?.type === "word" || is("(")) a = { type: "op", op: "*", a, b: power() };
      else return a;
    }
  };
  const signed = (): Formula => {
    if (eat("-")) return { type: "minus", of: signed() };
    if (eat("+")) return signed();
    return power();
  };
  const power = (): Formula => {
    const a = atom();
    return eat("^") ? { type: "op", op: "^", a, b: signed() } : a;
  };
  const atom = (): Formula => {
    if (eat("(")) {
      const inner = sum();
      return eat(")") ? inner : stop();
    }
    const t = tokens[at++];
    if (t?.type === "number") return { type: "number", text: t.text };
    if (t?.type !== "word") return stop();
    if (t.text === variable) return { type: "name", name: t.text };
    if (CONSTANTS.has(t.text)) return { type: "name", name: t.text };
    const name = ALIASES[t.text] ?? t.text;
    const range = Object.hasOwn(FUNCTIONS, name) && FUNCTIONS[name];
    if (!range || !eat("(")) return stop();
    const args: Formula[] = [];
    do {
      if (tokens[at]?.text === "base" && tokens[at + 1]?.text === ":") at += 2;
      args.push(sum());
    } while (eat(","));
    if (!eat(")") || args.length < range[0] || args.length > range[1]) return stop();
    if (ANGLES.has(name) && tokens[at]?.type === "rad") at++;
    const [a, b] = args;
    if (name === "pow" && a && b) return { type: "op", op: "^", a, b };
    return { type: "call", name, args };
  };
  try {
    const all = sum();
    return at === tokens.length ? all : null;
  } catch {
    return null;
  }
}

const RANK = { "+": 1, "-": 1, "*": 2, "/": 2, "^": 4 };
const rank = (f: Formula) => (f.type === "op" ? RANK[f.op] : f.type === "minus" ? 3 : 5);

/** The formula as Typst code. */
export function formulaCode(f: Formula, variable: string | null): string {
  const code = (x: Formula) => formulaCode(x, variable);
  const within = (x: Formula, least: number) =>
    x.type === "op" && x.op !== "^" && rank(x) < least ? `(${code(x)})` : code(x);
  switch (f.type) {
    case "number":
      return f.text.startsWith(".") ? `0${f.text}` : f.text;
    case "name":
      return f.name === variable ? f.name : `calc.${f.name}`;
    case "minus":
      return `-${within(f.of, 3)}`;
    case "call": {
      const [a, base] = f.args;
      if (f.name === "log" && a && base) return `calc.log(${code(a)}, base: ${code(base)})`;
      return `calc.${f.name}(${f.args.map(code).join(", ")})${ANGLES.has(f.name) ? ".rad()" : ""}`;
    }
    case "op":
      if (f.op === "^")
        return f.a.type === "name" && f.a.name === "e" && variable !== "e"
          ? `calc.exp(${code(f.b)})`
          : `calc.pow(${code(f.a)}, ${code(f.b)})`;
      return `${within(f.a, RANK[f.op])} ${f.op} ${within(f.b, RANK[f.op] + 1)}`;
  }
}

/** The formula as a person would type it. */
export function formulaText(f: Formula): string {
  const within = (x: Formula, least: number) =>
    rank(x) < least ? `(${formulaText(x)})` : formulaText(x);
  switch (f.type) {
    case "number":
      return f.text;
    case "name":
      return f.name;
    case "minus":
      return `-${within(f.of, 3)}`;
    case "call":
      return `${f.name}(${f.args.map(formulaText).join(", ")})`;
    case "op": {
      if (f.op === "^") return `${within(f.a, 5)}^${within(f.b, 5)}`;
      const base = f.b.type === "op" && f.b.op === "^" ? f.b.a : f.b;
      if (f.op === "*" && f.a.type === "number" && (base.type === "name" || base.type === "call"))
        return `${f.a.text}${base.type === "call" ? " " : ""}${formulaText(f.b)}`;
      return `${within(f.a, RANK[f.op])} ${f.op} ${within(f.b, RANK[f.op] + 1)}`;
    }
  }
}

/** A single number: "2.5", "1/3" or "2pi", and "2,5" as many people write it. */
export function numberCode(text: string): string | null {
  const f = readFormula(text.replace(/^(\s*[+-]?\d+),(\d+\s*)$/, "$1.$2"), null);
  return f && formulaCode(f, null);
}
export function numberText(code: string): string | null {
  const f = readFormula(code, null);
  return f && formulaText(f);
}
