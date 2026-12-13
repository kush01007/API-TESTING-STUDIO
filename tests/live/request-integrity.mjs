/** Purpose: Checks request revisions and rollback on an explicitly designated disposable Neon database. */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createRequire } from "node:module";
import { neon } from "@neondatabase/serverless";

const direct = new URL(process.env.DIRECT_URL);
const runtime = new URL(process.env.DATABASE_URL);
assert.ok(process.env.STUDIO_NEON_VERIFY_HOST, "Set the exact authorized development endpoint host");
assert.equal(direct.hostname, process.env.STUDIO_NEON_VERIFY_HOST);
assert.equal(runtime.hostname.replace("-pooler.", "."), direct.hostname);
assert.equal(runtime.pathname, direct.pathname);
const sql = neon(direct.href);

async function assess() {
  const [, rows] = await sql.transaction([
    sql`set local statement_timeout = '15s'`,
    sql`with recursive bodies as (
      select case when pg_input_is_valid("config"->>'bodyText', 'json') then ("config"->>'bodyText')::json end as body,
             "config"->'auth'->>'name' as key_name
      from "SavedRequest" where "config" ? 'bodyText'
    ), nodes as (
      select row_number() over () as row_number, body, key_name from bodies where body is not null
      union all
      select nodes.row_number, child.value, nodes.key_name
      from nodes cross join lateral (
        select value from json_each(case when json_typeof(nodes.body) = 'object' then nodes.body else '{}'::json end)
        union all
        select value from json_array_elements(case when json_typeof(nodes.body) = 'array' then nodes.body else '[]'::json end)
      ) as child
    )
    select count(distinct row_number)::int as candidates from nodes
    where exists (
      select 1 from json_each(case when json_typeof(nodes.body) = 'object' then nodes.body else '{}'::json end)
      where btrim(key) ~* '(auth(orization)?|password|passwd|credentials?|secret|token|cookie|api[-_ ]?key|private[-_ ]?key|session[-_ ]?id|signature)$'
        or lower(btrim(key)) = lower(nullif(btrim(key_name), ''))
      group by key
      having count(*) > 1 and bool_or(value::text not in ('""', 'null')
        and (value #>> '{}') !~* '^((Bearer|Basic) )?[{][{][A-Za-z_][A-Za-z0-9_]{0,63}[}][}]$')
    )`,
  ], { readOnly: true });
  console.log(`Read-only screening: ${rows[0].candidates} saved requests with a duplicate sensitive key and a nonempty non-reference value.`);
}

async function verify() {
  const loadService = createRequire(import.meta.url);
  const { workspaceDb } = loadService("../../src/lib/db.ts");
  const { operateExplorerResources } = loadService("../../src/services/explorer-operations.service.ts");
  const { createSavedRequest, getSavedRequest, updateSavedRequest } = loadService("../../src/services/endpoint.service.ts");
  const { inWorkspace } = loadService("../../src/services/workspace-access.ts");
  const owner = randomUUID();
  const project = randomUUID();
  const folder = randomUUID();
  const email = `request-integrity-${owner}@example.test`;
  const marker = `Disposable request-integrity fixture ${owner}`;
  let seeded = false;
  const transaction = (operation) => inWorkspace(owner, owner, "edit", operation);
  const draft = { method: "POST", url: "", timeoutMs: 10000,
    config: { headers: [], queries: [], auth: { type: "none" }, bodyText: '{ "value": ', needsSecrets: false } };
  try {
    await sql.transaction([
      sql`insert into "User" ("id","email","name","emailVerifiedAt","updatedAt") values (${owner},${email},${marker},now(),now())`,
      sql`insert into "Workspace" ("id","name","type","updatedAt") values (${owner},${marker},'PERSONAL',now())`,
      sql`insert into "WorkspaceMember" ("workspaceId","userId","role") values (${owner},${owner},'OWNER')`,
      sql`insert into "Project" ("id","workspaceId","name","updatedAt") values (${project},${owner},'Fixture project',now())`,
      sql`insert into "Collection" ("id","projectId","name","updatedAt") values (${folder},${project},'Fixture folder',now())`,
    ]);
    seeded = true;
    const inserted = await transaction((tx, access) => createSavedRequest(tx, access, project, null, "Draft", draft));
    const update = (name) => transaction((tx, access) => updateSavedRequest(tx, access, project, null, inserted.id, { name }, inserted.revision));
    const competed = await Promise.allSettled([update("Contender A"), update("Contender B")]);
    assert.equal(competed.filter(({ status }) => status === "fulfilled").length, 1);
    const loser = competed.find(({ status }) => status === "rejected");
    assert.equal(loser.reason.status, 409);
    const winner = competed.find(({ status }) => status === "fulfilled").value;
    const read = () => inWorkspace(owner, owner, "view", (tx) => getSavedRequest(tx, owner, project, undefined, inserted.id));
    assert.equal((await read()).config.bodyText, draft.config.bodyText);
    assert.equal((await read()).url, "");
    console.log("PASS one competing revision wins and the name-only update retains the configuration");

    const markerError = new Error("Intentional fixture rollback after a verified write");
    const copy = (tx, access) => operateExplorerResources(tx, access, project, "copy", [{ kind: "request", id: inserted.id }], folder);
    await assert.rejects(transaction(async (tx, access) => {
      const result = await copy(tx, access);
      const created = await tx.savedRequest.findUniqueOrThrow({ where: { id: result.resources[0].id, projectId: project } });
      assert.equal(created.collectionId, folder);
      throw markerError;
    }), (error) => error === markerError);
    const [{ requests, activity }] = await sql`select
      (select count(*)::int from "SavedRequest" where "projectId" = ${project}) as requests,
      (select count(*)::int from "WorkspaceActivity" where "workspaceId" = ${owner}) as activity`;
    assert.equal(requests, 1);
    assert.equal(activity, 2);
    console.log("PASS failed transaction rolled back a request copy and its activity after a verified write");

    await transaction((tx, access) => operateExplorerResources(tx, access, project, "move", [{ kind: "request", id: inserted.id }], folder));
    const moved = await read();
    assert.equal(moved.collectionId, folder);
    assert.equal(moved.revision, winner.revision);
    await transaction((tx, access) => updateSavedRequest(tx, access, project, folder, inserted.id, { draft: { url: "unfinished" } }, winner.revision));
    const partial = await read();
    assert.equal(partial.url, "unfinished");
    assert.equal(partial.method, draft.method);
    assert.equal(partial.config.bodyText, draft.config.bodyText);
    console.log("PASS a move preserves the content revision and a partial save in the new folder retains omitted fields");
  } finally {
    try {
      if (seeded) {
        await sql.transaction([
          sql`delete from "Workspace" where id=${owner} and name=${marker}`,
          sql`delete from "User" where id=${owner} and email=${email}`,
        ]);
        const [remaining] = await sql`select exists(select 1 from "Workspace" where id=${owner}) or exists(select 1 from "User" where id=${owner}) as present`;
        assert.equal(remaining.present, false);
        console.log("PASS removed only the disposable integrity fixtures");
      }
    } finally { await workspaceDb().$disconnect(); }
  }
}

(process.argv.includes("--assess") ? assess() : verify()).catch((error) => {
  console.error(error instanceof assert.AssertionError ? error.message : `Verification failed (${error.name ?? "error"} ${error.code ?? ""}).`);
  process.exitCode = 1;
});
