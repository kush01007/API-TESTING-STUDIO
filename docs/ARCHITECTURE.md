# AI API Testing Studio — System Architecture

> **Status:** The integrated Workbench is the primary application at `/`. The former Playground is retained at authenticated development-only `/legacy`. The approved fixture-only prototype is retained at development-only `/design-preview`. Saved automation and redacted run history use PostgreSQL. See the [productivity upgrade](PRODUCTIVITY_UPGRADE.md).
> Nothing in this document claims runtime feature implementation unless explicitly marked as **Implemented**.

---

## 1. Project Overview

**AI API Testing Studio** is a full-stack REST API testing platform built to automate test generation, validate API responses deterministically, detect regressions across runs, execute chained API workflows, run tests locally via CLI or GitHub Actions, and provide optional AI-assisted testing workflows.

### Implementation Status Summary

| Area | Status | Notes |
|---|---|---|
| Next.js App Router, TypeScript & Tailwind setup | **Implemented** | Initialized and verified working (`src/app/page.tsx`, `layout.tsx`, `globals.css`). |
| Master project context (`PROJECT_CONTEXT.md`) | **Implemented** | Agreed product scope and engineering constraints. |
| Directory & module scaffolding | **Implemented** | Placeholder `.ts` modules and `.gitkeep` directory markers created. |
| Core testing engine (`src/engine`) | **Implemented for local development** | HTTP execution, assertions, deterministic generation, individual and suite runs, chains, and regression comparison. |
| Application services & PostgreSQL/Prisma | **Local workspace implemented** | Neon setup and Prisma migration are available. Projects, collections, and saved requests use database-backed services. |
| Web UI pages & Route Handlers (`src/app`) | **Authenticated workspace implemented** | Private API Workspace, OpenAPI Import and Chained Testing. Sandbox tools remain development-only. |
| Platform accounts | **Implemented** | Password and Google sign-in use database-backed sessions. Verification, recovery and account settings share the existing authorization boundary. |
| AI assistance (`src/ai`) | **Implemented** | Standard privacy with OpenRouter or SandBase and optional strict OpenRouter routing. |
| Local CLI & GitHub Actions (`cli`, `.github/workflows`) | **Planned** | CLI placeholders created; workflow YAML deferred. |
| Automated tests (`tests`) & Vitest config | **Implemented** | Node-based unit and route integration tests run with `npm test` and require no server. |
| Development sandbox API (`sandbox`) | **Implemented** | Express loopback fixtures for registration, authentication, workflows, and regression comparison. |

---

## 2. High-Level Architecture

```text
Next.js Web Application
          |
Next.js Route Handlers
          |
Application Services
          |
          v
Independent Core Testing Engine
          ^
          |
Local CLI / GitHub Actions
          |
          v
Target REST APIs
```

### Architectural Flow Clarification

- The **Independent Core Testing Engine** (`src/engine`) is the component that actually constructs and executes HTTP requests against **Target REST APIs**, evaluates assertions, validates schemas, runs chained workflows, generates rule-based tests, compares regressions, and produces structured results.
- The **Next.js Web Application** (via Route Handlers and Application Services) and the **Local CLI / GitHub Actions** are **entry points** into that shared core engine. Neither entry point duplicates testing logic.
- **PostgreSQL (via Prisma)** and **AI functionality (`src/ai`)** are supporting application modules for persistence, user management, and optional developer assistance — **not** mandatory dependencies of the core testing engine.

### Local Playground

The Playground remains available at `/legacy` for authenticated development reference. New product work targets the Workbench at `/`. The development-only `/design-preview` route retains the original visual prototype and its browser-local fixtures. See the [Codebase Guide](CODEBASE_GUIDE.md) for source responsibilities and request flow and the [design preview notes](design-preview/README.md) for reviewed designs.

The Playground owns the request draft and uses one persistent toolbar for Request, Tests and Regression. The shell keeps tool panels mounted while navigating so drafts and results persist. Applying an OpenAPI operation switches to Request and initializes the test rules. Generated tests are scoped to their input configuration, and a trusted regression baseline is tied to a fingerprint of its request and stored with the redacted response in page memory.

Projects is the workspace landing view. The searchable list and expandable Explorer share one project catalog scoped to the active workspace. Explorer represents project-level requests alongside optional, recursively nested folders and their saved requests. A named request may be persisted before its configuration is complete; its request payload remains null until the editor can save a validated, credential-scrubbed configuration. Temporary editor drafts and tool results stay in memory. The list displays counts from the same project, folder and request data used in Explorer. The URL carries workspace ID, project ID and view so a reload restores project scope without switching to a different project's environments.

On desktop, the workspace uses the available viewport height. Editors, response previews, test lists, and chain steps and results scroll inside their own panels. Narrow layouts stack panels and use page scrolling.

**Add to Chain** uses the same validated request draft as **Send**. The chain editor copies it into a new step, keeps existing steps, and requires an expected status before execution. Step timeouts remain subject to the chain's total timeout. The OpenAPI file picker and drop zone share one import path, and replacing or removing a file cancels any pending import for that file.

