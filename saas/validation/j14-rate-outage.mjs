import assert from "node:assert/strict";
import {spawn} from "node:child_process";
import {once} from "node:events";

// Production Next server with a deliberately unreachable loopback store and no provider.
export async function verifyOutage(env) {
  const server=spawn(process.execPath,["node_modules/next/dist/bin/next","start","--hostname","127.0.0.1","--port","3137"],{
    env:{...env,DAXENVO_RATE_DATABASE_URL:"postgres://daxenvo_rate_runtime:unused@127.0.0.1:1/postgres"},stdio:"ignore"});
  const stopped=once(server,"exit");
  try{
    let response;
    const endpoint="http://127.0.0.1:3137/api/prospects";
    for(let i=0;i<80;i++){
      try {response=await fetch(endpoint,{method:"POST"});break;}catch{await new Promise(resolve=>setTimeout(resolve,80));}
    }
    assert.equal(response?.status,503);
    assert.deepEqual(await response.json(),{error:"RATE_UNAVAILABLE"});
    assert.match(response.headers.get("cache-control"),/no-store/);
    console.log("Next.js: unavailable PostgreSQL returned private 503 before authentication and business mutation.");
  }finally{server.kill();await stopped;}
}
