/** Purpose: Lets a trusted database operator suspend or restore hosted execution and prune expired control state. */

import "dotenv/config";
import { neon } from "@neondatabase/serverless";

const uuid = /^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i;

async function run() {
  const [hostname, action, scope, identifier, ...extra] = process.argv.slice(2);
  const direct = process.env.DIRECT_URL && new URL(process.env.DIRECT_URL);
  if (!hostname || !direct || direct.hostname !== hostname || extra.length) throw new Error();
  const sql = neon(direct.href);
  const lock = sql`SELECT pg_advisory_xact_lock(742601, 1)`;
  if (action === "cleanup" && !scope && !identifier) {
    await sql.transaction([lock, sql`SELECT studio_outbound_cleanup()`]);
    console.log("Expired execution-control records pruned.");
    return;
  }
  if (action !== "suspend" && action !== "restore") throw new Error();
  const subject = scope === "global" && !identifier ? "*"
    : (scope === "account" || scope === "workspace") && identifier && uuid.test(identifier) ? identifier.toLowerCase()
    : undefined;
  if (!subject) throw new Error();
  const event = action === "suspend" ? sql`
    WITH changed AS (
      INSERT INTO "OutboundSuspension" ("scope", "subject") VALUES (${scope}, ${subject})
      ON CONFLICT DO NOTHING RETURNING "scope", "subject"
    )
    INSERT INTO "OutboundControlEvent" ("scope", "subject", "action")
    SELECT "scope", "subject", 'suspend' FROM changed RETURNING id
  ` : sql`
    WITH changed AS (
      DELETE FROM "OutboundSuspension" WHERE "scope" = ${scope} AND "subject" = ${subject}
      RETURNING "scope", "subject"
    )
    INSERT INTO "OutboundControlEvent" ("scope", "subject", "action")
    SELECT "scope", "subject", 'restore' FROM changed RETURNING id
  `;
  const [, rows] = await sql.transaction([lock, event]);
  console.log(rows.length === 1 ? "Execution access changed and recorded." : "Execution access already has the requested state.");
}

void run().catch(() => {
  console.error("Execution access command failed. Verify DIRECT_URL and use execution:access -- HOST suspend|restore global|account|workspace [UUID], or HOST cleanup.");
  process.exitCode = 1;
});
