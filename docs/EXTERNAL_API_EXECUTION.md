# External API execution

The Workbench can send HTTP and HTTPS requests to public destinations permitted by the deployment. A verified account needs a live session, Owner or Editor access and an authorized project. Public mode grants access automatically through membership. Restricted mode also requires both allowlists. The API Client, generated and saved suites, assertions, workflows, regression and History reruns use the same transport. Import and save preserve drafts. Execution validates the resolved URL under current policy.

## Configuration

Set these server variables before restarting the application. The default is disabled.

| Environment variable | Value |
| --- | --- |
| `WORKSPACE_PERSISTENCE_ENABLED` | `true` |
| `STUDIO_EXTERNAL_API_ENABLED` | Global opt-in. Defaults to `false`. |
| `STUDIO_EXTERNAL_API_POLICY` | `public` or `restricted`. Defaults to `restricted`. |
| `STUDIO_EXTERNAL_API_CONTROL` | Defaults to `postgres`. Explicit `local` is available only during development. |
| `STUDIO_EXTERNAL_API_WORKSPACES` | Comma-separated workspace UUIDs, required in Restricted mode. Leave empty in Public mode. |
| `STUDIO_EXTERNAL_API_ORIGINS` | Comma-separated exact public origins, required in Restricted mode. Use lowercase canonical origins with scheme and any non-default port. Leave empty in Public mode. |
| `STUDIO_EXTERNAL_API_PORTS` | Comma-separated allowed ports. Defaults to `80,443`. |
| `STUDIO_EXTERNAL_EGRESS_VERIFIED` | Set to `true` in production only after validating the deployment's egress controls. |
| `STUDIO_EXTERNAL_EGRESS_IPV4`, `STUDIO_EXTERNAL_EGRESS_IPV6` | Production source address assigned to the isolated egress interface, one or both families. |
| `STUDIO_EXTERNAL_EGRESS_DNS` | One to four trusted resolver IPs, using the provisioned source-address families. |
| `DATABASE_URL`, `DIRECT_URL` | Shared PostgreSQL pool and direct migration connection. Workers use the same database. |
| `STUDIO_ORIGIN` and `APP_URL` | The same canonical HTTPS application origin in production |

In Restricted mode the configured origin list is shared by the approved workspaces. Missing mandatory settings or invalid values leave execution unavailable. Use HTTPS for APIs carrying sensitive data.

The following optional environment values adjust the initial bounds. Byte values apply to serialized bodies. Existing JSON envelope, editor, schema, upload and history capture limits still apply.

| Suffix after `STUDIO_EXTERNAL_` | Default | Maximum |
| --- | ---: | ---: |
| `REQUEST_BYTES` | 393216 | 393216 |
| `UPLOAD_BYTES` | 262144 | 262144 |
| `WIRE_RESPONSE_BYTES` | 262144 | 1048576 |
| `DECODED_RESPONSE_BYTES` | 262144 | 262144 |
| `DNS_MS` | 2000 | 10000 |
| `CONNECT_MS` | 4000 | 15000 |
| `REQUEST_MS` | 30000 | 60000 |
| `RUN_MS` | 60000 | 120000 |
| `REDIRECTS` | 3 | 5 |
| `CASES` | 25 | 25 |
| `STEPS` | 10 | 10 |
| `GLOBAL_CONCURRENT` | 12 | 32 |
| `ACCOUNT_CONCURRENT` | 2 | 8 |
| `WORKSPACE_CONCURRENT` | 5 | 16 |
| `ACCOUNT_HOPS_PER_MINUTE` | 60 | 300 |
| `WORKSPACE_HOPS_PER_MINUTE` | 180 | 900 |
| `DESTINATION_HOPS_PER_MINUTE` | 60 | 300 |
| `GLOBAL_HOPS_PER_MINUTE` | 600 | 3600 |
| `HOPS_PER_RUN` | 40 | 100 |
| `RETENTION_HOURS` | 24 | 168 |

Use positive integers. `REDIRECTS` also accepts zero. PostgreSQL atomically meters group starts and approved hops in separate fixed-minute buckets. Each hop, including a followed redirect, consumes account, workspace, hostname, global and run budgets before DNS. The pinned IP consumes its own destination budget before connection. Concurrency applies per account, workspace and deployment to request, suite and workflow groups. Keep limit settings identical across replicas.

Every external run has a client-generated UUID in `X-Studio-Execution`. Ownership is scoped to account and workspace, and hops verify the authorized project, membership, session and suspension state. Duplicate identities return 409 during retention. Persisted History also detects reuse of recorded identities. Cancellation can reach any replica. A single renewal check per active worker runs about every 1.5 seconds, and a worker aborts on a lost or revoked lease. Runs are released on completion. Crashed workers free their slots after at most 12 seconds without renewal. Database errors prevent new outbound connections. Limits use 429, suspension uses 423 at admission, and unavailable coordination uses 503. Structured log categories omit URLs, payloads and credentials.

## Transport and evidence

