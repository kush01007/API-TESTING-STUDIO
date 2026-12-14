/** Purpose: Checks bounded XML request text without allowing document types or external entities. */

export function validateXmlDocument(xml: string) {
  for (const character of xml) {
    const code = character.charCodeAt(0);
    if ((code < 32 && code !== 9 && code !== 10 && code !== 13) || code === 0xfffe || code === 0xffff) {
      throw new Error("Remove invalid XML characters.");
    }
  }
  const stack: string[] = [];
  let root = false;
  let declaration = false;
  // Tokenize quoted attribute values as part of their tag. Nothing is expanded or fetched.
  const scan = /<!--[\s\S]*?-->|<!\[CDATA\[[\s\S]*?\]\]>|<\?xml\s+[^?]*\?>|<\/?[A-Za-z_][\w.:-]*(?:\s+[A-Za-z_][\w.:-]*\s*=\s*(?:"[^"<]*"|'[^'<]*'))*\s*\/?>|[^<]+/gy;
  function checkEntities(value: string) {
    if (/&(?!(?:amp|lt|gt|quot|apos|#\d+|#x[0-9a-f]+);)/i.test(value)) throw new Error("XML contains an invalid entity. Document types and external entities are not supported.");
  }
  let index = 0;
  while (index < xml.length) {
    const match = scan.exec(xml);
    if (!match) throw new Error("Enter well-formed XML without document types or processing instructions.");
    index = scan.lastIndex;
    const token = match[0];
    if (token.startsWith("<!--")) {
      if (token.slice(4, -3).includes("--") || token.endsWith("--->")) throw new Error("XML comments cannot contain a double hyphen.");
      continue;
    }
    if (token.startsWith("<?xml")) {
      if (declaration || match.index !== 0) throw new Error("Place the XML declaration at the start of the document.");
      declaration = true;
      continue;
    }
    if (token.startsWith("<![CDATA[")) {
      if (!stack.length) throw new Error("CDATA must be inside the XML root element.");
      continue;
    }
    if (!token.startsWith("<")) {
      if (!stack.length && token.trim()) throw new Error("XML needs a single root element.");
      checkEntities(token);
      continue;
    }
    const name = /^<\/?([^\s/>]+)/.exec(token)![1];
    if (token.startsWith("</")) {
      if (!/^<\/[^\s/>]+\s*>$/.test(token) || stack.pop() !== name) throw new Error("Close XML elements in the order they were opened.");
      continue;
    }
    if (!stack.length) {
      if (root) throw new Error("XML needs a single root element.");
      root = true;
    }
    checkEntities(token);
    const attributes = new Set<string>();
    for (const [, attribute] of token.matchAll(/\s+([A-Za-z_][\w.:-]*)\s*=\s*(?:"[^"]*"|'[^']*')/g)) {
      if (attributes.has(attribute)) throw new Error("Use each XML attribute name only once per element.");
      attributes.add(attribute);
    }
    if (!token.endsWith("/>")) stack.push(name);
    if (stack.length > 64) throw new Error("The XML document has too many nested elements.");
  }
  if (!root || stack.length) throw new Error("Enter a complete XML document with one root element.");
}
