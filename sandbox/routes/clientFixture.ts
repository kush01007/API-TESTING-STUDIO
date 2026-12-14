/** Purpose: Provides bounded local fixtures for transport and response viewer checks. */

import express, { type Request, type Response } from "express";
import { sandboxPixel } from "../../src/features/playground/sandbox-assets";

export const readFixtureBody = express.raw({ type: () => true, limit: 448 * 1024 });

export function clientFixture(request: Request, response: Response) {
  response.append("Set-Cookie", "studio_fixture=fixture-value; Path=/; HttpOnly; SameSite=Lax");
  switch (request.query.view) {
    case "html": response.type("html").send("<main><h1>Sandbox preview</h1><p>Local HTML fixture.</p></main>"); return;
    case "xml": response.type("application/xml").send('<?xml version="1.0"?><fixture><message>Sandbox XML</message></fixture>'); return;
    case "text": response.type("text/plain").send("Sandbox text\nsecond line"); return;
    case "png": response.type("image/png").send(Buffer.from(sandboxPixel, "base64")); return;
    case "binary": response.type("application/octet-stream").send(Buffer.from([0, 1, 2, 3, 255])); return;
    case "large": response.type("text/plain").send("x".repeat(270 * 1024)); return;
    case "delay": {
      const timer = setTimeout(() => response.json({ completed: true }), 3000);
      response.once("close", () => clearTimeout(timer));
      return;
    }
  }
  response.json({
    path: request.params.value,
    mode: request.get("content-type")?.split(";", 1)[0] ?? null,
    bytes: Buffer.isBuffer(request.body) ? request.body.length : 0,
    cookies: request.get("cookie")?.split(";").length ?? 0,
    queryKeys: Object.keys(request.query).sort(),
  });
}
