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

4. Run `npm install`, `npm run db:validate`, `npm run db:migrate`, and `npm run db:status`. The migrate command applies the checked-in migration to the database in `DIRECT_URL`. Review that branch before applying it.
5. Start `npm run dev` and `npm run sandbox` in separate terminals. If the app was running while you edited `.env`, restart it. Open `http://localhost:3000`.

`npm run db:generate` rebuilds the ignored client under `src/generated/prisma` without a database connection. The dev and build scripts run it automatically. `npm run db:studio` opens an inspection UI for the direct database connection. Stop Studio after use.

For a later schema change, create and review a new migration with `npx prisma migrate dev --name <change>` on a disposable development branch with a compatible shadow database setup. Use `npm run db:migrate` to apply reviewed migrations. [Prisma Migrate workflow](https://www.prisma.io/docs/orm/prisma-migrate/workflows/development-and-production)

## Trace and verify a saved request

The Request editor builds a save payload, omitting Auth credentials and blanking recognized secret fields. The browser posts it to a Next.js workspace Route Handler, which checks the development flag, origin, input and request ownership path. A project, collection, or request service executes the Prisma operation against Neon. The browser receives a safe result and reloads the sidebar. Opening a saved request fills the existing editor. **Send** and **Add to Chain** continue to use the existing sandbox flow.

To verify against your development branch:

1. Create a project and collection, then save the default registration request. Refresh and reopen it. Re-enter the sandbox example password `example-password`, which is blank in the saved body. Select **Send** and check for HTTP `201`.
2. Edit the URL, headers or timeout and choose **Save changes**. Reopen it and use **Add to Chain**. Set the step's expected status before running.
3. Duplicate the request, restart Next.js, and reopen both rows. Delete the duplicate, then confirm deletion of the disposable collection or project. Check the resulting rows in Studio if desired.

Persistence is development-only and the dev command binds to loopback. The workspace routes expose ownerless local projects until platform authentication exists. Use a development Neon branch and keep the development server private. Auth stores the scheme and any API-key placement and name. Recognized secret keys and copies of known credential values are scrubbed, so fields may need re-entry. Arbitrary text or names can contain secrets the application cannot recognize. Keep such values out of the saved configuration.

Vitest tests for the workspace use mocked Prisma delegates. The migration file is checked locally and the browser workflow was exercised with mocked workspace responses. Live migration, stored-data inspection, and persistence across app restarts require a Neon connection.
