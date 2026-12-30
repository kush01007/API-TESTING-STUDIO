# Smart API Discovery

Use **Record changes in Coverage** after reviewing a comparison to flag affected saved tests. See [API coverage and failure diagnosis](API_COVERAGE.md).

Open **Import → Source Code** in a project with Owner or Editor access. Paste a snippet, upload files or a ZIP, or select repository files. Choose the language and framework manually when detection is ambiguous. Select the destination project and folder, set the base URL and analyze. Use the same source name and project when comparing a later selection.

**Review** shows the file, line, linked handler and available field evidence. Edit the relative path, path and query parameters, sample body, expected status and optional bearer variable. Empty query values start disabled. Use a literal HTTP(S) base or a reference such as `{{baseUrl}}`. Resolve missing values in the request editor before execution. Follow existing outbound policy for any subsequent sends.

**Generate Tests** uses the deterministic generator. Confirm a 2xx success code. Add a failure status to propose missing required fields, data type, email and supported boundary cases. A bearer reference and missing-credentials status enable a missing-authentication case. Required typed response fields can supply response assertions. Samples and inferred constraints need review. Approve the request or request and tests, then import up to twelve selected endpoints. Cases are saved as a native manual suite linked to the request. Import never executes requests. Open Testing and select the saved suite.

## Static patterns

The analyzer uses bounded text matching. The fixtures cover the following examples.

| Framework | Recognized examples |
| --- | --- |
| Express | Literal `app.get`, router methods, simple `use` mounts and default-import aliases |
| Next.js | Named HTTP exports in App Router route files, including single dynamic segments |
| NestJS | Controller prefixes and HTTP method decorators |
| Fastify | Literal method calls and simple route objects |
| FastAPI | HTTP decorators, router prefixes and explicit status codes |
| Flask | Route decorators with a literal method |
| Django | Literal paths linked to a view with an explicit request method comparison |
| Spring Boot | Request mapping prefixes and HTTP mapping annotations |
| ASP.NET Core | Minimal API Map methods, controller attributes and simple path constraints |
| Laravel | Literal Route calls, simple prefix groups and selected validation strings |
| Gin | HTTP methods and literal groups |

Static registrations are source observations. Linked declarations, middleware and data shapes are best-effort evidence. The analyzer recognizes selected named functions, simple types, Zod declarations and common request access patterns. It cannot resolve arbitrary imports, generated routes, conditional registration, custom validation, runtime configuration or all nested schemas. Dynamic and unsupported registrations can produce warnings or be missed. Review results against the actual API contract.

The optional **Ask Studio AI** action passes a selected source excerpt into the existing Assistant. It uses the same scoped approval, minimization, redaction and Standard or Strict policy as other attachments. Review the excerpt before sharing. AI output requires separate review and cannot directly change the discovery results.

## Changes and storage

Studio records source name, route identity, framework, file location, optional commit and a fingerprint of discovered constraints in the imported request configuration. Raw source is held in memory for the current import. A later scan compares previously imported routes to the selected files and identifies added, modified, unchanged and missing entries. A partial scan can report missing routes. Linked suite names identify tests to review. Duplicate requests require explicit copy approval. Existing requests and suites are preserved. A fresh import creates separate resources.

## Limits

A scan accepts up to 40 files, 128 KiB each and 1 MiB total. ZIP input is limited to 2 MiB, 1,000 entries, regular stored or deflated source files and a 100:1 expansion ratio. Traversal, links, encryption, invalid checksums and malformed archives are rejected. Source files must be UTF-8. Exclusions include hidden directories, build output, dependency folders and known credential filenames. Static analysis has a cooperative time budget and a limit of 120 routes. The API permits four concurrent analyses per server process and one per account. A project may contain up to 5,000 requests for duplicate checking.

## GitHub App setup

Public repositories can be opened by owner and repository name without an app. For private access, register a GitHub App with repository **Contents read-only** and **Metadata read-only**, no write permissions, and install it on the intended repositories. Set the callback to `APP_URL/api/workspace/source/github`. Use the existing Studio origin and encryption key, plus server-only `GITHUB_APP_CLIENT_ID` and `GITHUB_APP_CLIENT_SECRET`. Enable expiring user tokens. No private signing key or webhook is required for this user authorization flow.

The callback uses state and PKCE. An encrypted HttpOnly cookie binds access to the Studio session, account and workspace for at most eight hours. Reconnect after expiry. Disconnect clears local access and attempts token revocation. The server only reads GitHub API listings, Git trees and selected regular blobs. Branch changes require refreshing the revision. The repository browser lists up to ten installations, 100 repositories per installation, 100 branches and 500 source paths. Narrow large trees by directory or upload selected files.

[GitHub App user authorization](https://docs.github.com/en/apps/creating-github-apps/authenticating-with-a-github-app/generating-a-user-access-token-for-a-github-app) · [Accessible repositories](https://docs.github.com/en/rest/apps/installations) · [Git trees](https://docs.github.com/en/rest/git/trees) · [Token revocation](https://docs.github.com/en/rest/apps/oauth-applications)

## Verification

The focused Chromium script in `tests/live/source-discovery.mjs` checks viewer and unknown-project denial, pasted source, review, native request and suite creation, duplicate protection and re-analysis. It uses disposable development records with the same endpoint guard and browser configuration as [Core Workbench UX](CORE_WORKBENCH_UX.md). GitHub tests use controlled responses. No live GitHub App credentials were configured. No database migration is required.
