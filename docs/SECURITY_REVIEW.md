# Task 23 security review and production readiness

## Scope and findings

This review used the current Workbench, its server routes and services, the existing test suite and disposable development fixtures. It did not exercise third-party targets, deployed infrastructure or existing user records. The results are application-level checks.

| Area | Classification and findings |
| --- | --- |
| Authentication | Existing password hashing, generic login failures, verification, recovery and session rotation are covered by tests. Google uses a signed challenge, state, nonce and PKCE. Linking requires the signed-in identity and password confirmation. Password changes revoke sessions. Production cookies use the host prefix, Secure, HttpOnly and SameSite=Lax. Session expiry is seven days. |
| Account transitions | Fixed a logout path that bypassed cleanup. Workbench requests carry the expected account ID. A mismatch with the cookie identity is rejected before workspace operations. An account ID cannot grant access. Other tabs receive an invalidation signal and reload. The session list clears on failed refresh and offers Retry. |
| Membership | Existing workspace access checks use the authenticated user and current membership. Writes lock the workspace before authorization. Editors can change resources, viewers have read access and owner-only operations retain their checks. Invitations are recipient-bound, expiring and revocable. The catalog reports the current role to the Workbench so recovery can require fresh edit access. |
| Browser protection | Added frame restrictions, MIME sniffing protection, no-referrer, permissions policy and a production content policy. Disabled the framework identification header and excluded GitHub callback queries from Next request logs alongside Google. The CSP permits inline bootstrap scripts and styles for static pages. It restricts origins and framing but has limited protection against inline script injection. |
| Execution | Existing hosted execution validates destination and DNS answers, pins connections, checks redirects, uses TLS verification and enforces limits. Request, assertions, suite, workflow and regression routes share authorization and transport. Contract checks consume execution evidence. Scheduling, monitoring and CLI/CI use the existing PostgreSQL queue, scoped credentials, cancellation and leases. Uncertain running jobs require review before another submission. |
| Local Agent | Existing pairing, account-bound device credentials, local origin permissions, session checks and headless scopes remain in place. Invalid or unreadable stored target preferences now require an explicit choice. Disconnected or revoked agents remain unavailable. Device credentials stay in the CLI's supported OS stores. |
| Secrets and evidence | Environment secrets use row-bound authenticated encryption. Reports and retained evidence use the existing sanitization paths. The browser retains sensitive editor and response data in memory. Redaction is heuristic. Arbitrary text, URLs, uploaded files and provider responses may contain secrets that pattern matching misses. Treat exports as sensitive. |
| Integrations | Reviewed bounded imports, local references, source analysis, archive path and size validation, GitHub session binding, CLI credentials and notification destinations. Source discovery reads text and does not execute submitted source. GitHub and notifications use their own scoped integration policies. No new provider calls were made. |
| AI | Existing Standard and Strict policy checks, scoped consent, quota reservations, minimized context and review before applying proposals remain. Consent is limited to 64 in-memory approvals. Team AI settings changes now appear in **Manage → Activity** without keys or prompts. Treat imported text and model proposals as untrusted. |
| Audit coverage | Membership, invitation and resource activity is paginated for team members. Credential lifecycle events and contract reviews already have separate records. Account session inventory shows active sessions. Persistent private login, password, device and revocation history and security notifications remain incomplete. Avoid exposing private account events to a team activity feed. |

## Browser recovery

**PostgreSQL** remains authoritative for project data, membership, saved revisions and per-project environment selection. A deep link takes precedence over the last location. On a bare Workbench URL the browser can select a previously used workspace from the authenticated membership list and restore a project after the catalog loads.

**LocalStorage** holds lightweight layout preferences, theme, scoped saved tab references and order, last location, execution target and an account-change signal. **SessionStorage** holds recent IDs, a per-tab recovery namespace and the existing blank-template fallback. Resource references are untrusted. A stored execution target is a preference that must still pass device authorization.

**IndexedDB** uses a versioned recovery store scoped by account, workspace, project and tab. It keeps up to ten eligible drafts per scope and 24 scopes. Entries expire after 24 hours and are pruned on store access. New tabs can recover the newest matching projection. An unavailable or full store leaves the editor usable. No cache replaces the server catalog.

