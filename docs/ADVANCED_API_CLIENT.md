# Advanced API Client and Workbench Polish

## Request authoring and execution

- Added editable path variables for `{name}` and `:name`. The URL retains the template and the Path panel retains its values. Send and Inspect encode each value as a path segment, preserve ordinary environment references, and reject dot segments. Credentials belong in Auth, headers, cookies, or body values.
- Headers, query parameters, cookies, form fields, and multipart parts have per-row enable controls. Disabled rows stay in the draft. Cookie values and recognized credential fields are masked in the editor.
- Added None, JSON, Raw text, XML, HTML, URL-encoded form, multipart, and binary. Body modes retain their own drafts. CodeMirror keeps document text, selection, and Undo history for each source editor during a tab session. Switching to GET or HEAD preserves the body drafts and sends no body.
- Send and the resolved inspector share authentication, variable resolution, content-type checks, and outbound request construction. Inspect reports the effective URL, headers, cookie names, redacted body, and variable states without sending a request. Details shows the configuration prepared for that execution, including measured body size and outcome.
- The client sends UTF-8 for text bodies. Incompatible Content-Type values require correction. Fetch generates the multipart boundary. The XML check requires a single well-formed structure within the supported subset and rejects document types and external entities.
- Files are limited to 256 KiB combined per request. The execution JSON envelope is limited to 448 KiB. Text payloads and serialized saved drafts have separate bounded limits. Saved requests retain file slots and body modes. Select files again after reopening. File bytes and filenames are kept out of saved request configurations and browser storage.

## Captures and automation

- The response viewer provides formatted JSON, compact redacted JSON, text, XML and HTML source, headers, cookies, and Details. Find, copy, and download operate on the redacted capture. Downloads of source use a text extension for HTML and XML. JSON comes from the parsed, redacted document, so its original whitespace is unavailable.
- Captures retain up to 256 KiB of decoded response body. Incomplete captures keep status and size evidence. HTML previews up to 65,536 UTF-16 code units run inside a sandboxed iframe with a restrictive CSP and an attribute-free allowlist. The raster preview and PNG download accept the exact built-in sandbox sample. Other binary responses expose metadata only. File-bearing requests also withhold response headers and body because the target can echo opaque file content.
- Status, measured duration, outgoing body bytes, decoded response bytes, content type, validation, timeout, cancellation, and sanitized transport errors appear in Details. The engine follows the existing manual redirect handling. DNS, connection, and TLS timings are unavailable.
- Existing saved JSON requests, revision checks, Auto Save, and per-tab evidence stay in place. Advanced drafts follow the same copy, duplicate, and move paths. Saved suites, manual cases, workflows, and run history accept supported reusable payloads. File-bearing workflows can run in an open draft, and persistent automation rejects uploads. A temporary upload can use standalone status and timing assertions.
- Non-JSON requests support generation of the original sample and authentication scenarios. JSON field mutations still require a JSON object. Status and timing work independently of body format. Text supports whole-body equality and type assertions. Schema, required fields, and path-specific checks require structured JSON. Incomplete and binary captures cannot supply body assertions, extraction, or regression baselines.
- Regression receipts bind the redacted capture to the effective request and environment. Persistent baseline fingerprints include new body and cookie data when present. Existing JSON fingerprints remain compatible.
- Workbench OpenAPI import keeps path samples in editable fields, maps scalar cookie parameters, and can prefill documented text, HTML, XML, and scalar form bodies. Multipart and binary imports create file slots. The preview shows the selected media type and warns when alternatives or unsupported encodings need review. Bulk import runs the same mapping and saved-draft sanitizer.

## Workbench layout and interaction fixes

- Aligned the expected-status field and generation toggle, reduced nested padding around generation rules, gave field accordions a consistent inset, and grouped Generate and Run All above the case table.
- Brought the test case heading and empty state together, aligned assertion descriptions and actions, and preserved horizontal scrolling inside the case table. Regression tolerance fields fit side by side on narrow screens. The severity control has the same panel inset as comparison content.
- Kept the existing Workbench rail, Explorer, resizable panels, menus, and theme system. Workflow, OpenAPI, Environments, and Management were checked for layout overflow. The changes in those areas are limited to advanced workflow inputs and OpenAPI mapping and display.
- Fixed two regressions caught during verification. Incomplete environment URL templates retain URL validation feedback, and requests with known body bytes still dispatch without waiting on multipart serialization. Stale multipart boundaries are replaced, malformed XML is reported, and late file reads cannot attach to an unmounted picker.

## Changed files

