import { expect, test } from "vitest";
import * as Y from "yjs";
import { filesMap, metaMap } from "../../shared/doc.js";
import { newEntry } from "../projects/content.js";
import { Guard } from "./guard.js";

/** A project and a browser's copy of it. `send` gives the update a change makes. */
function setup(max?: number) {
  const doc = new Y.Doc();
  filesMap(doc).set("a", newEntry("main.typ", { kind: "text", text: "Hallo" }));
  const guard = new Guard(doc, max);
  guard.follow(Y.encodeStateAsUpdate(doc));
  const open = () => {
    const browser = new Y.Doc();
    Y.applyUpdate(browser, Y.encodeStateAsUpdate(doc));
    return (change: (d: Y.Doc) => void) => {
      const before = Y.encodeStateVector(browser);
      browser.transact(() => change(browser));
      return Y.encodeStateAsUpdate(browser, before);
    };
  };
  return { doc, guard, open, send: open() };
}
const text = (d: Y.Doc) => filesMap(d).get("a")?.get("text") as Y.Text;

test("typing and deleting text is fine", () => {
  const { doc, guard, send } = setup();
  for (const u of [send((d) => text(d).insert(5, "!")), send((d) => text(d).delete(0, 2))]) {
    expect(guard.refuse(u)).toBeNull();
    Y.applyUpdate(doc, u);
  }
  expect(text(doc).toString()).toBe("llo!");
});

test("text for a file that was deleted meanwhile does no harm", () => {
  const { doc, guard, send } = setup();
  const late = send((d) => text(d).insert(0, "x"));
  doc.on("update", (u: Uint8Array) => guard.follow(u));
  filesMap(doc).delete("a");
  expect(guard.refuse(late)).toBeNull();
});

test.each<[string, (d: Y.Doc) => void]>([
  ["moves a file", (d) => filesMap(d).get("a")?.set("path", "b.typ")],
  ["adds a file", (d) => filesMap(d).set("b", newEntry("b.typ", { kind: "text", text: "" }))],
  ["deletes a file", (d) => filesMap(d).delete("a")],
  ["chooses the main file", (d) => metaMap(d).set("main", "a")],
  ["adds something of its own", (d) => d.getArray("junk").push([1])],
  ["writes more than a file can hold", (d) => text(d).insert(0, "x".repeat(2 * 1024 * 1024))],
])("refuses an update that %s, and goes on after it", (_, change) => {
  const { guard, open, send } = setup();
  expect(guard.refuse(send(change))).toBeTruthy();
  expect(guard.refuse(open()((d) => text(d).insert(0, "ok")))).toBeNull();
});

test("the project as a whole has a limit", () => {
  const { guard, send } = setup(2_000);
  expect(guard.refuse(send((d) => text(d).insert(0, "x".repeat(1_000))))).toBeNull();
  expect(guard.refuse(send((d) => text(d).insert(0, "x".repeat(3_000))))).toBe("too much text");
});

test("a full project can still be opened again and shortened", () => {
  const { doc, guard, open, send } = setup(1_000);
  const write = (u: Uint8Array) => {
    Y.applyUpdate(doc, u);
    guard.follow(u);
  };
  write(send((d) => text(d).insert(0, "x".repeat(2_000))));
  expect(guard.hasRoom(0)).toBe(false);
  expect(guard.refuse(Y.encodeStateAsUpdate(doc))).toBeNull();
  expect(guard.refuse(open()((d) => text(d).delete(0, 1_500)))).toBeNull();
});

test("tells new text from what is there already", () => {
  const { doc, guard, open, send } = setup();
  expect(guard.isNews(Y.encodeStateAsUpdate(doc))).toBe(false);
  expect(guard.isNews(send((d) => text(d).insert(0, "x")))).toBe(true);
  expect(guard.isNews(Y.encodeStateAsUpdate(doc))).toBe(false);
  const late = open()((d) => text(d).insert(0, "y"));
  doc.on("update", (u: Uint8Array) => guard.follow(u));
  filesMap(doc).delete("a");
  expect(guard.isNews(late)).toBe(true);
});
