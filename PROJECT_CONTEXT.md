# AI API Testing Studio

**Master Project Context & Final Feature Specification**  
Version 1.0 | 1 December 2026 (IST)  
Status: Integrated Workbench is the primary application at `/`; Phase 4 cutover is in progress. See [Codebase Guide](docs/CODEBASE_GUIDE.md) and [Frontend Integration Plan](docs/FRONTEND_INTEGRATION_PLAN.md) for current route and verification status.

> This is the single reference document for the project. Read it before planning or implementing new features. The final product scope is fixed; implementation will proceed one feature at a time. Do not introduce unrelated features or technologies without discussion.

Future application feature development targets the primary Workbench at `/`. The prior Playground remains available at `/legacy` as an authenticated development reference. The development-only `/design-preview` route retains the approved visual blueprint for current and future screens and uses mock data. The temporary `/workbench` route was removed at cutover.

Hosted CLI and CI execution uses saved definitions, project-scoped credentials and the same network policy as the Workbench. The versioned API and PostgreSQL queue support terminal and GitHub Actions runs. [CLI and CI integration](docs/CLI_CI_INTEGRATION.md)

## 1. Project at a glance

The Workbench supports optional AI-assisted test proposals and source analysis. Reviewed proposals can become ordinary saved suites and run through the deterministic engine independently of AI. [AI test generation](docs/AI_TEST_GENERATION.md)

| Item | Details |
|---|---|
| Working name | AI API Testing Studio |
| Product category | Developer tool / automated REST API testing platform |
| Target users | Software developers, backend developers, full-stack developers and QA engineers |
| Project type | Full-stack software engineering and portfolio project |
| Core functionality | API execution, automated test generation, assertions, regression testing and reporting |
| Additional capabilities | Chained API testing, local CLI runner, GitHub Actions integration and optional AI assistance |
| Primary stack | Next.js, TypeScript, PostgreSQL, Prisma |
| Final name and branding | Not yet decided |

### One-liner

An AI-assisted REST API testing platform that automates test generation, validates API responses, detects regressions and tests complete API workflows locally or through CI/CD.

### Basic project introduction

AI API Testing Studio is a full-stack developer tool designed to help developers test REST APIs systematically. Developers can organize endpoints into collections, configure requests and expected behavior, generate positive and negative test cases, execute test suites and inspect detailed results. The platform supports chained API workflows, local API testing through a CLI and automated testing through GitHub Actions. AI assists with test suggestions, edge cases, failure explanations and testing-related questions, while a deterministic testing engine independently decides whether assertions pass or fail.

### Short project summary

The platform reduces repetitive manual API testing and helps identify unexpected behavior before deployment. Its reusable TypeScript testing engine powers the web application, local CLI and CI/CD workflow. Test history and regression comparison help developers understand how changes affect API behavior. AI enhances the workflow without becoming a dependency for core testing.

### Resume-ready description (target, not a claim of completed work)

An AI-assisted API testing platform featuring a reusable TypeScript testing engine, automated edge-case generation, schema validation, chained API workflows, regression analysis, local CLI execution and GitHub Actions integration.

## 2. Problem statement

An API can work perfectly with normal input and still fail when required fields are missing, input types are incorrect, authentication is invalid or boundary values are encountered. Manually repeating every scenario after each code change is time-consuming and error-prone.

The platform should allow developers to define what correct behavior looks like, automate repeatable tests, inspect actual versus expected responses and detect regressions.

### Example

Target endpoint: `POST /api/users/register`

| Scenario | Expected status (example contract) | Actual status | Result |
|---|---:|---:|---|
| Valid registration | 201 | 201 | PASS |
| Missing email | 400 | 500 | FAIL |
| Invalid email format | 400 | 400 | PASS |
| Empty password | 400 | 201 | FAIL |
| Duplicate email | 409 | 409 | PASS |

These status codes are illustrative, not universal rules. Expected behavior must come from the developer's API contract or reviewed test definitions. The deterministic engine compares expectations with actual results; AI may explain failures afterward but cannot override the result.

## 3. Why this project exists

The project is intended to become a flagship software engineering portfolio project and eventually replace the Weather Dashboard on the developer's resume. Existing experience includes MERN, Next.js, REST APIs, ecommerce, authentication, payment/shipping integrations and deployment through projects such as StyleLoom, WanderBoss, Bold Cave and Sumukh Visuals.

Some larger previous projects were heavily AI-assisted. This project is an opportunity to strengthen actual implementation knowledge rather than merely increase the number of impressive-looking projects.

