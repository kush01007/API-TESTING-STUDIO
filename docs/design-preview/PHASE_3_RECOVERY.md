# Phase 3 recovery: Testing, Regression, Workflows and OpenAPI

The Workbench now owns presenters for the four Phase 3 screens. Their request generation, execution, comparison, mapping and scoped state behavior comes from the existing functional implementation. The preserved preview and legacy source files were not edited.

## Presentation sources and retained behavior

| Screen | Approved presentation reused | Existing behavior retained |
| --- | --- | --- |
| Testing | [Design Preview testing views](../../src/features/design-preview/testing-views.tsx): tool heading, two-pane generation/inspector grid, case table, Details/Assertions tabs, selected rows and result badges | Field rules, boundary/type/email/auth cases, expected statuses, per-case and suite execution, all six assertion types, sample opt-in, outdated cases and result evidence |
| Inspect | Original inspector pane and shared code/assertion controls | Full generated request, method, URL, timeout, request headers/body, response headers/body, assertion results, errors and timing; Inspect remains a labeled table action |
| Regression | [Design Preview testing views](../../src/features/design-preview/testing-views.tsx): paired snapshots, comparison pane/table and difference highlights | Trusted fingerprinted session baseline, capture/replace/confirmed clear, real run-and-compare, environment identity, ignored paths, value comparison, both timing tolerances, all eight difference categories, sandbox example/version controls; severity filter added to the comparison toolbar |
| Workflows | `workflow-view.tsx`: page heading, builder grid, numbered step navigator, saved-request add form, action menu, inspector tabs and result table | Add current/saved request, blank steps, reordering/removal, expected status, request/total timeouts, headers/body/auth, all assertions, multiple extraction rules, sensitive variable flags, dependencies, stop-on-failure and real PASS/FAIL/ERROR/SKIPPED evidence |
| Import | `import-view.tsx`: split specification/operations panes, heading/toolbars, JSON/YAML controls, original YAML CodeMirror implementation, operations table and selection, destination section | Real OpenAPI endpoint/parser, 3.0/3.1 JSON/YAML, server/path/parameter/body and rule mapping, warnings, file replacement/removal and request cancellation, upload/drop, individual Use endpoint and review actions |

The screens use the existing approved `dp-workgrid`, `dp-workpane`, `dp-pane-heading`, `dp-pane-body`, `dp-table`, `dp-step-list`, `dp-tab-line`, `dp-doc-editor` and related declarations already copied into Workbench CSS. No new replacement palette or cosmetic override was introduced. Removed extra integrated-tool padding so the original tool wrapper controls its own spacing. JSON reuses the recovered editor; YAML uses the original editor extensions. Existing shared controls remain untouched.

## Intentional differences and pending controls

- The live generation model supports many field rules instead of the preview's single demonstration field. Every field retains its complete settings in an expandable row. The original Include negative cases control enables/disables real negative generation.
- Inspect, request timeout, auth tests, multiple extraction rules, response headers, regression tolerances and full result evidence add real controls/content to the approved panes. Live labels replace simulation copy.
- Workflow saved-request choices load the authoritative project-scoped request through the existing client and copy it into the in-memory chain. Existing Add to Chain remains available.
- Suite/baseline persistence is unavailable and labeled for **Testing Persistence**. Workflow Save, Cancel and Continue on Failure are unavailable with reasons; persistent/advanced workflow work remains **Advanced Workflows**.
- Import supports individual endpoint drafts. Multi-selection and Review import are visible, but bulk persistence is unavailable with an **Advanced Import** explanation. Destination shows the current project; folder selection remains in the existing Save flow. Imports never execute automatically.
- The real OpenAPI limit is **128 KiB**, replacing the preview's historical 256 KiB limit. Import example controls populate editable documents and use the real parser; production presenters contain no simulated handlers or outcomes.
- Response, test, baseline and workflow evidence stays in memory. Execution History and persistent testing/workflows remain separate future tasks.

## Verification and limits

- `npm.cmd test -- --configLoader runner`: **196 tests passed across 24 files** (one project checkpoint).
- TypeScript and targeted ESLint passed. Git whitespace checks are recorded in the completion report.
- `tests/browser/phase-three-recovery.mjs` reuses the earlier esbuild/Tailwind/Chromium fixture infrastructure. It captures the preview and Workbench in desktop/narrow Light/Dark states, compares computed inner pane/table/tab/navigation styles, checks generation/run/Inspect, regression capture/comparison, saved-request workflow addition, assertion/extraction tabs, and real OpenAPI mapping with disabled bulk import. API execution responses in this UI harness are controlled test stubs, not live route results.
- `npm.cmd exec tsx -- tests/browser/phase-three-sandbox.ts` passed against the already running loopback sandbox: real generated suite PASS and intentional FAIL, four-step workflow with variable handoffs, captured-response regression comparison, and real JSON/YAML OpenAPI mapping. The check does not switch sandbox regression versions. No background server was left by this task.
- Captures and `presentation.json`: `%TEMP%\api-studio-phase-three\after`. They document component styling and actual rendered layouts, not pixel equality of fixture and live content. The functional rule editor and richer inspection content intentionally differ from the smaller preview demonstration.
- Full authenticated Next.js journeys, live database persistence, comprehensive keyboard/touch accessibility, provider behavior and production build remain Phase 4 acceptance work. This phase's Chromium evidence uses isolated application components with mocked workspace APIs; it does not prove live database integration.

## Files changed in this phase

Created four Workbench presenters (`testing-view.tsx`, `regression-view.tsx`, `workflow-view.tsx`, `openapi-import.tsx`), the two focused verification scripts and this record. Updated `request-tools.tsx`, `workbench.tsx`, the integrated-tool padding in `workbench.css`, and exported the existing active-line extensions in `request-code-editor.tsx` for the original YAML editor. Added this record to the frontend integration plan. Other worktree changes, including Explorer corrections and earlier recovery records, predated this phase and were preserved. No files were deleted by Phase 3.
