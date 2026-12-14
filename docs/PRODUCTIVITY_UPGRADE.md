# Platform functionality and productivity upgrade

## Implemented behavior

| Area | Workbench behavior |
| --- | --- |
| Automated tests | Save, open, edit, rename, duplicate and delete project suites. A suite can reference a saved request. Generation rules and sample assertions are saved with separately ordered cases. Edit suite definition supports manual cases and all six assertion types. A saved run uses the persisted revision, while the existing generated-case inspector still supports unsaved exploration. |
| Workflows | Save and reopen ordered steps with templates, assertions, extractions and timeout settings. A step can continue after failure. The chain retains its failure or error verdict, and downstream steps skip when an earlier extraction they require is unavailable. Each run starts with fresh bindings. |
| Regression | Save and reopen trusted baselines on saved requests, replace snapshots, edit comparison options and delete baselines. Historical comparisons retain their own options, baseline snapshot and observed response. Fresh execution remains subject to the sandbox gate. |
| OpenAPI | Review and save selected operations into the project root or a folder. The server revalidates the original JSON or YAML, resolves documented server selections, and writes the selected requests in one transaction. Case-insensitive duplicates receive numbered suffixes. Import does not send any requests. |
| Cancellation | The Workbench sends an authenticated cancellation request for the active execution and combines it with the original transport signal. The engine passes it to outbound fetch. Still-pending suite cases and workflow steps skip. A cancelled or closed request cannot overwrite a newer editor instance. |
| Variables | The Variables panel shows environment availability, disabled or unset entries, unresolved references and configuration errors. It copies template syntax and inserts references without showing secret values. Workflow step inspection also shows available or expected prior extractions and their precedence. |
| Sessions | The active inventory identifies this session, lists creation and expiry, shows recognized browser and platform labels where available and revokes other owned sessions. The existing all-session action remains available. |

## Persistence and security

Migration `20261214000000_productivity` extends the existing Session, TestSuite, RegressionBaseline and TestRun models and enums. TestCase, Workflow, WorkflowStep and TestResult retain their existing relations. Existing rows are preserved. The migration was applied to the explicitly authorized Neon development endpoint after migration status identified it as the only pending migration.

Automation mutations use the existing workspace membership and write lock. Saved definitions use date revisions, and historical results carry the executed revision even when their parent is later edited. The persisted execution path loads the authoritative definition server side and stores redacted evidence from the runner. Known credential fields require template references in reusable definitions. The regression receipt binds the redacted sandbox response to the account, workspace and executed request fingerprint before persistence. Database records contain neither the receipt nor the underlying credential values.

The app reuses its native dialogs, Workbench controls, CodeMirror, the workspace client and the existing engine. No new dependency was added. Design Preview source and route guards were preserved. The shared response types gained a cancellation outcome while the Legacy layout remains available as a development reference.

## Changed areas

- Schema and migration in `prisma/`. Scoped automation definitions, writes, runs and regression history in `src/services/`.
- Workspace CRUD and bulk import routes, sandbox run control and regression routes, and owned account sessions in `src/app/api/`.
- Outbound cancellation, suite and workflow runner outcomes and dependent step handling in `src/engine/`.
- Shared Workbench saved automation controls, request and workflow variable references, session inventory, and integration into Tests, Workflows, Regression and OpenAPI in `src/features/`.
- Focused tests in `tests/integration/productivity.test.ts` and the disposable-record walkthrough in `tests/live/productivity.mjs`.

## Operational limits

- Cancellation is coordinated within one development server process. It stops client-side transport and can stop pending local runner work. A target may already have applied side effects before receiving the network close.
- Baseline persistence requires a saved request and a fresh receipt from the sandbox. Receipts expire after an hour and are invalidated by a development server restart. Previously saved snapshots remain available. A changed credential or environment fingerprint requires a new capture.
- Device labels are derived from known user-agent markers. Last activity, device identity and location are unavailable. Older sessions can have no browser label.
- History selectors show the latest 20 runs per saved item. Extremely large evidence can exceed the storage limit. In that case the UI can display the returned result and reports that history could not be saved.

## Verification

- TypeScript and ESLint passed. Vitest passed 214 tests across 27 files, including six new checks for cancellation, workflow dependencies, credential-safe persistence and regression receipt integrity. The focused outbound cancellation checks verify that a started fetch receives an aborted signal and that subsequent work stays pending or skipped as appropriate.
- The production build passed. The built server returned 404 for Design Preview, Legacy, the former Workbench URL and the seven sampled playground execution and cancellation routes. Signed-out access to the primary Workbench redirected to sign-in. The temporary production server was stopped.
- The live Chromium walkthrough confirmed suite reload, run history, duplication and stale revision rejection. It confirmed saved workflow execution with Continue on Failure, durable Cancelled history after cancellation before dispatch, and saved baseline capture, comparison and reopen. The cancellation browser check deliberately held the execution call before dispatch. A separate delayed upstream server was not used in Chromium.
- After the production build, a focused Chromium run verified the final label distinguishing manual cases in the suite inspector. The full suite and build were not repeated for that label change.
- Live bulk import covered individual selection, Select All, review, project root and existing folder writes, duplicate names, rejection of an invalid selection and Viewer denial. Live session checks covered current-session identification, omission of credential fields, cross-account denial and rejection of a separate browser after revocation.
- A focused narrow Chromium run opened the Explorer drawer, inspected enabled and disabled environment variables, found an unresolved reference, copied a secret reference without exposing its value and inserted a public variable reference into the request URL.
- Chromium checked Light and Dark on desktop at 1366 × 900 and narrow at 390 × 844 for the updated session layout, along with representative captured suite, workflow, import and regression screens. The narrow session layout uses a compact list so timestamps and the current-session badge stay readable. Screenshots are in the local Temp directory under `api-studio-productivity`.
- The seed and cleanup queries used disposable IDs only. The walkthrough verified absence of its fixture workspace and accounts after each run. Checks used the local development server and sandbox already running on ports 3000 and 4000. The new migration remains applied on the designated branch.

For a repeat, set `STUDIO_NEON_VERIFY_HOST` to the explicitly authorized hostname and run `node --env-file=.env tests/live/productivity.mjs`. The Playwright and Chromium locations can be set with `STUDIO_PLAYWRIGHT_MODULE` and `STUDIO_CHROMIUM`. The script confirms that both configured database URLs target the authorized database before seeding.