DevDefense AI is paused, not abandoned. Its reliance on slow or occasionally failing LLM requests highlighted the importance of a useful independent engineering foundation. AI API Testing Studio must remain functional even with AI completely disabled.

Learning goals: TypeScript, HTTP, automated software testing, relational databases and SQL, backend architecture, validation, asynchronous execution, CLI tools, CI/CD, application security, deployment and technical interview defense.

## 4. Final feature scope

All features below are intended for the same final product. There are no separate product levels or reduced MVP feature lists. The development sequence does not change the agreed final scope.

### 4.1 Platform and API management

| Feature | Description |
|---|---|
| Login and signup | Authenticate users and protect their projects and saved data. |
| Dashboard | View projects, recent runs and test summaries. |
| Projects | Organize APIs belonging to different applications. |
| Collections | Group related endpoints, such as Auth, Products and Orders. |
| Endpoint management | Create, edit and organize endpoint definitions with HTTP methods and URLs. |
| Request configuration | Configure headers, query parameters, request bodies and authentication. |
| API authentication | Support common target API authentication such as Bearer tokens and API keys. |
| Environment variables | Reuse URLs, tokens and other values across local, staging and production environments. |
| Secure credentials | Protect saved secrets and avoid exposing them in logs, reports or AI requests. |
| OpenAPI / Swagger import | Import endpoints and relevant schemas from API specifications. |
| Profile and settings | Manage basic user and application settings. |
| Dark / light mode | Provide both themes for the developer interface. |

### 4.2 Core API testing engine

| Feature | Description |
|---|---|
| HTTP request execution | Send configured REST API requests and capture responses. |
| Status code assertions | Compare the actual HTTP status against the expected status. |
| Response body assertions | Check expected fields and values in a response. |
| Data type validation | Validate whether returned values are strings, numbers, booleans, arrays, etc. |
| Required field validation | Verify that required response fields exist. |
| JSON Schema validation | Validate response structure against a defined schema. |
| Response time assertions | Check whether a request completes within the configured time limit. |
| Timeout and error handling | Handle timeouts, network failures, malformed responses and server errors. |
| Test case management | Create, edit, save and execute individual test definitions. |
| Test suites | Group and run multiple tests together. |
| Deterministic pass/fail | Evaluate assertions using code, never an LLM's judgment. |

### 4.3 Automated test generation

The rule-based generator creates structured test cases from configured requests and available schemas. It must operate without an AI key. Developers can review or adjust generated tests and their expected results.

| Feature | Description |
|---|---|
| Positive testing | Generate valid input scenarios. |
| Missing field testing | Remove required fields to check validation. |
| Empty value testing | Test empty strings or bodies where relevant. |
| Invalid type testing | Replace values with incorrect data types. |
| Invalid format testing | Test invalid email or other schema-defined formats. |
| Boundary testing | Test values near configured minimum and maximum constraints. |
| Authentication testing | Test absent or invalid credentials. |
| Permission testing | Test access restrictions using developer-supplied roles/credentials and expectations. |
| OpenAPI-based generation | Use imported schemas and constraints to construct applicable test cases. |

Do not assume every endpoint has the same expected error codes or permissions. Missing contract details require explicit expectations or developer review. Tests that mutate data should run against authorized, suitable environments.

### 4.4 Test results and reporting

| Feature | Description |
|---|---|
| Run summary | Show total tests, passed tests, failed tests and duration. |
| Detailed test results | Show results for each executed test. |
| Request inspector | Display the request sent, with secrets redacted. |
| Response inspector | Display response status, body and relevant metadata. |
| Assertion details | Show exactly which assertion failed and expected versus actual values. |
| Execution history | Persist previous runs and their results. |
| Report export | Download or share results in appropriate formats. JSON, CSV and PDF were discussed; exact initial format set is not locked. |

### 4.5 Regression testing

| Feature | Description |
|---|---|
| Run comparison | Compare compatible previous and current test runs. |
| Regression detection | Identify tests that previously passed but now fail. |
| Fixed test detection | Identify tests that previously failed but now pass. |
| Response change detection | Identify changes that violate defined expectations. |

Compare stable test identities and equivalent test definitions/environments where possible. A changed response is not automatically a regression if the API contract allows that change.

### 4.6 Chained API testing — confirmed

Execute sequential requests in which one response supplies values for later requests.

Example workflow:

1. Login API returns an authentication token.
2. Create Product API uses the token and returns a product ID.
3. Get Product API uses that ID and validates the created product.
4. Delete Product API removes the test product and verifies the response.

Support ordered steps, response-variable extraction, variable substitution and per-step assertions. A simple sequential workflow is the intended scope; no complex visual workflow builder or general-purpose automation engine is required.

