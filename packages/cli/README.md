# API Testing Studio CLI

Requires Node.js 22 or later. Install a verified release tarball with `npm install --global ./api-testing-studio-cli-0.1.0.tgz`.

```sh
studio --help
studio auth login --server https://studio.example.com
studio list suites --server https://studio.example.com
studio run suite --id YOUR_SUITE_UUID --json-out results.json --junit-out results.xml --server https://studio.example.com
```

Interactive login stores the token by server and profile in macOS Keychain, Linux Secret Service, or Windows user-bound DPAPI. CI loads `STUDIO_TOKEN` from the secret store. Keep project and environment IDs in an optional `studio.config.json` and tokens out of source control.
