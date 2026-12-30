/** Purpose: Sends bounded external requests through validated direct connections and handles redirects. */

import "server-only";
import { Transform, Writable, type Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { createBrotliDecompress, createGunzip, createInflate } from "node:zlib";
import type { LookupFunction } from "node:net";
import { TLSSocket } from "node:tls";
import { Agent, Client, buildConnector } from "undici";
import { TransportError, type RequestTransport } from "@/engine/executor/requestExecutor";
import { uploadSize } from "@/engine/executor/requestPayload";
import type { RedirectHop } from "@/engine/types/response.types";
import type { HttpRequest } from "@/engine/types/request.types";
import { canonicalTarget, resolvePublicDestination, targetHostname, type ResolveAddresses } from "./outbound-destination";
import { destinationPermitted, developmentSandbox, externalConfiguration, workspacePermitted, type ExternalConfiguration } from "./outbound-config";
import { chargeExternalAddress, chargeExternalHop, type ExecutionActor } from "./outbound-quota";
import { outboundEvent, type ExecutionPermit } from "./outbound-store";
import { localExecution } from "@/services/local-transport";
import type { LocalScope } from "@/engine/local/protocol";

const sandboxAgent = new Agent({ connections: 8 });
const managedHeaders = new Set(["connection", "content-length", "expect", "forwarded", "host", "keep-alive",
  "te", "trailer", "transfer-encoding", "upgrade", "via", "http2-settings", "cookie2"]);
const redirectStatuses = new Set([301, 302, 303, 307, 308]);
const studioCookie = /(?:^|[;\s,])(?:__Host-)?studio-session\s*=/i;
const canHaveBody = (method: string, status: number) => method !== "HEAD" && ![204, 205, 304].includes(status);

export function managedOutboundHeader(name: string) {
  const lower = name.toLowerCase();
  return managedHeaders.has(lower) || /^(?:proxy-|x-studio-|x-forwarded-|sec-)/.test(lower);
}

export function pinnedLookup(hostname: string, target: { address: string; family: 4 | 6 }): LookupFunction {
  return (name, options, callback) => {
    if (name !== hostname) {
      callback(Object.assign(new Error("Unexpected connection hostname."), { code: "ENOTFOUND" }), "", 0);
    } else if (options.all) {
      callback(null, [target]);
    } else {
      callback(null, target.address, target.family);
    }
  };
}

function validateHeaders(headers: Headers) {
  let size = 0;
  for (const [name, value] of headers) {
    if (managedOutboundHeader(name) || (name === "cookie" && studioCookie.test(value))) {
      throw new TransportError("request-limit", "Connection headers and Studio session cookies cannot be sent to an API.");
    }
    size += Buffer.byteLength(name) + Buffer.byteLength(value) + 4;
  }
  if (size > 16 * 1024) throw new TransportError("request-limit", "Request headers exceed 16 KiB.");
}

function checkUpload(request: HttpRequest, config: ExternalConfiguration) {
  const { payload } = request;
  const files = payload?.kind === "binary" ? [payload.file] : payload?.kind === "multipart"
    ? payload.parts.flatMap((part) => "file" in part ? [part.file] : []) : [];
  if (files.reduce((size, file) => size + uploadSize(file), 0) > config.limits.UPLOAD_BYTES) {
    throw new TransportError("request-limit", "This upload exceeds the server's external upload limit.");
  }
  return files.length > 0;
}

function redirectTarget(location: string, base: URL) {
  if (/[\u0000-\u0020\u007f\\]/.test(location) || location.length > 8192) throw new Error();
  if (location.startsWith("//")) return canonicalTarget(base.protocol + location);
  if (/^[a-z][a-z0-9+.-]*:/i.test(location)) return canonicalTarget(location);
  return canonicalTarget(new URL(location, base).href);
}

function readHeaders(headers: Record<string, string | string[] | undefined>) {
  const result = new Headers();
  for (const [name, values] of Object.entries(headers)) {
    for (const value of typeof values === "string" ? [values] : values ?? []) result.append(name, value);
  }
  return result;
}

async function captureExternal(source: Readable, headers: Headers, limits: ExternalConfiguration["limits"], signal: AbortSignal) {
  const encoding = headers.get("content-encoding")?.trim().toLowerCase();
  const decoder = encoding === "gzip" || encoding === "x-gzip" ? createGunzip()
    : encoding === "br" ? createBrotliDecompress() : encoding === "deflate" ? createInflate() : undefined;
  if (encoding && encoding !== "identity" && !decoder) throw new TransportError("connection-failure", "The API returned an unsupported content encoding.");
  const limit = new TransportError("response-limit", "The API response exceeded the server's size limit. Request a smaller response.");
  if (Number(headers.get("content-length")) > limits.WIRE_RESPONSE_BYTES) throw limit;
  let wireBytes = 0;
  let decodedBytes = 0;
  const chunks: Buffer[] = [];
  const countWire = new Transform({
    transform(chunk: Buffer, _encoding, callback) {
      wireBytes += chunk.length;
      if (wireBytes > limits.WIRE_RESPONSE_BYTES) callback(limit);
      else callback(null, chunk);
    },
  });
  const collect = new Writable({
    write(chunk: Buffer, _encoding, callback) {
      decodedBytes += chunk.length;
      if (decodedBytes > limits.DECODED_RESPONSE_BYTES) { callback(limit); return; }
      chunks.push(chunk);
      callback();
    },
  });
  await pipeline(decoder ? [source, countWire, decoder, collect] : [source, countWire, collect], { signal });
  return { body: new Uint8Array(Buffer.concat(chunks, decodedBytes)), wireBytes };
}

function safeTransportError(error: unknown) {
  if (error instanceof TransportError) return error;
  const code = (error as NodeJS.ErrnoException | null)?.code ?? "";
  if (/CERT|TLS|SSL|SELF_SIGNED|UNABLE_TO_VERIFY|UNABLE_TO_GET_ISSUER/.test(code)) {
    return new TransportError("tls-failure", "The API's TLS certificate or secure connection could not be verified.");
  }
  if (code === "UND_ERR_RES_EXCEEDED_MAX_SIZE") return new TransportError("response-limit", "The API response exceeded the server's size limit. Request a smaller response.");
  if (code === "UND_ERR_CONNECT_TIMEOUT") return new TransportError("connection-failure", "Connecting to the API timed out.");
  return new TransportError("connection-failure", "Could not complete the connection to the API. Check the address and retry.");
}

export function externalTransport(config: ExternalConfiguration, actor: ExecutionActor & { workspaceId: string },
  resolve?: ResolveAddresses, connect = openClient, admission?: { projectId: string; permit: ExecutionPermit },
  observation?: { dispatched: () => void; certificate: (expiresAt: Date) => void }): RequestTransport {
  const send: RequestTransport = async ({ outgoing, request, bytes, signal }) => {
    const { limits, egress } = config;
    let url = canonicalTarget(outgoing.url);
    if (!workspacePermitted(config, actor.workspaceId) || !destinationPermitted(config, url)) {
      throw new TransportError("blocked-destination", "This workspace, API origin or port is outside the server's external execution policy.");
    }
    if (config.control === "postgres" && !admission) throw new TransportError("unavailable", "External execution requires an active shared lease.");
    if (bytes > limits.REQUEST_BYTES) throw new TransportError("request-limit", "The request body exceeds the server's external request limit.");
    const hasUpload = checkUpload(request, config);
    let headers = new Headers(outgoing.headers);
    validateHeaders(headers);
    let method = outgoing.method;
    let body = outgoing.body ? Buffer.from(await outgoing.arrayBuffer()) : null;
    const redirects: RedirectHop[] = [];
    const originalOrigin = url.origin;
    const visited = new Set<string>();
    const maxRedirects = Math.min(request.maxRedirects ?? 0, limits.REDIRECTS);
    while (true) {
      signal.throwIfAborted();
      if (admission) await admission.permit.beforeDns(admission.projectId, targetHostname(url));
      else chargeExternalHop(actor, limits, Date.now(), targetHostname(url));
      const destination = await resolvePublicDestination(url, signal, limits.DNS_MS, resolve, egress);
      if (admission) await admission.permit.beforeConnect(admission.projectId, destination.address);
      else chargeExternalAddress(destination.address, limits);
      signal.throwIfAborted();
      const certificate = url.origin === originalOrigin && url.protocol === "https:" ? observation?.certificate : undefined;
      const client = certificate ? connect(url, destination, limits, egress, certificate) :
        egress ? connect(url, destination, limits, egress) : connect(url, destination, limits);
      visited.add(method + " " + url.href);
      try {
        const sentHeaders = Object.fromEntries(headers);
        sentHeaders["accept-encoding"] = "gzip, deflate, br";
        observation?.dispatched();
        const response = await client.request({ path: url.pathname + url.search, method, headers: sentHeaders, body, signal, idempotent: false });
        // Destroying a response abandoned for a redirect can deliver an asynchronous stream error.
        response.body.on("error", () => {});
        const responseHeaders = readHeaders(response.headers);
        const { statusCode } = response;
        const location = responseHeaders.get("location");
        if (redirectStatuses.has(statusCode) && location) {
          let next: URL | undefined;
          try { next = redirectTarget(location, url); } catch { /* No connection is attempted for an invalid hop. */ }
          const hop: RedirectHop = { status: statusCode, from: url.origin, to: next?.origin ?? null, followed: false };
          const convertsToGet = (statusCode === 303 && method !== "HEAD") || ((statusCode === 301 || statusCode === 302) && method === "POST");
          const redirectMethod = convertsToGet ? "GET" : method;
          const crossOrigin = Boolean(next && next.origin !== url.origin);
          if (!next) hop.reason = "The redirect destination was invalid.";
          else if (!maxRedirects) hop.reason = "Redirect following is off.";
          else if (redirects.length >= maxRedirects) hop.reason = "The redirect limit was reached.";
          else if (url.protocol === "https:" && next.protocol !== "https:") hop.reason = "HTTPS-to-HTTP redirects are blocked.";
          else if (!destinationPermitted(config, next)) hop.reason = "The redirect destination is outside the server's external execution policy.";
          else if (hasUpload && body && !convertsToGet) hop.reason = "The redirect would resend an uploaded file.";
          else if (crossOrigin && redirectMethod !== "GET" && redirectMethod !== "HEAD") hop.reason = "Cross-origin redirects require a GET or HEAD request.";
          if (next && crossOrigin) next.search = "";
          if (next && !hop.reason && visited.has(redirectMethod + " " + next.href)) hop.reason = "A redirect loop was detected.";
          redirects.push(hop);
          // A Location may contain credentials or a signed URL. Record the origins separately.
          responseHeaders.delete("location");
          if (next && !hop.reason) {
            hop.followed = true;
            if (crossOrigin) headers = new Headers();
            if (convertsToGet) {
              method = "GET";
              body = null;
              for (const name of ["content-type", "content-encoding", "content-language", "content-location"]) headers.delete(name);
            }
            url = next;
            continue;
          }
        }
        const captured = canHaveBody(method, statusCode) ? await captureExternal(response.body, responseHeaders, limits, signal) : { body: null, wireBytes: 0 };
        return { response: new Response(captured.body, { status: statusCode, headers: responseHeaders }), wireBytes: captured.wireBytes, redirects };
      } catch (error) {
        throw safeTransportError(error);
      } finally {
        await client.destroy().catch(() => {});
      }
    }
  };
  return async (context) => {
    try { return await send(context); }
    catch (error) {
      if (!context.signal.aborted && error instanceof TransportError) outboundEvent("transport", error.failure);
      throw error;
    }
  };
}

// Webhooks use the same DNS, pinned TLS and egress path, with no redirect or response capture.
export async function postWebhook(config: ExternalConfiguration, url: URL, body: string, authorization: string | undefined,
  signal: AbortSignal, authorize: () => Promise<boolean>) {
  const target = await resolvePublicDestination(url, signal, config.limits.DNS_MS, undefined, config.egress);
  if (!await authorize()) return null;
  const client = openClient(url, target, config.limits, config.egress);
  try {
    const response = await client.request({ method: "POST", path: url.pathname + url.search, idempotent: false, signal, body,
      headers: { "content-type": "application/json", ...(authorization && { authorization: "Bearer " + authorization }) } });
    response.body.on("error", () => {}).destroy();
    return response.statusCode;
  } finally { await client.destroy().catch(() => {}); }
}

function openClient(url: URL, destination: { address: string; family: 4 | 6 }, limits: ExternalConfiguration["limits"],
  egress?: ExternalConfiguration["egress"], observeCertificate?: (expiresAt: Date) => void) {
  // A new direct client per hop cannot reuse a socket or consult a global dispatcher or proxy.
  const options = { lookup: pinnedLookup(targetHostname(url), destination), timeout: limits.CONNECT_MS, rejectUnauthorized: true };
  const connector = observeCertificate && buildConnector(options);
  const connect: Client.Options["connect"] = connector ? (request, callback) => {
    connector(request, (error, socket) => {
      if (error) { callback(error, null); return; }
      // Read only the successful socket’s leaf certificate. There is no second connection or relaxed verification.
      if (socket instanceof TLSSocket && socket.authorized) {
        const validTo = socket.getPeerCertificate()?.valid_to;
        if (validTo) {
          const expiresAt = new Date(validTo);
          if (Number.isFinite(+expiresAt)) observeCertificate(expiresAt);
        }
      }
      callback(null, socket);
    });
  } : options;
  return new Client(url.origin, { pipelining: 0, autoSelectFamily: false, maxHeaderSize: 16 * 1024,
    maxResponseSize: limits.WIRE_RESPONSE_BYTES, connectTimeout: limits.CONNECT_MS,
    localAddress: destination.family === 4 ? egress?.ipv4 : egress?.ipv6,
    connect });
}

export function hostedExecution(actor: ExecutionActor & { local?: LocalScope }, projectId?: string, permit?: ExecutionPermit) {
  if (actor.local) return localExecution(actor.local);
  const config = externalConfiguration();
  const { workspaceId } = actor;
  const external = config && workspaceId && projectId && externalTransport(config, { userId: actor.userId, workspaceId },
    undefined, undefined, permit ? { projectId, permit } : undefined);
  const transport: RequestTransport = async (context) => {
    const url = canonicalTarget(context.outgoing.url);
    if (developmentSandbox(url)) {
      return { response: await fetch(context.outgoing, { signal: context.signal, redirect: "manual", dispatcher: sandboxAgent } as RequestInit) };
    }
    if (!external) throw new TransportError("unavailable", config ? "External execution requires an approved workspace and project."
      : "External API execution is unavailable on this server.");
    return external(context);
  };
  return { transport, maxTimeoutMs: config?.limits.REQUEST_MS };
}
