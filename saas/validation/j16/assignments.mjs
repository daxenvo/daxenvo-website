import assert from "node:assert/strict";
import { expect } from "@playwright/test";

export async function test({sql, account, a, b, origin}) {
  const owner = await account(a,"owner",1280);
  const admin = await account(a,"admin",800);
  const member = await account(a,"member",390);
  const beta = await account(b,"owner",390);
  const headers = company => ({origin, "x-daxenvo-company":company});
  const api = origin+"/api/team/assignments";
  const send = async (actor,panel,dossier,assignee,expected,company=a) => {
    const response = await actor.page.request.post(api,{headers:headers(company),data:{panel,dossier,assignee,expected}});
    return response.status();
  };
  const asUser = (actor,fn) => sql.begin(async tx => {
    await tx.unsafe("set local role authenticated");
    await tx`select set_config('request.jwt.claims',${JSON.stringify({sub:actor.user.id})},true)`;
    return fn(tx);
  });
  async function seed(company) {
    const [p] = await sql`insert into prospects(company_id,name,sector,city) values(${company},'Atelier test','Habitat','Paris') returning id`;
    const [r] = await sql`insert into quote_requests(company_id,prospect_id,title,description)
      values(${company},${p.id},'Devis test','Demande fictive') returning id`;
    return {prospects:p.id,demandes:r.id};
  }
  const alpha = await seed(a), other = await seed(b);
  await seed(a);
  const anonymous = await owner.page.context().browser().newContext();
  assert.equal((await anonymous.request.post(api,{headers:headers(a),data:{}})).status(),401);
  await anonymous.close();
  assert.equal((await owner.page.request.post(api,{headers:{...headers(a),origin:"https://other.invalid"},data:{}})).status(),403);
  const directWrite = () => asUser(owner,tx=>tx`select public.assign_case(${a},'prospects',${alpha.prospects},${member.user.id},0)`);
  await assert.rejects(directWrite(),{code:"42501"});
  await assert.rejects(asUser(owner,tx=>tx`delete from assignment_history`),{code:"42501"});
  await assert.rejects(asUser(admin,tx=>tx`update case_assignments set responsible=null`),{code:"42501"});
  console.log("PASS admission, origine et droits SQL");
  for (const [panel,id] of Object.entries(alpha)) {
    const url=origin+"/espace?vue="+panel;
    const detail=url+"&id="+id;
    const page=panel==="prospects" ? owner.page : admin.page;
    await page.goto(detail);
    const select=page.getByLabel("Responsable du dossier");
    await expect(select).toHaveValue("");
    await expect(select.locator("option")).toHaveCount(4);
    await select.selectOption(member.user.id);
    await select.focus();
    await page.keyboard.press("Tab");
    await expect(page.getByRole("button",{name:"Enregistrer l’attribution"})).toBeFocused();
    const response = page.waitForResponse(r=>r.url()===api);
    await page.keyboard.press("Enter");
    assert.equal((await response).status(),200);
    await expect(page.getByText("Attribution enregistrée.",{exact:true})).toBeVisible();
    await member.page.goto(detail);
    await expect(member.page.getByText(member.user.email,{exact:true})).toBeVisible();
    await expect(member.page.getByLabel("Responsable du dossier")).toHaveCount(0);
    assert.equal(await send(member,panel,id,member.user.id,1),403);
    assert.equal(await send(owner,panel,id,beta.user.id,1),404);
    assert.equal(await send(owner,panel,other[panel],owner.user.id,0),404);
    assert.equal(await send(beta,panel,id,beta.user.id,0,b),404);
    assert.equal(await send(beta,panel,other[panel],beta.user.id,0,b),200);
    assert.equal(await send(beta,panel,other[panel],owner.user.id,1,b),404);
    for(const [actor,foreign] of [[owner,b],[beta,a]]) {
      await asUser(actor,async tx=>{
        assert.equal((await tx`select * from case_assignments where company_id=${foreign}`).length,0);
        assert.equal((await tx`select * from assignment_history where company_id=${foreign}`).length,0);
      });
    }
    await member.page.goto(url);
    const filter=member.page.getByRole("combobox",{name:"Responsable",exact:true});
    for(const value of [member.user.id,"none"]) {
      await filter.selectOption(value);
      await member.page.getByRole("button",{name:"Appliquer"}).click();
      await member.page.waitForURL(u=>u.searchParams.get("responsable")===value);
      await expect(member.page.locator(".client-row")).toHaveCount(1);
      const link = await member.page.locator(".client-row").getAttribute("href");
      assert.equal(link.includes(id),value===member.user.id);
    }
    const statuses=await Promise.all([send(owner,panel,id,owner.user.id,1),send(admin,panel,id,admin.user.id,1)]);
    assert.deepEqual(statuses.sort(),[200,409]);
    assert.equal(await send(admin,panel,id,null,2),200);
    assert.equal(await send(owner,panel,id,member.user.id,3),200);
    const events=await sql`select * from assignment_history where record_id=${id} order by revision`;
    assert.equal(events.length,4);
    assert.equal(events[0].actor,panel==="prospects"?owner.user.id:admin.user.id);
    assert.equal(events[1].previous_user,member.user.id);
    assert.equal(events[2].previous_user,events[1].next_user);
    assert.equal(events[2].next_user,null);
    console.log("PASS",panel,"UI, API, RLS A/B, filtre, concurrence et historique");
  }
  const revoke=await owner.page.request.post(origin+"/api/team/access",{headers:headers(a),
    data:{user:member.user.id,expectedRole:"member",newRole:null}});
  assert.equal(revoke.status(),200);
  for(const [panel,id] of Object.entries(alpha)) {
    assert.equal(await send(admin,panel,id,member.user.id,5),404);
    assert.equal(await send(owner,panel,id,admin.user.id,4),409);
    const [last]=await sql`select * from assignment_history where record_id=${id} and revision=5`;
    assert.equal(last.previous_user,member.user.id);
    assert.equal(last.next_user,null);
    assert.equal(last.actor,owner.user.id);
    assert.equal(await send(admin,panel,id,admin.user.id,5),200);
  }
  assert.equal((await asUser(member,tx=>tx`select * from assignment_history`)).length,0);
  assert.equal((await sql`select from prospects where company_id=${a}`).length,2);
  assert.equal((await sql`select from quote_requests where company_id=${a}`).length,2);
  console.log("PASS révocation, conservation et réattribution");
  await sql`insert into prospects(company_id,name,sector,city)
    select ${a},'Pagination '||n,'Habitat','Paris' from generate_series(1,27) n`;
  const page=owner.page;
  await page.emulateMedia({reducedMotion:"reduce",colorScheme:"dark"});
  await page.goto(origin+"/espace?vue=prospects&responsable=none&q=Pagination");
  for (const [theme,width] of [["clair",1280],["sombre",800],["système",320]]) {
    await page.setViewportSize({width,height:880});
    const toggle=page.getByRole("button",{name:"Thème "+theme});
    await toggle.click();
    await expect(toggle).toHaveAttribute("aria-pressed","true");
    assert.ok(await page.locator("select[name=responsable]").evaluate(el=>el.getBoundingClientRect().right<=innerWidth));
  }
  await expect(page.locator(".client-row")).toHaveCount(25);
  await page.getByText("Page suivante").click();
  await expect(page.locator(".client-row")).toHaveCount(2);
  assert.equal(new URL(page.url()).searchParams.get("responsable"),"none");
  console.log("PASS pagination et thèmes");
  await sql`update daxenvo_rate.policy set individual=1 where operation='write'`;
  const limits=await Promise.all([1,2,3].map(()=>send(admin,"prospects",alpha.prospects,admin.user.id,6)));
  assert.ok(limits.includes(429));
  assert.equal((await sql`select from assignment_history where record_id=${alpha.prospects}`).length,6);
  await sql`update daxenvo_rate.policy set individual=30,aggregate_limit=1 where operation='write'`;
  const companyLimits=await Promise.all([owner,admin,owner].map(actor=>send(actor,"prospects",alpha.prospects,admin.user.id,6)));
  assert.ok(companyLimits.includes(429));
  await sql`update daxenvo_rate.policy set aggregate_limit=1 where operation='edge'`;
  const globalLimits=await Promise.all([owner,beta,admin].map(actor=>actor.page.request.get(origin+"/espace")));
  assert.ok(globalLimits.some(r=>r.status()===429));
  console.log("PASS quotas et absence de doublon");
}
