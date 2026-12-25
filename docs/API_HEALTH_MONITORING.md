# API Health Monitoring

Select **Monitoring** in the Workbench or **Monitor this API** in a saved request’s menu. Choose a saved request or configure a standalone HTTP or HTTPS target. The form accepts an environment, interval, timeout, HTTP status list, response assertions, latency limit, consecutive failure and recovery thresholds and an optional maintenance window. Standalone headers, authentication and body use the existing request JSON format. Use environment references for credentials.

The project list shows the latest result, the next scheduled time, 24-hour uptime and the latest 16 observations. Search by name or endpoint and filter by health or archive status. The inspector displays the selected range, 48 time buckets, incident durations and individual checks. **Open History** leads to retained execution evidence. History, Analytics and reports use the Monitoring source. A duplicate starts paused. Deleting a monitor stops future checks and archives it with its evidence.

## Health and evidence

- GET, HEAD and OPTIONS are read-only for authorization. Other methods require explicit Owner approval at configuration and confirmation before manual checks or resuming. Editors can manage read-only monitors and stop work. Viewers can inspect results. Check Now can run a paused monitor once. A maintenance window blocks manual checks and records scheduled skips without contacting the target.
- A successful response meets the configured statuses and assertions. Excess latency or a certificate expiring within 14 days marks it degraded but available. Certificate expiry comes from the verified HTTPS connection to the original origin. An unavailable certificate date stays blank. Studio uses the existing destination checks, pinned addresses, TLS validation, redirect policy and production egress controls. [Outbound execution](EXTERNAL_API_EXECUTION.md)
- Unexpected status, failed assertions, admitted request timeouts and TLS verification failures count as endpoint failures. DNS, connection, authorization, capacity, configuration and worker errors can leave the result unknown. Cancellation, maintenance, missed checks and unknown outcomes do not create outages. Missing evidence becomes stale after two intervals or ten minutes, whichever is longer.
- A failure first degrades health. At the failure threshold, one incident opens and health becomes Down. Consecutive healthy passes recover the incident. Unknown and skipped checks interrupt streaks. Reconfiguration or archival can close an incident separately from recovery. The incident duration runs from opening to closure or the latest read. The database records one opening and one recovery or closure event. [Notification delivery](NOTIFICATIONS_AND_AI_PROVIDERS.md)
- Availability is successful checks, including slow responses, divided by successful plus failed checks. With no observations, uptime is unavailable. Unknown and cancelled results share a counter. Maintenance has its own count. A missing period has no inferred successes. Counts and latency reflect recorded checks across configuration revisions.
- Observed downtime sums intervals between adjacent failures when the earlier sample was Down, capped at one configured interval per pair. It is a conservative estimate. The selected range is 24 hours, 7 days or 30 days. Latency includes measured HTTP responses, including failed assertions and status mismatches. P50 uses available samples. P95 requires 20 samples and P99 requires 100. Empty time buckets remain gaps.
- Daily summaries retain UTC totals, uptime and response-time statistics beyond the raw evidence window. The list displays 20 monitors per page and the inspector displays 25 checks and 25 incidents per page. The creation catalog lists up to 200 saved requests and 200 environments.

## Deployment

Apply the existing additive migration `20261225000000_api_health_monitoring` once to the intended database. It adds `HealthMonitor`, `HealthIncident`, `HealthEvent`, `HealthDaily`, schedule and run purpose fields, check evidence fields, indexes and updated outbound authorization. Existing schedules default to Testing. Deploy the generated Prisma client, web app and updated execution workers together. Run `npm run execution:worker` with the existing worker dependencies.

