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

