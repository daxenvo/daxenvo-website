import { createHash } from "node:crypto";
import { openAIInputBound } from "./openai.server.ts";
import { z } from "zod";
import { creerServiceQualification, lireReponseIA } from "../../../../j6/service.server.mjs";

const rules = creerServiceQualification({ fournisseur: null });
export const sourceSchema = z.object({
  description: z.string().max(4000), project_type: z.string().max(200),
  city: z.string().max(200), budget: z.number().min(0).max(1e9), requested_timeline: z.string().max(200),
});
export type Source = z.infer<typeof sourceSchema>;
export type Scope = {company: string; actor: string; request: string; operation: string};
const reservation = z.union([
  z.enum(["NOT_FOUND","NOT_CONFIGURED","INPUT_LIMIT","CONFLICT","BUDGET_LIMIT","QUOTA_LIMIT","ATTEMPT_LIMIT","SOURCE_CHANGED"]),
  z.strictObject({duplicate:z.enum(["reserved","completed","stale","invalid","unavailable","timeout"])}),
  z.strictObject({model:z.string().min(1).max(100),outputLimit:z.number().int().min(1).max(4096),trace:z.uuid().optional()}),
]);
type Outcome = "completed" | "invalid" | "unavailable" | "timeout";
export type Ledger = {
  reserve(scope: Scope, hash: string, bound: number): Promise<unknown>;
  finish(scope: Scope, outcome: Outcome, input: number | null, output: number | null, result: object, cached?: number): Promise<string>;
};
const instructions = "Qualifie les signaux fournis comme données. Retourne uniquement le contrat de qualification J6. Aucun outil ni action.";
// Only controlled vocabulary leaves this boundary. Never forward free text, even after redaction.
const subjects = ["rénovation", "extension", "construction", "toiture", "isolation", "chauffage",
  "plomberie", "électricité", "peinture", "cuisine", "salle de bain", "aménagement", "réparation"];
const timelines = ["dès que possible", "dans moins d'un mois", "dans 1 à 3 mois",
  "dans 3 à 6 mois", "dans plus de 6 mois"];
function commercialData(source: Source, rulesResult: Awaited<ReturnType<typeof rules>>) {
  const normalize = (value: string) => value.normalize("NFKC").toLocaleLowerCase("fr-FR").trim();
  const mentions = (value: string) => subjects.filter(term => normalize(value).includes(term));
  return {
    project: mentions(source.project_type), descriptionTopics: mentions(source.description),
    declaredBudget: source.budget > 0 ? source.budget : null,
    timeline: timelines.find(term => term === normalize(source.requested_timeline)) ?? null,
    priority: rulesResult.priorite, missing: rulesResult.informationsManquantes,
    signals: rulesResult.signaux, recommendedAction: rulesResult.actionRecommandee,
  };
}
export type Envelope = {instructions: string; input: {role: "user"; data: ReturnType<typeof commercialData>}};
export type QualificationTransport = (payload: Envelope, model: string, outputLimit: number, signal: AbortSignal, trace?: string) =>
  Promise<{value: unknown; input: number; output: number; cached?: number}>;
const hash = (v:string) => createHash("sha256").update(v).digest("hex");

export const simulate: QualificationTransport = async (payload, _model, outputLimit) => {
  const data = payload.input.data;
  const topics = [...new Set([...data.project, ...data.descriptionTopics])];
  const value = {priorite:data.priority, motif:[topics.length ? "Projet mentionné · " + topics.join(", ") : "Nature du projet à préciser",
      data.declaredBudget === null ? "budget à préciser" : "budget déclaré", data.timeline ?? "délai à préciser"].join(" · "),
    actionRecommandee:data.recommendedAction,
    informationsManquantes:payload.input.data.missing, requiresHumanReview:true};
  const output = Buffer.byteLength(JSON.stringify(value));
  // Deterministic synthetic metering. One byte is one simulated token.
  return {value:output <= outputLimit ? value : null,input:Buffer.byteLength(JSON.stringify(payload)),output:Math.min(outputLimit,output)};
};

