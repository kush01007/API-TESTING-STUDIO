<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

## Project Architecture and File Documentation Rules

1. Read `PROJECT_CONTEXT.md` before implementing significant features.
2. Follow the architecture documented in `docs/ARCHITECTURE.md`.
3. Every manually created source file must begin with a concise file-purpose comment.
4. Keep comments simple and meaningful.
5. Explain why complex or non-obvious implementation decisions exist.
6. Avoid comments that merely repeat obvious code.
7. Keep the core testing engine independent of Next.js, PostgreSQL, Prisma and AI providers.
8. Use TypeScript for all new application source code.
9. Prefer simple, readable implementations over unnecessary abstractions.
10. Implement only the explicitly requested feature or module.
11. Do not introduce unrelated changes or additional dependencies without justification.
12. Preserve existing working functionality.
13. Do not expand the agreed feature scope without approval.
14. Do not expose secrets, credentials or sensitive API responses.
15. Verify each implementation before considering it complete.
16. Help the developer understand important implementation decisions rather than hiding complexity behind generated code.
17. Keep the development workflow focused: Build → Understand → Test → Explain → Next feature.
18. Never leave temporary background processes running after verification. I will manually manage long-running development servers through the VS Code integrated terminal.
19. Prefer the dedicated `apply_patch` tool for source code edits wherever practical. The Codex VS Code extension may omit edits made through Python or PowerShell file-writing scripts from its change summary.
20. At the end of each task, use `git status` and `git diff` to verify the changes. Summarize files created, modified and deleted by the task. Include relevant untracked files and distinguish pre-existing changes from task edits.

## Workspace UI

- Use the Projects page for finding and managing projects. Use Explorer for the expandable project, collection and saved request hierarchy. Put edit, rename, duplicate and delete actions in labeled context menus.
- Keep workspace, project and active view in the URL so reload restores the chosen scope. Keep temporary editor state in memory. Use the shared scoped project catalog and distinguish loading, empty, unavailable and access-denied states.
- Keep Send in the request toolbar and Save with the request title. Put request timeout, Add to Chain and save-as actions in the appropriate options menu. Keep request authentication within the request tabs.
- Use shared buttons, menus, status badges, dialogs, notices and empty states. Each empty state should explain the next useful action permitted by the current role. Provide a visible retry for recoverable failures.
- Use accessible names for icon controls and delayed tooltips for ambiguous actions or truncated labels. Keep menus and tooltips within the viewport. Show clipboard success after the write succeeds and restore the original control after about 1.75 seconds.
- Use the semantic Tailwind colors in `src/app/globals.css` and verify new controls in Light, Dark and System. System follows the operating system and is the initial preference. Store only allowlisted, non-sensitive appearance and layout preferences in browser storage, such as theme, Explorer width and visibility, editor split and collapsed panels. Keep drafts, request data, credentials, tokens, secret variables and results in memory.
- Reuse the compact controls and code views in `src/features/playground/workspace-*.tsx`. Keep keyboard focus visible. Contain wide API data inside its editor or preview and preserve number-input scroll protections.
- Keep a single request draft and toolbar for Request, Tests and Regression. Keep tool panels mounted during navigation. Preserve credential masking. Keep previous evidence visible with an outdated label when its inputs change, and require a fresh response or newly generated cases for actions that rely on current data.
- Implement all future product features in the primary Workbench at `/`. Keep `/legacy` as a development-only reference and leave its features and navigation as preserved. Retain `/design-preview` as the development-only visual blueprint for approved designs, including future screens. Preserve its mock interactions and isolated source during routine cleanup. The former `/workbench` route has been removed.
- Keep request generation rules separate from response assertions. Reuse the assertion editor and engine in both workspaces. Send hosted traffic through the shared outbound transport after project authorization and variable resolution. Preserve schema checks, credential redaction and the exact development sandbox origin. [External execution](docs/EXTERNAL_API_EXECUTION.md)
- Run `npm test` for the local Vitest checkpoint or `npm run test:watch` during development. Use stubbed transports and DNS for permanent tests. Use the local sandbox and explicitly approved public endpoints for live execution verification.
- Keep Prisma and database credentials server-side. Mock database delegates in Vitest, and apply or verify workspace migrations only on a developer-designated Neon development branch.
- Model Explorer resources as Project → optional recursive Collection folders → SavedRequest, with project-scoped requests represented by a null collection ID. A newly named request can have no payload. Save and Auto Save persist bounded draft text, including unfinished fields, with credential protection. Apply execution validation at the action that needs a runnable request. Validate parent folders and request destinations within the same authorized project. Reject folder cycles and preserve workspace role checks.

## Permanent UI/UX Design Guidelines

