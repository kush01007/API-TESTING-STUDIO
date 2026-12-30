# Scheduled Testing

Choose an explicitly authorized [headless Local Agent](LOCAL_AGENT.md) under Execution to run private requests. Local schedules use zero automatic retries.

Open **Schedules** with a project selected, or use a saved request’s menu or a saved automation’s integration menu. Choose a saved request, test suite, workflow, or regression baseline and an optional project environment. Use a fixed interval of 5 minutes to 30 days, or enter a five-field cron expression in an IANA timezone. Preview the next five occurrences before saving. Start and end fields are UTC calendar dates. Fixed intervals measure elapsed time. Cron follows local wall time using cron-parser’s daylight-saving behavior. During a spring-forward gap a missing wall time moves forward with the offset. A repeated fall-back time runs once. [cron-parser timezone support](https://github.com/harrisiirak/cron-parser#timezone-support)

Edit a schedule to approve the current saved target and environment revisions. A change or deletion before dispatch blocks execution and records the reason in the schedule inspector. The authorization actor is the editor who saves the schedule. A workspace Owner must approve targets that can modify data. Pause stops queued or running work and clears pending retries. Resume recalculates future dates. Duplicate creates a paused schedule. Run Now uses the current reviewed configuration. Delete removes the schedule definition and keeps its execution records and History.

## Execution policy

- Overlaps are skipped. By default, a clock occurrence more than five minutes late is skipped. The alternative policy runs only the most recent missed slot. After an outage, the inspector can record one skipped slot for a missed period and then advance to the next future run.
- Read-only targets can opt in to one or two retries of reported failures, after delays of one and two minutes. Run Now and uncertain worker-loss outcomes are excluded from retries. The current workspace policy and actor are checked when dispatching, when a job starts and during outbound authorization.
- The shared queue’s admission and lease controls cap concurrency. Scheduling uses the same workspace and global queue limits and adds a dispatch limit of ten scheduled submissions per workspace and 100 deployment-wide per minute. Each dispatcher tick selects at most one due schedule from each of up to eight workspaces. Workspaces can retain up to 100 schedule definitions.
- PostgreSQL commits the occurrence and queue admission together. Workers claim with `SKIP LOCKED`, renew their fenced leases and honor cancellation between requests. An expired running claim is recorded as uncertain and requires review before rerunning. The remote API might have processed a request before Studio records cancellation or worker loss.
- Launch completed attempts from the schedule inspector into shared History. The Scheduled source records the schedule name and ID, intended time, target revision and available evidence. Actual start and finish, environment and outcome are retained. Skipped or pre-dispatch records are visible in the schedule inspector. Analytics and exports can filter by execution source.

## Deployment

Deployments with monitoring also require `20261225000000_api_health_monitoring` and updated worker code. The same worker handles both purposes. [Monitoring limits and deployment](API_HEALTH_MONITORING.md)

Apply `20261224000000_scheduled_testing` to the intended database. It adds `TestSchedule`, `ScheduleRun` and `GoogleLinkEvent`, and extends shared outbound authorization for jobs without browser sessions. Deploy the updated web app and restart the existing execution workers with `npm run execution:worker`. The worker image requires the repository’s `tsx` dependency and generated Prisma client. Use the same PostgreSQL settings and `STUDIO_ENVIRONMENT_KEY` for both. Hosted execution requires `WORKSPACE_PERSISTENCE_ENABLED=true`, the authorized external execution policy, `STUDIO_EXTERNAL_API_CONTROL=postgres`, and the existing verified egress settings in production. Normal operation requires no workspace identifiers. `STUDIO_CI_WORKSPACE_SCOPE` remains available for isolated verification. [Verified outbound egress](EXTERNAL_API_EXECUTION.md) · [Worker deployment](CLI_CI_INTEGRATION.md#deployment-and-api)

## Verification

- Both database URLs matched the designated Neon development endpoint. Prisma reported 15 migrations and a current schema after applying the additive migration. Disposable verification fixtures were removed.
- Chromium exercised creation, cron editing and preview, Run Now, pause and resume, scheduled History evidence, and deletion with retained results. The layout fit desktop and narrow viewports in Light and Dark. Two workers restricted to the disposable workspace processed one manual and one recurring credential-free HTTPS GET to Example Domain. Both returned HTTP 200 and the two workers admitted only one recurring occurrence.
- Separate scoped worker checks verified queued cancellation, authorization denial after role revocation and recovery of an expired running lease as an uncertain outcome without resubmission.
- TypeScript, ESLint, the production build and all 281 Vitest tests passed. Google linking was tested with signed fixtures. The live Google consent screen was outside the verification scope.
- The local production build rejected anonymous and cross-origin schedule requests with HTTP 401 and 403 respectively. `/design-preview` and `/legacy` returned HTTP 404.
