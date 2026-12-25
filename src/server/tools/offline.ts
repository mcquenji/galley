import path from "node:path";
import type { ToolPaths } from "./runner.js";

/** What the kernel calls this processor, and the numbers of `socket` and `io_uring_setup`. */
const SYSTEMS: Partial<Record<NodeJS.Architecture, [arch: number, socket: number, ring: number]>> =
  { x64: [0xc000003e, 41, 425], arm64: [0xc00000b7, 198, 425] };

/**
 * A filter for system calls (seccomp) that lets a program do everything but
 * open a connection. Landlock can only do that on newer systems. Empty where
 * the numbers are not known, which `setpriv` refuses.
 */
export function offlineFilter(arch = process.arch): Buffer {
  const system = SYSTEMS[arch];
  if (!system) return Buffer.alloc(0);
  const [name, socket, ring] = system;
  const LOAD = 0x20;
  const IS = 0x15;
  const IS_AT_LEAST = 0x35;
  const RETURN = 0x06;
  // Each is an operation, how many to skip if true and if false, and a value.
  const code: [number, number, number, number][] = [
    [LOAD, 0, 0, 4],
    [IS, 0, 5, name],
    [LOAD, 0, 0, 0],
    // The same calls have other numbers in the x32 mode.
    [IS_AT_LEAST, 3, 0, 0x40000000],
    [IS, 2, 0, socket],
    [IS, 1, 0, ring],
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
export const offlineFile = (paths: ToolPaths) => path.resolve(paths.dataDir, "offline.bpf");
