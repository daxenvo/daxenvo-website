import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { PGlite } from '@electric-sql/pglite';

test('window fencing, tenant isolation, partial failure and retained liability', async () => {
  const db = new PGlite();
  try {
    await db.exec(`create schema daxenvo_private; create schema cron;
      create role daxenvo_ai_runtime_j122 nologin noinherit;
      create role daxenvo_ai_gateway; create role daxenvo_ai_meter;
      create role anon; create role authenticated; create role service_role;
      create table daxenvo_private.ai_policy(company_id uuid primary key,openai_enabled boolean);
      create table daxenvo_private.ai_attempt(charge int);
      insert into daxenvo_private.ai_attempt values (6656);
      create table cron.job(jobid bigint generated always as identity, active boolean default true,username text default current_user);
      create function cron.schedule(text,text,text) returns bigint language sql as
        'insert into cron.job default values returning jobid';
      create function cron.unschedule(bigint) returns boolean language sql as
        'delete from cron.job where jobid=$1 returning true';`);
    const oid = (await db.query("select 'daxenvo_ai_runtime_j122'::regrole::oid as oid")).rows[0].oid;
    const migration = await readFile(new URL('../migrations/010_j12_runtime_window.sql', import.meta.url),'utf8');
    await db.exec(migration.replaceAll('18673', String(oid)).replace('create extension if not exists pg_cron;', ''));
    const scalar = async (q, args=[]) => Object.values((await db.query(q,args)).rows[0])[0];
    const arm = () => scalar('select daxenvo_private.j12_arm(30)');
    const tick = (id, stop=false) => scalar('select daxenvo_private.j12_tick($1,$2)',[id,stop]);
    const open = id => scalar('select daxenvo_private.j12_open($1)',[id]);
    const first = await arm();
    await assert.rejects(open(first), /No live armed/);
    await assert.rejects(arm(), /unique/);
    await tick(first);
    await open(first);
    const a='ff15a951-012b-44cf-b45c-10dd42a3aebe';
    const b='00000000-0000-4000-8000-000000000002';
    // Isolated PostgreSQL fixture only. No transport, credentials or model.
    await db.query('insert into daxenvo_private.ai_policy values ($1,true),($2,true)',[a,b]);
    await db.exec(`create function fail_policy() returns trigger language plpgsql as $$
      begin raise exception 'fixture failure'; end $$;
      create trigger fixture before update on daxenvo_private.ai_policy for each row execute function fail_policy();`);
    assert.equal(await tick(first,true),'draining');
    assert.equal(await scalar('select rolcanlogin from pg_roles where oid=$1',[oid]),false);
    assert.equal(await scalar("select pg_has_role('daxenvo_ai_runtime_j122','daxenvo_ai_gateway','MEMBER')"),false);
    assert.equal(await scalar('select failures::int from daxenvo_private.j12_window'),1);
    await db.exec('drop trigger fixture on daxenvo_private.ai_policy');
    assert.equal(await tick(first),'closed');
    assert.equal(await scalar('select openai_enabled from daxenvo_private.ai_policy where company_id=$1',[a]),false);
    assert.equal(await scalar('select openai_enabled from daxenvo_private.ai_policy where company_id=$1',[b]),true);
    await db.exec('update daxenvo_private.ai_policy set openai_enabled=false');
    const next=await arm();
    assert.equal(await tick(first,true),'closed');
    await assert.rejects(open(first), /No live armed/);
    assert.equal(await tick(next),'armed');
    await db.query("update daxenvo_private.j12_window set expires_at=clock_timestamp() where token=$1",[next]);
    assert.equal(await tick(next),'draining');
    assert.equal(await tick(next),'closed');
    assert.equal(await scalar('select charge from daxenvo_private.ai_attempt'),6656);
    assert.equal(await scalar("select has_function_privilege('authenticated','daxenvo_private.j12_open(uuid)','execute')"),false);
  } finally { await db.close(); }
});
