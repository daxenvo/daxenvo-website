import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { serviceProbe as mock } from "./services.mjs";

let available = true, probes = 0;
export function serviceProbe(req,reply) {
  probes++;
  return available ? mock(req,reply) : reply(503,{});
}

export async function test({sql,account,a,b,url,origin}) {
  const {page,user} = await account(a,"owner",1280);
  const beta = await account(b,"owner",390);
  const endpoint = origin+"/api/onboarding/activate";
  const post = (client,company,data) => client.request.post(endpoint,{
    headers:{origin,"x-daxenvo-company":company},data,
  });
  const button = page.getByRole("button",{name:"Activer en local"});
  await page.goto(url);
  await button.waitFor();
  assert.ok(await button.isDisabled());
  const invalid = {setup_revision:1,bindings:{calendar:randomUUID(),intake:randomUUID(),reply:randomUUID()}};
  assert.equal((await post(page,a,invalid)).status(),409);
  for(const company of [a,b]) {
    await sql`insert into company_setup values(${company},1,'Nantes','Plomberie','Installation',0,3,
      'Europe/Paris',array[1,3],'09:00','17:00')`;
    await sql`insert into setup_services(company_id,service,selection) values
      (${company},'calendar','calendly_30'),(${company},'intake','quote_form'),(${company},'reply','email')`;
  }
  async function snapshot(company) {
    const rows = await sql`select * from setup_services where company_id=${company}`;
    return {setup_revision:1,bindings:Object.fromEntries(rows.map(r=>[r.service,r.revision]))};
  }
  const data = await snapshot(a);
  const other = await snapshot(b);
  for (const role of ["member","admin"]) {
    const actor = await account(a,role,800);
    assert.equal((await post(actor.page,a,data)).status(),403);
  }
  assert.equal((await post(page,b,other)).status(),409);
  assert.equal((await post(beta.page,b,data)).status(),409);
  assert.equal(probes,0);
  await assert.rejects(sql.begin(async tx=>{
    await tx.unsafe("set local role authenticated");
    await tx`select set_config('request.jwt.claims',${JSON.stringify({sub:user.id})},true)`;
    await tx`insert into local_activation(company_id,setup_revision,bindings) values(${a},1,${tx.json(data.bindings)})`;
  }),{code:"42501"});
  available=false;
  assert.equal((await post(page,a,data)).status(),503);
  available=true;
  await sql.unsafe("alter table quote_requests add constraint inject_failure check(false)");
  assert.equal((await post(page,a,data)).status(),503);
  for(const table of ["local_activation","prospects","quote_requests"])
    assert.equal((await sql.unsafe("select * from "+table)).length,0);
  await sql.unsafe("alter table quote_requests drop constraint inject_failure");
  console.log("PASS prerequisites, roles, A/B, direct insert denied, outage and rollback");
  const responses = await Promise.all([post(page,a,data),post(page,a,data)]);
  assert.deepEqual(responses.map(r=>r.status()).sort(),[200,201]);
  const [one,two] = await Promise.all(responses.map(r=>r.json()));
  assert.deepEqual(one,two);
  const before = probes;
  assert.deepEqual(await (await post(page,a,data)).json(),one);
  assert.equal(probes,before);
  await page.reload();
  const link = page.getByRole("link",{name:"Voir la demande fictive"});
  await link.waitFor();
  assert.ok((await link.getAttribute("href")).includes(one.request_id));
  await link.click();
  await page.getByText("Demande fictive · Découverte",{exact:true}).first().waitFor();
  await beta.page.goto(url);
  await beta.page.getByRole("button",{name:"Activer en local"}).click();
  await beta.page.getByRole("link",{name:"Voir la demande fictive"}).waitFor();
  for (const actor of [user,beta.user]) {
    await sql.begin(async tx=>{
      await tx.unsafe("set local role authenticated");
      await tx`select set_config('request.jwt.claims',${JSON.stringify({sub:actor.id})},true)`;
      for (const table of ["local_activation","prospects","quote_requests"]) {
        const rows=await tx.unsafe("select * from "+table);
        assert.equal(rows.length,1);
        assert.equal(rows[0].company_id,actor===user?a:b);
      }
    });
  }
  await sql`update daxenvo_rate.policy set individual=1 where operation='write'`;
  await post(page,a,data);
  const limited = await post(page,a,data);
  assert.equal(limited.status(),429);
  assert.ok(Number(limited.headers()["retry-after"])>0);
  assert.equal((await sql`select * from quote_requests`).length,2);
  console.log("PASS concurrent activation, replay, desktop detail, mobile activation, RLS, 429");
}
