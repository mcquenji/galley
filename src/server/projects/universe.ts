import { spawn } from "node:child_process";
import { rm } from "node:fs/promises";
import path from "node:path";
import { UserError } from "../errors.js";
import { toolEnv } from "../tools/runner.js";
import type { TypstCli } from "../typst/cli.js";
import { checkFiles } from "./content.js";
import { readTree } from "./starters.js";

export interface UniverseTemplate {
  name: string;
  version: string;
  description: string;
  entrypoint: string;
}

const INDEX = "https://packages.typst.org/preview/index.json";
const FRESH_MS = 6 * 60 * 60_000;

const newer = (a: string, b: string) => a.localeCompare(b, "en", { numeric: true }) > 0;

/** Templates from Typst Universe, the public package registry. */
export class Universe {
  private index: { at: number; items: Promise<UniverseTemplate[]> } | null = null;
  constructor(private readonly typst: TypstCli) {}

  private async load(): Promise<UniverseTemplate[]> {
    const res = await fetch(INDEX, { signal: AbortSignal.timeout(20_000) });
    if (!res.ok) throw new Error(`index: ${res.status}`);
    const all = (await res.json()) as {
      name: string;
      version: string;
      description?: string;
      template?: { entrypoint: string };
    }[];
    const latest = new Map<string, UniverseTemplate>();
    for (const p of all) {
      if (!p.template || !/^[a-z0-9-]+$/i.test(p.name) || !/^\d+\.\d+\.\d+$/.test(p.version))
        continue;
      const known = latest.get(p.name);
      if (known && !newer(p.version, known.version)) continue;
      latest.set(p.name, {
        name: p.name,
        version: p.version,
        description: p.description ?? "",
        entrypoint: p.template.entrypoint,
      });
    }
    return [...latest.values()].sort((a, b) => a.name.localeCompare(b.name));
  }

  async templates() {
    if (!this.index || Date.now() - this.index.at > FRESH_MS) {
      const items = this.load();
      this.index = { at: Date.now(), items };
      items.catch(() => {
        this.index = null;
      });
    }
    try {
      return await this.index.items;
    } catch {
      throw new UserError(502, "Typst Universe can't be reached right now.");
    }
  }

  async search(query: string) {
    const words = query.toLowerCase().split(/\s+/).filter(Boolean);
    return (await this.templates())
      .filter((t) => words.every((w) => `${t.name} ${t.description}`.toLowerCase().includes(w)))
      .slice(0, 60);
  }

  async files(name: string) {
    const t = (await this.templates()).find((x) => x.name === name);
    if (!t) throw new UserError(404, "This template isn't on Typst Universe.");
    const dir = await this.typst.tempDir();
    try {
      const target = path.join(dir, "project");
      const child = spawn(
        path.join(this.typst.paths.toolsDir, "typst"),
        ["init", `@preview/${t.name}:${t.version}`, target],
        { env: toolEnv(this.typst.paths), stdio: "ignore", timeout: 60_000 },
      );
      const code = await new Promise((r) => child.on("close", r).on("error", () => r(-1)));
      if (code !== 0)
        throw new UserError(502, "Downloading this template failed. Try again later.");
      return { files: checkFiles(await readTree(target)), main: t.entrypoint };
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }
}
