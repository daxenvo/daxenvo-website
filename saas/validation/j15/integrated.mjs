import { chromium, expect } from "@playwright/test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

export async function integratedJourney(sql, origin) {
  const browser = await chromium.launch({
    executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || "/usr/bin/chromium",
    args: ["--no-sandbox", "--disable-background-networking"],
  });
  try {
    const context = await browser.newContext({ baseURL: origin });
    await context.route("**/*", route => new URL(route.request().url()).origin === origin
      ? route.continue() : route.abort());
    const open = async () => {
      const tab = await context.newPage();
      tab.setDefaultTimeout(6000);
      return tab;
    };
    let page = await open();
    const field = name => page.locator('[name="'+name+'"]');
    const click = name => page.getByRole("button",{name,exact:true}).click();
    const step = n => expect(page.locator("#setup-title")).toContainText(n+" sur 4");
    const email = randomUUID()+"@example.invalid";
    await page.goto("/connexion");
    await page.getByRole("link",{name:"Créer un compte"}).click();
    await page.waitForURL("**/inscription");
    await field("email").fill(email);
    await field("password").fill(randomUUID());
    await click("Recevoir mon code");
    await field("code").fill("123456");
    await field("email").fill(email);
    await click("Vérifier mon adresse");
    await field("name").fill("Atelier fictif");
    await click("Créer mon espace");
    await step(1);
    const [owner] = await sql`select m.company_id,m.role from company_memberships m
      join auth.users u on u.id=m.user_id where u.email=${email} and u.email_confirmed_at is not null`;
    assert.equal(owner.role,"owner");
    const next = "Enregistrer et continuer";
    await field("city").fill("Nantes");
    await click(next);
    await step(2);
    await field("sector").fill("Peinture");
    await field("services").fill("Ravalement");
    await click(next);
    await step(3);
    await page.close();
    page = await open();
    await page.goto("/espace");
    await page.getByRole("link",{name:"Paramètres",exact:true}).click();
    await step(3);
    console.log("PASS signup through owner, progress after tab closure");
    await field("minimum_budget").fill("500");
    await field("urgent_days").fill("5");
    await click(next);
    await step(4);
    await field("timezone").selectOption("Europe/Paris");
    await page.getByLabel("Lundi").check();
    await field("opens").fill("08:00");
    await field("closes").fill("16:00");
    await click("Enregistrer et terminer");
    await expect(page.locator("#setup-title")).toHaveText("Configuration enregistrée");
    const activate = page.getByRole("button",{name:"Activer en local"});
    await expect(activate).toBeDisabled();
    const panel = page.locator("section").filter({has:page.getByText("Services · Simulation locale",{exact:true})});
    for (const [i,value] of ["calendly_30","quote_form","email"].entries()) {
      const group = panel.locator("fieldset").nth(i);
      await group.locator("select").selectOption(value);
      await group.getByText("Enregistrer",{exact:true}).click();
      await group.getByText(/À vérifier/).waitFor();
    }
    await expect(activate).toBeEnabled();
    await activate.click();
    const link = page.getByRole("link",{name:"Voir la demande fictive"});
    await link.waitFor();
    await page.reload();
    await link.waitFor();
    const rows = await sql`select r.id,r.status,r.city,r.project_type from local_activation l
      join quote_requests r on (r.company_id,r.id)=(l.company_id,l.request_id)
      join prospects p on (p.company_id,p.id)=(r.company_id,r.prospect_id)
      where l.company_id=${owner.company_id} and p.sector='Peinture'`;
    assert.equal(rows.length,1);
    assert.equal(rows[0].status,"nouvelle");
    assert.equal(rows[0].city,"Nantes");
    assert.equal(rows[0].project_type,"Ravalement");
    assert.ok((await link.getAttribute("href")).includes(rows[0].id));
    await page.getByRole("link",{name:"Tableau de bord",exact:true}).click();
    await expect(page.locator(".stat-value")).toHaveCount(9);
    const metrics = await page.locator(".stat-value").allTextContents();
    assert.deepEqual(metrics.slice(0,3),["1","1","1"]);
    assert.ok(metrics.every(v=>/^\d+$/.test(v)));
    console.log("PASS complete setup, simulated services, activation, persisted request, dashboard",metrics.join(","));
    await click("Se déconnecter");
    await page.waitForURL("**/connexion");
    await page.goto("/espace");
    assert.equal(new URL(page.url()).pathname,"/connexion");
    console.log("PASS logout and private route");
  } finally {
    await browser.close();
  }
}
