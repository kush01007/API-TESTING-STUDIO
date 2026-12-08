# AI API Testing Studio — Development Log

## Current Status Summary

- **Next.js initialization:** Completed (App Router, React, Tailwind CSS, `src/` structure).
- **TypeScript setup:** Completed (`tsconfig.json` strict mode verified).
- **Development server:** Verified by the developer prior to scaffolding.
- **Project feature scope:** Agreed and locked in [`PROJECT_CONTEXT.md`](../PROJECT_CONTEXT.md).
- **Master project context:** Created in [`PROJECT_CONTEXT.md`](../PROJECT_CONTEXT.md).
- **Personal project guide:** Referenced as `MY_PROJECT_GUIDE.md` in project instructions (not yet present in the repository).
- **Architecture scaffolding:** Completed and verified (`tsc --noEmit`, `eslint`, and `next build` passing with zero errors).
- **Core testing engine:** HTTP execution, assertions, test runners, and rule-based generation implemented.
- **Local API Testing Playground:** Manual requests, test previews, individual runs, and suite results implemented and verified against the Express sandbox.
- **OpenAPI import:** JSON and YAML upload, endpoint selection, and editable request and test-rule prefill implemented.

---

## Milestone Log

### 2026-12-09 — Persistent workspace

- Added Prisma 7, the Neon driver adapter, the PostgreSQL schema and the initial SQL migration. Prisma generation and schema validation work without credentials.
- Added development-only projects, collections and saved requests with scoped actions, request editor navigation, credential-safe payloads and deletion confirmation.
- Added 19 Vitest checks for saved configuration and mocked Prisma routes. Chromium verified the workspace in Light and Dark with mocked persistence, and the reopened request and chain reached the real local sandbox. Migration deployment and restart persistence await a Neon development connection. See [database setup](./DATABASE.md).

### 2026-12-09 — UI polish, response assertions, and engineering checkpoint

- Aligned sidebar navigation and centered the OpenAPI upload area. Consolidated keyboard focus styling and moved the JSON-editor focus outline above its line-number gutter.
- Exposed all six response assertion types for standalone tests and chain steps. Generation uses the configured expectations only on the unmodified sample when opted in. Invalid schemas are rejected before execution.
- Added 22 permanent Vitest checks and `npm run test:watch`. All 43 checks cover the engine and route boundary with deterministic fixtures or mock transport.

### 2026-12-09 — Workspace workflow refinements

- Expanded desktop request and response panes to fit the viewport and kept toolbars available while editors and result lists scroll. Added Steps and Results views to Chained Testing.
- Added a keyboard-accessible file picker and drop zone to OpenAPI Import, with replacement, removal and import feedback.
- Added a request-to-chain handoff that preserves existing steps and requires an expected status. Renamed the browser tab to API Testing Studio and verified that the default registration request returns HTTP 201.

### 2026-12-08 — Workspace redesign

- Grouped Request, Tests and Regression around one toolbar and kept OpenAPI Import and Chained Testing in dedicated workspaces. Updated import to open the populated API Workspace after application.
- Added Light, Dark and System themes with a system-first default, a persisted preference, and shared tokens for both palettes. Added reusable dropdowns, tabs, result badges and code previews.
- Added CodeMirror JSON editors with line numbers, syntax highlighting, formatting and copy controls. Added desktop panel resizing and a selected-step editor for chains. The raw viewer uses the captured redacted payload.
- Verified both palettes and theme persistence in Chromium, alongside keyboard controls, OpenAPI import, registration and authentication suites, all four chain steps, and baseline comparison.

### 2026-12-03 — Pre-database verification and workspace cleanup

- Organized the Playground into five sections with a compact sidebar and header. Navigation keeps the same panels mounted, including generated cases, chain state and trusted baselines. OpenAPI import provides links to review the populated request and test rules.
- Scoped horizontal scrolling to constrained content previews, guarded number inputs against wheel increments and hid native spinner arrows. The final dashboard roadmap retains these checks. The response viewer now displays an empty JSON string as `""` and distinguishes it from an empty HTTP body.
- Added 21 permanent Vitest checks for execution, assertions, generation, suite continuation, workflow variables, regression comparison, OpenAPI mapping and Playground request policies. TypeScript, ESLint and the production build passed.
- Live sandbox verification confirmed HTTP `201` and `500` for valid and missing-email requests, 5 passes and 2 intentional registration failures, 4 passes and 1 intentional authorization failure, and 4 passing chain steps. Unchanged responses matched, and the modified product produced two potentially breaking changes (price type and removed stock) and one non-breaking addition (category).
- Execution stays limited to the local sandbox in development. OpenAPI mapping covers supported constraints and requires review of ambiguous statuses. Drafts and results are temporary, and database integration, platform accounts, CLI/CI and AI remain planned. AI-powered API source-code import remains on the roadmap.

### 2026-12-03 — Regression Testing

