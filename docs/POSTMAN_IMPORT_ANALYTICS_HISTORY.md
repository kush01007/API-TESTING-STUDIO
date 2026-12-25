# Postman Import, Analytics and History

In the Workbench, **Import → Postman** accepts a local JSON file, a drop, or pasted JSON. OpenAPI remains available through the same source selector.

| Source | What Studio keeps |
| --- | --- |
| Collection v2.0 and v2.1 | Nested folders, selected empty folders and request sibling order. The default destination creates a container named after the export. Project root and existing folders are explicit alternatives. |
| Requests | HTTP methods, string and structured URLs, template references, explicit path parameters, repeated or disabled fields, and editable body drafts. When Params rows reproduce the raw query exactly, Studio uses rows. Otherwise it retains the raw query encoding in the URL and keeps disabled rows separate. Conflicting raw and structured queries are blocked. |
| Bodies | None, JSON, text, XML, HTML, URL-encoded form, multipart and binary. Malformed JSON can stay editable. File slots require reselection. Unsupported GraphQL bodies and custom multipart part content types are blocked for manual conversion. |
| Authentication | Explicit No Auth and the nearest inherited Bearer, Basic or header/query API key declaration. Inheritance is resolved at import time. A simple explicit Cookie header can become cookie rows. Cookie jars and OAuth flows need manual configuration. |
| Environment and collection variables | Variable names, disabled states and supported scalar values. Unset text becomes a disabled blank. Create a project environment or explicitly merge into an existing one. Duplicate names in the source are blocked. Existing names are skipped by default. Collection variables are a separate action, and the importer does not activate an environment or assign Postman scope precedence. |

Scripts, test events, response examples and Postman runtime options are reported as omitted. Studio folders and saved requests have no description field for Postman descriptions. Dynamic, folder, local and global variable scopes need manual review. Literal credentials recognized by the saved-request validator are cleared or block a draft when a copy remains in a URL or another field. Credential references stay editable. Exported secret variables are masked throughout preview. A selected secret is imported unset unless the user opts into encrypted storage. The server refuses secret writes when the encryption key is unavailable.

The parser reads the source fields directly using bounded JSON and the existing draft and variable validators. The [Postman Collection SDK](https://github.com/postmanlabs/postman-collection) provides a collection model and traversal, but raw input validation, unsupported-field reporting and Studio’s own credential handling are still required. A typed parser avoids adding a second representation or shipping Postman runtime dependencies. Schema URLs identify the version and are never fetched. The source is kept in memory only for preview and confirmation.

The authenticated same-origin route checks project access and applies each import under the workspace mutation lock. Tree creation, variable merges and the retry receipt are transactional. Name conflicts get case-insensitive numbered suffixes. Environment replacements check the previewed revision. Files, source JSON and credentials are excluded from import activity. The feature uses existing database tables and does not require a migration.

Exports are bounded to 256 KiB, 100 requests, 100 folders and 50 variables. Draft and variable fields retain the existing Studio limits. Import requests are also limited per signed-in user in each server process.

Analytics uses [Recharts](https://recharts.github.io/examples/) 3.11.3 and its React 19 peer. The response chart uses daily mean, continuous median and continuous P95 over the same captured response duration population as the overall figures. The activity chart shows five grouped run outcomes. Missing days use zero counts and missing latency stays as a gap. The outcomes chart uses all runs as the denominator even when the legend hides slices. Success rate is passed divided by passed, failed and error runs. Calendar grouping and History drilldown use the local time zone, including DST. The compact secondary tables show HTTP status counts, endpoints and failing request/suite rankings.

History keeps the existing evidence and saved-definition actions. Active filter chips show the exact filters sent to the server. Search and advanced filters use explicit Apply. Chart links open History on page one with the selected project, range and outcome. The list keeps selected IDs across pages, and filtered deletion retains the original cutoff. The shared divider supports keyboard and pointer resizing. Overview and evidence tabs separate metadata from recorded responses and comparison results.

## Verification

- TypeScript, ESLint, the production build and the full Vitest suite passed. Vitest ran 237 tests across 30 files.
- Production on loopback redirected signed-out Workbench, History and Analytics pages to sign-in. Postman import required authentication and rejected a missing same-origin request marker. History and Analytics APIs required a session. The preview, legacy and sandbox execution routes returned 404. The temporary production server was stopped.
- The Chromium harness confirmed selected nested import, deterministic naming, duplicate submission protection, cross-workspace and Viewer denial, masked variables, encrypted secret storage, skip-conflict behavior and retention of the existing environment after an over-limit merge. It reopened a persisted request in the Explorer, checked Params and the focused indentation guide, and saved an OpenAPI request through the original importer.
- The browser import fixture used v2.1. The v2.0 mapping and refusal to write a secret without an encryption key were checked in automated tests. The live harness also used drag and drop as a Viewer and checked explicit replacement of a selected variable.
- The stored metric fixtures verified a 25-hour DST day, continuous daily percentiles, a day with no runs, and a day with no HTTP samples. Chromium exercised chart series and tooltips, bar and donut drilldown, History menus and advanced filters, divider resizing, pagination, across-page selection and confirmed deletion. Both Light and Dark were checked at 1420 and 410 px. The final narrow layout check measured the Analytics pane itself and inspected a screenshot of the date toolbar and chart axes.
- The existing execution regression harness passed for all six run types, archived reruns after saved definitions changed, Viewer denial, filtered deletion with a cutoff and access to evidence after deleting a saved definition.
- The live harness verified that both configured Neon URLs matched the designated development endpoint and used only generated accounts, workspaces and records. Cleanup checked that the fixture accounts and workspaces were gone. No migration or schema change was made during this task.

## Main files

| Area | Files |
| --- | --- |
| Import | `src/lib/imports/postman-source.ts`, `src/services/postman-import.ts`, `src/app/api/workspace/import-postman/route.ts`, `src/features/workbench/postman-import.tsx` |
| Persistence and Explorer | `src/services/environment.service.ts`, `src/services/endpoint.service.ts`, `src/services/project.service.ts`, `src/features/workbench/explorer-tree.ts` |
| Analytics and History | `src/services/execution-analytics.ts`, `src/services/history-query.ts`, `src/features/workspace/history-navigation.ts`, `src/features/workbench/analytics-view.tsx`, `analytics-charts.tsx` and `history-view.tsx` |
| Workbench integration | `src/features/workbench/workbench.tsx` and `workbench.css` |
| Verification | `tests/unit/postman-import.test.ts`, `tests/unit/history.test.ts`, `tests/integration/workspace.test.ts` and `tests/live/postman-analytics-history.mjs` |

## Acceptance checklist

- Upload a nested export and inspect a blocked request. Deselect a branch and verify only eligible selected items and their ancestors are created.
- Import an environment, review the masked variable rows, and verify skipping duplicate names keeps the existing secret. Review before using replace or activating an environment.
- Check that OpenAPI still previews from its own source tab and imported request drafts reopen under the expected project.
- Use the chart legend and tooltip, drill into History, apply an advanced filter, resize the inspector and inspect evidence.
- Confirm that selected deletion and deletion of all filtered matches have distinct confirmations. Try the import and delete routes as a Viewer.
