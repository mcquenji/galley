# syntax=docker/dockerfile:1

# LATEX=1 adds LaTeX, which makes the image about 1.3 GB larger.
ARG LATEX=0

# Typst, Tinymist and draw.io. A layer of its own, so code changes do not fetch them again.
FROM debian:trixie-slim AS tools
RUN apt-get update \
  && apt-get install -y --no-install-recommends ca-certificates curl unzip xz-utils \
  && rm -rf /var/lib/apt/lists/*
ARG LATEX
COPY scripts/fetch-tools.sh /fetch-tools.sh
RUN LATEX=$LATEX bash /fetch-tools.sh /tools

FROM node:26-trixie-slim AS build
WORKDIR /app
RUN npm install -g pnpm@12.25.1
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN pnpm install --frozen-lockfile
COPY . .
RUN pnpm build

FROM node:26-trixie-slim
# curl: the health check runs it inside the container.
# The fonts are what documents can use without bringing their own.
RUN apt-get update \
  && apt-get install -y --no-install-recommends ca-certificates curl tini \
    fonts-liberation fonts-crosextra-carlito fonts-crosextra-caladea \
    fonts-noto-core fonts-noto-color-emoji \
    fonts-roboto fonts-open-sans fonts-inter fonts-lato fonts-firacode fonts-ebgaramond \
  && rm -rf /var/lib/apt/lists/* \
  && mkdir /data && chown node:node /data
# LATEX_PACKAGES takes more Debian packages, such as "texlive-lang-french" or "texlive-full".
ARG LATEX
ARG LATEX_PACKAGES=
RUN if [ "$LATEX" = 1 ]; then \
    apt-get update \
    && apt-get install -y --no-install-recommends \
      latexmk biber poppler-utils lmodern cm-super-minimal \
      texlive-latex-recommended texlive-latex-extra texlive-fonts-recommended \
      texlive-bibtex-extra texlive-science texlive-pictures texlive-lang-german \
      texlive-luatex texlive-xetex $LATEX_PACKAGES \
    && rm -rf /var/lib/apt/lists/* \
    # LuaLaTeX would look through all fonts again for every document.
    && TEXMFVAR=/var/lib/texmf luaotfload-tool --update --force; \
  fi
WORKDIR /app
ENV NODE_ENV=production \
  PORT=3000 \
  PUBLIC_DIR=/app/dist/public \
  MIGRATIONS_DIR=/app/drizzle \
  STARTERS_DIR=/app/starters \
  TOOLS_DIR=/tools \
  DATA_DIR=/data
COPY --from=tools /tools /tools
# The server is a single bundle: no node_modules in the image.
COPY --from=build /app/dist ./dist
COPY drizzle ./drizzle
COPY starters ./starters
USER node
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=30s --retries=3 \
  CMD curl -fsS "http://127.0.0.1:${PORT:-3000}/healthz" || exit 1
ENTRYPOINT ["tini", "--"]
CMD ["node", "--enable-source-maps", "dist/server/index.mjs"]
