<img src="assets/icon.svg" width="64" height="64" alt="">

# Galley

[galley.mcquenji.dev](https://galley.mcquenji.dev)

A self-hosted editor for [Typst](https://typst.app) documents, and for LaTeX ones if you want: write together, see the finished pages while typing, and let AI apps help over MCP.

- Source with completion, hover docs, problems and formatting from [Tinymist](https://github.com/Myriad-Dreamin/tinymist), next to a live preview. Click in the preview to jump to the source; Ctrl+J goes the other way.
- Several people in one document, with cursors. Share with people or by link, to edit or to view.
- Projects with folders and files; a library with folders. Import and export as ZIP, and an import that takes over several projects from typst.app at once.
- [LaTeX](#latex) documents next to Typst ones, with the same editor, preview, figures, versions and tools for AI apps.
- Start from the built-in templates, any [Typst Universe](https://typst.app/universe) template, or your own, which can be offered to everyone.
- A canvas for figures: flowcharts, state machines, class diagrams, commutative diagrams, circuits and free drawings are made by hand and stay plain Typst code ([fletcher](https://typst.app/universe/package/fletcher), [CeTZ](https://typst.app/universe/package/cetz), [zap](https://typst.app/universe/package/zap)). Plots are set up in a form, with formulas and tables ([lilaq](https://typst.app/universe/package/lilaq)). Both open from code that is already there, too.
- Diagrams in [draw.io](https://www.drawio.com), saved as `*.drawio.svg` in the project and used like any picture. Or written as text in Mermaid, Graphviz, D2 or WaveDrom: a file of its own that people and agents can edit, drawn by a package from Typst Universe. The editor completes and highlights all four, draws the diagram beside the source while it is being written, and marks mistakes in their line.
- Files can be dragged from the file list into the source or onto a page of the preview. Galley writes the code that suits the file and the place, and adds the import if one is needed.
- A right click on documents, folders, files, the source, the preview, figures and versions opens a menu with what can be done there. With Shift, it opens the browser's own.
- Renaming or moving a file updates the paths to it in the source.
- The source can be tidied up on Ctrl+S and when leaving a file. Everyone chooses for themselves.
- A version is kept whenever nobody has typed for five minutes. Compare, name and restore them.
- Exports (PDF, PNG, SVG) are named after the document's title.
- Light and dark, on phones too.
- Sign-in with Google, Microsoft, GitHub, GitLab, Discord, Zitadel or any OpenID Connect server, several at once if you like. MCP at `/mcp` with OAuth 2.1.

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

`pnpm dev:session "Alex Doe" alex@example.com` prints a session cookie, to use the app without setting up a way to sign in.

`pnpm typecheck`, `pnpm lint` and `pnpm test` check it. The tests need a second database, `galley_test`, on the same server (or `TEST_DATABASE_URL`).

## Deploy

The `Dockerfile` builds one image that serves everything on port 3000. It needs a Postgres database and a volume at `/data`. Run one instance: open documents live in the memory of the process.

| Variable | |
| --- | --- |
| `DATABASE_URL` | Postgres. Holds everything, uploads and versions included. Back this up. |
| `BETTER_AUTH_URL` | The public address, e.g. `https://galley.example.com` |
| `BETTER_AUTH_SECRET` | 32 or more random characters |
| `VERSION_IDLE_MINUTES` | Minutes without edits until a version is kept. Default `5` |
| `TINYMIST_MAX_MB` | A language server above this is restarted. Default `3072` |

Put a reverse proxy with HTTPS in front that sets `X-Forwarded-For` itself. Galley limits requests per address and takes the address from that header, so it must not be reachable directly.

`/data` holds downloaded Typst packages and working copies. It can be lost without harm.

`/healthz` answers while the process runs, `/readyz` only with a database.

### LaTeX

LaTeX is off by default, because it makes the image about 1.3 GB larger. Build with `--build-arg LATEX=1` to add it. The image then has the most common parts of TeX Live; `--build-arg LATEX_PACKAGES="texlive-lang-french texlive-publishers"` adds more from Debian, and `texlive-full` adds everything. Packages cannot be installed from the editor, but a project can bring its own `.sty` and `.cls` files.

A project is a LaTeX project when its main file ends in `.tex`.

- `latexmk` runs it with pdfLaTeX, or with XeLaTeX if the document loads `fontspec`. A first line such as `% !TEX program = lualatex` decides otherwise. BibTeX and Biber work, shell escape does not.
- The preview follows a moment after you stop typing, since LaTeX always sets the whole document. Completion and hover docs come from [TeXLab](https://github.com/latex-lsp/texlab), formatting from [tex-fmt](https://github.com/WGUNDERWOOD/tex-fmt).
- Figures from the canvas, text diagrams and draw.io drawings work here as well. Galley draws each one to a PDF of the same name before LaTeX runs, so `\includegraphics{flow.pdf}` shows `flow.typ`. The ZIP export contains these PDFs.
- Exports are PDF, PNG, SVG and ZIP. A ZIP from Overleaf can be imported.

LaTeX documents can read and write files and load some from the web, so each run is confined: it sees only its project and has no network. This takes Landlock and seccomp, so Linux 5.13 or later and a container runtime that allows them, as Docker does. Where that does not work, Galley says so in its log and leaves LaTeX off. Documents can then still be opened and edited.

To develop with it, install TeX Live, `latexmk`, `biber` and `poppler-utils`, and get the rest with `LATEX=1 pnpm tools`. `setpriv` from util-linux must support Landlock and seccomp filters, which it does in Debian 13.

### Signing in

Set up at least one provider. With several, the sign-in page shows a button for each. Every provider needs the redirect address `<BETTER_AUTH_URL>/api/auth/callback/<id>`.

| Provider | id | Variables |
| --- | --- | --- |
| Google | `google` | `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` |
| Microsoft | `microsoft` | `MICROSOFT_CLIENT_ID`, `MICROSOFT_CLIENT_SECRET`, and `MICROSOFT_TENANT_ID` to allow only your organisation |
| GitHub | `github` | `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET` |
| GitLab | `gitlab` | `GITLAB_CLIENT_ID`, `GITLAB_CLIENT_SECRET`, and `GITLAB_ISSUER` for your own server. Scope: `read_user` |
| Discord | `discord` | `DISCORD_CLIENT_ID`, `DISCORD_CLIENT_SECRET` |
| Any OpenID Connect server, such as Keycloak or Authentik | `oidc` | `OIDC_ISSUER`, `OIDC_CLIENT_ID`, `OIDC_NAME` for the button, and `OIDC_CLIENT_SECRET`. Without a secret, it is a public client with PKCE. `OIDC_CLIENT_AUTH=client_secret_post` if the server does not take the secret as Basic authentication |
| Zitadel, with roles | `zitadel` | `ZITADEL_ISSUER`, `ZITADEL_CLIENT_ID`, `ZITADEL_PROJECT_ID`, see below |

**Everyone with an account at the provider can use Galley, unless you set `ACCESS_EMAILS`.** It takes addresses and domains: `ACCESS_EMAILS=alex@example.com,@example.org`. Taking someone off the list ends their access after a restart. Without the list, people can only be found by their whole address when sharing, but templates offered to everyone really are offered to everyone.

The provider has to confirm that the address belongs to the person. OpenID Connect servers do so with the claim `email_verified`. Microsoft does for personal accounts and your own tenant; other organisations need the optional claim `xms_edov`. Someone who signs in with the same confirmed address at two providers gets the same account.

Zitadel goes by roles instead of the list. Its app is an OIDC web app with PKCE and no secret, with refresh tokens and roles in the ID token, in a project that asserts roles on authentication. `ACCESS_ROLES` says which roles may sign in, by default `student,admin`. Galley asks again every ten minutes, so a role that is taken away ends the access.

## How it works

- `src/shared`: the document model and the messages between browser and server.
- `src/server/rooms`: an open project. The server holds its Yjs document, a working copy on disk, and one language server. For Typst that is Tinymist, which gives completions and the preview, for LaTeX it is TeXLab. Edits are saved to Postgres within a few seconds.
- `src/server/projects`: library, files, versions, exports and templates.
- `src/server/mcp`: the tools for AI apps. They edit the same live document people have open.
- `src/server/typst`: compiling with the Typst CLI in a restricted working folder.
- `src/server/latex`: compiling with `latexmk` in a sandbox, the LaTeX preview, and drawing figures for it.
- `src/web`: the interface, with React and CodeMirror.
- `starters`: the built-in templates. Each folder is a project plus a `starter.json`.
- `site`: the about page, published to GitHub Pages on every push to `main` that changes it.

The preview and draw.io run in sandboxed frames with their own origin, so a document cannot reach the session of the person viewing it.

## License

[MIT](LICENSE). `src/web/figure/outlines.json` is drawn with [zap](https://codeberg.org/grangelouis/zap) by Louis Grange. Typst, Tinymist and draw.io are downloaded when the image is built and keep their own licenses, and so do TeX Live, TeXLab, tex-fmt, Poppler and PDF.js in an image with LaTeX.