Workspace components share semantic Tailwind tokens, compact controls, accessible dropdowns, and redacted code previews. CodeMirror provides JSON editing, Lucide supplies icons, and the bundled Geist fonts are served locally. CSS follows the OS color scheme initially. A small script applies explicit Light or Dark preferences before paint, and the Theme menu persists only the selected mode in browser storage. Switching themes does not rebuild editors or state.

The shared controls provide keyboard-operated menus, in-context notices, compact empty states and native dialogs. Tooltips use a 380 ms delay and render outside scroll containers. Clipboard feedback lasts 1.75 seconds after the write completes, with an independent timer for each control. Only already-redacted output is available to response copy controls.

Request validation rules describe request mutations. Response assertions are explicit expectations checked by the same engine for standalone tests and chain steps. The UI reuses one assertion editor and result display. An explicit opt-in attaches response expectations to the unmodified generated sample without attaching them to mutated requests. The route boundary applies size and JSON Schema policies before the test definition validator compiles schemas with Ajv. Displayed outcomes are redacted.

The Raw response view displays captured text as-is and serializes captured JSON compactly. Exact wire bytes are unavailable through the current redacted response contract.

The Next.js handlers validate and redact data at the web boundary. They pass one transport to the core engine for manual requests, suites, assertions, chains, comparisons and archived reruns. Public execution requires a verified session and scoped edit access. Restricted execution also requires workspace and origin allowlists. PostgreSQL manages admission, per-hop quotas, expiring leases and cancellation across workers. DNS and pinned sockets use a provisioned egress path in production. The exact sandbox origin is development-only. [External execution](EXTERNAL_API_EXECUTION.md)

### Persistent workspace

The Workbench loads secondary tools on demand, windows large Explorer trees and reads scoped execution summaries separately from evidence. The performance guide covers measured timings, query limits, worker polling, operational metrics and reproduction steps. [Workbench performance and scalability](PERFORMANCE.md)

`src/ai` defines the provider contract, OpenAI-compatible transport and bounded structured proposal validation. AI test generation and the Assistant share workspace credentials, compatible models and atomic PostgreSQL usage reservations. The Assistant resolves explicitly attached IDs under the current workspace and project, persists private sanitized turns and uses conversation revisions to guard writes. Reviewed proposals enter the existing request, suite, workflow and AI draft services. The engine and CLI run independently of the provider. [AI test generation](AI_TEST_GENERATION.md) · [AI Testing Assistant](AI_TESTING_ASSISTANT.md)

PostgreSQL records notification events, individual inbox rows and delivery jobs with the originating workspace, monitoring or execution change. The existing execution worker claims deliveries, rechecks permissions and destination policies and records submission outcomes. [Notifications and provider profiles](NOTIFICATIONS_AND_AI_PROVIDERS.md)

Scheduled Testing dispatches due occurrences through the same PostgreSQL queue and worker as CLI and CI. The schedule, occurrence identity, reviewed configuration revision and initiating actor bind outbound authorization for each hop. The worker retains results in existing History under the Scheduled source. [Scheduling policies and deployment](SCHEDULED_TESTING.md)

Monitoring uses the same dispatch, lease, cancellation and outbound authorization paths. A monitor extends a schedule with health expectations. Worker completion persists evidence, a sample, UTC totals and incident changes atomically. The engine stays independent of the persistence layer. [Monitoring policies and deployment](API_HEALTH_MONITORING.md)

CLI and GitHub Actions use a versioned bearer API and PostgreSQL-backed queue. Workers execute encrypted definition snapshots through the same scoped outbound leases and transport. Queue claims are atomic and fenced. A lost running lease becomes an error and requires an explicit new submission. [Automation architecture and deployment](CLI_CI_INTEGRATION.md)

Each account has a default personal workspace. Additional private workspaces have independent IDs, a designated owner and one Owner membership. The access layer checks both the membership and `privateOwnerId`. A database trigger rejects membership writes for other users or roles in private workspaces. A team workspace can have one Owner and multiple Editors and Viewers. `WorkspaceMember` is the many-to-many join between accounts and workspaces and the source of truth for roles. Each project belongs to one workspace. An unassigned legacy project has no workspace and is invisible through ordinary routes.

The sidebar sends the selected workspace ID to the Route Handler. The handler resolves the verified session, and the service resolves the corresponding membership and scopes the Prisma query to the workspace and every parent ID. Authorization comes from those database rows. Mutations and role changes acquire the same workspace row lock, preventing a concurrent role change from racing a resource write. Reads return a scrubbed saved definition without executing it. Switching workspaces creates a fresh editor after confirmation when there is temporary work to discard. [Session and verification flow](AUTHENTICATION.md)

| Permission | Owner | Editor | Viewer |
|---|---|---|---|
| Read shared resources, membership and activity | Yes | Yes | Yes |
| Change resources or execute authorized workspace-scoped requests and tests | Yes | Yes | No |
| Rename or delete the team, manage members and invitations | Yes | No | No |
| Leave the team | No | Yes | Yes |

