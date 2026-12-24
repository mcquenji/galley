<img src="assets/icon.svg" width="64" height="64" alt="">

# Galley

A self-hosted editor for [Typst](https://typst.app) documents: write together, see the finished pages while typing, and let AI apps help over MCP.

- Source with completion, hover docs, problems and formatting from [Tinymist](https://github.com/Myriad-Dreamin/tinymist), next to a live preview. Click in the preview to jump to the source; Ctrl+J goes the other way.
- Several people in one document, with cursors. Share with people or by link, to edit or to view.
- Projects with folders and files; a library with folders. Import and export as ZIP, and an import that takes over several projects from typst.app at once.
- Start from the built-in templates, any [Typst Universe](https://typst.app/universe) template, or your own, which can be offered to everyone.
- A canvas for figures: flowcharts, state machines, class diagrams, commutative diagrams, circuits and free drawings are made by hand and stay plain Typst code ([fletcher](https://typst.app/universe/package/fletcher), [CeTZ](https://typst.app/universe/package/cetz), [zap](https://typst.app/universe/package/zap)). Plots are set up in a form, with formulas and tables ([lilaq](https://typst.app/universe/package/lilaq)). Both open from code that is already there, too.
- Diagrams in [draw.io](https://www.drawio.com), saved as `*.drawio.svg` in the project and used like any picture. Or written as text in Mermaid, Graphviz, D2 or WaveDrom: a file of its own that people and agents can edit, drawn by a package from Typst Universe. The editor completes and highlights all four, draws the diagram beside the source while it is being written, and marks mistakes in their line.
- Files can be dragged from the file list into the source or onto a page of the preview. Galley writes the code that suits the file and the place, and adds the import if one is needed.
- Renaming or moving a file updates the paths to it in the source.
- The source can be tidied up on Ctrl+S and when leaving a file. Everyone chooses for themselves.
- A version is kept whenever nobody has typed for five minutes. Compare, name and restore them.
- Exports (PDF, PNG, SVG) are named after the document's title.
- Light and dark, on phones too.
- Sign-in through Zitadel. MCP at `/mcp` with OAuth 2.1.

## Run it locally

Needs Node 26, pnpm, Postgres 18, `curl`, `unzip` and `xz`.

```sh
pnpm install
pnpm tools                 # downloads Typst, Tinymist and draw.io into .tools
cp .env.example .env       # set DATABASE_URL and a random BETTER_AUTH_SECRET
docker run -d --name galley-dev-db -p 127.0.0.1:5437:5432 \
  -e POSTGRES_USER=galley -e POSTGRES_PASSWORD=galley postgres:18
pnpm dev                   # http://localhost:5173
```

`pnpm dev:session "Alex Doe" alex@example.com` prints a session cookie, to use the app without Zitadel.

`pnpm typecheck`, `pnpm lint` and `pnpm test` check it. The tests need a second database, `galley_test`, on the same server (or `TEST_DATABASE_URL`).

## Deploy

The `Dockerfile` builds one image that serves everything on port 3000. It needs a Postgres database and a volume at `/data`. Run one instance: open documents live in the memory of the process.

| Variable | |
| --- | --- |
| `DATABASE_URL` | Postgres. Holds everything, uploads and versions included. Back this up. |
| `BETTER_AUTH_URL` | The public address, e.g. `https://galley.example.com` |
| `BETTER_AUTH_SECRET` | 32 or more random characters |
| `ZITADEL_ISSUER` | Address of Zitadel |
| `ZITADEL_CLIENT_ID` | An OIDC web app with PKCE and no secret, with refresh tokens and roles in the ID token. Redirect address: `<BETTER_AUTH_URL>/api/auth/callback/zitadel` |
| `ZITADEL_PROJECT_ID` | The project with the roles below. It has to assert roles on authentication. |
| `ACCESS_ROLES` | Who may sign in. Default `student,admin` |
| `VERSION_IDLE_MINUTES` | Minutes without edits until a version is kept. Default `5` |
| `TINYMIST_MAX_MB` | A language server above this is restarted. Default `3072` |

`/data` holds downloaded Typst packages and working copies. It can be lost without harm.

`/healthz` answers while the process runs, `/readyz` only with a database.

## How it works

- `src/shared`: the document model and the messages between browser and server.
- `src/server/rooms`: an open project. The server holds its Yjs document, a working copy on disk, and one Tinymist process, which gives completions and the preview. Edits are saved to Postgres within a few seconds.
- `src/server/projects`: library, files, versions, exports and templates.
- `src/server/mcp`: the tools for AI apps. They edit the same live document people have open.
- `src/server/typst`: compiling with the Typst CLI in a restricted working folder.
- `src/web`: the interface, with React and CodeMirror.
- `starters`: the built-in templates. Each folder is a project plus a `starter.json`.

The preview and draw.io run in sandboxed frames with their own origin, so a document cannot reach the session of the person viewing it.

## License

[MIT](LICENSE). `src/web/figure/outlines.json` is drawn with [zap](https://codeberg.org/grangelouis/zap) by Louis Grange. Typst, Tinymist and draw.io are downloaded when the image is built and keep their own licenses.
