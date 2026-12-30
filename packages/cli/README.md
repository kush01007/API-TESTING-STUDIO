# API Testing Studio CLI

Use `studio list contracts`, `studio compare --id CONTRACT_UUID --from 1 --to 2 --fail-breaking`, or `studio contracts --fail-breaking`. Add `--contracts` to a hosted run to check approved contracts and fail on confirmed violations. See [API contract testing](../../docs/API_CONTRACTS.md).

Requires Node.js 22 or later. Install a verified release tarball with `npm install --global ./api-testing-studio-cli-0.2.0.tgz`.

Use `studio agent pair` and `studio agent start --allow http://127.0.0.1:3001` for interactive use. Headless execution requires an explicitly scoped agent and `studio run ... --device UUID`. See [Local Agent setup](../../docs/LOCAL_AGENT.md).

```sh
studio --help
studio auth login --server https://studio.example.com
studio list suites --server https://studio.example.com
studio run suite --id YOUR_SUITE_UUID --json-out results.json --junit-out results.xml --server https://studio.example.com
```

Interactive login stores the token by server and profile in macOS Keychain, Linux Secret Service, or Windows user-bound DPAPI. CI loads `STUDIO_TOKEN` from the secret store. Keep project and environment IDs in an optional `studio.config.json` and tokens out of source control.
