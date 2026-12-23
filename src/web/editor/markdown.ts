/** The little Markdown the language server writes, as DOM nodes (never as HTML). */
export function renderMarkdown(source: string): HTMLElement {
  const root = document.createElement("div");
  root.className = "doc";
  const parts = source.split(/^```(\w*)[^\n]*\n([\s\S]*?)^```\s*$/m);
  for (let i = 0; i < parts.length; i += 3) {
    for (const block of (parts[i] ?? "").split(/\n{2,}/)) {
      const text = block.trim();
      if (!text) continue;
      if (/^(-{3,}|\*{3,})$/.test(text)) {
        root.append(Object.assign(document.createElement("hr"), { className: "my-2 border-line" }));
        continue;
      }
      const heading = /^#{1,6}\s+(.*)$/s.exec(text);
      const p = document.createElement("p");
      if (heading) p.className = "font-semibold";
      inline(p, (heading?.[1] ?? text).replace(/^[-*]\s+/gm, "\u2022 "));
      root.append(p);
    }
    const code = parts[i + 2];
    // Not every package's documentation can be read, and the reader cannot do anything about it.
    if (code !== undefined && !code.startsWith("failed to parse docs")) {
      const pre = document.createElement("pre");
      pre.textContent = code.trimEnd();
      root.append(pre);
    }
  }
  return root;
}

function inline(into: HTMLElement, text: string) {
  const token = /`([^`]+)`|\*\*([^*]+)\*\*|\[([^\]]+)\]\(([^)\s]+)\)/g;
  let at = 0;
  for (const m of text.matchAll(token)) {
    into.append(text.slice(at, m.index));
    at = m.index + m[0].length;
    if (m[1] !== undefined) {
      into.append(Object.assign(document.createElement("code"), { textContent: m[1] }));
    } else if (m[2] !== undefined) {
      into.append(Object.assign(document.createElement("strong"), { textContent: m[2] }));
    } else if (/^https?:\/\//.test(m[4] ?? "")) {
      into.append(
        Object.assign(document.createElement("a"), {
          textContent: m[3],
          href: m[4],
          target: "_blank",
          rel: "noreferrer",
          className: "text-cyan underline",
        }),
      );
    } else into.append(m[3] ?? "");
  }
  into.append(text.slice(at));
}
