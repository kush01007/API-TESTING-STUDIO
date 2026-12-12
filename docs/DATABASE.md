# Local workspace database

PostgreSQL stores rows, enforces foreign keys, and runs transactions. Neon hosts PostgreSQL and provides pooled and direct connections. Prisma generates a typed query client from [the schema](../prisma/schema.prisma) and tracks database changes with versioned SQL migrations.

The tested toolchain is Node.js 22.17.1, TypeScript 5.9.3, Next.js 16.4.6, and Prisma 7.10.1. Prisma 7 requires a driver adapter. The server uses `@prisma/adapter-neon` and reuses a small connection pool during development reloads. [Prisma 7 requirements](https://www.prisma.io/docs/guides/upgrade-prisma-orm/v7)

## Connect a Neon development database

1. Open the Neon console and choose a project and branch dedicated to local development. Use the same branch, database and role for both connection strings.
2. In **Connect**, turn **Connection pooling** on and copy the pooled PostgreSQL URL. Then turn pooling off and copy the direct PostgreSQL URL. Keep the SSL parameters Neon provides. [Neon connection guide](https://neon.com/docs/connect/connect-from-any-app) · [Prisma connection configuration](https://www.prisma.io/docs/orm/prisma-client/setup-and-configuration/databases-connections)
3. Run `Copy-Item .env.example .env` in the project root and set the following values in `.env`. Next.js and the Prisma CLI both read this file. It is excluded from Git.

   | Variable | Value |
   |---|---|
   | `WORKSPACE_PERSISTENCE_ENABLED` | `true` to enable local workspace routes |
   | `DATABASE_URL` | Pooled Neon URL for the running application |
   | `DIRECT_URL` | Direct Neon URL for migrations, status, and Prisma Studio |
   | `STUDIO_ENVIRONMENT_KEY` | Server-only base64 encoding of 32 random bytes, required to store or use environment secrets. |
   | `STUDIO_ORIGIN` | Canonical HTTPS studio origin for production account and workspace requests. Leave blank on local development. |
   | `APP_URL` | Trusted origin for email links and Google callback URLs. Use `http://localhost:3000` in development. Match `STUDIO_ORIGIN` in production. |
   | `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | Google OAuth Web application credentials for sign-in and linking. |
   | `BREVO_API_KEY`, `BREVO_SENDER_EMAIL`, `BREVO_SENDER_NAME` | Brevo v3 transactional API key and verified sender. |

4. Run `npm install`, `npm run db:validate`, `npm run db:migrate`, and `npm run db:status`. The migrate command applies the checked-in migration to the database in `DIRECT_URL`. Review that branch before applying it.
5. Start `npm run dev` and `npm run sandbox` in separate terminals. If the app was running while you edited `.env`, restart it. Open `http://localhost:3000`, create a studio account, and sign in.

`npm run db:generate` rebuilds the ignored client under `src/generated/prisma` without a database connection. The dev and build scripts run it automatically. `npm run db:studio` opens an inspection UI for the direct database connection. Stop Studio after use.

For a later schema change, create and review a new migration with `npx prisma migrate dev --name <change>` on a disposable development branch with a compatible shadow database setup. Use `npm run db:migrate` to apply reviewed migrations. [Prisma Migrate workflow](https://www.prisma.io/docs/orm/prisma-migrate/workflows/development-and-production)

## Trace and verify a saved request

The Request editor retains reusable placeholders, omits literal Auth credentials and blanks recognized secret fields. The browser posts it to a Next.js workspace Route Handler, which checks the feature flag, origin, verified session and selected workspace. A project, collection, or request service authorizes membership and applies full parent predicates to the Prisma operation. The browser receives a safe result and reloads the sidebar. Opening a saved request fills the editor. **Send** checks workspace role and resolves the selected environment before validating the target.

To verify against your development branch:

1. Create a project and collection, then save the default registration request. Refresh and reopen it. Re-enter the sandbox example password `example-password`, which is blank in the saved body. Select **Send** and check for HTTP `201`.
2. Edit the URL, headers or timeout and choose **Save changes**. Reopen it and use **Add to Chain**. Set the step's expected status before running.
3. Duplicate the request, restart Next.js, and reopen both rows. Delete the duplicate, then confirm deletion of the disposable collection or project. Check the resulting rows in Studio if desired.

Workspace routes require a verified platform account. Personal workspaces restrict access to their owner. Team workspaces scope shared resources to their members and check roles for writes, execution and administration. Auth in saved request definitions stores the target credential scheme and any API-key placement and name. Recognized secret keys and copies of known credential values are scrubbed, so fields may need re-entry. Arbitrary text or names can contain secrets the application cannot recognize. Keep such values out of the saved configuration.

## Upgrade an existing workspace

Run `npm run db:generate`, `npm run db:validate`, and `npm run db:migrate` after confirming `DIRECT_URL` points to the designated development branch. The incremental migration adds a display name and password hash to `User`, and creates `Session` with a unique token hash and indexes on user and expiration. Removing a user deletes their sessions. The existing project foreign key restricts removing users who still own projects.

Legacy user rows retain their IDs and project links. The migration normalizes their emails, stops transactionally if addresses would collide, and leaves their password hashes empty. These legacy rows cannot sign in. New signup always writes a hash. Ownerless projects and their descendants remain stored and hidden from ordinary users.

The account verification migration adds nullable `User.googleSubject` and `User.emailVerifiedAt` and preserves all accounts and workspace rows. Existing password accounts retain their credentials and verify their address through the resend screen. Google identities use a unique subject and can have a null password hash. `AccountToken` has one row per user and purpose with a unique token hash and indexed expiration, and is deleted if the user is removed. [Provider setup and verification](AUTHENTICATION.md#provider-setup-and-manual-verification)

The next incremental migration binds each account token to its intended email address by adding `AccountToken.email` and backfilling it from the matching account. A correction on an unverified password account revokes older verification and reset links in the same transaction as the address update.

The collaboration migration creates the workspace, membership, invitation and activity tables. In one transaction it inserts a personal workspace and Owner membership for every existing account, backfills `Project.workspaceId` from the prior owner, then removes `Project.ownerId`. Projects whose prior owner was null remain unassigned. It keeps user, session, project, collection and saved request IDs and content. Partial unique indexes enforce one Owner and one pending invitation per workspace/address. New password and Google accounts create their membership in the signup transaction. Use `npm run db:status` after deployment, then restart Next.js so its worker loads the regenerated Prisma client. [Database relationship and permission diagrams](ARCHITECTURE.md#persistent-workspace)

The environment migration adds the `EnvironmentSelection` table and a composite environment key. The foreign key enforces that each selection points to an environment in its own project. Existing environment JSON and all other records are preserved. An existing non-empty variable payload from an unsupported format requires developer review before editing. It is retained without exposing the payload in the app.

The recursive Explorer migration adds an optional parent folder link and project ownership to saved requests. It backfills each existing saved request's project from its required collection before relaxing collection and request configuration nullability. A transactional guard aborts if any request cannot be assigned; the migration does not delete or rewrite request content. Composite foreign keys enforce that a nested folder and an optional request folder belong to the same project. New incomplete requests retain their project, optional folder, name and timestamps with null method, URL, timeout and JSON config. The migration is prepared but has not been applied to Neon. To verify live persistence, first identify a disposable Neon development branch, take/confirm a restorable backup, verify its direct URL points only to that branch, run `npm run db:validate` and `npm run db:generate`, review `npm run db:status`, then apply with `npm run db:migrate`. Confirm backfill counts and exercise create/open/update/delete for direct project requests and nested folders on disposable records, then verify the resulting project/folder scopes and request revisions. Do not apply this migration to production or the existing shared branch.

To assign selected legacy projects, create the destination account and obtain its ID from `GET /api/auth/session` or Prisma Studio. In PowerShell, set the process environment and preview:

```powershell
$env:NODE_ENV = 'development'
npm.cmd run db:assign-owner -- --user USER_ID
npm.cmd run db:assign-owner -- --user USER_ID --project PROJECT_ID
```

Confirm the IDs against Prisma Studio for the chosen development branch. Run the second command with `--apply` to attach exactly those unassigned projects to the account's personal workspace. Repeat `--project PROJECT_ID` to select multiple projects. Preview never writes. Apply rolls back if a requested project is missing or already assigned. It keeps each collection and saved request under its existing parent. [Account and security architecture](AUTHENTICATION.md)

Vitest checks use mocked Prisma delegates. Live verification must use an explicitly designated development branch and isolated disposable accounts and projects.

## Verify collaboration with approved inboxes

1. Start Next.js and the sandbox from separate terminals. Sign in as a verified account and select **Create team workspace** in the sidebar. Add a project, collection and saved request to the team.
2. Open **Workspace settings → Invitations**. Send an Editor invitation to an approved test inbox. In a separate browser context open the email, sign in or sign up with that address, verify it, and select **Accept invitation**. Open and update the shared request and run it against the sandbox. Verify the owner can see the update after refreshing.
3. Repeat with an approved Viewer inbox. Confirm the Viewer can read shared resources and activity. Editing and workspace-scoped execution should receive 403. Demote the Editor, then remove them and retry with that same session. The removed user should receive 404 for team resources.
4. Check that the owner can still switch to their private project, and that cancelling a switch with an unsaved draft keeps the editor unchanged. Review **Activity** and reload after restarting Next.js. Delete only the disposable team and test records you created.

The submission message means Brevo accepted the email. Delivery requires observing the approved test inbox or the provider's delivery activity.

## Configure environment secrets

Generate 32 random bytes with a trusted cryptographic random generator, encode them in standard base64, and store the result as `STUDIO_ENVIRONMENT_KEY` in the server's secret store or local ignored `.env`. Restart Next.js after setting it. Keep a protected backup separate from Neon and its backups. Use a dedicated key for each deployment boundary and restrict access to the app server. Text-only environments work without a key. Creating or replacing a secret, or executing an environment with enabled stored secrets, requires the configured key.

The server uses AES-256-GCM and a random 96-bit nonce for each write. The environment and variable IDs are authenticated with the ciphertext. Standard reads show whether a secret is configured and permit replacement. If the key is lost, enter the secret values again with a new key. The current app uses one key and has no automatic rotation. A future rotation must retain the prior key securely while migrating ciphertext to a versioned replacement, then retire the old key after verification. Anyone who can read both the ciphertext and the key can recover the values.

## Try a local environment

1. In a workspace project, open **Environments**, select **New environment**, and name it `Development`. Add a Text `baseUrl` with `http://127.0.0.1:4000` and save.
2. In **API Workspace**, select Development and enter `{{baseUrl}}/api/register`. Send the example body and check for HTTP 201. Save the request, reload it and confirm the original placeholder is still present.
3. Create a Staging environment with a different base URL. Switch to it to inspect the resolved URL. The switch does not send a request. Selecting **No Environment** makes the placeholder unavailable until a matching environment is selected again.
4. For a credentials check, configure the server key and save a disposable Secret value. Use the reference in an Auth field or JSON value. Reopen and duplicate the environment. The settings show the first secret as stored and the duplicate's value as required.
