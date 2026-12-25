# AI test generation and cURL import

For current provider selection, credential precedence and SandBase privacy limits, see [Notifications and AI providers](NOTIFICATIONS_AND_AI_PROVIDERS.md#provider-configuration). The OpenRouter settings below remain available for existing workspaces.

Use the Workbench **Assistant** for conversation and contextual analysis. Reviewed Assistant test proposals can be saved to the AI generation history on this page. [AI Testing Assistant](AI_TESTING_ASSISTANT.md)

## Enable AI

Set `STUDIO_AI_ENABLED=true`, `OPENROUTER_API_KEY` for platform access, and `OPENROUTER_MODEL` to an available OpenRouter model ID that supports strict structured outputs. Unconfigured workspaces inherit these settings for Owners and Editors. Explicit workspace restrictions take precedence. Owners can select a workspace model, replace the workspace key, permit Editors in team workspaces, and require zero data retention. Workspace keys require `STUDIO_ENVIRONMENT_KEY`. **Test saved connection** checks the key and model catalog without sending generation context.

Discovery filters OpenRouter's current catalog to compatible text models. Development requires zero-priced routing. Production also defaults to free models. Paid routing requires `STUDIO_AI_ALLOW_PAID=true`; platform-paid calls also require a positive `STUDIO_AI_PLATFORM_DAILY_USD`. The adapter pins the selected model and requires structured-output parameters and the configured data collection policy. Free-only behavior also applies at dispatch. No provider or model is selected automatically when the configured model becomes unavailable. [OpenRouter structured outputs](https://openrouter.ai/docs/guides/features/structured-outputs) · [Provider routing](https://openrouter.ai/docs/guides/routing/provider-selection)

## Generate, review and run

In **Testing → AI generation**, select the current request, a fresh captured response, up to ten saved requests, an OpenAPI document, JSON Schema, backend source, a description or cURL. Previously imported OpenAPI and Postman requests work through saved or current request selection. Select categories and a maximum of 20 cases. Use a literal authorized HTTP(S) base URL or a reference such as `{{baseUrl}}` for endpoints from source documents. The source editor accepts pasted or uploaded text up to 40 KiB and supports manual or automatic language selection. Source analysis is best effort across common JS/TS, Python, Java, C#, PHP and Go frameworks. Provide router and validation excerpts for more reliable deductions.

Approve individual proposals after inspecting the request, assertions, expected behavior and assumptions. Edit, duplicate, remove or regenerate cases. Regeneration creates a new recoverable draft. Reopen an older draft from Generation history. Saved request revisions are checked when adopting a draft; a changed or removed source requires an explicit acknowledgement. A current unsaved request change is indicated in the active pane. Endpoint previews can be edited and saved in Explorer at the root or in a selected folder.

Direct OpenAPI generation uses up to the first twelve mapped operations. To choose specific operations, import them into the project and select them as saved requests. Query values in proposals can require environment substitutions. Review the chosen target and fill missing inputs before execution.

Save approved cases to a new suite, append to an existing suite with duplicate checks, or explicitly replace its generated and manual cases. Run approved suites through the existing Testing controls. Workbench asks for confirmation before running AI-authored methods that can change target data. CLI and CI use their ordinary explicit suite selections. Regression baselines are unchanged by generation. Source facts and model assumptions are suggestions for review. Coverage is estimated from the supplied context, and proposals may require additional or corrected assertions before saving.

In **Import → cURL**, paste a single command and choose **Preview request**. Edit the native request draft and choose its destination. Common HTTP methods, headers, query parameters, Basic/Bearer references, cookies, JSON, form and text bodies are supported. Line continuations for common shells are handled as text. Files, scripts, shell expansions, pipes and unsupported options are rejected. Literal recognized credentials are cleared or replaced with environment references. Data safely imported from browser Copy as cURL can still need manual edits to remove unsupported options or restore placeholders.

## Privacy, usage and operations

Provider connections are server-only and use the configured fixed OpenRouter or SandBase endpoint. Request and response bodies are represented by shapes for model context. Context filters also remove recognizable credentials, strip request origins and minimize source excerpts. Do not include customer records, private keys, unrelated code or other sensitive data in source and instructions. Detection is heuristic and cannot find every credential or prevent every misleading inference. Uploaded code and returned proposals are treated as data. The service does not compile or run code or invoke model tools.

PostgreSQL atomically limits admissions to four per account per minute, 60 per workspace per UTC day, 1,000 deployment-wide per UTC day and eight concurrent reservations. A bounded reservation precedes each generation. A rejection before provider dispatch releases the reservation and clears the cost estimate. A separate limit of twelve submissions per account per minute includes rejected submissions. Reported usage is reconciled afterward. Missing usage keeps the cost reservation. Provider errors and cancellations do not trigger automatic retries. Cancellation aborts Studio's provider request; a provider may have already used capacity. The latest 30 sanitized proposals per project and author are kept. Raw uploaded source, original instructions, provider keys and original captured responses are excluded from saved generation drafts.

Apply migration `20261223000000_ai_test_generation` to the intended development or deployment database. AI is optional and existing suites, workflows, History and reports remain usable independently. Actual external test execution separately requires the existing outbound policy and verified production egress. [External API execution](EXTERNAL_API_EXECUTION.md)

## Verification

- The additive migration was applied only to the designated Neon development endpoint. Prisma reported 13 migrations and a current schema. Disposable fixtures and their scoped usage rows were removed.
- All 263 automated tests passed across 34 files. TypeScript, ESLint, the production build and Git whitespace checks passed. Local production smoke verified origin and session gates, disabled external execution and the development-route boundary.
- Chromium exercised AI settings, generation from an existing request and pasted source, editing, saving and running an approved case, endpoint creation, cURL review and save, and desktop and narrow layouts in Light, Dark and System. A follow-up verified encrypted workspace-key replacement and removal, contextual Testing entry, consent enforcement, project isolation and quota rejection.
- The original checks used a deterministic fixture. The approved case ran against Example Domain with a credential-free HTTPS GET. The subsequent live catalog and routing investigation found no verified free endpoint. [Current provider results](API_HEALTH_MONITORING.md#openrouter)

## Implementation files

- Provider adapter, proposal conversion and minimized context live in `src/ai/`. The additive migration and `src/services/ai-*.ts` store workspace controls, usage and recoverable drafts.
- `src/app/api/workspace/ai/` and `src/app/api/workspace/import-curl/` use existing workspace authorization. `src/lib/imports/curl-source.ts` handles data-only cURL parsing.
- The Workbench additions live in `src/features/workbench/ai-testing.tsx`, `ai-settings-view.tsx` and `curl-import.tsx`, with integration in Manage, Testing, the request menu and Import.
