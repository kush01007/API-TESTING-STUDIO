# Codebase Guide

This guide describes the current application after the frontend route cutover. Future feature work belongs in the primary Workbench and its feature modules. The legacy interface is a development reference only.

## Routes and entry points

- `src/app/page.tsx` is the primary application at `/`. It runs the shared authenticated workspace bootstrap and renders `Workbench`.
- `src/app/legacy/page.tsx` retains the prior Playground interface at `/legacy`. It is limited to development and uses the same authentication and workspace checks.
- `/design-preview` retains the original, development-only visual blueprint with mock interactions. The former `/workbench` integration route has been removed.
- `src/app/layout.tsx` owns the document shell, fonts, global CSS and initial theme.
- `src/app/api/**/route.ts` contains Next.js HTTP boundaries. Authentication, validation and authorization remain server-side.

## Current source layout

```text
src/
  app/                 Next.js pages, layouts and API routes
  features/
    account/           Account UI, forms and account-flow clients
    playground/        Reused request, assertion, import and result UI/clients
    workbench/         Primary shell, Explorer, editor tabs and request panels
    workspace/         Workspace/project/environment UI, contracts and clients
  engine/              Framework-independent execution and testing rules
  services/            Server-side business logic and database access
  lib/                 Authentication, database, security and shared utilities
  generated/           Prisma Client output; generated, do not hand edit
  components/           Shared component area
  hooks/, types/, config/, ai/  Existing shared/planned module areas
prisma/
  schema.prisma         Database models and relations
  migrations/           Ordered SQL migrations
sandbox/                Local Express APIs used for safe execution tests
tests/
  unit/                 Engine and helper behavior
  integration/          Route, service and feature integration behavior
docs/                   Architecture, API, database and developer guides
```

The legacy page reuses `features/playground`. Some Playground UI modules also remain shared by the Workbench. The preview uses shared presentation controls and retains its own Explorer and stylesheet from the pre-cutover checkpoint. Keep its isolated source during routine cleanup. [Design preview captures and review notes](design-preview/README.md)

## Authentication and workspace authorization

The root page calls `features/workspace/workspace-entry.ts`. That server module checks the session, verified email and pending invitation, loads the user's workspaces, and validates requested workspace/project/view scope. Auth forms and API routes use the shared session and account services in `features/account`, `lib/auth` and `services`. Workspace routes call `services/workspace-access.ts` and related services to verify membership role and resource ownership. Client-provided IDs never replace those checks.

## Request path

```text
Workbench RequestEditor
  -> workspace-request-client / playground-request-client
  -> Next.js route handler
  -> scoped service and authorization
  -> request validator / execution engine / local sandbox
  -> sanitized typed result
  -> request panels and response viewer
```

Manual execution uses `src/app/api/playground/request/route.ts` and the sandbox policy. The core request builder, executor, response parser and validators live under `src/engine`; they do not depend on Next.js or Prisma. Test generation and assertions use the same engine contracts. Chained workflows use `engine/chaining`; regression comparison uses `engine/regression`.

## Persistence and Explorer

`src/services/project.service.ts`, `collection.service.ts` and `endpoint.service.ts` own database operations through the server-only Prisma client in `src/lib/db.ts`. The workspace APIs provide scoped HTTP boundaries. Prisma stores projects, recursive collections and saved requests; a request may be at project root or in a folder, and an incomplete request may have no configuration yet.

Explorer creation is optimistic in `features/workbench/workbench.tsx` and reconciles with the authorized API response. Move, copy and delete share `services/explorer-operations.service.ts` through `app/api/workspace/explorer-operations/route.ts`. Moves retain IDs; copies create new IDs; recursive copies include descendants. The service validates project scope, role, destination, name conflicts and folder cycles transactionally.

## Tabs, drafts and Auto Save

`features/workbench/request-tabs.ts` defines independent request snapshots. The Workbench keeps drafts, responses and test evidence in React memory. Only saved request IDs, tab order and active saved ID are used to restore tabs; the server reloads authoritative request data. Sensitive fields, draft bodies and results are not stored in browser storage.

`features/workbench/auto-save.ts` implements After Delay (1,000 ms default), On Focus Change, On Window Change and Off. Saves use the saved revision and scoped request identity. Manual Save, Save All and Ctrl+S remain available. The request editor and panels are in `request-editor.tsx` and `request-panels.tsx`.

## Testing, workflows, import and environments

- Request, test, regression and workflow interfaces are assembled by `workbench.tsx` and `request-tools.tsx`; reused UI and clients remain in `features/playground`.
- Deterministic generation and six assertion types are under `engine/generator` and `engine/assertions`.
- Workflow extraction, substitution and execution are under `engine/chaining`.
- Regression comparison is under `engine/regression`.
- OpenAPI validation and mapping feed the import UI in `features/playground/openapi-import.tsx` and `app/api/imports/openapi/route.ts`.
- Environment public metadata and encrypted secrets are handled by `features/workspace/environment-*.ts(x)`, the environment API/service, and `lib/security/environment-secrets.ts`.

## Adding future features

Add new UI and client state inside a focused `src/features/<feature>` module and connect it through the primary Workbench. Put HTTP boundaries in `src/app/api`, authorization and persistence in server-side services, and reusable deterministic behavior in `src/engine` when it can remain framework-independent. Shared presentation belongs in `src/components` only when multiple features genuinely use it. Do not add future features to the legacy or retained design prototype.

## Developer commands

- `npm run dev` — start the Next.js development application.
- `npm run legacy` is not defined; open `/legacy` on the development server.
- `npm run sandbox` — start the local Express fixtures in a separate terminal.
- `npm test -- --configLoader runner` — run Vitest on Windows.
- `npm run lint` and `npm exec tsc -- --noEmit` — lint and type-check.
- `npm run build` — generate Prisma Client and build production output.
- `npm run db:status` — inspect migration status.
- `npm run db:migrate` — deploy pending migrations to the configured database.
- `npm run db:studio` — open Prisma Studio.

Do not run migration commands against production unless the target is explicitly verified and authorized.
