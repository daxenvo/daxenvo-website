import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {randomBytes} from 'node:crypto';
import {setTimeout as wait} from 'node:timers/promises';
import {once} from 'node:events';
import {verifyNative} from './native.mjs';

export async function integration(options) {
  const {a,b,alice,bob,proof,tokens,dsn,key}=options;
  return verifyNative({...options,integration:async ({sql,send,insert,limited,counters,calls})=>{
    const path='/rpc/signed_activity';
    const next=spawn(process.execPath,['node_modules/next/dist/bin/next','dev','--webpack','-H','127.0.0.1','-p','3218'],{
      cwd:'../..',stdio:'inherit',env:{
        PATH:process.env.PATH,HOME:process.env.HOME,NEXT_TELEMETRY_DISABLED:'1',
        DAXENVO_RATE_DATABASE_URL:dsn,DAXENVO_RATE_HASH_KEY:randomBytes(32).toString('hex'),
        LOCAL_PROOF_KID:'1',LOCAL_PROOF_KEY:key.toString('hex'),LOCAL_SIGNED_ACTIVITY:'1',
        SUPABASE_URL:'http://127.0.0.1:3219',SUPABASE_PUBLISHABLE_KEY:'sb_publishable_fixture',
        DAXENVO_AI_MODE:'disabled',DAXENVO_OPENAI_ENABLED:'false',OPENAI_API_KEY:''
      }
    });
    const stopped=once(next,'exit');
    const url='http://127.0.0.1:3218/espace';
    async function page(user,tenant,view){
      const session={access_token:tokens.get(user),refresh_token:'local',
        expires_at:Math.floor(Date.now()/1000)+600,user:{id:user}};
      const encoded=Buffer.from(JSON.stringify(session)).toString('base64url');
      const cookie='sb-127-auth-token=base64-'+encoded+'; daxenvo-company='+tenant;
      return fetch(url+'?vue='+view,{headers:{cookie},redirect:'manual'});
    }
    try{
      let ready;
      for(let i=0;i<100&&!ready;i++){
        ready=await fetch(url,{redirect:'manual'}).catch(()=>null);
        if(!ready) await wait(150);
      }
      assert.equal(ready?.status,303);
      const remaining=60000-Date.now()%60000;
      if(remaining<15000) await wait(remaining+100);
      assert.equal((await insert(alice,a,'Quota')).status,201);
      for(const [actor,tenant,view,own,other] of [
        [alice,a,'activite','Alpha','Beta'],[bob,b,'synthese','Beta','Alpha']
      ]){
        const response=await page(actor,tenant,view);
        assert.equal(response.status,200);
        const html=await response.text();
        assert.ok(html.includes('<strong>'+own+'</strong>') && html.includes('→'),view);
        assert.ok(!html.includes('<strong>'+other+'</strong>'));
        console.log(view,own,'SSR OK');
      }
      await counters(2,1);
      assert.equal(calls(),2);
      limited(await page(alice,a,'activite'));
      assert.equal(calls(),2);
      assert.equal((await send(alice,path,proof(alice,b))).status,403);
      // With the write bucket exhausted, a second overload must disable the exception.
      await sql.unsafe('create function public.signed_activity() returns int language sql as $$select 1$$');
      limited(await send(alice,path,proof(alice,a)));
      await sql.unsafe('drop function public.signed_activity()');
      limited(await insert(alice,a,'Blocked'));
      await counters(2,1);
      console.log('overload + ordinary write 429, read=2 rest_write=1');
      const pending=proof(alice,a);
      let request;
      await sql.begin(async tx=>{
        const [{pid}]=await tx`select pg_backend_pid() pid`;
        await tx`update daxenvo_private.proof_key set revoked=true where kid=1`;
        request=send(alice,path,pending);
        let blocked=false;
        for(let i=0;i<80&&!blocked;i++){
          [{blocked}]=await sql`select exists(select 1 from pg_stat_activity
            where usename='rest_fixture' and ${pid}::int=any(pg_blocking_pids(pid))) blocked`;
          if(!blocked) await wait(10);
        }
        assert.ok(blocked);
        console.log('PostgREST blocked by revocation PID',pid);
      });
      assert.equal((await request).status,403);
      assert.equal((await sql`select count(*)::int n from daxenvo_private.used_proof`)[0].n,2);
      console.log('revocation 403, no extra nonce');
    }finally{
      next.kill('SIGTERM');
      await stopped;
    }
  }});
}
