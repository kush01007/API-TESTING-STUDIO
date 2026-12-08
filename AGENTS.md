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

## Workspace UI

- Use the semantic Tailwind colors in `src/app/globals.css` and verify new controls in Light, Dark and System. System follows the operating system and is the initial preference. Theme selection is the only value stored in browser local storage.
- Reuse the compact controls and code views in `src/features/playground/workspace-*.tsx`. Keep keyboard focus visible. Contain wide API data inside its editor or preview and preserve number-input scroll protections.
- Keep a single request draft and toolbar for Request, Tests and Regression. Keep tool panels mounted during navigation. Preserve credential masking and let application state clear results when the underlying configuration changes.
- Keep request generation rules separate from response assertions. Reuse the assertion editor and engine in both workspaces. Check the sandbox and schema policies before execution and redact returned results.
- Run `npm test` for the local Vitest checkpoint or `npm run test:watch` during development. Use stubbed fetch responses for permanent tests and the local sandbox for live workflow verification.
- Keep Prisma and database credentials server-side. Mock database delegates in Vitest, and apply or verify workspace migrations only on a developer-designated Neon development branch.