Authentication establishes who made the call. Authorization checks the selected workspace and project. A missing membership or mismatched parent returns 404. A member lacking edit permission receives 403. External execution applies the current Public or Restricted policy after variable resolution. The unscoped development runner accepts independent drafts for the exact sandbox origin.

```mermaid
flowchart LR
  A[Sidebar or API client] --> B[Check origin and verified session]
  B --> C[Resolve workspace membership from PostgreSQL]
  C --> D{Role allows action?}
  D -- No --> E[Reject access]
  D -- Yes --> F[Apply workspace and full parent predicates]
  F --> G[Read or write scrubbed configuration]
  C --> H[For execution also enforce outbound destination policy]
```

Team owners can send an email invitation or copy a link for the same verified recipient. Both expire after seven days. Only the hash of the random invitation token is stored in PostgreSQL. A URL fragment carries the raw token to the review page, which stages it in a short-lived HttpOnly browser cookie so normal password or Google sign-in and email verification can complete. No request to the review page accepts an invitation. Explicit acceptance locks the workspace and account, checks the current verified address and live token, inserts membership, and consumes the invitation in one transaction. Resending or replacing a link rotates the token. Workspace activity records only actor ID, resource ID and type, action and time. The server pages that history 25 rows at a time.

Members reload the saved library to see each other's changes. Editor drafts and execution results remain in browser memory, and only membership-backed setup is shared. Invitation sending uses the existing per-process rate limiter plus a persisted destination cooldown. A multi-instance deployment would require a shared limiter. Team deletion also removes its activity history.

The verification confirmation page consumes an email-address-bound token through a POST and never issues a workspace session. The original browser checks its own session while it waits, then opens the workspace when that account is verified. Address correction and token consumption serialize on the user row so an old link cannot verify a replacement address or reset its password.

```mermaid
erDiagram
  USER ||--o{ SESSION : authenticates
  USER ||--o{ ACCOUNT_TOKEN : verifies
  USER ||--o{ WORKSPACE_MEMBER : joins
  WORKSPACE ||--o{ WORKSPACE_MEMBER : grants
  WORKSPACE ||--o{ WORKSPACE_INVITATION : issues
  WORKSPACE ||--o{ WORKSPACE_ACTIVITY : records
  USER o|--o{ WORKSPACE_INVITATION : sends
  USER o|--o{ WORKSPACE_ACTIVITY : performs
  WORKSPACE o|--o{ PROJECT : contains
  PROJECT ||--o{ ENVIRONMENT : contains
  USER ||--o{ ENVIRONMENT_SELECTION : selects
  ENVIRONMENT ||--o{ ENVIRONMENT_SELECTION : selected
  PROJECT ||--o{ COLLECTION : groups
  COLLECTION ||--o{ SAVED_REQUEST : contains
  PROJECT ||--o{ TEST_SUITE : groups
  TEST_SUITE ||--o{ TEST_CASE : orders
  PROJECT ||--o{ WORKFLOW : groups
  WORKFLOW ||--o{ WORKFLOW_STEP : orders
  SAVED_REQUEST o|--o{ TEST_CASE : references
  SAVED_REQUEST o|--o{ WORKFLOW_STEP : references
  SAVED_REQUEST ||--o{ REGRESSION_BASELINE : anchors
  PROJECT ||--o{ TEST_RUN : records
  ENVIRONMENT o|--o{ TEST_RUN : configures
  TEST_SUITE o|--o{ TEST_RUN : runs
  WORKFLOW o|--o{ TEST_RUN : runs
  TEST_RUN ||--o{ TEST_RESULT : contains
  TEST_CASE o|--o{ TEST_RESULT : identifies
  WORKFLOW_STEP o|--o{ TEST_RESULT : identifies
```

| Model | Responsibility |
|---|---|
| User | Account with normalized email, display name and an optional salted password hash or Google identity. |
| Session | Hash of an opaque browser token with a seven-day expiration. Sessions cascade when an account is deleted. |
| AccountToken | Single-use verification or password reset hash bound to the intended address, with expiration and one current row per account and purpose. |
| Workspace | Default personal, additional owner-bound private or shared team workspace. The personal workspace ID is deterministic for idempotent provisioning. |
| WorkspaceMember | Unique account/workspace membership with its assigned role. A partial unique index permits one Owner. |
| WorkspaceInvitation | Address-bound single-use token hash, role, inviter, status, expiration and timestamps. |
| WorkspaceActivity | Minimal records of successful workspace, membership and resource changes. |
| Project | Root of a saved-resource subtree inside one workspace. Legacy unassigned projects require explicit development assignment. |
| Collection | Optional, recursively nested folder under one project. A composite parent foreign key ensures parent and child belong to the same project. |
| SavedRequest | Belongs directly to one project and optionally to a folder. Incomplete named requests have null method, URL, timeout and config; complete requests store scalar method, URL and timeout, while JSONB preserves ordered headers and query rows, arbitrary JSON body, and scrubbed Auth metadata. |
| Environment | A project-scoped configuration with versioned JSONB variable entries. Each secret entry contains ciphertext or a missing-value marker. |
| EnvironmentSelection | The selected environment for a user and project. A composite foreign key keeps the selection in the same project. |
| TestSuite | Future grouping and execution history for ordered test cases in a project. |
| TestCase | Future ordered case with a JSONB engine-shaped definition and optional link to a saved request. |
| Workflow | Future project-owned chain with a total timeout. |
| WorkflowStep | Future ordered step. JSONB holds a request template, typed assertions and extraction rules. |
| RegressionBaseline | Future redacted snapshot per request and fingerprint. Response body shape and headers fit JSONB. |
| TestRun | Future history for a project's setup and timestamps, with optional suite, workflow and environment links. |
| TestResult | Future ordered outcome per run, with relational status and duration. JSONB holds response and assertion detail of variable shape. |

