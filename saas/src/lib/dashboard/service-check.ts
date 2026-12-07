import "server-only";
import { z } from "zod";
import { Calendly } from "@/lib/booking/provider";
import { quoteRequests } from "@/lib/business/quote-requests";
import { ApiError } from "@/lib/business/api";
import type { Setting } from "./services";

export function localServices() {
  return process.env.DAXENVO_LOCAL_SERVICES === "simulation" &&
    process.env.SUPABASE_URL === "http://127.0.0.1:3249";
}

// Only the isolated J15 fixture can answer these probes. No default external transport.
export async function probe(company: string, setting: Setting) {
  if (!localServices()) throw new ApiError(404, "NOT_FOUND");
  const {service, selection} = setting;
  const signal = AbortSignal.timeout(3500);
  const local = (path: string) => fetch("http://127.0.0.1:3249/service/" + company + "/" + selection + path, {
    method: "GET", cache: "no-store", redirect: "error", signal,
  });
  try {
    const response = await local("");
    if (!response.ok) throw Error();
    const binding = z.object({
      company: z.literal(company), selection: z.literal(selection), sample: z.unknown(),
    }).parse(await response.json());
    if (service === "calendar") {
      const config = z.object({host:z.uuid(),eventType:z.uuid()}).parse(binding.sample);
      const calendar = new Calendly({...config,token:"local-simulation"}, async (input, init) => {
        const url = new URL(String(input));
        if (init?.method !== "GET" || url.origin !== "https://api.calendly.com" ||
          !["/event_types/"+config.eventType,"/event_type_available_times"].includes(url.pathname))
          throw Error();
        return local(url.pathname + url.search);
      });
      const from = Date.now() + 60000;
      const end = from + 86400000;
      const slots = await calendar.slots(new Date(from).toISOString(),new Date(end).toISOString());
      if (!slots.some(s => s.minutes === Number(selection.slice(-2)) &&
        Date.parse(s.start) >= from && Date.parse(s.start) < end)) throw Error();
    } else if (service === "intake") {
      quoteRequests.create.parse(binding.sample);
    } else {
      z.strictObject({channel:z.literal("email"),ready:z.literal(true),sent:z.literal(false)}).parse(binding.sample);
    }
  } catch {
    throw new ApiError(503,"PROBE_FAILED");
  }
}