- Use GitHub, Linear, Vercel, Postman and VS Code as references for compact, professional developer tools. Keep API Testing Studio's own interface and visual identity.
- Reuse shared components and existing design tokens. Keep typography, spacing, borders, colors and component sizes consistent. Give headings, descriptions, fields and actions a clear visual hierarchy.
- Use deliberate alignment and widths. Keep forms and controls compact, use icons for meaningful actions, and avoid large gaps or unnecessary vertical scrolling.
- Use structured dashboard and settings layouts with section navigation for collaborative workspaces, members, invitations, settings, environments and analytics. Keep buttons, dropdowns, dialogs, tables, forms and destructive-action confirmations consistent.
- Support responsive layouts, accessible contrast and keyboard navigation. Give Light, Dark and System equal attention, including loading, empty, success and error states.
- Avoid generic SaaS layouts, excessive cards and rounding, oversized forms and buttons, decorative elements, gradients, glows, shadows and one-off interaction patterns.
- Before completing UI work, inspect the actual rendered interface in a browser. Check visual consistency and interaction at desktop and mobile sizes across Light, Dark and System.
- Keep UI changes within the requested feature. Address unrelated inconsistencies during the dedicated final design refinement phase.

## Interaction and Design Conventions

- Preserve the approved Electric Blue accents, neutral charcoal surfaces, compact rail, Explorer hierarchy, request tabs, resizable editors and structured management pages. Use the same tokens, component sizes and interaction states across themes.
- Default workbench Auto Save to After Delay at 1,000 ms. Offer On Focus Change, On Window Change and Off in Editor settings. Store only the mode and delay as browser preferences. Save through the scoped, revision-checked API and retain manual Save, Ctrl+S and Save All. Keep drafts in memory and require an explicit first save for temporary requests. [Request editor lifecycle](docs/REQUEST_EDITOR_LIFECYCLE.md)
- Restore open saved-request tabs across reloads using only scoped resource IDs, order and active saved ID; reload their authoritative configurations from the server. Never persist temporary drafts, request bodies, credentials, test results or response data in browser storage.
- Keep scoped drafts in memory when switching tabs and projects within a workspace and while sending a request. Confirm how to handle unsaved changes before leaving a workspace. Mark dirty tabs with a muted dot and offer Save, Don't Save and Cancel when closing them. A confirmed rename saves the resource name independently. Confirm resource deletion and register the browser leave warning while unsaved work or a request save is pending.
- Keep inline naming aligned with the original label and use the same font metrics, line height and icon placement. Enter commits, Escape cancels, and blur preserves the pending value in memory. Expose compact confirmation controls on touch. Keep single-click navigation predictable and use double-click only for established actions such as renaming a request tab or resetting a divider.
- Show the complete workspace, project, folder and request path in the workbench and preview headers and use their selectors to switch scope. Keep the request title left-aligned and vertically centered beside its icon and toolbar actions.
- Use the Design Preview's 29 px Explorer rows, folder chevrons and icons, colored HTTP method labels for saved request configurations, and file icons for incomplete requests. Extend the preview guides to each ancestor level. Keep selection, hover, editor activity and drag targets independent. A single click or tap on the folder name selects it and toggles expansion. The chevron only toggles expansion, and selection modifiers only change selection. Toolbar creation targets the project root, folder menu creation targets that folder, and Duplicate uses the source parent.
- Use the same compact context menu for the pointer shortcut and labeled overflow trigger. Use neutral surfaces, separators, clear full-row hover and keyboard focus, and right-aligned hints for implemented shortcuts. Keep menus inside the viewport and support arrow keys, Escape, outside dismissal and focus restoration. Scope F2 and Delete to focused resources and keep global shortcuts out of inline editors and dialogs.
- Keep tab heights stable and the active accent restrained. Hide the tab strip scrollbar while preserving wheel, trackpad, touch and keyboard scrolling. Reveal the selected tab and offer a labeled open-tabs menu when the strip overflows. Use thin, theme-aware scrollbars in content panels.
- Give search fields a clear control, highlight visible matches and make no-results states describe how to recover. Attach validation messages to the relevant fields, focus the first invalid field and retain entered values. Explain unavailable actions with accessible descriptions and timely contextual guidance.
- Show pending, success and failure at the action or its result. Guard against duplicate submissions. For multi-step actions, show meaningful progress and move focus to the result or provide an explicit way to reveal it. Label all fixture executions as simulated. Cancellation stops the local simulation. Describe backend cancellation only after it is implemented and verified.
- Prefer inline progress and results. Use one dismissible notification at a time in a consistent lower corner. Use semantic severity colors, keep errors and Undo available longer than routine confirmations, and pause dismissal while the notification is hovered or focused. Offer Undo only for operations that can be restored safely.
- Verify complete first-use journeys in rendered Chromium with mouse, keyboard and touch. Check desktop and narrow layouts, Light and Dark, and System against both OS schemes. Confirm draft protection, validation recovery, progress, cancellation, current and outdated results, and an obvious next action.

