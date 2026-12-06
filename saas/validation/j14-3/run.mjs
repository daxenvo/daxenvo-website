import { spawn } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { once } from "node:events";
import { readFile, readdir } from "node:fs/promises";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { setTimeout as wait } from "node:timers/promises";
import { chromium } from "@playwright/test";
import { sandbox } from "../j14-proof/cluster.mjs";
import { fixtures } from "./fixtures.mjs";
import { journey } from "./journey.mjs";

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
  const accounts = ["alice", "bob", "multi"].map((name) => ({
    email: name + "@example.invalid",
    id: randomUUID(),
  }));
  const [alice, bob, multi] = accounts.map((u) => u.id);
  const a = "20000000-0000-4000-8000-000000000001";
  const b = "20000000-0000-4000-8000-000000000002";
  const host = randomUUID(),
    eventType = randomUUID(),
    writer = secret(),
    authKey = secret(),
    restPassword = secret();
  const start = new Date(
    Math.ceil(Date.now() / 3600000) * 3600000 + 172800000,
  ).toISOString();
  await db.exec(`
    create schema extensions;
    grant usage on schema extensions to public;
    create extension pgcrypto with schema extensions;
    create role authenticated;
    create role anon;
    create role service_role nologin nobypassrls;
    create schema auth;
    create table auth.users(id uuid primary key,email text);
    create function auth.uid() returns uuid language sql stable as $$
      select (current_setting('request.jwt.claims',true)::jsonb->>'sub')::uuid $$;
    grant usage on schema auth to authenticated,anon;
    create role fixture_rest login noinherit password '${restPassword}';
    grant anon,authenticated to fixture_rest;`);
  const dir = "../../supabase/migrations/";
  for (const file of (await readdir(dir))
    .sort()
    .filter((f) => /^(00[1-9]|011|012).*\.sql$/.test(f)))
    await db.exec(await readFile(dir + file, "utf8"));
  const dsn = await db.provision();
  const port = new URL(dsn).port;
  for (const user of accounts)
    await sql`insert into auth.users values(${user.id},${user.email})`;
  await sql`insert into companies(id,name) values(${a},'Alpha'),(${b},'Beta')`;
  await sql`insert into company_memberships values
    (${a},${alice},'admin'),(${b},${bob},'member'),(${a},${multi},'member'),(${b},${multi},'owner')`;
  await sql`insert into daxenvo_private.qualification_writer(digest) values(sha256(convert_to(${writer},'UTF8')))`;
  const calendar = { host, eventType, token: secret(), writer: secret() };
  await sql`insert into daxenvo_private.booking_calendar(company_id,binding,writer_digest)
    values(${a},${eventType},sha256(convert_to(${calendar.writer},'UTF8')))`;
  await sql`insert into daxenvo_private.ai_project values(true,100000,100000,2)`;
  await sql`insert into daxenvo_private.ai_policy values(${a},'offline',5,5,1,3,4096,1024,50000,50000,100000,100000,1,1)`;
  const { server, stats, sessions } = fixtures({
    accounts,
    secret: authKey,
    host,
    eventType,
    start,
    rest,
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
  let browser;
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
        QUALIFICATION_WRITER_TOKEN: writer,
        BOOKING_CALENDARS_JSON: JSON.stringify({ [a]: calendar }),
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
    browser = await chromium.launch({
      executablePath:
        process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || "/usr/bin/chromium",
      args: ["--no-sandbox", "--disable-background-networking"],
    });
    await journey({
      browser,
      sql,
      a,
      b,
      alice,
      origin,
      rest,
      stats,
      sessions,
      start,
    });
  } finally {
    await browser?.close();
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
      .filter((line) => line.includes("j14-3/"))
      .slice(0, 3),
  );
  if (error.name === "AssertionError")
    console.error(error.message.slice(0, 180));
  process.exitCode = 1;
});
