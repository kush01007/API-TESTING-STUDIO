/** Purpose: Verifies local TLS trust using a disposable loopback certificate and no external service. */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { createServer } from "node:https";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createRequire } from "node:module";
const { executeLocal, localPolicy } = createRequire(import.meta.url)("../../packages/cli/src/agent-transport.ts");

const folder = await mkdtemp(join(tmpdir(), "studio-private-tls-"));
let server;
try {
  const key = join(folder, "key.pem"), cert = join(folder, "cert.pem");
  execFileSync("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-keyout", key, "-out", cert,
    "-days", "1", "-subj", "/CN=localhost", "-addext", "subjectAltName=IP:127.0.0.1"], { stdio: "ignore", windowsHide: true });
  server = createServer({ key: await readFile(key), cert: await readFile(cert) }, (_, response) => response.end("TLS fixture"));
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const url = "https://127.0.0.1:" + server.address().port;
  const test = (policy) => executeLocal({ expires: Date.now() + 5000, request: { method: "GET", url } }, policy, new AbortController().signal);
  assert.deepEqual(await test(await localPolicy([url])), { failure: "tls-failure" });
  const reply = await test(await localPolicy([url], [], cert));
  assert.equal(reply.status, 200);
  assert.equal(Buffer.from(reply.body, "base64").toString(), "TLS fixture");
  assert.deepEqual(await test(await localPolicy([url])), { failure: "tls-failure" });
  console.log("PASS HTTPS: untrusted certificate rejected, explicit CA accepted, default trust unchanged.");
} finally {
  server?.closeAllConnections();
  server?.close();
  await rm(folder, { recursive: true, force: true });
}
