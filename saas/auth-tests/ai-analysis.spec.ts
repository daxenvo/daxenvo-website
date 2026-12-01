import { randomUUID } from "node:crypto";
import { expect,test } from "@playwright/test";
const headers={origin:"http://127.0.0.1:3128"};
const endpoint=(id:string)=>"/api/quote-requests/"+id+"/ai-analysis";
test("AI authorization and disabled configuration through Next.js",async({request})=>{
  const data={operation:randomUUID()};
  expect((await request.post(endpoint(randomUUID()),{headers,data})).status()).toBe(401);
  await request.post("/auth/connexion",{headers,maxRedirects:0,form:{email:"alice@example.invalid",password:"test-only"}});
  const prospect=await request.post("/api/prospects",{headers,data:{name:"Fixture",sector:"Test",city:"Paris"}});
  const row=await request.post("/api/quote-requests",{headers,data:{title:"Test",description:"Demande fictive",prospect_id:(await prospect.json()).data.id}});
  const url=endpoint((await row.json()).data.id);
  expect((await request.post(url,{headers:{origin:"https://example.invalid"},data})).status()).toBe(403);
  expect((await request.post(url,{headers,data:{...data,model:"forged"}})).status()).toBe(400);
  const disabled=await request.post(url,{headers,data});expect(disabled.status()).toBe(503);
  expect(await disabled.json()).toEqual({error:"NOT_CONFIGURED"});expect(disabled.headers()["cache-control"]).toContain("no-store");
  await request.post("/auth/entreprise",{headers,maxRedirects:0,form:{company_id:"20000000-0000-4000-8000-000000000002"}});
  expect((await request.post(url,{headers,data})).status()).toBe(404);
});

test("J12-2 reads history only for objects of the authenticated active company",async({request})=>{
  expect((await request.get(endpoint(randomUUID()))).status()).toBe(401);
  await request.post("/auth/connexion",{headers,maxRedirects:0,form:{email:"alice@example.invalid",password:"test-only"}});
  const prospect=await request.post("/api/prospects",{headers,data:{name:"Devis test",sector:"Test",city:"Paris"}});
  const row=await request.post("/api/quote-requests",{headers,data:{title:"Test",description:"Lecture simulée",prospect_id:(await prospect.json()).data.id}});
  const url=endpoint((await row.json()).data.id);
  const own=await request.get(url);
  expect(own.status()).toBe(200);
  expect(await own.json()).toEqual({mode:"disabled",data:[],nextCursor:null});
  expect(own.headers()["cache-control"]).toContain("no-store");
  expect((await request.get(url+"?before=0")).status()).toBe(400);
  await request.post("/auth/entreprise",{headers,maxRedirects:0,form:{company_id:"20000000-0000-4000-8000-000000000002"}});
  expect((await request.get(url)).status()).toBe(404);
});

test("J13 — les lectures métier privées exigent une session et refusent le cache public",async({request})=>{
  const id=randomUUID();
  const paths=["/api/prospects","/api/quote-requests","/api/appointments","/api/followups"];
  for(const path of [...paths,...paths.map(path=>path+"/"+id),
    ...["qualifications","qualifications/latest","ai-analysis","bookings","followup-automation"].map(s=>"/api/quote-requests/"+id+"/"+s)]){
    const res=await request.get(path);
    expect(res.status(),path).toBe(401);
    expect(res.headers()["cache-control"],path).toContain("no-store");
  }
});
