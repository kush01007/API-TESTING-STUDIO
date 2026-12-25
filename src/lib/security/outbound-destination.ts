/** Purpose: Validates HTTP destinations and pins connections to classified public DNS answers. */

import "server-only";
import { Resolver } from "node:dns/promises";
import { isIP } from "node:net";
import ipaddr from "ipaddr.js";
import { TransportError } from "@/engine/executor/requestExecutor";
import type { ExternalConfiguration } from "./outbound-config";

const dnsLabel = /^[a-z\d](?:[a-z\d-]{0,61}[a-z\d])?$/i;
const specialSuffix = /(?:^|\.)(?:localhost|local|internal|home\.arpa|test|invalid|example|onion)$/i;
const excludedIPv4 = ["168.63.129.16/32", "192.0.0.0/24", "192.88.99.0/24"].map((range) => ipaddr.IPv4.parseCIDR(range));
const excludedIPv6 = ["2001::/23", "2002::/16", "3fff::/20"].map((range) => ipaddr.IPv6.parseCIDR(range));
const globalIPv6 = ipaddr.IPv6.parseCIDR("2000::/3");

export function targetHostname(url: URL) {
  return url.hostname.replace(/^\[|\]$/g, "");
}

export function canonicalTarget(value: string) {
  const fail = () => new TransportError("invalid-url", "Enter an absolute HTTP or HTTPS URL without embedded credentials.");
  if (/[\u0000-\u0020\u007f\\]/.test(value) || value.length > 8192) throw fail();
  const authority = /^https?:\/\/([^/?#]+)(?:[/?#]|$)/i.exec(value)?.[1];
  if (!authority || /[@%]/.test(authority)) throw fail();
  const raw = /^(\[[^\]]+\]|[^:]+)(?::(\d+))?$/.exec(authority);
  if (!raw || (raw[2] && !/^[1-9]\d{0,4}$/.test(raw[2]))) throw fail();
  let url: URL;
  try { url = new URL(value); } catch { throw fail(); }
  const hostname = targetHostname(url);
  if (url.username || url.password || (isIP(hostname) === 4 && raw[1] !== hostname)) throw fail();
  if (!isIP(hostname) && (hostname.length > 253 || !hostname.split(".").every((part) => dnsLabel.test(part)))) throw fail();
  url.hash = "";
  return url;
}

export function publicAddress(value: string) {
  try {
    if (!isIP(value) || value.includes("%")) return false;
    const address = ipaddr.parse(value);
    if (address instanceof ipaddr.IPv4) {
      return address.range() === "unicast" && !excludedIPv4.some((range) => address.match(range));
    }
    // Reject transition, mapped and special-purpose space even where it has a global route.
    return address.range() === "unicast" && address.match(globalIPv6) && !excludedIPv6.some((range) => address.match(range));
  } catch { return false; }
}

export function assertPublicHost(hostname: string) {
  if (isIP(hostname) ? !publicAddress(hostname) : !hostname.includes(".") || specialSuffix.test(hostname)) {
    throw new TransportError("blocked-destination", "This destination is blocked. Use an approved public API origin.");
  }
}

export type ResolveAddresses = (hostname: string, signal: AbortSignal) => Promise<string[]>;

async function publicDns(hostname: string, signal: AbortSignal, egress?: ExternalConfiguration["egress"]) {
  signal.throwIfAborted();
  const resolver = new Resolver({ tries: 1 });
  if (egress) {
    resolver.setServers(egress.dns);
    resolver.setLocalAddress(egress.ipv4, egress.ipv6);
  }
  const abort = () => resolver.cancel();
  signal.addEventListener("abort", abort, { once: true });
  const optionalFamily = (lookup: Promise<string[]>) => lookup.catch((error: NodeJS.ErrnoException) => {
    if (error.code === "ENODATA" || error.code === "ENOTFOUND") return [];
    throw error;
  });
  try {
    const results = await Promise.all([optionalFamily(resolver.resolve4(hostname + ".")), optionalFamily(resolver.resolve6(hostname + "."))]);
    return results.flat();
  } finally {
    resolver.cancel();
    signal.removeEventListener("abort", abort);
  }
}

export async function resolvePublicDestination(url: URL, signal: AbortSignal, timeoutMs: number, resolve?: ResolveAddresses,
  egress?: ExternalConfiguration["egress"]) {
  const hostname = targetHostname(url);
  assertPublicHost(hostname);
  const dnsDeadline = AbortSignal.timeout(timeoutMs);
  let addresses: string[];
  try {
    const dnsSignal = AbortSignal.any([signal, dnsDeadline]);
    addresses = isIP(hostname) ? [hostname] : await (resolve ? resolve(hostname, dnsSignal) : publicDns(hostname, dnsSignal, egress));
    signal.throwIfAborted();
    dnsDeadline.throwIfAborted();
    if (!addresses.length || addresses.length > 32) throw new Error();
  } catch {
    throw new TransportError("dns-failure", dnsDeadline.aborted ? "DNS lookup timed out. Check the API hostname and try again."
      : "Could not resolve the API hostname. Check its public DNS records.");
  }
  if (addresses.some((address) => !publicAddress(address))) {
    throw new TransportError("blocked-destination", "DNS returned a destination outside the public network policy.");
  }
  const address = addresses.find((candidate) => !egress || (isIP(candidate) === 4 ? egress.ipv4 : egress.ipv6));
  if (!address) throw new TransportError("unavailable", "The configured egress network cannot reach this address family.");
  return { address, family: isIP(address) as 4 | 6 };
}
