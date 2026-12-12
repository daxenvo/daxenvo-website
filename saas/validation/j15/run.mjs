import { spawn } from "node:child_process";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { once } from "node:events";
import { readFile, readdir, mkdtemp, rm } from "node:fs/promises";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { setTimeout as wait } from "node:timers/promises";
import assert from "node:assert/strict";
import { restrictInstaller, checkIdentities } from "./auth-compat.mjs";
import { sandbox } from "../j14-proof/cluster.mjs";
import { fixtures } from "../j14-3/fixtures.mjs";


process.chdir(fileURLToPath(new URL("../j14-proof/", import.meta.url)));
const secret = () => randomBytes(32).toString("hex");
const origin = "http://127.0.0.1:3248";
const rest = "http://127.0.0.1:3250";
const base = "http://127.0.0.1:3249";
async function ready(url, child) {
  for (let i = 0; i < 100; i++) {
    if (child.exitCode !== null) throw Error("Local process exited");
    const result = await fetch(url, { redirect: "manual" }).catch(() => null);
    if (result?.ok) return;
    await wait(100);
  }
  throw Error("Local process unavailable: " + url);
}
async function run(db) {
  const { sql } = db;
  const accounts = [];
  const authKey = secret(), restPassword = secret();
  await db.exec(`
    create schema extensions;
    grant usage on schema extensions to public;
    create extension pgcrypto with schema extensions;
    create role authenticated;
    create role anon;
    create role service_role nologin nobypassrls;
    create schema auth;
    create table auth.users(id uuid primary key,email text unique,email_confirmed_at timestamptz,is_anonymous boolean default false,deleted_at timestamptz);
    create function auth.uid() returns uuid language sql stable as $$
      select (current_setting('request.jwt.claims',true)::jsonb->>'sub')::uuid $$;
    grant usage on schema auth to authenticated,anon;
    create role fixture_rest login noinherit password '${restPassword}';
    grant anon,authenticated to fixture_rest;`);
  const dir = "../../supabase/migrations/";
  const files = (await readdir(dir)).sort();
  for (const file of files.filter(f => /^(00[1-9]|011|012).*\.sql$/.test(f)))
    await db.exec(await readFile(dir + file, "utf8"));
  await restrictInstaller(db);
  const existing = randomUUID();
  await sql`insert into auth.users(id,email,email_confirmed_at) values(${existing},'before@example.invalid',now())`;
  const pending = files.filter(f => /^(01[3-9]|020)_.*\.sql$/.test(f));
  assert.deepEqual(pending.map(f => f.slice(0,3)), ["013","014","015","016","017","018","019","020"]);
  for (const file of pending) {
    const migration = await readFile(dir + file, "utf8");
    await db.exec(`set role fixture_installer;\n${migration}\nreset role;`);
  }
  if (process.argv.includes("--auth-compat")) return checkIdentities(sql, existing);
  await sql`delete from auth.users where id=${existing}`;
  const teamJourney = process.argv.includes("--team-journey");
  const assignments = process.argv.includes("--assignments");
  const permissions = process.argv.includes("--permissions");
  const invitations = process.argv.includes("--invitations");
  const invitationProof = (invitations || permissions || assignments || teamJourney) ? secret() : "";
  if (invitationProof) await sql`insert into daxenvo_invitations.admission_key(digest) values(sha256(convert_to(${invitationProof},'UTF8')))`;
  const customization = process.argv.includes("--customization");
  const writer = customization || teamJourney ? secret() : "";
  if (writer) await sql`insert into daxenvo_private.qualification_writer(digest) values(sha256(convert_to(${writer},'UTF8')))`;
  const dsn = await db.provision();
  const port = new URL(dsn).port;
  const integrated = process.argv.includes("--integrated");
  const activation = integrated || process.argv.includes("--activation");
  const token = activation ? secret() : "";
  if (activation) {
    const fixture = await readFile("../j15/activation.local.sql","utf8");
    await db.exec(fixture.replace("__LOCAL_DIGEST__",createHash("sha256").update(token).digest("hex")));
  }
  const services = activation ? await import("./activation.mjs")
    : process.argv.includes("--services") ? await import("./services.mjs") : null;
  let sent = 0;
  const { server } = fixtures({
    accounts, secret: authKey, rest, start: new Date().toISOString(),
    serviceProbe: services?.serviceProbe,
    async registration({ path, input, issue, reply }) {
      const email = input.email;
      let account = accounts.find(u => u.email === email);
      if (path.endsWith("signup")) {
        sent++;
        if (account) return reply(422, {error_code:"user_already_exists"});
        account = { email, id: randomUUID() };
        await sql`insert into auth.users(id,email) values(${account.id},${email})`;
        accounts.push(account);
        return reply(200, account);
      }
      if (!account || account.email_confirmed_at || input.type !== "signup" || input.token !== "123456")
        return reply(403, {error_code:"otp_expired"});
      account.email_confirmed_at = new Date().toISOString();
      await sql`update auth.users set email_confirmed_at=now() where id=${account.id}`;
      return reply(200, issue(account));
    },
  });
  const children = [];
  function launch(bin, args, env) {
    const child = spawn(bin, args, {
      cwd: resolve("../.."),
      env: { PATH: process.env.PATH, ...env },
      stdio: "ignore",
    });
    children.push({ child, stopped: once(child, "exit") });
    return child;
  }

  const mailbox = invitations || permissions || teamJourney ? await mkdtemp("/tmp/daxenvo-invites-") : "";
  try {
    await once(server.listen(3249, "127.0.0.1"), "listening");
    const api = launch(
      process.env.POSTGREST_BIN || resolve(".pg/postgrest"),
      [],
      {
        PGRST_DB_URI: `postgres://fixture_rest:${restPassword}@127.0.0.1:${port}/postgres`,
        PGRST_SERVER_HOST: "127.0.0.1",
        PGRST_SERVER_PORT: "3250",
        PGRST_DB_ANON_ROLE: "anon",
        PGRST_JWT_SECRET: authKey,
      },
    );
    await ready(rest, api);
    const next = launch(
      process.execPath,
      [
        "--require",
        resolve("../j14-3/loopback.cjs"),
        "node_modules/next/dist/bin/next",
        "start",
        "-H",
        "127.0.0.1",
        "-p",
        "3248",
      ],
      {
        NODE_ENV: "production",
        NEXT_TELEMETRY_DISABLED: "1",
        SUPABASE_URL: base,
        SUPABASE_PUBLISHABLE_KEY: "sb_publishable_local_fixture",


        DAXENVO_INVITATION_ADMISSION: invitationProof,
        DAXENVO_LOCAL_MAILBOX: mailbox,
        QUALIFICATION_WRITER_TOKEN: writer,
        LOCAL_ACTIVATION_TOKEN: token,
        DAXENVO_LOCAL_SERVICES: services ? "simulation" : "",
        LOCAL_SIGNED_ACTIVITY: "0",
        DAXENVO_AI_MODE: "disabled",
        OPENAI_API_KEY: "",
        DAXENVO_OPENAI_ENABLED: "false",
        DAXENVO_AI_DATABASE_URL: "",
        DAXENVO_RATE_DATABASE_URL: dsn,
        DAXENVO_RATE_HASH_KEY: secret(),
      },
    );
    await ready(origin + "/connexion", next);
    if (teamJourney) {
      const suite = await import("../j16/team-journey.mjs");
      const { setup } = await import("./setup.mjs");
      await setup(sql, accounts, origin, { test: ctx => suite.test(ctx, mailbox) });
    } else if (assignments) {
      const { setup } = await import("./setup.mjs");
      await setup(sql, accounts, origin, await import("../j16/assignments.mjs"));
    } else if (permissions) {
      const suite = await import("../j16/permissions.mjs");
      const { setup } = await import("./setup.mjs");
      await setup(sql, accounts, origin, suite);
    } else if (invitations) {
      const suite=await import("../j16/invitations.mjs");
      const { setup }=await import("./setup.mjs");
      await setup(sql,accounts,origin,{test:ctx=>suite.test(ctx,mailbox)});
    } else if (customization) {
      const suite = await import("../j16/customization.mjs");
      const { setup } = await import("./setup.mjs");
      await setup(sql, accounts, origin, suite);
    } else if (integrated) {
      const { integratedJourney } = await import("./integrated.mjs");
      await integratedJourney(sql, origin);
    } else if (services || process.argv.includes("--setup")) {
      const { setup } = await import("./setup.mjs");
      await setup(sql, accounts, origin, services);
    } else await journey(sql, accounts, () => sent);
  } finally {

    if (mailbox) await rm(mailbox,{recursive:true,force:true});
    server.close();
    for (const { child, stopped } of children.reverse()) {
      child.kill("SIGTERM");
      await stopped;
    }
  }
}
sandbox(run).catch((error) => {
  console.error(
    error.name,
    error.code,
    error.stack
      ?.split("\n")
      .filter((line) => (line.includes("j15/") || line.includes("j16/")))
      .slice(0, 3),
  );
  if (error.name === "AssertionError")
    console.error(error.message.slice(0, 180));
  process.exitCode = 1;
});

