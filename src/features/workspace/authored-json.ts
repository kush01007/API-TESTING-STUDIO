/** Purpose: Locates credentials in authored JSON without collapsing duplicate object members. */

import { jsonLanguage } from "@codemirror/lang-json";
import { safeCredentialReference } from "./request-template";

type TextSpan = { from: number; to: number };

/** Call after JSON.parse succeeds. The syntax tree retains members that JSON.parse overwrites. */
export function scanAuthoredJson(text: string, sensitive: (key: string) => boolean, remember: (value: unknown) => void) {
  const replacements: TextSpan[] = [];
  const strings: (TextSpan & { value: string })[] = [];
  jsonLanguage.parser.parse(text).iterate({
    enter(node) {
      if (node.name === "String" || node.name === "PropertyName") {
        strings.push({ from: node.from, to: node.to, value: JSON.parse(text.slice(node.from, node.to)) as string });
      } else if (node.name === "Property") {
        const key = node.node.getChild("PropertyName");
        const value = node.node.lastChild;
        if (!key || !value || !sensitive(JSON.parse(text.slice(key.from, key.to)) as string)) return;
        const literal = value.name === "String" ? JSON.parse(text.slice(value.from, value.to)) as string : undefined;
        if (literal === "" || literal !== undefined && safeCredentialReference.test(literal)) return;
        remember(literal);
        replacements.push({ from: value.from, to: value.to });
      }
    },
  });

  return (cleanText: (value: string) => string) => {
    for (const span of strings) if (cleanText(span.value) !== span.value) replacements.push(span);
    let end = 0;
    const pieces = [];
    // A redacted object or array can enclose other sensitive values.
    for (const span of replacements.sort((a, b) => a.from - b.from || b.to - a.to)) {
      if (span.from < end) continue;
      pieces.push(text.slice(end, span.from), '""');
      end = span.to;
    }
    return end === 0 ? text : pieces.join("") + text.slice(end);
  };
}