### 4.7 Local API testing — confirmed

Developers must be able to test APIs running on their own computers, without deploying those APIs publicly.

A hosted server cannot directly reach a developer's `localhost`. The project will provide a lightweight local CLI runner that executes the same testing engine on the developer's machine.

The CLI should accept test definitions and environment configuration, run the tests and print results. A dashboard-connected desktop agent or background service is not required for the agreed implementation. The exact command interface and result-sync behavior remain to be designed.

### 4.8 GitHub CI/CD integration — confirmed

Allow developers to run API test suites automatically using GitHub Actions, for example after a code push or pull request.

The workflow can start a test API or access an authorized test environment, execute the CLI runner and use its exit status to pass or fail the workflow. Failed tests can block a deployment if the repository's workflow or branch rules are configured accordingly.

The agreed scope is GitHub Actions compatibility and a documented workflow, not a full GitHub App, OAuth integration or custom CI/CD service.

### 4.9 AI assistance — confirmed

| Feature | Description |
|---|---|
| AI test suggestions | Suggest useful tests from endpoint descriptions, schemas and context. |
| AI edge-case suggestions | Identify scenarios that rule-based generation or developers may overlook. |
| AI failure explanations | Explain possible causes based on real requests, responses and failed assertions. |
| AI report summaries | Summarize detailed test reports in developer-friendly language. |
| Natural language test creation | Convert plain-language testing instructions into structured test definitions. |
| Testing-focused AI chatbot | Discuss API testing, failures, test design and available project context. |
| AI-powered API Source Code Import | In a future AI phase, analyze pasted API source code as text and suggest editable request and test configuration. The importer must never execute the pasted code. |

**AI rules:** AI must not decide pass/fail, invent bugs, claim certainty without evidence or execute unvalidated generated definitions. AI must be optional, handle provider failure gracefully and receive only appropriate, sanitized context. The chatbot is part of the testing workflow, not a generic ChatGPT clone.

## 5. Scope boundaries

| Item | Decision |
|---|---|
| Scheduled testing | Shared execution worker, reviewed target revisions and retained History. [Scheduling](docs/SCHEDULED_TESTING.md) |
| API health monitoring | Project monitors, health metrics and incident events on the same worker. [Monitoring](docs/API_HEALTH_MONITORING.md) |
| Load and stress testing | Excluded. Response-time assertions remain included. |
| Mock API server product feature | Excluded. A deliberately buggy development-only API is still needed for engine testing. |
| Postman collection import | Later consideration; not required in the current scope. |
| Team collaboration | Deferred. |
| Billing and subscriptions | Excluded. |
| Separate admin panel | Excluded. |
| Notifications | Optional / not locked; not required for completion. |
| GraphQL, WebSockets and gRPC testing | Excluded; REST APIs only. |

Do not add more major features without explicitly revisiting scope. This is not intended to reproduce every Postman capability or compete with enterprise-scale testing tools.

## 6. Technology stack

### Agreed stack

| Technology | Purpose |
|---|---|
| Next.js (App Router) | Full-stack application framework. |
| React | User interface. |
| TypeScript | Main language across frontend, backend and engine. |
| Tailwind CSS | Interface styling. |
| Next.js Route Handlers | Backend HTTP endpoints; no separate Express backend required. |
| Node.js | Runtime for server-side engine and local CLI. |
| Native fetch | Execute outbound HTTP requests. |
| PostgreSQL | Relational persistence for users, projects, endpoints, tests and runs. |
| Neon | Hosted PostgreSQL for the development workspace. |
| Prisma | Database access, schema and migrations. |
| Zod | Runtime validation of application inputs and structured definitions. |
| Ajv | JSON Schema validation. |
| OpenAPI / Swagger | API specification import and schema-based generation. |
| Vitest | Unit and integration testing of the platform's own code. |
| Docker | Containerization and deployment support. |
| Git and GitHub | Version control. |
| GitHub Actions | Automated checks and CI/CD integration. |
| npm | Package manager. |

### Supporting technologies and open choices

- AI provider: Gemini or another suitable LLM; provider/model not finalized.
- Redis and BullMQ: introduce only if long-running test suites require queued background execution. Not mandatory just for the resume.
- Recharts and Lucide: proposed UI reporting/chart and icon libraries; use if appropriate.
- Platform accounts use Node.js scrypt, Google OpenID Connect, PostgreSQL sessions and Brevo transactional delivery. Secret storage, deployment provider and CLI packaging strategy remain open.

PostgreSQL is chosen because the data is naturally relational and because SQL, joins, foreign keys, indexes, transactions and migrations are important learning goals. TypeScript is chosen to learn type-safe development; use simple types first, and remember that runtime data still needs validation.