function client() {
  const jar = new Map();
  return async (path, fields, site = origin) => {
    const response = await fetch(origin + path, {
      method: fields ? "POST" : "GET",
      redirect: "manual",
      headers: {origin:site, cookie:[...jar.values()].join("; ")},
      body: fields && new URLSearchParams(fields),
    });
    for (const c of response.headers.getSetCookie())
      jar.set(c.split("=")[0],c.split(";")[0]);
    return { status: response.status, location:response.headers.get("location"), html:await response.text() };
  };
}
async function journey(sql, accounts, sent) {
  const a = client(), b = client();
  const form = {name:"Atelier Alpha"};
  const create = "/auth/creation";
  const expected = "/espace?vue=parametres";
  const bootstrap = "select public.create_first_company('Atelier Alpha') as id";
  async function asUser(tx, id) {
    await tx.unsafe("set local role authenticated");
    await tx`select set_config('request.jwt.claims',${JSON.stringify({sub:id})},true)`;
  }
  assert.equal((await a(create,form)).location,"/connexion?etat=UNAUTHENTICATED");
  assert.equal((await a(create,form,"https://other.invalid")).status,403);
  assert.match((await a("/inscription")).html,/Recevoir mon code/);
  for (const [index, call] of [a,b].entries()) {
    const email = "dev"+index+"@example.invalid";
    const credentials = { email,password:secret().slice(0,24) };
    for (let n=0;n<2;n++)
      assert.equal((await call("/auth/inscription",credentials)).location,"/inscription?etape=code");
    const {id} = accounts[index];
    await assert.rejects(sql.begin(async tx=>{
      await asUser(tx,id);
      await tx.unsafe(bootstrap);
    }),{code:"42501"});
    assert.match((await call("/auth/verification",{email,code:"999999"})).location,/erreur/);
    assert.equal((await call("/auth/verification",{email,code:"123456"})).location,"/espace");
    assert.match((await call("/espace")).html,/Créer mon espace/);
    assert.match((await call(create,{...form,role:"owner"})).location,/CREATION/);
  }
  assert.equal(accounts.length,2);
  // Force a failure on the final insert, after company and receipt.
  await sql.unsafe("alter table company_memberships add constraint injected check (false)");
  assert.match((await a(create,form)).location,/CREATION/);
  for (const table of ["companies","company_memberships","daxenvo_onboarding.receipt"])
    assert.equal((await sql.unsafe("select * from "+table)).length,0);
  await sql.unsafe("alter table company_memberships drop constraint injected");
  // Hold the first transaction until the other backend really waits on its lock.
  let concurrent;
  const first = await sql.begin(async tx=>{
    await asUser(tx,accounts[0].id);
    const [row] = await tx.unsafe(bootstrap);
    concurrent = a(create,form);
    for (let i=0;i<100;i++) {
      if ((await sql`select 1 from pg_stat_activity where wait_event='advisory'
        and query like '%create_first_company%'`).length) return row.id;
      await wait(20);
    }
    throw Error("No contention");
  });
  assert.equal((await concurrent).location,expected);
  assert.equal((await a(create,form)).location,expected);
  assert.equal((await b(create,{name:"Atelier Beta"})).location,expected);
  assert.equal((await sql`select * from companies`).length,2);
  assert.equal((await sql`select * from company_memberships where role='owner'`).length,2);
  for (const [i, call] of [a,b].entries()) {
    const {html} = await call(expected);
    assert.ok(html.includes(i ? "Atelier Beta":"Atelier Alpha"));
    assert.ok(!html.includes(i ? "Atelier Alpha":"Atelier Beta"));
    await sql.begin(async tx=>{
      await asUser(tx,accounts[i].id);
      const rows = await tx`select id from companies`;
      assert.equal(rows.length,1);
      assert.equal(rows[0].id===first,i===0);
      assert.equal((await tx`select * from company_memberships`).length,1);
      assert.equal((await tx`update companies set name='Forbidden' where id<>${rows[0].id}`).count,0);
      assert.equal((await tx`select has_table_privilege('company_memberships','insert') as can`)[0].can,false);
    });
  }
  assert.equal((await sql`select has_function_privilege('anon','public.create_first_company(text)','execute') as can`)[0].can,false);
  const member = randomUUID();
  await sql`insert into auth.users(id,email,email_confirmed_at) values(${member},'member@example.invalid',now())`;
  await sql`insert into company_memberships values(${first},${member},'member')`;
  await assert.rejects(sql.begin(async tx=>{
    await asUser(tx,member);
    await tx.unsafe(bootstrap);
  }),{code:"42501"});
  assert.equal((await sql`select * from companies`).length,2);
  assert.equal((await sql`select * from daxenvo_onboarding.receipt`).length,2);
  const before = sent();
  for (let n=0;n<12;n++) {
    const result = await a("/auth/inscription",{email:accounts[0].email,password:secret()});
    if (result.status===429) {
      const count=sent();
      assert.equal((await a("/auth/inscription",{email:accounts[0].email,password:secret()})).status,429);
      assert.equal(sent(),count);
      assert.ok(count-before<=4);
      console.log("PASS signup, OTP, anonymous, origin, rollback, contention, replay, A/B RLS, owner, quotas");
      return;
    }
  }
  throw Error("Quota not enforced");
}
