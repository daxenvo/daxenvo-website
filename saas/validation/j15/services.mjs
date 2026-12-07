import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

let calls = 0, failure = false, mismatch = false;
const calendars = new Map();
export function serviceProbe(req,reply) {
  calls++;
  if (failure || req.method !== "GET" || req.headers.authorization) return reply(503,{});
  const url = new URL(req.url,"http://127.0.0.1");
  const [,,company,selection,...parts] = url.pathname.split("/");
  const key = company + selection;
  if (!calendars.has(key)) calendars.set(key,{host:randomUUID(),eventType:randomUUID()});
  const calendar = calendars.get(key);
  const uri = "https://api.calendly.com/event_types/" + calendar.eventType;
  if (!parts.length) {
    const sample = selection==="quote_form" ?
      {prospect_id:randomUUID(),title:"Devis fictif",description:"Travaux fictifs"} :
      selection==="email" ? {channel:"email",ready:true,sent:false} : calendar;
    return reply(200,{company:mismatch ? randomUUID() : company,selection,sample});
  }
  if (parts.join("/")==="event_types/"+calendar.eventType)
    return reply(200,{resource:{uri,active:true,kind:"solo",duration:Number(selection.slice(-2)),
      profile:{owner:"https://api.calendly.com/users/"+calendar.host},
      is_paid:false,custom_questions:[],locations:[]}});
  if (parts[0]==="event_type_available_times" && url.searchParams.get("event_type")===uri)
    return reply(200,{collection:[{status:"available",invitees_remaining:1,
      start_time:new Date(Date.now()+3600000).toISOString()}]});
  return reply(404,{});
}

export async function test({sql,account,a,b,url,origin}) {
  const alpha = await account(a,"owner",1280);
  const beta = await account(b,"owner",390);
  const api = origin+"/api/onboarding/services";
  const send = (actor,company,data,site=origin) => actor.page.request.post(api,{
    headers:{origin:site,"x-daxenvo-company":company},data,
  });
  const save = {action:"save",service:"calendar",selection:"calendly_60",revision:null};
  const {page} = alpha;
  await page.goto(url);
  const panel = page.locator("section").filter({has:page.getByText("Services · Simulation locale",{exact:true})});
  for (const [i,value] of ["calendly_30","quote_form","email"].entries()) {
    if (i===1) await page.setViewportSize({width:390,height:844});
    const group = panel.locator("fieldset").nth(i);
    await group.locator("select").selectOption(value);
    await group.getByText("Enregistrer",{exact:true}).click();
    await group.getByText(/À vérifier/).waitFor();
    await group.getByText("Vérifier",{exact:true}).click();
    await group.getByText("Vérification simulée réussie").waitFor();
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  }
  assert.equal(calls,5);
  await page.reload();
  await panel.getByText(/À vérifier/).first().waitFor();
  assert.equal(await panel.getByText(/À vérifier/).count(),3);
  assert.equal(await panel.locator("select").first().inputValue(),"calendly_30");
  const [row] = await sql`select * from setup_services where company_id=${a} and service='calendar'`;
  const verify = {action:"verify",service:"calendar",revision:row.revision};
  failure=true;
  await panel.getByText("Vérifier",{exact:true}).first().click();
  await panel.getByRole("alert").waitFor();
  failure=false;
  mismatch=true;
  assert.equal((await send(alpha,a,verify)).status(),503);
  mismatch=false;
  const ok = await send(alpha,a,verify);
  assert.equal(ok.status(),200);
  assert.deepEqual(Object.keys(await ok.json()).sort(),["revision","selection","service"]);
  console.log("PASS 3 services, mobile, reload, outage, wrong tenant binding, recovery");
  const before = calls;
  assert.equal((await send(alpha,b,verify)).status(),409);
  assert.equal((await send(beta,b,verify)).status(),409);
  assert.equal((await send(alpha,a,verify,"https://other.invalid")).status(),403);
  assert.equal((await send(alpha,a,{...save,token:"invalid"})).status(),400);
  assert.equal((await send(alpha,a,{...save,selection:"email"})).status(),400);
  assert.equal((await send(alpha,a,save)).status(),409);
  assert.equal((await send(beta,b,save)).status(),200);
  for (const role of ["admin","member"]) {
    const actor = await account(a,role,800);
    for (const command of [save,verify]) assert.equal((await send(actor,a,command)).status(),403);
    await rls(actor,0,a);
  }
  async function rls(actor,count,foreign) {
    await sql.begin(async tx=>{
      await tx.unsafe("set local role authenticated");
      await tx`select set_config('request.jwt.claims',${JSON.stringify({sub:actor.user.id})},true)`;
      assert.equal((await tx`select * from setup_services`).length,count);
      assert.equal((await tx`update setup_services set selection='off' where company_id=${foreign}`).count,0);
    });
  }
  await rls(alpha,3,b);
  await rls(beta,1,a);
  const updates=await Promise.all([1,2].map(()=>send(alpha,a,{...save,selection:"off",revision:row.revision})));
  assert.deepEqual(updates.map(r=>r.status()).sort(),[200,409]);
  assert.equal((await send(alpha,a,verify)).status(),409);
  assert.equal(calls,before);
  const [other] = await sql`select * from setup_services where company_id=${b}`;
  assert.equal(other.selection,"calendly_60");
  await sql`update daxenvo_rate.policy set individual=1 where operation='write'`;
  const check = {...verify,revision:other.revision};
  const first = await send(beta,b,check);
  if(first.status()===200) assert.equal(calls,before+3);
  else assert.equal(first.status(),429);
  const previous = calls;
  const limited = await send(beta,b,check);
  assert.equal(limited.status(),429);
  assert.ok(Number(limited.headers()["retry-after"])>0);
  assert.equal(calls,previous);
  console.log("PASS ownership, RLS A/B, revision race, disconnect, 429 before probe");
}
