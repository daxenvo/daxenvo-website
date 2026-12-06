import {sandbox} from './cluster.mjs';
import {createServer} from 'node:http';
import {spawn} from 'node:child_process';
import {randomBytes,randomUUID,createHmac} from 'node:crypto';
import {readFile,readdir} from 'node:fs/promises';
import {setTimeout as wait} from 'node:timers/promises';
import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';

process.chdir(fileURLToPath(new URL('.',import.meta.url)));
async function run(db){
const key = randomBytes(32);
const [a,b,alice,bob] = Array.from({length:4},()=>randomUUID());
const base='http://127.0.0.1:3219';
const app='http://127.0.0.1:3218';
const tokens=new Map();
const jwtKey=randomBytes(32).toString('hex');
const encode=value=>Buffer.from(JSON.stringify(value)).toString('base64url');
for (const sub of [alice,bob]) {
  const data=encode({alg:'HS256',typ:'JWT'})+'.'+encode({sub,role:'authenticated',exp:Math.floor(Date.now()/1000)+600});
  tokens.set(sub,data+'.'+createHmac('sha256',jwtKey).update(data).digest('base64url'));
}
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
 grant usage on schema auth to authenticated,anon;`);
const dir='../../supabase/migrations/';
for(const file of (await readdir(dir)).sort().filter(f=>/^00[1-6]/.test(f)))
  await db.exec(await readFile(dir+file,'utf8'));
await db.exec(await readFile(dir+'012_http_rate_limits.sql','utf8'));
const dsn=await db.provision();
await db.exec(`
  create role local_operator createrole inherit bypassrls;
  grant daxenvo_dashboard_reader to local_operator with admin true, inherit false, set false;
  alter schema daxenvo_private owner to local_operator;
  alter schema daxenvo_rate owner to local_operator;
  alter schema public owner to local_operator;
  alter default privileges for role local_operator in schema public grant execute on functions to service_role;
`);
await db.exec('set role local_operator;\n'+await readFile('local.sql','utf8')+'\nreset role;');
await db.query("insert into daxenvo_private.proof_key values(1,$1,now()+interval '1 hour',false)",[key]);
await db.query('insert into auth.users(id) values($1),($2)',[alice,bob]);
for(const [tenant,name,actor] of [[a,'Alpha',alice],[b,'Beta',bob]]) {
  await db.query('insert into companies(id,name) values($1,$2)',[tenant,name]);
  await db.query("insert into company_memberships values($1,$2,'member')",[tenant,actor]);
  await db.query(`with p as (insert into prospects(company_id,name,sector,city)
    values($1,'Client','Test','Paris') returning id)
    insert into quote_requests(company_id,prospect_id,title,description) select $1,id,$2,'Fictif' from p`,[tenant,name]);
}
await db.exec("update quote_requests set status='en_cours'");
if (process.argv.includes('--integration')) {
  const {integration}=await import('./integration.mjs');
  return integration({db,dsn,key,jwtKey,tokens,a,b,alice,bob,proof});
}
if (process.argv.includes('--native')) {
  const {verifyNative}=await import('./native.mjs');
  return verifyNative({db,dsn,key,jwtKey,tokens,a,b,alice,bob,read,base,app,startNext,proof});
}
let captured;
async function identity(tx,sub,path='/rpc/signed_activity') {
  await tx.unsafe('set local role authenticated');
  await tx`select set_config('request.jwt.claims',${JSON.stringify({sub,role:'authenticated'})},true),
    set_config('request.method','POST',true),set_config('request.path',${path},true)`;
}
function asUser(sub,sql,args=[]) {
  return db.sql.begin(async tx=>{
    await identity(tx,sub);
    return tx.unsafe(sql,args);
  });
}
async function consume(tx,p) {
  await tx`select daxenvo_rate.prototype_pre_request()`;
  return tx`select public.signed_activity(${p.tenant},${p.kid},${p.expires},${p.nonce},${p.mac}) as events`;
}
function proof(actor,tenant,kid=1,secret=key,ttl=12) {
  const expires=Math.floor(Date.now()/1000)+ttl;
  const nonce=randomUUID();
  const mac=createHmac('sha256',secret).update(['activity-v2',actor,tenant,kid,expires,nonce].join('|')).digest('hex');
  return {tenant,kid,expires,nonce,mac};
}
let attempts=0;
// HTTP double: only allowlisted local tokens. All access decisions for the RPC run in SQL.
const server=createServer(async(req,res)=>{
  function send(status,data){
    res.writeHead(status,{'Content-Type':'application/json'});
    res.end(JSON.stringify(data));
  }
  const sub=[alice,bob].find(id=>req.headers.authorization==='Bearer '+tokens.get(id));
  if(!sub) return send(401,{});
  const path=new URL(req.url,base).pathname;
  if(path==='/auth/v1/user') return send(200,{id:sub});
  if(path==='/rest/v1/company_memberships')
    return send(200,[{company_id:sub===alice?a:b,role:'member',companies:{name:'Test'}}]);
  if(path!=='/rest/v1/rpc/signed_activity') return send(404,{});
  let raw='';
  for await(const chunk of req) raw+=chunk;
  const input=JSON.parse(raw);
  try {
    attempts++;
    const rows=await db.sql.begin(async tx=>{
      await identity(tx,sub);
      return consume(tx,input);
    });
    captured=input;
    send(200,rows[0].events);
  } catch(e) {
    send(e.code==='42501'?403:500,{code:e.code});
  }
});
await new Promise(resolve=>server.listen(3219,'127.0.0.1',resolve));
const child=startNext();
function startNext(){return spawn(process.execPath,['../../node_modules/next/dist/bin/next','dev','--webpack','-H','127.0.0.1','-p','3218'],{
  env:{PATH:process.env.PATH,HOME:process.env.HOME,NEXT_TELEMETRY_DISABLED:'1',DAXENVO_RATE_DATABASE_URL:dsn,DAXENVO_RATE_HASH_KEY:randomBytes(32).toString('hex'),LOCAL_PROOF_KID:'1',LOCAL_PROOF_KEY:key.toString('hex'),
    SUPABASE_URL:base,SUPABASE_PUBLISHABLE_KEY:'sb_publishable_fixture'},stdio:'inherit'});}
function read(sub,company){
  const cookie=encode({access_token:tokens.get(sub),refresh_token:'local',expires_at:Math.floor(Date.now()/1000)+600,user:{id:sub}});
  return fetch(app,{headers:{cookie:'sb-127-auth-token=base64-'+cookie+'; daxenvo-company='+company}});
}
async function direct(sub,body){
  return (await fetch(base+'/rest/v1/rpc/signed_activity',{method:'POST',
    headers:{authorization:'Bearer '+tokens.get(sub)},body:JSON.stringify(body)})).status;
}
try{
  let ready;
  for(let i=0;i<100 && !ready;i++){
    ready=await fetch(app).catch(()=>null);
    if(!ready) await wait(150);
  }
  assert.equal(ready?.status,401);
  for(const [actor,own,other,title] of [[alice,a,b,'Alpha'],[bob,b,a,'Beta']]){
    const response=await read(actor,own);
    assert.equal(response.status,200);
    assert.match(response.headers.get('cache-control'),/no-store/);
    const rows=await response.json();

    assert.equal(rows.filter(row=>row.kind==="statut").length,1);
    assert.ok(rows.every(row=>row.title===title));
    assert.ok(rows.some(row=>row.kind==='statut' && row.detail==='nouvelle>en_cours'));
    assert.equal((await read(actor,other)).status,403);
    assert.equal(await direct(actor,{...captured,mac:null}),403);
    assert.equal(await direct(actor,{...captured,mac:'0'.repeat(64)}),403);
    assert.equal(await direct(actor,captured),403);
    assert.equal(await direct(actor,{...captured,tenant:other}),403);
    for(const sql of [
      "select public.client_dashboard($1,'activite')",
      "select daxenvo_private.client_dashboard($1,'activite','','','',null)",
      "select daxenvo_private.original_dashboard($1,'activite','','','',null)",
      'select * from daxenvo_private.request_status_history where company_id=$1',
      'select * from daxenvo_private.proof_key','select * from daxenvo_private.used_proof'])
      await assert.rejects(asUser(actor,sql,sql.includes('$1')?[own]:[]),{code:'42501'});
    assert.equal(await direct(actor,proof(actor,other)),403);
    console.log(title,'OK');
  }
  assert.equal((await db.query('select count(*)::int n from daxenvo_private.used_proof')).rows[0].n,2);
  await targeted();
}finally{
  child.kill('SIGTERM');
  server.close();

}
async function targeted(){
  const sql=db.sql;
  console.log('PostgreSQL', (await sql`show server_version`)[0].server_version);
  const hits=async op=>Number((await sql`select coalesce(sum(hits),0) n from daxenvo_rate.counter
    where scope='individual' and operation=${op}`)[0].n);
  assert.equal(await hits('read'),2);
  assert.equal(await hits('rest_write'),0);
  await sql.begin(async tx=>{
    await identity(tx,alice,'/rpc/signed_activity_extra');
    await tx`select daxenvo_rate.prototype_pre_request()`;
  });
  assert.equal(await hits('rest_write'),1);
  // Fill the current bucket even if the minute changed during SSR startup.
  await sql`update daxenvo_rate.policy set individual=1 where operation='read'`;
  await sql`update daxenvo_rate.counter set minute=floor(extract(epoch from clock_timestamp())/60)
    where operation='read'`;
  const before=attempts;
  const refused=await read(alice,a);
  assert.equal(refused.status,429);
  assert.ok(Number(refused.headers.get('retry-after'))>0);
  assert.equal(attempts,before);
  console.log('read / rest_write / 429 OK');

  await assert.rejects(sql.begin(async tx=>{
    await tx.unsafe('set local role daxenvo_dashboard_reader');
    await tx`select secret from daxenvo_private.proof_key`;
  }),{code:'42501'});
  const next=randomBytes(32);
  await sql`insert into daxenvo_private.proof_key values(2,${next},now()+interval '1 hour',false)`;
  assert.equal(await direct(alice,proof(alice,a,2,next)),200);
  assert.equal(await direct(alice,proof(alice,a,1,key,-2)),403);
  const fresh=proof(alice,a);
  assert.equal(await direct(bob,fresh),403);
  for (const change of [{kid:2},{tenant:b},{nonce:randomUUID()},{expires:fresh.expires-1}])
    assert.equal(await direct(alice,{...fresh,...change}),403);
  assert.equal(await direct(alice,fresh),200);
  const old=proof(alice,a);
  await sql`update daxenvo_private.proof_key set revoked=true where kid=1`;
  assert.equal(await direct(alice,old),403);
  await sql`insert into daxenvo_private.used_proof select gen_random_uuid(),1 from generate_series(1,20)`;
  const single=proof(alice,a,2,next);
  assert.equal(await direct(alice,single),200);
  assert.equal((await sql`select count(*)::int n from daxenvo_private.used_proof where expires=1`)[0].n,4);
  assert.equal(await direct(alice,single),403);
  console.log('ACL / rotation / expiration / purge 16 OK');

  assert.equal((await sql`select count(*)::int n from pg_proc where proname='signed_activity'`)[0].n,1);
  const shared=proof(alice,a,2,next);
  let second;
  await sql.begin(async first=>{
    await identity(first,alice);
    const [{pid}]=await first`select pg_backend_pid() pid`;
    await consume(first,shared);
    let signal;
    const ready=new Promise(resolve=>{signal=resolve;});
    second=sql.begin(async tx=>{
      await identity(tx,alice);
      const [row]=await tx`select pg_backend_pid() pid`;
      signal(row.pid);
      return consume(tx,shared);
    }).then(()=> 'accepted',e=>e.code);
    const other=await Promise.race([ready,second]);
    assert.ok(Number.isInteger(other) && other!==pid);
    let blocked=false;
    for(let i=0;i<60 && !blocked;i++){
      [{blocked}]=await sql`select ${pid}::int=any(pg_blocking_pids(${other}::int)) blocked`;
      if(!blocked) await wait(10);
    }
    assert.ok(blocked);
    console.log('pg_blocking_pids',other,'blocked by',pid);
  });
  assert.equal(await second,'42501');
  assert.equal((await sql`select count(*)::int n from daxenvo_private.used_proof where nonce=${shared.nonce}`)[0].n,1);
  console.log('1 commit, 1 refusal 42501, 1 nonce');
}
}
sandbox(run).catch(e=>{
  console.error(e.code,e.name,e.name==='PostgresError'?e.message:e.stack?.split('\n').slice(0,6));
  process.exitCode=1;
});
