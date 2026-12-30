/** Purpose: Sends bounded HTTP requests only to locally approved, DNS-pinned private origins. */
import { lookup } from "node:dns/promises";
import { BlockList, isIP } from "node:net";
import { request as http, type IncomingMessage } from "node:http";
import { request as https } from "node:https";
import { readFile } from "node:fs/promises";
import { prepareHttpRequest } from "../../../src/engine/executor/requestPayload";
import { maxRequestMs, type Reply, type Task } from "../../../src/engine/local/protocol";
import type { RedirectHop } from "../../../src/engine/types/response.types";
import type { HttpRequest } from "../../../src/engine/types/request.types";

const ranges = new BlockList();
for (const [address, prefix] of [["127.0.0.0", 8], ["10.0.0.0", 8], ["172.16.0.0", 12], ["192.168.0.0", 16]] as const)
  ranges.addSubnet(address, prefix);
ranges.addAddress("::1", "ipv6");
ranges.addSubnet("fc00::", 7, "ipv6");
const blocked = new Set([1, 7, 9, 19, 20, 21, 22, 23, 25, 53, 110, 111, 135, 137, 138, 139, 143, 161, 389, 445, 465, 587, 636,
  993, 995, 1433, 1521, 2375, 2376, 2379, 2380, 3306, 3389, 5432, 5672, 5900, 5985, 5986, 6379, 6443, 8500, 9092, 9200, 9300,
  10250, 11211, 27017]);
const hostname = (url: URL) => url.hostname.replace(/^\[|\]$/g, "");
const deny = () => new Error("Destination is outside the Local Agent policy.");

