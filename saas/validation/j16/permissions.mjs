import assert from "node:assert/strict";
import { setTimeout as wait } from "node:timers/promises";
import { expect } from "@playwright/test";

export async function test({ sql, account, a, b, origin, url }) {
  const owner = await account(a, "owner", 1280);
  const admin = await account(a, "admin", 800);
  const member = await account(a, "member", 390);
  const beta = await account(b, "owner", 390);
  const api = origin + "/api/team/access";
  const headers = company => ({ origin, "x-daxenvo-company": company });
  const change = (actor, target, expectedRole, newRole, company = a) =>
    actor.page.request.post(api, { headers: headers(company), data: { user: target.user.id, expectedRole, newRole } });
  const role = async actor => (await sql`select role from company_memberships where user_id=${actor.user.id} and company_id=${a}`)[0]?.role;
  const asUser = (actor, fn) => sql.begin(async tx => {
    await tx.unsafe("set local role authenticated");
    await tx`select set_config('request.jwt.claims',${JSON.stringify({sub:actor.user.id})},true)`;
    return fn(tx);
  });
  const prospect = async company => (await sql`insert into prospects(company_id,name,sector,city)
    values(${company},'Contact fictif','Essai','Paris') returning id`)[0].id;
  const probe = await prospect(a);
  for (const actor of [owner, admin, member, beta]) await actor.page.goto(url);
  await expect(owner.page.getByRole("heading",{name:"Gestion des accès"})).toBeVisible();
  await expect(beta.page.getByLabel("Rôle de " + beta.user.email)).toBeVisible();
  await expect(owner.page.getByLabel("Rôle de " + beta.user.email)).toHaveCount(0);
  await beta.page.emulateMedia({reducedMotion:"reduce",colorScheme:"dark"});
  const betaRole = beta.page.getByLabel("Rôle de " + beta.user.email);
  for (const [theme,width] of [["clair",1280],["sombre",800],["système",320]]) {
    await beta.page.setViewportSize({width,height:880});
    const toggle=beta.page.getByRole("button",{name:"Thème "+theme});
    await toggle.click();
    await expect(toggle).toHaveAttribute("aria-pressed","true");
    assert.ok(await betaRole.evaluate(el=>el.getBoundingClientRect().right<=innerWidth));
    await betaRole.focus();
    await beta.page.keyboard.press("Tab");
    await expect(beta.page.getByRole("button",{name:"Enregistrer le rôle"})).toBeFocused();
  }
  for (const actor of [admin, member]) {
    await expect(actor.page.getByText("Gestion des accès",{exact:true})).toHaveCount(0);
    assert.equal((await change(actor, actor, actor === admin ? "admin" : "member", "owner")).status(),403);
  }
  await expect(admin.page.getByText("Configurer les relances")).toBeVisible();
  await expect(member.page.getByText("Configurer les relances")).toHaveCount(0);
  for (const [actor,target,company] of [[beta,member,b],[owner,beta,a]]) {
    assert.equal((await change(actor,target,"member",null,company)).status(),404);
    await asUser(actor,async tx => {
      assert.equal((await tx`select from company_memberships where user_id=${target.user.id}`).length,0);
    });
  }
  assert.equal((await change(owner,beta,"owner",null,b)).status(),409);
  const foreign = await owner.page.request.post(api,{headers:{...headers(a),origin:"https://other.invalid"},
    data:{user:member.user.id,expectedRole:"member",newRole:"owner"}});
  assert.equal(foreign.status(),403);
  const anonymous = await owner.page.context().browser().newContext();
  assert.equal((await anonymous.request.get(api,{headers:headers(a)})).status(),401);
  await anonymous.close();
  await assert.rejects(asUser(owner, tx=>tx`select public.change_team_access(${a},${member.user.id},'member','admin')`),{code:"42501"});
  await assert.rejects(asUser(admin, tx=>tx`update company_memberships set role='owner' where user_id=${admin.user.id}`),{code:"42501"});
  await assert.rejects(asUser(member, tx=>tx`delete from company_memberships where user_id=${owner.user.id}`),{code:"42501"});
  assert.equal(await role(member),"member");
  console.log("PASS matrice et isolation A/B");

  const removeProspect = (actor, id) => actor.page.request.delete(origin+"/api/prospects/"+id,{headers:headers(a)});
  assert.equal((await removeProspect(admin,await prospect(a))).status(),204);
  const edit = owner.page.getByLabel("Rôle de " + admin.user.email);
  const form = owner.page.locator("form").filter({has:edit});
  await edit.selectOption("member");
  owner.page.once("dialog", dialog => dialog.accept());
  await form.getByRole("button",{name:"Enregistrer le rôle"}).click();
  await expect(owner.page.getByText("Rôle modifié.",{exact:true})).toBeVisible();
  assert.equal(await role(admin),"member");
  assert.equal((await removeProspect(admin,probe)).status(),403);
  assert.equal((await asUser(admin, tx=>tx`delete from prospects where id=${probe} returning id`)).length,0);
  assert.equal((await asUser(admin, tx=>tx`select id from prospects where id=${probe}`)).length,1);
  await admin.page.evaluate(()=>window.dispatchEvent(new Event("focus")));
  await expect(admin.page.getByText("Votre rôle · Membre")).toBeVisible();
  await expect(admin.page.getByText("Configurer les relances")).toHaveCount(0);
  assert.equal((await change(owner,admin,"admin","owner")).status(),409);
  console.log("PASS changement de rôle en session ouverte, API et RLS");

  const invited = await owner.page.request.post(origin+"/api/team/invitations",{
    headers:headers(a), data:{action:"invite",email:admin.user.email},
  });
  assert.equal(invited.status(),201);
  owner.page.once("dialog",dialog=>dialog.accept());
  await form.getByRole("button",{name:"Révoquer l’accès"}).click();
  await expect(owner.page.getByText("Accès révoqué.",{exact:true})).toBeVisible();
  assert.equal(await role(admin),undefined);
  assert.equal((await admin.page.request.get(origin+"/api/prospects/"+probe,{headers:headers(a)})).status(),403);
  assert.equal((await asUser(admin,tx=>tx`select id from prospects where id=${probe}`)).length,0);
  assert.equal((await sql`select state from team_invitations where company_id=${a} and recipient=${admin.user.email}`)[0].state,"revoked");
  await admin.page.evaluate(()=>window.dispatchEvent(new Event("focus")));
  await expect(admin.page.getByText("Créer votre entreprise",{exact:true})).toBeVisible();
  console.log("PASS révocation en session ouverte et invalidation de l’invitation en attente");

  for (const next of ["member",null]) {
    const response = await change(owner,owner,"owner",next);
    assert.equal(response.status(),409);
    assert.equal((await response.json()).error,"LAST_OWNER");
  }
  await assert.rejects(sql`delete from auth.users where id=${owner.user.id}`,{code:"PT409"});
  assert.equal((await change(owner,member,"member","owner")).status(),200);
  let contenders;
  await sql.begin(async tx=>{
    await tx`select pg_advisory_xact_lock(hashtextextended(${a}::text,17))`;
    contenders = Promise.all([change(owner,owner,"owner",null),change(member,member,"owner","admin")]);
    for (let i=0;i<100;i++) {
      const [row]=await tx`select count(*)::int as n from pg_stat_activity where wait_event='advisory'
        and query ilike '%change_team_access%'`;
      if (row.n===2) return;
      await tx`select pg_stat_clear_snapshot()`;
      await wait(25);
    }
    throw Error("Deux transactions en concurrence attendues");
  });
  assert.deepEqual((await contenders).map(r=>r.status()).sort(),[200,409]);
  assert.equal((await sql`select from company_memberships where company_id=${a} and role='owner'`).length,1);
  assert.equal((await sql`select role from company_memberships where company_id=${b} and user_id=${beta.user.id}`)[0].role,"owner");
  console.log("PASS dernier propriétaire, cascade Auth et contention réelle");

  await sql`update daxenvo_rate.policy set individual=1 where operation='write'`;
  const limited=await Promise.all([1,2,3].map(()=>change(beta,beta,"owner",null,b)));
  assert.ok(limited.some(r=>r.status()===429 && Number(r.headers()["retry-after"])>0));
  assert.equal((await sql`select role from company_memberships where company_id=${b}`)[0].role,"owner");
  // A membership in B survives a targeted revocation in A, for the very same identity.
  const surviving = (await role(owner)) === "owner" ? owner : member;
  await sql`update daxenvo_rate.policy set individual=30 where operation='write'`;
  await sql`insert into company_memberships values(${a},${beta.user.id},'member')`;
  assert.equal((await change(surviving,beta,"member",null)).status(),200);
  assert.equal(await role(beta),undefined);
  assert.equal((await beta.page.request.get(api,{headers:headers(b)})).status(),200);

  await sql`update daxenvo_rate.policy set aggregate_limit=1 where operation='write'`;
  const tenantLimit=await Promise.all([1,2,3].map(()=>change(beta,beta,"owner",null,b)));
  assert.ok(tenantLimit.some(r=>r.status()===429));
  await sql`update daxenvo_rate.policy set aggregate_limit=1 where operation='edge'`;
  const siteLimit=await Promise.all([owner,beta,member].map(actor=>actor.page.request.get(api,{headers:headers(a)})));
  assert.ok(siteLimit.some(r=>r.status()===429));
  console.log("PASS révocation limitée à une entreprise et plafonds utilisateur, entreprise, site");
}