UUID keys and foreign keys enforce parentage. Cascades remove team workspace, project and collection subtrees. Deleting an environment clears its selections. Nullable definition links detach on deletion so future run details can retain their context. Future suites, workflows and history inherit membership through their project. They currently have no workspace persistence endpoints.

### Environment resolution

An environment supplies reusable configuration to a request template. Its name is descriptive. Resolved URLs, including workflow-extracted values, pass the outbound destination policy at execution.

PostgreSQL keeps environments relational so project ownership, unique names and user selection can be enforced by foreign keys and indexes. Variables are bounded, versioned JSONB entries because the editor loads and saves the set as a unit. The database retains stable variable IDs, types and enabled flags. Secret fields hold authenticated AES-256-GCM ciphertext bound to the environment and variable IDs. A fresh nonce is used per replacement. Unlike hashing, encryption lets an authorized server recover the credential for the outbound request. The browser reads only a secret's metadata and whether it has a configured value. Duplicates omit ciphertext. [Key configuration and recovery](DATABASE.md#configure-environment-secrets)

```mermaid
flowchart LR
  A[Project, selected environment and request template] --> B[Verified session and workspace role]
  B --> C[Load scoped variable metadata and check revision]
  C --> D[Decrypt enabled secrets on server execution]
  D --> E[Expand placeholders with the independent engine]
  R[Values extracted from earlier successful chain steps] --> E
  E --> F[Validate resolved target and outbound policy]
  F --> G[Execute with redirect following disabled]
  G --> H[Redact and return captured result]
```

The resolver makes one pass. A runtime variable extracted during the current chain shadows an environment variable with the same name without altering the saved environment. An entire JSON placeholder retains the type of a resolved runtime value. Admin-configured Text and Secret values are strings. Missing or disabled references block execution, and an empty Text value stays empty. Secret references work in headers, supported Auth fields and JSON values. They are blocked in URLs and query-based API-key credentials. Secret-designated names keep this restriction inside a chain even if a later step extracts a value of the same name. A comparison baseline includes its template and environment revision, so switching values requires returning to the original configuration or capturing a new baseline. Environment writes use the existing workspace lock, and activity logs record action, actor and environment ID without variable values.

See [database setup and verification](DATABASE.md) for environment variables, migration commands, and the development boundary.

---

## 3. Dependency & Security Boundaries

### 3.1 Core Engine Independence

`src/engine` must remain reusable across the Next.js web application, the local CLI runner, and GitHub Actions workflows. It must **not** directly depend on:

- Next.js request or response objects (`NextRequest`, `NextResponse`)
- React components or hooks
- Browser-specific APIs
- Prisma or PostgreSQL clients
- User authentication or session state
- AI provider SDKs

The engine accepts structured inputs and returns structured results. Runtime-specific capabilities—such as outbound request security policies—are supplied through explicit interfaces or adapters rather than hard-coded web-framework assumptions.

### 3.2 Next.js Backend Route Handlers

Route Handlers under `src/app/api/**` are thin HTTP boundaries responsible for:

- Receiving incoming HTTP requests
- Enforcing authentication and resource authorization
- Performing runtime input validation (e.g., with Zod)
- Delegating work to `src/services/**` or `src/engine/**`
- Returning appropriate HTTP responses

Business logic and direct database orchestration must live in `src/services/**`, not inside Route Handlers.

### 3.3 Application Services

`src/services/**` encapsulates:

- Business workflows and application-level orchestration
- PostgreSQL persistence operations (via Prisma once configured)
- Ownership and project scoping checks
- Coordinating engine execution with persisted test definitions and run history

### 3.4 AI Independence & Guardrails

- **Optional enhancement:** The entire testing engine, rule-based test generator, assertions, chained workflows, regression detector, CLI, and CI/CD integration must work with zero AI provider configuration or API keys.
- **Deterministic pass/fail:** AI never determines whether a test passes or fails.
- **Untrusted output:** AI-generated test definitions must be validated before execution.
- **Evidence-based explanations:** AI failure explanations must distinguish observed execution evidence from hypothesized causes and receive only sanitized context.

### 3.5 Security Boundaries

Architectural placeholders under `src/lib/security/` reserve clean boundaries for:

