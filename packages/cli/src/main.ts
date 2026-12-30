#!/usr/bin/env node
/** Purpose: Exposes the Studio automation API as a cross-platform terminal and CI command. */

import { randomUUID } from "node:crypto";
import { appendFile, readFile, writeFile } from "node:fs/promises";
import { createInterface } from "node:readline/promises";
import { Writable } from "node:stream";
import { setTimeout as wait } from "node:timers/promises";
import { parseArgs } from "node:util";
import { credential } from "./credentials.js";
import { agentCommand } from "./agent.js";
import { contractExit } from "./contract-gates.js";

const version = "0.2.0";
const help = `API Testing Studio CLI ${version}
  studio auth <login|status|logout> [--profile NAME] [--server URL]
  studio agent <pair|start|status|diagnose|stop|disconnect|remove> [--server URL] [--profile NAME]
  studio agent start --allow ORIGIN [--allow ORIGIN] [--ca FILE] [--secret LOCAL_NAME]
  studio agent start --headless --workspace UUID --project UUID --types suites,workflows --allow ORIGIN
  studio run <suite|workflow|regression> --id UUID --device UUID
  studio list <workspaces|projects|environments|suites|workflows|baselines|cases> [--id SUITE]
  studio run <suite|workflow|regression> --id UUID [--id UUID] [--case ID]
  studio status UUID | studio cancel UUID | studio report UUID --format json|junit
  studio list contracts | studio compare --id UUID [--from N] [--to N] [--fail-breaking]
  studio contracts --fail-breaking

Options
  --config PATH          Non-sensitive JSON config (default studio.config.json)
  --profile NAME        Select a server profile
  --server URL          HTTPS Studio origin
  --project UUID        Confirm the credential's scoped project
  --environment UUID   Resolve a saved environment
  --timeout SECONDS     Wait up to this long for execution (default 600)
  --detach              Submit without waiting
  --contracts           Validate approved contracts and fail on violations
  --json                Machine-readable output
  --json-out PATH       Save a JSON report (or manifest for multiple runs)
  --junit-out PATH      Save JUnit XML (multiple runs use numbered files)
  --key UUID            Reuse a single submission identity after an interrupted connection
  --stdin               Read a token from stdin during login

CI uses STUDIO_TOKEN and optionally STUDIO_OVERRIDES_JSON.
Exit codes: 0 passed, 1 failed assertions, 2 error, 3 cancelled.
`;

type Job = { id: string; state: string; progress: number; workspaceId: string; projectId: string; historyId?: string;
  result?: { message?: string; results?: Case[]; steps?: Case[] } };
type Case = { name?: string; status: string; message?: string;
  error?: { messages?: string[] }; assertions?: Assertion[]; assertionResults?: Assertion[] };
type Assertion = { passed: boolean; type: string; expected?: unknown; actual?: unknown; message?: string };
type Config = { server?: string; profile?: string; project?: string; environment?: string; timeout?: number;
  profiles?: Record<string, { server: string }> };
