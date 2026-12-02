import { createHmac, timingSafeEqual } from "node:crypto";
import { isIP, SocketAddress } from "node:net";
import postgres from "postgres";

export type Operation = "edge" | "login" | "account" | "read" | "write" | "qualification" | "ai" | "automation" | "booking";

export class AdmissionError extends Error {
  status: number;
  retry: number;
  constructor(status: number, retry = 0) {
    super(status === 429 ? "RATE_LIMITED" : status === 403 ? "INGRESS_REFUSED" : "RATE_UNAVAILABLE");
    this.status = status;
    this.retry = retry;
  }
}

export function rejection(error: AdmissionError) {
  return {status:error.status, headers:{"Cache-Control":"private, no-store",
    ...(error.retry ? {"Retry-After":String(error.retry)} : {})}};
}

export function clientNetwork(headers: Headers, secret: string | undefined) {
  // Without a trusted ingress, all addresses share the same conservative allowance.
  if (!secret) return "shared";
  if (!/^[a-f0-9]{64}$/.test(secret)) throw new AdmissionError(503);
  const proof = Buffer.from(headers.get("x-daxenvo-ingress") ?? "");
  if (proof.length !== 64 || !timingSafeEqual(proof, Buffer.from(secret))) throw new AdmissionError(403);
  const ip = headers.get("x-daxenvo-client-ip") ?? "";
  const family = isIP(ip);
  if (!family || ip.includes("%")) throw new AdmissionError(403);
  if (family === 4) return ip;
  const canonical = new SocketAddress({address:ip,family:"ipv6"}).address;
  if (canonical.startsWith("::ffff:") && isIP(canonical.slice(7)) === 4) return canonical.slice(7);
  const [left,right] = canonical.split("::");
  const prefix = left ? left.split(":") : [];
  const suffix = right ? right.split(":") : [];
  const groups = [...prefix,...Array(8-prefix.length-suffix.length).fill("0"),...suffix];
  return groups.slice(0,4).join(":") + "::/64";
}

export function rateConnection(dsn: string) {
  const db = new URL(dsn);
  const local = db.hostname === "127.0.0.1" || db.hostname === "[::1]";
  const role = "daxenvo_rate_runtime";
  const api = new URL(process.env.SUPABASE_URL || "http://localhost");
  const project = /^([a-z0-9]{20})\.supabase\.co$/.exec(api.hostname)?.[1];
  if (local && !["localhost","127.0.0.1","[::1]"].includes(api.hostname)) throw new AdmissionError(503);
  if (!local && api.protocol !== "https:") throw new AdmissionError(503);
  const direct = db.hostname === "db."+project+".supabase.co" && db.username === role;
  const pooled = db.hostname === process.env.DAXENVO_RATE_POOLER_HOST && /^[a-z0-9-]+\.pooler\.supabase\.com$/.test(db.hostname)
    && db.username === role+"."+project;
  if (!(local ? db.username === role : project && (direct || pooled)) || !db.password || db.search || db.hash ||
      !["postgres:","postgresql:"].includes(db.protocol) || db.pathname !== "/postgres" || (!local && db.port && db.port !== "5432"))
    throw new AdmissionError(503);
  return {host:db.hostname.replace(/^\[|\]$/g,""), port:Number(db.port || 5432), database:"postgres", username:db.username,
    password:decodeURIComponent(db.password), ssl:local ? false as const : {rejectUnauthorized:true,servername:db.hostname}};
}

let pool: ReturnType<typeof postgres> | undefined;
let pending = 0;
export async function admit(op: Operation, individual: string, aggregate: string) {
  if (pending >= 32) throw new AdmissionError(503);
  pending++;
  try {
    const key = process.env.DAXENVO_RATE_HASH_KEY ?? "";
    if (!/^[a-f0-9]{64}$/.test(key)) throw new AdmissionError(503);
    pool ??= postgres({...rateConnection(process.env.DAXENVO_RATE_DATABASE_URL ?? ""),max:4,prepare:false,
      connect_timeout:2,idle_timeout:15,connection:{statement_timeout:2000,application_name:"daxenvo-http-rate"},onnotice:()=>{}});
    const digest = (value:string) => createHmac("sha256",key).update(value).digest("hex");
    const [row] = await pool`select daxenvo_rate.admit(${op},${digest(individual)},${digest(aggregate)}) as retry`;
    if (!Number.isInteger(row?.retry) || row.retry < 0 || row.retry > 60) throw new AdmissionError(503);
    if (row.retry) throw new AdmissionError(429,row.retry);
  } catch (e) {
    throw e instanceof AdmissionError ? e : new AdmissionError(503);
  } finally { pending--; }
}
