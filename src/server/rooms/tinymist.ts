import path from "node:path";
import { type ToolPaths, toolEnv } from "../tools/runner.js";
import { LanguageServer, type Position, type ServerOptions } from "./lsp.js";

/** The language server for Typst, which also draws the preview. */
export class Tinymist extends LanguageServer {
  private previewTask = 0;

  constructor(o: ServerOptions & { hasFonts: boolean; paths: ToolPaths }) {
    super(o, {
      name: "tinymist",
      languageId: () => "typst",
      command: [path.resolve(o.paths.toolsDir, "tinymist"), ["lsp"]],
      env: toolEnv(o.paths),
      initializationOptions: {
        exportPdf: "never",
        formatterMode: "typstyle",
        formatterPrintWidth: 100,
        semanticTokens: "disable",
        completion: { postfix: true },
        ...(o.hasFonts ? { fontPaths: [o.root] } : {}),
      },
    });
  }

  /** Starts the preview for a main file and returns its local port. */
  async startPreview(main: string) {
    const file = path.join(this.o.root, main);
    await this.command("tinymist.pinMain", [file]);
    if (this.previewTask)
      await this.command("tinymist.doKillPreview", [`p${this.previewTask}`]).catch(() => {});
    const task = `p${++this.previewTask}`;
    const r = await this.command<{ staticServerPort: number }>("tinymist.doStartPreview", [
      [
        "--task-id",
        task,
        "--data-plane-host",
        "127.0.0.1:0",
        "--control-plane-host",
        "127.0.0.1:0",
        "--partial-rendering",
        "true",
        "--invert-colors",
        "never",
        file,
      ],
    ]);
    return r.staticServerPort;
  }

  scrollPreview(rel: string, pos: Position) {
    return this.command("tinymist.scrollPreview", [
      `p${this.previewTask}`,
      { event: "panelScrollTo", filepath: path.join(this.o.root, rel), ...pos },
    ]);
  }
}
