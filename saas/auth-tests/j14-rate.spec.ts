import {test,expect} from "@playwright/test";
import {randomUUID} from "node:crypto";
test.skip(!process.env.J14_RATE_CONTRACT,"Dedicated disposable database with normal admission limits");
const headers={origin:"http://127.0.0.1:3128"};
test("HTTP admission precedes business writes and AI processing",async({request})=>{
  const login=await request.post("/auth/connexion",{headers,form:{email:"alice@example.invalid",password:"test-only"},maxRedirects:0});
  expect(login.status()).toBe(303);
  const title=randomUUID();
  const data={name:title,sector:"Test",city:"Nantes"};
  for(let i=0;i<30;i++) expect((await request.post("/api/prospects",{headers,data})).status()).toBe(201);
  const rejected=await request.post("/api/prospects",{headers,data});
  expect(rejected.status()).toBe(429);
  expect(Number(rejected.headers()["retry-after"])).toBeGreaterThan(0);
  expect(rejected.headers()["cache-control"]).toContain("no-store");
  expect((await (await request.get("/api/prospects?limit=100")).json()).data.filter((r:{name:string})=>r.name===title)).toHaveLength(30);
  const ai="/api/quote-requests/"+randomUUID()+"/ai-analysis";
  // A deliberately invalid body distinguishes execution reaching the AI handler from an admission refusal.
  for(let i=0;i<4;i++) expect((await request.post(ai,{headers,data:{}})).status()).toBe(400);
  const reads=async()=> (await (await request.get("http://127.0.0.1:3129/j14/source-reads")).json()).sourceReads;
  const before=await reads();
  expect(typeof before).toBe("number");
  const deny=await request.post(ai,{headers,data:{operation:randomUUID()}});
  expect(deny.status()).toBe(429);
  expect(await deny.json()).toEqual({error:"RATE_LIMITED"});
  expect(await reads()).toBe(before);
  for(let i=0;i<9;i++) await request.post("/auth/connexion",{headers:{...headers,"x-forwarded-for":"192.0.2."+i},form:{email:"nobody"+i+"@example.invalid",password:"invalid"},maxRedirects:0});
  const limited=await request.post("/auth/connexion",{headers:{...headers,"x-daxenvo-client-ip":"192.0.2.99"},form:{},maxRedirects:0});
  expect(limited.status()).toBe(429);
});
