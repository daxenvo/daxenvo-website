import { chromium } from "@playwright/test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

export async function setup(sql, accounts, origin, services) {
  const a = randomUUID(), b = randomUUID();
  await sql`insert into companies(id,name) values(${a},'Alpha'),(${b},'Beta')`;
  const browser = await chromium.launch({
    executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || "/usr/bin/chromium",
    args:["--no-sandbox","--disable-background-networking"],
  });
  try {
    const url = origin + "/espace?vue=parametres";
    const api = origin + "/api/onboarding";
    async function account(company, role, width) {
      const user = {id:randomUUID(), email:randomUUID()+"@example.invalid",email_confirmed_at:new Date().toISOString()};
      accounts.push(user);
      await sql`insert into auth.users(id,email,email_confirmed_at) values(${user.id},${user.email},now())`;
      await sql`insert into company_memberships values(${company},${user.id},${role})`;
      const page = await browser.newPage({viewport:{width,height:880}});
      page.setDefaultTimeout(5000);
      await page.route("**/*", route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
      const login = await page.request.post(origin+"/auth/connexion",{
        headers:{origin},form:{email:user.email,password:"test-only"},maxRedirects:0,
      });
      assert.equal(login.status(),303);
      const patch = async (revision, fields, tenant=company) =>
        (await page.request.patch(api,{headers:{origin,"x-daxenvo-company":tenant},data:{revision,fields}})).status();
      return {page,patch,user};
    }
    if (services) return await services.test({sql,account,a,b,url,origin});
    const {page,patch,user} = await account(a,"owner",1280);
    const beta = await account(b,"owner",390);
    const field = name => page.locator('[name="'+name+'"]');
    const check = async step => {
      await page.locator("#setup-title").filter({hasText:step}).waitFor();
      assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
    };
    const save = async step => {
      await page.getByRole("button",{name:/Enregistrer et/}).click();
      await check(step);
    };
    await page.goto(url);
    await check("1 sur 4");
    await field("city").fill("Nantes");
    await save("2 sur 4");
    await page.reload();
    await check("2 sur 4");
    assert.equal(await patch(1,{sector:"Plomberie",services:"Travaux",company_id:b}),400);
    assert.equal(await patch(1,{city:"Erreur"},b),409);
    await field("sector").fill("Plomberie");
    await field("services").fill("Dépannage, installation");
    await save("3 sur 4");
    await page.setViewportSize({width:390,height:844});
    await page.reload();
    await check("3 sur 4");
    assert.equal(await patch(2,{minimum_budget:-1,urgent_days:3}),400);
    await field("minimum_budget").fill("0");
    await field("urgent_days").fill("3");
    await save("4 sur 4");
    const schedule = {timezone:"Europe/Paris",opens:"09:00",closes:"17:30",weekdays:[1,3]};
    for (const invalid of [{timezone:"Fake/Zone"},{weekdays:[]},{weekdays:[1,1]},{closes:"08:00"}])
      assert.equal(await patch(3,{...schedule,...invalid}),400);
    await field("timezone").selectOption(schedule.timezone);
    await field("opens").fill(schedule.opens);
    await field("closes").fill(schedule.closes);
    await page.getByLabel("Lundi").check();
    await page.getByLabel("Mercredi").check();
    await save("Configuration enregistrée");
    await page.reload();
    await check("Configuration enregistrée");
    const [row] = await sql`select * from company_setup where company_id=${a}`;
    assert.deepEqual({...row},{company_id:a,revision:4,custom_rules:false,review_all:false,city:"Nantes",sector:"Plomberie",
      services:"Dépannage, installation",minimum_budget:0,urgent_days:3,...schedule});
    console.log("PASS desktop/mobile, resume, validation, complete SQL state");
    assert.equal(await beta.patch(0,{city:"Lille"}),200);
    await beta.page.goto(url);
    await beta.page.locator("#setup-title").filter({hasText:"2 sur 4"}).waitFor();
    assert.ok(!(await beta.page.content()).includes("Dépannage"));
    for (const role of ["admin","member"]) {
      const other = await account(a,role,800);
      assert.equal(await other.patch(4,{city:"Erreur"}),403);
      await other.page.goto(url);
      await other.page.getByText("Profil et collaborateurs").waitFor();
      assert.equal(await other.page.locator("#setup-title").count(),0);
      await rls(other.user,0,a);
    }
    async function rls(actor, count, foreign) {
      await sql.begin(async tx=>{
        await tx.unsafe("set local role authenticated");
        await tx`select set_config('request.jwt.claims',${JSON.stringify({sub:actor.id})},true)`;
        assert.equal((await tx`select * from company_setup`).length,count);
        assert.equal((await tx`update company_setup set city='Erreur', revision=revision+1 where company_id=${foreign}`).count,0);
      });
    }
    await rls(user,1,b);
    await rls(beta.user,1,a);
    const results = await Promise.all(["Brest","Tours"].map(city=>patch(4,{city})));
    assert.deepEqual(results.sort(),[200,409]);
    const [updated] = await sql`select * from company_setup where company_id=${a}`;
    assert.equal(updated.revision,5);
    assert.equal(updated.timezone,schedule.timezone);
    assert.equal((await sql`select city from company_setup where company_id=${b}`)[0].city,"Lille");
    console.log("PASS roles, RLS A/B, stale tenant, concurrent revision 200/409");
  } finally {
    await browser.close();
  }
}
