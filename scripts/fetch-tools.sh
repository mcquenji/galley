#!/usr/bin/env bash
# Downloads the pinned Typst tools and draw.io into a folder. Used by the
# Dockerfile and for local development: scripts/fetch-tools.sh .tools
# With LATEX=1, also those for LaTeX. TeX Live itself comes from the system.
set -euo pipefail

TYPST_VERSION=0.15.1
TINYMIST_VERSION=0.15.14
DRAWIO_VERSION=33.0.2
TEXLAB_VERSION=5.26.0
TEX_FMT_VERSION=0.6.0
PDFJS_VERSION=6.5.438

out=${1:?usage: fetch-tools.sh <folder>}
mkdir -p "$out"
out=$(cd "$out" && pwd)
arch=$(uname -m)
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
gh=https://github.com

typst() {
  curl -fsSL "$gh/typst/typst/releases/download/v$TYPST_VERSION/typst-$arch-unknown-linux-musl.tar.xz" -o "$tmp/typst.tar.xz"
  mkdir "$tmp/typst" && tar -xJf "$tmp/typst.tar.xz" -C "$tmp/typst" --strip-components=1
  install -m 755 "$tmp/typst/typst" "$out/typst"
}
tinymist() {
  curl -fsSL "$gh/Myriad-Dreamin/tinymist/releases/download/v$TINYMIST_VERSION/tinymist-$arch-unknown-linux-musl.tar.gz" -o "$tmp/tinymist.tar.gz"
  mkdir "$tmp/tinymist" && tar -xzf "$tmp/tinymist.tar.gz" -C "$tmp/tinymist"
  install -m 755 "$(find "$tmp/tinymist" -type f -name tinymist | head -1)" "$out/tinymist"
}
drawio() {
  curl -fsSL "$gh/jgraph/drawio/releases/download/v$DRAWIO_VERSION/draw.war" -o "$tmp/draw.war"
  rm -rf "$out/drawio" && mkdir "$out/drawio"
  unzip -q "$tmp/draw.war" -d "$out/drawio"
  # Server-side parts of the Java app and the cloud integrations are not used.
  rm -rf "$out/drawio/WEB-INF" "$out/drawio/META-INF"
}
texlab() {
  mkdir "$tmp/texlab"
  curl -fsSL "$gh/latex-lsp/texlab/releases/download/v$TEXLAB_VERSION/texlab-$arch-linux.tar.gz" | tar -xz -C "$tmp/texlab"
  install -m 755 "$tmp/texlab/texlab" "$out/texlab"
}
texfmt() {
  mkdir "$tmp/tex-fmt"
  curl -fsSL "$gh/WGUNDERWOOD/tex-fmt/releases/download/v$TEX_FMT_VERSION/tex-fmt-$arch-linux.tar.gz" | tar -xz -C "$tmp/tex-fmt"
  install -m 755 "$tmp/tex-fmt/tex-fmt" "$out/tex-fmt"
}
pdfjs() {
  curl -fsSL "$gh/mozilla/pdf.js/releases/download/v$PDFJS_VERSION/pdfjs-$PDFJS_VERSION-legacy-dist.zip" -o "$tmp/pdfjs.zip"
  unzip -q "$tmp/pdfjs.zip" -d "$tmp/pdfjs"
  rm -rf "$out/pdfjs" && mkdir "$out/pdfjs"
  # Only what draws pages: the preview has a viewer of its own.
  cp "$tmp"/pdfjs/build/pdf.mjs "$tmp"/pdfjs/build/pdf.worker.mjs "$tmp"/pdfjs/LICENSE "$out/pdfjs"
  cp -r "$tmp"/pdfjs/web/{cmaps,standard_fonts,wasm,iccs} "$out/pdfjs"
}

tools=(typst tinymist drawio)
if [ "${LATEX:-0}" = 1 ]; then tools+=(texlab texfmt pdfjs); fi
pids=()
for tool in "${tools[@]}"; do
  "$tool" &
  pids+=($!)
done
for pid in "${pids[@]}"; do wait "$pid"; done
