/** Purpose: Converts a single cURL command to a reviewable Studio draft without invoking a shell. */

import { savedDraft, sensitiveName, WorkspaceInputError } from "@/features/workspace/workspace-data";

function words(source: string) {
  if (!source.trim() || new TextEncoder().encode(source).length > 48 * 1024) throw new WorkspaceInputError("Paste one cURL command up to 48 KiB.");
  const input = source.replace(/(?:\\|`|\^)\r?\n/g, "");
  const parts: string[] = [];
  let token = "", quote = "", started = false;
  const flush = () => { if (started) parts.push(token); token = ""; started = false; };
  for (let i = 0; i < input.length; i++) {
    const ch = input[i], next = input[i + 1];
    if (ch === quote) { quote = ""; continue; }
    if (ch === "\\" && quote !== "'" && next && !/\r|\n/.test(next)) {
      if (!quote || /["\\$]/.test(next)) { token += next; started = true; i++; continue; }
    }
    if (!quote && (ch === "'" || ch === '"')) { quote = ch; started = true; continue; }
    if (quote !== "'" && (ch === "`" || ch === "$" && /[({A-Za-z_]/.test(next ?? "")) ||
      !quote && /[;&|<>\r\n]/.test(ch) && input.slice(i).trim()) {
      throw new WorkspaceInputError("Shell expansions, pipes and multiple commands are unsupported. Use literal values.");
    }
    if (!quote && /\s/.test(ch)) flush();
    else { token += ch; started = true; }
  }
  if (quote) throw new WorkspaceInputError("Close the quoted argument before importing.");
  flush();
  if (!/^curl(?:\.exe)?$/i.test(parts.shift() ?? "")) throw new WorkspaceInputError("Start with a cURL command.");
  return parts;
}

