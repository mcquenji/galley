import { typstParser } from "codemirror-lang-typst/lezer";
import { useEffect, useState } from "react";
import type { FileEntry } from "../../shared/doc";
import type { Session } from "../lib/session";

interface Entry {
  from: number;
  level: number;
  text: string;
}

/** The headings of the open file. */
export function Outline({
  session,
  file,
  onOpen,
}: {
  session: Session;
  file: FileEntry;
  onOpen: (offset: number) => void;
}) {
  const [entries, setEntries] = useState<Entry[]>([]);
  const text = session.text(file.id);
  useEffect(() => {
    if (!text) return setEntries([]);
    let timer: number | undefined;
    const read = () => setEntries(headings(text.toString()));
    const soon = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(read, 500);
    };
    read();
    text.observe(soon);
    return () => {
      window.clearTimeout(timer);
      text.unobserve(soon);
    };
  }, [text]);
  if (!entries.length) return null;
  return (
    <section aria-label="Contents">
      <h2 className="flex h-11 items-center pl-2 text-sm font-bold">Contents</h2>
      <ul>
        {entries.map((h) => (
          <li key={h.from}>
            <button
              type="button"
              onClick={() => onOpen(h.from)}
              style={{ paddingLeft: 8 + (h.level - 1) * 14 }}
              className="block min-h-8 w-full truncate rounded-control pr-2 text-left text-sm text-muted hover:bg-hover hover:text-ink pointer-coarse:min-h-11"
            >
              {h.text}
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}

function headings(source: string): Entry[] {
  const out: Entry[] = [];
  typstParser.parse(source).iterate({
    enter(n) {
      if (n.name !== "Heading") return;
      const line = source.slice(n.from, n.to);
      const m = /^(=+)\s*(.*)/.exec(line);
      const text = m?.[2]
        ?.replace(/\s*<[\w:.-]+>\s*$/, "")
        .replace(/[*_`]/g, "")
        .trim();
      if (m?.[1] && text) out.push({ from: n.from, level: m[1].length, text });
      return false;
    },
  });
  return out;
}