| Area | Files |
| --- | --- |
| Sandbox fixture | `sandbox/server.ts`, `sandbox/routes/clientFixture.ts` |
| API routes | `src/app/api/imports/openapi/route.ts`, `src/app/api/workspace/import-openapi/route.ts`, `src/app/api/playground/{request,inspect,regression,tests/assert,workflows/run}/route.ts` |
| Engine | `src/engine/types/{request,response}.types.ts`, `src/engine/executor/{requestExecutor,requestPayload,xmlShape}.ts`, `src/engine/chaining/{variableExtractor,variableResolver}.ts`, `src/engine/assertions/assertionEngine.ts`, `src/engine/regression/resultComparator.ts` |
| Shared request and evidence | `src/features/playground/{credential-text,playground-output-redaction,playground-server,playground-test-server,playground-workflow-server,regression-receipt,request-draft,request-inspection,sandbox-assets}.ts`, `src/features/playground/workspace-code.tsx` |
| Workbench | `src/features/workbench/{openapi-import,regression-view,request-body-editor,request-code-editor,request-editor,request-fields,request-inspector,request-panels,request-tools,request-utility,response-panel,testing-view,workbench,workflow-view}.tsx`, `src/features/workbench/{request-panel-data,request-tabs,safe-response-preview}.ts`, `src/features/workbench/workbench.css` |
| Persistence and import | `src/features/workspace/{advanced-draft,path-template,workspace-data}.ts`, `src/services/automation-definitions.ts`, `src/lib/imports/{imported-request-values,openApiMapping}.ts` |
| Tests and documentation | `tests/unit/advanced-client.test.ts`, `tests/live/advanced-client.mjs`, `docs/ADVANCED_API_CLIENT.md`, `docs/FRONTEND_INTEGRATION_PLAN.md` |

There is no database migration. Saved request configuration already uses a JSON column. The isolated Design Preview and Legacy route source files were left intact.

## Verification

The local Chromium harness records each completed journey and deletes its disposable workspace and user in cleanup. The live script checks the direct and pooled Neon hostnames and database names before writing. The existing sandbox stays on port 4000. The new response fixture runs on a temporary loopback port during the transport checks, and its real engine captures feed the viewer-only browser checks.

| Check | Observed result |
| --- | --- |
| Live loopback transport | All eight body modes reached the fixture. Reserved path characters, cookie counts, multipart boundary and size, binary bytes, oversized captures, the exact PNG allowlist, timeout, and cancellation passed. |
| Authenticated Chromium and sandbox | Sent all eight modes through the real Workbench API and live sandbox. Verified path encoding, cookie masking, inspector redaction, saved XML and text drafts, Undo, file reselection, and Auto Save. Imported an OpenAPI XML request and sent it with an editable path value. |
| Response viewer | Displayed live engine captures through a browser route fixture for HTML, XML, cookies, opaque binary, and the PNG sample. Exercised preview isolation, Find, clipboard copy, text download, and binary download restrictions. The existing sandbox process did not have the new fixture route loaded. |
| Automation and Neon | Created and ran a text suite with generated and manual cases, a text workflow, and a saved regression baseline. Checked passing run records in Neon and confirmed the disposable workspace and user were removed. |
| Existing productivity journeys | The existing live Chromium harness passed atomic bulk import and Viewer denial, suite reopening and stale-revision protection, workflow continuation and server cancellation, trusted baseline reopening, session denial and revocation, and masked environment-variable metadata and reference insertion. Its disposable records were removed and checked. |
| Layout | Reviewed the Workbench in Chromium at 1,366 px and 390 px in Light and Dark. Exercised the Tests and Regression tabs, response assertions, and navigation to Workflow, OpenAPI, Environments, and Management. Checked for document-level horizontal overflow. |
| TypeScript and ESLint | `npm exec -- tsc --noEmit` and `npm run lint` passed. The production build also completed its TypeScript check. |
| Automated tests | `npm test -- --maxWorkers=2` passed 222 tests across 28 files, including eight focused upgrade tests. The initial run exposed two compatibility regressions, which were fixed, and a password-hashing timeout under concurrent verification. The reduced-worker rerun passed all three checks. |
| Production build and route isolation | `npm run build` passed. The built app redirected signed-out `/` to `/login`. `/design-preview`, `/legacy`, `/workbench`, the preview-import endpoint, and all eight playground endpoints returned 404. The temporary production server was stopped and its port was checked afterward. |

The response fixture exercises actual transport and output redaction. The separate browser fixture exercises rendering and controls with that evidence. Manual request timeout and cancellation were exercised at the engine over live HTTP. This run did not wait for those outcomes in the request editor itself. Chromium artifacts from the advanced-client harness are in the operating system temporary directory under `api-studio-advanced-client`.

## Remaining limits and priorities

1. Keep arbitrary outbound API execution outside the current sandbox boundary. A future design needs a separately approved execution and credential model.
2. Evaluate broader image preview support only with bounded decoding and a clear policy for redacting or withholding content. The current PNG allowlist and opaque-response handling trade preview coverage for credential protection.
3. Add request-capture support for complex OpenAPI serialization and documented alternative media types if projects need them. The importer currently takes one supported format and uses manual review for non-scalar fields and custom encodings.
4. Broader live checks across workspace roles, secret-bearing environments, touch gestures, and every Explorer or account control are separate from this feature verification. Existing automated coverage still exercises those core contracts.
