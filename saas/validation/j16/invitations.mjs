import assert from "node:assert/strict";
import { expect } from "@playwright/test";
import { readFile,readdir,stat } from "node:fs/promises";
import { join } from "node:path";
import { createHash } from "node:crypto";

export async function test({sql,account,a,b,url,origin},mailbox) {
  const owner=await account(a,"owner",1280);
  const beta=await account(b,"owner",390);
  const admin=await account(a,"admin",800);
  const guest=await account(b,"member",390);
  await sql`delete from company_memberships where user_id=${guest.user.id}`;
  const api=origin+"/api/team/invitations";
  const send=(actor,data,company=a,site=origin)=>actor.page.request.post(api,{
    data,headers:{origin:site,"x-daxenvo-company":company},
  });
  const email=guest.user.email;
  const invite={action:"invite",email};
  const page=owner.page;
  await page.goto(url);
  await page.getByLabel("Adresse e-mail du collaborateur").fill(email.toUpperCase());
  await page.getByRole("button",{name:"Envoyer l’invitation simulée"}).click();
  await expect(page.getByText("Invitation déposée dans la messagerie simulée.")).toBeVisible();
  async function latest() {
    const [row]=await sql`select * from team_invitations where company_id=${a} and recipient=${email} order by issued_at desc limit 1`;
    for(const name of await readdir(mailbox)){
      const path=join(mailbox,name);
      const m=JSON.parse(await readFile(path,"utf8"));
      if(createHash("sha256").update(m.code).digest().equals(row.digest)) {
        assert.equal(m.to,email);
        assert.equal((await stat(path)).mode & 0o777,0o600);
        return {id:row.id,action:"accept",code:m.code};
      }
    }
    throw Error("Message absent");
  }
  async function pending(){
    const {id,action,code}=await latest();
    return {id,accept:{action,code}};
  }
  const first=await pending();
  // Both ordinary identities must use the admitted route, even with valid inputs.
  for (const [actor, operation] of [
    [owner, tx => tx`select public.manage_team_invitation(${a},null,null,${first.id})`],
    [guest, tx => tx`select public.accept_team_invitation(${first.accept.code})`],
  ]) {
    await assert.rejects(sql.begin(async tx => {
      await tx.unsafe("set local role authenticated");
      await tx`select set_config('request.jwt.claims',${JSON.stringify({sub:actor.user.id})},true)`;
      await operation(tx);
    }), {code:"42501"});
  }
  assert.ok(!(await page.content()).includes(first.accept.code));
  assert.equal((await send(owner,invite)).status(),409);
  assert.equal((await readdir(mailbox)).length,1);
  assert.equal((await send(beta,{action:"revoke",id:first.id},b)).status(),404);
  assert.equal((await send(admin,invite)).status(),403);
  assert.equal((await send(owner,{...invite,role:"owner"})).status(),400);
  assert.equal((await send(owner,invite,a,"https://other.invalid")).status(),403);
  const anonymous=await page.context().browser().newContext();
  assert.equal((await anonymous.request.post(api,{data:first.accept,headers:{origin}})).status(),401);
  await anonymous.close();
  assert.equal((await send(beta,first.accept,b)).status(),404);
  await page.getByRole("button",{name:"Révoquer",exact:true}).click();
  await expect(page.getByText("Invitation révoquée.")).toBeVisible();
  assert.equal((await send(guest,first.accept)).status(),404);
  assert.equal((await send(owner,invite)).status(),201);
  const expired=await pending();
  await sql`update team_invitations set expires_at=now()-interval '1 second' where id=${expired.id}`;
  assert.equal((await send(guest,expired.accept)).status(),404);
  const issued=await Promise.all([send(owner,invite),send(owner,invite)]);
  assert.deepEqual(issued.map(r=>r.status()).sort(),[201,409]);
  const active=await pending();
  // Auth changes while the browser still presents the original session.
  await sql`update auth.users set email='changed@example.invalid' where id=${guest.user.id}`;
  assert.equal((await send(guest,active.accept)).status(),404);
  await sql`update auth.users set email=${email}, deleted_at=now() where id=${guest.user.id}`;
  assert.equal((await send(guest,active.accept)).status(),403);
  await sql`update auth.users set deleted_at=null, is_anonymous=true where id=${guest.user.id}`;
  assert.equal((await send(guest,active.accept)).status(),403);
  await sql`update auth.users set is_anonymous=false, email_confirmed_at=null where id=${guest.user.id}`;
  assert.equal((await send(guest,active.accept)).status(),403);
  assert.equal((await sql`select * from company_memberships where user_id=${guest.user.id}`).length,0);
  await sql`update auth.users set email_confirmed_at=now() where id=${guest.user.id}`;
  const gp=guest.page;
  await gp.goto(origin+"/invitation");
  await gp.getByLabel("Code d’invitation").fill(active.accept.code);
  await gp.getByRole("button",{name:"Accepter l’invitation"}).click();
  await gp.waitForURL("**/espace");
  await expect(gp.getByRole("heading",{name:"Alpha",exact:true})).toBeVisible();
  assert.equal((await send(guest,active.accept)).status(),404);
  assert.equal((await send(guest,invite)).status(),403);
  assert.deepEqual((await sql`select company_id,role from company_memberships where user_id=${guest.user.id}`).map(r=>({...r})),[{company_id:a,role:"member"}]);
  // Simulate an existing administrative membership before a second invitation.
  await sql`update company_memberships set role='admin' where user_id=${guest.user.id} and company_id=${a}`;
  // New invitation for an existing member. Only one concurrent accept can consume it.
  assert.equal((await send(owner,invite)).status(),201);
  const last=await pending();
  const accepted=await Promise.all([send(guest,last.accept),send(guest,last.accept)]);
  assert.deepEqual(accepted.map(r=>r.status()).sort(),[200,404]);
  assert.deepEqual((await sql`select role from company_memberships where company_id=${a} and user_id=${guest.user.id}`).map(r=>r.role),["admin"]);
  for(const [actor,count] of [[owner,4],[beta,0],[guest,0]]) {
    await sql.begin(async tx=>{
      await tx.unsafe("set local role authenticated");
      await tx`select set_config('request.jwt.claims',${JSON.stringify({sub:actor.user.id})},true)`;
      assert.equal((await tx`select id from team_invitations where company_id=${a}`).length,count);
      const [acl]=await tx`select has_column_privilege('team_invitations','digest','select') as digest,
        has_table_privilege('company_memberships','insert') as direct`;
      assert.deepEqual({...acl},{digest:false,direct:false});
    });
  }
  // Fill the current hourly quota in the fixture; the application must not deliver another code.
  await sql`insert into team_invitations(company_id,recipient,digest)
    select ${a}, 'fixture'||n||'@example.invalid',sha256(convert_to(n::text,'UTF8')) from generate_series(1,16) n`;
  const files=(await readdir(mailbox)).length;
  assert.equal((await send(owner,{action:"invite",email:"limited@example.invalid"})).status(),429);
  assert.equal((await readdir(mailbox)).length,files);
  assert.equal((await sql`select id from team_invitations where company_id=${a}`).length,20);
  assert.equal((await sql`select id from team_invitations where company_id=${b}`).length,0);
  assert.equal((await send(beta,invite,b)).status(),201);
  const [betaInvite] = await sql`select id from team_invitations where company_id=${b}`;
  assert.equal((await send(owner,{action:"revoke",id:betaInvite.id})).status(),404);
  await sql.begin(async tx => {
    await tx.unsafe("set local role authenticated");
    await tx`select set_config('request.jwt.claims',${JSON.stringify({sub:owner.user.id})},true)`;
    assert.equal((await tx`select id from team_invitations where company_id=${b}`).length,0);
  });
  assert.equal((await send(beta,{action:"revoke",id:betaInvite.id},b)).status(),200);
  await sql`update daxenvo_rate.policy set individual=1 where operation='write'`;
  const requests=await Promise.all([send(guest,active.accept),send(guest,active.accept),send(guest,active.accept)]);
  assert.ok(requests.some(r=>r.status()===429 && Number(r.headers()["retry-after"])>0));
  await sql`update daxenvo_rate.policy set aggregate_limit=1 where operation='edge'`;
  const siteReads=await Promise.all([owner,beta,guest].map(actor=>actor.page.request.get(origin+"/invitation")));
  assert.ok(siteReads.some(r=>r.status()===429 && Number(r.headers()["retry-after"])>0));
  console.log("PASS owner UI, private simulated mail, verified recipient, member onboarding, expiry, revoke, concurrent issue/accept, replay, quota and isolation");
}
