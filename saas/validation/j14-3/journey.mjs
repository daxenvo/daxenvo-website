import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { expect } from "@playwright/test";
import { analyzeFixture } from "./analysis.mjs";

export async function journey({
  browser,
  sql,
  a,
  b,
  alice,
  origin,
  rest,
  stats,
  sessions,
  start,
}) {
  const headers = { origin };
  async function session(name) {
    const ctx = await browser.newContext({ baseURL: origin });
    await ctx.route("**/*", (route) =>
      new URL(route.request().url()).origin === origin
        ? route.continue()
        : route.abort(),
    );
    const api = ctx.request;
    const login = await api.post("/auth/connexion", {
      headers,
      maxRedirects: 0,
      form: { email: name + "@example.invalid", password: "test-only" },
    });
    assert.equal(login.headers().location, "/espace");
    return ctx;
  }
  async function call(
    ctx,
    path,
    method = "GET",
    data = undefined,
    status = 200,
  ) {
    const r = await ctx.request.fetch(path, {
      method,
      headers,
      data,
      maxRedirects: 0,
    });
    const body = await r.text();
    assert.equal(
      r.status(),
      status,
      method +
        " " +
        path +
        " expected " +
        status +
        " received " +
        r.status() +
        " " +
        body.slice(0, 80),
    );
    assert.match(r.headers()["cache-control"], /no-store/);
    return body ? JSON.parse(body) : null;
  }
  const A = await session("alice"),
    B = await session("bob"),
    M = await session("multi");
  const page = await A.newPage();
  async function dashboard(values) {
    await page.goto("/espace");
    await expect(page.locator(".stat-value")).toHaveText(values.map(String));
  }
  const settings = "/api/followup-automation/settings";
  const policy = {
    delay_hours: 72,
    urgent_hours: 24,
    max_attempts: 2,
    batch_size: 10,
  };
  await call(B, settings, "PUT", policy, 403);
  await call(A, settings, "PUT", policy, 204);
  const base = "/api/quote-requests";
  const incoming = {
    description: "Peindre les murs du salon",
    project_type: "Peinture",
    city: "Paris",
    requested_timeline: "Dès que possible",
  };
  async function intake(ctx, title) {
    const p = await call(
      ctx,
      "/api/prospects",
      "POST",
      { name: title, city: incoming.city, sector: incoming.project_type },
      201,
    );
    const quote = await call(
      ctx,
      base,
      "POST",
      { ...incoming, title, prospect_id: p.data.id },
      201,
    );
    assert.equal(quote.data.prospect_id, p.data.id);
    return quote.data;
  }
  const first = await intake(A, "Salon Alpha");
  const other = await intake(B, "Bureau Beta");
  assert.equal(first.company_id, a);
  assert.equal(other.company_id, b);
  const id = first.id;
  const path = base + "/" + id;
  const beta = base + "/" + other.id;
  const follow = path + "/followup-automation";
  const booking = path + "/bookings";
  const rules = path + "/qualifications";
  const ai = path + "/ai-analysis";
  await call(B, beta, "DELETE", undefined, 403);
  await call(
    A,
    base,
    "POST",
    { ...incoming, title: "Interdit", prospect_id: other.prospect_id },
    409,
  );
  for (const [ctx, foreign] of [
    [A, beta],
    [B, path],
  ]) {
    await call(ctx, foreign, "GET", undefined, 404);
    await call(ctx, foreign, "PATCH", { status: "perdue" }, 404);
    await call(ctx, foreign + "/qualifications", "POST", undefined, 404);
    await call(ctx, foreign + "/followup-automation", "GET", undefined, 404);
    await call(ctx, foreign + "/bookings", "GET", undefined, 404);
  }
  assert.equal((await call(A, path)).data.status, "nouvelle");
  assert.equal((await call(B, beta)).data.status, "nouvelle");
  const switched = await M.request.post("/auth/entreprise", {
    headers,
    form: { company_id: b },
    maxRedirects: 0,
  });
  assert.equal(switched.headers().location, "/espace");
  await call(M, path, "GET", undefined, 404);
  await call(M, settings, "PUT", policy, 204);
  const stale = await M.request.patch(beta, {
    headers: { origin, "x-daxenvo-company": a },
    data: { status: "perdue" },
  });
  assert.equal(stale.status(), 409);
  console.log("Intake, A/B, admin/member/owner, stale context OK");

  const event = (kind, fields = {}) =>
    call(A, follow, "POST", { operation: randomUUID(), kind, ...fields }, 204);
  const job = async () => (await call(A, follow)).job;
  const qualification = async () =>
    (await call(A, rules, "POST", undefined, 201)).data;
  const firstRevision = await qualification();
  assert.equal(firstRevision.result.analysePar, "regles");
  assert.equal(firstRevision.result.requiresHumanReview, true);
  await event("preference", { value: "email" });
  assert.equal((await job()).reason, "qualification_review");
  const operation = await analyzeFixture(
    sql,
    alice,
    a,
    id,
    (await call(A, path)).data,
  );
  assert.equal((await call(A, ai)).data[0].operation, operation);
  await call(B, ai, "GET", undefined, 404);
  await page.goto("/espace?vue=demandes&id=" + id + "&onglet=qualification");
  const panel = page.getByRole("region", { name: "Qualification IA" });
  await expect(panel.getByText("Simulation · Révision 1")).toBeVisible();
  await expect(panel.getByText(/Vérification humaine requise/)).toBeVisible();
  await call(A, path, "PATCH", { budget: 2500, status: "en_cours" });
  assert.equal((await qualification()).result.requiresHumanReview, false);
  assert.deepEqual(
    (await call(A, rules)).data.map((q) => q.revision),
    [2, 1],
  );
  assert.equal((await job()).state, "scheduled");
  const op = randomUUID();
  // Drop the successful HTTP response after PostgreSQL has committed the event.
  let committed = false;
  await page.route(
    origin + follow,
    async (route) => {
      const saved = await route.fetch();
      committed = saved.status() === 204;
      await route.abort("connectionreset");
    },
    { times: 1 },
  );
  const lost = await page.evaluate(
    async ({ follow, op }) => {
      try {
        await fetch(follow, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ operation: op, kind: "pause" }),
        });
        return false;
      } catch {
        return true;
      }
    },
    { follow, op },
  );
  assert.ok(lost && committed);
  await event("pause", { operation: op });
  assert.equal((await job()).reason, "paused");
  await call(A, follow, "POST", { operation: op, kind: "resume" }, 409);
  await event("resume");
  assert.equal((await job()).state, "scheduled");
  await dashboard([1, 0, 0, 1, 1, 0, 0, 0, 0]);
  console.log(
    "J6 x2, AI simulation, replay, budget, quota, review, follow-up OK",
  );

  const propose = {
    action: "propose",
    operation: randomUUID(),
    start,
    title: "Visite Alpha",
    zone: "Europe/Paris",
  };
  const proposal = (await call(A, booking, "POST", propose, 201)).data;
  assert.equal(proposal.status, "proposed");
  assert.equal((await call(A, booking, "POST", propose)).data.id, proposal.id);
  assert.equal((await job()).state, "scheduled");
  const reserve = {
    action: "reserve",
    id: proposal.id,
    name: "Test Alpha",
    email: "test@example.invalid",
  };
  const failed = await A.request.post(booking, { headers, data: reserve });
  assert.equal(failed.status(), 429);
  assert.equal(failed.headers()["retry-after"], "17");
  assert.equal(failed.headers()["x-daxenvo-booking-recovery"], "sync");
  assert.equal(
    (await call(A, booking, "POST", reserve, 202)).data.status,
    "pending",
  );
  for (let i = 0; i < 2; i++) {
    const confirmed = await call(A, booking, "POST", {
      action: "sync",
      id: proposal.id,
    });
    assert.equal(confirmed.data.status, "confirmed");
  }
  assert.deepEqual(stats, { creates: 1, failedObservations: 1 });
  assert.equal((await job()).reason, "confirmed_appointment");
  const appointments = (await call(A, "/api/appointments")).data;
  assert.equal(appointments.length, 1);
  assert.equal(appointments[0].request_id, id);
  assert.equal(Date.parse(appointments[0].starts_at), Date.parse(start));
  assert.equal((await call(B, "/api/appointments")).data.length, 0);
  await dashboard([1, 0, 0, 1, 0, 0, 1, 0, 0]);
  console.log("Proposed -> 429 -> pending -> sync twice -> one appointment OK");

  await event("opt_out");
  await event("resume");
  assert.equal((await job()).reason, "opt_out");
  await call(A, path, "PATCH", { status: "gagnee" });
  await dashboard([1, 0, 0, 0, 0, 0, 1, 1, 0]);
  await page.goto("/espace?vue=activite");
  await expect(page.getByText(/En cours.*Gagnée/i).first()).toBeVisible();
  const transitions =
    await sql`select previous_status,next_status from daxenvo_private.request_status_history
    where request_id=${id} order by changed_at`;
  assert.deepEqual(
    transitions.map((r) => [r.previous_status, r.next_status]),
    [
      ["nouvelle", "en_cours"],
      ["en_cours", "gagnee"],
    ],
  );
  const [count] =
    await sql`select count(*)::int n from daxenvo_private.followup_event where operation_id=${op}`;
  assert.equal(count.n, 1);
  for (const [authorization, user] of sessions) {
    if (user.email === "multi@example.invalid") continue;
    const own = user.id === alice ? a : b;
    const response = await fetch(
      rest + "/quote_requests?select=id,company_id,status",
      { headers: { authorization } },
    );
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), [
      {
        id: own === a ? id : other.id,
        company_id: own,
        status: own === a ? "gagnee" : "nouvelle",
      },
    ]);
    const history = await fetch(
      rest + "/request_ai_qualifications?select=operation",
      { headers: { authorization } },
    );
    assert.equal(history.status, 200);
    assert.deepEqual(await history.json(), own === a ? [{ operation }] : []);
  }
  for (const ctx of [A, B, M]) {
    const logout = await ctx.request.post("/auth/deconnexion", {
      headers,
      form: {},
      maxRedirects: 0,
    });
    assert.equal(logout.status(), 303);
    assert.equal(logout.headers().location, "/connexion");
    await call(ctx, base, "GET", undefined, 401);
    await ctx.close();
  }
  assert.equal(sessions.size, 0);
  console.log(
    "Dashboard x3, status history, opposition, direct RLS, logout OK",
  );
}
