/** The components of zap that the palette offers, and what the canvas has to know about them. */
export interface Part {
  fn: string;
  name: string;
  group: string;
  /** Lies between two places, rather than at one. */
  two: boolean;
  /** Its name is this and a number. */
  stem: string;
  /** Written beside it, with its number. */
  symbol?: string;
  /** Written inside of it, for the palette. */
  text?: string;
  /** Where wires end, for those that stand at one place. */
  pins?: string[];
}
const two = (group: string, fn: string, name: string, stem: string, symbol?: string): Part => ({
  fn,
  name,
  group,
  two: true,
  stem,
  ...(symbol ? { symbol } : {}),
});
const one = (group: string, fn: string, name: string, stem: string, ...pins: string[]): Part => ({
  fn,
  name,
  group,
  two: false,
  stem,
  pins,
});
const gate = (fn: string, name: string, text: string): Part => ({
  ...one("Logic", fn, name, "g", "in1", "in2", "in3", "in4", "in5", "in6", "in7", "in8", "out"),
  text,
});

export const PARTS: Part[] = [
  two("Basics", "resistor", "Resistor", "r", "R"),
  two("Basics", "capacitor", "Capacitor", "c", "C"),
  two("Basics", "inductor", "Inductor", "l", "L"),
  two("Basics", "potentiometer", "Potentiometer", "r", "R"),
  two("Basics", "pcapacitor", "Polarized capacitor", "c", "C"),
  two("Basics", "switch", "Switch", "s", "S"),
  two("Basics", "lamp", "Lamp", "la"),
  two("Basics", "fuse", "Fuse", "f"),
  two("Sources", "vsource", "Voltage source", "v", "V"),
  two("Sources", "isource", "Current source", "i", "I"),
  two("Sources", "acvsource", "AC source", "v", "V"),
  two("Sources", "battery", "Battery", "v", "V"),
  two("Sources", "dvsource", "Controlled voltage", "v", "V"),
  two("Sources", "disource", "Controlled current", "i", "I"),
  one("Sources", "ground", "Ground", "gnd", "default"),
  one("Sources", "earth", "Earth", "gnd", "default"),
  one("Sources", "vcc", "Supply +", "vcc", "default"),
  one("Sources", "vee", "Supply −", "vee", "default"),
  two("Semiconductors", "diode", "Diode", "d", "D"),
  two("Semiconductors", "led", "LED", "d", "D"),
  two("Semiconductors", "zener", "Zener diode", "d", "D"),
  two("Semiconductors", "schottky", "Schottky diode", "d", "D"),
  two("Semiconductors", "photodiode", "Photodiode", "d", "D"),
  one("Semiconductors", "npn", "NPN transistor", "q", "b", "c", "e"),
  one("Semiconductors", "pnp", "PNP transistor", "q", "b", "c", "e"),
  one("Semiconductors", "nmos", "NMOS transistor", "m", "g", "d", "s", "bulk"),
  one("Semiconductors", "pmos", "PMOS transistor", "m", "g", "d", "s", "bulk"),
  one("Semiconductors", "njfet", "JFET", "j", "g", "d", "s"),
  {
    ...one("Semiconductors", "opamp", "Amplifier", "u", "minus", "plus", "out", "v", "g"),
    text: "∞",
  },
  gate("land", "AND", "&"),
  gate("lor", "OR", "≥1"),
  gate("lnot", "NOT", "1"),
  gate("lnand", "NAND", "&"),
  gate("lnor", "NOR", "≥1"),
  gate("lxor", "XOR", "=1"),
  gate("lxnor", "XNOR", "=1"),
  { ...one("Logic", "dflipflop", "D flip-flop", "ff", "pin1", "pin3", "pin4", "pin6"), text: "D" },
  {
    ...one("Logic", "jkflipflop", "JK flip-flop", "ff", "pin1", "pin2", "pin3", "pin4", "pin6"),
    text: "JK",
  },
  { ...one("Logic", "srlatch", "SR latch", "ff", "pin1", "pin3", "pin4", "pin6"), text: "SR" },
  { ...two("Devices", "voltmeter", "Voltmeter", "vm"), text: "V" },
  { ...two("Devices", "ammeter", "Ammeter", "am"), text: "A" },
  { ...two("Devices", "dcmotor", "Motor", "mo"), text: "M" },
];

/** Others of the same kinds that can be edited, but are not in the palette. */
const LIKE: Record<string, string> = {
  rheostat: "potentiometer",
  heater: "resistor",
  tunnel: "diode",
  afuse: "fuse",
  cell: "battery",
  multicell: "battery",
  acisource: "isource",
  acmotor: "dcmotor",
  ohmmeter: "voltmeter",
  wattmeter: "voltmeter",
  piezo: "resistor",
  transformer: "resistor",
  circulator: "resistor",
  button: "switch",
  nobutton: "switch",
  noibutton: "switch",
  ncbutton: "switch",
  ncibutton: "switch",
  bjt: "npn",
  mosfet: "nmos",
  nmosd: "nmos",
  pmosd: "pmos",
  jfet: "njfet",
  pjfet: "njfet",
  iopamp: "opamp",
  frame: "ground",
  rground: "ground",
  antenna: "ground",
};
const NAMES: Record<string, string> = {
  piezo: "Piezo",
  transformer: "Transformer",
  circulator: "Circulator",
  antenna: "Antenna",
  heater: "Heater",
  frame: "Frame",
};
const known = new Map(PARTS.map((p) => [p.fn, p]));
export function partOf(fn: string): Part | null {
  const p = known.get(fn) ?? known.get(LIKE[fn] ?? "");
  if (p) return p.fn === fn ? p : { ...p, fn, name: NAMES[fn] ?? p.name };
  if (fn === "adc" || fn === "dac")
    return one("", fn, fn.toUpperCase(), "u", "in", "out", "vcc", "gnd");
  if (fn === "mcu")
    return one("", fn, "Chip", "u", ...Array.from({ length: 60 }, (_, k) => `pin${k + 1}`));
  return null;
}
