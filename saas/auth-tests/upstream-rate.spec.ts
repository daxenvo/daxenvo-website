import { expect, test, type APIRequestContext, type APIResponse } from "@playwright/test";

const login = (request: APIRequestContext, account: string) => request.post("/auth/connexion", {
  headers: { origin: "http://127.0.0.1:3128" }, maxRedirects: 0,
  form: { email: account + "@example.invalid", password: "test-only" },
});

async function throttled(response: APIResponse, retry?: string) {
  expect(response.status()).toBe(429);
  expect(response.headers()["retry-after"]).toBe(retry);
  expect(response.headers()["cache-control"]).toContain("no-store");
  expect(response.headers()["location"]).toBeUndefined();
  expect(response.headers()["x-upstream-private"]).toBeUndefined();
  expect(await response.json()).toEqual({ error: "RATE_LIMITED" });
}

test("Auth preserves Retry-After zero and leaves invalid credentials handling intact", async ({request}) => {
  await throttled(await login(request, "limited-auth"), "0");
  const invalid = await login(request, "unknown");
  expect(invalid.status()).toBe(303);
  expect(invalid.headers().location).toContain("etat=INVALID");
  expect(invalid.headers()["retry-after"]).toBeUndefined();
});

test("PostgREST keeps a valid HTTP date and supports an absent delay", async ({request}) => {
  expect((await login(request, "alice")).status()).toBe(303);
  const url = "/api/prospects/40000000-0000-4000-8000-00000000000";
  await throttled(await request.patch(url + "1", {
    headers: { origin: "http://127.0.0.1:3128" }, data: { city: "Nantes" },
  }), "Fri, 31 Dec 2032 23:59:59 GMT");
  await throttled(await request.get(url + "2"));
  expect((await request.get("/api/prospects")).status()).toBe(200);
});

test("a throttled membership lookup in the proxy returns 429 without an invalid delay", async ({request}) => {
  expect((await login(request, "limited-membership")).status()).toBe(303);
  await throttled(await request.get("/espace", {maxRedirects: 0}));
});
