/**
 * Purpose: Edits sandbox requests and displays the captured HTTP responses in the playground.
 */

"use client";

import { type FormEvent, useRef, useState } from "react";
import type { HttpRequest, JsonValue } from "@/engine/types/request.types";
import type { RequestExecutionResult } from "@/engine/types/response.types";
import { DEFAULT_TIMEOUT_MS, HTTP_METHODS, MAX_TIMEOUT_MS, SANDBOX_ORIGIN } from "./playground-config";
import { PlaygroundTests } from "./playground-tests";
import styles from "./playground.module.css";

type Row = { id: number; key: string; value: string };
type Method = (typeof HTTP_METHODS)[number];
const requestSections = ["Query", "Headers", "Body"] as const;
const responseSections = ["Body", "Headers"] as const;
const registrationUrl = `${SANDBOX_ORIGIN}/api/register`;
const exampleBody = JSON.stringify({ email: "dev@example.test", password: "example-password" }, null, 2);
const errorLabels = { "invalid-request": "Invalid request", "network-error": "Network error", timeout: "Request timed out" };

function KeyValueEditor({ label, rows, onChange }: { label: string; rows: Row[]; onChange: (rows: Row[]) => void }) {
  const nextId = useRef(Math.max(0, ...rows.map((row) => row.id)) + 1);

  function update(id: number, property: "key" | "value", value: string) {
    onChange(rows.map((row) => row.id === id ? { ...row, [property]: value } : row));
  }

  return (
    <div className={styles.keyValues}>
      {rows.map((row, index) => (
        <div className={styles.keyValueRow} key={row.id}>
          <input aria-label={`${label} name ${index + 1}`} placeholder="Name" value={row.key} onChange={(event) => update(row.id, "key", event.target.value)} />
          <input aria-label={`${label} value ${index + 1}`} placeholder="Value" value={row.value} onChange={(event) => update(row.id, "value", event.target.value)} />
          <button type="button" aria-label={`Remove ${label.toLowerCase()} ${index + 1}`} className={styles.remove} onClick={() => onChange(rows.filter((item) => item.id !== row.id))}>×</button>
        </div>
      ))}
      <button type="button" className={styles.add} onClick={() => onChange([...rows, { id: nextId.current++, key: "", value: "" }])}>+ Add {label.toLowerCase()}</button>
    </div>
  );
}

