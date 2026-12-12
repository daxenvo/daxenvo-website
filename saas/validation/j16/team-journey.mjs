import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { expect } from "@playwright/test";

export async function test({ sql, account, a, b, origin }, mailbox) {
  const owner = await account(a, "owner", 1280);
  const admin = await account(a, "admin", 800);
  const beta = await account(b, "owner", 1280);
  const guest = await account(b, "member", 390);
  const { page, user } = guest;
  const headers = company => ({ origin, "x-daxenvo-company": company });
  const post = (actor, company, path, data) =>
    actor.page.request.post(origin + "/api/" + path, { headers: headers(company), data });
  async function create(actor, company, path, data) {
    const response = await post(actor, company, path, data);
    assert.equal(response.status(), 201, path);
    return (await response.json()).data;
  }
  async function dossier(actor, company, name) {
    const prospect = await create(actor, company, "prospects", { name, sector: "Bâtiment", city: "Nantes" });
    const request = await create(actor, company, "quote-requests", {
      prospect_id: prospect.id, title: "Devis " + name, description: "Travaux de rénovation",
      project_type: "Peinture", budget: 1000, requested_timeline: "dans 5 jours",
    });
    return { prospects: prospect.id, demandes: request.id };
  }
  const assign = (actor, company, panel, id, assignee, expected) =>
    post(actor, company, "team/assignments", { panel, dossier: id, assignee, expected });
  const access = (expectedRole, newRole) =>
    post(owner, a, "team/access", { user: user.id, expectedRole, newRole });
  const alphaCases = await dossier(admin, a, "Chantier Alpha");
  const betaCases = await dossier(beta, b, "Chantier Beta");
  const fields = [
    { city: "Nantes" },
    { sector: "Bâtiment", services: "Peinture" },
    { minimum_budget: 500, urgent_days: 5, custom_rules: true, review_all: false },
    { timezone: "Europe/Paris", weekdays: [1, 3], opens: "08:00", closes: "16:00" },
  ];
  for (const [revision, change] of fields.entries()) assert.equal(await owner.patch(revision, change), 200);
  const qualify = id => "quote-requests/" + id + "/qualifications";
  const standard = await create(guest, b, qualify(betaCases.demandes));
  assert.equal(standard.business_revision, null);
  assert.equal(standard.result.priorite, "a_preciser");
  assert.equal((await post(guest, b, qualify(alphaCases.demandes))).status(), 404);
  assert.equal((await assign(beta, b, "demandes", betaCases.demandes, user.id, 0)).status(), 200);

  assert.equal((await post(owner, a, "team/invitations", { action: "invite", email: user.email })).status(), 201);
  const files = await readdir(mailbox);
  assert.equal(files.length, 1);
  const mail = JSON.parse(await readFile(join(mailbox, files[0]), "utf8"));
  assert.equal(mail.to, user.email);
  await page.goto(origin + "/invitation");
  await page.getByLabel("Code d’invitation").fill(mail.code);
  await page.getByRole("button", { name: "Accepter l’invitation" }).click();
  await page.waitForURL("**/espace");
  await expect(page.getByRole("heading", { name: "Alpha", exact: true })).toBeVisible();
  await expect(page.getByText("Votre rôle · Membre")).toBeVisible();
  for (const [panel, id] of Object.entries(alphaCases)) {
    assert.equal((await assign(admin, a, panel, id, user.id, 0)).status(), 200);
    await page.goto(origin + "/espace?vue=" + panel + "&responsable=" + user.id);
    await expect(page.locator(".client-row")).toHaveCount(1);
    await expect(page.locator(".client-row")).toHaveAttribute("href", new RegExp(id));
  }
  const custom = await create(guest, a, qualify(alphaCases.demandes));
  assert.equal(custom.business_revision, 4);
  assert.equal(custom.result.priorite, "elevee");
  assert.equal((await post(guest, a, qualify(betaCases.demandes))).status(), 404);
  console.log("PASS invitation, attribution des deux dossiers et règles métier A/B");

  const detail = origin + "/espace?vue=demandes&id=" + alphaCases.demandes;
  await page.goto(detail);
  const selector = page.getByLabel("Responsable du dossier");
  await expect(page.getByText(user.email, { exact: true })).toBeVisible();
  await expect(selector).toHaveCount(0);
  const transfer = () => assign(guest, a, "demandes", alphaCases.demandes, admin.user.id, 1);
  assert.equal((await transfer()).status(), 403);
  assert.equal((await access("member", "admin")).status(), 200);
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(selector).toHaveValue(user.id);
  assert.equal(await guest.patch(4, fields[2], a), 403);
  assert.equal((await transfer()).status(), 200);
  assert.equal((await access("admin", "member")).status(), 200);
  assert.equal((await assign(guest, a, "demandes", alphaCases.demandes, user.id, 2)).status(), 403);
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(page.getByText("Votre rôle · Membre")).toBeVisible();
  await expect(selector).toHaveCount(0);
  assert.equal((await assign(owner, a, "demandes", alphaCases.demandes, user.id, 2)).status(), 200);
  console.log("PASS promotion et rétrogradation dans la session invitée");

  assert.equal((await access("member", null)).status(), 200);
  assert.equal((await post(guest, a, qualify(alphaCases.demandes))).status(), 403);
  assert.equal((await post(guest, a, "team/invitations", { action: "accept", code: mail.code })).status(), 404);
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(page.getByText("Accès interdit", { exact: true })).toBeVisible();
  await sql.begin(async tx => {
    await tx.unsafe("set local role authenticated");
    await tx`select set_config('request.jwt.claims',${JSON.stringify({ sub: user.id })},true)`;
    for (const table of ["prospects", "quote_requests", "assignment_history", "case_assignments", "request_qualifications"]) {
      const rows = await tx`select distinct company_id from ${tx(table)}`;
      assert.deepEqual(rows.map(row => row.company_id), [b], table);
    }
  });
  const switchBack = await page.request.post(origin + "/auth/entreprise", {
    headers: { origin }, form: { company_id: b }, maxRedirects: 0,
  });
  assert.equal(switchBack.status(), 303);
  await page.goto(origin + "/espace?vue=demandes&responsable=" + user.id);
  await expect(page.locator(".client-row")).toHaveText(/Chantier Beta/);
  assert.deepEqual((await create(guest, b, qualify(betaCases.demandes))).result, standard.result);
  for (const [panel, id] of Object.entries(alphaCases)) {
    const events = await sql`select actor,previous_user,next_user from assignment_history
      where company_id=${a} and kind=${panel} and record_id=${id} order by revision`;
    const transitions = [[admin.user.id, null, user.id]];
    if (panel === "demandes") transitions.push([user.id, user.id, admin.user.id], [owner.user.id, admin.user.id, user.id]);
    transitions.push([owner.user.id, user.id, null]);
    assert.deepEqual(events.map(e => [e.actor, e.previous_user, e.next_user]), transitions);
    await owner.page.goto(origin + "/espace?vue=" + panel + "&id=" + id);
    await expect(owner.page.getByLabel("Responsable du dossier")).toHaveValue("");
    await owner.page.getByText(/Historique des attributions/).click();
    await expect(owner.page.getByText(/Ancien collaborateur/).first()).toBeVisible();
  }
  const history = await owner.page.request.get(origin + "/api/" + qualify(alphaCases.demandes));
  assert.equal(history.status(), 200);
  assert.deepEqual((await history.json()).data.map(row => row.business_revision), [4]);
  console.log("PASS retrait de A, rejeu refusé, RLS, maintien de B et historiques");
}
