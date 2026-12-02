# AI API Testing Studio — API Reference

> The local Playground routes below are implemented. The endpoints under [Planned Endpoints](#planned-endpoints) describe future work.

---

## Overview

The application's backend HTTP endpoints use Next.js Route Handlers under `src/app/api/`. The Playground calls the core engine (`src/engine/`) through these handlers.

---

## Implemented Development Endpoints

The Playground opens at `http://localhost:3000/` with `npm run dev`. Start the separate sandbox with `npm run sandbox`. All three routes accept `Content-Type: application/json` and return `404` outside development. Targets are restricted to the `http://127.0.0.1:4000` origin. Redirect responses are captured without following them.

| Method and path | JSON request | HTTP `200` response |
|---|---|---|
| `POST /api/playground/request` | A request configuration | Captured response with `kind: "response"`, `statusCode`, `headers`, `body` and `durationMs` |
| `POST /api/playground/tests/generate` | A test configuration | `{ "tests": [...] }` with case IDs, names, generated requests and status assertions |
| `POST /api/playground/tests/run` | `{ "config": ... }` for the suite, or `{ "config": ..., "testId": "..." }` for one generated case | `{ "results": [...], "summary": {...} }` for a suite, or `{ "result": {...} }` for one case |

A request configuration has `url`, `method`, optional `headers` as a string-to-string object, optional JSON `body`, and optional `timeoutMs` from 1 to 60,000 (default 10,000). Supported methods are `GET`, `POST`, `PUT`, `PATCH`, `DELETE`, `HEAD`, and `OPTIONS`. Put query parameters in `url`. Omit `body` for `GET`, `HEAD`, or a request with no body.

A test configuration has `request`, `successStatus`, and `fields`. Each field rule names an existing top-level JSON key with `field`, sets `invalidStatus`, and can specify `required`, `nonEmpty`, `expectedType`, `email`, `min`, or `max`. Bounds apply to numbers or to string and array lengths. The generator uses `successStatus` at the boundary and the field's `invalidStatus` outside it. The run route regenerates cases from this configuration and checks every selected request before execution. Use an ID from the preview for individual execution.

The route response stays `200` when the sandbox returns an HTTP error such as `500`. A captured test can be `PASS`, `FAIL`, or `ERROR`. Suite summaries contain `total`, `passed`, `failed`, `errors`, and `durationMs`. Invalid configuration returns `400` and unsupported request content types return `415`. Test configurations are limited to 32 KiB (`413` if exceeded) and 25 generated cases. For manual requests, a network error returns `502` and a timeout returns `504`. Test runs report those conditions inside the case's `ERROR` result.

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

### Imports (`src/app/api/imports/`)

| Endpoint Path | Status | Intended Responsibility |
|---|---|---|
| `/api/imports/openapi` | **Planned** | Parse and import endpoints and schemas from an OpenAPI / Swagger specification. |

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