- **Hosted execution policy** uses `outbound-store.ts` for PostgreSQL admission and cancellation, `outbound-destination.ts` for public DNS and `outbound-transport.ts` for pinned TLS connections and redirect checks. Production deployment requires an independently verified egress firewall. [External execution](EXTERNAL_API_EXECUTION.md)
- **Secret encryption (`encryption.ts`):** Secure storage of saved user API credentials and environment secrets.
- **Secret redaction (`secretRedaction.ts`):** Redacting tokens, keys, and sensitive headers from logs, exported reports, and AI context.
- **Rate limiting (`rateLimiter.ts`):** Protecting backend endpoints and hosted execution resources.
- **Request limits & validation:** Timeouts, payload size limits, concurrency controls, and runtime validation via `src/engine/validators/` and `src/lib/`.
- **Sandbox isolation:** `sandbox/` is strictly for local development verification of the engine and must never be exposed as a production product feature.

---

## 4. Folder Responsibilities

| Folder | Responsibility |
|---|---|
| `src/app` | Next.js application pages, layouts, error/loading boundaries, and backend Route Handlers. |
| `src/engine` | Independent, reusable REST API testing engine (execution, assertions, generation, validation, chaining, regression, reporting). |
| `src/features` | Feature-specific frontend components and supporting UI logic. |
| `src/components` | Shared and reusable frontend components (`ui`, `layout`, `common`, `feedback`). |
| `src/services` | Application business logic, orchestration, and persistence operations. |
| `src/ai` | Optional AI provider integration, prompt templates, testing assistance, and chatbot logic. |
| `src/lib` | Shared utilities, database/auth/env infrastructure, security helpers, and OpenAPI import parsing. |
| `src/hooks` | Reusable React hooks. |
| `src/types` | Shared application-level TypeScript definitions (distinct from engine-internal types). |
| `src/config` | Application configuration and constants. |
| `cli` | Local API testing and GitHub Actions CI/CD CLI runner reusing `src/engine`. |
| `prisma` | PostgreSQL schema, migrations, and seed data. |
| `tests` | Automated unit, integration, and fixture tests for the platform and engine. |
| `sandbox` | Deliberately buggy development-only REST APIs used to verify the engine. |
| `.github/workflows` | GitHub Actions automation workflows. |
| `docs` | Architecture, API reference, and development log documentation. |

---

## 5. Planned vs. Physically Created Structure

### 5.1 Full Planned Folder & File Structure (Target Architecture)

```text
api-testing-studio/
├── src/
│   ├── app/
│   │   ├── (auth)/
│   │   │   ├── layout.tsx
│   │   │   ├── login/page.tsx
│   │   │   └── signup/page.tsx
│   │   ├── (dashboard)/
│   │   │   ├── layout.tsx
│   │   │   ├── dashboard/page.tsx
│   │   │   ├── projects/
│   │   │   │   ├── page.tsx
│   │   │   │   └── [projectId]/page.tsx
│   │   │   ├── collections/[collectionId]/page.tsx
│   │   │   ├── endpoints/[endpointId]/page.tsx
│   │   │   ├── test-suites/
│   │   │   │   ├── page.tsx
│   │   │   │   └── [suiteId]/page.tsx
│   │   │   ├── workflows/
│   │   │   │   ├── page.tsx
│   │   │   │   └── [workflowId]/page.tsx
│   │   │   ├── environments/page.tsx
│   │   │   ├── history/page.tsx
│   │   │   ├── reports/[runId]/page.tsx
│   │   │   ├── regressions/page.tsx
│   │   │   ├── integrations/page.tsx
│   │   │   └── settings/page.tsx
│   │   ├── api/
│   │   │   ├── auth/
│   │   │   ├── projects/ (route.ts, [projectId]/route.ts)
│   │   │   ├── collections/ (route.ts, [collectionId]/route.ts)
│   │   │   ├── endpoints/ (route.ts, [endpointId]/route.ts)
│   │   │   ├── environments/ (route.ts, [environmentId]/route.ts)
│   │   │   ├── test-cases/ (route.ts, [testCaseId]/route.ts)
│   │   │   ├── test-suites/ (route.ts, [suiteId]/route.ts)
│   │   │   ├── workflows/ (route.ts, [workflowId]/route.ts, run/route.ts)
│   │   │   ├── runs/ (route.ts, [runId]/route.ts)
│   │   │   ├── tests/ (run/route.ts, generate/route.ts)
│   │   │   ├── imports/openapi/route.ts
│   │   │   ├── reports/[runId]/export/route.ts
│   │   │   ├── regressions/compare/route.ts
│   │   │   ├── ai/ (suggest, explain, summarize, generate, chat)/route.ts
│   │   │   └── user/profile/route.ts
│   │   ├── page.tsx
│   │   ├── layout.tsx
│   │   ├── globals.css
│   │   ├── loading.tsx
│   │   ├── error.tsx
│   │   └── not-found.tsx
│   ├── engine/ (executor, assertions, runner, generator, validators, chaining, regression, reporters, types, index.ts)
│   ├── features/ (16 feature folders)
│   ├── components/ (ui, layout, common, feedback)
│   ├── services/ (11 *.service.ts files)
│   ├── ai/ (client, 6 AI modules, prompts/)
│   ├── lib/ (db, auth, env, utils, errors, security/*, imports/*)
│   ├── hooks/
│   ├── types/
│   └── config/
├── cli/ (index.ts, commands/{run,validate,init}.ts, configLoader.ts, exitCodes.ts)
├── prisma/ (schema.prisma, migrations/, seed.ts)
├── tests/ (unit/*.test.ts, integration/, fixtures/)
├── sandbox/ (server.ts, routes/{auth,products,orders}.ts, sample-tests/)
├── .github/workflows/ci.yml
├── docs/ (ARCHITECTURE.md, API_REFERENCE.md, DEVELOPMENT_LOG.md)
├── public/
├── PROJECT_CONTEXT.md
├── AGENTS.md
├── README.md
├── Dockerfile
├── docker-compose.yml
├── .dockerignore
├── .env.example
├── .gitignore
├── package.json
├── package-lock.json
├── tsconfig.json
├── next.config.ts
└── vitest.config.mts
```

