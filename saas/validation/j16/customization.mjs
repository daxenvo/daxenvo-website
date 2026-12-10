import assert from "node:assert/strict";
import { expect } from "@playwright/test";
import { randomUUID } from "node:crypto";

export async function test({sql, account, a, b, origin, url}) {
  const owner = await account(a,"owner",1280);
  const admin = await account(a,"admin",800);
  const member = await account(a,"member",390);
  const beta = await account(b,"owner",390);
  const anon = await owner.page.context().browser().newContext();
  const ids = [];
  for (const company of [a,b]) {
    const prospect = randomUUID(), id = randomUUID();
    await sql`insert into prospects(id,company_id,name,sector,city) values(${prospect},${company},'Client fictif','Bâtiment','Nantes')`;
    await sql`insert into quote_requests(id,company_id,prospect_id,title,description,project_type,city,budget,requested_timeline)
      values(${id},${company},${prospect},'Devis fictif','Travaux de rénovation','Peinture','Nantes',1000,'dans 5 jours')`;
    ids.push(id);
  }
  const [id,foreign] = ids;
  const path = target => origin+"/api/quote-requests/"+target+"/qualifications";
  const send = (actor,company,target) => actor.page.request.post(path(target),{headers:{origin,"x-daxenvo-company":company}});
  async function qualify(actor,company,target) {
    const response = await send(actor,company,target);
    assert.equal(response.status(),201);
    return (await response.json()).data;
  }
  const baseline = await qualify(member,a,id);
  assert.deepEqual((await qualify(beta,b,foreign)).result,baseline.result);
  assert.equal(baseline.business_revision,null);
  assert.equal(baseline.result.priorite,"a_preciser");
  assert.equal((await anon.request.post(path(id),{headers:{origin}})).status(),401);
  await anon.close();
  assert.equal((await send(owner,a,foreign)).status(),404);
  assert.equal((await send(beta,b,id)).status(),404);
  const fields = {minimum_budget:500,urgent_days:5,custom_rules:true,review_all:false};
  for (const [i,change] of [{city:"Nantes"},{sector:"Bâtiment",services:"Peinture, Toiture"},fields,
    {timezone:"Europe/Paris",weekdays:[1,3],opens:"08:00",closes:"16:00"}].entries())
    assert.equal(await owner.patch(i,change),200);
  assert.equal(await admin.patch(4,fields),403);
  assert.equal(await member.patch(4,fields),403);
  assert.equal(await beta.patch(4,fields,a),409);
  assert.equal(await owner.patch(4,{...fields,urgent_days:0}),400);
  assert.equal(await owner.patch(4,{sector:"Bâtiment",services:", ,"}),400);
  const urgent = await qualify(member,a,id);
  assert.equal(urgent.business_revision,4);
  assert.equal(urgent.result.priorite,"elevee");
  assert.deepEqual(urgent.result.informationsManquantes,[]);
  assert.equal(urgent.result.requiresHumanReview,false);
  assert.deepEqual((await qualify(beta,b,foreign)).result,baseline.result);
  for(const [actor,count] of [[beta,0],[member,0],[admin,0],[owner,1]]) {
    await sql.begin(async tx=>{
      await tx.unsafe("set local role authenticated");
      await tx`select set_config('request.jwt.claims',${JSON.stringify({sub:actor.user.id})},true)`;
      assert.equal((await tx`select * from company_setup`).length,count);
      if (actor!==owner)
        assert.equal((await tx`update company_setup set minimum_budget=0,revision=revision+1 where company_id=${a}`).count,0);
    });
  }
  const {page} = owner;
  await page.goto(url);
  await page.getByRole("button",{name:"Modifier les prestations"}).click();
  await page.locator('[name="services"]').fill("Toiture");
  await page.getByRole("button",{name:"Enregistrer et continuer"}).click();
  await expect(page.locator("#setup-title")).toContainText("3 sur 4");
  const outside = await qualify(member,a,id);
  assert.equal(outside.result.priorite,"a_preciser");
  assert.match(outside.result.motif,/catalogue/);
  assert.equal(await owner.patch(5,{sector:"Bâtiment",services:"PEINTURE"}),200);
  assert.equal(await owner.patch(6,{...fields,minimum_budget:1001}),200);
  const low = await qualify(member,a,id);
  assert.match(low.result.motif,/1001/);
  assert.equal(low.result.requiresHumanReview,true);
  await page.setViewportSize({width:390,height:844});
  await page.reload();
  await page.getByRole("button",{name:"Modifier les critères commerciaux"}).click();
  await page.locator('[name="minimum_budget"]').fill("1000");
  await page.locator('[name="urgent_days"]').fill("4");
  await page.locator('[name="review_all"]').check();
  await page.getByRole("button",{name:"Enregistrer et continuer"}).click();
  await expect(page.locator("#setup-title")).toContainText("4 sur 4");
  const standard = await qualify(member,a,id);
  assert.equal(standard.result.priorite,"moyenne");
  assert.equal(standard.result.requiresHumanReview,true);
  const persisted=await sql`select revision,review_all,services from company_setup where company_id=${a}`;
  assert.deepEqual({...persisted[0]},{revision:8,review_all:true,services:"PEINTURE"});
  await sql`update quote_requests set budget=0,requested_timeline='à discuter' where id=${id}`;
  const incomplete = await qualify(member,a,id);
  assert.equal(incomplete.result.priorite,"a_preciser");
  assert.ok(incomplete.result.informationsManquantes.includes("budget"));
  assert.ok(incomplete.result.informationsManquantes.includes("delai"));
  assert.equal(incomplete.result.requiresHumanReview,true);
  assert.equal(await owner.patch(8,{...fields,custom_rules:false}),200);
  await sql`update quote_requests set budget=1000,requested_timeline='dans 5 jours' where id=${id}`;
  assert.deepEqual((await qualify(member,a,id)).result,baseline.result);
  const history=await owner.page.request.get(path(id));
  assert.equal(history.status(),200);
  const {data} = await history.json();
  assert.deepEqual(data.map(x=>x.business_revision),[null,8,8,7,5,4,null]);
  assert.deepEqual(data.at(-1).result,baseline.result);
  await sql`update daxenvo_rate.policy set individual=1 where operation in ('write','qualification')`;
  await owner.patch(9,fields);
  const before = (await sql`select revision from company_setup where company_id=${a}`)[0].revision;
  assert.equal(await owner.patch(before,fields),429);
  assert.equal((await sql`select revision from company_setup where company_id=${a}`)[0].revision,before);
  await send(member,a,id);
  const rows = await sql`select id from request_qualifications where request_id=${id}`;
  assert.equal((await send(member,a,id)).status(),429);
  assert.equal((await sql`select id from request_qualifications where request_id=${id}`).length,rows.length);
  console.log("PASS catalogue, budget, deadline, manual review, defaults, historical revisions, roles/RLS A-B, validation and 429 without effects");
}
