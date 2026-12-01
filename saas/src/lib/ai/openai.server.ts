import type { Envelope, QualificationTransport } from "./analysis.server.ts";

export const openAIModel = "gpt-5.4-mini-2026-03-17";
const format = {
  type: "json_schema", name: "qualification", strict: true,
  schema: {
    type: "object", additionalProperties: false,
    required: ["priorite", "motif", "actionRecommandee", "informationsManquantes", "requiresHumanReview"],
    properties: {
      priorite: {type:"string", enum:["elevee","moyenne","faible","a_preciser"]},
      motif: {type:"string",maxLength:500}, actionRecommandee: {type:"string",maxLength:500},
      informationsManquantes: {type:"array",maxItems:5,items:{type:"string",enum:["description","ville","budget","delai","typeTravaux"]}},
      requiresHumanReview: {type:"boolean",enum:[true]},
    },
  },
};

function requestBody(payload: Envelope, limit: number) {
  return JSON.stringify({
    model: openAIModel, store: false, service_tier: "default", reasoning: {effort:"low"},
    instructions: payload.instructions, input: [{role:"user",content:JSON.stringify(payload.input.data)}],
    text: {format}, max_output_tokens:limit, tools:[], tool_choice:"none",
  });
}

// One token per UTF-8 byte of the entire serialized request plus a framing margin.
// 4096 uses the longest permitted decimal output limit. Both reasoning and text
// count against max_output_tokens. No previous response, attachments or tools.
export const openAIInputBound = (payload: Envelope) => Buffer.byteLength(requestBody(payload,4096)) + 1024;

export function openAITransport(key: string, transport: typeof fetch = fetch): QualificationTransport {
  return async (payload, model, limit, signal, trace) => {
    if (model !== openAIModel || !key || !trace || !Number.isInteger(limit) || limit < 16 || limit > 4096)
      throw new Error("OPENAI_CONFIGURATION");
    const response = await transport("https://api.openai.com/v1/responses", {
      method:"POST", redirect:"error", cache:"no-store", signal,
      headers: {"Content-Type":"application/json", Authorization:"Bearer "+key,"X-Client-Request-Id":trace},
      body:requestBody(payload,limit),
    });
    if (!response.ok) { await response.body?.cancel(); throw new Error("OPENAI_UNAVAILABLE"); }
    const reply = await response.json();
    // A different model or service tier cannot be settled against this tariff.
    if (reply?.model !== model || reply?.service_tier !== "default")
      throw new Error("OPENAI_TARIFF_UNKNOWN");
    const usage = reply.usage;
    const cached = usage?.input_tokens_details?.cached_tokens ?? 0;
    if (!Number.isSafeInteger(usage?.input_tokens) || !Number.isSafeInteger(usage?.output_tokens) ||
        !Number.isSafeInteger(cached) || cached < 0 || cached > usage?.input_tokens ||
        usage?.total_tokens !== usage?.input_tokens + usage?.output_tokens)
      throw new Error("OPENAI_USAGE_UNKNOWN");
    const content = Array.isArray(reply.output)
      ? reply.output.filter((item: {type:string})=>item?.type==="message").flatMap((item:{content:unknown[]})=>item.content)
      : [];
    const onlyMessageOrReasoning = Array.isArray(reply.output) && reply.output.every((item: {type:string}) =>
      item?.type === "message" || item?.type === "reasoning");
    const valid = onlyMessageOrReasoning && reply.status==="completed" && content.length===1 && content[0]?.type==="output_text" && typeof content[0].text==="string";
    return {value:valid ? content[0].text : null, input:usage.input_tokens, output:usage.output_tokens, cached};
  };
}
