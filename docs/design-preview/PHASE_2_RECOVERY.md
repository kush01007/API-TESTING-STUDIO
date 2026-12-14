# Phase 2 Recovery: Request Editor and Response Viewer

Phase 2 applies the approved Design Preview request-editor presentation to the primary Workbench while keeping the existing request draft, execution, environment, persistence and result controllers authoritative.

## Presentation and behavior

- Reused the preview's Request configuration tabs, pair tables, body-format dropdown, response framing, response tabs, viewer toolbar, numbered result view and utility-panel markup and class names.
- Added the approved Path view. It reads path placeholders from the current URL and excludes environment-variable templates.
- Added the preview's CodeMirror active-line, focused gutter and indentation-guide extensions to the shared persistent JSON editor.
- Connected Headers, query parameters, authentication and response tools to the current request tab. Bearer and Basic credentials remain masked; configured API-key values are masked by name. Environment secret values are never rendered.
- Connected the Variables utility view to the selected environment's actual name and `baseUrl`, using the preview's compact row. The full environment list remains available in Environments.
- Kept the JSON-only request-body contract truthful: Raw text remains visible in the format menu as an unavailable choice with a reason.
- Preserved real response status, elapsed time, displayed redacted body size, headers and body. Content type is available from the encoding label's tooltip. The real viewer does not display the preview-only “Simulated” badge or preview fixture status text.
- Kept rename, Save as, Save All, timeout, Add to Chain and Manage environments in the existing Request options menu. Response tools open the utility panel.

## Parity findings

The main Request/Response panel classes and computed CSS match the preview in Chromium for Light and Dark at desktop and touch widths. The harness checks the configuration and response containers, request tabs, Body dropdown, CodeMirror surface and gutter, active line and indent guide, response tabs, toolbar and code, plus utility panel and tab styling. It verifies the utility panel is a direct child of `.dp-editor`, opens the auth menu and verifies bearer credentials use a password input.

Remaining differences are data-dependent: the auth safety guidance is longer than the preview copy, real HTTP status, duration and content size replace fixed simulated labels, and the real selected environment name/value replace preview fixture data. These use the same preview typography, spacing and component classes. The utility panel's Tests state matches the preview geometry after shortening its real copy. In Variables, the real environment's shorter `baseUrl` occupies one line on touch, while the preview host wraps to a second line, so the panel is shorter by one text line. The touch harness checks the Tests geometry exactly and excludes only content-dependent height and y coordinates for the Variables state; its width, classes and other computed styles still match. The touch screenshot is retained for review in the capture directory.

The browser harness leaves `/design-preview` and `/legacy` independent. It also captures those routes with the Workbench stylesheet loaded and checks their screenshots stay unchanged.

## Verification

- Chromium capture and interaction suite: `tests/browser/phase-one-recovery.mjs after %TEMP%\api-studio-phase-two`.
- Captured 20 shell states and 8 Request states across preview, Workbench and legacy surfaces, Light and Dark themes, and desktop and touch viewports. Request/Response DOM and computed-style checks pass.
- Browser screenshots and computed-style snapshots are in `%TEMP%\api-studio-phase-two\after`; these generated artifacts are not repository source.
- `npm.cmd test -- --configLoader runner`: **196 tests across 24 files passed**.
- `npm.cmd exec tsc -- --noEmit`: passed.
- Targeted ESLint for the changed Workbench, shared controls and browser harness: passed.
- `git diff --check`: passed; Git reported only line-ending normalization warnings for existing mixed-line-ending files.
