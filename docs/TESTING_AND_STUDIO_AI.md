# Testing and Studio AI

## Workbench

**Assertions** shares the current request and its response with Testing. Choose a rule from **Add assertion**, select a captured field or enter a JSON path, then run the assertions. The field picker shows up to 150 paths. A changed request or assertion marks earlier evidence as outdated. **Save as test suite** creates a manual case for review. The original generated case accepts these assertions only when its expected status matches the configured success status.

**Tests** offers separate generation, generation with execution, and execution of existing cases. The visual suite editor manages manual cases and preserves the generated definition. Use **Advanced JSON** for complex payloads and generation settings. The server validates the definition and checks the saved revision before writing. The case inspector separates request, response and assertion evidence. Existing AI safeguards require confirmation for methods that can change data.

**Projects** groups accessible projects by workspace. Use All, Private or Team, search by project or workspace, and sort by recent access or name. List and Grid preferences are scoped to the account. Open a workspace to manage its projects. The notification inbox shows event labels, read state and relative timestamps, with search and pagination in the full center.

## Deployment

Use the existing AI provider, workspace persistence and notification settings. This update needs no new migration or runtime variable. Check the [privacy policy and provider configuration](NOTIFICATIONS_AND_AI_PROVIDERS.md#provider-configuration) and [Assistant deployment notes](AI_TESTING_ASSISTANT.md).

## Verification

TypeScript, ESLint, production build and 298 tests across 38 files passed. The focused Chromium check used an isolated server, a fixture provider and disposable records on the designated development database. It covered project filters, Grid view, assertion validation, duplicate and delete, suite editing and saving, deterministic generation, evidence tabs, first-use consent, message streaming, read state and notification search. It checked desktop and narrow layouts under both system color schemes. Temporary records were removed.

The earlier live SandBase check returned 38 streaming updates and one validated synthetic case. It used the provider adapter directly. Real project content, live delivery channels and external test execution were outside this check. The smoke script is `tests/live/task-two-check.mjs`. Use the development endpoint guard and Chromium paths described in [Core Workbench UX](CORE_WORKBENCH_UX.md) with the existing `tests/live/mock-openrouter.mjs` fixture provider.
