import { readdir, readFile, stat } from "node:fs/promises";
import path from "node:path";
import { languageOf } from "../../shared/doc.js";
import type { Starter } from "../../shared/protocol.js";
import { UserError } from "../errors.js";
import type { Engines } from "../tools/engines.js";
import { type Content, checkFiles } from "./content.js";

interface Shipped extends Starter {
  order: number;
  main: string;
}

/** The templates that ship with Galley: folders with a `starter.json`. */
export class Starters {
  private cache: Shipped[] | null = null;
  private readonly pictures = new Map<string, Promise<Uint8Array>>();

  constructor(
    private readonly dir: string,
    private readonly engines: Engines,
  ) {}

  get hasLatex() {
    return this.engines.latex !== null;
  }

  private async all(): Promise<Shipped[]> {
    if (!this.cache) {
      const out: Shipped[] = [];
      for (const slug of await readdir(this.dir).catch(() => [])) {
        const raw = await readFile(path.join(this.dir, slug, "starter.json"), "utf8").catch(
          () => null,
        );
        if (raw) out.push({ slug, main: "main.typ", ...JSON.parse(raw) });
      }
      this.cache = out.sort((a, b) => a.order - b.order);
    }
    // Nobody can use what this server does not compile.
    return this.cache.filter((s) => this.hasLatex || languageOf(s.main) !== "latex");
  }

  async list(): Promise<Starter[]> {
    return (await this.all()).map(({ slug, name, description }) => ({ slug, name, description }));
  }

  private async find(slug: string) {
    const found = (await this.all()).find((s) => s.slug === slug);
    if (!found) throw new UserError(404, "This template doesn't exist.");
    return { root: path.resolve(this.dir, slug), main: found.main };
  }

  async files(slug: string): Promise<Map<string, Content>> {
    const files = await readTree((await this.find(slug)).root);
    files.delete("starter.json");
    return checkFiles(files);
  }

  /** The first page, drawn once. */
  async picture(slug: string): Promise<Uint8Array> {
    const { root, main } = await this.find(slug);
    let p = this.pictures.get(slug);
    if (!p) {
      p = this.engines
        .of(main)
        .compile("png", { root, main, hasFonts: false, pages: "1", ppi: 64 })
        .then((r) => r.files[0] ?? new Uint8Array());
      p.catch(() => this.pictures.delete(slug));
      this.pictures.set(slug, p);
    }
    return p;
  }
}

export async function readTree(root: string): Promise<Map<string, Uint8Array>> {
  const out = new Map<string, Uint8Array>();
  const names = await readdir(root, { recursive: true });
  for (const name of names) {
    const full = path.join(root, name);
    const s = await stat(full);
    if (s.isFile()) out.set(name.split(path.sep).join("/"), new Uint8Array(await readFile(full)));
  }
  return out;
}
