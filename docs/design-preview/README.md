# API Testing Studio design preview

The [current refinement review](REFINEMENT-REVIEW.md) contains the page-by-page verification and updated captures. The screenshots below are from the earlier Electric Blue review.

Open [http://127.0.0.1:3000/design-preview](http://127.0.0.1:3000/design-preview) with the project's development server running. The route opens Commerce API with four request tabs and a simulated registration response.

This route is the retained visual blueprint for approved current and future features. Keep the prototype and its reference captures during routine cleanup. The source was restored from `d041196`, the Git checkpoint immediately before Phase 4 removed it. The Explorer and stylesheet from that checkpoint live alongside the preview so changes in the primary Workbench do not change the approved design.

## Review captures

| Capture | Viewport |
| --- | --- |
| [API workspace in Dark](api-workspace-dark.png) | 1440 × 900 |
| [Request and response editor detail](request-response-detail.png) | Crop at 100% zoom |
| [Explorer context menu](explorer-context.png) | 1440 × 900 |
| [Inline request rename](inline-request-rename.png) | 1440 × 900 |
| [Utility panel preview](utility-panel.png) | 1440 × 900 |
| [Projects](projects.png) | 1440 × 900 |
| [Environments](environments.png) | 1440 × 900 |
| [Workspace settings](workspace-settings.png) | 1440 × 900 |
| [Account settings](account-settings.png) | 1440 × 900 |
| [Automated testing](testing.png) | 1440 × 900 |
| [API workspace in Light](api-workspace-light.png) | 1440 × 900 |
| [Mobile Dark](mobile-dark.png) and [mobile Light](mobile-light.png) | 390 × 844 |
| [Mobile explorer with touch actions](mobile-explorer.png) | 390 × 844 |

## Layout and interactions

- The 68 px activity rail and independently scrolling 288 px explorer frame the Electric Blue workspace. Cool charcoal surfaces keep the blue accent distinct from HTTP method, syntax, and result colors.
- The explorer groups requests into folders. Use the header to create a folder or a request in the selected folder. A folder row's plus button creates a request directly in that folder. If the project has no folders, the first request creates a **General** folder.
- Rename a folder or request from its row menu or with **F2**. The request title also supports inline editing. **Enter** confirms and **Escape** cancels. Renaming or moving a saved request preserves the open tab and any unsaved editor changes.
- The full-width request and response editors use a stacked split with independent scrolling. Drag the dividers or focus them and use the arrow keys.
- The URL holds the workspace, project and view. Open requests keep separate drafts, and closing a dirty tab asks before discarding changes. **Ctrl K** finds a request, **Ctrl Enter** sends, and **Ctrl S** saves.
- The response toolbar groups status, duration and size. Use **Request options** to see a simulated 422 or timeout. Tests and Regression use the current request and the same Send toolbar. Open **Utility panel · Preview** from **Response tools** to see the compact space for Console, Test results, Logs, and Variables.
- The preview reuses the workspace dropdowns, context menus, tooltips, JSON editor, theme preference, clipboard feedback, and response assertion editor. It adds a desktop shell, explorer, editor tabs, panel dividers and management layouts under [the design-preview feature](../../src/features/design-preview).

## Prototype boundaries

Requests, chains, imports, project changes and settings use demonstration data in browser memory. Reloading restores the URL scope and resets edits. OpenAPI import previews operations from JSON. The Path tab, additional body formats and future response tools demonstrate where those controls would live. The production build serves a 404 for this preview route.

## Verification

Chromium checks covered 1280 × 720, 1366 × 768, 1440 × 900, 1920 × 1080 and 390 × 844. Light, Dark and System were exercised, including emulated OS theme changes. Browser interactions covered hover and keyboard actions, inline creation and renaming, moving requests with unsaved drafts, and opening and closing the utility panel. Simulated sends issued zero application API requests.

ESLint, TypeScript and the production build passed. All 147 existing Vitest tests passed with `npm.cmd test -- --configLoader runner`. The default Vitest config loader encountered a filesystem permission error in the Windows sandbox.
