# CLI and GitHub Actions

## Install and authenticate

Use Node.js 22 or newer. From the repository, run `npm run cli:build`, then `npm pack ./packages/cli`. Install the resulting archive via `npm install --global ./api-testing-studio-cli-0.2.0.tgz`. For GitHub Actions, make the versioned package available from your approved npm registry or host the archive at an HTTPS release URL. Set repository variables `STUDIO_CLI_TARBALL` and `STUDIO_CLI_SHA256` together to use a digest-verified archive.

In Workbench, open **Manage → Access tokens**, choose a project, then select Read or Read and execute. A personal token acts with the account's current workspace permissions. A team Owner can issue an independent workspace automation token. Workspace automation tokens belong to the workspace even when the issuer leaves. Rotation revokes the old value and reveals a replacement once. The database stores the token hash, prefix, expiry, usage and administrative audit events. The Workbench signed-in session cannot be replaced by a bearer token for account administration.

```sh
studio auth login --server https://studio.example.com
studio auth status
studio list projects
studio list environments
studio list suites
studio list cases --id SUITE_UUID
studio run suite --id SUITE_UUID --case CASE_ID --environment ENVIRONMENT_UUID
studio run suite --id FIRST_SUITE_UUID --id SECOND_SUITE_UUID --json
studio run workflow --id WORKFLOW_UUID --json-out run.json --junit-out run.xml
studio run regression --id BASELINE_UUID
studio status EXECUTION_UUID
studio cancel EXECUTION_UUID
studio report EXECUTION_UUID --format junit
studio auth logout
```

Set the server in `STUDIO_SERVER` or `studio.config.json` for commands after login. Example configuration

```json
{
  "profile": "team",
  "profiles": { "team": { "server": "https://studio.example.com" } },
  "timeout": 600
}
```

Command options take precedence over environment settings, then configuration. Environment tokens override secure OS storage. macOS uses Keychain, Linux uses Secret Service when available, and Windows uses user-bound DPAPI. `auth login --stdin` accepts hidden piped input. `auth logout` clears local storage. Revoke the credential in the Workbench to disable it on the server. CI supplies the token through `STUDIO_TOKEN`. Keep secrets out of command arguments and config files.

The CLI can submit without waiting via `--detach`. Multiple selected suites run sequentially. JSON mode reserves stdout for machine output, and progress goes to stderr. Exit 0 represents success, 1 failed assertions, 2 execution or configuration error, and 3 cancellation. `--key UUID` safely resumes an individual submission using exactly the same inputs. Status and cancellation require the originating credential, while editors can view and cancel active workspace jobs in History.

Runtime overrides use `STUDIO_OVERRIDES_JSON`. Specify an environment, and supply only its enabled text, numeric or boolean variables with matching types. Secret fields retain their stored values. Overrides are ephemeral, encrypted with the queued snapshot, and redacted from evidence. The environment revision is checked at dispatch and a changed or deleted environment requires a fresh submission.

## GitHub Actions

Use **Manage → Integrations** to select a project, definition and optional environment or test case. Enter the repository that distributes the reusable workflow and its full commit SHA. Add `STUDIO_TOKEN` to GitHub Actions secrets and set `STUDIO_SERVER` as a repository variable. Save the generated caller under `.github/workflows/`. The first-party Actions dependencies and the reusable workflow references are pinned. Trusted same-repository pull requests can opt in. Forks and `pull_request_target` are excluded, and the workflow runs without checking out repository code. Configure protected branch and workflow review policies in the consuming repository. Run logs, summaries and JSON/JUnit artifacts are available after a job runs. Reported repository, branch, commit and run metadata are client assertions only. [GitHub Actions secure use](https://docs.github.com/en/actions/reference/security/secure-use)

For private API access, use a personal project credential and a scoped headless device. See [Local Agent setup](LOCAL_AGENT.md) for `--device`, runner permissions and the verified tarball requirements.

For local CI-style execution, install the tarball in an isolated directory, supply `STUDIO_SERVER` and `STUDIO_TOKEN` through the process environment, then run the same `studio run` command. `tests/live/cli-ci.mjs` exercises this with a disposable workspace. The package and GitHub workflow still require an approved release to become publicly installable.

## Deployment and API

Apply the additive CLI/CI migrations to the deployment database. Set up the environment encryption key, PostgreSQL and [verified production egress](EXTERNAL_API_EXECUTION.md). Run `npm run build` and `npm start` for the web service. Start one or more worker processes with `npm run execution:worker` using the same database, policy, encryption key and source-address settings. Set `NODE_ENV=development` explicitly for a controlled local worker. A usual worker processes all eligible workspaces. Operators can optionally dedicate a worker with `STUDIO_CI_WORKSPACE_SCOPE`; that worker claims, sweeps and advertises readiness only for that workspace.

The versioned `/api/v1` API accepts bearer credentials and returns queued, running, passed, failed, error and cancelled states. Use `GET /auth` and `GET /catalog`, submit with `POST /executions` and a UUID `Idempotency-Key`, or use the resulting execution ID for status, cancellation and reports. Unavailable workers return 503 for new submissions. Queue saturation returns 429. A key conflict returns 409. PostgreSQL serializes submission capacity checks and claims jobs using row locks. Workers renew job and outbound leases, and a crashed running job becomes an uncertain error. An outbound admission denial before the first request can return to the queue. A potentially completed external request is never automatically replayed. A worker on shutdown stops claiming, aborts its active execution and withdraws readiness. `STUDIO_CI_RETENTION_DAYS` sets queue-result retention from one to 30 days. Retained Workbench History has its own lifecycle.

Execution continues to use project scope, current credential authorization and revocation, destination validation and connection pinning, shared concurrency and budgets, and response redaction. A browser-enforced workstation or sandbox address is outside the hosted CI transport.

## Verification

- TypeScript, ESLint, the production build and Git whitespace checks passed. Vitest passed 257 tests across 33 files. The targeted follow-up passed 29 tests after separating shared request parsing from browser components.
- Both migrations were applied on the designated Neon development endpoint. Prisma reported the schema up to date. The scoped fixture worker processed only disposable workspace jobs, and the fixtures were removed.
- npm packed only the CLI entry point, credential-store code, manifest and README. The tarball installed in isolation and its installed command reported version 0.1.0.
- A live installed CLI run used a verified automation credential and a credential-free HTTPS GET to the approved Example Domain. It produced retained History, JSON and JUnit reports and a GitHub-style job summary. Live checks covered idempotency, role changes, cross-project denial, rotation, expiry, worker readiness, queue saturation, queued cancellation and recovery of an expired running claim.
- The built app denied unauthenticated automation requests, hid the development-only routes and kept external execution disabled without production egress. `GET /api/v1/health` can be used with an authorized scoped credential to check worker availability.
- Chromium exercised the built app's integration controls, YAML download, access-token dialog and GitHub History link in Light, Dark and System themes at desktop and narrow widths. A browser teardown diagnostic exposed a disposable session cookie. The session and its fixture were removed, and the rerun passed with clean teardown.
- Actual GitHub-hosted execution, macOS and Linux interactive storage, and the deployed production firewall are deployment-dependent verification.
