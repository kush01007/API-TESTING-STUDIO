# AI API Testing Studio — API Reference

`POST /api/workspace/source` accepts `archive`, `analyze` and `save` actions for an authorized project. `POST /api/workspace/source/github` handles connection and repository selection. The GitHub callback uses GET on that path. Source operations require verified workspace edit access. [Source discovery and setup](SOURCE_DISCOVERY.md)

The authenticated `GET /api/workspace/notifications` endpoint returns the current member’s workspace inbox. Use `count`, `recent`, `unread`, `q`, `kind`, `severity` and `page` for history, or `settings=1` for preferences and Owner controls. `POST` accepts `read`, `unread`, `readAll`, `preferences` and Owner-only rule, channel and delivery actions. Both methods require the workspace header. [Notifications](NOTIFICATIONS_AND_AI_PROVIDERS.md)

> The Workbench execution routes below are implemented. The endpoints under [Planned Endpoints](#planned-endpoints) describe future work.

---

## Overview

### Workbench AI and cURL

`GET /api/workspace/ai` returns workspace AI settings and usage without keys. Owners can discover supported models with `?models=1`. `?project=<UUID>` returns the authorized project's saved requests, suites, folders and recoverable drafts. Use `POST /api/workspace/ai` with `action` set to `settings`, `connection`, `generate`, `draft`, `suite`, or `requests`. After user approval, submit the project response’s `settings.policy` followed by `:tests:<source>` as `consent`. A changed policy or source requires renewed approval. Suite and draft updates use revisions and require explicit review.

`POST /api/workspace/import-curl` accepts `action: "preview"` for bounded command text or `action: "save"` for an edited native draft and destination. Both APIs enforce the normal same-origin Workspace session and role rules. [AI test generation and cURL](AI_TEST_GENERATION.md)

`GET /api/workspace/assistant?project=<id>` lists the signed-in editor’s conversations. Pass `id` for one conversation, `q` to search titles, `cursor` for older results, `models=1` for configured compatible models, `catalog=1` for attachment choices, or `cases=<suite-id>` for a suite’s cases. `POST /api/workspace/assistant` takes `projectId`, an `action` and the conversation ID and version when relevant. `send` requires an operation ID and the approved `settings.policy` followed by `:chat` or `:chat:context` for attachments. It returns NDJSON `progress`, `preview`, `result` or `error` events. `stop` takes the active operation ID. `apply` and `review-tests` require explicit confirmation and revalidate referenced resources and edited content. [Assistant usage and deployment](AI_TESTING_ASSISTANT.md)

Assistant streams also emit `preview` events with redacted text and an `append` flag. Only the final `result` contains validated proposals.

`GET /api/workspace/schedules?project=<id>` lists schedules with `q`, `kind`, `status` and `page` filters. Pass `id` for one schedule’s upcoming times and runs, or `catalog=1` for eligible resources. `POST /api/workspace/schedules` accepts `preview`, `create`, `edit`, `rename`, `duplicate`, `pause`, `resume`, `run`, `cancel` and `delete`. It requires `projectId` and the schedule ID and revision for existing resources. Use a fresh UUID `operation` for Run Now or repeat the UUID to recover an admitted submission. History and Analytics accept `source=SCHEDULED`, `MONITORING`, `WEB`, `CLI` or `GITHUB`. [Schedules](SCHEDULED_TESTING.md)

`GET /api/workspace/monitors?project=<id>` accepts `q`, `status` and `page`. Use `catalog=1` for target options, or `id` with `hours=24|168|720`, `page` and `incidents` for paginated details. `POST /api/workspace/monitors` accepts `create`, `edit`, `rename`, `duplicate`, `pause`, `resume`, `check`, `cancel` and `delete`. Send `projectId`, and `id` plus `revision` for existing monitors. Use `operation` as a UUID for Check Now and `runId` for cancellation. Both methods require the selected workspace header and verified session. [Monitoring](API_HEALTH_MONITORING.md)

### Automation API v1

CLI and CI clients use `Authorization: Bearer <Studio access token>` under `/api/v1`. Use `GET /auth` for credential status, `GET /catalog` for scoped workspace and project resources, and `GET /catalog/cases/:suiteId` for case IDs.

Submit with `POST /executions` and a UUID in `Idempotency-Key`. The body identifies `kind`, `id` and optional `projectId`, `revision`, `caseId`, `environmentId` and `overrides`. Poll `GET /executions/:id`, cancel with `POST /executions/:id/cancel` and download `GET /executions/:id/reports/json` or `/reports/junit` after completion. [CLI and GitHub Actions guide](CLI_CI_INTEGRATION.md)

The application's backend HTTP endpoints use Next.js Route Handlers under `src/app/api/`. The Playground calls the core engine (`src/engine/`) through these handlers.

---

## Workbench execution endpoints

The routes require a verified Studio session, a same-origin request with `X-Studio-Request: 1`, and `Content-Type: application/json`. External sends require `X-Studio-Workspace`, an authorized project through `X-Studio-History-Project` or a scoped saved definition, and Owner or Editor access. Send a new UUID in `X-Studio-Execution` for each run. Reused identities return `409`, suspended access returns `423` at admission, and shared-control outages return `503`. Cancel with `POST /api/playground/cancel` and `{"id":"<execution UUID>"}` in the same workspace scope. Production execution routes return `404` while the deployment opt-in is off. The sandbox and preview OpenAPI import endpoint remain development-only. [External execution configuration](EXTERNAL_API_EXECUTION.md)

| Method and path | JSON request | HTTP `200` response |
|---|---|---|
| `POST /api/playground/request` | A request configuration | Captured response with `kind: "response"`, `statusCode`, `headers`, `body` and `durationMs` |
| `POST /api/playground/tests/generate` | A test configuration | `{ "tests": [...] }` with case IDs, names, generated requests, status expectations and optional sample assertion types |
| `POST /api/playground/tests/run` | `{ "config": ... }` for the suite, or `{ "config": ..., "testId": "..." }` for one generated case | `{ "results": [...], "summary": {...} }` for a suite, or `{ "result": {...} }` for one case |
| `POST /api/playground/tests/assert` | `{ "request": {...}, "assertions": [...] }` | `{ "result": {...} }` with a test outcome, captured response, and individual redacted assertion results |
| `POST /api/playground/workflows/run` | `{ "steps": [...], "timeoutMs": 30000 }` | Ordered `steps`, overall `status`, `summary`, and `durationMs` |
| `POST /api/imports/openapi` | `{ "source": "...", "format": "json" }` or `"format": "yaml"` | `{ "operations": [...] }` with endpoint details, parameters, JSON schemas and samples, status suggestions, rules, and review notices |

A request configuration has `url`, `method`, optional `headers` as a string-to-string object, optional JSON `body`, and optional `timeoutMs` from 1 to 60,000 (default 10,000). The server may use a lower timeout. `maxRedirects` defaults to zero and can request up to five external hops, subject to the deployment ceiling. Supported methods are `GET`, `POST`, `PUT`, `PATCH`, `DELETE`, `HEAD`, and `OPTIONS`. Put query parameters in `url`. Omit `body` for `GET`, `HEAD`, or a request with no body.

Set optional `request.auth` in a test configuration, or `auth` in a manual request configuration. Supported forms are `{ type: "bearer", token }`, `{ type: "basic", username, password }`, and `{ type: "api-key", name, value, location: "header" | "query" }`. Omit the property for **No Auth**. When using Auth, leave its credential header or query parameter out of the editable header and URL fields.

A test configuration has `request`, `successStatus`, and `fields`. Each field rule names an existing top-level JSON key with `field`, sets `invalidStatus`, and can specify `required`, `nonEmpty`, `expectedType`, `email`, `min`, or `max`. Bounds apply to numbers or to string and array lengths. The generator uses `successStatus` at the boundary and the field's `invalidStatus` outside it. The run route regenerates cases from this configuration and checks every selected request before execution. Use an ID from the preview for individual execution.

Optional `authRules` adds `missingStatus` and any of `invalid`, `expired`, or `insufficient` to a test configuration with valid credentials in `request.auth`. Each alternate takes `{ credentials, expectedStatus }`, using the same scheme and location as the valid credential. The baseline uses `successStatus`. The generator uses only supplied credentials and statuses. Playground credentials are held in the current page state, omitted from generated preview auth objects, and redacted from captured output when recognized. Applying an OpenAPI operation clears the current Auth configuration.

The route returns `200` and captures `statusCode` when the target returns an HTTP error such as `500`. Invalid configuration returns `400`, oversized requests return `413`, unsupported content types return `415`, and execution limits can return `429`. Manual network errors return `502` and timeouts return `504`. Suite and workflow results include transport failures at the affected case or step. External responses include encoded byte counts in `capture.wireBytes` and may include sanitized `redirects`. [Execution limits](EXTERNAL_API_EXECUTION.md)

### Response assertions

In **Tests → Response Assertions**, add the expectations and choose **Run response assertions**. This runs the current request once. **Request Validation Rules** controls generated request variants. Choose **Also apply to the unmodified sample in generated tests** to include the assertions on the original sample alone. The equivalent generator input is optional `sampleAssertions`. A supplied status assertion must match `successStatus`.

| Assertion | JSON example |
|---|---|
| HTTP status | `{"type":"status","expected":200}` |
| Body value | `{"type":"body","path":["products",0,"id"],"expected":101}` |
| Data type | `{"type":"type","path":["products"],"expected":"array"}` |
| Required field | `{"type":"required-field","path":["products",0,"name"]}` |
| JSON Schema | `{"type":"schema","schema":{"type":"object","required":["products"]}}` |
| Maximum time | `{"type":"response-time","maxMs":500}` |

Body and type assertions accept an omitted or empty path to check the whole body. String segments name object properties and numeric segments index arrays. The Playground accepts up to 12 assertions on a request or one chain step. JSON Schema uses Ajv draft-07 with local references to named definitions. External references, custom schema IDs, asynchronous schemas, data references, regular-expression keywords and other dialects are unavailable. Invalid schemas produce a configuration error before fetch. A valid schema that the response fails produces a failed assertion with its available field paths.

### OpenAPI import

The import route validates OpenAPI 3.0.x and 3.1.x JSON or YAML uploads up to 128 KiB and 100 operations. It resolves in-document JSON Pointer references and reports circular branches. YAML aliases, external and filesystem references, and custom reference scopes are unsupported. Import never contacts a server or executes a request. Invalid or unsupported documents return `400`. Oversized uploads return `413`.

Use **OpenAPI Import** on the home page, select an endpoint and server, then select **Use endpoint**. Review the editable URL, scalar path/query/header parameters, and JSON body. The UI identifies documented examples, defaults, and generated samples. Choose expected statuses when the specification leaves them missing or ambiguous. The importer suggests a success status when there is one explicit 2xx match and an invalid-input status when `400` or `422` is the only documented error response.

Top-level object properties can supply required, type, email, non-empty, and inclusive numeric or length rules. A minimum length of 1 becomes a non-empty rule. Nested field assertions, composition, custom formats, and other unmapped constraints require manual review. An imported server is subject to the same authorization and network policy when sent.

The [registration sample](../sandbox/registration.openapi.yaml) describes the intended `201` and `400` behavior. Apply its endpoint, review the rules, and run the generated suite to reproduce both intentional sandbox failures.

### Protected sandbox orders

Set the playground to `GET http://127.0.0.1:4000/api/admin/orders`, choose one Auth scheme, and use the following **fake local fixtures**. For API keys, use header `x-sandbox-api-key` or query parameter `api_key`.

| Scenario | Bearer token | Basic username / password | API key | Expected status |
|---|---|---|---|---:|
| Valid admin | `sandbox-admin-token` | `sandbox-admin` / `sandbox-admin-pass` | `sandbox-admin-key` | 200 |
| Missing | Omit the credential | Omit the credential | Omit the credential | 401 |
| Invalid | `sandbox-invalid-token` | `sandbox-invalid` / `sandbox-invalid-pass` | `sandbox-invalid-key` | 401 |
| Expired fixture | `sandbox-expired-token` | `sandbox-expired` / `sandbox-expired-pass` | `sandbox-expired-key` | 401 |
| Lower privilege | `sandbox-viewer-token` | `sandbox-viewer` / `sandbox-viewer-pass` | `sandbox-viewer-key` | 403 |

The authorization bug makes the authenticated viewer receive `401` while access remains denied. Expiration is a fixed local fixture. Browsing to the route or applying a configuration does not generate credentials. Enter the admin value in **Auth**, set the successful status to `200`, then enter the negative cases under **Authentication scenarios**.

### Chained testing

Use **Chained Testing → Load Sandbox Example** to populate an editable workflow. Restart the sandbox to load the workflow routes if it was already running. All routes below are served by the sandbox origin.

Use **Add to Chain** from the API Workspace to copy the active request into a new step for review. Set its expected HTTP status and any additional assertions in Chained Testing, then choose **Run chain** when ready. The action preserves existing steps and accepts up to ten per chain.

| Step | Request | Expected HTTP | Variables |
|---|---|---:|---|
| Log in | `POST /api/login` with fake username `sandbox-workflow` and password `sandbox-workflow-pass` | 200 | Extract `body.token` into sensitive variable `token` |
| List products | `GET /api/products` | 200 | Extract `body.products.0.id` into `productId` |
| Create order | `POST /api/orders` with Bearer `{{token}}` and JSON `{"productId":"{{productId}}","quantity":1}` | 201 | Extract `body.id` into `orderId` |
| Read order | `GET /api/orders/{{orderId}}` with Bearer `{{token}}` | 200 | The returned `id` is checked to be a number |

Each step takes `id`, `name`, `request`, `assertions`, and optional `extract` entries such as `{"name":"location","path":"headers.location"}`. Body paths use dots and numeric array indexes. Header names are case-insensitive. Use `{{name}}` in URL paths, queries, header values, Auth fields, and JSON values. A placeholder that occupies an entire JSON value keeps its original type. Optional environment values are available to the first step. Runtime names are unique within a run and shadow matching environment names. Sensitive variables and credentials are masked in returned previews.

Chains accept 1–10 steps, up to 12 assertions and 10 extractions per step, a 32 KiB configuration, and a total timeout of 1–60,000 ms. Set the expected status in each step and add body, type, required-field, JSON Schema, or response-time assertions under **Additional response assertions**. The route returns `200` for a completed run, including one that stopped on `FAIL` or `ERROR`. Later steps are `SKIPPED`. Invalid configuration returns `400`. The sandbox keeps at most 100 orders in memory, and restarting it clears them.

### Regression testing

The Playground compares redacted responses captured through `POST /api/playground/request`. In the API Workspace, send a request from the shared toolbar, open **Regression**, and choose **Capture baseline**. **Run and compare** checks that the builder still matches the captured request, including its authentication configuration. Only **Replace baseline** or **Clear baseline** changes the trusted snapshot. A failed request leaves it intact. Baselines remain in page memory.

The comparison sorts object keys and compares arrays by position. Status or body format changes, removed fields, type changes, shortened arrays, and slowdowns beyond tolerance are potentially breaking. Added fields and array growth are non-breaking. Scalar value changes are informational and can be turned off. Configure ignored body paths with dot notation such as `items.*.id`, or use JSON Pointer for keys containing dots. Timing changes are reported when the slowdown exceeds both the millisecond and percentage tolerances. Snapshots are capped at 64 KiB, 32 levels of nesting, and 5,000 values and headers.

| Sandbox request | Purpose |
|---|---|
| `GET /api/regression/product` | Returns `200` with the currently selected product response. |
| `POST /api/regression/version` with `{"version":"baseline"}` or `{"version":"modified"}` | Selects the response version without changing the product URL or request configuration. |

Choose **Load Sandbox Example**, select the baseline version, then **Send** and **Capture baseline**. Select the modified version and choose **Run and compare**. The product still returns `200`. The price changes from number to string, stock is removed, and category is added. The version is shared by the running sandbox and resets when the sandbox restarts.

## Platform account endpoints

Configure the database and enable workspace persistence before registering. Development accepts the browser's loopback origin. Production uses a canonical HTTPS `APP_URL` matching `STUDIO_ORIGIN`. Account POST and PATCH routes require the exact `Origin` and `X-Studio-Request: 1`. JSON account inputs have an 8 KiB body limit. Google delivers its GET callback with state and a signed browser challenge.

| Method and path | Input | Success |
|---|---|---|
| `POST /api/auth/signup` | `name`, `email`, `password`, `confirmPassword` | `201` with `{ user: { id, name, email } }` and a session cookie |
| `POST /api/auth/login` | `email`, `password` | `200` with the public user and a rotated session cookie |
| `GET /api/auth/session` | Session cookie | `200` with the public user and `emailVerified`. The verification waiting page polls this route. |
| `POST /api/auth/logout` | Session cookie if present | `204` after deleting the session and clearing the cookie |
| `POST /api/auth/google/start` | `intent: "login"`, or `"link"` with current `password` and a verified session | `200` with the Google authorization URL and challenge cookie |
| `GET /api/auth/google/callback` | Google code and state, or a cancellation response | `303` to a studio page after exchange, cancellation or error |
| `POST /api/auth/verify-email` | `token` from the link fragment, plus a matching session or the account password | `200` after verifying the address, `410` for an expired link, or `422` for an invalid or used link. The response has no session cookie. |
| `POST /api/auth/resend-verification` | Session cookie | `200` with resend cooldown seconds on acceptance, or `429` with `Retry-After` during cooldown |
| `POST /api/auth/correct-email` | Unverified, unlinked password session, replacement `email` and current `password` | `200` with the new email and resend cooldown after revoking old links and requesting a fresh one. An unavailable address returns `409`. |
| `POST /api/auth/forgot-password` | `email` | Generic `202` when delivery is configured, regardless of account existence or sign-in method |
| `POST /api/auth/reset-password` | `token`, `password`, `confirmPassword` | `200` after consuming the token, updating the password and revoking sessions |
| `GET /api/auth/profile` | Session cookie | `200` with the account name, email, verification state and connected methods |
| `PATCH /api/auth/profile` | Session cookie and `name` | `200` with the updated public user |
| `POST /api/auth/change-password` | Session cookie, `currentPassword`, `password`, `confirmPassword` | `200` after updating the password and revoking sessions |
| `POST /api/auth/logout-all` | Session cookie | `204` after revoking all of that user's sessions |

The link pages `/verify-email/confirm` and `/reset-password` do not consume tokens when opened by GET. The reset action uses `400` for invalid, expired or used reset tokens. Account responses also use `400` for invalid input, `401` for bad credentials or an invalid session, `403` for forbidden actions, `409` for conflicts, `413` for an oversized body, `415` for an unsupported content type, `429` for throttling and `503` for unavailable services. Session tokens are delivered only in HttpOnly cookies. [Authentication architecture and setup](AUTHENTICATION.md)

## Persistent workspace

These routes require `WORKSPACE_PERSISTENCE_ENABLED=true`, a session for a verified account and the studio's origin policy. Writes use `Content-Type: application/json`, the exact `Origin` and `X-Studio-Request: 1`. Opening or saving a request never executes it. [Database setup](DATABASE.md)

Supply `X-Studio-Workspace` on projects, collections and saved request routes to select a team. Omitting it selects the signed-in account's personal workspace. The selected ID is checked against membership. Workspace-scoped Playground calls use the same header and resolve permissions on each call. Owners and Editors can execute. Viewers can browse and generate test previews.

| Path | Methods | Input and response |
|---|---|---|
| `/api/workspace/projects` | GET, POST, PATCH, DELETE | GET returns `{ projects }` with project-level requests and a recursive folder/request summary. POST accepts `name` and optional `description`. PATCH also requires `projectId`. DELETE uses `projectId`. |
| `/api/workspace/collections` | POST, PATCH, DELETE | Supply `projectId` for all operations, `name` for create and rename, and `collectionId` for rename or delete. POST and PATCH may also take `parentCollectionId` (null or omitted for project root); parent and child must belong to the same project, and cycles are rejected. |
| `/api/workspace/requests` | GET, POST, PATCH, DELETE | GET takes `projectId`, optional `collectionId` (omit or null for project-level requests), and `requestId`. It returns a scrubbed request with its `collectionId`, `revision`, and `incomplete` state. Add `lookup=project` to find the request by ID anywhere in the authorized project. POST accepts this resource scope with either `name` and an optional `draft`, or `sourceId` to duplicate within the same folder or project root. Omitting the draft creates an incomplete request. PATCH and DELETE use the current resource location. POST and PATCH return the ID and new revision. |

Writes return `{ id }` with status `201` for creation and duplication, or `200` otherwise. The routes return `400` for invalid input, `401` for a missing or invalid session, `403` for failed same-origin checks, `404` when disabled or the scoped resource is unavailable to the account, `409` for a database conflict, `413` for a request body greater than 64 KiB, `415` for an unsupported content type, and `503` when the database is unavailable.

PATCH requires the last saved ISO `revision` plus at least one of `name` or `draft`. Omitted fields keep their stored values. A supplied field within `draft.config`, such as `headers` or `auth`, replaces that field. Use `draft: null` to explicitly clear the configuration and return the request to its incomplete state. A stale revision returns HTTP 409 with `code: "request-revision-conflict"`. Moving a request within its project preserves its content revision. Project-wide lookup returns `code: "request-missing"` only after verifying access to the project and confirming the request is absent. A project outside the authorized scope has the same `code: "request-inaccessible"` as an unavailable project.

A saved draft has `method`, `url`, `timeoutMs`, and `config`. The configuration has ordered `headers` and `queries` arrays of `{ key, value }` entries, optional authored `bodyText` or legacy JSON `body`, and `auth`. Auth stores `{ type }` and, for an API key, its `location` and `name`. Save, read and copy scrub recognized credential values, including values in duplicate JSON properties, and mark `config.needsSecrets` when values may need re-entry. The project must belong to the authorized workspace, and nested resources must match the supplied parent IDs.

### Team administration and invitations

| Path | Methods | Input and response |
|---|---|---|
| `/api/workspace/teams` | GET, POST, PATCH, DELETE | GET lists `{ workspaces }`, or returns settings with members and the owner's pending invitations for query `workspaceId`. POST takes `name` and creates a team with the caller as Owner. Owner PATCH takes `workspaceId` and `name`. Owner DELETE takes `workspaceId` and removes its subtree. |
| `/api/workspace/members` | PATCH, DELETE | Owner PATCH accepts `workspaceId`, `memberId` and `role` (`EDITOR` or `VIEWER`). Owner DELETE accepts `workspaceId` and `memberId`. DELETE with only `workspaceId` lets a non-owner leave. |
| `/api/workspace/invitations` | POST, PATCH, DELETE | Owner POST accepts `workspaceId`, `email` and `role`. PATCH resends with `workspaceId` and `invitationId`, rotating the old token. DELETE cancels the same pending invitation. Send operations return a safe invitation summary and `acceptedByProvider`. |
| `/api/workspace/invitation-context` | POST, GET, PATCH, DELETE | POST stages `{ token }` after a same-origin check. GET previews an invitation to a verified matching recipient without consuming it. PATCH explicitly accepts it for that account and returns `{ id }` for the workspace. DELETE dismisses the browser's pending context. |
| `/api/workspace/activity` | GET | Query `workspaceId` and optionally `after` for `{ items, next }`. Member-only, 25 records per page. |

Invitations expire after seven days. Missing or non-live invitation tokens return `410` after authentication. A wrong or unverified account receives `403`. Duplicate membership or an active invitation returns `409`. Rate limits return `429` with `Retry-After`. Brevo acceptance confirms submission only. The API never returns the raw invitation token or its hash in a settings or activity response.

### Project environments

`/api/workspace/environments` uses the same verified-session and workspace-scope rules as saved resources. Owners and Editors manage environments. Viewers can inspect metadata and make selections for themselves. Supply the project ID on every operation.

| Method | Input and response |
|---|---|
| `GET` | Query `projectId` to return `{ environments, activeId }`. Add `environmentId` for details and masked variables. |
| `POST` | Body `{ projectId, name, variables? }` creates an environment. Send `sourceId` with a new name to duplicate an environment and omit its secret values. |
| `PATCH` | Body `{ projectId, environmentId, name, variables, revision }` replaces the saved variable set. Get `revision` from the last read's `updatedAt`. Stale edits return `409`. |
| `PUT` | Body `{ projectId, environmentId }` updates the caller's selection. Use `null` to select No Environment. |
| `DELETE` | Body `{ projectId, environmentId }` deletes the environment and clears its selections. |

The editor submits each variable as `{ id?, name, type, enabled, value? }`. Names start with a letter or underscore, contain at most 64 characters, and are unique within the environment. Values can contain up to 2,048 characters. An environment can contain up to 50 variables within the 64 KiB request limit. Text accepts `""`. For a Secret row omit `value` to retain its existing ciphertext, or supply a non-empty replacement. Reads show its ID, name, type, enabled state and `configured` flag.

To execute a template with an environment, send `X-Studio-Workspace`, `X-Studio-Project`, and `X-Studio-Environment` to the execution routes. For a manual external request, also send `X-Studio-History-Project` with the same project ID. The browser sends `X-Studio-Environment-Revision` so a recently changed environment requires review before execution. The server resolves the environment and validates the resulting destination. Generation previews use safe placeholder values for secrets. Format and boundary rules on secret-backed sample fields require a separate public fixture value.

## Planned Endpoints

### Projects (`src/app/api/projects/`)

| Endpoint Path | Status | Intended Responsibility |
|---|---|---|
| `/api/projects` | **Planned** | List projects owned by the authenticated user and create a new project. |
| `/api/projects/[projectId]` | **Planned** | Retrieve, update, or delete a specific project owned by the user. |

### Collections (`src/app/api/collections/`)

| Endpoint Path | Status | Intended Responsibility |
|---|---|---|
| `/api/collections` | **Planned** | List collections (optionally filtered by project) and create a new collection. |
| `/api/collections/[collectionId]` | **Planned** | Retrieve, update, or delete a specific endpoint collection. |

### Endpoints (`src/app/api/endpoints/`)

| Endpoint Path | Status | Intended Responsibility |
|---|---|---|
| `/api/endpoints` | **Planned** | List API endpoint definitions and create a new endpoint definition. |
| `/api/endpoints/[endpointId]` | **Planned** | Retrieve, update, or delete a specific API endpoint definition. |

### Test Cases (`src/app/api/test-cases/`)

| Endpoint Path | Status | Intended Responsibility |
|---|---|---|
| `/api/test-cases` | **Planned** | List saved test cases and create a new test case definition. |
| `/api/test-cases/[testCaseId]` | **Planned** | Retrieve, update, or delete a specific test case definition. |

### Test Suites (`src/app/api/test-suites/`)

| Endpoint Path | Status | Intended Responsibility |
|---|---|---|
| `/api/test-suites` | **Planned** | List test suites and create a new test suite grouping test cases. |
| `/api/test-suites/[suiteId]` | **Planned** | Retrieve, update, or delete a specific test suite. |

### Chained Workflows (`src/app/api/workflows/`)

| Endpoint Path | Status | Intended Responsibility |
|---|---|---|
| `/api/workflows` | **Planned** | List sequential API workflows and create a new chained workflow definition. |
| `/api/workflows/[workflowId]` | **Planned** | Retrieve, update, or delete a specific chained workflow definition. |
| `/api/workflows/run` | **Planned** | Execute a chained API workflow through the execution service and core engine, and persist results. |

### Test Execution & Generation (`src/app/api/tests/`)

| Endpoint Path | Status | Intended Responsibility |
|---|---|---|
| `/api/tests/run` | **Planned** | Execute an individual test case or test suite against an allowed target API and persist the run. |
| `/api/tests/generate` | **Planned** | Invoke the deterministic rule-based test generator for an endpoint or schema contract. |

### Execution History & Runs (`src/app/api/runs/`)

| Endpoint Path | Status | Intended Responsibility |
|---|---|---|
| `/api/runs` | **Planned** | List persisted historical test execution runs. |
| `/api/runs/[runId]` | **Planned** | Retrieve detailed results, request/response summaries, and assertion outcomes for a specific run. |

### Reports (`src/app/api/reports/`)

| Endpoint Path | Status | Intended Responsibility |
|---|---|---|
| `/api/reports/[runId]/export` | **Planned** | Export a persisted test run report in an agreed supported format. |

### Regressions (`src/app/api/regressions/`)

| Endpoint Path | Status | Intended Responsibility |
|---|---|---|
| `/api/regressions/compare` | **Planned** | Compare compatible baseline and target runs to identify regressions and fixed tests. |

### Optional AI Assistance (`src/app/api/ai/`)

| Endpoint Path | Status | Intended Responsibility |
|---|---|---|
| `/api/ai/suggest` | **Planned** | Suggest relevant test cases or edge cases from sanitized endpoint context. |
| `/api/ai/explain` | **Planned** | Explain possible causes of failed assertions from sanitized execution evidence. |
| `/api/ai/summarize` | **Planned** | Generate a developer-friendly summary of a completed test run report. |
| `/api/ai/generate` | **Planned** | Convert plain-language testing instructions into validated candidate test definitions. |
| `/api/ai/chat` | **Planned** | Handle testing-focused AI chatbot messages within sanitized project context. |

### User Profile (`src/app/api/user/`)

| Endpoint Path | Status | Intended Responsibility |
|---|---|---|
| `/api/user/profile` | **Planned** | Retrieve or update basic profile and application settings for the authenticated user. |
