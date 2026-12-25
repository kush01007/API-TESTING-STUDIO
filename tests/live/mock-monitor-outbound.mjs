/** Purpose: Supplies controlled HTTP responses only to opted-in disposable monitoring workers. */

import { readFileSync } from "node:fs";
import { Readable } from "node:stream";
import undici from "undici";

const stateFile = process.env.STUDIO_MONITOR_FIXTURE;
if (stateFile && process.env.NODE_ENV === "development" && process.env.STUDIO_CI_WORKSPACE_SCOPE) {
  undici.Client = class TestMonitorClient extends undici.Client {
    constructor(origin, options) { super(origin, options); this.fixtureOrigin = origin; }
    request(options, callback) {
      if (this.fixtureOrigin !== "https://example.com" || options.method !== "GET" || options.path !== "/") {
        return Promise.reject(new Error("Unexpected target in the disposable monitoring fixture."));
      }
      const state = JSON.parse(readFileSync(stateFile, "utf8"));
      if (state === "live") return super.request(options, callback);
      if (state !== 200 && state !== 503) return Promise.reject(new Error("Unknown fixture response."));
      options.signal?.throwIfAborted();
      return Promise.resolve({ statusCode: state, headers: { "content-type": "application/json" },
        body: Readable.from([Buffer.from(JSON.stringify({ available: state === 200 }))]) });
    }
  };
}
