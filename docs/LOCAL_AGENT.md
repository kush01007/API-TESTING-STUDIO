# Local API Testing Agent

The Studio CLI runs private HTTP and HTTPS requests from a device you control. It makes outbound requests to Studio and approved API origins. It opens no inbound listener. The Workbench uses the shared engine for assertions, suites, workflows, regression and contracts. Local requests never fall back to Cloud.

## Install and pair

Use Node.js 22 or later. Build from a trusted checkout with the repository dependencies installed.

```sh
npm run cli:build
npm pack ./packages/cli
npm install -g ./api-testing-studio-cli-0.2.0.tgz
studio --version
```

The archive is a local build. Publish or distribute it only through an approved release channel. Use a verified account with workspace edit permission. Open **Manage → Integrations → Local Agents → Connect device**. Set the Studio origin explicitly. Use HTTPS in production. HTTP is supported for loopback development.

```sh
studio agent pair --server https://studio.example.com --profile laptop --name Laptop
studio agent start --server https://studio.example.com --profile laptop --allow http://127.0.0.1:3001
```

Paste the single-use code into the hidden pairing prompt. Check the fingerprint in the terminal against the one in Studio before approving. Codes expire after five minutes. Each profile holds one registration per server. Use separate profiles for multiple devices. The CLI stores the credential in Windows user-bound DPAPI, macOS Keychain or Linux Secret Service. Linux needs an unlocked keyring and `secret-tool`. Pairing fails if secure storage is inaccessible.

Keep the terminal running. Choose the device in **APIs → Execution target** or **Workflows**. The request toolbar also applies to Tests, Assertions and Regression. Selection is scoped to the account, workspace and project. An offline choice remains selected until you change it. Use **Sync evidence** only if the project may retain redacted evidence. A new browser session starts with synchronization off.

## Permissions and credentials

Repeat `--allow` for up to 16 exact origins. Include the scheme, host and port. The agent accepts loopback, RFC 1918 IPv4 and IPv6 unique-local addresses. Every DNS answer must be private and match the pinned startup set. A changed answer requires a restart and a fresh review. Prefer an explicit IP for services bound to only one address family. Public and link-local addresses, metadata destinations, selected infrastructure ports and cross-origin redirects are blocked. Redirects are opt-in and limited to five. The agent refuses redirects that would resend a body. Use `--ca path/to/dev-ca.pem` to supply a development CA for this process. Certificate and hostname checks remain enabled.

For credentials, set a process environment variable such as `LOCAL_API_TOKEN` outside Studio. Supply `--secret LOCAL_API_TOKEN` with **one** approved origin and use `{{LOCAL_API_TOKEN}}` in a bearer token, basic password, API-key header or request header. Choose a value of 8–2048 printable ASCII characters without spaces. The CLI substitutes the reference at dispatch. Keep local credentials out of URLs, payloads and Studio environment variables. The agent rejects responses containing recognizable echoes of the configured values. This check cannot identify every transformed secret. Approve only APIs you trust to return safe data. Session cookies and authorization response headers are excluded from the returned capture.

## Privacy and execution

Studio receives the response for inspection, variable extraction, assertions and contract evaluation. The encrypted PostgreSQL handoff is short-lived. Payloads are cleared on claim and results on consumption. The execution record includes source, device name, outcome, timing, counts and contract verdicts. Local response bodies, detailed assertions, target URLs and replay plans are excluded by default. Explicit synchronization retains redacted evidence under existing History permissions and size limits. Saved regression baselines are separate explicit writes. A baseline fingerprint includes the selected device. Return to the editor for a new local run.

History and Analytics support the Local Agent source. CLI, GitHub and scheduled runs retain their original source with device identity. Coverage can use linked definitions and retained verdicts. Endpoint matching, comparisons, failure diagnosis and reports are limited when evidence is withheld. Synchronization does not recover previous results.

Each device processes one request at a time, with a bounded queue, a 30-second request ceiling, a 256 KiB response limit and a 384 KiB outbound body limit. The browser has a two-minute total execution budget. Jobs are signed, scoped, expiring and single-use. A lost lease or disconnected device can leave a remote operation with an uncertain outcome. Check the target before repeating a write. Cancellation stops further dispatch and requests that the CLI abort an in-flight socket. It cannot undo an operation already accepted by an API.

## Headless execution

Use a dedicated trusted host with private API access. Pair a separate profile and explicitly opt in to unattended execution.

```sh
studio agent start --server https://studio.example.com --profile runner --headless --workspace WORKSPACE_UUID --project PROJECT_UUID --types suites,workflows,baselines,request --allow https://api.internal:8443 --ca dev-ca.pem
studio run suite --server https://studio.example.com --id SUITE_UUID --device DEVICE_UUID --contracts
```

Use a personal execution token for the same project and account. Supply it through the existing CLI credential store or CI secret. Headless registration does not permit browser jobs. Set **Schedules → Execution** to the authorized agent, approve the saved target and use zero retries. The existing PostgreSQL worker dispatches jobs. Offline jobs remain subject to the existing queue expiry and can fail when claimed. A workspace token cannot select a personal device.

For GitHub Actions, use the reusable workflow with the `device` input or the generated caller’s `STUDIO_LOCAL_DEVICE` repository variable. Pin the reusable workflow and supply a verified 0.2.0 tarball and SHA-256. The agent must run on a trusted self-hosted machine within the private network. The GitHub job can submit through Studio without direct API access. If the job itself needs private network access, use a trusted self-hosted runner. Do not expose device credentials to untrusted workflow code.

## Deployment and troubleshooting

Apply the additive `20261229000000_local_agents` migration once through the normal deployment process. Use the existing workspace database, verified accounts, canonical Studio origin and shared `STUDIO_ENVIRONMENT_KEY`. Use the existing CI worker, PostgreSQL controls and verified production egress settings for headless work. Restrict access to the application and its database. Keep the CLI and server protocol versions aligned.

Use `studio agent status` and `studio agent diagnose --allow ORIGIN` with the original server and profile. Check the allowed port, DNS, certificate and workspace scope. An expired credential requires a new pairing. **Rotate credential** replaces the old credential on approval. **Disconnect** or `studio agent stop` ends the session. **Revoke** removes access. `studio agent remove` also deletes the local registration. Credentials expire after 30 days.

Verification uses `tests/unit/local-agent.test.ts`, `node --import=tsx tests/live/local-agent-https.mjs` and the guarded disposable development fixture in `tests/live/local-agent.mjs`. Windows DPAPI and Chromium were exercised. macOS Keychain, Linux Secret Service and a deployed GitHub Actions runner require separate release verification.
