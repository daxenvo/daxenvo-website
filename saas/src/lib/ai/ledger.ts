import "server-only";
import { openAIModel } from "./openai.server";
import postgres from "postgres";
import { ledgerConnection } from "./connection";
import type { Ledger, Scope } from "./analysis.server";

let pool: ReturnType<typeof postgres> | undefined;
export function qualificationMode() {
  if (process.env.DAXENVO_AI_MODE === "simulation") return "simulation";
  if (process.env.DAXENVO_AI_MODE === "openai" && process.env.DAXENVO_OPENAI_ENABLED === "true"
      && process.env.DAXENVO_OPENAI_MODEL === openAIModel && process.env.OPENAI_API_KEY?.trim()) return "openai";
  return "disabled";
}

export function qualificationLedger(mode: ReturnType<typeof qualificationMode>): Ledger | null {
  if (mode === "disabled" || !process.env.DAXENVO_AI_DATABASE_URL) return null;
  const connection = ledgerConnection(process.env.DAXENVO_AI_DATABASE_URL, process.env.SUPABASE_URL,
    process.env.DAXENVO_AI_SESSION_POOLER_HOST);
  if (!connection) return null;
  pool ??= postgres({...connection,max:3,prepare:false,connect_timeout:4,idle_timeout:10,
    onnotice:()=>{},connection:{application_name:"daxenvo-j12"}});
  const sql = pool;
  async function transaction<T>(scope:Scope, work:(tx:postgres.TransactionSql)=>Promise<T>) {
    return sql.begin(async tx=>{
      await tx.unsafe("set local role daxenvo_ai_gateway");
      await tx.unsafe("set local statement_timeout='4s'");
      await tx`select set_config('daxenvo.ai_company',${scope.company},true),set_config('daxenvo.ai_actor',${scope.actor},true)`;
      return work(tx);
    });
  }
  if (mode === "openai") return {
    reserve:(s,hash,bound)=>transaction(s,async tx=>(await tx`select daxenvo_private.ai_reserve_openai(${s.operation},${s.request},${hash},${bound}) as result`)[0].result),
    finish:(s,state,input,output,result,cached)=>transaction(s,async tx=>(await tx`select daxenvo_private.ai_finish_openai(${s.operation},${s.request},${state},${input},${output},${JSON.stringify(result)}::text::jsonb,${cached ?? 0}) as result`)[0].result as string),
  };
  return {
    reserve:(s,hash,bound)=>transaction(s,async tx=>(await tx`select daxenvo_private.ai_reserve_analysis(${s.operation},${s.request},${hash},${bound}) as result`)[0].result),
    finish:(s,state,input,output,result)=>transaction(s,async tx=>(await tx`select daxenvo_private.ai_finish_analysis(${s.operation},${s.request},${state},${input},${output},${JSON.stringify(result)}::text::jsonb) as result`)[0].result as string),
  };
}
