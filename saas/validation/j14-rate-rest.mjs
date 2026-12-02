import assert from "node:assert/strict";
import {createHmac,randomBytes,randomUUID} from "node:crypto";
import {spawn} from "node:child_process";
import {once} from "node:events";

// Exercise the optional hook through a real local Data API; only JWT issuance is simulated.
export async function verifyRest(sql,port) {
  const pw=randomBytes(32).toString("hex"), key=randomBytes(32).toString("hex");
  await sql.unsafe(`create role rest_fixture login noinherit password '${pw}';
    grant anon,authenticated to rest_fixture;
    create table public.fixture(id uuid primary key default gen_random_uuid(), actor uuid not null);
    alter table public.fixture enable row level security;
    grant insert,select on public.fixture to authenticated;
    create policy fixture_owner on public.fixture to authenticated using
      (actor=(current_setting('request.jwt.claims',true)::jsonb->>'sub')::uuid);
    update daxenvo_rate.policy set individual=1 where operation='rest_write';`);
  const server=spawn(process.env.POSTGREST_BIN || "postgrest",[],{stdio:"ignore",env:{
    PATH:process.env.PATH,PGRST_DB_URI:`postgres://rest_fixture:${pw}@127.0.0.1:${port}/postgres`,PGRST_DB_ANON_ROLE:"anon",
    PGRST_DB_PRE_REQUEST:"daxenvo_rate.check_rest",PGRST_SERVER_HOST:"127.0.0.1",PGRST_SERVER_PORT:"3136",PGRST_JWT_SECRET:key,
  }});
  const stopped=once(server,"exit");
  const base="http://127.0.0.1:3136";
  const a=randomUUID(),b=randomUUID();
  function jwt(actor){
    const encode=x=>Buffer.from(JSON.stringify(x)).toString("base64url");
    const unsigned=encode({alg:"HS256",typ:"JWT"})+"."+encode({role:"authenticated",sub:actor,exp:Math.floor(Date.now()/1000)+120});
    return unsigned+"."+createHmac("sha256",key).update(unsigned).digest("base64url");
  }
  async function insert(actor,target){
    return fetch(base+"/fixture",{method:"POST",headers:{authorization:"Bearer "+jwt(actor),"content-type":"application/json"},
      body:JSON.stringify({actor:target})});
  }
  try{
    let ready=false;
    for(let i=0;i<60&&!ready;i++){
      try {ready=(await fetch(base)).ok;}catch{}
      if(!ready) await new Promise(resolve=>setTimeout(resolve,100));
    }
    assert.ok(ready,"local PostgREST unavailable");
    assert.equal((await insert(a,b)).status,403);
    assert.equal((await insert(a,a)).status,201);
    const denied=await insert(a,a);
    assert.equal(denied.status,429);
    assert.ok(Number(denied.headers.get("retry-after"))>0);
    assert.equal((await denied.json()).code,"RATE_LIMITED");
    assert.equal((await insert(b,b)).status,201);
    assert.deepEqual((await (await fetch(base+"/fixture?select=actor",{headers:{authorization:"Bearer "+jwt(a)}})).json()),[{actor:a}]);
    assert.equal((await sql`select count(*)::int as n from public.fixture`)[0].n,2);
    console.log("PostgREST: direct 429 + Retry-After, RLS 403, independent actor and two persisted rows.");
  }finally{server.kill();await stopped;}
}