const clean = (value: unknown) => String(value ?? "").replace(/[\x00-\x1f\x7f-\x9f]/g, " ").replace(/\$\{/g, "$ {");
const active = (job: Job) => job.state === "QUEUED" || job.state === "RUNNING";
const output = (value: unknown) => process.stdout.write((typeof value === "string" ? value : JSON.stringify(value, null, 2)) + "\n");
const tokenFormat = /^studio_ci_[A-Za-z0-9_-]{43}$/;
const id = (value: string | undefined) => {
  if (!value || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(value)) throw new Error("Provide a valid UUID.");
  return value;
};

async function readToken(stdin: boolean) {
  if (stdin) {
    let result = "";
    for await (const chunk of process.stdin) {
      result += chunk;
      if (result.length > 128) throw new Error("Invalid Studio access token.");
    }
    return result.trim();
  }
  if (!process.stdin.isTTY) throw new Error("Set STUDIO_TOKEN or use auth login --stdin with a hidden input.");
  process.stderr.write("Studio access token (input hidden): ");
  const terminal = createInterface({ input: process.stdin, output: new Writable({ write(_chunk, _encoding, callback) { callback(); } }), terminal: true });
  try { return (await terminal.question("")).trim(); }
  finally { terminal.close(); process.stderr.write("\n"); }
}

async function main() {
  const { values, positionals } = parseArgs({ allowPositionals: true, options: {
    help: { type: "boolean", short: "h" }, version: { type: "boolean" }, json: { type: "boolean" }, stdin: { type: "boolean" },
    detach: { type: "boolean" }, id: { type: "string", multiple: true }, case: { type: "string" },
    allow: { type: "string", multiple: true }, secret: { type: "string", multiple: true }, ca: { type: "string" },
    headless: { type: "boolean" }, workspace: { type: "string" }, types: { type: "string" }, device: { type: "string" }, name: { type: "string" },
    profile: { type: "string" }, server: { type: "string" }, config: { type: "string" }, project: { type: "string" },
    environment: { type: "string" }, timeout: { type: "string" }, format: { type: "string" }, key: { type: "string" },
    "json-out": { type: "string" }, "junit-out": { type: "string" },
    contracts: { type: "boolean" }, "fail-breaking": { type: "boolean" }, from: { type: "string" }, to: { type: "string" },
  } });
  const [command, subject] = positionals;
  if (values.version || command === "version") { output(version); return; }
  if (values.help || !command || command === "help") { output(help.trimEnd()); return; }
  const text = await readFile(values.config ?? "studio.config.json", "utf8").catch((error: NodeJS.ErrnoException) => {
    if (!values.config && error.code === "ENOENT") return "{}";
    throw new Error("Could not read the Studio configuration file.");
  });
  const config = JSON.parse(text) as Config;
  const profile = values.profile ?? process.env.STUDIO_PROFILE ?? config.profile ?? "default";
  const address = values.server ?? process.env.STUDIO_SERVER ?? config.profiles?.[profile]?.server ?? config.server;
  if (!address) throw new Error("Set the Studio server using --server, STUDIO_SERVER or a config profile.");
  const url = new URL(address);
  const local = url.protocol === "http:" && ["127.0.0.1", "localhost", "[::1]"].includes(url.hostname);
  if ((!local && url.protocol !== "https:") || url.username || url.password || url.pathname !== "/" || url.search || url.hash) {
    throw new Error("Use a canonical HTTPS origin, or HTTP loopback for local development.");
  }
  const server = url.origin;
  if (command === "agent") return agentCommand(subject, server, profile, values, () => readToken(Boolean(values.stdin)));
  if (command === "auth" && subject === "logout") {
    await credential(server, profile, "delete");
    output("Removed the locally stored credential. Environment tokens are managed by the caller.");
    return;
  }
  const login = command === "auth" && subject === "login";
  const token = login ? await readToken(Boolean(values.stdin)) : process.env.STUDIO_TOKEN ?? await credential(server, profile, "read");
  if (!token || !tokenFormat.test(token)) throw new Error("Authenticate with studio auth login or set STUDIO_TOKEN.");
  async function api<T>(path: string, method = "GET", data?: unknown, key?: string): Promise<T> {
    let response: Response;
    try {
      response = await fetch(server + "/api/v1/" + path, { method, redirect: "error", signal: AbortSignal.timeout(20_000),
        headers: { authorization: `Bearer ${token}`, ...(key && { "idempotency-key": key }),
          ...(data !== undefined && { "content-type": "application/json" }) }, body: data === undefined ? undefined : JSON.stringify(data) });
    } catch { throw new Error("Studio could not be reached. Check the server URL, network and TLS configuration."); }
    if (!response.ok) {
      const body = await response.json().catch(() => ({})) as { message?: string };
      throw new Error(`Studio ${response.status}. ${clean(body.message ?? "Request failed.")}`);
    }
    return (response.headers.get("content-type")?.includes("json") ? await response.json() : await response.text()) as T;
  }
  if (command === "auth" && (login || subject === "status")) {
    const status = await api("auth");
    if (login && await credential(server, profile, "store", token) === undefined) {
      throw new Error("Secure credential storage is unavailable. Use STUDIO_TOKEN for this session.");
    }
    output(status);
    return;
  }
  if (command === "list" && subject === "contracts") { output(await api("contracts")); return; }
  if (command === "compare" || command === "contracts") {
    const query = new URLSearchParams();
    if (values.from) query.set("from", values.from);
    if (values.to) query.set("to", values.to);
    const result = command === "compare" ? await api<{ breaking: number }>("contracts/" + id(values.id?.[0]) + "/compare?" + query)
      : await api<{ breaking: number }[]>("contracts/gates");
    output(result);
    process.exitCode = contractExit(Array.isArray(result) ? result : [result], !!values["fail-breaking"]);
    return;
  }
  if (command === "list") {
    const resource = { workspaces: "workspace", projects: "project", environments: "environments", suites: "suites",
      workflows: "workflows", baselines: "baselines" }[subject];
    if (subject === "cases") { output(await api(`catalog/cases/${id(values.id?.[0])}`)); return; }
    if (!resource) throw new Error("Choose a catalog resource. Run studio help for examples.");
    output((await api<Record<string, unknown>>("catalog"))[resource]);
    return;
  }
  if (command === "report") {
    const format = values.format ?? "json";
    if (format !== "json" && format !== "junit") throw new Error("Choose json or junit.");
    output(await api(`executions/${id(subject)}/reports/${format}`));
    return;
  }
  if (command === "status" || command === "cancel") {
    const path = `executions/${id(subject)}`;
    output(await api(path + (command === "cancel" ? "/cancel" : ""), command === "cancel" ? "POST" : "GET"));
    return;
  }
  const kind = { suite: "suites", workflow: "workflows", regression: "baselines" }[subject];
  if (command !== "run" || !kind || !values.id?.length) throw new Error("Choose a saved run using studio run <suite|workflow|regression> --id UUID.");
  const ids = values.id.map(id);
  if (new Set(ids).size !== ids.length || ids.length > 20 || (values.key && ids.length !== 1)) throw new Error("Choose up to 20 distinct definitions. A submission key applies to one definition.");
  const seconds = Number(values.timeout ?? process.env.STUDIO_TIMEOUT ?? config.timeout ?? 600);
  if (!Number.isInteger(seconds) || seconds < 1 || seconds > 3600) throw new Error("Choose a timeout from 1 to 3600 seconds.");
  const overrides = process.env.STUDIO_OVERRIDES_JSON ? JSON.parse(process.env.STUDIO_OVERRIDES_JSON) : undefined;
  const metadata = process.env.GITHUB_ACTIONS === "true" ? {
    repository: process.env.GITHUB_REPOSITORY, branch: process.env.GITHUB_HEAD_REF || process.env.GITHUB_REF_NAME,
    commit: process.env.GITHUB_SHA, runId: process.env.GITHUB_RUN_ID, attempt: process.env.GITHUB_RUN_ATTEMPT,
  } : undefined;
  const outstanding = new Set<string>();
  let interrupted = false;
  const interrupt = () => { interrupted = true; };
  process.once("SIGINT", interrupt);
  process.once("SIGTERM", interrupt);
  const results: Job[] = [];
  try {
    for (const definition of ids) {
      const key = values.key ? id(values.key) : randomUUID();
      const started = Date.now();
      let job: Job;
      try {
        job = await api<Job>("executions", "POST", {
          kind, id: definition, projectId: values.project ?? process.env.STUDIO_PROJECT ?? config.project,
          environmentId: values.environment ?? process.env.STUDIO_ENVIRONMENT ?? config.environment,
          localDeviceId: values.device, caseId: values.case, overrides, source: metadata ? "GITHUB" : "CLI", metadata, contracts: values.contracts,
        }, key);
      } catch (error) {
        process.stderr.write(`Submission key ${key}. Reuse it with --key to safely retry the same inputs.\n`);
        throw error;
      }
      if (!values.detach) {
        outstanding.add(job.id);
        while (active(job)) {
          if (interrupted || Date.now() - started >= seconds * 1000) {
            await api(`executions/${job.id}/cancel`, "POST");
            throw new Error(interrupted ? "Cancellation requested." : "Wait timed out. Cancellation requested.");
          }
          if (!values.json) process.stderr.write(`${job.id} ${job.state} · ${job.progress} completed requests · ${Math.floor((Date.now() - started) / 1000)}s\n`);
          await wait(1500);
          job = await api<Job>("executions/" + job.id);
        }
        outstanding.delete(job.id);
      }
      results.push(job);
      const link = job.historyId ? server + "/?" + new URLSearchParams({ workspace: job.workspaceId, project: job.projectId, view: "history", run: job.historyId }) : "";
      if (!values.json) {
        output(`${job.id} ${job.state}${link ? " " + link : ""}`);
        if (job.result?.message) output(clean(job.result.message));
        for (const item of job.result?.results ?? job.result?.steps ?? []) {
          if (item.status === "PASS") continue;
          output(`  ${clean(item.status)} ${clean(item.name)} ${clean(item.message ?? item.error?.messages?.join(" "))}`.trimEnd());
          for (const assertion of item.assertionResults ?? item.assertions ?? []) if (!assertion.passed) {
            output(`    ${clean(assertion.type)} expected ${clean(JSON.stringify(assertion.expected))}, actual ${clean(JSON.stringify(assertion.actual))}`);
          }
        }
      }
      if (!values.detach && values["junit-out"]) {
        const file = ids.length === 1 ? values["junit-out"] : `${values["junit-out"]}.${results.length}.xml`;
        await writeFile(file, await api<string>(`executions/${job.id}/reports/junit`));
      }
      if (metadata && process.env.GITHUB_STEP_SUMMARY) {
        await appendFile(process.env.GITHUB_STEP_SUMMARY, `- ${job.state} — \`${job.id}\`${link ? ` ([Studio History](${link}))` : ""}\n`);
      }
    }
  } finally {
    if (interrupted) await Promise.allSettled([...outstanding].map((job) => api(`executions/${job}/cancel`, "POST")));
    process.removeListener("SIGINT", interrupt);
    process.removeListener("SIGTERM", interrupt);
    if (values["json-out"]) await writeFile(values["json-out"], JSON.stringify(results.length === 1 ? results[0] : results, null, 2) + "\n");
    if (values.json) output(results.length === 1 ? results[0] : results);
    if (interrupted) process.exitCode = 3;
  }
  process.exitCode = results.some(({ state }) => state === "ERROR") ? 2 : results.some(({ state }) => state === "CANCELLED") ? 3 :
    results.some(({ state }) => state === "FAILED") ? 1 : 0;
}

void main().catch((error: unknown) => {
  process.stderr.write(clean(error instanceof SyntaxError ? "A configuration JSON value is invalid." :
    error instanceof Error ? error.message : "Studio execution failed.") + "\n");
  process.exitCode ??= 2;
});
