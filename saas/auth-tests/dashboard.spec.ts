import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
const origin = "http://127.0.0.1:3128";
const beta = "20000000-0000-4000-8000-000000000002";
async function login(page: Page, name = "alice") {
  await page.request.post("/auth/connexion", {
    headers: { origin },
    form: { email: name + "@example.invalid", password: "test-only" },
  });
  await page.goto("/espace");
}
async function fixture(page: Page) {
  const post = async (path: string, data: Record<string, string>) => {
    const r = await page.request.post(path, { headers: { origin }, data });
    expect(r.status()).toBe(201);
    return (await r.json()).data.id as string;
  };
  const prospect = await post("/api/prospects", {
    name: "Contact de test",
    city: "Paris",
    sector: "Travaux",
  });
  return post("/api/quote-requests", {
    prospect_id: prospect,
    title: "Aménagement du local",
    description: "Projet fictif de rénovation",
  });
}
test("J11 — parcours commercial et changement d’entreprise sans données résiduelles", async ({
  page,
}, info) => {
  await login(page);
  await expect(
    page.getByText("Relances planifiées", { exact: true }),
  ).toBeVisible();
  await page.getByRole("link", { name: "Prospects", exact: true }).click();
  await page.getByText("Ajouter un prospect").click();
  await page.getByLabel("Nom du prospect").fill("Atelier Tulipe");
  await page.getByLabel("Secteur", { exact: true }).first().fill("Agencement");
  await page.getByLabel("Ville", { exact: true }).fill("Nantes");
  await page
    .getByLabel("Adresse e-mail de contact")
    .fill("atelier@example.invalid");
  await page.getByRole("button", { name: "Créer le prospect" }).click();
  await expect(
    page.getByRole("heading", { name: "Atelier Tulipe" }),
  ).toBeVisible();
  await page.getByText("Modifier le prospect").click();
  await page.getByLabel("Ville", { exact: true }).fill("Angers");
  await page.getByRole("button", { name: "Enregistrer le prospect" }).click();
  await expect(page.getByText("Agencement · Angers")).toBeVisible();
  await page.getByText("Créer une demande pour ce prospect").click();
  await page.getByLabel("Objet de la demande").fill("Agencement du bureau");
  await page
    .getByLabel("Description du projet")
    .fill("Rénover un bureau de 45 mètres carrés.");
  await page.getByRole("button", { name: "Créer la demande" }).click();
  await expect(
    page.getByRole("heading", { name: "Agencement du bureau" }),
  ).toBeVisible();
  await page.getByText("Modifier la demande").click();
  await page.getByLabel("Statut commercial").selectOption("en_cours");
  await page.getByRole("button", { name: "Enregistrer la demande" }).click();
  await expect(
    page.getByText("Devis en cours ·", { exact: false }).first(),
  ).toBeVisible();
  await page.getByRole("link", { name: "Qualifications", exact: true }).click();
  await expect(
    page.getByText("Aucune qualification enregistrée."),
  ).toBeVisible();
  page.on("dialog", (d) => d.accept());
  await page.getByRole("button", { name: "Qualifier la demande" }).click();
  await expect(
    page.getByText("Dernière qualification · Révision 1"),
  ).toBeVisible();
  await page.route("**/qualifications", (r) =>
    r.fulfill({ status: 409, json: { error: "SOURCE_CHANGED" } }),
  );
  await page.getByRole("button", { name: "Qualifier la demande" }).click();
  await expect(page.getByRole("main").getByRole("alert")).toContainText(
    "La demande a changé",
  );
  const old = page.url();
  await page
    .getByRole("link", { name: "Tableau de bord", exact: true })
    .last()
    .click();
  await page.screenshot({
    path: info.outputPath("tableau-de-bord.png"),
    fullPage: true,
  });
  await page.getByLabel("Entreprise active").selectOption(beta);
  await page.getByRole("button", { name: "Ouvrir l’entreprise" }).click();
  await expect(
    page.getByRole("heading", { name: "Entreprise Beta" }),
  ).toBeVisible();
  await page.goto(old);
  await expect(
    page.getByText("Fiche introuvable dans l’entreprise active."),
  ).toBeVisible();
  const stale = await page.request.post("/api/prospects", {
    headers: {
      origin,
      "x-daxenvo-company": "20000000-0000-4000-8000-000000000001",
    },
    data: {},
  });
  expect(stale.status()).toBe(409);
  expect(await stale.json()).toEqual({ error: "COMPANY_CHANGED" });
});
test("J11 — mobile, chargement, opposition, rôles et états du calendrier simulé", async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await login(page, "bob");
  const id = await fixture(page);
  await page.goto("/espace?vue=parametres");
  await expect(page.getByText("Aucun calendrier provisionné")).toBeVisible();
  await expect(page.getByText("Configurer les relances")).toHaveCount(0);
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route("**/followup-automation", async (r) => {
    await gate;
    await r.fulfill({
      json: {
        job: {
          state: "cancelled",
          reason: "opt_out",
          paused: false,
          sent_count: 0,
          due_at: null,
          channel: null,
        },
        history: [],
      },
    });
  });
  await page.goto("/espace?vue=demandes&id=" + id + "&onglet=relances");
  await expect(page.getByText("Chargement des données…")).toBeVisible();
  release();
  await expect(
    page.getByText(/Opposition aux communications/).first(),
  ).toBeVisible();
  await expect(page.locator('option[value="resume"]')).toHaveCount(0);
  const start = "2027-01-12T13:00:00.000Z";
  const booking = {
    id: crypto.randomUUID(),
    title: "Visite fictive",
    start,
    status: "proposed",
    minutes: 30,
    zone: "Europe/Paris",
    error: null,
    retry_at: null,
    cancellation_requested: false,
  };
  await page.route("**/bookings", async (r) => {
    if (r.request().method() === "POST") {
      const input = r.request().postDataJSON();
      if (input.action === "availability")
        return r.fulfill({ json: { data: [{ start, minutes: 30 }] } });
      if (input.action === "reserve") {
        booking.status = "pending";
        return r.fulfill({ status: 202, json: { data: booking } });
      }
      if (input.action === "sync") {
        booking.status = "confirmed";
        return r.fulfill({ json: { data: booking } });
      }
    }
    return r.fulfill({ json: { data: [booking], nextCursor: null } });
  });
  await page.getByRole("link", { name: "Réservations", exact: true }).click();
  await expect(page.getByText(/Proposé ·/)).toBeVisible();
  await page.getByLabel("Journée recherchée (UTC)").fill("2027-01-12");
  await page
    .getByRole("button", { name: "Consulter les disponibilités" })
    .click();
  await expect(
    page.getByLabel("Créneau disponible (heure de Paris)"),
  ).toBeVisible();
  await page.getByLabel("Nom de l’invité").fill("Invité fictif");
  await page.getByLabel("E-mail de l’invité").fill("invite@example.invalid");
  page.on("dialog", (d) => d.accept());
  await page.getByRole("button", { name: "Demander la réservation" }).click();
  await expect(page.getByText(/En attente ·/)).toBeVisible();
  await expect(page.getByText(/Confirmé ·/)).toHaveCount(0);
  await page.getByRole("button", { name: "Synchroniser" }).click();
  await expect(page.getByText(/Confirmé ·/)).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Annuler le rendez-vous" }),
  ).toHaveCount(0);
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.screenshot({
    path: info.outputPath("reservations-mobile.png"),
    fullPage: true,
  });
  await page.route("**/bookings", (r) =>
    r.fulfill({ status: 503, json: { error: "CALENDAR_NOT_CONFIGURED" } }),
  );
  await page.reload();
  await expect(page.getByRole("main").getByRole("alert")).toContainText(
    "configuré par un opérateur",
  );
});

