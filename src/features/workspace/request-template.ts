/** Purpose: Parses saved URL templates without resolving their variable references. */

import { validVariableTemplate } from "@/engine/chaining/variableResolver";
import { VARIABLE_NAME } from "@/engine/chaining/variableExtractor";

const reference = new RegExp(`\\{\\{${VARIABLE_NAME}\\}\\}`, "g");
export const safeCredentialReference = new RegExp(`^(?:(?:Bearer|Basic) )?\\{\\{${VARIABLE_NAME}\\}\\}$`, "i");

export function parseRequestTemplate(value: string) {
  const template = value.trim();
  if (!validVariableTemplate(template)) throw new Error("Invalid template");
  const markers = new Map<string, string>();
  const leading = /^\{\{[^{}]+\}\}(?=[/?#]|$)/.exec(template)?.[0];
  let prefix = "studio-variable-";
  while (template.toLowerCase().includes(prefix)) prefix = `s-${prefix}`;
  let port = 49000;
  const encoded = template.replace(reference, (token, offset: number) => {
    let marker = `${prefix}${markers.size}-value`;
    const authority = /^(?:https?:\/\/[^/?#]*)$/i.test(template.slice(0, offset));
    if (authority && template[offset - 1] === ":") {
      while (template.includes(String(port)) || markers.has(String(port))) port++;
      marker = String(port++);
    }
    markers.set(marker, token);
    return marker;
  });
  const url = new URL(leading ? `http://${encoded}` : encoded);
  if (!["http:", "https:"].includes(url.protocol) || url.username || url.password || url.href.length > 8192) throw new Error("Invalid HTTP URL");
  const originalSearch = url.search;
  function restore(text: string) {
    for (const [marker, token] of markers) text = text.replaceAll(marker, token);
    return text;
  }
  function href() {
    if (!markers.size) return url.href;
    // URL normalizes dot segments. Keep the template intact so each reference is checked at execution.
    const hash = template.indexOf("#");
    const address = hash < 0 ? template : template.slice(0, hash);
    const question = address.indexOf("?");
    const search = url.search === originalSearch ? (question < 0 ? "" : address.slice(question)) : restore(url.search);
    return (question < 0 ? address : address.slice(0, question)) + search + (url.hash && hash >= 0 ? template.slice(hash) : "");
  }
  return { url, href, restore };
}
