# Phase 4 recovery and product review

## Environments and Management

Workbench uses the approved page heading, environment explorer, selection markers, action menus, variable table, settings groups, pane headings and aligned forms. Both screens use the original pane, table and navigation declarations already in Workbench CSS. At narrow widths the two panes stack at the top of the page, and the variable table keeps its horizontal scrolling inside the pane.

- Environments uses the existing scoped catalog, saved revision checks and validators. It supports creating, renaming, duplicating, deleting, selecting and clearing an active environment. The editor keeps unsaved changes in memory, confirms discards, and shows save and error feedback. Project and workspace changes wait for a pending environment save. Stored secrets show a mask and accept replacements through password inputs. Environment and variable duplication require new secret values.
- Manage opens General directly for personal and team workspaces. Personal workspaces show their details and omit team membership, invitations and activity. Teams retain role-gated settings and activity. The Account group uses the existing profile, authentication, password and session actions. Preferences uses the existing Auto Save and theme controls.
- Request URL templates show the shared resolved URL preview, including its validation and redaction. The request, test, regression and workflow execution boundaries continue using the same project and environment scope.

### Differences from the prototype

- The selected editor is separate from the active environment used for execution. The Workbench includes an explicit Clear active action, real loading/error states and a write-only secret placeholder. It prompts before abandoning a dirty variable editor. Renaming and duplication use the same validated dialog as the rest of Workbench.
- Team tables contain actual membership, role, pending expiry and activity data. Invitation controls appear for Owners. Personal General is read-only because the application offers team renaming. Sessions offers the existing current and all-session sign-out actions. A session/device inventory is unavailable.
- Manage includes Editor and Appearance preferences. The extra navigation links fit in the narrow settings pane without a second scrollbar. Google linking is conditional on the existing account and provider configuration.

## Platform review

Reviewed the approved screens, the legacy request and settings controls, the integration matrix and the current Workbench. Chromium coverage is broken out below by observed behavior. Code inspection also covered where the toolbar and scope selectors hand off to request, test, regression, workflow and import controllers.

| Classification | Finding and disposition |
| --- | --- |
| Essential missing functionality | Durable test suites, workflow definitions and regression baselines are still needed for repeatable runs across sessions. Their existing unavailable controls remain unavailable. Bulk OpenAPI persistence and reliable execution cancellation need separate persistence and execution contracts. |
| Confirmed bugs | Manage in a personal workspace previously ended at a team-only empty state, and a personal settings URL did not restore Manage. Both entry paths now open General. Environment URL feedback existed in Legacy and was missing in Workbench. Workbench now uses the shared safe preview. Narrow Environment and Management grids now avoid distributing unused height between their panes. |
| Small usability improvements | A configured secret has a visible mask and a clear replacement affordance. Users can clear the active environment from its management screen. Member search, explicit save/discard, loading feedback and the workspace-name dirty indicator reduce ambiguity. The inspector fixture now keeps already-expanded evidence open, and the Explorer fixture uses the explicit root action for root creation. |
| Future feature recommendations | Offer an account session inventory with per-device revocation. Improve Variables utility coverage beyond the base URL summary. Consider common presentation for workspace lists and menus after equivalent accessibility and focus behavior are specified. Keep execution progress and cancellation tied to what the server can guarantee. |
| Unnecessary or low-priority additions | Replacing CodeMirror, the shared menu controls, or the testing engine would add migration work without addressing an observed defect. Prototype analytics and simulated advanced controls have no place in the live settings UI. |

## Verification

- **Live Neon and Chromium.** Both local connection URLs matched the explicitly authorized endpoint and database. Chromium used seeded disposable sessions and projects. Verified environment creation, rename, duplicate, delete, selection after reload, masked replacement editing, dirty indicators, cancelling a discard and confirming Discard. A scoped database read confirmed the fixture secret was stored in the encrypted entry and omitted as plaintext. Real sandbox Send and Regression ran through the Workbench UI. The Tests and Workflows execution routes were exercised from the authenticated Chromium context with the same environment headers and template URL.
- **Management.** Live Chromium verified direct personal Manage and reload, team General rename, profile update, sign-in-method display, password validation and change, membership search, Editor role assignment, member removal, seeded invitation cancellation, activity and Viewer restrictions. A direct Viewer environment write returned 403. The second disposable browser session was rejected after signing out all sessions. Each live run deleted and checked for absence of only the UUIDs it created. No migrations were applied.
- **Visual comparison.** The live browser captured 40 loaded Workbench and Design Preview states at 1366 × 900 and 390 × 844 in Light and Dark through System. The compared screens were populated and empty Environments, Workspace General, Members and empty Invitations. Pane background, border color and radius matched for the paired states. No page-level horizontal overflow was measured. A Chromium wheel interaction scrolled the narrow variable table while the page stayed in place. Clearing and reselecting the active environment also worked at that width. Artifacts are in the local Temp directory under `api-studio-phase-four`, including `presentation.json`.
- **Wider interactive review.** The fixture-based request lifecycle walkthrough covered navigation during Auto Save, a moved request preserving its revision, late reads after a move, rollback with a late response, saved-tab restore/retry, nested creation and duplicate destinations, drag-and-drop, range/toggle selection, clipboard operations, tab order, and cancelling or discarding a dirty tab. It also verified folder renaming with outside click, Tab, Escape, and blank or unchanged Enter. The preview and functional tool walkthrough ran at 1366 × 900 and 390 × 844 in Light and Dark. It exercised test generation and running, captured response inspection, the assertion editor tab, regression capture and compare, saved-request selection for workflows, and OpenAPI parsing/operation selection availability.
- **Automated validation.** TypeScript and repository ESLint passed. Vitest passed 201 tests across 25 files. The single production build passed. A production server returned 404 for `/design-preview`, `/legacy`, `/workbench` and the sampled request, test-run and workflow-run execution APIs. Signed-out `/` redirected to `/login`. The final narrow spacing adjustment was checked separately in the development browser after the build compiled.

## Remaining limitations

Live provider delivery, Google consent, invitation acceptance/resend, current-session-only sign-out and a complete live Editor-role journey were outside the exercised paths. The test fixture covers invitation cancellation using an already pending record. Account provider code and its automated coverage remain in place.

The walkthroughs cover representative platform journeys rather than every control and input combination. Touch and assistive technology beyond keyboard interaction, every CodeMirror operation, every assertion type in the live browser, and exhaustive failure and concurrency combinations remain unverified. Test and workflow route execution and the fixture UI results are separate evidence. Production smoke checks used signed-out route access.

To repeat the live walkthrough, use the local development server on port 3000 and the sandbox on port 4000. Set `STUDIO_NEON_VERIFY_HOST` to the authorized development endpoint and run `node --env-file=.env --import tsx tests/live/phase-four.mjs`. The script checks the exact database target before seeding. Use `STUDIO_PLAYWRIGHT_MODULE` and `STUDIO_CHROMIUM` when Chromium is installed outside the project.

## Changed files

Added `src/features/workbench/management-view.tsx`, `src/features/workbench/page-heading.tsx`, `tests/live/phase-four.mjs` and this report.

Updated `src/app/page.tsx`, `src/features/workbench/workbench.tsx`, `src/features/workbench/workbench.css`, `src/features/workbench/request-editor.tsx`, `src/features/workspace/environment-panel.tsx`, `src/features/workspace/team-settings.tsx`, `src/features/account/account-settings.tsx`, `tests/browser/request-lifecycle.mjs`, `tests/browser/phase-three-recovery.mjs`, the frontend integration plan and the Phase 3 source references. Other working-tree edits and untracked files predated this task. Phase 4 deleted no files.
