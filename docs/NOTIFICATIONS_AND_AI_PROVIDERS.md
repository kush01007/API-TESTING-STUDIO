# Notifications, alerts and AI providers

## Notification Center

The Workbench bell shows the current member’s unread total and five recent items. **View all notifications** opens searchable, paginated workspace history with read state, severity and event filters. Mark all as read affects the signed-in member across the selected workspace, including items outside the current search. The count refreshes after read changes, when the tab becomes visible and once a minute while visible. Links prefer retained History. A missing project or execution may require reopening the relevant project manually.

**Manage → Notifications** contains personal preferences and, for Owners, rules, delivery channels and delivery history. Monitoring and Scheduled Testing menus can preselect a resource for a rule. Every member can set a timezone, quiet hours and a temporary snooze. Quiet hours suppress non-critical events, including overnight windows. Snooze suppresses all events. Changing preferences affects future notifications and pending external deliveries.

Workspace activity produces invitation and membership notifications for Owners and relevant current members. Monitor incidents produce downtime and recovery events. Degradation, latency thresholds, approaching certificate expiry, failed executions, repeated failures and blocked schedules use persisted execution or check data. An exhausted Studio AI allowance produces at most one event per workspace per UTC hour. No notification delivery failure generates another alert.

In-app delivery is enabled by default. External delivery requires an enabled destination and an enabled matching rule, or an explicit test. A rule can select a workspace, project or monitor/schedule and multiple destinations. The severity is a minimum. Consecutive execution failures are evaluated over the most recent ten runs. Monitor thresholds belong to the monitor. A rule can optionally deliver recoveries after downtime, apply a cooldown or mute until a specified time. Recovery bypasses the cooldown. Duplication creates a disabled rule.

## Destinations and delivery

- Email goes only to the configuring Owner’s verified address after personal email opt-in. Configure the existing Brevo sender and API key. Acceptance means Brevo accepted the submission.
- Slack uses `https://hooks.slack.com/services/…`. Discord uses `https://discord.com/api/webhooks/…`. Generic HTTPS webhooks require a server-approved origin in `STUDIO_ALERT_WEBHOOK_ORIGINS` and support an optional bearer token. The Owner must confirm authorization. Destination secrets are encrypted against workspace and channel IDs. Editing a saved webhook leaves its existing secret in place if the URL field is empty.
- Webhooks use Studio’s outbound policy, public DNS validation, address pinning, TLS and verified production egress. The worker rechecks the destination, recipient, rule revisions, permissions and maintenance before delivery. It sends a bounded summary with a Studio link where configured. Provider response bodies and credentials are excluded from history.
- PostgreSQL triggers write the event, recipient rows and delivery jobs with the originating change. Stable event identities and a unique event/channel pair prevent duplicate jobs. The worker claims with `SKIP LOCKED`, a token and a 35-second lease. Admission is limited to 12 deliveries per workspace and 120 deployment-wide per minute. A workspace can configure up to 20 destinations and 50 rules.
- HTTP 429 retries use exponential backoff and jitter for up to four total attempts. A lost send lease or uncertain submission becomes Failed with an unconfirmed outcome. Check the destination before resending. Safe retry is available for eligible rejected requests. A successful response confirms submission only. External delivery cannot guarantee exactly once.
- `STUDIO_NOTIFICATION_RETENTION_DAYS` defaults to 90 and accepts 7–365. The worker removes expired events and associated inbox and delivery rows in batches. Retention applies to notifications independently of execution evidence.

## Deployment

Apply `20261226000000_notifications_providers` once on the intended database. It adds six tables, indexes, foreign keys, functions, triggers and a provider field on `WorkspaceAi`. Existing settings retain OpenRouter. Deploy the updated web app, generated Prisma client and existing `npm run execution:worker` together. Use the same PostgreSQL settings, `STUDIO_ENVIRONMENT_KEY`, outbound policy and production egress on web and worker. Configure `STUDIO_ORIGIN` for links. Use `STUDIO_CI_WORKSPACE_SCOPE` only for isolated verification. [Execution worker](CLI_CI_INTEGRATION.md) · [Egress policy](EXTERNAL_API_EXECUTION.md)

