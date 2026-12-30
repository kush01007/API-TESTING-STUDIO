# Workbench performance and scalability

For the subsequent Analytics and startup measurements, see [Task 23 performance comparison](SECURITY_REVIEW.md#performance-comparison).

## Measured results

The main client cost was rendering the entire Explorer on each interaction. The startup trace also showed two agent catalog requests and eager loading of tools outside the request editor. The database measurements exposed the cost of sequential inventory reads, especially when the connection was slow.

### Chromium against the production build

The local Next server used disposable authentication on the designated development database. Playwright intercepted the workspace APIs with 1,200 saved requests, eight restored tabs, 25 History rows and an Analytics summary representing 10,000 runs. The first three navigations used a 1360 × 820 viewport. Ready means the URL field and first Explorer request were visible, followed by two animation frames. Interaction timings include browser automation and two frames. The p95 uses nearest rank, so it equals the maximum in these small samples.

| Measurement | Samples | Before p50 / p95 (ms) | After p50 / p95 (ms) |
| --- | ---: | ---: | ---: |
| Navigation to ready | 3 | 2,249 / 3,989 | 1,186 / 4,382 |
| Time to first byte | 3 | 544 / 1,547 | 865 / 3,879 |
| Edit the URL | 10 | 95.9 / 217.6 | 21.6 / 55.6 |
| Apply or clear search | 6 | 382.3 / 800.1 | 27.8 / 41.9 |
| Switch projects | 4 | 265.3 / 662.8 | 113.3 / 125.6 |

- Initial decoded JavaScript fell from 1,658,299 to 1,252,191 bytes (24.5%) across 13 and 16 resources respectively. These are decoded resource sizes at readiness.
- The Explorer mounted 43 rows instead of 1,201. Main-thread long tasks totaled 2,009, 1,221 and 1,201 ms before, then 143, 58 and 60 ms. Task counts fell from 10, 7 and 7 to 2, 1 and 1.
- Initial workspace API calls fell from six to five. Notifications, projects, environments, agents and requests each loaded once.
- Median readiness improved 47%. The slowest navigation took 4,382 ms, of which 3,879 ms preceded the first byte. The three samples cannot isolate the cause of that server delay. The next startup investigation should separate authentication, connection acquisition and workspace boot timings.

### Development PostgreSQL

Five passes per operation used 400 disposable saved requests and 1,600 retained runs in a single project. Wall-clock time includes the network. Each pass checked inventory size, History pagination and the full Analytics total. The fixtures were removed after the runs.

| Service | Before p50 / p95 (ms) | After p50 / p95 (ms) |
| --- | ---: | ---: |
| Project catalog | 499 / 1,251 | 424 / 869 |
| Project History | 391 / 566 | 117 / 462 |
| Analytics | 181 / 294 | 238 / 327 |
| Coverage | 614 / 828 | 552 / 705 |

Coverage initially regressed to 904 / 4,211 ms. Combining five sequential inventory reads into one scoped statement brought the median 10.1% below the original baseline and p95 14.9% below it. Sorted baseline samples were 575, 586, 614, 817 and 828 ms. The final samples were 460, 469, 552, 561 and 705 ms. This fixture exercises saved requests and plain sends. Large suites, workflow steps and assertion-heavy evidence may have different costs.

Analytics was slower in this run. The existing SQL aggregates the selected range, including percentiles and day buckets. Compare query plans on a larger mix of run types before changing calculations or adding indexes. Network variation and five samples limit attribution.

Four concurrent workspace-scoped claims returned four distinct disposable jobs in 503, 525, 538 and 550 ms. The fifth claim found an empty queue. This checks exclusive claiming within one workspace. Cross-workspace fairness, execution throughput and production capacity require separate measurements.

## Changes and operating limits

- **Startup and navigation** — Read account and workspace information concurrently. Split out 13 secondary panels including importers, workflows, Analytics, History, contracts, settings and AI. Mount tools on first use and retain visited tools while their request remains open. Release closed tab registrations. Queue workflow additions until the destination mounts. First use of a deferred panel may require a chunk download.
- **Explorer** — Above 100 visible rows, use the 29 px row height, ten overscan rows on either side, ancestor branches and a pinned focus or rename row. Keyboard navigation and selection retain the full logical order. Search and catalog transfer still scale with the project size. Interactive controls suppress accidental text selection. Short hover and selection transitions respect reduced motion.
- **Request state** — Wait for the stored execution target before enabling execution. Include the selected local device in evidence freshness checks. Keep drafts, credentials and results in memory. A late response belongs to the originating tab instance and remains visibly outdated after an edit.
- **Dashboard refresh** — Preserve the last same-scope Coverage and Analytics results during a refresh or transient failure. Show refresh or retry feedback, abort obsolete reads and clear retained results on access or scope rejection. Coverage exports and review actions require current data.
- **Database** — Fetch project metadata and scoped resource summaries in two reads. Page project History before joining summary metadata, with 30 runs per page. Search and workspace-wide History keep their existing query path. Load evidence on demand. Narrow discovery and contract projections and group related suites. Contract checks use 30-row pages. The contract validator cache remains bounded at 96 entries.
- **Coverage** — Project and workspace predicates protect each inventory branch. Select only the fields required for coverage, including status expectations and authentication presence. The UI flags partial results. Limits are 5,000 requests, 12,000 suite cases and 12,000 workflow steps, 10,000 history runs, 25,000 result rows and 500 failure groups. Keep the existing evidence and retention policies.
- **Workers and agents** — Aggregate recent workspace starts once per claim and prioritize workspaces without a recent start. Keep PostgreSQL row locking, lease fencing and explicit recovery for uncertain executions. Idle worker polling backs off to five seconds and idle agent polling to 4.5 seconds. Active agent renewals run every 1.8 seconds. Idle periods can increase first-job latency. The four-job device bound and existing queue limits still apply.
- **Operations** — Collect `studio-performance` JSON from server logs. Each process reports elapsed window, RSS and fixed-area counts, errors, total and maximum durations after a minute of activity. Divide total duration by count for a mean. Database timing measures completed queries, and HTTP errors count unsuccessful responses. These counters do not calculate percentiles or application-level test failures. `studio-worker-health` reports pending depth, oldest age in milliseconds, ready workers and recently seen agents during the 30-second sweep. Keep log access restricted to operators. No request data, SQL, credentials or tenant identifiers are included.

## Verification and follow-up

The complete Vitest run exercised 354 tests. Two database mocks failed after the query changes. Both were updated and the affected 60 tests passed. A later 54-test run covering Workbench, Coverage, Explorer and Local Agent passed, including the new dashboard retention check. The full suite was run once. TypeScript, full ESLint, CLI build and the production build passed.

Chromium exercised restored tabs, search, scrolling, Home and End, menu dismissal, resizing, request creation, switching projects, History and Analytics. The system color preference was exercised against light and dark schemes. A 390 px viewport showed no page overflow. A separate focused run checked restored Local Agent selection, sending, cancellation with the same execution ID, editing during an in-flight request, stale response feedback and Coverage refresh followed by a simulated 403. These execution responses were intercepted. This run did not measure physical device delivery, production egress or multi-instance crash recovery.

The review covered account and workspace entry, project navigation, environments, request and test tools, workflows, regression, contracts, discovery, History, Analytics, Coverage, AI, CLI, scheduling, monitoring, notification and import paths. Existing authorization, credential handling, outbound transport and consent controls remain in place. The focused browser checks cover the specified interactions above. Further work should prioritize server startup latency, large mixed-evidence Analytics and Coverage plans, deep History pagination, and measuring pool wait time and worker RSS under controlled load. Separate measurements are needed for workspace switching, large import and export operations and physical Local Agent resource use.

## Reproducing the measurements

Use only the designated development branch. Both scripts validate the direct and pooled database destinations, generate fresh fixture IDs and clean up their own records. They require the existing schema and dependencies. No new service, migration, index or runtime environment variable is required for deployment. Budget the existing four-connection Prisma pool per process across web and worker instances.

Run `node --env-file=.env --conditions=react-server --import=tsx tests/live/workbench-queries.mjs` for the database measurements. Set `STUDIO_CLAIMS_ONLY=true` for the disposable claim check alone.

For Chromium, build the app and run the production server on loopback port 32256 with workspace persistence enabled, the matching local origin and external execution disabled. Set `STUDIO_PLAYWRIGHT_MODULE` to the installed Playwright module entry and `STUDIO_CHROMIUM` to the browser executable. Run `node --env-file=.env tests/live/workbench-performance.mjs`. Set `STUDIO_INTERACTIONS_ONLY=true` for the focused execution and Coverage checks. Stop the local server afterward.
