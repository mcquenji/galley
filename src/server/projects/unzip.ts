import { promisify } from "node:util";
import { inflateRaw } from "node:zlib";

const inflate = promisify(inflateRaw);

export interface ZipLimits {
  entries: number;
  /** Bytes per file, and of all files together. */
  file: number;
  total: number;
}
export class ZipTooLarge extends Error {
  override name = "ZipTooLarge";
}

/**
 * Unpacks an archive by its table of contents. Sizes in there are only claims,
 * so the limits hold for the bytes that really come out.
 */
export async function unzipLimited(zip: Uint8Array, limits: ZipLimits) {
  const data = Buffer.from(zip.buffer, zip.byteOffset, zip.byteLength);
  const end = data.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  if (end < 0 || end + 22 > data.length) throw new Error("no table of contents");
  const count = data.readUInt16LE(end + 10);
  let at = data.readUInt32LE(end + 16);
  if (count === 0xffff || at === 0xffffffff) throw new ZipTooLarge("ZIP64");
  if (count > limits.entries) throw new ZipTooLarge("too many files");

  const entries: { name: string; packed: Buffer; method: number; size: number }[] = [];
  let claimed = 0;
  for (let i = 0; i < count; i++) {
    if (data.readUInt32LE(at) !== 0x02014b50) throw new Error("broken table of contents");
    const flags = data.readUInt16LE(at + 8);
    const method = data.readUInt16LE(at + 10);
    const packedSize = data.readUInt32LE(at + 20);
    const size = data.readUInt32LE(at + 24);
    const nameLength = data.readUInt16LE(at + 28);
    const start = data.readUInt32LE(at + 42);
    const raw = data.subarray(at + 46, at + 46 + nameLength);
    const name = raw.toString(flags & 0x800 || isUtf8(raw) ? "utf8" : "latin1");
    at += 46 + nameLength + data.readUInt16LE(at + 30) + data.readUInt16LE(at + 32);

    if (flags & 1) throw new Error("encrypted");
    if (method !== 0 && method !== 8) throw new Error("unknown compression");
    claimed += size;
    if (size > limits.file || claimed > limits.total) throw new ZipTooLarge(name);
    if (data.readUInt32LE(start) !== 0x04034b50) throw new Error("broken entry");
    const from = start + 30 + data.readUInt16LE(start + 26) + data.readUInt16LE(start + 28);
    if (from + packedSize > data.length || (method === 0 && packedSize !== size))
      throw new Error("broken entry");
    entries.push({ name, packed: data.subarray(from, from + packedSize), method, size });
  }

  const out: [string, Uint8Array][] = [];
  for (const e of entries) {
    // The claim has passed the limits, and here it is all there can be.
    const content =
      e.method === 0
        ? e.packed
        : e.size === 0
          ? Buffer.alloc(0)
          : await inflate(e.packed, { maxOutputLength: e.size });
    if (content.length !== e.size) throw new Error("broken entry");
    out.push([e.name, new Uint8Array(content)]);
  }
  return out;
}

const isUtf8 = (b: Uint8Array) => {
  try {
    new TextDecoder("utf-8", { fatal: true }).decode(b);
    return true;
  } catch {
    return false;
  }
};
