import type { Suggester, Suggestion } from "./suggestion";

// Pairs, because an object would put the digits first.
const WAVES = [
  ["0", "Low"],
  ["1", "High"],
  [".", "Goes on as before"],
  ["x", "Unknown"],
  ["z", "Not driven"],
  ["=", "Data, named in data"],
  ["3", "Data in yellow"],
  ["4", "Data in orange"],
  ["5", "Data in blue"],
  ["p", "Clock that starts high"],
  ["n", "Clock that starts low"],
  ["P", "Clock with an arrow, starts high"],
  ["N", "Clock with an arrow, starts low"],
  ["u", "Pulled up"],
  ["d", "Pulled down"],
  ["|", "A gap in time"],
].map(([label = "", about = ""]): Suggestion => ({ label, about }));
const s = (label: string, about: string, insert: string): Suggestion => ({ label, about, insert });
const LANE = [
  s("name", "Text on the left", 'name: "#{}"'),
  { ...s("wave", "One character for each step", 'wave: "#{}"'), more: true },
  s("data", "Names for the data steps", 'data: ["#{}"]'),
  s("node", "Marks for edge, such as .a..b", 'node: "#{}"'),
  s("period", "How long one step is", "period: #{2}"),
  s("phase", "Moves it to the left", "phase: #{0.5}"),
];
const SIGNALS = [
  s("{ name, wave }", "One signal", '{ name: "#{name}", wave: "#{0.1.}" },'),
  s("clock", "A clock", '{ name: "clk", wave: "#{p.....}" },'),
  s("bus", "Values with names", '{ name: "#{bus}", wave: "#{x.=.x}", data: ["#{data}"] },'),
  s("group", "Signals that belong together", '["#{Group}",\n  #{}\n],'),
  s("{}", "An empty line", "{},"),
];
const TOP = [
  s("signal", "The signals", "signal: [\n  #{}\n],"),
  s("edge", "Arrows between marks", 'edge: ["#{a~>b} #{text}"],'),
  s("head", "Title above", 'head: { text: "#{Title}" },'),
  s("foot", "Text below", 'foot: { text: "#{Text}" },'),
  s("config", "Size and look", "config: { hscale: #{2} },"),
];
const TITLE = [
  s("text", "What it says", 'text: "#{}"'),
  s("tick", "Numbers at the lines, from here", "tick: #{0}"),
  s("tock", "Numbers between the lines, from here", "tock: #{0}"),
  s("every", "Only every such number", "every: #{2}"),
];
const CONFIG = [
  s("hscale", "Width of a step: 1, 2, 3 …", "hscale: #{2}"),
  s("skin", "Look", 'skin: "#{narrow}"'),
];
const TEMPLATE = s(
  "signal",
  "A clock and a signal",
  '{\n  signal: [\n    { name: "clk", wave: "p....." },\n    { name: "#{data}", wave: "#{0.1.0.}" },\n  ],\n}\n',
);

export const wavedrom: Suggester = ({ text, pos }) => {
  // The brackets, keys and strings around the cursor.
  const open: { bracket: string; key: string }[] = [];
  let key = "";
  let quote: { mark: string; at: number } | null = null;
  for (let i = 0; i < pos; i++) {
    const c = text[i] ?? "";
    if (quote) {
      if (c === "\\") i++;
      else if (c === quote.mark) quote = null;
    } else if (c === '"' || c === "'") quote = { mark: c, at: i };
    else if (c === "/" && text[i + 1] === "/") {
      const end = text.indexOf("\n", i);
      if (end < 0 || end >= pos) return null;
      i = end;
    } else if (c === "{" || c === "[") {
      open.push({ bracket: c, key });
      key = "";
    } else if (c === "}" || c === "]") {
      open.pop();
      key = "";
    } else if (c === ",") key = "";
    else if (c === ":") key = /["']?(\w+)["']?\s*$/.exec(text.slice(0, i))?.[1] ?? "";
  }
  if (quote)
    return key === "wave" ? { from: pos, items: WAVES, eager: quote.at === pos - 1 } : null;
  const word = /[\w{[]?\w*$/.exec(text.slice(0, pos))?.[0].replace(/^[{[]/, "") ?? "";
  const from = pos - word.length;
  const around = open.at(-1);
  if (!around) return text.slice(0, from).trim() ? null : { from, items: [TEMPLATE], eager: true };
  if (key) return null;
  // A new entry only begins behind a bracket or a comma.
  if (!/[{[,]\s*$/.test(text.slice(0, from))) return null;
  if (around.bracket === "[") return { from, items: SIGNALS };
  if (around.key === "config") return { from, items: CONFIG };
  if (around.key === "head" || around.key === "foot") return { from, items: TITLE };
  return { from, items: open.length > 1 ? LANE : TOP };
};
