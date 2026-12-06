import "server-only";
import { createHmac, randomUUID } from "node:crypto";
import type { createSupabaseServerClient } from "../supabase/server";

type Client = Awaited<ReturnType<typeof createSupabaseServerClient>>;

// /espace has already admitted the user and active tenant in the Next proxy.
// This isolated path accepts no client-supplied filters or object identifiers.
export function signedActivity(client: Client, actor: string, tenant: string) {
  const key = process.env.LOCAL_PROOF_KEY;
  const kid = Number(process.env.LOCAL_PROOF_KID);
  if (process.env.SUPABASE_URL !== "http://127.0.0.1:3219" ||
      !key || !/^[a-f0-9]{64}$/.test(key) ||
      !Number.isInteger(kid) || kid < 1 || kid > 2147483647) {
    throw new Error("ACTIVITY_UNAVAILABLE");
  }
  const expires = Math.floor(Date.now() / 1000) + 15;
  const nonce = randomUUID();
  const mac = createHmac("sha256", Buffer.from(key, "hex"))
    .update(["activity-v2", actor, tenant, kid, expires, nonce].join("|"))
    .digest("hex");
  return client.rpc("signed_activity", { tenant, kid, expires, nonce, mac });
}
