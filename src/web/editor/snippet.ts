/** Language servers write `$1` and `${1:x}`, CodeMirror reads `${1}` and `${1:x}`. */
export function toSnippet(lsp: string) {
  return lsp.replace(
    /\\([$}\\])|\$\{(\d+)(?::([^{}]*))?\}|\$(\d+)|([#$])\{/g,
    (_, escaped, n1, text, n2, literal) => {
      if (escaped) return escaped === "}" ? "\\}" : escaped;
      if (literal) return `${literal}\\{`;
      const n = n1 ?? n2;
      // $0 is where the cursor ends up last.
      return `\${${n === "0" ? 99 : n}${text ? `:${text}` : ""}}`;
    },
  );
}