Share the database configuration and `STUDIO_ENVIRONMENT_KEY` between the web and worker processes. Enable workspace persistence and hosted external execution with PostgreSQL controls. Use an authorized public or restricted policy and verified production egress. Normal operation requires no workspace IDs. Reserve `STUDIO_CI_WORKSPACE_SCOPE` for isolated verification. [Worker deployment](CLI_CI_INTEGRATION.md#deployment-and-api) · [Outbound controls](EXTERNAL_API_EXECUTION.md)

The worker rechecks the initiating actor, project, reviewed request and environment revisions, suspension and outbound policy. Saved target or environment changes require review. Workers select due work across tenants, serialize admission with workspace writes and use fenced leases with `SKIP LOCKED` claims. A monitor admits one queued or running check at a time. Expired running leases yield uncertain evidence without replay. Cancellation can arrive after a target has processed a request.

- `STUDIO_MONITOR_MIN_INTERVAL_MINUTES` defaults to 5 and accepts 5–1,440. A monitor can run at intervals up to 43,200 minutes. `STUDIO_MONITOR_MAX_PER_WORKSPACE` defaults to 40 and accepts 1–100 active definitions, including paused monitors.
- Monitoring allows eight admissions per workspace and 90 deployment-wide per minute within shared queue and outbound limits. The worker retains check records and monitoring History for 31 days. Daily totals, closed incidents, associated events and archived definitions have a 366-day retention window. Open incidents remain available until closure. The separate job retention setting defaults to seven days.

## OpenRouter

The configured key was accepted. The public and account catalogs advertised five zero-priced text models with structured outputs. Studio sent synthetic API context with strict schemas, required parameters, zero price caps, denied data collection and disabled fallback. The provider rejected the following routes before a validated stream or proposal was available.

| Model | Advertised context | Live result |
| --- | ---: | --- |
| `nvidia/nemotron-3.5-super-vl:free` | 1,000,000 | HTTP 404, privacy policy |
| `prime-intellect/intellect-4:free` | 1,048,576 | HTTP 404, privacy policy |
| `particle-ai/particle-1:free` | 1,048,576 | HTTP 404, privacy policy |
| `liquid/lfm-3-1.7b:free` | 262,144 | HTTP 404, privacy policy |
| `z-ai/glm-5.3:free` | 1,048,576 | HTTP 429, provider capacity, including a later attempt after the five-second cooldown |

Catalog metadata alone cannot establish live capability. No candidate produced a validated reply, so coding quality, reasoning, live Assistant streaming and proposal generation remain unverified. The configured model remains Nemotron. The adapter reports bounded, sanitized failure categories and retry timing without exposing provider payloads. Recheck with the synthetic smoke test when availability changes. [OpenRouter routing](https://openrouter.ai/docs/guides/routing/provider-selection) · [Rate limits](https://openrouter.ai/docs/api_reference/limits)

## Verification

- Both database URLs matched the designated Neon development endpoint. Prisma reported 16 applied migrations and a current schema. Verification used disposable projects and workspace-scoped workers. The fixtures were removed.
- Chromium opened Monitoring from a saved request, created a monitor, issued Check Now, edited it to a standalone target and opened History. A credential-free HTTPS GET to Example Domain returned HTTP 200 and a future leaf certificate expiry. The follow-up run used controlled responses exclusively.
- Two controlled HTTP 503 responses produced Degraded then one open outage. Two HTTP 200 responses recovered it, with the second scheduled once across two workers. Three successes and two failures yielded 60% uptime in both the selected range and daily totals. P50 was measured, P95 and P99 remained unavailable. The inspector showed the incident duration, response chart and daily summaries.
- Pause prevented dispatch. Resume and a maintenance window produced a skipped check without History. Duplication created a paused copy. Rename and deletion worked, with five original History records retained before cleanup. Light and Dark system schemes produced distinct surfaces at 1,440 and 390 pixels without page-level horizontal overflow.
- Cross-project access returned 404. The scoped worker test verified cancellation before execution, denial of write-capable configuration to an Editor, role revocation, schedule isolation and uncertain lease recovery without replay or an incident. Production route checks returned 401 for anonymous monitoring, 403 for a foreign origin and 404 for both development-only pages.
- TypeScript, ESLint and the production build passed. All 285 tests in 37 files passed. A concurrent rerun timed out on password hashing under load. A single-worker rerun with a 15-second test timeout passed. No password hashing code changed.

The live run covered a read-only target. Authenticated target traffic, live production egress, sustained high-volume workloads and the passage of the full retention window were outside the verification run.