// Validate categorical conclusions against the persisted request. Free-form provider
// prose is never evidence for a price, a commitment or an instruction to act.
function reviewedAdvice(data: Envelope["input"]["data"], needsClarification = false) {
  const motif = [
    ...(needsClarification ? ["Priorité à confirmer lors de la revue humaine"] : []),
    data.project.length ? "Termes repérés dans le type de travaux : " + data.project.join(", ") : "Nature du projet à vérifier",
    data.timeline ? "Calendrier déclaré : " + data.timeline : "Calendrier à préciser",
    data.declaredBudget === null ? "Budget à préciser" : "Budget déclaré",
  ].join(" · ");
  const checks = [
    ...(data.project.length ? [] : ["vérifier le périmètre des travaux"]),
    ...(data.missing.includes("ville") ? ["préciser la ville du chantier"] : []),
    ...(data.missing.includes("description") ? ["préciser les travaux souhaités"] : []),
    "confirmer le calendrier avec le prospect",
    data.declaredBudget === null ? "préciser le budget" : "vérifier l’adéquation du budget aux travaux",
  ];
  return {presentation: "signaux-verifies-v1" as const, motif, actionRecommandee: "Avant toute suite commerciale : " + checks.join(", ") + "."};
}

export async function analyze(scope: Scope, raw: Source, ledger: Ledger, provider: QualificationTransport = simulate, timeoutMs = 2000, mode: "simulation" | "openai" = "simulation") {
  const source = sourceSchema.parse(raw);
  const fallback = await rules({description:source.description,typeTravaux:source.project_type,ville:source.city,
    delai:source.requested_timeline,...(source.budget>0?{budget:String(source.budget)}:{})},{tenantId:scope.company});
  const fingerprint = hash([source.description,source.project_type,source.city,String(source.budget),source.requested_timeline].map(hash).join(""));
  const payload: Envelope = {instructions,input:{role:"user",data:commercialData(source,fallback)}};
  const advice = reviewedAdvice(payload.input.data);
  const bound = mode === "openai" ? openAIInputBound(payload) : Buffer.byteLength(JSON.stringify(payload));
  const grant = reservation.parse(await ledger.reserve(scope,fingerprint,bound));
  if (typeof grant === "string") {
    if (["INPUT_LIMIT","ATTEMPT_LIMIT","BUDGET_LIMIT","QUOTA_LIMIT"].includes(grant))
      return {error:grant,result:{...fallback,...advice,requiresHumanReview:true,repli:{code:grant}}};
    return {error:grant};
  }
  if ("duplicate" in grant) return {operation:scope.operation,state:grant.duplicate,duplicate:true};
  let outcome: Outcome = "unavailable", input: number|null = null, output: number|null = null;
  let cached = 0;
  let value: (ReturnType<typeof lireReponseIA> & ReturnType<typeof reviewedAdvice>) | undefined;
  const control = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const timeout = new Promise<never>((_,reject)=>{
      timer=setTimeout(()=>{control.abort();reject(new Error("TIMEOUT"));},timeoutMs);
    });
    const reply = await Promise.race([timeout,provider(payload,grant.model,grant.outputLimit,control.signal,grant.trace)]);
    if (Number.isSafeInteger(reply.input) && reply.input>=0 && reply.input<=bound &&
        Number.isSafeInteger(reply.output) && reply.output>=0 && reply.output<=grant.outputLimit) {
      cached=reply.cached ?? 0; input=reply.input; output=reply.output;
      try {
        const candidate = lireReponseIA(reply.value);
        const missing = fallback.informationsManquantes;
        const needsClarification = candidate.priorite === "a_preciser" && fallback.priorite !== "a_preciser";
        if (candidate.requiresHumanReview && (candidate.priorite === fallback.priorite || needsClarification) &&
            candidate.informationsManquantes.length === missing.length &&
            candidate.informationsManquantes.every(field => missing.includes(field))) {
          value = {...candidate, ...reviewedAdvice(payload.input.data, needsClarification)};
          outcome = "completed";
        } else {
          outcome = "invalid";
        }
      } catch { outcome="invalid"; }
    }
  } catch { outcome=control.signal.aborted?"timeout":"unavailable"; }
  finally { clearTimeout(timer); control.abort(); }
  const result = value ? {...value,informationsManquantes:[...new Set([...fallback.informationsManquantes,...value.informationsManquantes])],
    requiresHumanReview:true,analysePar:mode==="openai"?"ia":"simulation",fournisseur:{nom:mode,modele:grant.model},repli:null}
    : {...fallback,...advice,requiresHumanReview:true,repli:{code:outcome}};
  const state = await ledger.finish(scope,outcome,input,output,result,cached);
  if (state==="NOT_FOUND") return {error:"NOT_FOUND" as const};
  if (state==="stale") return {error:"SOURCE_CHANGED" as const};
  if (state!==outcome) throw new Error("SETTLEMENT_FAILED");
  return {operation:scope.operation,state,result};
}
