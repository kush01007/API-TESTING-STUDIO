# AI API Testing Studio — System Architecture

> **Status:** Architecture scaffolding complete; application features and core engine implementation are **planned / pending**.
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
| Core testing engine (`src/engine`) | **Planned** | Placeholder files only; no execution or assertion logic yet. |
| Application services & PostgreSQL/Prisma | **Planned** | Service placeholders created; schema and database setup deferred. |
| Web UI pages & Route Handlers (`src/app`) | **Planned** | Route directories reserved; Next.js route/page files deferred. |
| AI assistance (`src/ai`) | **Planned** | Optional enhancement placeholders only; provider not finalized. |
| Local CLI & GitHub Actions (`cli`, `.github/workflows`) | **Planned** | CLI placeholders created; workflow YAML deferred. |
| Automated tests (`tests`) & Vitest config | **Planned** | Test directories reserved; test suites and Vitest setup deferred. |
| Development sandbox API (`sandbox`) | **Planned** | Placeholder files created; deliberately buggy API pending next step. |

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

- **SSRF protection (`ssrfProtection.ts`):** Hosted web execution must block private/internal IP ranges, cloud metadata endpoints, unsafe redirects, and DNS rebinding risks. Local CLI execution targets developer-owned `localhost` APIs under a separate local policy and must never become an SSRF bypass in hosted execution.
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
└── vitest.config.ts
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
- **Auth group:** `src/app/(auth)/layout.tsx`, `src/app/(auth)/login/page.tsx`, `src/app/(auth)/signup/page.tsx`.
- **Dashboard group:** `src/app/(dashboard)/layout.tsx`, `src/app/(dashboard)/dashboard/page.tsx`, `src/app/(dashboard)/projects/page.tsx`, `src/app/(dashboard)/projects/[projectId]/page.tsx`, `src/app/(dashboard)/collections/[collectionId]/page.tsx`, `src/app/(dashboard)/endpoints/[endpointId]/page.tsx`, `src/app/(dashboard)/test-suites/page.tsx`, `src/app/(dashboard)/test-suites/[suiteId]/page.tsx`, `src/app/(dashboard)/workflows/page.tsx`, `src/app/(dashboard)/workflows/[workflowId]/page.tsx`, `src/app/(dashboard)/environments/page.tsx`, `src/app/(dashboard)/history/page.tsx`, `src/app/(dashboard)/reports/[runId]/page.tsx`, `src/app/(dashboard)/regressions/page.tsx`, `src/app/(dashboard)/integrations/page.tsx`, `src/app/(dashboard)/settings/page.tsx`.
- **Backend Route Handlers (`src/app/api/`):** See [`API_REFERENCE.md`](./API_REFERENCE.md) for the complete list of deferred `route.ts` endpoints (including provider-specific `src/app/api/auth/*` routes).

### 8.2 Deferred Tests, Database, CI/CD & Tooling Configs

- `tests/unit/executor.test.ts`: Unit tests for HTTP request builder, executor, and response parser.
- `tests/unit/assertions.test.ts`: Unit tests for status, body, type, required field, schema, and response-time assertions.
- `tests/unit/generator.test.ts`: Unit tests for rule-based positive, negative, boundary, auth, permission, and OpenAPI test generation.
- `tests/unit/chaining.test.ts`: Unit tests for sequential workflow execution, variable extraction, and substitution.
- `tests/unit/regression.test.ts`: Unit tests for run comparison and regression/recovery detection.
- `vitest.config.ts`: Vitest test runner configuration (deferred until Vitest is installed).
- `prisma/schema.prisma` & `prisma/migrations/*`: PostgreSQL relational schema and generated migrations (deferred until persistence phase).
- `.github/workflows/ci.yml`: Active GitHub Actions CI workflow (deferred until tests and CLI runner are ready).
- `Dockerfile`, `docker-compose.yml`, `.dockerignore`: Containerization files (deferred until database and deployment setup).

---

## 9. Unresolved Architectural Decisions

The following design choices are deliberately left open until their respective implementation phases:

1. **AI Provider & Model:** Gemini or another suitable LLM provider; exact SDK and model selection not finalized.
2. **Authentication Library & Routes:** Exact auth strategy/library and provider-specific routes under `src/app/api/auth/` not finalized.
3. **Secret Storage Mechanism:** Exact key-management and encryption details for stored user API credentials not finalized.
4. **Database Schema & Snapshots:** Exact Prisma models, indexes, cascade rules, and test-definition snapshotting strategy for historical runs not finalized.
5. **Report Export Formats:** JSON, CSV, and PDF have been discussed; exact initial export set is not locked.
6. **CLI Packaging & Sync Strategy:** Exact CLI command flags, config file format, and optional dashboard result-sync behavior remain to be designed.
7. **Deployment Provider:** Target hosting platform not finalized.
8. **Background Job Queue (Redis / BullMQ):** Will only be introduced if long-running test suites require queued background execution.
