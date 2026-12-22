#!/usr/bin/env bash
# Downloads the pinned Typst tools and draw.io into a folder. Used by the
# Dockerfile and for local development: scripts/fetch-tools.sh .tools
set -euo pipefail

TYPST_VERSION=0.15.1
TINYMIST_VERSION=0.15.14
DRAWIO_VERSION=33.0.2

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

pids=()
for tool in typst tinymist drawio; do
  "$tool" &
  pids+=($!)
done
for pid in "${pids[@]}"; do wait "$pid"; done
