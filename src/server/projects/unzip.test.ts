import { strToU8, zipSync } from "fflate";
import { expect, test } from "vitest";
import { unzipLimited, ZipTooLarge } from "./unzip.js";

const limits = { entries: 10, file: 10_000, total: 15_000 };
const names = async (z: Uint8Array) =>
  (await unzipLimited(z, limits)).map(([n, d]) => [n, d.length]);

test("reads stored and compressed files, folders and umlauts", async () => {
  const zip = zipSync({
    "a/": new Uint8Array(),
    "a/Übung.typ": [strToU8("x".repeat(500)), { level: 9 }],
    "b.png": [new Uint8Array(20), { level: 0 }],
  });
  expect(await names(zip)).toEqual([
    ["a/", 0],
    ["a/Übung.typ", 500],
    ["b.png", 20],
  ]);
});

test("refuses archives that are too large, whatever they claim", async () => {
  await expect(names(zipSync({ a: new Uint8Array(10_001) }))).rejects.toThrow(ZipTooLarge);
  const two = { a: new Uint8Array(9_000), b: new Uint8Array(9_000) };
  await expect(names(zipSync(two))).rejects.toThrow(ZipTooLarge);
  // Says 5 bytes in its table of contents, and holds 9000.
  const liar = zipSync({ a: [new Uint8Array(9_000), { level: 9 }] });
  const at = Buffer.from(liar.buffer).lastIndexOf(Buffer.from([0x50, 0x4b, 0x01, 0x02]));
  new DataView(liar.buffer, liar.byteOffset).setUint32(at + 24, 5, true);
  await expect(names(liar)).rejects.toThrow();
  await expect(names(strToU8("not a zip"))).rejects.toThrow();
});
