// Loaded only in the child running the production build for this test.
const local = "http://127.0.0.1:3249";
if (
  process.env.SUPABASE_URL !== local ||
  process.env.OPENAI_API_KEY ||
  process.env.DAXENVO_AI_MODE !== "disabled"
)
  throw Error("Unsafe test environment");
const original = globalThis.fetch;
globalThis.fetch = (input, init) => {
  const url = new URL(input instanceof Request ? input.url : input);
  if (url.origin === "https://api.calendly.com")
    return original(local + "/calendar" + url.pathname + url.search, {
      ...init,
      redirect: "error",
    });
  if (url.origin !== local && url.origin !== "http://127.0.0.1:3248")
    throw Error("External request blocked");
  return original(input, { ...init, redirect: "error" });
};
