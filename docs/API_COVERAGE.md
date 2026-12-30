# API coverage and failure diagnosis

For operation checks against approved OpenAPI versions, see [API contract testing](API_CONTRACTS.md).

Open **Analytics → Coverage** in a project. This measures test coverage of registered API routes. It does not measure server code, statements or branches.

## What counts

The inventory is the current project's saved requests with a method and a recognizable route. It includes reviewed source imports, selected OpenAPI operations, Postman requests and manually saved requests. A scan or file upload by itself does not register routes. Older imports without provenance appear as manual registrations. Selective discovery, unregistered endpoints and incomplete drafts can leave the inventory partial.

The key is the HTTP method and case-sensitive path, without host, leading environment origin, query, fragment or trailing slash. Named parameter segments share one placeholder. Literal paths retain numeric IDs. For resolved URLs, Studio prefers a matching linked template, then an exact path, then a unique template. Ambiguous or absent routes are excluded from coverage. Multiple hosts with the same path in a project share one identity.

- **Configured** counts endpoints with asserted cases in saved suites or workflow steps. The same endpoint counts once across suites. Assertion coverage counts any configured response assertion, including a status check. A one-off assertion supplies execution evidence but does not create a saved test.
- **Execution coverage** divides distinct endpoints with an eligible recorded response by the filtered inventory. Suite cases, individual cases, workflow steps, assertions and regressions contribute separately. A passing negative test counts as a pass. A failing HTTP assertion counts as exercised. Errors, cancellations, skips, plain sends and health checks do not count as successful tests. Monitoring is visible as supporting evidence and in failure groups.
- **Scenario coverage** divides configured checks by applicable checks. Positive status checks are applicable by default. Known input rules and authentication add relevant validation, boundary and negative checks. Status assertions and recognized generator case labels are indicators, not proof of every input variation. Unknown constraints cannot be inferred from a route alone.
- **Not run** means no matching response for the current case and revision within the chosen range. The inspector also identifies cases without retained responses for that revision across all dates. Deleted or unrecorded runs cannot establish whether a test was ever attempted.
- **Daily coverage** uses today's filtered inventory as the denominator for each calendar day. It reflects distinct tested routes, not historical snapshots of the inventory. Source, date and environment filter evidence. Method, route search and state filter inventory.

## Review and source changes

After re-analysis, choose **Record changes in Coverage** to store the reviewed comparison. Studio rechecks the scan and original fingerprints. A modified fingerprint flags affected older suite and workflow revisions for review. A subsequent edit can supersede the stale flag, but still requires a fresh execution. Missing routes are only absent from the chosen files. No automatic removal, test replacement or backend compatibility inference occurs. New routes enter the inventory on import.

Choose an endpoint and **Generate Missing Tests**. Confirm expected statuses and select supported gaps. The deterministic generator uses the saved sample and retained constraints. Some cases need a suitable body or a reusable authentication reference. The suite editor supports editing, adding and removing cases. Save a new suite or append to a suite linked to the same request. Server-side revision, scope, duplicate and credential checks apply. No test runs until explicitly requested in Testing.

## Diagnosis and exports

Use **Diagnosis** on a failed execution in History or inspect a failed test case in Testing. Findings distinguish observed outcomes from possible causes. The comparison links to an earlier passing execution when retained. Historical reruns use the existing confirmation and replay policies.

Groups use the execution resource, case, endpoint, source, environment, definition revision, configuration digest and failure category. An unversioned record remains individually inspectable. Suspected intermittency requires at least six comparable HTTP outcomes with two passes, two eligible failures and at least three pass/fail transitions. Infrastructure failures, cancellations, rate limits and access denials are excluded from this signal. The signal does not establish a root cause.

**Analyze with AI** opens Studio AI with the first failed case, a comparable earlier pass when available and the linked request. The existing context reducer limits transmitted fields and removes raw sensitive values. Consent, role, quota and provider policy checks still apply. No provider call is required for deterministic findings.

**Export coverage** downloads JSON, spreadsheet-safe CSV or PDF. Exports contain aggregate coverage and failure summaries, excluding request bodies, raw responses and replay inputs. The endpoint state filter applies to endpoints. Failure groups use the range, source, environment, method and search filters.

## Operations

Coverage uses existing PostgreSQL tables and server-side workspace authorization. No migration, worker, new service or additional environment variable is required. Deploy the updated application with the existing workspace persistence configuration and packaged report fonts. Studio AI remains optional.

Dashboard limits are 5,000 saved requests, 12,000 suite cases and 12,000 workflow steps, 10,000 recent executions and 25,000 projected results. The retained-revision check aggregates distinct case identities up to 25,000. The page flags truncated data. Endpoint and failure tables show 30 entries per page. The dashboard shows up to 500 groups. History comparison uses up to 200 matching configurations over the preceding 90 days. PDFs retain the existing 60-page limit.

Run the focused unit tests with `npm test -- tests/unit/coverage.test.ts`. The development smoke script `tests/live/coverage.mjs` requires the designated Neon hostname, matching direct and pooled URLs, a local application on port 32256 and the existing Playwright and Chromium paths. Set `STUDIO_COVERAGE_QUERY_ONLY=true` and run with `node --env-file=.env --conditions=react-server --import=tsx tests/live/coverage.mjs` for the database-only aggregation check. Both modes remove their disposable workspace and users.
