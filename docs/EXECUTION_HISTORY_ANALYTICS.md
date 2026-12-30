# Execution History and Analytics

[Local Agent](LOCAL_AGENT.md) runs retain metadata and contract verdicts by default. Enable Sync evidence before execution for redacted response details. Local replay requires a new run from the editor.

See [API coverage and failure diagnosis](API_COVERAGE.md) for the Coverage tab, failure groups and comparable execution rules.

## Workbench

- **History** lists API requests, test suites, individual cases, response assertions, workflows and regression comparisons. Search accepts an execution name, HTTP method or redacted URL. Project, environment, type, outcome and local calendar dates can be combined. Timestamp and duration sorting use a stable ID tie-breaker. The server returns up to 30 entries at a time.
- The inspector shows the historical request and response, outcome, timestamps, timing, HTTP status, linked revision, environment and executing account when available. It reuses the response viewer and assertion display for stored evidence. Test cases, workflow steps, extracted variables and regression differences use the same redacted evidence captured at runtime. The current saved definitions can be opened from the inspector when their links still exist.
- Historical reruns use archived authored templates and the original runner. Archived test case inputs and regression baselines are retained independently of edits to their linked definitions. The rerun uses the current authorized values from the recorded environment and creates a separate record linked to its original. Uploads require reselection in the request editor. Literal credentials, missing archives, deleted environments and oversized replay inputs produce an explanation in the inspector.
- History supports individual and selected deletion and explicit confirmation for clearing all matches across pages. A clear uses the applied filters and the loaded page's cutoff so an execution finishing after that page was loaded stays in History. Deletion removes the selected runs and their result rows. Saved definitions remain available.
- The desktop list and inspector scroll independently. Narrow layouts show start time and duration with each execution and bring the inspector into view on selection. Analytics uses compact tables and proportional bars with readable values, labeled sections and the existing Workbench theme tokens.

## Analytics definitions

The project dashboard aggregates the selected local calendar range in PostgreSQL. Custom ranges use start-inclusive and end-exclusive instants. Day grouping uses the browser's IANA time zone, including daylight-saving changes. Today and the seven- and thirty-day presets include the current local day.

| Metric | Definition |
| --- | --- |
| Executions and outcome counts | One count per run. Manual request success means HTTP 2xx. Test, assertion and workflow outcomes come from the engine. Regression outcomes come from the comparison verdict. A transport or accepted backend validation failure is an error. |
| Run success rate | Passed divided by passed, failed and error runs. Cancelled and skipped runs are reported separately. |
| Average, median and P95 | Measured durations of captured HTTP responses, including HTTP error responses. Individual test and workflow responses contribute their own samples. A suite's total runtime is a run duration and does not enter the HTTP response distribution. Percentiles use PostgreSQL's continuous percentile. |
| Automated cases | Case results attached to suite and individual case runs, including recorded cancelled and skipped cases. |
| Assertion pass rate | Passed assertions divided by all evaluated assertions. A zero denominator displays an unavailable value. |
| Regressions | Comparisons with a regression verdict. |
| Activity and trends | Daily execution volume, outcomes, mean response duration and regression count. |
| HTTP status distribution | One count per captured HTTP response. |
| Slow endpoints | Mean response duration for endpoints with at least two recorded response samples. Grouping uses the HTTP method and redacted URL path without query parameters. |
| Failing requests and suites | Ranked by failed request or suite executions in the selected range. |

Older records contribute the data available in their existing evidence. They may lack an actor, historical name, configuration revision, endpoint, timing sample or replay template. The dashboard shows unavailable denominators and empty datasets explicitly.

## Storage, integrity and permissions

The single additive migration `20261215000000_execution_history` extends `TestRun` and `TestResult` and adds indexes for scoped date, duration, outcome and type queries. Existing rows and evidence are retained. A run's resource links use nullable references so deleting a request, suite, workflow or baseline preserves the surviving project history. Deleting a project or workspace follows the existing project ownership cascade.

Each run writes its summary and child results in one transaction using the existing workspace lock. The actor and execution-key unique index protects a retry from writing a second record. The existing execution registry also rejects an in-flight reuse of an identifier in the development process. Read and write paths validate project and workspace associations. The execution and environment revisions are captured at preparation, and a non-reversible configuration digest identifies the effective configuration. A linked request revision records the saved resource observed when execution started. Unsaved draft edits are reflected in the effective configuration digest.

Owners and Editors can record, rerun and delete history. Viewers can read history and analytics. The APIs use the verified session, same-origin request checks and project-scoped workspace authorization. Historical reruns pass through the original development-only execution routes, sandbox-origin guard and cancellation control. A rerun cannot pick up a replacement environment when the recorded one was removed.

Evidence uses the Advanced API Client's redaction and binary-withholding rules. The server retains up to 512 KiB of evidence per new run and 32 KiB of reusable inputs. When a capture exceeds the evidence budget, the run retains status, timing and other structured metadata. Replay templates permit authorized references. They exclude uploaded bytes, literal credentials and resolved secrets.

