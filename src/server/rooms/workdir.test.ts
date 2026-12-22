import { mkdtemp, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { expect, test } from "vitest";
import { type DiskFile, Workdir } from "./workdir.js";

test("a folder can become a file, and a file a folder", async () => {
  const w = new Workdir(await mkdtemp(path.join(tmpdir(), "galley-wd-")), async () => null);
  const put = (files: Record<string, string>) =>
    w.sync(
      new Map(
        Object.entries(files).map(([p, text]): [string, DiskFile] => [p, { kind: "text", text }]),
      ),
    );
  await put({ "a/b/c.typ": "1" });
  await put({ a: "2" });
  expect(await readFile(path.join(w.root, "a"), "utf8")).toBe("2");
  await put({ "a/b.typ": "3" });
  expect(await readFile(path.join(w.root, "a/b.typ"), "utf8")).toBe("3");
  await w.remove();
});
