import { expect, test } from "vitest";
import { toSnippet } from "./snippet";

// biome-ignore-start lint/suspicious/noTemplateCurlyInString: snippets look like templates
test("snippets of the language server become snippets of the editor", () => {
  expect(toSnippet("table(${1:})")).toBe("table(${1})");
  expect(toSnippet("for ${1:value} in ${2:(1, 2)} {\n\t${3:}\n}$0")).toBe(
    "for ${1:value} in ${2:(1, 2)} {\n\t${3}\n}${99}",
  );
  expect(toSnippet("\\$$1\\$")).toBe("$${1}$");
  expect(toSnippet("\\{$0\\\\}")).toBe("\\{${99}\\\\}");
  expect(toSnippet("a #{")).toBe("a #\\{");
});
// biome-ignore-end lint/suspicious/noTemplateCurlyInString: snippets look like templates
