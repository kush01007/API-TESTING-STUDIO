/** Purpose: Extracts static route evidence from bounded source text without evaluating code. */

export const frameworks = ["Express", "Next.js", "NestJS", "Fastify", "FastAPI", "Flask", "Django", "Spring Boot", "ASP.NET Core", "Laravel", "Gin"] as const;
export type Framework = typeof frameworks[number];
export const languages = ["JavaScript / TypeScript", "Python", "Java", "C#", "PHP", "Go"] as const;
export type Source = { path: string; text: string };
export type Field = { name: string; type?: "string" | "number" | "boolean" | "array" | "object"; required?: boolean; min?: number; max?: number; email?: boolean };
export type Endpoint = {
  method: string; path: string; framework: Framework; file: string; line: number; handler?: string;
  fields: Field[]; query: string[]; middleware: string[]; auth: boolean; statuses: number[];
  response: Field[]; evidence: string[]; unresolved: string[]; inferred: boolean;
};
export type Scan = { endpoints: Endpoint[]; warnings: string[] };
export const sourceLimits = { files: 40, bytes: 1024 * 1024, file: 128 * 1024, routes: 120 };
export const allowedSource = (path: string) => path.length <= 240 && /^[\w./@()[\] -]+$/.test(path) &&
  !path.split("/").some((part) => !part || part.startsWith(".") ||
    /^(?:node_modules|build|dist|target|vendor|bin|obj|coverage|__pycache__|venv|out|generated)$/i.test(part) ||
    /(?:secret|credential|private[-_]?key|service[-_]?account|password|token|\.min\.|\.generated\.|\.d\.ts)/i.test(part)) &&
  /\.(?:[cm]?[jt]sx?|py|java|cs|php|go)$/i.test(path);

const languageIndex = [0, 0, 0, 0, 1, 1, 1, 2, 3, 4, 5];
const markers = [/express|\.Router\(/i, /next\/server|\/route\.[jt]s\b/i, /@nestjs|@Controller\(/, /fastify/i, /fastapi|APIRouter/i,
  /flask|Blueprint/i, /django|urlpatterns/, /springframework|@RestController/, /Microsoft\.AspNetCore|Map(?:Get|Post|Put|Patch|Delete)|\[ApiController\]/,
  /Illuminate|Route::/, /gin-gonic|gin\.Context/];
const join = (...parts: string[]) => "/" + parts.join("/").split("/").filter(Boolean).join("/");
const normalize = (path: string) => path.replace(/<(?:\w+:)?(\w+)>/g, "{$1}").replace(/:(\w+)(?=\/|$)/g, "{$1}").replace(/\{(\w+):\w+\}/g, "{$1}");
const literal = (text: string) => /^\s*["'\x60]([^"'\x60\n]*)["'\x60]\s*(?=[,)\]])/.exec(text)?.[1];
const names = (text: string, pattern: RegExp) => [...new Set([...text.matchAll(pattern)].map((m) => m[1]))].slice(0, 24);

function clean(text: string, python: boolean) {
  return text.replace(/"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'|\x60(?:\\.|[^\x60\\])*\x60|\/\*[\s\S]*?\*\/|\/\/[^\n]*|#[^\n]*/g,
    (part) => part.startsWith("/") || (python && part.startsWith("#")) ? part.replace(/[^\n]/g, " ") : part);
}

function block(text: string, start: number) {
  const tail = text.slice(start, start + 6000);
  const first = tail.indexOf("{");
  if (first < 0) return tail.split(/\n(?=\S)/)[0];
  let depth = 0;
  for (let i = first; i < tail.length; i++) {
    if (tail[i] === "{") depth++;
    if (tail[i] === "}" && --depth === 0) return tail.slice(0, i + 1);
  }
  return tail;
}

