import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {randomBytes} from 'node:crypto';
import {createServer} from 'node:http';
import {once} from 'node:events';
import {setTimeout as wait} from 'node:timers/promises';

export async function verifyNative({db,dsn,jwtKey,tokens,a,b,alice,bob,read,app,startNext,proof,integration}) {
  const sql=db.sql;
  const password=randomBytes(32).toString('hex');
  const port=new URL(dsn).port;
  const rest='http://127.0.0.1:3220';
  await db.exec(`
    create role rest_fixture login noinherit password '${password}';
    grant anon,authenticated to rest_fixture;
    update daxenvo_rate.policy set individual=1 where operation in ('read','rest_write');
  `);
  const api=spawn(process.env.POSTGREST_BIN || './.pg/postgrest',[],{stdio:'ignore',env:{
    PATH:process.env.PATH,PGRST_SERVER_HOST:'127.0.0.1',PGRST_SERVER_PORT:'3220',
    PGRST_DB_URI:`postgres://rest_fixture:${password}@127.0.0.1:${port}/postgres`,
    PGRST_DB_ANON_ROLE:'anon',PGRST_JWT_SECRET:jwtKey,
    PGRST_DB_PRE_REQUEST:'daxenvo_rate.prototype_pre_request'
  }});
  const stopped=once(api,'exit');
  let next, calls=0, upstreamDelay;
  // Only Auth is simulated. Forward the SDK requests unchanged except for the gateway prefix.
  const proxy=createServer(async(req,res)=>{
    const subject=[alice,bob].find(id=>req.headers.authorization==='Bearer '+tokens.get(id));
    if(req.url==='/auth/v1/user'){
      res.writeHead(subject?200:401,{'Content-Type':'application/json'});
      return res.end(JSON.stringify({id:subject}));
    }
    if(!req.url.startsWith('/rest/v1/')) return res.writeHead(404).end();
    let body='';
    for await(const part of req) body+=part;
    const path=req.url.slice('/rest/v1'.length);
    if(path==='/rpc/signed_activity') calls++;
    const headers=new Headers(req.headers);
    for(const h of ['host','connection','content-length','transfer-encoding']) headers.delete(h);
    try{
      const response=await fetch(rest+path,{method:req.method,headers,body:body||undefined,redirect:'error'});
      if(response.status===429) upstreamDelay=response.headers.get('retry-after');
      res.statusCode=response.status;
      for(const h of ['content-type','retry-after','cache-control'])
        if(response.headers.has(h)) res.setHeader(h,response.headers.get(h));
      res.end(await response.text());
    }catch{res.writeHead(502).end();}
  });
  const send=(id,path,data)=>fetch(rest+path,{method:'POST',headers:{
    authorization:'Bearer '+tokens.get(id),'content-type':'application/json'
  },body:JSON.stringify(data)});
  const insert=(id,tenant,name)=>send(id,'/prospects',{company_id:tenant,name,sector:'Test',city:'Paris'});
  async function counters(readHits,writeHits){
    for(const [op,hits] of [['read',readHits],['rest_write',writeHits]]){
      const rows=await sql`select scope,sum(hits)::int n from daxenvo_rate.counter where operation=${op} group by scope`;
      for(const scope of ['aggregate','individual'])
        assert.equal(rows.find(row=>row.scope===scope)?.n??0,hits,op+' '+scope);
    }
  }
  function limited(response){
    assert.equal(response.status,429);
    const delay=Number(response.headers.get('retry-after'));
    assert.ok(Number.isInteger(delay)&&delay>=1&&delay<=60);
    return delay;
  }
  try{
    await once(proxy.listen(3219,'127.0.0.1'),'listening');
    for(let i=0;i<80;i++){
      if(api.exitCode!==null) throw Error('PostgREST stopped');
      if(await fetch(rest).catch(()=>null)) break;
      await wait(100);
    }
    if (integration) return await integration({sql,send,insert,limited,counters,calls:()=>calls});
    next=startNext();
    let initial;
    for(let i=0;i<100&&!initial;i++){
      initial=await fetch(app).catch(()=>null);
      if(!initial) await wait(150);
    }
    assert.equal(initial?.status,401);
    const remaining=60000-Date.now()%60000;
    if(remaining<8000) await wait(remaining+100);
    assert.equal((await insert(alice,b,'Foreign')).status,403);
    assert.equal((await insert(alice,a,'Allowed')).status,201);
    const writeDelay=limited(await insert(alice,a,'Blocked'));
    await counters(0,1);
    for(const [user,own,other,title] of [[alice,a,b,'Alpha'],[bob,b,a,'Beta']]){
      const path='/rpc/signed_activity';
      assert.equal((await send(user,path,{...proof(user,own),mac:null})).status,403);
      assert.equal((await send(user,path,proof(user,other))).status,403);
      assert.equal((await read(user,other)).status,403);
      const ok=await read(user,own);
      assert.equal(ok.status,200);
      const data=await ok.json();
      assert.ok(data.some(row=>row.kind==='statut'));
      assert.ok(data.every(row=>row.title===title));
      const before=calls;
      const delay=limited(await read(user,own));
      assert.equal(calls,before);
      console.log(title,'200, 429 Retry-After',delay,'no extra RPC');
    }
    await counters(2,1);
    assert.equal((await insert(bob,b,'Second')).status,201);
    // STABLE runs read-only. The old entry point must refuse by ACL/guard.
    assert.equal((await send(alice,'/rpc/client_dashboard',{tenant:a,panel:'activite'})).status,403);
    limited(await insert(alice,a,'Denied'));
    await counters(2,2);
    assert.equal((await sql`select count(*)::int n from daxenvo_private.used_proof`)[0].n,2);
    assert.equal((await sql`select count(*)::int n from prospects where name in ('Foreign','Blocked','Denied')`)[0].n,0);
    console.log('PostgREST 429 Retry-After',writeDelay,'read=2 rest_write=2 proofs=2 forbidden writes=0');
    // Fault injection in this disposable cluster only. Reproduce the original
    // hook conflict to verify native error propagation through the SSR client.
    await db.exec(`
      update daxenvo_rate.policy set individual=2 where operation='read';
      create or replace function daxenvo_rate.prototype_pre_request() returns void
        language plpgsql security invoker set search_path='' as $$
        begin perform daxenvo_rate.check_rest(); end $$;
    `);
    const propagated=limited(await read(alice,a));
    assert.equal(String(propagated),upstreamDelay);
    await counters(3,2);
    assert.equal((await sql`select count(*)::int n from daxenvo_private.used_proof`)[0].n,2);
    console.log('Injected native 429 propagated with identical Retry-After',propagated);
  }finally{
    next?.kill('SIGTERM');
    proxy.close();
    api.kill('SIGTERM');
    await stopped;
  }
}
