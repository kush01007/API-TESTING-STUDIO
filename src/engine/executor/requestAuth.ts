/**
 * Purpose: Applies target API credentials and removes their transport location for missing-auth tests.
 */

import type { HttpRequest } from "../types/request.types";

export function basicCredentials(username: string, password: string): string {
  return Buffer.from(`${username}:${password}`, "utf8").toString("base64");
}

export function applyRequestAuth(request: HttpRequest, headers: Headers): string {
  const auth = request.auth;
  if (!auth) return request.url;

  switch (auth.type) {
    case "bearer": headers.set("Authorization", `Bearer ${auth.token}`); break;
    case "basic": headers.set("Authorization", `Basic ${basicCredentials(auth.username, auth.password)}`); break;
    case "api-key": {
      if (auth.location === "query") {
        const url = new URL(request.url);
        url.searchParams.set(auth.name, auth.value);
        return url.href;
      }
      headers.set(auth.name, auth.value);
      break;
    }
  }
  return request.url;
}

export function withoutRequestAuth(request: HttpRequest): HttpRequest {
  const { auth, ...clean } = structuredClone(request);
  if (!auth) return clean;

  if (auth.type === "api-key" && auth.location === "query") {
    const url = new URL(clean.url);
    url.searchParams.delete(auth.name);
    clean.url = url.href;
  } else {
    const headers = new Headers(clean.headers);
    headers.delete(auth.type === "api-key" ? auth.name : "authorization");
    clean.headers = Object.fromEntries(headers);
  }

  return clean;
}