function fieldsOf(text: string) {
  const result: Field[] = [];
  for (const line of text.split(/\n|,(?=\s*\w+\s*:\s*z\.)/).slice(0, 100)) {
    const match = /(?:^|\s|{)(\w+)(\?)?\s*:\s*(?:z\.)?(string|str|int|float|number|boolean|bool|array|list|object|dict|EmailStr)\b/i.exec(line)
      ?? /(?:public\s+|private\s+)?(String|int|Integer|long|double|boolean|bool|List<\w+>)\s+(\w+)\s*[;{]/.exec(line);
    if (!match) continue;
    const name = match[3] ? match[1] : match[2];
    const raw = (match[3] ?? match[1]).toLowerCase();
    const type = /str/.test(raw) ? "string" : /bool/.test(raw) ? "boolean" : /list|array/.test(raw) ? "array" : /object|dict/.test(raw) ? "object" : "number";
    const min = /(?:min(?:_length|Length)?\s*=|\.min\(|@Min\(|\bge\s*=)\s*(-?\d+)/.exec(line)?.[1];
    const max = /(?:max(?:_length|Length)?\s*=|\.max\(|@Max\(|\ble\s*=)\s*(-?\d+)/.exec(line)?.[1];
    const required = /@NotNull|@NotBlank|@IsDefined|\[Required\]|z\./.test(line) && !/optional|nullable|\?/.test(line);
    result.push({ name, type, ...(required && { required }), ...(min && { min: +min }), ...(max && { max: +max }), ...(/email\(|@Email|EmailStr/.test(line) && { email: true }) });
    if (result.length === 24) break;
  }
  return result;
}

export function discover(files: Source[], framework?: Framework, language?: string): Scan {
  const warnings: string[] = [], endpoints: Endpoint[] = [];
  const sources = files.map(({ path, text }) => ({ path, text: clean(text, path.endsWith(".py")) }));
  const schemas = new Map<string, { fields: Field[]; file: string }>();
  const handlers = new Map<string, { text: string; file: string }>();
  const mounts = new Map<string, [string, string]>();
  const aliases = new Map<string, string>();
  const ambiguous = new Set<string>();
  const warn = (message: string) => { if (warnings.length < 60) warnings.push(message); };
  const deadline = Date.now() + 1800;
  for (const { text, path } of sources) {
    if (Date.now() > deadline) throw new Error("Analysis timed out. Select fewer files.");
    for (const m of text.matchAll(/(?:class|interface|type|const)\s+(\w+)\s*(?:\([^)]*\))?\s*(?:=\s*(?:z\.object\()?)?\s*(?:extends\s+\w+\s*)?([{:])/g)) {
      const body = m[2] === ":" ? text.slice(m.index + m[0].length, m.index + 3000).split(/\n(?=\S)/)[0] : block(text, m.index);
      const fields = fieldsOf(body);
      if (!fields.length) continue;
      if (schemas.has(m[1])) ambiguous.add(m[1]);
      schemas.set(m[1], { fields, file: path });
    }
    for (const m of text.matchAll(/(?:function\s+|def\s+|func\s+|(?:const|let)\s+)(\w+)\s*(?:=\s*(?:async\s*)?)?\(/g)) {
      if (handlers.has(m[1])) ambiguous.add(m[1]);
      handlers.set(m[1], { text: path.endsWith(".py") ? text.slice(m.index, m.index + 6000).split(/\n(?=\S)/)[0] : block(text, m.index), file: path });
    }
    for (const m of text.matchAll(/import\s+(\w+)\s+from\s+["'](\.[^"']+)["']/g)) {
      const relative = path.split("/").slice(0, -1);
      for (const part of m[2].split("/")) if (part === "..") relative.pop(); else if (part !== ".") relative.push(part);
      aliases.set(relative.join("/").replace(/\.[jt]s$/, ""), m[1]);
    }
    for (const m of text.matchAll(/(\w+)\.(?:use|register)\(\s*["']([^"']+)["']\s*,\s*(\w+)|(\w+)\.(?:include_router|register_blueprint|register)\(\s*(\w+)\s*,\s*(?:prefix|url_prefix)\s*[:=]\s*["']([^"']+)["']/g)) {
      const parent = m[1] ?? m[4], child = m[3] ?? m[5], prefix = m[2] ?? m[6];
      if (mounts.has(child)) ambiguous.add(child);
      mounts.set(child, [parent, prefix]);
    }
    for (const m of text.matchAll(/(\w+)\s*:?=\s*(\w+)\.(?:Group|MapGroup)\(\s*["']([^"']+)["']/g)) mounts.set(m[1], [m[2], m[3]]);
    for (const m of text.matchAll(/(\w+)\s*=\s*(?:APIRouter|Blueprint)\([^\n)]*?(?:prefix|url_prefix)\s*=\s*["']([^"']+)["']/g)) {
      const [parent, prefix] = mounts.get(m[1]) ?? ["", ""];
      mounts.set(m[1], [parent, join(prefix, m[2])]);
    }
  }
  function prefix(owner: string, file: string, unresolved: string[]) {
    let key = aliases.get(file.replace(/\.[jt]sx?$/, "")) ?? owner;
    const parts: string[] = [];
    const seen = new Set<string>();
    while (mounts.has(key)) {
      if (seen.has(key) || ambiguous.has(key)) { unresolved.push("Multiple or circular router mounts"); break; }
      seen.add(key);
      const [parent, path] = mounts.get(key)!;
      parts.unshift(path);
      key = parent;
    }
    return join(...parts);
  }
  for (const { path: file, text } of sources) {
    const ext = file.split(".").at(-1)!.toLowerCase();
    const lang = ext === "py" ? 1 : ext === "java" ? 2 : ext === "cs" ? 3 : ext === "php" ? 4 : ext === "go" ? 5 : 0;
    if (language && language !== languages[lang]) continue;
    const detected = framework ?? frameworks.find((_, i) => languageIndex[i] === lang && markers[i].test(file + "\n" + text))
      ?? (lang === 0 && /\.\s*(?:get|post|put|delete|patch)\s*\(/i.test(text) ? "Express" : undefined);
    if (!detected || languageIndex[frameworks.indexOf(detected)] !== lang) continue;
    const lines = text.split("\n");
    let base = "", offset = 0;
    const groups: { prefix: string; depth: number }[] = [];
    let depth = 0;
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i], at = offset;
      offset += line.length + 1;
      if (i % 128 === 0 && Date.now() > deadline) throw new Error("Analysis timed out. Select fewer files.");
      while (groups.length && groups.at(-1)!.depth > depth) groups.pop();
      depth += (line.match(/\{/g)?.length ?? 0) - (line.match(/\}/g)?.length ?? 0);
      const controller = /@(?:Controller|RequestMapping)\s*\(\s*(?:value\s*=\s*)?["']([^"']+)["']|\[Route\(\s*["']([^"']+)["']/.exec(line);
      if (controller && !/method\s*=/.test(line)) base = (controller[1] ?? controller[2]).replace(/\[controller\]/i, file.split("/").at(-1)!.replace(/Controller\.cs$/i, ""));
      const group = /Route::prefix\(\s*["']([^"']+)["']\s*\).*?->group\s*\(/.exec(line);
      if (group) groups.push({ prefix: group[1], depth });
      const route = /(?:^|[^\w])(@?)(\w+)(?:\.|::)(?:Map)?(get|post|put|delete|patch|head|options|route)\s*\((.*)/i.exec(line);
      if (route && /["'\x60]/.test(line.slice(0, route.index))) continue;
      const decorator = /@(?:Get|Post|Put|Patch|Delete|Head|Options)(?:Mapping)?\s*\((.*)|\[Http(?:Get|Post|Put|Patch|Delete|Head|Options)(?:\((.*))?\]/i.exec(line);
      const next = /export\s+(?:async\s+)?(?:function|const)\s+(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)\b/.exec(line);
      const django = /\bpath\(\s*(.*)/.exec(line);
      const mapping = /@RequestMapping\([^)]*method\s*=\s*RequestMethod\.(\w+)/.exec(line);
      let method = "", path = "", owner = "", rest = "";
      const unresolved: string[] = [];
      if (detected === "Next.js" && next && /(?:^|\/)app\/.*route\.[jt]s$/.test(file)) {
        method = next[1];
        path = file.replace(/^.*?app\//, "").replace(/(?:^|\/)route\.[jt]s$/, "").replace(/\([^)]+\)\//g, "").replace(/\[(\w+)\]/g, "{$1}");
      } else if (detected === "Django" && django) {
        rest = django[1]; path = literal(rest) ?? "";
        const ref = /,\s*(?:\w+\.)?(\w+)/.exec(rest)?.[1];
        const handler = ref && handlers.get(ref);
        const verb = handler && /request\.method\s*==\s*["'](GET|POST|PUT|PATCH|DELETE)["']/.exec(handler.text)?.[1];
        if (!verb || !path) { warn(file + ":" + (i + 1) + " · Django view method or path is unresolved."); continue; }
        method = verb;
      } else if (mapping || decorator && ["Spring Boot", "NestJS", "ASP.NET Core"].includes(detected)) {
        method = mapping?.[1] ?? /(?:@|\[Http)(Get|Post|Put|Patch|Delete|Head|Options)/i.exec(line)?.[1] ?? "";
        rest = mapping ? line.split("(")[1] : decorator?.[1] ?? decorator?.[2] ?? "";
        path = literal(rest.replace(/^\s*(?:value|path)\s*=\s*/, "")) ?? "";
        if (rest && !/^\s*[)\]]/.test(rest) && !path) unresolved.push("Dynamic path");
      } else if (route && !["Next.js", "Django", "Spring Boot", "NestJS"].includes(detected)) {
        owner = route[2]; method = route[3]; rest = route[4];
        if (lang === 1 && !route[1] || detected === "Laravel" && owner !== "Route" || detected === "ASP.NET Core" && !/\.Map/.test(line)) continue;
        path = literal(rest) ?? "";
        if (method.toLowerCase() === "route") {
          if (detected === "Fastify") {
            method = /method\s*:\s*["'](\w+)/i.exec(rest)?.[1] ?? "";
            path = /url\s*:\s*["']([^"']+)/.exec(rest)?.[1] ?? "";
          } else if (detected === "Flask") method = /methods\s*=\s*\[\s*["'](\w+)/.exec(rest)?.[1] ?? "GET";
          else { warn(file + ":" + (i + 1) + " · Chained or dynamic route requires review."); continue; }
        }
        if (!path) unresolved.push("Dynamic path");
      } else {
        if (/\.(?:all|add_route|add_api_route|add_url_rule|MapMethods|Handle)\s*\(|Route::(?:resource|any|match)\(/.test(line)) warn(file + ":" + (i + 1) + " · Unsupported registration.");
        continue;
      }
      if (!/^(get|post|put|delete|patch|head|options)$/i.test(method) || unresolved.length || /[$*?]|\.{2}|[^\w./:{}<>-]/.test(path)) {
        warn(file + ":" + (i + 1) + " · Dynamic or unsupported route."); continue;
      }
      const full = normalize(join(base, ...groups.map((g) => g.prefix), prefix(owner, file, unresolved), path));
      if (full.length > 500 || /[<>:]/.test(full) || /[{}]/.test(full.replace(/\{\w+\}/g, ""))) {
        warn(file + ":" + (i + 1) + " · Unsupported path pattern."); continue;
      }
      if (endpoints.length >= sourceLimits.routes) { warn("Route limit reached. Narrow the file selection."); return { endpoints, warnings }; }
      const refs = names(rest.split(",").slice(1).join(","), /([A-Za-z_]\w*)/g);
      const handler = refs.find((ref) => handlers.has(ref) && !ambiguous.has(ref));
      const linked = handler && handlers.get(handler);
      const local = text.slice(at, at + 6000).split(/\n(?=\s*(?:@\w+|\[Http|\w+\.(?:get|post|put|patch|delete)\())/i)[0];
      const body = linked ? linked.text : local;
      const evidence = [file + ":" + (i + 1), ...(linked ? [linked.file + " · " + handler] : [])];
      const related = names(body + " " + rest, /([A-Za-z_]\w*)/g).filter((ref) => schemas.has(ref) && !ambiguous.has(ref));
      const schema = related.find((ref) => !/response|output|result/i.test(ref));
      const output = related.find((ref) => /response|output|result/i.test(ref));
      if (schema) evidence.push(schemas.get(schema)!.file + " · " + schema);
      if (output) evidence.push(schemas.get(output)!.file + " · " + output);
      const fields = [...(schema ? schemas.get(schema)!.fields : [])];
      for (const match of body.matchAll(/['"](\w+)['"]\s*=>\s*['"]((?:required|string|integer|numeric|boolean|email|min:\d+|max:\d+|\|)+)['"]/g)) {
        const rules = match[2].split("|");
        const type = rules.includes("integer") || rules.includes("numeric") ? "number" : rules.includes("boolean") ? "boolean" : rules.includes("string") || rules.includes("email") ? "string" : undefined;
        const min = rules.find((rule) => rule.startsWith("min:")), max = rules.find((rule) => rule.startsWith("max:"));
        fields.push({ name: match[1], type, required: rules.includes("required"), email: rules.includes("email"),
          ...(min && { min: Number(min.slice(4)) }), ...(max && { max: Number(max.slice(4)) }) });
      }
      for (const name of names(body, /(?:req(?:uest)?\.body\.|request\.json\[['"]|[rR]equest->input\(['"])(\w+)/g)) if (!fields.some((f) => f.name === name)) fields.push({ name });
      const query = names(body, /(?:req(?:uest)?\.query\.|request\.args\.get\(['"]|request\.GET\.get\(['"]|\.Query\(['"]|@RequestParam\s+\w+\s+|@Query\(['"]|searchParams\.get\(['"])(\w+)/g);
      if (detected === "FastAPI") for (const name of names(body, /(\w+)\s*:\s*(?:str|int|float|bool)\s*=\s*Query\(/g)) query.push(name);
      const middleware = refs.filter((ref) => /auth|guard|permission|verify|jwt|login|admin|validate|middleware/i.test(ref));
      const context = lines.slice(Math.max(0, i - 3), i + 1).join("\n");
      const auth = /@(?:UseGuards|PreAuthorize|login_required)|\[Authorize|Depends\(|\.RequireAuthorization\(|auth:|middleware\(['"]auth/i.test(context + " " + body) || middleware.some((m) => /auth|guard|permission|verify|jwt|login|admin/i.test(m));
      const statuses = [...new Set([...body.matchAll(/(?:\.status\(|status_code\s*=|status\s*[:=]|@HttpCode\(|\bStatusCode\(|\bJSON\()\s*([1-5]\d\d)\b/g)].map((m) => +m[1]))].slice(0, 8);
      if (!statuses.length) unresolved.push("Expected status");
      if (refs.some((ref) => ambiguous.has(ref))) unresolved.push("Ambiguous reference");
      endpoints.push({ method: method.toUpperCase(), path: full, framework: detected, file, line: i + 1, handler, fields: fields.slice(0, 24),
        query, middleware, auth, statuses, response: output ? schemas.get(output)!.fields : [], evidence, unresolved,
        inferred: Boolean(schema || auth || linked || detected === "Express" && !/express/i.test(text)) });
    }
  }
  return { endpoints, warnings };
}
