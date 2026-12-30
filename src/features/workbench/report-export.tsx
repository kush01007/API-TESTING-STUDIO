/** Purpose: Configures scoped report downloads and previews generated PDF bytes. */

import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { createPortal } from "react-dom";
import { ChevronDown, Download } from "lucide-react";
import { studioClientHeaders } from "@/features/account/account-client";
import { Button, LoadingState, Notice } from "@/features/playground/workspace-controls";
import type { HistoryKind } from "@/features/workspace/history-data";
import { reportDatasets, reportFormats, reportJUnitKinds, reportSections, type ReportDataset, type ReportFormat,
  type ReportOptions, type ReportScope, type ReportSection } from "@/features/workspace/report-data";
import { workspaceHeader } from "@/features/workspace/team-data";
import { ActionMenu } from "./action-menu";
import { ActionButton, Dialog } from "./controls";

export type ExportChoice = { scope: ReportScope; description: string; kinds?: readonly HistoryKind[]; unavailable?: string };
const choices: Record<ReportScope["mode"], string> = {
  current: "Current execution", selected: "Selected executions", filtered: "All matching History filters", analytics: "Project and date range",
};
const formats = Object.keys(reportFormats) as ReportFormat[];
const defaultSections: ReportSection[] = ["summary", "results", "steps", "differences", "performance"];
const mayInclude = (choice: ExportChoice, kinds: readonly HistoryKind[]) => !choice.kinds?.length || choice.kinds.some((kind) => kinds.includes(kind));
const supportsJUnit = (choice: ExportChoice) => choice.scope.mode !== "analytics" && Boolean(choice.kinds?.length && choice.kinds.every((kind) => reportJUnitKinds.includes(kind)));
const junitReason = "Choose only retained suites, test cases or response assertions for JUnit.";
const noRecord = "Export requires a retained execution in History.";

function datasetsFor(choice: ExportChoice): ReportDataset[] {
  if (choice.scope.mode === "analytics") return ["summary", "daily", "http", "slow", "failures"];
  return ["executions", ...(mayInclude(choice, reportJUnitKinds) ? ["tests" as const] : []),
    ...(mayInclude(choice, ["WORKFLOW"]) ? ["steps" as const] : []), ...(mayInclude(choice, ["REGRESSION"]) ? ["differences" as const] : [])];
}

function sectionsFor(choice: ExportChoice): ReportSection[] {
  return ["summary", ...(mayInclude(choice, reportJUnitKinds) ? ["results" as const] : []),
    ...(mayInclude(choice, ["WORKFLOW"]) ? ["steps" as const] : []), ...(mayInclude(choice, ["REGRESSION"]) ? ["differences" as const] : []),
    "performance", "evidence"];
}

export function ExecutionExport({ workspaceId, projectId, id, kind, description, casePosition }: {
  workspaceId?: string | null; projectId?: string | null; id?: string; kind: HistoryKind; description: string; casePosition?: number;
}) {
  return <ReportExport workspaceId={workspaceId} label="Export current execution"
    scopes={id ? [{ scope: { mode: "current", ids: [id], projectId, casePosition }, kinds: [kind], description }] : []} />;
}

export function ReportExport({ workspaceId, scopes, label = "Export", reason = noRecord }: {
  workspaceId?: string | null; scopes: ExportChoice[]; label?: string; reason?: string;
}) {
  const [dialog, setDialog] = useState<{ format: ReportFormat; host: HTMLElement; scopes: ExportChoice[] }>();
  const anchor = useRef<HTMLSpanElement>(null);
  const available = scopes.filter((choice) => !choice.unavailable);
  if (!workspaceId || !available.length) return <ActionButton aria-label={label} reason={scopes[0]?.unavailable ?? reason}><Download size={14} /> Export</ActionButton>;
  const actions = formats.map((format) => {
    const name = reportFormats[format];
    if (format === "junit" && !available.some(supportsJUnit)) return { label: name, disabled: true as const, reason: junitReason, status: "Tests only" };
    return { label: name, run: () => {
      const host = anchor.current?.closest<HTMLElement>(".dp-shell") ?? document.body;
      setDialog({ format, host, scopes });
    } };
  });
  return <span className="dp-report-export" ref={anchor}>
    <ActionMenu label={label} triggerText="Export" className="dp-report-trigger" icon={<><Download size={14} aria-hidden="true" /><ChevronDown size={12} aria-hidden="true" /></>} actions={actions} />
    {dialog && createPortal(<ReportDialog format={dialog.format} scopes={dialog.scopes} workspaceId={workspaceId} close={() => setDialog(undefined)} />, dialog.host)}
  </span>;
}

