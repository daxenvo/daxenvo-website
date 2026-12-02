import assert from "node:assert/strict";
import postgres from "postgres";

export async function verifyDatabase(admin,url) {
  const first=postgres(url,{max:1}),second=postgres(url,{max:1});
  try {
    await admin.unsafe("update daxenvo_rate.policy set individual=2,aggregate_limit=3 where operation='write'");
    const attempt=(db,user,company)=>db`select daxenvo_rate.admit('write',${user},${company}) as wait`;
    assert.equal((await attempt(first,"alice","A"))[0].wait,0);
    assert.equal((await attempt(second,"alice","A"))[0].wait,0);
    assert.ok((await attempt(first,"alice","A"))[0].wait>0);
    // Alice's refusal did not spend the last tenant admission; two independent sessions race for it.
    const [pidA]=await first`select pg_backend_pid() as pid`,[pidB]=await second`select pg_backend_pid() as pid`;
    assert.notEqual(pidA.pid,pidB.pid);
    let release,held;
    const lock=new Promise(resolve=>{held=resolve;}), gate=new Promise(resolve=>{release=resolve;});
    const winner=first.begin(async tx=>{const [r]=await attempt(tx,"bob","A");held();await gate;return r.wait;});
    await lock;
    const waiter=Promise.resolve(attempt(second,"carol","A"));
    let blocked=false;
    try {
      for(let i=0;i<50&&!blocked;i++){
        const [s]=await admin`select ${pidA.pid}::int=any(pg_blocking_pids(${pidB.pid})) as blocked`;
        blocked=s.blocked;
        if(!blocked) await new Promise(resolve=>setTimeout(resolve,5));
      }
    } finally {release();}
    assert.equal(await winner,0); assert.ok((await waiter)[0].wait>0); assert.ok(blocked);
    assert.equal((await attempt(second,"carol","B"))[0].wait,0);
    // Move existing rows into the previous window in the disposable DB.
    await admin.unsafe("update daxenvo_rate.counter set minute=minute-1");
    assert.equal((await attempt(first,"alice","A"))[0].wait,0);
    await assert.rejects(first`select * from daxenvo_rate.counter`,{code:"42501"});
    await assert.rejects(first`update daxenvo_rate.policy set individual=999`,{code:"42501"});
    const [acl]=await admin`select has_function_privilege('authenticated','daxenvo_rate.admit(text,text,text)','execute') as exposed,
      (select rolbypassrls or rolcanlogin from pg_roles where rolname='daxenvo_rate_meter') as privileged`;
    assert.deepEqual({...acl},{exposed:false,privileged:false});
    console.log("PG: admission, user/tenant caps, rollback, overlapping sessions, reset, isolation and ACL passed.");
  } finally {await Promise.all([first.end(),second.end()]);}
}
