/** Purpose: Detects and substitutes explicit path parameters without rewriting the authored URL. */

import { encodeQueryValue } from "@/engine/chaining/variableResolver";

function parts(url: string) {
  const address = url.trim().split(/[?#]/, 1)[0];
  const prefix = /^(?:[a-z][a-z\d+.-]*:\/\/[^/]*|\{\{[^{}]+\}\}(?=\/|$))/i.exec(address)?.[0] ?? "";
  return { prefix, suffix: url.trim().slice(address.length), path: address.slice(prefix.length) };
}

const tokens = () => /\{\{[^{}]*\}\}|(?<!\{)\{([A-Za-z_][\w.-]*)\}(?!\})|(?<=\/):([A-Za-z_][\w.-]*)(?=\/|$)/g;

export function pathParameters(url: string) {
  return [...new Set([...parts(url).path.matchAll(tokens())].flatMap(([, braces, colon]) => braces || colon ? [braces ?? colon] : []))];
}

export function applyPathParameters(url: string, values: readonly { key: string; value: string }[]) {
  const { prefix, suffix, path } = parts(url);
  return prefix + path.replace(tokens(), (token, braces: string | undefined, colon: string | undefined) => {
    const name = braces ?? colon;
    if (!name) return token;
    const value = values.find(({ key }) => key === name)?.value;
    if (!value?.trim()) throw new Error(`Set a value for path parameter ${name}.`);
    if (value === "." || value === "..") throw new Error("A path parameter cannot be a dot segment.");
    return encodeQueryValue(value);
  }) + suffix;
}
