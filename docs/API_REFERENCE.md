# AI API Testing Studio — API Reference

> The local Playground routes below are implemented. The endpoints under [Planned Endpoints](#planned-endpoints) describe future work.

---

## Overview

The application's backend HTTP endpoints use Next.js Route Handlers under `src/app/api/`. The Playground calls the core engine (`src/engine/`) through these handlers.

---

## Implemented Development Endpoints

The Playground opens at `http://localhost:3000/` with `npm run dev`. Start the separate sandbox with `npm run sandbox`. In OpenAPI Import, drop or choose an OpenAPI 3.0 or 3.1 JSON or YAML file up to 128 KiB. **Use endpoint** opens the API Workspace with the imported request. Select **Tests** there to inspect the imported test rules. These routes accept `Content-Type: application/json` and return `404` outside development. Execution targets are restricted to the `http://127.0.0.1:4000` origin. Redirect responses are captured without following them.

| Method and path | JSON request | HTTP `200` response |
|---|---|---|
| `POST /api/playground/request` | A request configuration | Captured response with `kind: "response"`, `statusCode`, `headers`, `body` and `durationMs` |
| `POST /api/playground/tests/generate` | A test configuration | `{ "tests": [...] }` with case IDs, names, generated requests, status expectations and optional sample assertion types |
| `POST /api/playground/tests/run` | `{ "config": ... }` for the suite, or `{ "config": ..., "testId": "..." }` for one generated case | `{ "results": [...], "summary": {...} }` for a suite, or `{ "result": {...} }` for one case |
| `POST /api/playground/tests/assert` | `{ "request": {...}, "assertions": [...] }` | `{ "result": {...} }` with a test outcome, captured response, and individual redacted assertion results |
| `POST /api/playground/workflows/run` | `{ "steps": [...], "timeoutMs": 30000 }` | Ordered `steps`, overall `status`, `summary`, and `durationMs` |
| `POST /api/imports/openapi` | `{ "source": "...", "format": "json" }` or `"format": "yaml"` | `{ "operations": [...] }` with endpoint details, parameters, JSON schemas and samples, status suggestions, rules, and review notices |

A request configuration has `url`, `method`, optional `headers` as a string-to-string object, optional JSON `body`, and optional `timeoutMs` from 1 to 60,000 (default 10,000). Supported methods are `GET`, `POST`, `PUT`, `PATCH`, `DELETE`, `HEAD`, and `OPTIONS`. Put query parameters in `url`. Omit `body` for `GET`, `HEAD`, or a request with no body.

Set optional `request.auth` in a test configuration, or `auth` in a manual request configuration. Supported forms are `{ type: "bearer", token }`, `{ type: "basic", username, password }`, and `{ type: "api-key", name, value, location: "header" | "query" }`. Omit the property for **No Auth**. When using Auth, leave its credential header or query parameter out of the editable header and URL fields.

A test configuration has `request`, `successStatus`, and `fields`. Each field rule names an existing top-level JSON key with `field`, sets `invalidStatus`, and can specify `required`, `nonEmpty`, `expectedType`, `email`, `min`, or `max`. Bounds apply to numbers or to string and array lengths. The generator uses `successStatus` at the boundary and the field's `invalidStatus` outside it. The run route regenerates cases from this configuration and checks every selected request before execution. Use an ID from the preview for individual execution.

Optional `authRules` adds `missingStatus` and any of `invalid`, `expired`, or `insufficient` to a test configuration with valid credentials in `request.auth`. Each alternate takes `{ credentials, expectedStatus }`, using the same scheme and location as the valid credential. The baseline uses `successStatus`. The generator uses only supplied credentials and statuses. Playground credentials are held in the current page state, omitted from generated preview auth objects, and redacted from captured output when recognized. Applying an OpenAPI operation clears the current Auth configuration.

The route response stays `200` when the sandbox returns an HTTP error such as `500`. A captured test can be `PASS`, `FAIL`, or `ERROR`. Suite summaries contain `total`, `passed`, `failed`, `errors`, and `durationMs`. Invalid configuration returns `400` and unsupported request content types return `415`. Test configurations are limited to 32 KiB (`413` if exceeded) and 25 generated cases. For manual requests, a network error returns `502` and a timeout returns `504`. Test runs report those conditions inside the case's `ERROR` result.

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

Top-level object properties can supply required, type, email, non-empty, and inclusive numeric or length rules. A minimum length of 1 becomes a non-empty rule. Nested field assertions, composition, custom formats, and other unmapped constraints require manual review. The execution routes retain the sandbox origin restriction even when the document lists other servers.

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

Each step takes `id`, `name`, `request`, `assertions`, and optional `extract` entries such as `{"name":"location","path":"headers.location"}`. Body paths use dots and numeric array indexes. Header names are case-insensitive. Use `{{name}}` in URL paths, queries, header values, Auth fields, and JSON values. A placeholder that occupies an entire JSON value keeps its original type. Variable names are unique within a run, and each run starts empty. Sensitive variables and credentials are masked in returned previews.

Chains accept 1–10 steps, up to 12 assertions and 10 extractions per step, a 32 KiB configuration, and a total timeout of 1–60,000 ms. Set the expected status in each step and add body, type, required-field, JSON Schema, or response-time assertions under **Additional response assertions**. The route returns `200` for a completed run, including one that stopped on `FAIL` or `ERROR`. Later steps are `SKIPPED`. Invalid configuration returns `400`. The sandbox keeps at most 100 orders in memory, and restarting it clears them.

### Regression testing

The Playground compares redacted responses captured through `POST /api/playground/request`. In the API Workspace, send a request from the shared toolbar, open **Regression**, and choose **Capture baseline**. **Run and compare** checks that the builder still matches the captured request, including its authentication configuration. Only **Replace baseline** or **Clear baseline** changes the trusted snapshot. A failed request leaves it intact. Baselines remain in page memory.

The comparison sorts object keys and compares arrays by position. Status or body format changes, removed fields, type changes, shortened arrays, and slowdowns beyond tolerance are potentially breaking. Added fields and array growth are non-breaking. Scalar value changes are informational and can be turned off. Configure ignored body paths with dot notation such as `items.*.id`, or use JSON Pointer for keys containing dots. Timing changes are reported when the slowdown exceeds both the millisecond and percentage tolerances. Snapshots are capped at 64 KiB, 32 levels of nesting, and 5,000 values and headers.

| Sandbox request | Purpose |
|---|---|
| `GET /api/regression/product` | Returns `200` with the currently selected product response. |
| `POST /api/regression/version` with `{"version":"baseline"}` or `{"version":"modified"}` | Selects the response version without changing the product URL or request configuration. |

Choose **Load Sandbox Example**, select the baseline version, then **Send** and **Capture baseline**. Select the modified version and choose **Run and compare**. The product still returns `200`. The price changes from number to string, stock is removed, and category is added. The version is shared by the running sandbox and resets when the sandbox restarts.

## Persistent development workspace

These routes accept loopback, same-origin requests in Next.js development with `WORKSPACE_PERSISTENCE_ENABLED=true`. Start the default dev command from the [database setup guide](DATABASE.md). Requests that write data use `Content-Type: application/json`. Opening or saving a request never executes it.

| Path | Methods | Input and response |
|---|---|---|
| `/api/workspace/projects` | GET, POST, PATCH, DELETE | GET returns `{ projects }` with collection and request summaries. POST accepts `name` and optional `description`. PATCH also requires `projectId`. DELETE uses `projectId`. |
| `/api/workspace/collections` | POST, PATCH, DELETE | Supply `projectId` for all operations, `name` for create and rename, and `collectionId` for rename or delete. |
| `/api/workspace/requests` | GET, POST, PATCH, DELETE | GET takes `projectId`, `collectionId`, and `requestId` as query parameters and returns a scrubbed saved request. POST takes `projectId`, `collectionId`, and either `name` plus `draft`, or `sourceId` to duplicate within the collection. PATCH requires all three IDs, `name`, and `draft`. DELETE takes the three IDs. |

Writes return `{ id }` with status `201` for creation and duplication, or `200` otherwise. The routes return `400` for invalid input, `403` for disallowed origins, `404` when disabled or the scoped resource is missing, `409` for a database conflict, `413` for a request body greater than 64 KiB, `415` for an unsupported content type, and `503` when the database is unavailable.

A saved draft has `method`, `url`, `timeoutMs`, and `config`. The configuration has ordered `headers` and `queries` arrays of `{ key, value }` entries, an optional JSON `body`, and `auth`. Auth stores `{ type }` and, for an API key, its `location` and `name`. Recognized credential values are blanked or omitted and the response marks `config.needsSecrets` when values may need re-entry. Scope checks also require the root project to be ownerless while platform accounts are pending.

## Planned Endpoints

### Authentication (`src/app/api/auth/`)

| Endpoint Path | Status | Intended Responsibility |
|---|---|---|
| `/api/auth/*` (provider-specific routes) | **Planned** | User authentication, session lifecycle, and sign-in/sign-up callbacks once the authentication strategy is finalized. |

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

### Environments (`src/app/api/environments/`)

| Endpoint Path | Status | Intended Responsibility |
|---|---|---|
| `/api/environments` | **Planned** | List environment configurations and create a new environment variable set. |
| `/api/environments/[environmentId]` | **Planned** | Retrieve, update, or delete a specific environment configuration. |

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
