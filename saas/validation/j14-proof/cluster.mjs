import postgres from 'postgres';
import {mkdtemp,rm,writeFile} from 'node:fs/promises';
import {execFileSync} from 'node:child_process';
import {randomBytes} from 'node:crypto';
import {createServer} from 'node:net';
import {once} from 'node:events';
import {resolve} from 'node:path';

export async function sandbox(run) {
  const bin=resolve(process.env.PG_BIN || '.pg/node_modules/@embedded-postgres/linux-x64/native/bin');
  const probe=createServer().listen(0,'127.0.0.1');
  await once(probe,'listening');
  const port=probe.address().port;
  await new Promise(done=>probe.close(done));
  const dir=await mkdtemp(resolve('.pg-test-'));
  const password=randomBytes(32).toString('hex');
  const runtime=randomBytes(32).toString('hex');
  const data=dir+'/data';
  const ctl=(...args)=>execFileSync(bin+'/pg_ctl',['-D',data,'-w',...args],{stdio:'pipe'});
  let sql,started=false;
  try {
    await writeFile(dir+'/pw',password,{mode:0o600});
    execFileSync(bin+'/initdb',['-D',data,'-U','fixture','--auth=scram-sha-256','--pwfile='+dir+'/pw','--locale=C','-E','UTF8']);
    ctl('-o',"-h 127.0.0.1 -k '' -p "+port,'-l',dir+'/log','start');
    started=true;
    sql=postgres({host:'127.0.0.1',port,username:'fixture',database:'postgres',password,max:5,onnotice:()=>{}});
    const db={
      async exec(s){
        const connection=await sql.reserve();
        try {await connection.unsafe(s).simple();} finally {connection.release();}
      },
      query:async(s,args=[])=>({rows:await sql.unsafe(s,args)}),
      sql,
      async provision(){
        await sql.unsafe("alter role daxenvo_rate_runtime login password '"+runtime+"'");
        return 'postgres://daxenvo_rate_runtime:'+runtime+'@127.0.0.1:'+port+'/postgres';
      }
    };
    await run(db);
  }finally{
    await sql?.end({timeout:2});
    if(started) ctl('stop','-m','immediate');
    await rm(dir,{recursive:true});
  }
}