### 5.2 Current Physically Created Structure

During scaffolding:
- Preserved existing Next.js files untouched: `src/app/page.tsx`, `src/app/layout.tsx`, `src/app/globals.css`, `src/app/favicon.ico`, `public/*`, `package.json`, `package-lock.json`, `tsconfig.json`, `next.config.ts`, `eslint.config.mjs`, `.gitignore`, `README.md`, `PROJECT_CONTEXT.md`.
- Updated `AGENTS.md` with `Project Architecture and File Documentation Rules`.
- Created `.env.example` as a documented placeholder without invented environment variables or credentials.
- Created all placeholder TypeScript files in `src/engine/`, `src/services/`, `src/ai/`, `src/lib/`, `cli/`, `prisma/seed.ts`, and `sandbox/`, each with a file-purpose comment and `export {};`.
- Created `.gitkeep` markers in planned empty directories under `src/app/`, `src/features/`, `src/components/`, `src/ai/prompts/`, `src/hooks/`, `src/types/`, `src/config/`, `prisma/migrations/`, `tests/`, `sandbox/sample-tests/`, and `.github/workflows/`.
- Created `docs/ARCHITECTURE.md`, `docs/API_REFERENCE.md`, and `docs/DEVELOPMENT_LOG.md`.

---

## 6. Purpose of Every Planned Source File

### 6.1 `src/engine/` — Core Testing Engine

- `src/engine/index.ts`: Exposes the public entry points of the independent core API testing engine.
- `src/engine/executor/requestExecutor.ts`: Sends HTTP requests to target APIs and captures their responses for testing.
- `src/engine/executor/requestBuilder.ts`: Constructs HTTP requests using configured URLs, methods, headers, parameters and request bodies.
- `src/engine/executor/responseParser.ts`: Parses raw HTTP responses into structured status, header, body and timing data.
- `src/engine/assertions/assertionEngine.ts`: Evaluates configured assertions against actual API responses to determine test results.
- `src/engine/assertions/statusAssertion.ts`: Compares actual HTTP status codes with expected status codes.
- `src/engine/assertions/bodyAssertion.ts`: Validates response body fields and values against expected test assertions.
- `src/engine/assertions/typeAssertion.ts`: Checks whether response field values match their expected data types.
- `src/engine/assertions/requiredFieldAssertion.ts`: Verifies that required fields are present in API response payloads.
- `src/engine/assertions/schemaAssertion.ts`: Evaluates response payloads against configured JSON Schema definitions.
- `src/engine/assertions/responseTimeAssertion.ts`: Checks whether API request durations remain within configured response time limits.
- `src/engine/runner/testRunner.ts`: Executes an individual test case and returns its structured execution result.
- `src/engine/runner/suiteRunner.ts`: Executes a collection of test cases and combines their execution results.
- `src/engine/generator/testGenerator.ts`: Coordinates rule-based generation of positive and negative test cases from endpoint contracts.
- `src/engine/generator/positiveTests.ts`: Generates valid-input test cases from configured endpoint request definitions.
- `src/engine/generator/missingFieldTests.ts`: Generates negative test cases by omitting required fields from request payloads.
- `src/engine/generator/emptyValueTests.ts`: Generates negative test cases using empty strings, arrays or payloads for input fields.
- `src/engine/generator/invalidTypeTests.ts`: Generates negative test cases by substituting values with mismatched data types.
- `src/engine/generator/invalidFormatTests.ts`: Generates negative test cases with malformed strings for format-constrained fields.
- `src/engine/generator/boundaryTests.ts`: Generates boundary test cases around configured minimum and maximum input constraints.
- `src/engine/generator/authTests.ts`: Generates test cases for missing or invalid API authentication credentials.
- `src/engine/generator/permissionTests.ts`: Generates permission-related test cases using supplied roles, credentials and expectations.
- `src/engine/generator/openApiTests.ts`: Generates structured test cases from imported OpenAPI endpoint and schema definitions.
- `src/engine/validators/schemaValidator.ts`: Validates JSON payloads against JSON Schema rules using the configured schema validator.
- `src/engine/validators/testDefinitionValidator.ts`: Validates structured test case and workflow definitions before execution.
- `src/engine/chaining/workflowRunner.ts`: Executes sequential API workflows and passes extracted variables between dependent steps.
- `src/engine/chaining/variableExtractor.ts`: Extracts values from API responses for use in subsequent workflow steps.
- `src/engine/chaining/variableResolver.ts`: Substitutes environment and workflow variables into request definitions prior to execution.
- `src/engine/regression/regressionDetector.ts`: Identifies newly failing and recovered tests by comparing compatible execution results.
- `src/engine/regression/resultComparator.ts`: Compares response outcomes and assertions between baseline and current test runs.
- `src/engine/reporters/reportGenerator.ts`: Builds structured test run summaries and detailed reports from engine execution results.
- `src/engine/reporters/jsonReporter.ts`: Formats test execution results into structured JSON report output.
- `src/engine/reporters/consoleReporter.ts`: Formats test execution results for readable terminal and CI/CD log output.
- `src/engine/types/request.types.ts`: Defines engine-level TypeScript types for outbound HTTP test requests.
- `src/engine/types/response.types.ts`: Defines engine-level TypeScript types for captured HTTP responses and metadata.
- `src/engine/types/assertion.types.ts`: Defines engine-level TypeScript types for assertion definitions and evaluation outcomes.
- `src/engine/types/test.types.ts`: Defines engine-level TypeScript types for test cases and test suites.
- `src/engine/types/result.types.ts`: Defines engine-level TypeScript types for test execution and run results.
- `src/engine/types/workflow.types.ts`: Defines engine-level TypeScript types for chained workflow steps and variable mappings.

