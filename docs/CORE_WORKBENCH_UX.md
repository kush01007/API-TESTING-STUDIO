# Core Workbench UX

## Workspace discovery

Projects shows the current workspace. **All projects** searches across authorized workspaces and supports a workspace filter. Recent projects use IDs from the current browser session, matched against the authorized list. Opening a result switches workspace and project together. New projects have an explicit destination. The workspace selector and Projects provide **Create workspace**. A team owner can open **Invite members** directly from Projects.

The default personal workspace retains its ID. Additional private workspaces belong to one owner. Team workspaces support membership and invitations. The server checks the current session and permissions on every operation, including catalog, project overview, batch tab lookup and invitation actions. See [architecture](ARCHITECTURE.md) and [authentication](AUTHENTICATION.md).

## Restoration and updates

PostgreSQL owns the catalog, saved configurations and active environment. The URL identifies the workspace, project and view. A fresh authorization check precedes restoration. The browser stores scoped saved tab IDs, their order and the active saved ID. It also stores layout preferences and collapsed folder IDs. The initial vertical split gives the request 45% and the response 55%. Existing validated layout preferences can supply defaults for a new scope.

The Workbench uses a single batch lookup for up to 50 saved tabs. Switching scope cancels outdated reads. Transient failures preserve retryable references. Project and Explorer changes show pending rows or a projected tree. Copy placeholders are disabled until the server returns the actual IDs and names. Failed mutations remove the preview or restore the original rows. Revision checks protect saved request edits. See [editor lifecycle](REQUEST_EDITOR_LIFECYCLE.md).

The Workbench restores scoped navigation and eligible drafts. Up to ten simple requests per recovery scope can retain a validated method, timeout and a narrow allowlist of example or loopback URLs. Free text, headers, bodies, credentials, environment values and execution evidence stay out of the recovery cache. Save a working draft before reloading when it contains other fields. Account transitions clear recovery data and tab references. Execution target preferences remain scoped to prevent a silent switch to Cloud. See [Recovery and security](SECURITY_REVIEW.md).

## Shared controls

The semantic tokens in `src/app/globals.css` supply Light, Dark and System colors. The Workbench uses neutral charcoal surfaces and reserves color for actions, HTTP methods, syntax and status. The browser theme preference applies before hydration. Keyboard focus remains visible. Numeric inputs retain typing and arrow keys while wheel gestures scroll. The Explorer excludes pending rows from actions and keeps text editing separate from drag and keyboard navigation.

The lower-right toast stack shows up to four distinct messages. Routine success lasts 3.5 seconds, warnings last seven seconds, and errors and Undo last ten seconds. Hover or focus pauses dismissal. Field validation and errors requiring action stay close to the affected control. The shared project prompt distinguishes loading, failed loading, unavailable access, an empty catalog and a missing selection.

## Deployment and checks

Deploy the additive `20261227000000_private_workspaces_password_setup` migration before starting the updated application. Regenerate Prisma Client with `npm run db:generate` and verify migration status. Keep the existing canonical application URL, session, Google and email configuration. Email delivery is required for password setup and emailed invitations. Owners can generate a manual invitation link without a mail provider.

The designated development database reported all 18 migrations current. TypeScript, ESLint, the production build and 295 Vitest tests across 38 files passed. Chromium exercised authentication layouts and signup validation, private workspace isolation, project navigation, team link creation, toast dismissal, Explorer editing and duplication, drag-and-drop, scrolling, resizing, tab restoration and numeric inputs. The checks used desktop and narrow widths with both system color schemes. Disposable fixtures were removed.

The focused smoke script is `tests/live/core-workbench.mjs`. Use an isolated development server at `http://127.0.0.1:32256` with the same development database as the script. Set `STUDIO_NEON_VERIFY_HOST` to the explicitly designated development endpoint, `STUDIO_PLAYWRIGHT_MODULE` to the local Playwright module and `STUDIO_CHROMIUM` to the Chromium executable. Run `node --env-file=.env tests/live/core-workbench.mjs`. Both database URLs must match the designated host and database. The script creates and cleans up only its own fixtures. The smoke check used session fixtures and manual links. Live OAuth consent, mail delivery and a complete recipient onboarding journey remain separate deployment checks.
