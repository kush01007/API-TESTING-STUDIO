# AI Testing Assistant

Studio AI supports OpenRouter and SandBase in Standard mode. Strict mode requires a compatible OpenRouter route. [Provider settings and live results](NOTIFICATIONS_AND_AI_PROVIDERS.md#provider-configuration)

Open **AI Testing Assistant** in the Workbench header for a selected project. The panel stays available while switching tools within the project. On desktop, drag its left edge or focus the divider and use the arrow keys to resize it. On narrow screens, it overlays the Workbench content. **Chat history** reopens saved conversations after reload. The conversation menu renames or deletes the selected chat.

The Request and Response menus, Testing, Workflows, Regression, History and OpenAPI provide contextual prompts. Use **Attach context** to select a draft, response, saved request, suite or case, workflow, baseline, or historical execution. You can also paste a source excerpt or OpenAPI specification. Review and remove context using the chips. **Review sharing** covers the message, up to six recent turns and selected evidence for the current scope. Press Enter to send or Shift+Enter for a new line. Search conversation titles in **Chat history**.

## Review and execution

**Review proposal** opens an editable native definition. Request proposals show the current and suggested method and URL when a request is open. Confirm the definition before applying it as a new saved request, suite or workflow. Tests and assertions can also be saved for **Testing → AI generation → Generation history** for further review and suite adoption. Dismissal can be undone. Saved resources use the existing Workbench controls for subsequent edits, deletion and execution.

Replays and stale resource revisions are checked server-side. If an attachment changes or disappears, regenerate the proposal with current evidence before applying. Editing a prior message replaces its reply and subsequent turns after a successful send. Applied resources remain saved. Regeneration restores saved attachment references. Reattach inline evidence such as a draft or captured response to use it again.

## Configuration and deployment

- Apply additive migration `20261223010000_ai_assistant` to the intended database. It creates `AiConversation` with project deletion cleanup, conversation revisions and a time-limited in-flight reply marker.
- Enable workspace persistence and set `STUDIO_AI_ENABLED=true`. Configure `OPENROUTER_API_KEY` and `OPENROUTER_MODEL`, or have a workspace Owner save a compatible model and an encrypted workspace key under **Manage → AI**. Workspace keys require the existing `STUDIO_ENVIRONMENT_KEY`.
- Unconfigured workspaces inherit deployment AI defaults when the key and model are configured. Existing explicit settings take precedence. Owners can restrict Editors and require zero data retention. Conversations belong to the signed-in actor within a project.
- Development is free-only. Production uses the existing paid-model opt-in and platform cost cap. The Assistant and test generation share the same account, workspace, deployment and concurrent usage limits. Provider fallback is disabled.
- During supported OpenRouter streams, the Assistant displays redacted prose as complete sentences or paragraphs arrive. It keeps partial JSON, fenced code and proposals on the server until final validation. Cancelled or interrupted previews are discarded. Proxies should forward the Assistant NDJSON response without buffering. [OpenRouter streaming](https://openrouter.ai/docs/api/reference/streaming) · [Structured outputs](https://openrouter.ai/docs/guides/features/structured-outputs)
- Studio displays workspace usage per UTC day and account usage over the last minute. Deployment quotas apply separately. **Test saved connection** can show a provider-reported remaining dollar budget for a workspace-owned key. Model availability and provider rate limits can differ from the catalog and from those budgets. [OpenRouter limits](https://openrouter.ai/docs/api_reference/limits)

## Data handling and limits

Assistant history is paginated. The service retains up to 50 conversations per actor and project, with up to 20 turns in each conversation and an additional size cap. History excludes chats after 90 days of inactivity. Creating a chat removes older inactive rows in that scope. Delete a chat to remove its stored turns immediately. Context is limited to six explicitly selected attachments. OpenAPI summaries cover up to eight operations. Original snippets, captured bodies and inline drafts are excluded from saved conversation turns.

The service reduces captured values to shapes, minimizes evidence, and redacts recognizable credentials. Redaction is heuristic. Keep sensitive data out of messages, specification examples and source excerpts. Cancellation stops Studio’s provider request and prevents a pending reply from being stored. A provider may have processed tokens before cancellation. Reported usage is reconciled when available. The Assistant has no execution tools or provider-directed network access. Execution remains an explicit action through the existing engine and outbound policy.

## Verification

The latest live compatibility check covered five free models. Studio now distinguishes provider capacity from privacy and routing restrictions using sanitized diagnostics. [Current results](API_HEALTH_MONITORING.md#openrouter)

- Prisma reported 14 migrations and a current schema after the Assistant migration was applied to the designated development endpoint. Disposable browser fixtures were removed.
- Chromium exercised contextual entry from a request, request attachment selection, required consent, provider SSE delivery, scoped conversation access, proposal review and saving a native request, cancellation with a cancelled usage record, conversation reload, rename and deletion. The panel remained within the viewport at 1,360 and 390 pixels with Light and Dark OS schemes.
- The full Vitest run passed 269 tests. The focused Assistant suite subsequently passed all seven tests, including cancellation after another instance clears the claim. TypeScript, ESLint and the production build passed.
- The local production build returned HTTP 401 for an anonymous Assistant request and HTTP 403 for a foreign origin. `/design-preview` and `/legacy` returned HTTP 404.
- In the follow-up live check, OpenRouter accepted the configured key and listed `nvidia/nemotron-3.5-super-vl:free` as a free text model with structured outputs. It rejected the synthetic Assistant completion and source-based generation prompt under Studio’s required routing and privacy settings. The explicitly selected diagnostic model, `z-ai/glm-5.3:free`, returned HTTP 429 before streaming. No live call returned a validated reply. The browser verified incremental delivery with a deterministic provider fixture.