## 7. High-level architecture

```text
Next.js Web Dashboard             Local CLI / GitHub Actions
          |                                  |
Next.js Route Handlers                       |
          |                                  |
          +----------> Core Testing Engine <-+
                               |
                  HTTP execution + assertions
                               |
                         Target REST API

Web backend / services ---> PostgreSQL (Prisma)
Test results -----------> Optional AI assistance
```

The web backend manages authentication, projects, saved definitions and execution history. The core engine is independent of Next.js pages, database persistence and AI services. The local CLI and CI/CD should reuse the same core engine rather than duplicate its logic. If queue-based processing becomes necessary, a Node.js worker can execute the same engine.

Core engine responsibilities: request executor, assertion evaluation, schema validation, test runner, rule-based generation, chained execution and structured results. Reporting and regression comparison should consume structured results; exact module boundaries are still to be finalized.

The target API can be written in Node.js, Next.js, Java/Spring Boot, Python/FastAPI/Django, PHP/Laravel, Go, ASP.NET or any other HTTP-capable stack. The platform tests the HTTP contract, not the implementation language.

### Workspace data model

User → WorkspaceMember → Workspace → Project → Collection → SavedRequest is implemented in the Prisma schema. Each user has a private personal workspace. Team workspaces share projects, collections, saved requests and environments through Owner, Editor and Viewer memberships. Each project may hold several named environments. Selections are per user and project. The schema includes future suite, workflow, baseline and run relationships. [Model diagram and permissions](docs/ARCHITECTURE.md#persistent-workspace) · [Neon setup](docs/DATABASE.md)

### Folder structure

Next.js is initialized with `src/app/`. A separate `src/engine/` is the intended core boundary. The detailed folder and file layout is deliberately not finalized yet; create it after reviewing module responsibilities. Avoid creating unnecessary empty directories or prematurely coupling the CLI to Next.js.

## 8. Security and reliability requirements

- Enforce authentication and ownership checks on private resources.
- Validate user inputs, imported specifications and AI-generated definitions at runtime.
- Protect hosted request execution against SSRF, including private/internal addresses, cloud metadata endpoints, unsafe redirects and DNS rebinding. Localhost testing belongs to the authorized local runner, not an unrestricted hosted proxy.
- Implement reasonable request timeouts, response size limits, concurrency limits and rate limits.
- Protect API keys, authentication tokens and sensitive request/response data; redact secrets in logs, exported reports and AI context.
- Execute tests only against APIs the developer is authorized to test; clearly distinguish destructive tests and use safe test environments.
- Treat external responses and AI output as untrusted data.
- Test important engine behavior with automated unit and integration tests and handle errors without crashing the application.

Exact security mechanisms will be designed and verified during implementation; none are currently claimed as implemented.

## 9. Development sequence (one final product)

The following is an implementation order, not a feature-tier system.

1. Understand and build the core request execution and assertion logic using a deliberately buggy local REST API and a terminal-based proof of concept.
2. Add structured test definitions, test suites, rule-based generation, schema validation and OpenAPI support.
3. Design and implement PostgreSQL persistence, project/collection management, test history and regression comparison.
4. Add chained execution and variable handling; implement the reusable local CLI and GitHub Actions workflow support.
5. Build the web interface around working backend functionality and integrate optional AI assistance after the deterministic engine works. The exact order of UI and AI work can be adjusted without changing final scope.
6. Complete security, automated tests, deployment, documentation and end-to-end verification of every agreed feature.

Avoid premature infrastructure. The first proof of concept requires no database, AI API, Redis or dashboard. The buggy sandbox API is for development/testing only and must not be exposed as an unintended production feature.

## 10. UI and product direction

The interface should feel like a professional developer tool: functional layout, readable typography, clear hierarchy, subtle borders, consistent spacing, restrained accents, and meaningful data presentation. Avoid generic neon/gradient-heavy AI SaaS styling, excessive glassmorphism, decorative cards and distracting animations.

The workspace opens on a searchable Projects page with actual collection and request counts. An expandable Explorer opens saved requests, while workspace navigation leads to the API Client, Environments, Chained Testing, OpenAPI Import and team settings. The URL restores the selected workspace, project and tool after reload.

The Playground shares one request toolbar across the Request, Tests and Regression tabs. OpenAPI Import and Chained Testing have dedicated workspaces. Light, Dark and System use the same semantic design tokens. System is the initial preference, and an explicit choice is stored in the browser. Drafts, credentials and results stay in page memory across navigation and theme changes. The workspace constrains response previews, guards against wheel changes to number fields, and hides native numeric arrows.

## 11. Development and Codex rules

- Build → Understand → Test → Explain → Next feature.
- Use AI coding assistance to accelerate work, not replace understanding.
- Use short, targeted Codex prompts with the exact feature/files involved. Avoid repetitive repository-wide audits and unnecessary credit consumption.
- Before implementing an important module, understand its inputs, outputs, execution flow, alternatives and failure modes.
- Prefer straightforward architecture over unnecessary abstractions and technology count.
- Verify actual working behavior before moving forward. Review generated code and be able to explain it in an interview.
- Do not add unrelated features, redesigns or major dependencies without discussion.
- Keep this file updated when decisions change; distinguish planned features from implemented ones.

## 12. Current status and next action

As of 12 December 2026 (IST):

| Item | Status |
|---|---|
| Project direction and final feature scope | Agreed |
| Working project name | AI API Testing Studio |
| Next.js project initialization | Completed |
| TypeScript, App Router, Tailwind and `src/` setup | Selected during setup |
| Cache Components | Disabled for initial development |
| Local development | Next.js Playground and Express sandbox verified together |
| Separate Express backend | Not planned |
| Detailed architecture and folder structure | Documented in [Architecture](docs/ARCHITECTURE.md) |
| Core testing engine | Request execution, assertions, deterministic generation, individual and suite runs, chains, and regression comparison verified |
| Playground | Manual requests, request generation, six response assertion types, OpenAPI prefill, chaining, and regression comparison |
| Automated verification | Vitest unit and route integration checks cover execution, validation, assertion results, generation, chains, OpenAPI, regression, and sandbox policies |
| PostgreSQL persistence | Personal and shared projects, collections and saved requests implemented with Prisma and Neon |
| Collaboration | Team workspace switcher, role-based access, email invitations, member management and paginated activity |
| Environments | Named project configurations, per-user selection, write-only encrypted secrets, and shared `{{variable}}` resolution across testing tools |
| Platform accounts | Password and Google sign-in, cross-browser password-account verification, unverified email correction, password recovery and account settings implemented. Workspace access requires a verified email. See [authentication and authorization](docs/AUTHENTICATION.md). |
| Execution History, Analytics and Reports | Retained request, test, assertion, workflow and regression results feed History and Analytics. The Workbench supports scoped PDF, CSV, JSON and JUnit exports. [Reports and Export](docs/REPORTS_EXPORT.md) |
| External API execution | Implemented behind server opt-in for approved workspaces and public origins. Shared production use requires independently verified egress isolation and deployment-level limits. [External execution](docs/EXTERNAL_API_EXECUTION.md) |
| CLI, CI/CD and AI features | Planned |
| Final UI and branding | Electric Blue prototype approved. The Phase 3 development workbench integrates projects, Explorer, API Client, Tests, Workflows, Regression, OpenAPI, Environments, workspace settings, and Account. |

The execution routes serve the loopback sandbox in development and can reach configured public origins when external execution is enabled. Directly entered request credentials stay in memory. Saved requests retain reusable placeholders and scrub literal credentials. Server-authorized runs can resolve encrypted environment secrets. Account settings have separate Profile, Authentication, Security and Sessions views. OpenAPI supports a subset of schema constraints and requires users to set ambiguous expected statuses. [API limits and supported options](docs/API_REFERENCE.md)

The [frontend integration plan](docs/FRONTEND_INTEGRATION_PLAN.md) records the Phase 2–4 implementation history and verification gates. Its Phase 1–3 matrices describe earlier candidate states; use the current [Codebase Guide](docs/CODEBASE_GUIDE.md) and architecture status for live paths. The Workbench is now primary at `/`; the legacy Playground is development-only at `/legacy`. Integrated tools share scoped draft and environment state.

Run `npm test` for the complete test suite or `npm run test:watch` while developing. Response expectations are set explicitly. A snapshot from the current API does not become a response assertion.

Legacy projects stay unassigned until attached to a personal workspace through the [development ownership utility](docs/DATABASE.md). The testing engine stays independent of account and storage logic.

## 13. Definition of success

The final product is successful when the agreed functionality works end to end, the core engine runs independently of AI, the same engine can execute from the web application and CLI/CI workflow, test results are reproducible against equivalent inputs and environments, and failures are reported clearly.

The developer must also be able to demonstrate the application, explain the architecture and major technical decisions, discuss security and trade-offs, and defend their own code during interviews.

Existing tools already provide many of these capabilities. The objective is practical usefulness, engineering depth and demonstrable understanding, not an unsupported claim of inventing API testing or outperforming established tools.

---

**Scope locked. Build deliberately, one feature at a time.**