test("J11 — changement de contexte et déconnexion propagés au second onglet", async ({
  page,
  context,
}) => {
  await login(page);
  const other = await context.newPage();
  await other.goto("/espace?vue=parametres");
  await expect(
    other.getByRole("heading", { name: "Entreprise Alpha" }),
  ).toBeVisible();
  await page.getByLabel("Entreprise active").selectOption(beta);
  await page.getByRole("button", { name: "Ouvrir l’entreprise" }).click();
  for (const tab of [page, other]) {
    await expect(
      tab.getByRole("heading", { name: "Entreprise Beta" }),
    ).toBeVisible();
    await expect(tab.getByText("Votre rôle · Propriétaire")).toBeVisible();
  }
  await page.getByRole("button", { name: "Se déconnecter" }).click();
  await expect(page).toHaveURL(/\/connexion$/);
  await expect(other).toHaveURL(/\/connexion/);
  await expect(
    other.getByRole("heading", { name: "Entreprise Beta" }),
  ).toHaveCount(0);
});

for(const width of [1280,320]) test("J12-2 historique et analyse simulée à "+width+" px",async({page})=>{
  await page.setViewportSize({width,height:844});
  await login(page);
  const id=await fixture(page);
  const op="20000000-0000-4000-8000-000000000099";
  let calls=0, release!:()=>void;
  const gate=new Promise<void>(resolve=>{release=resolve});
  const entry={operation:op,revision:1,created_at:"2026-11-27T10:00:00Z",model:"simulation-test",outcome:"invalid",
    result:{priorite:"moyenne",motif:"Calendrier déclaré",actionRecommandee:"Clarifier le budget",analysePar:"regles",
      informationsManquantes:["budget"],requiresHumanReview:true}};
  await page.route("**/ai-analysis",async route=>{
    if(route.request().method()==="GET") return route.fulfill({json:{mode:"simulation",data:calls?[entry]:[],nextCursor:null}});
    expect(route.request().postDataJSON().operation).toMatch(/^[\da-f-]{36}$/);
    calls++;
    if(calls>1) return route.fulfill({status:429,json:{error:"BUDGET_LIMIT"}});
    await gate;
    return route.fulfill({json:{operation:op,state:"invalid",result:entry.result}});
  });
  await page.goto("/espace?vue=demandes&id="+id+"&onglet=qualification");
  const panel=page.getByRole("region",{name:"Qualification IA"});
  await expect(panel.getByText("Aucune analyse enregistrée.")).toBeVisible();
  const analyze=panel.getByRole("button",{name:"Analyser en simulation"});
  await analyze.focus();
  await page.keyboard.press("Enter");
  await expect(panel.getByRole("button",{name:"Traitement en cours…"})).toBeDisabled();
  release();
  await expect(panel.getByText("Repli sur les règles J6 · Révision 1")).toBeVisible();
  await expect(panel.getByText("Action recommandée · Clarifier le budget")).toBeVisible();
  await expect(panel.getByText("Vérification humaine requise avant toute action commerciale.")).toBeVisible();
  expect(await page.evaluate(()=>document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  const accessibility = await new AxeBuilder({page}).include('section[aria-label="Qualification IA"]')
    .withTags(["wcag2a","wcag2aa","wcag21a","wcag21aa","wcag22aa"]).analyze();
  expect(accessibility.violations).toEqual([]);
  expect(calls).toBe(1);
  await analyze.click();
  await expect(panel.getByText("Le plafond de dépenses autorisé est atteint.")).toBeVisible();
});

test("J12-4 une qualification en attente ne réapparaît pas après changement d’entreprise", async ({page}) => {
  await login(page);
  const id = await fixture(page);
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  let started!: () => void;
  const pending = new Promise<void>(resolve => { started = resolve; });
  await page.route("**/ai-analysis", async route => {
    if (route.request().method() === "GET") return route.fulfill({json:{mode:"simulation",data:[],nextCursor:null}});
    started();
    await gate;
    await route.fulfill({json:{state:"completed"}}).catch(() => undefined); // Navigation may have aborted the request.
  });
  await page.goto("/espace?vue=demandes&id="+id+"&onglet=qualification");
  await page.getByRole("button",{name:"Analyser en simulation"}).click();
  await pending;
  try {
    await page.getByLabel("Entreprise active").selectOption(beta);
    await page.getByRole("button",{name:"Ouvrir l’entreprise"}).click();
    await expect(page.getByRole("heading",{name:"Entreprise Beta"})).toBeVisible();
  } finally { release(); }
  await expect(page.getByRole("region",{name:"Qualification IA"})).toHaveCount(0);
  await page.goto("/espace?vue=demandes&id="+id+"&onglet=qualification");
  await expect(page.getByText("Fiche introuvable dans l’entreprise active.")).toBeVisible();
});

test("J13 — conseil simulé sur le dossier et conservation de la revue humaine", async ({page}) => {
  const {analyze} = await import("../src/lib/ai/analysis.server");
  await login(page);
  const id = await fixture(page);
  const source = (await (await page.request.get("/api/quote-requests/" + id)).json()).data;
  const history: object[] = [];
  let calls = 0;
  await page.route("**/ai-analysis", async route => {
    if (route.request().method() === "GET")
      return route.fulfill({json:{mode:"simulation",data:history,nextCursor:null}});
    const {operation} = route.request().postDataJSON();
    calls++;
    const model = "simulation-j13";
    const result = await analyze({actor:"agent-fictif", company:"entreprise-fictive", request:id, operation}, source, {
      reserve:async () => ({model, outputLimit:1024}),
      finish:async (_, outcome, _input, _output, result) => {
        history.push({operation, revision:1, created_at:new Date().toISOString(), model, outcome, result});
        return outcome;
      },
    });
    return route.fulfill({json:result});
  });
  await page.goto("/espace?vue=demandes&id="+id+"&onglet=qualification");
  const panel = page.getByRole("region",{name:"Qualification IA"});
  await panel.getByRole("button",{name:"Analyser en simulation"}).click();
  await expect(panel.getByRole("heading",{name:"Simulation · Révision 1"})).toBeVisible();
  await page.reload();
  await expect(panel.getByText("Vérification humaine requise avant toute action commerciale.")).toBeVisible();
  await expect(panel.getByText(/Informations manquantes/)).toContainText("budget");
  await expect(panel.getByText(/Action recommandée/)).toContainText("préciser le budget");
  expect(calls).toBe(1);
});

test("J14 — après un refus de persistance le formulaire propose uniquement la synchronisation", async ({page})=>{
  await login(page);
  const target=await fixture(page), id=crypto.randomUUID();
  const booking={id,title:"Visite",status:"proposed",start:"2030-05-15T12:00:00Z",minutes:30,
    zone:"UTC",error:null,retry_at:null,cancellation_requested:false};
  const calls:string[]=[];
  await page.route("**/bookings", async route=>{
    if(route.request().method()==="GET") return route.fulfill({json:{data:[booking],nextCursor:null}});
    const input=route.request().postDataJSON();
    calls.push(input.action);
    if(input.action==="reserve") return route.fulfill({status:429,
      headers:{"X-Daxenvo-Booking-Recovery":"sync","Retry-After":"1"},json:{error:"RATE_LIMITED"}});
    expect(input).toEqual({action:"sync",id});
    if(calls.length===2) return route.fulfill({status:429,json:{error:"RATE_LIMITED"}});
    booking.status="confirmed";
    return route.fulfill({json:{data:booking}});
  });
  await page.goto("/espace?vue=demandes&id="+target);
  await page.getByRole("link",{name:"Réservations",exact:true}).click();
  await page.getByLabel("Nom de l’invité").fill("Visiteur");
  await page.getByLabel("E-mail de l’invité").fill("fixture@example.invalid");
  page.on("dialog", dialog=>dialog.accept());
  await page.getByRole("button",{name:"Demander la réservation"}).click();
  const sync=page.getByRole("button",{name:"Synchroniser ce rendez-vous"});
  await expect(sync).toBeVisible();
  expect(calls).toEqual(["reserve"]);
  await sync.click();
  await expect(page.getByRole("main").getByRole("alert")).toContainText("RATE_LIMITED");
  await sync.click();
  await expect(page.getByText(/Confirmé ·/)).toBeVisible();
  expect(calls).toEqual(["reserve","sync","sync"]);
});