function target(value: string) {
  const url = new URL(value);
  if (value.length > 8192 || /[\s\\\x00-\x1f\x7f]/.test(value) || !/^https?:\/\/[^@%/?#]+(?:[/?#]|$)/i.test(value) ||
      url.username || url.password || !["http:", "https:"].includes(url.protocol) || blocked.has(Number(url.port)) || url.port === "0" ||
      /(?:^|\.)(?:metadata|metadata\.google\.internal|instance-data|kubernetes\.default)(?:\.|$)/i.test(url.hostname)) throw deny();
  if (isIP(url.hostname) === 4 && value.split("/")[2].split(":")[0] !== url.hostname) throw deny();
  url.hash = "";
  return url;
}

type Lookup = (host: string) => Promise<{ address: string; family: number }[]>;
const resolve: Lookup = (host) => lookup(host, { all: true, order: "verbatim" });
async function addresses(url: URL, dns: Lookup) {
  const host = hostname(url);
  const records = isIP(host) ? [{ address: host, family: isIP(host) }] : await dns(host);
  if (!records.length || records.length > 16 || records.some(({ address, family }) =>
    ![4, 6].includes(family) || isIP(address) !== family || address.includes("%") || address.includes(".") && family === 6 ||
    !ranges.check(address, family === 6 ? "ipv6" : "ipv4") || (family === 6 && /^::ffff:/i.test(address)) ||
    (host === "localhost" && address !== "::1" && !address.startsWith("127.")))) throw deny();
  return [...new Set(records.map(({ address }) => address))].sort();
}

export async function localPolicy(origins: string[], secrets: string[] = [], caPath?: string, dns: Lookup = resolve) {
  if (!origins.length || origins.length > 16 || secrets.length > 16 || secrets.length && origins.length !== 1)
    throw new Error("Choose up to 16 --allow origins. Secret references require a single approved origin.");
  const pinned = new Map<string, string[]>();
  for (const value of origins) {
    const url = target(value);
    if (url.pathname !== "/" || url.search || value.includes("#") || value.includes("?")) throw deny();
    const pins = await addresses(url, dns).catch(() => { throw deny(); });
    pinned.set(url.origin, pins);
  }
  const values = new Map<string, string>();
  for (const name of secrets) {
    const value = process.env[name];
    if (!/^LOCAL_[A-Z][A-Z0-9_]{0,50}$/.test(name) || !value || !/^[\x21-\x7e]{8,2048}$/.test(value))
      throw new Error("Set each approved LOCAL_ secret to 8–2048 printable characters without spaces.");
    values.set(name, value);
  }
  const ca = caPath && await readFile(caPath).catch(() => { throw new Error("Cannot read the development CA file."); });
  if (ca && ca.length > 256 * 1024) throw new Error("Development CA file is too large.");
  return { pinned, values, ca, dns };
}

type Policy = Awaited<ReturnType<typeof localPolicy>>;
function credentials(input: HttpRequest, policy: Policy) {
  const request = structuredClone(input);
  const replace = (value: string) => value.replace(/__STUDIO_(LOCAL_[A-Z][A-Z0-9_]{0,50})__/g, (_, key) => {
    const secret = policy.values.get(key);
    if (!secret) throw deny();
    return secret;
  });
  for (const [key, value] of Object.entries(request.headers ?? {})) request.headers![key] = replace(value);
  if (request.auth?.type === "bearer") request.auth.token = replace(request.auth.token);
  if (request.auth?.type === "basic") request.auth.password = replace(request.auth.password);
  if (request.auth?.type === "api-key" && request.auth.location === "header") request.auth.value = replace(request.auth.value);
  if (JSON.stringify(request).includes("__STUDIO_LOCAL_")) throw deny();
  return request;
}

function open(url: URL, address: string, method: string, headers: Headers, body: Buffer | undefined, policy: Policy, signal: AbortSignal) {
  return new Promise<IncomingMessage>((resolve, reject) => {
    const tls = url.protocol === "https:";
    const host = hostname(url);
    const send = tls ? https : http;
    // Supplying the audited IP directly prevents a second DNS lookup. TLS still authenticates the requested name.
    const req = send({ hostname: address, port: url.port || (tls ? 443 : 80), method, path: url.pathname + url.search,
      headers: { ...Object.fromEntries(headers), host: url.host, "accept-encoding": "identity" }, agent: false, signal,
      maxHeaderSize: 16 * 1024, ...(tls && { servername: isIP(host) ? "" : host, rejectUnauthorized: true, ca: policy.ca || undefined }) }, resolve);
    req.on("error", reject);
    req.on("upgrade", (_, socket) => { socket.destroy(); reject(deny()); });
    req.end(body);
  });
}

export async function executeLocal(task: Task, policy: Policy, cancel: AbortSignal): Promise<Reply> {
  const start = performance.now();
  const duration = Math.min(task.expires - Date.now(), task.request.timeoutMs ?? 10_000, maxRequestMs);
  if (duration <= 0) return { failure: "timeout" };
  const timeout = AbortSignal.timeout(duration);
  const signal = AbortSignal.any([cancel, timeout]);
  let url: URL, outgoing: Request, bytes: number;
  try {
    url = target(task.request.url);
    if (!policy.pinned.has(url.origin) || !["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"].includes(task.request.method))
      return { failure: "blocked-destination" };
    const built = await prepareHttpRequest(credentials(task.request, policy));
    outgoing = built.outgoing;
    bytes = built.requestBytes;
    url = target(outgoing.url);
    if (bytes > 384 * 1024 || Buffer.byteLength(JSON.stringify([...outgoing.headers])) > 16 * 1024) return { failure: "request-limit" };
    for (const [name, value] of outgoing.headers) {
      if (/^(?:connection|content-length|expect|forwarded|host|keep-alive|te|trailer|transfer-encoding|upgrade|via|http2-settings|cookie2|proxy-.*|x-studio-.*|x-forwarded-.*|sec-.*)$/i.test(name) ||
        name === "cookie" && /(?:^|[;\s,])(?:__Host-)?studio-session\s*=/i.test(value)) return { failure: "request-limit" };
    }
  } catch { return { failure: "request-limit" }; }
  const redirects: RedirectHop[] = [];
  let method = outgoing.method;
  let body = outgoing.body ? Buffer.from(await outgoing.arrayBuffer()) : undefined;
  const headers = new Headers(outgoing.headers);
  try {
    for (;;) {
      const pins = policy.pinned.get(url.origin);
      if (!pins) return { failure: "blocked-destination" };
      const current = await addresses(url, policy.dns).catch(() => undefined);
      if (!current || current.join() !== pins.join()) return { failure: "blocked-destination" };
      signal.throwIfAborted();
      const response = await open(url, current[0], method, headers, body, policy, signal);
      const status = response.statusCode ?? 0;
      const location = response.headers.location;
      if (location && [301, 302, 303, 307, 308].includes(status)) {
        const hop: RedirectHop = { status, from: url.origin, to: null, followed: false };
        redirects.push(hop);
        if (redirects.length <= Math.min(task.request.maxRedirects ?? 0, 5)) {
          response.destroy();
          let next: URL;
          try { next = target(new URL(location, url).href); }
          catch { return { failure: "blocked-destination" }; }
          if (next.origin !== url.origin) return { failure: "blocked-destination" };
          hop.to = next.origin;
          hop.followed = true;
          if (status === 303 && method !== "HEAD" || [301,302].includes(status) && method === "POST") {
            method = "GET";
            body = undefined;
            headers.delete("content-type");
          } else if (body) return { failure: "blocked-destination" };
          url = next;
          continue;
        }
        hop.reason = "Redirect following is off or the limit was reached.";
      }
      const received: [string,string][] = [];
      for (const [key, value] of Object.entries(response.headers)) {
        if (key === "location" || key === "set-cookie" || key === "authorization" || key === "proxy-authenticate") continue;
        if (value) received.push([key, String(value)]);
      }
      const chunks: Buffer[] = [];
      let total = 0;
      for await (const chunk of response) {
        total += chunk.length;
        if (total > 256 * 1024) return { failure: "response-limit" };
        chunks.push(chunk);
      }
      const data = Buffer.concat(chunks);
      const text = data.toString("utf8") + JSON.stringify(received);
      for (const value of policy.values.values()) {
        if ([value, encodeURIComponent(value), Buffer.from(value).toString("base64")].some((pattern) => text.includes(pattern)))
          return { failure: "response-limit" };
      }
      return { status, headers: received, body: data.toString("base64"), redirects, durationMs: performance.now() - start, bytes };
    }
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code ?? "";
    return { failure: cancel.aborted ? "cancelled" : timeout.aborted ? "timeout" :
      /CERT|TLS|SSL|SELF_SIGNED|UNABLE_TO_VERIFY|UNABLE_TO_GET_ISSUER/.test(code) ? "tls-failure" : "connection-failure" };
  }
}
