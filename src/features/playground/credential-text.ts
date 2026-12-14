/** Purpose: Finds recognizable credential values in textual payloads and HTTP cookie lines. */

export function cookiePairs(line: string) {
  return line.split(";").flatMap((part) => {
    const i = part.indexOf("=");
    return i < 0 ? [] : [{ key: part.slice(0, i).trim(), value: part.slice(i + 1).trim().replace(/^"|"$/g, "") }];
  });
}

function mapMarkupCredentials(source: string, sensitive: (name: string) => boolean, replace: (value: string) => string) {
  const opening = /<!--[\s\S]*?(?:-->|$)|<!\[CDATA\[[\s\S]*?(?:\]\]>|$)|<([A-Za-z_][\w:.-]*)(?:\s[^<>]{0,512})?>/g;
  const pieces: string[] = [];
  let position = 0;
  for (let tag = opening.exec(source); tag; tag = opening.exec(source)) {
    const [, name] = tag;
    if (!name || tag[0].endsWith("/>") || !sensitive(name.split(":").at(-1) ?? name)) continue;
    const closing = new RegExp("</" + name.replaceAll(".", "\\.") + "\\s*>", "ig");
    closing.lastIndex = opening.lastIndex;
    const end = closing.exec(source)?.index ?? source.length;
    const original = source.slice(opening.lastIndex, end);
    const cdata = /^<!\[CDATA\[([\s\S]*)\]\]>$/.exec(original);
    const cleaned = cdata ? "<![CDATA[" + replace(cdata[1]) + "]]>" : replace(original);
    pieces.push(source.slice(position, opening.lastIndex), cleaned);
    opening.lastIndex = position = end;
  }
  return pieces.length ? pieces.join("") + source.slice(position) : source;
}

export function mapCredentialText(source: string, sensitive: (name: string) => boolean, replace: (value: string) => string) {
  return mapMarkupCredentials(source, sensitive, replace)
    .replace(/(["']?)([A-Za-z_][\w.-]{0,127})\1(\s*[:=]\s*)(?:"((?:\\.|[^"\\\r\n])*)"|'((?:\\.|[^'\\\r\n])*)'|(\{\{[\w]+\}\}|[^\s&;,{}<>]+))/g,
      (all, quotes: string, key: string, delimiter: string, double: string | undefined, single: string | undefined, bare: string | undefined) => {
        if (!sensitive(key)) return all;
        const value = double ?? single ?? bare ?? "";
        const changed = replace(value);
        const quote = double !== undefined ? '"' : single !== undefined ? "'" : "";
        return quotes + key + quotes + delimiter + quote + changed + quote;
      })
    .replace(/<input\b[^<>]{0,1024}>/gi, (element) => {
      const name = /\bname\s*=\s*["']?([^"'\s>]+)/i.exec(element)?.[1];
      if (!/\btype\s*=\s*["']?password\b/i.test(element) && (!name || !sensitive(name))) return element;
      return element.replace(/(\bvalue\s*=\s*)(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i,
        (_all, label: string, double: string | undefined, single: string | undefined, bare: string | undefined) =>
          `${label}"${replace(double ?? single ?? bare ?? "")}"`);
    })
    .replace(/\b(Bearer|Basic)( +)([\w.%+/:=-]{3,})/gi, (_all, scheme: string, separator: string, value: string) =>
      scheme + separator + replace(value));
}