Retention is explicit. The History screen exposes date filters, selection and confirmed deletion. For a future retention policy, start with a configurable workspace review window of 90 days, preview the affected records and preserve any explicitly retained evidence. Automatic purging and billing-related retention limits are outside this release.

## Changed files

| Area | Files |
| --- | --- |
| Database | `prisma/schema.prisma`, `prisma/migrations/20261215000000_execution_history/migration.sql` |
| Workspace APIs | `src/app/api/workspace/history/route.ts`, `src/app/api/workspace/analytics/route.ts` |
| Execution APIs | `src/app/api/playground/{request,regression,tests/assert,tests/run,workflows/run,history/rerun}/route.ts` |
| Services | `src/services/{execution-history,history-query,execution-analytics,history-replay,automation-runs,automation.service,environment.service}.ts` |
| Workbench | `src/app/page.tsx`, `src/features/workbench/{history-view,history-evidence,analytics-view,workbench,request-panels,response-panel,testing-view,regression-view,workflow-view}.tsx`, `src/features/workbench/workbench.css` |
| Shared contracts | `src/features/workspace/{history-data,history-dates,workspace-location}.ts`, `src/features/playground/{playground-server,playground-request-client,execution-control}.ts` |
| Verification and roadmap | `tests/unit/history.test.ts`, `tests/live/execution-history.mjs`, `docs/EXECUTION_HISTORY_ANALYTICS.md`, `docs/FRONTEND_INTEGRATION_PLAN.md` |

## Verification

The direct and pooled connection URLs were checked against the designated Neon development endpoint. The migration tool reported the history migration as the only pending update before it was applied. The post-deployment migration status reported all nine migrations applied.

| Check | Observed result |
| --- | --- |
| Live History recording | The real Workbench and sandbox recorded all six execution types. The inspector opened server-redacted HTTP and assertion evidence after reload. A temporary environment with an encrypted test credential was used for a scoped run. The database replay data retained its reference and the resolved credential was absent. |
| Live archive replay | A request reran its archived URL after its saved definition changed. Archived assertion, saved manual suite, case, workflow and regression reruns also passed. The manual-suite replay retained the original revision after the current suite was edited, and each rerun linked to its source record. |
| Outcomes and isolation | A cancelled execution and a rejected request configuration were recorded with separate outcomes. Concurrent submissions with the same execution ID produced one database record. Viewers could inspect evidence, and the server denied their deletion and rerun attempts. A cross-workspace ID lookup and a mixed-tenant bulk deletion were denied. |
| Analytics | A known disposable dataset verified the four outcomes, a 20 ms average and median, a 29 ms P95, a one-third success rate, and a 50% assertion pass rate. The two repeated local times on the 25-hour DST transition day were grouped into the same day. The exclusive boundary, empty metrics, search, sorting and two-page retrieval passed. |
| Deletion and resource history | An Editor deleted a selected record in Chromium. A confirmed filtered deletion affected 33 matching runs and retained a newer run. Deleting the disposable saved request left its execution evidence accessible. The harness confirmed it removed only its disposable workspaces and accounts. |
| Chromium layout | History and Analytics interactions passed at 1,366 px and 390 px with Light and Dark rendering under the System setting. Project scope, filters, details, historical rerun, and date range selection were exercised. The document had no horizontal overflow. |
| Advanced API Client | The existing live harness passed all eight body modes, file reselection and Auto Save, saved draft and Undo behavior, path and cookie inspection, the XML import, non-JSON automation, response copy and preview controls, and responsive tool layouts. Its disposable records were removed and checked. |
| TypeScript and ESLint | Both checks passed. |
| Automated tests | `npm test -- --maxWorkers=2` passed all 228 tests across 29 files, including six focused history tests. |
| Production | `npm run build` passed. Signed-out Workbench, History and Analytics pages redirected to login. History and Analytics APIs required authentication, and unauthenticated History deletion without CSRF proof returned 403. The Design Preview, Legacy, former Workbench route, import preview and every sandbox execution route, including rerun, returned 404. The temporary server was stopped and its port was checked. |

Browser captures are in the operating system temporary directory under `api-studio-execution-history`. A focused Chromium check after the production build covered the final CSS adjustment. It verified that long labels wrap, HTTP outcomes stay visible and selecting a row focuses the inspector at 390 px in both color schemes. Its disposable records were removed.

Multi-process sandbox execution and very large history load testing were outside this verification. The database uniqueness constraint handles duplicate history writes, and the development runner's in-flight cancellation registry is process-local.

## Remaining priorities

1. Add load testing with representative large histories before expanding the current 30-row pages and one-year analytics range. Cursor pagination would make deep chronological browsing less sensitive to arrivals and deletions.
2. Consider whether workspace administrators need an explicit retention policy, deletion audit or a way to pin a run. These need product decisions and are separate from the current deletion controls.
3. Exact reruns of local file uploads need user-driven reselection. Older records with no replay template retain their evidence and current-definition links.
