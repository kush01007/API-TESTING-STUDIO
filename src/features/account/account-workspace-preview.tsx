/** Purpose: Shows an illustrative sandbox run using the studio's real request and test conventions. */

import { Cable, Check } from "lucide-react";

export function AccountWorkspacePreview() {
  return <figure aria-label="Sandbox registration preview" className="mt-7 min-w-0 overflow-hidden rounded-lg border border-control bg-panel">
    <figcaption className="flex min-h-10 items-center justify-between gap-3 border-b border-line bg-sidebar px-3.5 text-xs">
      <span className="flex items-center gap-2 font-semibold"><Cable size={14} className="text-secondary" aria-hidden="true" /> API Workspace</span>
      <span className="text-secondary">Sandbox preview</span>
    </figcaption>

    <div className="border-b border-line px-3.5 py-3">
      <div className="flex min-w-0 items-center gap-2.5 rounded-md border border-line bg-editor px-2.5 py-2">
        <span data-method="POST" className="studio-method shrink-0 font-mono text-xs font-semibold">POST</span>
        <code className="min-w-0 wrap-anywhere font-mono text-xs">http://127.0.0.1:4000/api/register</code>
      </div>
    </div>

    <div className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5">
      <span className="text-xs font-semibold">Response</span>
      <div className="flex items-center gap-3 font-mono text-xs">
        <span className="font-semibold text-positive">201 Created</span><span className="text-secondary">24.8 ms</span>
      </div>
    </div>
    <pre className="m-0 border-y border-line bg-editor px-3.5 py-2.5 font-mono text-xs leading-relaxed whitespace-pre-wrap wrap-anywhere"><code>
      {"{\n  "}<span className="text-info">&quot;message&quot;</span>{": "}<span className="text-positive">&quot;Sandbox registration accepted&quot;</span>{"\n}"}
    </code></pre>

    <div className="px-3.5 py-3">
      <p className="text-xs font-semibold">Response assertions</p>
      <ul className="mt-2 space-y-1.5 font-mono text-xs">
        <li className="flex items-center gap-2"><Check size={13} aria-hidden="true" className="shrink-0 text-positive" />
          <span className="sr-only">Passed. </span>HTTP status equals 201</li>
        <li className="flex items-center gap-2"><Check size={13} aria-hidden="true" className="shrink-0 text-positive" />
          <span className="sr-only">Passed. </span>body.message is a string</li>
      </ul>
    </div>
    <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 border-t border-line bg-sidebar px-3.5 py-2.5 text-xs">
      <span className="text-secondary">Registration suite</span>
      <div className="flex gap-3 font-mono font-medium"><span className="text-positive">5 passed</span><span className="text-negative">2 failed</span></div>
    </div>
  </figure>;
}