- Only validated HTTP methods, bounded timeouts, resource IDs, saved revision timestamps and a small allowlist of loopback and example URLs can be recovered. Unchanged saved URLs come from the server.
- Arbitrary hostnames, path values, query strings, fragments, credentials, request names, bodies, custom headers, cookies, files, secrets, environment values and execution evidence are excluded. Editing a previously eligible draft into a sensitive shape removes its recovery entry.
- Recovery requires a current editor or owner role, a project returned by the server and a matching authoritative revision for saved requests. A revision mismatch opens the newer server version with feedback. The **Recovered** indicator appears beside Save. Recovered changes cannot trigger Auto Save until the user edits them again.
- Logout and account changes invalidate recovery data and scoped navigation. A detected denial clears the affected scope. Execution target preferences remain account-scoped to avoid silent cloud fallback. Membership checks and server authorization remain essential. An offline browser cannot receive immediate revocation, and expired data may remain on disk until the next store access.
- Browser storage provides no confidentiality against a compromised profile or same-origin script. The recovery projection deliberately excludes free-form content. Save important drafts explicitly. Concurrent windows do not merge edits. Server revision checks remain the conflict boundary. [OWASP browser storage guidance](https://cheatsheetseries.owasp.org/cheatsheets/HTML5_Security_Cheat_Sheet.html)

## Performance comparison

The Analytics query previously performed a separate project lookup before the aggregate. A scoped project CTE now gates the aggregate in one statement. A valid empty project returns zero counts and an inaccessible project returns 404. Both paths were checked against disposable development records.

| Measurement | Task 22 p50 / p95 (ms) | Task 23 p50 / p95 (ms) |
| --- | ---: | ---: |
| Analytics | 238 / 327 | 161 / 294 |
| Workbench ready | 1,186 / 4,382 | 710 / 2,098 |
| First byte | 865 / 3,879 | 397 / 1,646 |

The Analytics fixture used 400 requests, 1,600 runs and five passes. Samples were 149, 153, 161, 186 and 294 ms. The original pre-Task 22 result was 181 / 294 ms. The browser used three production navigations, eight restored tabs and 1,200 intercepted catalog rows. The five initial API calls and 43 mounted Explorer rows remained stable. Decoded JavaScript rose from 1,252,191 to 1,260,137 bytes (0.6%) across 17 resources. The slowest navigation spent 1,646 of 2,098 ms waiting for the first byte. Authentication, connection acquisition and account/workspace reads are still on that path. These samples include network variation. They show a faster run without isolating a permanent startup improvement. [Task 22 methods](PERFORMANCE.md)

## Verified checks

- Vitest passed all 359 tests across 42 files, including the new recovery, stale-account and Analytics boundary checks. TypeScript, full ESLint, CLI build and Next production build passed.
- Local Chromium checked desktop Light and narrow Dark, keyboard access to **Account settings → Sessions**, Security, recovery after refresh, cache removal after a sensitive edit, account switching, viewer isolation, stale account rejection and revocation. The production response headers were checked and both development pages returned 404.
- A separate session check confirmed corrupt target preferences kept Send disabled. It revoked a second session, confirmed the row was gone and verified that sign-out invalidated the original session and removed the browser recovery store. The loopback test harness supplied the configured HTTPS origin for the logout request. It did not validate deployed TLS or proxy behavior.
- These fixtures used disposable accounts, sessions, workspaces and projects on the designated development database. Cleanup removed their records. No new migration or runtime configuration was required.

## Deployment and follow-up

- Updated Next.js and its ESLint configuration from 16.4.6 to 16.5.2 following the official release. Updated the sandbox dependency tree to body-parser 2.4.0 and qs 6.17.2. Review the lockfile and use a reproducible install. [Next.js security release](https://nextjs.org/blog/december-2026-security-release) · [Headers](https://nextjs.org/docs/app/api-reference/config/next-config-js/headers) · [CSP](https://nextjs.org/docs/app/guides/content-security-policy)
- The production dependency audit still reports four high-severity entries involving Prisma, its configuration package and the pinned effect and mysql2 dependencies. The suggested Prisma 6 downgrade would change the current Prisma 7 architecture. Keep the CLI and build tooling out of serving images where practical. Verify the deployed dependency tree and test a compatible vendor fix before release. [effect advisory](https://github.com/advisories/GHSA-7589-6fvf-x4pw) · [mysql2 advisory](https://github.com/advisories/GHSA-f763-mv98-7rv9)
- Verify the canonical HTTPS origin, proxy headers, HSTS at the edge, restrictive database access, the shared encryption key, worker health and outbound egress restrictions. Check actual access logs for OAuth queries, credentials, cookie values and request bodies. Require a tested encrypted backup and restore procedure with separately protected key recovery.
- Authentication throttling is process-local. Public multi-instance deployment requires a shared limiter and expired-session and token cleanup. MFA remains a separate account recovery and enrollment project. Operator checks should cover provider consent, email delivery, GitHub permissions, approved webhook destinations, CLI distribution integrity and the real agent credential store.
- Prioritize a nonce-based CSP for eligible dynamic routes, a private account security event history, distributed authentication limits and production startup traces. Measure mixed Analytics workloads and pool wait time. These checks do not establish production security or penetration-test coverage.

## Reproduction

Use the existing development-only fixture guards and local setup in the performance guide. Set `STUDIO_ANALYTICS_ONLY=true` for the database comparison. For the production Chromium fixture use `STUDIO_STARTUP_ONLY=true`, `STUDIO_SECURITY_ONLY=true` or `STUDIO_SESSION_ONLY=true` individually. The authenticated modes use a local server with matching canonical HTTPS `APP_URL` and `STUDIO_ORIGIN` configured as `https://studio.example.test`, loopback listening, workspace persistence enabled and external execution disabled. These modes require the existing schema and the explicitly designated development endpoint. No test should run against production records.