### 6.2 `src/services/` — Application Services

- `src/services/project.service.ts`: Handles project-related application logic and persistence operations.
- `src/services/collection.service.ts`: Handles collection management logic and database operations within projects.
- `src/services/endpoint.service.ts`: Handles endpoint definition logic and persistence operations.
- `src/services/environment.service.ts`: Handles environment configuration and variable persistence operations.
- `src/services/testCase.service.ts`: Handles test case creation, updates and persistence operations.
- `src/services/testSuite.service.ts`: Handles test suite organization and persistence operations.
- `src/services/workflow.service.ts`: Handles chained workflow definition logic and persistence operations.
- `src/services/execution.service.ts`: Orchestrates test and workflow execution between application services and the core engine.
- `src/services/report.service.ts`: Handles report retrieval, formatting and export operations for persisted test runs.
- `src/services/regression.service.ts`: Orchestrates run comparisons and regression detection using persisted execution history.
- `src/services/user.service.ts`: Handles user profile and account-related application operations.

### 6.3 `src/ai/` — Optional AI Assistance

- `src/ai/client.ts`: Provides an optional, fault-tolerant client interface for the configured AI provider.
- `src/ai/testSuggestions.ts`: Uses AI to suggest relevant test scenarios from sanitized endpoint contracts.
- `src/ai/edgeCaseSuggestions.ts`: Uses AI to propose edge-case scenarios beyond rule-based test generation.
- `src/ai/failureExplanation.ts`: Uses AI to explain possible causes of test failures based on sanitized execution evidence.
- `src/ai/reportSummary.ts`: Uses AI to summarize structured test run reports in developer-friendly language.
- `src/ai/naturalLanguageTest.ts`: Converts plain-language testing instructions into candidate test definitions for validation.
- `src/ai/chatbot.ts`: Handles AI-assisted conversations about API testing, test design and execution failures.

### 6.4 `src/lib/` — Shared Infrastructure, Security & Imports

- `src/lib/db.ts`: Manages the shared database client instance for server-side application persistence.
- `src/lib/auth.ts`: Provides server-side authentication and session helpers for protecting application resources.
- `src/lib/env.ts`: Loads and validates runtime environment configuration for the application.
- `src/lib/utils.ts`: Provides shared general-purpose helper utilities used across the application.
- `src/lib/errors.ts`: Defines structured application error types and consistent error-handling helpers.
- `src/lib/security/ssrfProtection.ts`: Applies outbound request security policies to protect hosted API test execution.
- `src/lib/security/encryption.ts`: Handles encryption and decryption of stored user secrets and API credentials.
- `src/lib/security/secretRedaction.ts`: Redacts sensitive tokens, headers and credentials from logs, reports and AI context.
- `src/lib/security/rateLimiter.ts`: Applies request rate limiting to protect backend endpoints and hosted test execution.
- `src/lib/imports/openApiParser.ts`: Parses and normalizes OpenAPI and Swagger specifications for endpoint and schema import.

### 6.5 `cli/` — Local CLI & CI/CD Runner

- `cli/index.ts`: Provides the entry point and command dispatch for the local API testing CLI.
- `cli/commands/run.ts`: Executes configured API tests from the command line using the shared testing engine.
- `cli/commands/validate.ts`: Validates local test definitions and environment configuration before execution.
- `cli/commands/init.ts`: Initializes starter local API test configuration files in a developer repository.
- `cli/configLoader.ts`: Loads and validates local CLI test configuration and environment variable files.
- `cli/exitCodes.ts`: Defines deterministic process exit codes for local CLI execution and CI/CD workflows.

