/** Purpose: Intercepts all notification delivery for isolated development workers. */

import undici from "undici";
import { appendFileSync, readFileSync } from "node:fs";
import { Readable } from "node:stream";

const file = process.env.STUDIO_ALERT_FIXTURE;
if (!file || !process.env.STUDIO_CI_WORKSPACE_SCOPE || process.env.NODE_ENV !== "development") throw new Error("A disposable workspace is required.");
globalThis.fetch = async (input) => {
  if (String(input) !== "https://api.brevo.com/v3/smtp/email") throw new Error("Unexpected fixture destination.");
  appendFileSync(file, "email\n");
  return new Response(null, { status: 201 });
};
undici.Client = class FixtureClient extends undici.Client {
  request(options) {
    if (options.method !== "POST" || !options.path.startsWith("/test/")) throw new Error("Unexpected destination.");
    if (options.headers.authorization !== "Bearer fixture-token") throw new Error("Missing fixture authorization.");
    const event = JSON.parse(options.body);
    if (event.workspace !== process.env.STUDIO_CI_WORKSPACE_SCOPE) throw new Error("Wrong workspace.");
    const already = readFileSync(file, "utf8").includes(event.id);
    appendFileSync(file, event.id + "\n");
    return Promise.resolve({ statusCode: already ? 204 : 429, body: Readable.from([]), headers: {} });
  }
};
