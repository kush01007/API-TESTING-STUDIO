# API contract testing

Open **Testing → Contracts** in a project. The request toolbar also opens Contracts for the selected saved request. In **Import → OpenAPI**, use **Use as contract** to reuse the specification currently in the editor. Existing request imports keep their endpoint metadata. Older projects without a retained specification need the original document for the first version.

## Import and approval

1. Choose **Import contract**, enter a name and version label, then paste JSON or YAML, upload a file, or select a GitHub specification. GitHub uses the existing read-only repository browser and rechecks the chosen branch revision when saving. A changed branch requires a new review.
2. Choose **Validate specification** to inspect supported operations, warnings and changes. **Save version** creates an immutable operation snapshot. A new version never replaces an earlier snapshot, saved request, suite or baseline.
3. Open **Compare** and choose the old and new versions. Expand a change to see the rule, evidence and potential impacts. Acknowledge breaking changes before promoting a replacement baseline. **Versions** keeps approval and acknowledgement history and links back to each comparison.
4. Choose **Approve baseline** explicitly. Only an approved baseline can enable automatic checks. **Overview** controls reporting, enforcement and CI policies. Project editors can import, approve, configure and link. Viewers can inspect and export. Only an owner can delete a whole contract after confirming its name. Deletion removes its versions, links and findings while retaining saved requests and runs.

## Evidence and coverage

**Operations** shows parameters, response statuses, schema details and related resources. Select a saved request to link an operation explicitly. Explicit links take precedence. Automatic matching uses the HTTP method and path segments, prefers literal paths and requires an unambiguous candidate. Origins, query strings and trailing slashes are ignored for matching. The route must include the path in the contract. Studio does not guess server base-path prefixes.

**Validation** checks a retained run against the selected version without network traffic. Use **Violations only** to filter before paging. Historical checks do not alter the original run outcome. Automatic checks use the approved baseline when a new run is recorded. The shared History writer handles requests, response assertions, suites, individual cases, workflow steps, regressions, scheduled executions and hosted CI. Health checks are excluded. The first stored finding for a run, version and case position is retained.

- **Off** leaves automatic checks disabled. **Report only** records findings alongside the existing outcome. **Enforce** turns a passing retained execution or case into a failure for a confirmed violation. It does not replace the original HTTP response or assertion evidence.
- **Passed** requires sufficient evidence for the supported rules. **Violation** reports an observed mismatch. **Unsupported** indicates a capability outside the supported subset. **Insufficient evidence** covers missing, ambiguous or redacted inputs. **Execution error** identifies a failed execution. Cancellation and skipped cases do not count as passes.
- Authentication checks establish observable credential presence only. A redacted or unavailable scheme may prevent confirmation. Studio does not infer authorization correctness.
- **Analytics → Coverage** reports operation checks separately from the saved-route inventory. The approved baseline is used when available, otherwise the latest version is identified as a draft. Normalized routes are deduplicated. **History → Diagnosis** links failures to contract findings. Source Discovery keeps its independent fingerprint review and links to Contracts.
- The inspector distinguishes explicit request links from inferred impacts. Suite, workflow, regression, schedule and recent CI associations depend on retained project links or matching routes. An inferred impact is a review candidate. Open the affected resource to inspect its current definition.

**Generate tests** uses the selected saved request, supported top-level JSON fields and confirmed expected statuses. The native editor supports reviewing, adjusting and saving cases with response assertions. New suites and append-only saves require explicit confirmation. Missing input samples, unsupported schemas or absent reusable credentials may limit generation. No generated case executes automatically.

Studio AI actions open the existing Assistant with bounded context. The provider, consent, quota and privacy settings remain in force. Suggestions require review and do not determine validation or compatibility.

## Supported subset and compatibility

OpenAPI 3.0.x and 3.1.x use the bundled document validators. Supported schema patterns include scalar types, object properties and required fields, arrays, enums, length and numeric bounds, selected formats, local references and common composition keywords. The validator handles 3.0 nullable and exclusive bounds separately from 3.1 null unions and numeric exclusive bounds. It checks JSON and text media types, supported primitive and array parameter serialization, response headers and exact, class-range and default statuses.

External references, recursive references, reference siblings requiring merging, YAML aliases and custom tags are rejected. Custom dialects, unsupported serialization, advanced schema keywords, complex regular expressions and unsupported media require review. Examples, defaults, extensions and server credentials are omitted from snapshots. The saved snapshot is a normalized operation model, not a lossless copy of the original specification.

A narrower accepted request can break existing clients. A wider possible response can break consumers. Removed operations, newly required inputs, removed response fields and incompatible type changes are breaking. Optional request additions generally remain compatible. Composition, wildcard response changes and uncertain schema changes require review. Documentation and deprecation are informational. These rules are directional checks, not a proof of equivalence for arbitrary JSON Schema.

## CI, alerts and deployment

Use the existing project-scoped Studio token and hosted worker. The versioned API provides GET /api/v1/contracts, /api/v1/contracts/{id}/compare?from=1&to=2 and /api/v1/contracts/gates. Execution submissions accept an optional contracts boolean. CI policy checks compare the approved baseline to the latest version and can fail on confirmed violations or breaking changes.

```sh
studio list contracts
studio compare --id CONTRACT_UUID --from 1 --to 2 --fail-breaking
studio contracts --fail-breaking
studio run suite --id SUITE_UUID --contracts --json-out studio.json --junit-out studio.xml
```

Comparison exits with 1 when the requested gate detects breaking changes. Execution retains the existing 0 pass, 1 failure, 2 error and 3 cancelled conventions. The updated pinned reusable GitHub workflow supports optional breaking-change and violation checks. Publish the updated CLI and reference the corresponding workflow commit before enabling these options.

**Notifications** supports contract violations and breaking changes via the existing delivery rules and deduplication. Scheduled violations use the same event type with a schedule-specific title. **Export** provides CSV, JSON and PDF summaries of compatibility, validation counts and impacted resources without raw payloads or schema values.

Deploy the additive `20261228000000_api_contracts` migration before the updated application and worker. Regenerate Prisma, build the app and CLI, and include the existing report fonts. No extra service or production environment variable is required.

Limits include 128 KiB per specification, 150 operations, 1,800 schema nodes, 14 schema levels, 20 contracts per project, 50 versions per contract and 2,500 comparison changes. Evidence and impact lists are bounded. Validation lists use pages of 30. Compiled schemas are cached by dialect, direction and schema content. Large or incomplete evidence may remain inconclusive.

## Verification

Run `npm test -- tests/unit/contracts.test.ts` for deterministic tests. The disposable development script `tests/live/contracts.mjs` checks the browser workflow on a local server at port 32256. It requires `STUDIO_NEON_VERIFY_HOST`, the installed Playwright module and Chromium executable paths, and matching direct and pooled development URLs. The history-only mode uses `STUDIO_CONTRACT_HISTORY_ONLY=true` with `node --env-file=.env --conditions=react-server --import=tsx tests/live/contracts.mjs`. This mode exercises the shared history service using controlled evidence, without contacting an API target or claiming worker jobs. Both modes clean up their own disposable workspace and users.