- Added bounded, deterministic response comparison with structural, value, status, and timing differences. The Playground keeps a request-bound, redacted baseline until explicitly replaced or cleared.
- Added a switchable regression product fixture on a stable URL. See the [demo and comparison rules](./API_REFERENCE.md#regression-testing).
- Added quick links between Playground tools, compact request controls, and width constraints for nested fieldsets and panels to keep horizontal overflow inside the relevant preview.

### 2026-12-03 — Chained API Testing

- Added ordered workflows with typed JSON substitution, response-body and header extraction, a run-scoped variable store, and stop-on-failure results.
- Added a Playground chain builder and a four-step login, product lookup, order creation, and order retrieval example. The route validates every resolved target against the sandbox origin and returns redacted previews.
- Documented the [workflow contract and limits](./API_REFERENCE.md#chained-testing).

### 2026-12-03 — Authentication and Permission Tests

- Added in-memory Bearer, Basic, and header or query API-key configuration to manual requests and generated tests. Authentication scenarios use explicit expected statuses and separately supplied alternate credentials.
- Added a fake protected orders route in the local sandbox. The intentional authorization bug returns `401` for a viewer whose correct response would be `403`. Added output redaction and documented the sandbox fixtures in the [API reference](./API_REFERENCE.md#protected-sandbox-orders).

### 2026-12-03 — OpenAPI Import

- Added bounded OpenAPI 3.0 and 3.1 validation and internal reference resolution. The importer previews operations and highlights constraints or response statuses that need review.
- Added endpoint selection and prefill for the current request builder and automatic tests. Imported configurations use the existing sandbox-only execution routes.
- Added the [registration specification](../sandbox/registration.openapi.yaml) using the intended contract. Its suite generates 7 tests with 5 passes, 2 expected failures, and 0 execution errors.

### 2026-12-03 — Local API Testing Playground

- Added an editable request builder and response viewer at `/`. The playground supports HTTP methods, URLs, query parameters, headers, JSON bodies, and timeouts.
- Added automatic test generation from top-level JSON fields with explicit expected statuses. Generated cases can be inspected, run individually, or run sequentially as a suite. Results show expected and actual statuses, request and response bodies, assertion failures, and suite totals and duration.
- Scoped displayed responses and test errors to their request or rule settings. Starting a new test run clears the previous run's results while execution is pending.
- Kept the routes development-only and restricted to `http://127.0.0.1:4000`. The server regenerates cases before execution, validates every selected request, and captures redirects without following them.
- Verified the seeded registration suite with 7 tests, 5 passes, 2 expected failures, and 0 execution errors. Missing email returned `500` and empty password returned `201`, against an expected `400` for each. Manual requests, individual execution, validation, TypeScript, ESLint, and the production build were also checked.

### 2026-12-01 — Architecture Scaffolding & Documentation

- Updated `AGENTS.md` with **Project Architecture and File Documentation Rules** while preserving existing Next.js agent rules.
- Created `.env.example` as a documented placeholder without invented environment variables or secrets.
- Created planned directory structure and TypeScript module placeholders (each with a concise file-purpose header comment and `export {};`) across:
  - `src/engine/` (executor, assertions, runner, generator, validators, chaining, regression, reporters, types, and entry point)
  - `src/services/` (application service layer placeholders)
  - `src/ai/` (optional AI assistance placeholders)
  - `src/lib/` (shared infrastructure, security boundaries, and OpenAPI import parser placeholder)
  - `cli/` (local CLI and CI/CD runner placeholders)
  - `prisma/seed.ts` (seed script placeholder)
  - `sandbox/` (development-only deliberately buggy API placeholders)
- Reserved planned empty directories using `.gitkeep` under `src/app/`, `src/features/`, `src/components/`, `src/ai/prompts/`, `src/hooks/`, `src/types/`, `src/config/`, `prisma/migrations/`, `tests/`, `sandbox/sample-tests/`, and `.github/workflows/`.
- Deferred Next.js route/page/layout/boundary placeholders, empty `.test.ts` suites, `prisma/schema.prisma`, `vitest.config.ts`, Docker files, and `.github/workflows/ci.yml` until their respective implementation phases.
- Created [`docs/ARCHITECTURE.md`](./ARCHITECTURE.md), [`docs/API_REFERENCE.md`](./API_REFERENCE.md), and [`docs/DEVELOPMENT_LOG.md`](./DEVELOPMENT_LOG.md).
- Verified TypeScript checking (`npx tsc --noEmit`), linting (`npm run lint`), and production build (`npm run build`).

---

## Local Verification

Run `npm test` for engine and route checks without servers. For a live walkthrough, run `npm run dev` and `npm run sandbox` in separate terminals. Open `http://localhost:3000`, send the seeded request from the **API Workspace** toolbar, then open **Tests** and select **Generate Tests** and **Run All Tests**. See the [Playground API reference](./API_REFERENCE.md#implemented-development-endpoints) for the route contracts.