export function download(url: string, filename: string) {
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
}

function ReportDialog({ format: initialFormat, scopes, workspaceId, close }: {
  format: ReportFormat; scopes: ExportChoice[]; workspaceId: string; close: () => void;
}) {
  const [format, setFormat] = useState(initialFormat);
  const [scopeIndex, selectScope] = useState(() => scopes.findIndex((choice) => !choice.unavailable && (format !== "junit" || supportsJUnit(choice))));
  const [sections, setSections] = useState(defaultSections);
  const [dataset, setDataset] = useState<ReportDataset>("executions");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [showPreview, setShowPreview] = useState(false);
  const [preview, setPreview] = useState<{ url: string; filename: string; key: string }>();
  const request = useRef<AbortController>(null);
  const filename = useRef<HTMLHeadingElement>(null);
  const form = useRef<HTMLFormElement>(null);
  const group = useId();
  const choice = scopes[scopeIndex];
  const analytics = choice.scope.mode === "analytics";
  const datasets = datasetsFor(choice);
  const availableSections = sectionsFor(choice);
  const usableDataset = datasets.includes(dataset) ? dataset : datasets[0];
  const options: ReportOptions = { format, scope: choice.scope, sections: sections.filter((section) => availableSections.includes(section)),
    ...(format === "csv" && { dataset: usableDataset }) };
  const key = JSON.stringify(options);

  useEffect(() => () => request.current?.abort(), []);
  useEffect(() => () => { if (preview) URL.revokeObjectURL(preview.url); }, [preview]);
  useEffect(() => {
    if (showPreview) filename.current?.focus({ preventScroll: true });
    else if (preview) form.current?.querySelector<HTMLButtonElement>("button[type='submit']")?.focus({ preventScroll: true });
  }, [showPreview, preview]);

  function changeFormat(value: ReportFormat) {
    if (value === "junit" && !supportsJUnit(choice)) {
      selectScope(scopes.findIndex((item) => !item.unavailable && supportsJUnit(item)));
    }
    setError(""); setFormat(value);
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); event.stopPropagation();
    if (request.current) return;
    if (format === "pdf" && preview?.key === key) { setShowPreview(true); return; }
    const controller = new AbortController();
    request.current = controller;
    setError(""); setPending(true);
    try {
      const response = await fetch("/api/workspace/reports", { method: "POST", signal: controller.signal,
        headers: { ...studioClientHeaders(), [workspaceHeader]: workspaceId }, body: key, cache: "no-store" });
      if (!response.ok) {
        const failure = await response.json().catch(() => null);
        throw new Error(failure?.message ?? "The report could not be generated. Try again.");
      }
      const name = /filename="([a-z0-9.-]+)"/.exec(response.headers.get("Content-Disposition") ?? "")?.[1];
      const data = await response.blob();
      if (controller.signal.aborted) return;
      if (!name || !data.size || (format === "pdf" && data.type !== "application/pdf")) throw new Error("The server did not return a valid report file. Try again.");
      const url = URL.createObjectURL(data);
      if (format === "pdf") { setPreview({ url, filename: name, key }); setShowPreview(true); }
      else {
        try { download(url, name); }
        finally { window.setTimeout(() => URL.revokeObjectURL(url), 10_000); }
        close();
      }
    } catch (problem) {
      if (!controller.signal.aborted) setError(problem instanceof Error ? problem.message : "Could not download the report. Try again.");
    } finally {
      request.current = null;
      if (!controller.signal.aborted) setPending(false);
    }
  }

  const icon = <Download size={16} aria-hidden="true" />;
  if (showPreview && preview) return <Dialog title="Export report" icon={icon} className="dp-report-dialog dp-report-preview" restoreFocus close={close}>
    <div className="dp-report-preview-heading"><h3 ref={filename} tabIndex={-1}>{preview.filename}</h3>
      <p>If the embedded viewer is unavailable, download the same PDF below.</p></div>
    <iframe title="Generated PDF report" src={preview.url} />
    <div className="dp-dialog-actions"><Button onClick={() => setShowPreview(false)}>Back</Button>
      <a className="studio-primary" href={preview.url} download={preview.filename}><Download size={14} />Download PDF</a></div>
  </Dialog>;

  return <Dialog title="Export report" icon={icon} className="dp-report-dialog" restoreFocus close={close}
    description="Choose a format and scope for the captured results.">
    <form ref={form} className="dp-report-form" onSubmit={(event) => void submit(event)}>
      <fieldset disabled={pending}>
        <legend>File format</legend>
        <div className="dp-report-formats">{formats.map((value) => {
          const disabled = value === "junit" && !scopes.some((item) => !item.unavailable && supportsJUnit(item));
          return <label key={value} data-selected={value === format} title={disabled ? junitReason : reportFormats[value]}>
            <input type="radio" name={group + "-format"} value={value} checked={value === format} disabled={disabled}
              aria-describedby={disabled ? group + "-junit" : undefined} data-initial-focus={value === initialFormat ? "" : undefined}
              onChange={() => changeFormat(value)} />
            <span>{value === "junit" ? "JUnit XML" : value.toUpperCase()}</span>
          </label>;
        })}</div>
        {!scopes.some((item) => !item.unavailable && supportsJUnit(item)) && <span className="sr-only" id={group + "-junit"}>{junitReason}</span>}
      </fieldset>
      <label className="dp-field">Export scope
        <select className="studio-control" value={scopeIndex} disabled={pending || scopes.length === 1} onChange={(event) => { setError(""); selectScope(Number(event.target.value)); }}>
          {scopes.map((item, index) => <option key={item.scope.mode} value={index} disabled={Boolean(item.unavailable) || format === "junit" && !supportsJUnit(item)}>
            {choices[item.scope.mode]}{item.unavailable ? " · " + item.unavailable : format === "junit" && !supportsJUnit(item) ? " · JUnit unavailable" : ""}
          </option>)}
        </select>
      </label>
      <p className="dp-report-scope" title={choice.description}>{choice.description}</p>
      <div className="dp-report-contents">
        {format === "csv" ? <label className="dp-field">CSV dataset
          <select className="studio-control" value={usableDataset} disabled={pending} onChange={(event) => { setError(""); setDataset(event.target.value as ReportDataset); }}>
            {datasets.map((item) => <option key={item} value={item}>{reportDatasets[item]}</option>)}
          </select>
        </label> : format === "junit" ? <p>Includes test outcomes, failures, errors and skipped cases. Cancellations are identified separately within skipped results.</p>
          : analytics ? <p>Includes the project summary, local daily activity and response times, HTTP statuses, slowest repeat endpoints and frequently failing definitions.</p>
            : <fieldset disabled={pending}>
              <legend>Report contents</legend>
              <div className="dp-report-sections">{availableSections.map((section) => <label key={section}>
                <input type="checkbox" checked={sections.includes(section)} onChange={(event) => {
                  setError(""); setSections(event.target.checked ? [...sections, section] : sections.filter((item) => item !== section));
                }} />{reportSections[section]}
              </label>)}</div>
            </fieldset>}
      </div>
      <p className="dp-report-security">Sensitive credentials are excluded. Detailed request and response evidence is optional.</p>
      <div className="dp-report-feedback" aria-live="polite">
        {error ? <Notice tone="error">{error}</Notice> : pending ? <LoadingState>Generating report…</LoadingState> : null}
      </div>
      <div className="dp-dialog-actions"><Button onClick={close}>Cancel</Button>
        <Button variant="primary" type="submit" disabled={pending || (format === "pdf" && !analytics && !options.sections.length)}>
          {format === "pdf" ? "Preview report" : "Export"}
        </Button>
      </div>
    </form>
  </Dialog>;
}
