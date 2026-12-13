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

### 2026-12-13 — Original design preview restored

- Restored `/design-preview` and its prototype from checkpoint `d041196`, immediately before Phase 4 removed it. Retained the checkpoint Explorer and stylesheet inside the preview so the approved current and future screens remain a development-only visual blueprint. Interactions use local fixtures. Preserve the preview during routine cleanup. [Design preview notes](design-preview/README.md)

### 2026-12-13 — Phase 4 route cutover checkpoint

- Made the authenticated Workbench the primary page at `/`. Preserved the previous Playground as `/legacy`, guarded by development mode and the existing verified-session/workspace bootstrap. Removed the temporary `/workbench` and `/design-preview` routes and updated authentication return paths to the primary route.
- Removed isolated `src/features/design-preview` modules after confirming no importers outside the prototype. Kept historical captures and review notes under `docs/design-preview`, and preserved all shared Playground and Workbench components.
- The pre-cleanup stash attempt failed because Git could not write its index. An owner-authored checkpoint, `d041196` (Dec 13, 2026), then appeared in the branch reflog and contains the accumulated integration baseline. No commit or push was created by this task.
- Added [CODEBASE_GUIDE.md](CODEBASE_GUIDE.md) and updated route/ownership guidance. The developer reported seven migrations up to date; no migration was applied. Live project identity verification and deletion of the specifically named disposable project remain pending.
- Development and production route probes passed. Production returns login for signed-out `/`, 404 for `/legacy`, and redirects both temporary paths to `/`. The suite passed 176 tests across 23 files; TypeScript, ESLint and production build passed. The live project ownership/persistence verification and disposable-record cleanup remain blocked by the direct Prisma runtime query failure. Phase 4 remains in progress.

### 2026-12-13 — Integration stabilization checkpoint

- Added horizontal editor-tab reordering in the integrated workbench. It reorders the existing tab snapshots in memory, preserving each request's draft, response, dirty state, and pending saves; no database operation is issued. Added a focused regression test for snapshot identity and state preservation.
- The available live Explorer evidence from the preceding verification includes creation and recursive duplication in the specifically named disposable project. The requested move/paste, drag-and-drop, multi-selection, reload, cross-project, and live role checks were not completed in Chromium during this checkpoint. Cleanup of `Explorer Verification 20261213-01` is also pending.
- `npm run db:status` resolved to the configured Neon endpoint and `neondb`, then failed with an empty Prisma schema-engine error. The branch is the user-designated development branch named `production`; migration status and disposable-project ownership could not be confirmed through Prisma. Do not infer migration health from the application-level writes.
- The focused tab and Explorer regression tests passed (19 tests). The final suite passed all 175 tests across 23 files; TypeScript, ESLint and the production build passed. Browser interaction and Neon status/cleanup gates remain incomplete, so cutover readiness is not established.

### 2026-12-12 — Frontend integration Phase 3 checkpoint

- Integrated Tests and response assertions, Workflows, Regression, OpenAPI Import, Environments, workspace management and Account at `/workbench`. Reused existing controllers and routes. Tests and regression evidence stay scoped to individual open request instances. OpenAPI opens an independent draft, and workflows stay scoped to the current project.
- Chromium exercised the real sandbox through an isolated workbench copy. Registration showed the intentional failures, six assertion kinds passed, chains extracted masked variables and stopped after a failure, and regression comparisons detected changes while preserving the baseline. JSON and YAML import, secret replacement UI, workspace settings, account profile and draft retention were verified with disposable local fixtures. Google OAuth and account security used mocked-provider and database tests.
- Vitest passed 157 tests, four above the Phase 2 baseline. TypeScript, ESLint and the production build passed. A production smoke test returned 404 for both development routes and kept sign-in on the legacy root. Automatic approval review rejected the live Neon write walkthrough because the target could not be verified. A designated disposable branch is required for the remaining durable browser checks. Phase 4 and cutover await approval. [Frontend integration plan](./FRONTEND_INTEGRATION_PLAN.md)

### 2026-12-12 — Frontend integration Phase 2 checkpoint

