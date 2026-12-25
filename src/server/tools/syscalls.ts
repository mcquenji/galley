import path from "node:path";
import type { ToolPaths } from "./runner.js";

/** What the kernel calls this processor, and the numbers of the system calls that are denied. */
const SYSTEMS: Partial<Record<NodeJS.Architecture, { name: number; denied: number[] }>> = {
  // socket, io_uring_setup, utimensat, utime, utimes, futimesat
  x64: { name: 0xc000003e, denied: [41, 425, 280, 132, 235, 261] },
  // It never had the old ones.
  arm64: { name: 0xc00000b7, denied: [198, 425, 88] },
};

/**
 * A filter for system calls (seccomp) for what Landlock does not cover: a
 * program can't open a connection or change the dates of files. Empty where the
 * numbers are not known, which `setpriv` refuses.
 */
export function syscallFilter(arch = process.arch): Buffer {
  const system = SYSTEMS[arch];
  if (!system) return Buffer.alloc(0);
  const LOAD = 0x20;
  const IS = 0x15;
  const IS_AT_LEAST = 0x35;
  const RETURN = 0x06;
  const n = system.denied.length;
  // Each is an operation, how many to skip if true and if false, and a value.
  const code: [number, number, number, number][] = [
    [LOAD, 0, 0, 4],
    [IS, 0, n + 3, system.name],
    [LOAD, 0, 0, 0],
    // The same calls have other numbers in the x32 mode.
    [IS_AT_LEAST, n + 1, 0, 0x40000000],
    ...system.denied.map((call, i): [number, number, number, number] => [IS, n - i, 0, call]),
    [RETURN, 0, 0, 0x7fff0000],
    // "Permission denied"
    [RETURN, 0, 0, 0x00050000 | 13],
  ];
  const out = Buffer.alloc(code.length * 8);
  code.forEach(([op, yes, no, value], i) => {
    out.writeUInt16LE(op, i * 8);
    out.writeUInt8(yes, i * 8 + 2);
    out.writeUInt8(no, i * 8 + 3);
    out.writeUInt32LE(value, i * 8 + 4);
  });
  return out;
}

/** Where `setpriv` finds it. Written when the server starts. */
export const filterFile = (paths: ToolPaths) => path.resolve(paths.dataDir, "syscalls.bpf");
