import assert from "node:assert/strict";
import test from "node:test";
import {randomBytes} from "node:crypto";
import {admit,AdmissionError,clientNetwork,rateConnection} from "./admission.ts";

test("identity ignores untrusted forwarding and requires ingress proof when configured",()=>{
  const headers=new Headers({"forwarded":"for=192.0.2.1","cf-connecting-ip":"192.0.2.2",
    "x-forwarded-for":"192.0.2.3","x-daxenvo-client-ip":"192.0.2.4"});
  assert.equal(clientNetwork(headers,undefined),"shared");
  const secret=randomBytes(32).toString("hex");
  assert.throws(()=>clientNetwork(headers,secret),{status:403});
  headers.set("x-daxenvo-ingress",secret);
  assert.equal(clientNetwork(headers,secret),"192.0.2.4");
  for(const ip of ["2001:db8:0:1::1","2001:db8:0:1::abcd"]){
    headers.set("x-daxenvo-client-ip",ip);
    assert.equal(clientNetwork(headers,secret),"2001:db8:0:1::/64");
  }
  headers.set("x-daxenvo-client-ip","::ffff:192.0.2.4");
  assert.equal(clientNetwork(headers,secret),"192.0.2.4");
  headers.set("x-daxenvo-client-ip","192.0.2.1, 192.0.2.2");
  assert.throws(()=>clientNetwork(headers,secret),{status:403});
});

test("missing or unavailable counter fails closed, without sensitive error text",async()=>{
  delete process.env.DAXENVO_RATE_DATABASE_URL;
  process.env.DAXENVO_RATE_HASH_KEY=randomBytes(32).toString("hex");
  const unavailable=(err:unknown)=>err instanceof AdmissionError && err.status===503 && err.message==="RATE_UNAVAILABLE";
  await assert.rejects(admit("write","u","a"),unavailable);
  assert.throws(()=>rateConnection("postgres://postgres:x@127.0.0.1/postgres"),{status:503});
  process.env.DAXENVO_RATE_DATABASE_URL="postgres://daxenvo_rate_runtime:unused@127.0.0.1:1/postgres";
  await assert.rejects(admit("write","u","a"),unavailable);
});
