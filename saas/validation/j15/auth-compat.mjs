import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

// Local PostgreSQL only. Table ownership models installer visibility for backfill.
// The separate Auth schema and auth.uid() remain outside the installer's control.
export async function restrictInstaller(db) {
  await db.exec(`
    create role fixture_installer nologin createrole nobypassrls;
    grant create on database postgres to fixture_installer;
    grant usage,create on schema public to fixture_installer with grant option;
    grant usage,create on schema daxenvo_private to fixture_installer;
    grant usage on schema auth to fixture_installer;
    alter table auth.users owner to fixture_installer;
    alter table auth.users enable row level security;
    alter table public.companies owner to fixture_installer;
    alter table public.company_memberships owner to fixture_installer;
    alter table public.request_qualifications owner to fixture_installer;
    grant references on public.prospects,public.quote_requests to fixture_installer;
  `);
}

export async function checkIdentities(sql, existing) {
  const [rights] = await sql`
    select has_schema_privilege('fixture_installer','auth','USAGE WITH GRANT OPTION') as delegate,
      has_function_privilege('fixture_installer','auth.uid()','EXECUTE WITH GRANT OPTION') as delegate_uid,
      (select count(*)::int from pg_policy where polrelid='auth.users'::regclass) as auth_policies,
      (select bool_and(relrowsecurity) from pg_class where oid in
        ('auth.users'::regclass,'daxenvo_onboarding.identities'::regclass)) as secured`;
  assert.deepEqual({...rights}, {delegate:false, delegate_uid:false, auth_policies:0, secured:true});
  const roles = await sql`
    select rolname,rolcanlogin or rolbypassrls or rolsuper or
      has_schema_privilege(oid,'auth','USAGE') or has_any_column_privilege(oid,'auth.users','SELECT') as excess
    from pg_roles where rolname in ('daxenvo_identity_sync','daxenvo_onboard','daxenvo_inviter','daxenvo_team_manager')`;
  assert.equal(roles.length, 4);
  for (const role of roles) assert.equal(role.excess, false, role.rolname);
  const clients = await sql`
    select rolname from pg_roles where rolname in ('anon','authenticated','service_role') and
      (has_schema_privilege(oid,'daxenvo_onboarding','USAGE') or
       has_any_column_privilege(oid,'daxenvo_onboarding.identities','SELECT,INSERT,UPDATE') or
       has_table_privilege(oid,'daxenvo_onboarding.identities','DELETE') or
       has_function_privilege(oid,'daxenvo_onboarding.sync_identity()','EXECUTE'))`;
  assert.equal(clients.length, 0);
  const [sync] = await sql`select has_column_privilege('daxenvo_identity_sync',
    'daxenvo_onboarding.identities','email','SELECT') as can_read`;
  assert.equal(sync.can_read, false);
  console.log("PASS migration rights, Auth isolation and application ACLs");

  const identity = async () => (await sql`select email,verified from daxenvo_onboarding.identities where id=${existing}`)[0];
  assert.deepEqual({...await identity()}, {email:"before@example.invalid",verified:true});
  const bootstrap = () => sql.begin(async tx => {
    await tx.unsafe("set local role authenticated");
    // A stale JWT email or forged metadata must never confer verification.
    const claims = {sub:existing,email:"before@example.invalid",user_metadata:{email_verified:true}};
    await tx`select set_config('request.jwt.claims',${JSON.stringify(claims)},true)`;
    await tx`select public.create_first_company('Test A01')`;
  });
  await sql`update auth.users set email='after@example.invalid',email_confirmed_at=null where id=${existing}`;
  assert.deepEqual({...await identity()}, {email:"after@example.invalid",verified:false});
  await assert.rejects(bootstrap(), {code:"42501"});
  await sql`update auth.users set email_confirmed_at=now(),is_anonymous=true where id=${existing}`;
  await assert.rejects(bootstrap(), {code:"42501"});
  await sql`update auth.users set is_anonymous=false,deleted_at=now() where id=${existing}`;
  assert.deepEqual({...await identity()}, {email:null,verified:false});
  await assert.rejects(bootstrap(), {code:"42501"});
  await sql`update auth.users set deleted_at=null where id=${existing}`;
  assert.equal((await identity()).verified, true);
  // An Auth transaction that rolls back must not leave a stale private address.
  await assert.rejects(sql.begin(async tx => {
    await tx.unsafe("set local role fixture_installer");
    await tx`update auth.users set email='rollback@example.invalid' where id=${existing}`;
    const [row] = await tx`select email from daxenvo_onboarding.identities where id=${existing}`;
    assert.equal(row.email, "rollback@example.invalid");
    throw Error("rollback fixture");
  }), /rollback fixture/);
  assert.deepEqual({...await identity()}, {email:"after@example.invalid",verified:true});
  const other = randomUUID();
  await sql`insert into auth.users(id,email,email_confirmed_at) values(${other},'other@example.invalid',now())`;
  await sql.begin(async tx => {
    await tx.unsafe("set local role daxenvo_inviter");
    await tx`select set_config('request.jwt.claims',${JSON.stringify({sub:existing})},true)`;
    const rows = await tx`select email from daxenvo_onboarding.identities`;
    assert.deepEqual(rows.map(row=>row.email), ["after@example.invalid"]);
  });
  await sql`delete from auth.users where id in (${existing},${other})`;
  assert.equal(await identity(), undefined);
  console.log("PASS backfill, email change, anonymous, soft deletion, recovery, rollback, isolation and cascade");
}
