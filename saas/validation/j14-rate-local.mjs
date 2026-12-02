// Creates its own disposable loopback cluster. Never accepts an existing DSN or database.
import {spawn,execFileSync} from "node:child_process";
import {mkdtemp,readFile,rm,writeFile} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {createServer} from "node:net";
import {randomBytes} from "node:crypto";
import {once} from "node:events";
import postgres from "postgres";

const dir=await mkdtemp(join(tmpdir(),"daxenvo-j14-"));
const bin=name=>process.env.PG_BIN ? join(process.env.PG_BIN,name) : name;
const password=randomBytes(32).toString("hex");
const portProbe=createServer().listen(0,"127.0.0.1");
await once(portProbe,"listening");
const port=portProbe.address().port;
await new Promise(resolve=>portProbe.close(resolve));
const data=join(dir,"pgdata");
let started=false, admin;
try {
  const pwFile=join(dir,"password");
  await writeFile(pwFile,password,{mode:0o600});
  execFileSync(bin("initdb"),["-D",data,"-U","fixture","--auth=scram-sha-256","--pwfile="+pwFile],{stdio:"pipe"});
  execFileSync(bin("pg_ctl"),["-D",data,"-o",`-h 127.0.0.1 -p ${port} -k ''`,"-l",join(dir,"postgres.log"),"-w","start"]);
  started=true;
  admin=postgres({host:"127.0.0.1",port,username:"fixture",database:"postgres",password,max:1,onnotice:()=>{}});
  await admin.unsafe("create role anon; create role authenticated; create role service_role;");
  await admin.unsafe(await readFile(new URL("../supabase/migrations/012_http_rate_limits.sql",import.meta.url),"utf8"));
  const runtimePassword=randomBytes(32).toString("hex");
  await admin.unsafe("alter role daxenvo_rate_runtime login password '"+runtimePassword+"'");
  const env={...process.env,DAXENVO_RATE_DATABASE_URL:`postgres://daxenvo_rate_runtime:${runtimePassword}@127.0.0.1:${port}/postgres`,
    DAXENVO_RATE_HASH_KEY:randomBytes(32).toString("hex"),DAXENVO_INGRESS_SECRET:"",
    DAXENVO_AI_DATABASE_URL:"",OPENAI_API_KEY:"",DAXENVO_OPENAI_ENABLED:"false",DAXENVO_AI_MODE:"disabled",BOOKING_CALENDARS_JSON:"{}",
    SUPABASE_URL:"http://127.0.0.1:3129",SUPABASE_PUBLISHABLE_KEY:"sb_publishable_local_fixture"};
  const args=process.argv.slice(2);
  const suite=args[0]==="--suite";
  if(suite) args.shift();
  if(!suite) env.J14_RATE_CONTRACT="1";
  if (!suite) {
    // Admin credentials stay inside this temporary test process. Never give these to Next.js.
    const {verifyDatabase}=await import("./j14-rate-sql.mjs");
    // Keep the short burst away from a fixed-window boundary.
    const seconds=new Date().getUTCSeconds();
    if(seconds>48) await new Promise(resolve=>setTimeout(resolve,(61-seconds)*1000));
    await verifyDatabase(admin,env.DAXENVO_RATE_DATABASE_URL);
    if(process.env.POSTGREST_BIN) {
      const {verifyRest}=await import("./j14-rate-rest.mjs");
      await verifyRest(admin,port);
    } else console.log("PostgREST HTTP skipped (set POSTGREST_BIN for the native proof).");
    await admin.unsafe("truncate daxenvo_rate.counter");
    await admin.unsafe("update daxenvo_rate.policy set individual=30,aggregate_limit=150 where operation='write'");
  } else {
    // Other suites exercise different contracts. High limits only in this throwaway cluster.
    await admin.unsafe("update daxenvo_rate.policy set individual=10000,aggregate_limit=100000");
  }
  if(!suite){
    const {verifyOutage}=await import("./j14-rate-outage.mjs");
    await verifyOutage(env);
    const seconds=new Date().getUTCSeconds();
    if(seconds>54) await new Promise(resolve=>setTimeout(resolve,(61-seconds)*1000));
  }
  const tests=suite ? args : ["-c","playwright.auth.config.ts","j14-rate.spec.ts"];
  const child=spawn(process.execPath,["node_modules/@playwright/test/cli.js","test",...tests],{env,stdio:"inherit"});
  const [code]=await once(child,"exit");process.exitCode=code??1;
} finally {
  if(admin) await admin.end();
  if(started) execFileSync(bin("pg_ctl"),["-D",data,"-m","fast","-w","stop"]);
  await rm(dir,{recursive:true,force:true});
}