- Requests pass the destination and port policy after variable substitution. Strict URL parsing rejects embedded credentials and ambiguous authority syntax. Both DNS address families are resolved. Every returned address must be public. The transport rejects unresolved names and disallowed special-use networks, including platform metadata destinations.
- Each hop uses a new direct Undici client. Its lookup returns only the first validated IP compatible with the provisioned egress interface. The original HTTP origin and TLS hostname are preserved. Certificate verification is mandatory. Caller-supplied transport, proxy, forwarding and Studio headers are disallowed. Studio session cookies are rejected. A failed connection requires an explicit retry.
- Redirects default to off. Request settings allow an editor to follow a bounded number of hops. Each candidate must satisfy the same destination rules. HTTPS downgrades, loops and upload replays stop at the redirect response. Eligible cross-origin GET or HEAD redirects clear supplied headers and query values. The inspector shows the status, origins and whether each hop was followed. The local sandbox captures redirects with its existing behavior.
- Encoded and decoded response bodies have separate byte limits. The external transport accepts identity, gzip, deflate and Brotli and closes the socket when a limit or deadline is hit. The response panel shows target HTTP status separately from transport failures. Details show available response byte counts and redirect history.
- Workbench evidence uses the shared credential redactor. Use Auth or Secret variables for credentials so the redactor can identify their values and aliases. The redirect inspector records origins and omits raw redirect URLs. Import and generation previews prepare data without opening outbound connections. The development sandbox is confined to its exact loopback origin.

Undici 7.30.5 provides an isolated HTTP client with explicit connection lookup and stream lifecycle on Node 22. ipaddr.js 2.5.0 classifies IP addresses and matches special-purpose ranges. The engine keeps a transport interface so assertions, tests and workflows remain independent of Next.js and persistence. [Undici support policy](https://github.com/nodejs/undici#long-term-support) · [ipaddr.js](https://github.com/whitequark/ipaddr.js)

## Deployment requirements

Run on Node 22 or newer in a long-lived host or container with a dedicated source interface or address. Apply the additive Prisma migration to the deployment database before enabling execution. Allow enough host request time for the configured run deadline plus History persistence. Keep operator database credentials off web workers. Supply the same `STUDIO_ENVIRONMENT_KEY` on every worker when using encrypted environments. Regression receipts use this shared key when configured, or derive a separate signing key from the shared application database connection.

Install an outbound default-deny rule set for traffic from the execution source addresses. Permit UDP and TCP 53 only to the designated resolvers. For HTTP, reject loopback, internal and special-use destinations in both families, including cloud metadata, control-plane subnets and internal services addressed through public ranges. Match the effective destination at the egress gateway after any translation. Then allow TCP only on the configured public destination ports. Deny unused address families and keep database, email and other platform traffic on separate, least-privilege paths. Independently validate the network rules and source routing from the deployed runtime before setting `STUDIO_EXTERNAL_EGRESS_VERIFIED=true`. Startup configuration checks the bound addresses and resolver families. The flag records the operator's verification. [OWASP SSRF Prevention Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Server_Side_Request_Forgery_Prevention_Cheat_Sheet.html) · [IANA IPv4 registry](https://www.iana.org/assignments/iana-ipv4-special-registry/iana-ipv4-special-registry.xhtml) · [IANA IPv6 registry](https://www.iana.org/assignments/iana-ipv6-special-registry/iana-ipv6-special-registry.xhtml)

A trusted database operator can suspend or restore an account, a workspace or the whole deployment. The operation and audit row commit together. Use `npm run execution:access -- HOST suspend account UUID`, `HOST restore workspace UUID`, or `HOST suspend global` with the exact `DIRECT_URL` hostname. This CLI is separate from workspace administration. Ordinary traffic prunes expired control records in bounded batches. Schedule `npm run execution:access -- HOST cleanup` if an idle installation needs expiry cleanup. Existing execution history has its own retention.

New hosted background and CI entry points must obtain the same scoped lease and use the same transport before making target requests.

## Implementation files

- `src/lib/security/outbound-{config,destination,quota,store,transport}.ts` and `src/features/playground/execution-control.ts` enforce policy, session and lease checks and the network transport.
- `prisma/migrations/20261220000000_distributed_outbound_controls/` adds service-specific tables and quota functions independently of History. `prisma/outbound-access.ts` manages suspensions and audit events.
- Hosted execution routes inject the shared transport into the existing request, test, workflow and regression runners. The Workbench exposes availability through its existing request controls.
- `tests/unit/outbound-transport.test.ts`, `tests/live/external-api.mjs` and `tests/live/outbound-worker.ts` cover transport, scoped admission and cross-process cancellation.

## Verification

- The migration was applied on the designated Neon development endpoint. Prisma reported the schema up to date. Live verification used and removed disposable records.
- Public mode worked with an unlisted workspace and empty allowlists. Signed-out requests, Viewer execution and mismatched projects were denied. Suspension and duplicate execution returned their expected statuses. Concurrent clients shared admission and rate limits, and an expired lease freed its slot. A separate worker aborted when the Workbench cancelled its lease.
- Chromium sent a credential-free HTTP request, showed response byte details, rejected a blocked destination and cancelled a development-sandbox request. It ran generated tests and a workflow against the authorized HTTPS endpoint. Light, Dark and System settings and keyboard focus were exercised at desktop and narrow widths.
- Direct Workbench API checks also exercised HTTPS History replay, assertions and regression. Controlled tests cover DNS and TLS failures, redirect policy, timeout cleanup, body limits and a failed shared admission before connection.
- TypeScript, ESLint and the production build passed. The full Vitest run passed 253 of 254 tests. After correcting the ordinary session query shape, all 23 affected account and transport tests passed. The built app returned 404 for development-only routes and hosted sends with unverified egress.
- Production firewall provisioning and end-to-end verification of the deployed egress path remain deployment prerequisites.