- Connected the development-only `/workbench` to the verified app session, workspace and project catalog, real Explorer operations, independent request drafts, the local sandbox, and project environments. Shared request validation and persistence with the legacy app. The root continues to serve the legacy UI, and deferred tools keep their scoped legacy destinations.
- Live Chromium with disposable Neon users and workspaces verified the authentication and verification redirects, access roles and tenant boundaries, project/folder/request persistence and deletes, request duplication, Ctrl+S, tab isolation, Save and Close, workspace-switch and refresh protection, and reload from saved data. Membership removal cleared the previously open protected editor. The real local sandbox returned HTTP 200 and 404 and produced a distinct network error after the test sandbox stopped. Chromium verified environment substitution, visible masking and safe metadata. A scoped database read confirmed that the disposable environment secret was encrypted at rest. Disposable database records and test processes were removed after verification.
- Visually checked the Electric Blue workbench at desktop and mobile widths in Light, Dark and System. Verified tap access to the mobile Explorer, keyboard resizing across reload, and Undo for hiding the Explorer. Checked all scoped legacy destinations and Account in Chromium. Vitest passed 153 tests including six new cases. TypeScript, ESLint and the production build passed. The production smoke test returned 404 on both development routes and kept the legacy root's sign-in redirect. [Frontend integration plan](./FRONTEND_INTEGRATION_PLAN.md)

### 2026-12-12 — Frontend integration Phase 1 audit

- Audited 110 existing capabilities against the approved Electric Blue preview and recorded their source paths, integration work, security boundaries and verification criteria. The workbench plan retains the existing request library, execution contracts, account flows and data services.
- All 147 Vitest tests passed across 20 files using `npm.cmd test -- --configLoader runner`. The default loader hit a Windows sandbox filesystem denial. Read-only Chromium checks covered the signed-out application entry and account/link pages plus the approved preview. Authenticated persistence and real provider checks remain separate acceptance gates.
- Completed the documentation checkpoint. The legacy application remains active, and Phase 2 is pending explicit approval. [Frontend integration plan](./FRONTEND_INTEGRATION_PLAN.md)

### 2026-12-11 — Workspace navigation and interaction design

- Added a searchable Projects landing page and an expandable Explorer with contextual resource actions. The URL restores the selected workspace, project and view so reload preserves the expected environment scope.
- Simplified the request toolbar, kept editor state mounted across tools, and introduced shared tooltips, temporary clipboard feedback, dialogs and actionable empty states. The mobile navigation collapses to leave space for the editor.
- Verified the redesigned workspace in Chromium with isolated account and workspace fixtures. The live sandbox returned HTTP 200 for the manual request, 5 passes and 2 intentional failures for the imported registration suite, and 4 passing chain steps. Regression comparison detected the changed type, removed field and added field. Vitest passed all 147 tests. TypeScript, ESLint and the production build passed. [Before-and-after browser captures](./ui-review/README.md)

### 2026-12-11 — Project environments and Account Settings

