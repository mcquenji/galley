# Plan: LaTeX documents

Galley should open, compile and preview LaTeX projects next to Typst ones, for people who have to use a university's or journal's template or write with someone who uses LaTeX.

Status: proposal. Nothing here is built yet.

## Goals

- A project whose main file is a `.tex` file compiles, previews and exports like any other.
- Typst projects behave exactly as before, and an image without LaTeX stays as small as it is.
- A LaTeX document can read nothing but its own project.

Not planned: a visual editor, Tectonic as a second engine, `minted` and other packages that need shell escape, and a figure canvas that writes TikZ.

## Decisions

| Question | Proposal | Why |
| --- | --- | --- |
| Which language is a project? | The ending of its main file decides | It is already in the Yjs document, so there is no migration, and versions remember it, too |
| Which TeX? | TeX Live from Debian, run by `latexmk`: pdfLaTeX, XeLaTeX and LuaLaTeX | Templates are written for it. Tectonic is smaller but only offers XeTeX |
| How does it ship? | Docker build argument `LATEX=1`, off by default | A useful selection of packages adds about 0.9 GB. `texlive-full` would add 8.4 GB |
| How is it confined? | Landlock, through `setpriv` | Docker's default profile blocks the user namespaces that bubblewrap needs |
| Preview | PDF.js in the existing sandboxed frame, with SyncTeX | Tinymist only draws Typst |
| Language server | TeXLab, with `tex-fmt` for formatting | Speaks the same protocol as Tinymist. Both run as separate programs |
| Highlighting | `stex` from `@codemirror/legacy-modes` | MIT. The richer `codemirror-lang-latex` is AGPL, which does not fit Galley's license |
| Figures | Drawn by Typst, included as PDF | Keeps the figure editors without a rewrite of about 9,000 lines for TikZ |

### What was measured

In `node:26-trixie-slim` with Docker's default settings, on Linux 6.12:

- **Speed.** A plain 62-page document with `amsmath` and `hyperref` takes 0.8 s the first time, 0.3 s after an edit in the text and 0.6 s after an edit in a heading. Documents with TikZ, many pictures or a bibliography will take longer.
- **Reading files.** With TeX's default settings, both `\input` and Lua code read a file outside of the project. Lua also read an environment variable.
- **TeX's own protection is not enough.** `openin_any=p` stops pdfLaTeX, but LuaLaTeX then fails to load its fonts.
- **Landlock works** without extra rights for the container. It blocked a file outside of the project and `/proc/<pid>/environ` of another process, which is where the server keeps its secrets.

## Phases

Each phase is a pull request of its own that can be merged and deployed alone. LaTeX is only offered to people from phase 3 on.

### 1. Make room for a second language (small)

`refactor: put typst behind an engine interface`

- An `Engine` interface for compiling, exports and page pictures. `TypstCli` becomes the first one. Limits, queue, timeout and size checks move to a shared runner.
- Take the generic language server client out of `rooms/tinymist.ts`. Pinning the main file and starting the preview stay with Tinymist.
- `Room`, `Exports` and `Starters` ask for the engine of the main file.
- Replace the scattered `extension(path) === "typ"` checks with one helper in `src/shared`.

**Done when** the existing tests pass and nothing looks or behaves differently.

### 2. Compile safely (medium)

`feat(latex): compile and export latex projects`

- The `LATEX=1` image: a TeX Live selection, `latexmk`, `biber` and Poppler. Build LuaTeX's font index into the image.
- **Sandbox.** The project can be read and only the output folder written. The environment is the bare one from `toolEnv`. Shell escape is off, and `latexmk` runs with `-norc`, because a `.latexmkrc` in a project is Perl code that would be run.
- At startup, Galley tries to read a file from inside the sandbox that it must not reach. LaTeX stays off, with a clear log message, if that works or if the kernel has no Landlock.
- Auxiliary files go to an output folder per open project. It is kept between runs, which is what makes the second one fast, and never shared between projects.
- Allow a `.tex` main file. If none is chosen, a `.typ` file still wins; otherwise `main.tex`, then a file with `\documentclass`.
- `% !TEX program = xelatex` or `lualatex` in the main file picks the program. The default is pdfLaTeX.
- PDF from `latexmk`, PNG and SVG from Poppler, one page at a time. The title comes from the PDF, then from `\title`, then from the project's name.
- On an image without LaTeX, say so instead of failing.

