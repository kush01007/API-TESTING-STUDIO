/** Purpose: Reads bounded JSON request bodies and sends uncached JSON responses. */

export type Validation<T> = { ok: true; value: T } | { ok: false; message: string; status: number };

export function invalid(message: string, status = 400): Validation<never> {
  return { ok: false, message, status };
}

export function jsonResponse(value: unknown, status = 200, headers?: Record<string, string>) {
  return Response.json(value, { status, headers: { ...headers, "Cache-Control": "no-store" } });
}

export async function readJson(request: Request | Response, maxBytes?: number): Promise<Validation<unknown>> {
  const contentType = request.headers.get("content-type")?.split(";", 1)[0].trim().toLowerCase();
  if (contentType !== "application/json") return invalid("Send the request configuration as application/json.", 415);

  try {
    if (maxBytes === undefined) return { ok: true, value: await request.json() };
    if (!request.body) return invalid("The request configuration contains invalid JSON.");

    const reader = request.body.getReader();
    const decoder = new TextDecoder();
    let bytes = 0;
    let text = "";
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > maxBytes) {
        void reader.cancel().catch(() => {});
        return invalid("The request configuration is too large.", 413);
      }
      text += decoder.decode(value, { stream: true });
    }
    return { ok: true, value: JSON.parse(text + decoder.decode()) as unknown };
  } catch {
    return invalid("The request configuration contains invalid JSON.");
  }
}
