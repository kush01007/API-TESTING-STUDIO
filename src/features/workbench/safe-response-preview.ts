/** Purpose: Converts captured HTML into an inert, attribute-free preview document. */

const allowed = new Set("article blockquote br caption code dd div dl dt em h1 h2 h3 h4 h5 h6 hr li main ol p pre section small span strong table tbody td th thead tr ul".split(" "));
export const MAX_HTML_PREVIEW = 64 * 1024;
const escape = (value: string) => value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");

export function safeHtmlDocument(source: string) {
  // Rebuild each permitted tag without attributes. Never parse untrusted markup in the application document.
  const clean = source.slice(0, MAX_HTML_PREVIEW).replace(/<!--[\s\S]*?(?:-->|$)|<(script|style|iframe|object|svg|math|template)\b[^>]*>[\s\S]*?(?:<\/\1\s*>|$)/gi, "");
  const tokens = /<\/?([A-Za-z][\w-]*)\b[^<>]*>/g;
  let position = 0;
  let body = "";
  for (const match of clean.matchAll(tokens)) {
    const tag = match[1].toLowerCase();
    body += escape(clean.slice(position, match.index));
    if (allowed.has(tag)) body += `<${match[0][1] === "/" ? "/" : ""}${tag}>`;
    position = match.index + match[0].length;
  }
  body += escape(clean.slice(position));
  return `<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; base-uri 'none'; form-action 'none'; style-src 'unsafe-inline'"><style>:root{color-scheme:light dark}body{font:14px system-ui;margin:12px;overflow-wrap:anywhere}pre{white-space:pre-wrap}td,th{padding:4px}</style>${body}`;
}