**Done when** exports and thumbnails work with all three programs, and tests inside the image show that `\input`, `\openin`, Lua, `\write18`, `.latexmkrc` and symbolic links cannot reach other files, commands or the network.

### 3. Preview (medium)

`feat(latex): show latex documents while writing`

- Compile when typing pauses, one run per project at a time. A newer edit replaces a waiting run. All viewers share the result.
- Keep the last good pages while a run is going or has failed, and show which of the two it is.
- A small PDF.js viewer that speaks the messages `PreviewPane` already knows: zoom, fit, dark pages, page count, theme and menu. It only draws pages again that are on screen, and keeps the scroll position.
- The PDF comes over the existing preview socket and its ticket, so the frame still has no access to the session.
- Click to source and Ctrl+J with SyncTeX. Places in generated files, such as the table of contents, are ignored.
- Read errors and warnings from the log and show them in the list of problems, in the right file and line.
- "Blank LaTeX document" in the dialog for new documents.

**Done when** two people can write a LaTeX document together and both see it update, jump both ways and find their mistakes.

### 4. Editor help (medium)

`feat(latex): complete, highlight and format latex`

- TeXLab for completion of commands, environments, labels, citations and files, plus hover and definitions. Its own builds stay off, since phase 3 does them.
- Highlighting, folding, bracket pairs and closing `\begin` with its `\end`.
- Outline from `\part` to `\subparagraph`.
- Formatting on Ctrl+S with `tex-fmt`.
- The same limits, sandbox and restarts as for Tinymist.

**Done when** everything the editor offers in a `.typ` file either works in a `.tex` file or is hidden there.

### 5. Projects, templates and agents (medium)

`feat(latex): import, move and insert files in latex projects`

- Moving or renaming a file updates `\input`, `\include`, `\includegraphics`, `\addbibresource`, `\bibliography` and `\graphicspath`.
- Dropping a file into the source or onto a page writes the LaTeX for it and adds the package it needs.
- Import a ZIP from Overleaf and find its main file. Leave out generated files such as `.aux` and `.log`.
- Built-in templates: article, lab report and slides with Beamer.
- MCP: instructions, tool descriptions and `create_project` know both languages.
- README and about page.

**Done when** an Overleaf export opens and compiles without changes, as far as its packages are installed.

### 6. Figures and diagrams (medium)

`feat(latex): use figures and diagrams in latex documents`

- LaTeX cannot include SVG. Before a run, Typst draws the figures a document uses (`.typ` figures, Mermaid, Graphviz, D2, WaveDrom) as PDF, cropped to their content. SVG and `.drawio.svg` files are converted, too.
- The source says `\includegraphics{figures/flow.pdf}`. The figure editors open the `figures/flow.typ` it was made from.
- These PDFs are not files of the project, but the ZIP export contains them, so it compiles elsewhere.

**Done when** each kind of figure can be made, inserted and edited again from a LaTeX document, and the exported ZIP compiles with plain TeX Live.

## Order

Phases 1 to 3 build on each other and give a usable first version. 4, 5 and 6 only need phase 3 and can come in any order. If figures matter less than expected, stop after 5.

## Risks

- **Compile time.** Large documents will not feel like Typst. `latexmk` repeats a run when references change. If waiting gets annoying, compile only the first pass while someone is typing and the rest after a longer pause.
- **Missing packages.** A selection never covers every template. The error should name the missing file. Which packages to include is easy to change, so start with the common ones and add on request.
- **Old kernels.** Landlock needs Linux 5.13 or later, and LaTeX stays off without it.
- **Memory and CPU.** TeX runs take turns with Typst's in the same queue. On a small server, LaTeX may need a limit of its own.
- **No tests on GitHub.** Only the about page has a workflow. The sandbox tests need the LaTeX image, so phase 2 should add a workflow that builds it and runs them.