## Provider configuration

The shared OpenAI-compatible client supports two fixed origins. Only the server selects the profile. A workspace cannot override the base URL. Provider requests reject redirects. OpenRouter uses its own routing, price, privacy and structured-output parameters. SandBase uses a separate capability check and omits OpenRouter parameters. Other providers require an explicit profile and verification.

```dotenv
STUDIO_AI_ENABLED=true
AI_PROVIDER=sandbase
AI_BASE_URL=https://api.sandbase.ai/v1
AI_API_KEY=<server secret>
AI_MODEL=deepseek/deepseek-v4.1-flash:free
STUDIO_AI_ALLOW_PAID=false
STUDIO_AI_PLATFORM_DAILY_USD=0
```

An explicit `AI_PROVIDER` selects the generic key and model together. `AI_BASE_URL`, when set, must exactly match the selected origin. With no provider selected, Studio uses `OPENROUTER_API_KEY` and `OPENROUTER_MODEL`. An existing OpenRouter workspace can still use those legacy settings when SandBase is the platform provider. A workspace override takes precedence for its own provider. Replacing providers requires removing or replacing an existing encrypted key. Keys are bound to the provider and workspace. There is no automatic provider switching.

Unconfigured personal, private and team workspaces inherit an enabled deployment with a configured key and model. Owners and Editors can use AI under these defaults. Explicit workspace settings take precedence. Owners can restrict Editors, select a model, replace or remove an encrypted credential and test the saved configuration.

**Standard privacy** permits eligible providers after informed consent. Providers may retain or use submitted data for training under their terms. SandBase must confirm the configured free model, streaming and structured output metadata. Studio enforces a conservative local context limit of 8,192 and a maximum of 3,500 output tokens. **Strict privacy** requires OpenRouter routing with zero data retention and data collection denied. SandBase lacks verified support for this policy and is blocked in Strict mode. [SandBase model metadata](https://sandbase.ai/docs/for-agents/models) · [SandBase terms](https://www.sandbase.ai/terms) · [OpenRouter routing](https://openrouter.ai/docs/guides/routing/provider-selection)

Review sharing before the first submission. Consent is held in memory for the current tab and scoped to account, workspace, project, provider, settings revision and sharing category. Chat with attachments requires separate approval from plain chat. Test generation uses one approval per source type. Use Privacy to withdraw consent. See the in-app disclosure at `/ai-privacy`.

The inbox presents event labels, relative times and exact timestamps on hover. Unread filtering and read actions use the current recipient. When an activity event lacks member details, the inbox shows the workspace name.

## Earlier verification

- TypeScript, ESLint, the production build and all 289 Vitest tests across 38 files passed. The 20 affected AI and notifications tests passed again after the final provider and settings adjustments. The build included the authenticated notifications route.

- Both database URLs matched the designated development endpoint. Prisma reported 17 migrations and a current schema. Disposable records were removed.
- Chromium verified the bell, history navigation, individual and bulk read changes, recipient isolation, destination configuration, rule creation and editing. The popover fit 1,360 and 390 pixels in Light and Dark. Provider switching and the OpenRouter fixture verified streaming, proposal review and application, conversation storage and token accounting.
- Two scoped workers processed controlled webhook jobs. Each received HTTP 429 then HTTP 204 after its retry became due. Four fixture calls covered two jobs. A simulated expired send lease produced an unknown outcome without replay. Separate checks verified incident events, certificate and latency notifications, quiet hours, maintenance, intercepted Brevo submission, revoked access, cooldown, mute and quota deduplication.
- Three synthetic SandBase completions passed Studio’s native validators. The first streamed 175 frames and yielded request and assertion proposals. Source analysis returned one validated test case. A failed-assertion prompt streamed 179 frames and yielded a validated workflow. Each call reported token usage. These checks used synthetic context outside the workspace and did not exercise real project transmission.
- Live Slack, Discord, email and generic webhook delivery remain unverified. No external destinations were contacted during delivery tests. Production egress and sustained throughput require deployment verification.