const reference = (name: string) => "{{" + (name.replace(/[^a-z\d]+/gi, "_").replace(/^_+|_+$/g, "").toLowerCase() || "credential").slice(0, 55) + "}}";
export function parseCurl(source: string) {
  const args = words(source.trim());
  let method = "", address = "", get = false, json = false, raw = false;
  let auth: { type: "none" } | { type: "basic"; username: string; value: string } | { type: "bearer"; value: string } = { type: "none" };
  const headers: { key: string; value: string }[] = [], data: string[] = [], warnings = new Set<string>();
  const cookies: { key: string; value: string }[] = [];
  const required = (option: string, value?: string) => {
    if (value === undefined) throw new WorkspaceInputError(`${option} needs a value.`);
    return value;
  };
  const redact = (key: string, value: string) => {
    if (!sensitiveName.test(key.trim()) || /^\{\{\w+\}\}$/.test(value)) return value;
    warnings.add("Credential values were replaced with environment references.");
    return reference(key);
  };
  function url(value: string) {
    if (address) throw new WorkspaceInputError("Import one URL at a time.");
    address = value;
  }
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    const equal = arg.startsWith("--") ? arg.indexOf("=") : -1;
    const combined = /^-[XHduAb]..*/.test(arg);
    const option = equal > 0 ? arg.slice(0, equal) : combined ? arg.slice(0, 2) : arg;
    const take = () => required(option, equal > 0 ? arg.slice(equal + 1) : combined ? arg.slice(2) : args[++i]);
    switch (option) {
      case "-X": case "--request": method = take().toUpperCase(); break;
      case "--url": url(take()); break;
      case "-G": case "--get": get = true; break;
      case "-I": case "--head": method = "HEAD"; break;
      case "-H": case "--header": {
        const line = take(), split = line.indexOf(":");
        if (split < 1 || /[\r\n]/.test(line)) throw new WorkspaceInputError("Use a header in Name: value format.");
        const key = line.slice(0, split).trim(), value = line.slice(split + 1).trim();
        if (/^authorization$/i.test(key) && /^Bearer\s/i.test(value)) {
          auth = { type: "bearer", value: redact(key, value.replace(/^Bearer\s+/i, "")) };
        } else if (/^authorization$/i.test(key) && /^Basic\s/i.test(value)) {
          auth = { type: "basic", username: "{{api_username}}", value: "{{api_password}}" };
          warnings.add("Basic credentials were replaced with environment references.");
        } else if (/^cookie$/i.test(key)) {
          for (const cookie of value.split(";")) {
            const index = cookie.indexOf("=");
            if (index < 1) throw new WorkspaceInputError("Use cookie name=value pairs.");
            cookies.push({ key: cookie.slice(0, index).trim(), value: reference(cookie.slice(0, index).trim() + "_cookie") });
          }
          warnings.add("Cookie values were replaced with environment references.");
        } else headers.push({ key, value: redact(key, value) });
        break;
      }
      case "-u": case "--user": take(); auth = { type: "basic", username: "{{api_username}}", value: "{{api_password}}" };
        warnings.add("Basic credentials were replaced with environment references."); break;
      case "-A": case "--user-agent": headers.push({ key: "User-Agent", value: take() }); break;
      case "-b": case "--cookie": {
        const cookie = take();
        if (!cookie.includes("=")) throw new WorkspaceInputError("Local cookie files cannot be imported.");
        for (const part of cookie.split(";")) {
          const name = part.split("=", 1)[0].trim();
          cookies.push({ key: name, value: reference(name + "_cookie") });
        }
        warnings.add("Cookie values were replaced with environment references."); break;
      }
      case "--json": case "-d": case "--data": case "--data-binary": case "--data-raw": case "--data-urlencode": {
        let value = take();
        if (option !== "--data-raw" && (value.startsWith("@") || option === "--data-urlencode" && !value.includes("=") && value.includes("@"))) {
          throw new WorkspaceInputError("Local files and stdin cannot be imported.");
        }
        json ||= option === "--json";
        raw ||= option === "--data-raw" || option === "--data-binary";
        if (option === "--data-urlencode") {
          const at = value.indexOf("=");
          value = at < 0 ? encodeURIComponent(value) : value.slice(0, at + 1) + encodeURIComponent(value.slice(at + 1));
        }
        data.push(value); break;
      }
      case "-s": case "-S": case "-sS": case "--silent": case "--show-error": case "--compressed": break;
      case "-L": case "--location": warnings.add("Redirect following is off in the imported draft."); break;
      default:
        if (arg.startsWith("-")) throw new WorkspaceInputError("This command contains an unsupported cURL option. Remove it before importing.");
        url(arg);
    }
  }
  let parsed: URL;
  try { parsed = new URL(address); if (!/^https?:$/.test(parsed.protocol) || parsed.username || parsed.password) throw new Error(); }
  catch { throw new WorkspaceInputError("Use an HTTP(S) URL without embedded credentials."); }
  const queries = Array.from(parsed.searchParams, ([key, value]) => ({ key, value: redact(key, value) }));
  parsed.search = "";
  parsed.hash = "";
  const type = headers.find(({ key }) => key.toLowerCase() === "content-type")?.value ?? "";
  const sourceBody = data.join(json ? "" : "&");
  const fields = () => Array.from(new URLSearchParams(sourceBody), ([key, value]) => ({ key, value: redact(key, value) }));
  if (get && sourceBody) queries.push(...fields());
  if (sourceBody && !get && ["GET", "HEAD"].includes(method)) throw new WorkspaceInputError("This request method cannot import a body in Studio.");
  const mode = get || !data.length ? "none" : json || /json/i.test(type) ? "json"
    : /x-www-form-urlencoded/i.test(type) || (!type && !raw) ? "form" : "text";
  if (json && !type) headers.push({ key: "Content-Type", value: "application/json" });
  const draft = savedDraft({ method: method || (get || !data.length ? "GET" : "POST"), url: parsed.href, timeoutMs: 10_000,
    config: { auth, queries, headers, bodyText: mode === "json" ? sourceBody : "",
      advanced: { mode, cookies, ...(mode === "form" && { form: fields() }), ...(mode === "text" && { text: { text: sourceBody } }) } } });
  if (draft.config.needsSecrets) warnings.add("Review credential placeholders before sending this request.");
  return { draft, warnings: [...warnings] };
}
