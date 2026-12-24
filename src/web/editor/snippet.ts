/** Language servers write `$1` and `${1:x}`, CodeMirror reads `${1}` and `${1:x}`. */
export function toSnippet(lsp: string) {
  return lsp.replace(
    /(\\\\\})|\\([$}\\])|\$\{(\d+)(?::([^{}]*))?\}|\$(\d+)|([#$])\{/g,
    (_, closing, escaped, n1, text, n2, literal) => {
      // A backslash and a brace, which CodeMirror reads the same way.
      if (closing) return "\\\\}";
      if (escaped) return escaped === "}" ? "\\}" : escaped;
      if (literal) return `${literal}\\{`;
      const n = n1 ?? n2;
      // $0 is where the cursor ends up last.
      return `\${${n === "0" ? 99 : n}${text ? `:${text}` : ""}}`;
    },
  );
}