### 6.6 `prisma/`, `sandbox/`, `tests/`, `.github/`, and Root Configuration

- `prisma/seed.ts`: Seeds initial development data into the PostgreSQL database once Prisma is configured.
- `sandbox/server.ts`: Starts the development-only deliberately buggy REST API server for engine verification.
- `sandbox/routes/auth.ts`: Defines development-only authentication routes with intentional edge-case bugs for testing.
- `sandbox/routes/products.ts`: Defines development-only product routes with intentional validation and status bugs for testing.
- `sandbox/routes/orders.ts`: Defines development-only order routes with intentional workflow and error bugs for testing.

*(See Section 8 below for deferred Next.js routes/pages, test suites, Prisma schema, CI workflow, and infrastructure files.)*

---

## 7. Conventions

### 7.1 File-Purpose Commenting Convention

Every manually created source file begins with a short header comment before any imports:

```typescript
/**
 * Purpose: Briefly explains the responsibility
 * of this file in simple English.
 */
```

- Explains the actual responsibility of that specific file in 1–3 simple lines.
- Avoids generic filler or implementation trivia.
- Updated whenever the file's responsibility changes.
- JSON files, lockfiles, and auto-generated files do not receive comments.

### 7.2 Naming & Organization Conventions

- React components: `PascalCase`
- Functions and variables: `camelCase`
- TypeScript engine modules: `camelCase` filenames
- Services: `<name>.service.ts`
- Type definitions: `<name>.types.ts` (keep `src/engine/types/` separate from app-level `src/types/`)
- Unit tests: `<name>.test.ts`
- Next.js route directories: `lowercase` or `kebab-case` (and dynamic `[param]` segments)
- Constants: `UPPER_SNAKE_CASE` where appropriate
- Avoid duplicate modules, excessive barrel files, and premature abstractions.

---

## 8. Deferred Configuration Files & Routes (Documented Now, Implemented Later)

The following planned files were **intentionally omitted** during scaffolding because they require valid framework exports, database/test dependencies, or finalized architectural choices:

### 8.1 Deferred Next.js App Router Files (`src/app/`)

- **Root boundaries:** `src/app/loading.tsx`, `src/app/error.tsx`, `src/app/not-found.tsx` (root loading, error, and 404 UI boundaries).
- **Dashboard group:** `src/app/(dashboard)/layout.tsx`, `src/app/(dashboard)/dashboard/page.tsx`, `src/app/(dashboard)/projects/page.tsx`, `src/app/(dashboard)/projects/[projectId]/page.tsx`, `src/app/(dashboard)/collections/[collectionId]/page.tsx`, `src/app/(dashboard)/endpoints/[endpointId]/page.tsx`, `src/app/(dashboard)/test-suites/page.tsx`, `src/app/(dashboard)/test-suites/[suiteId]/page.tsx`, `src/app/(dashboard)/workflows/page.tsx`, `src/app/(dashboard)/workflows/[workflowId]/page.tsx`, `src/app/(dashboard)/environments/page.tsx`, `src/app/(dashboard)/history/page.tsx`, `src/app/(dashboard)/reports/[runId]/page.tsx`, `src/app/(dashboard)/regressions/page.tsx`, `src/app/(dashboard)/integrations/page.tsx`, `src/app/(dashboard)/settings/page.tsx`.
- **Backend Route Handlers (`src/app/api/`):** See [`API_REFERENCE.md`](./API_REFERENCE.md) for implemented and deferred endpoints.

### 8.2 Deferred CI/CD & Tooling Configs

Vitest configuration is active in `vitest.config.mts`. Unit tests in `tests/unit/` cover the executor, validators, test and suite runners, assertions, generator, chaining, and regression comparison. Integration tests in `tests/integration/` call the actual route handlers with mocked outbound fetch and cover OpenAPI mapping, schema outcomes, sandbox constraints, redirect handling, and redaction. Run `npm test` once or `npm run test:watch` for development. These tests do not require a server or network access.
- `.github/workflows/ci.yml`: Active GitHub Actions CI workflow (deferred until tests and CLI runner are ready).
- `Dockerfile`, `docker-compose.yml`, `.dockerignore`: Containerization files (deferred until database and deployment setup).

---

## 9. Unresolved Architectural Decisions

The following design choices are deliberately left open until their respective implementation phases:

1. **AI Provider & Model:** Gemini or another suitable LLM provider; exact SDK and model selection not finalized.
2. **Hosted Authentication Hardening:** Distributed throttling, provider delivery monitoring and expired-row cleanup are deferred.
3. **Secret Storage Mechanism:** Exact key-management and encryption details for stored user API credentials not finalized.
4. **Historical snapshots:** Finalize response retention, snapshot contents, and authorization before enabling history persistence.
5. **Report Export Formats:** JSON, CSV, and PDF have been discussed; exact initial export set is not locked.
6. **CLI Packaging & Sync Strategy:** Exact CLI command flags, config file format, and optional dashboard result-sync behavior remain to be designed.
7. **Deployment Provider:** Target hosting platform not finalized.
8. **Background Job Queue (Redis / BullMQ):** Will only be introduced if long-running test suites require queued background execution.