- Added named project environments, per-account selection, variable editing, credential-safe duplication and workspace activity records. The migration preserves existing environment JSON and enforces project scope on selections.
- Reused the engine's single-pass resolver for manual requests, generated tests, response assertions, chains and regression. Workflow runtime values take precedence inside the current run. Saved request templates keep their placeholders, and sandbox policy checks the resolved URL before sending.
- Added write-only AES-256-GCM secrets with server-side key configuration. Environment selectors and previews show missing, disabled and secret references. [Configuration](./DATABASE.md#configure-environment-secrets) · [Route contract](./API_REFERENCE.md#project-environments)
- Replaced the long Account Settings form with separate Profile, Authentication, Security and Sessions sections and responsive navigation.
- Verified the migration in an isolated PostgreSQL schema, applied it to the designated Neon development branch, and confirmed migration status. Chromium confirmed encrypted storage, template reuse, user-specific selections, Owner/Editor/Viewer restrictions, sandbox execution and persistence across a restart. The settings checks covered Light, Dark and System, desktop and mobile layouts, draft protection, profile editing, password changes and revoking sessions across browsers.
- Vitest passed all 143 tests, including 15 added tests. TypeScript, ESLint, Prisma validation and the production build passed. The browser used disposable accounts and a test-only encryption key.

### 2026-12-11 — Collaborative workspaces and UI standards

- Added private personal workspaces and shared team workspaces with Owner, Editor and Viewer roles. Membership scopes project, collection and saved request access, and the sandbox checks workspace execution permission on each run.
- Added a workspace switcher with draft protection, settings, member administration, Brevo invitations and paginated activity. Invitations use expiring hashed tokens and require a matching verified account and explicit acceptance.
- Migrated existing owned projects into personal workspaces and retained unassigned projects. Checked the migration against real PostgreSQL in a temporary schema before applying it to the designated Neon development branch.
- Verified Owner, Editor and Viewer access in separate Chromium contexts with disposable Neon accounts and mocked Brevo delivery. Confirmed immediate role changes and removal, draft protection, OpenAPI import, the registration suite, the four-step workflow and regression differences. Sessions and saved workspaces survived a Next.js restart. Vitest passed 128 tests, including 10 collaboration tests. TypeScript, ESLint, Prisma validation, migration status and the production build passed.
- Recorded durable developer-tool UI guidelines in `AGENTS.md`, including browser review of actual desktop and mobile interfaces across themes. [Roles, diagrams and security boundaries](./ARCHITECTURE.md#persistent-workspace) · [Collaboration APIs](./API_REFERENCE.md#team-administration-and-invitations)

### 2026-12-10 — Cross-browser verification and account UI polish

- Added a dedicated, non-consuming confirmation page and four-second session polling on the verification waiting page. A signed-out password account confirms with its existing password, and confirmation never creates a session in the second browser.
- Applied the additive email-token binding migration to Neon. Unverified, Google-unlinked password accounts can correct a mistyped address after confirming their password. Correction invalidates earlier verification and reset links.
- Polished account forms, the workspace account dropdown, settings, and transactional email templates. Added confirmation for signing out every session.
- Chromium with a local email stub and disposable Neon accounts verified the cross-browser handoff, expired and replaced links, session expiration, verified login, settings, password recovery and both themes. Inbox delivery and a separate physical device require a live test from a reachable application origin.

### 2026-12-10 — Google sign-in, email verification and recovery

- Added Google OpenID Connect with `openid-client`, state, PKCE, nonce and signature verification, and password-confirmed linking in account settings. Kept the existing database-backed sessions.
- Added Brevo transactional templates, verified-email workspace authorization, single-use verification and reset links, password changes, name settings and all-session logout. Applied the additive migration to the Neon development branch without marking any existing address verified.
- The full Vitest suite reached 100 passing tests. Chromium with disposable Neon records and a local Brevo stub verified both themes, verification and resend, expired and reused links, workspace and sandbox access, profile and password changes, password reset and all-session logout.
- The real local Google start returned HTTP 200 and Google redirected to its sign-in page with HTTP 302. Local cancellation handling returned HTTP 303. Completing Google consent and delivering a real Brevo email require the manual provider checks. [Setup and verification](AUTHENTICATION.md#provider-setup-and-manual-verification)

### 2026-12-10 — Platform accounts and workspace ownership

- Added signup, login and logout with Node.js scrypt, PostgreSQL-backed sessions and an account menu. Kept the shared Light, Dark and System theme control and restored the JSON editor's normal caret blink.
- Added an incremental Prisma migration and an explicitly invoked development utility for reviewing and assigning selected ownerless projects. New projects belong to the signed-in user. All nested workspace operations check the owner and the supplied parent IDs.
- Added Vitest checks for credential validation, session lifecycle, CSRF, rate limiting and resource isolation. Sandbox routes require sign-in and retain their existing development, origin and redirect controls. [Authentication and security](AUTHENTICATION.md) · [Migration and ownership commands](DATABASE.md)
- Applied the incremental migration to the configured Neon development branch. Chromium and Neon checks verified two isolated accounts, saved request persistence across refresh, blocked cross-account access, logout revocation and manual sandbox execution. The ownership utility preview and exact assignment were verified with a disposable project.
- A fresh temporary Next.js process confirmed session and workspace persistence across restart and rejected an expired cookie. OpenAPI import generated seven registration tests with five passes and two intentional failures. The sandbox chain passed all four steps, and regression comparison reported two breaking changes and one added field. The complete Vitest suite reached 79 passing tests.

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

Run `npm test` for engine and mocked route checks without servers. For a live walkthrough, configure and migrate the database, then run `npm run dev` and `npm run sandbox` in separate terminals. Open `http://localhost:3000` and sign in. Open **API Client** from the sidebar, send the sample request, then open **Tests** and select **Generate Tests** and **Run All Tests**. [Playground API reference](./API_REFERENCE.md#implemented-development-endpoints)
