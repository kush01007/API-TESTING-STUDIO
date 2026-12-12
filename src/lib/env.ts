/**
 * Purpose: Loads and validates runtime environment configuration for the application.
 */

export function workspaceEnabled() {
  return process.env.WORKSPACE_PERSISTENCE_ENABLED === "true";
}

export function appOrigin() {
  const production = process.env.NODE_ENV === "production";
  const configured = process.env.APP_URL?.trim() || (production ? "" : "http://localhost:3000");
  try {
    const url = new URL(configured);
    if (configured !== url.origin) return null;
    if (production) return url.protocol === "https:" && url.origin === process.env.STUDIO_ORIGIN?.trim() ? url.origin : null;
    return url.protocol === "http:" && /^(localhost|127\.0\.0\.1|\[::1\])$/i.test(url.hostname) ? url.origin : null;
  } catch {
    return null;
  }
}

export function studioOrigin(request: Request) {
  if (process.env.NODE_ENV === "production") {
    const configured = process.env.STUDIO_ORIGIN?.trim();
    if (!configured) return null;
    try {
      const url = new URL(configured);
      return url.protocol === "https:" && configured === url.origin ? url.origin : null;
    } catch {
      return null;
    }
  }
  const url = new URL(request.url);
  // Next may put the listening address in Request.url even when the browser opened localhost.
  const host = request.headers.get("host") ?? url.host;
  return /^(?:localhost|127\.0\.0\.1|\[::1\])(?::\d{1,5})?$/i.test(host)
    ? `${url.protocol}//${host.toLowerCase()}`
    : null;
}