export function Playground() {
  const [method, setMethod] = useState<Method>("POST");
  const [url, setUrl] = useState(registrationUrl);
  const [timeout, setTimeoutValue] = useState(String(DEFAULT_TIMEOUT_MS));
  const [queries, setQueries] = useState<Row[]>([{ id: 0, key: "", value: "" }]);
  const [headers, setHeaders] = useState<Row[]>([{ id: 0, key: "Content-Type", value: "application/json" }]);
  const [bodyText, setBodyText] = useState(exampleBody);
  const [requestSection, setRequestSection] = useState<(typeof requestSections)[number]>("Body");
  const [responseSection, setResponseSection] = useState<(typeof responseSections)[number]>("Body");
  const [response, setResponse] = useState<{ key: string; result: RequestExecutionResult } | null>(null);
  const [sending, setSending] = useState(false);
  const bodyAllowed = method !== "GET" && method !== "HEAD";
  const requestKey = JSON.stringify([method, url, timeout, queries, headers, bodyAllowed ? bodyText : ""]);
  const result = response?.key === requestKey ? response.result : null;

  function setResult(nextResult: RequestExecutionResult) {
    setResponse({ key: requestKey, result: nextResult });
  }

  function showInvalid(message: string) {
    setResult({ kind: "invalid-request", message, durationMs: 0 });
  }

  function buildRequest(): HttpRequest {
    let target: URL;
    try {
      target = new URL(url.trim());
    } catch {
      throw new Error("Enter a valid absolute API URL.");
    }
    if (queries.some((row) => !row.key.trim() && row.value)) throw new Error("Each query value needs a name.");
    if (headers.some((row) => !row.key.trim() && row.value)) throw new Error("Each header value needs a name.");
    for (const row of queries) {
      if (row.key.trim()) target.searchParams.append(row.key.trim(), row.value);
    }

    const timeoutMs = Number(timeout);
    if (!Number.isInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > MAX_TIMEOUT_MS) {
      throw new Error(`Timeout must be a whole number from 1 to ${MAX_TIMEOUT_MS} ms.`);
    }

    let body: JsonValue | undefined;
    if (bodyAllowed && bodyText.trim()) {
      try {
        body = JSON.parse(bodyText, (_key, value: unknown) => {
          if (typeof value === "number" && !Number.isFinite(value)) throw new Error("Non-finite JSON number");
          return value;
        }) as JsonValue;
      } catch {
        setRequestSection("Body");
        throw new Error("Enter valid JSON with finite numbers, or clear the request body.");
      }
    }

    const requestHeaders = new Headers();
    try {
      for (const row of headers) {
        if (row.key.trim()) requestHeaders.append(row.key.trim(), row.value);
      }
    } catch {
      setRequestSection("Headers");
      throw new Error("A request header has an invalid name or value.");
    }

    return { method, url: target.href, timeoutMs, headers: Object.fromEntries(requestHeaders), body };
  }

  async function send(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (sending) return;
    setResponse(null);
    setResponseSection("Body");

    let config: HttpRequest;
    try {
      config = buildRequest();
    } catch (error) {
      return showInvalid(error instanceof Error ? error.message : "Check the request configuration.");
    }

    setSending(true);
    try {
      const response = await fetch("/api/playground/request", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(config),
      });
      setResult(await response.json() as RequestExecutionResult);
    } catch {
      setResult({ kind: "network-error", message: "Could not reach the local playground endpoint. Check that Next.js is running.", durationMs: 0 });
    } finally {
      setSending(false);
    }
  }

  return (
    <main className={styles.playground}>
      <header className={styles.masthead}>
        <div className={styles.titleRow}>
          <h1>API Testing Playground</h1>
          <span className={styles.environment}>Local development</span>
        </div>
        <p>Send requests to the sandbox and inspect the HTTP response.</p>
      </header>

      <form onSubmit={send} noValidate>
        <div className={styles.toolbar}>
          <label className={styles.method}>Method
            <select value={method} onChange={(event) => setMethod(event.target.value as Method)}>
              {HTTP_METHODS.map((item) => <option key={item}>{item}</option>)}
            </select>
          </label>
          <label className={styles.url}>API URL
            <input type="url" spellCheck={false} value={url} onChange={(event) => setUrl(event.target.value)} />
          </label>
          <label className={styles.timeout}>Timeout (ms)
            <input type="number" min={1} max={MAX_TIMEOUT_MS} step={1} value={timeout} onChange={(event) => setTimeoutValue(event.target.value)} />
          </label>
          <button className={styles.send} type="submit" disabled={sending}>{sending ? "Sending…" : "Send"}</button>
        </div>

        <div className={styles.workspace}>
          <section className={styles.pane} aria-labelledby="request-heading">
            <div className={styles.paneHeading}><h2 id="request-heading">Request</h2></div>
            <div className={styles.sections} role="group" aria-label="Request sections">
              {requestSections.map((section) => (
                <button type="button" key={section} aria-pressed={requestSection === section} onClick={() => setRequestSection(section)}>{section}</button>
              ))}
            </div>
            <div className={styles.paneContent}>
              {requestSection === "Query" && <KeyValueEditor key="query" label="Query parameter" rows={queries} onChange={setQueries} />}
              {requestSection === "Headers" && <KeyValueEditor key="headers" label="Header" rows={headers} onChange={setHeaders} />}
              {requestSection === "Body" && (
                <label className={styles.editorLabel}>JSON body
                  <textarea spellCheck={false} disabled={!bodyAllowed} value={bodyText} onChange={(event) => setBodyText(event.target.value)} />
                  <span>{bodyAllowed ? "Leave blank to send an empty body." : `${method} requests are sent without a body.`}</span>
                </label>
              )}
            </div>
          </section>

          <section className={styles.pane} aria-labelledby="response-heading" aria-busy={sending}>
            <div className={styles.paneHeading}>
              <h2 id="response-heading">Response</h2>
              {result?.kind === "response" && (
                <div className={styles.metrics} role="status">
                  <span data-error={result.statusCode >= 400}>HTTP {result.statusCode}</span>
                  <span>{result.durationMs.toFixed(1)} ms</span>
                </div>
              )}
            </div>
            <div className={styles.sections} role="group" aria-label="Response sections">
              {responseSections.map((section) => (
                <button type="button" key={section} aria-pressed={responseSection === section} onClick={() => setResponseSection(section)}>{section}</button>
              ))}
            </div>
            <div className={styles.paneContent}>
              {result === null && <p className={styles.empty} role="status">{sending ? "Waiting for the sandbox response…" : "Send a request to see its response here."}</p>}
              {result && result.kind !== "response" && (
                <div className={styles.error} role="alert">
                  <strong>{errorLabels[result.kind]}</strong>
                  <p>{result.message}</p>
                  {result.durationMs > 0 && <p>{result.durationMs.toFixed(1)} ms</p>}
                </div>
              )}
              {result?.kind === "response" && responseSection === "Body" && (
                result.body === ""
                  ? <p className={styles.empty}>The response body is empty.</p>
                  : <pre className={styles.output}>{typeof result.body === "string" ? result.body : JSON.stringify(result.body, null, 2)}</pre>
              )}
              {result?.kind === "response" && responseSection === "Headers" && (
                result.headers.length === 0 ? <p className={styles.empty}>The response has no headers.</p> : (
                  <table className={styles.headers}>
                    <thead><tr><th scope="col">Name</th><th scope="col">Value</th></tr></thead>
                    <tbody>{result.headers.map(([name, value], index) => <tr key={`${name}-${index}`}><th scope="row">{name}</th><td>{value}</td></tr>)}</tbody>
                  </table>
                )
              )}
            </div>
          </section>
        </div>
      </form>
      <PlaygroundTests
        buildRequest={buildRequest}
        bodyText={bodyAllowed ? bodyText : ""}
        requestKey={requestKey}
        registrationDefaults={method === "POST" && url.trim().split(/[?#]/, 1)[0] === registrationUrl}
      />
      <footer className={styles.footer}>Allowed target <code>{SANDBOX_ORIGIN}</code></footer>
    </main>
  );
}
