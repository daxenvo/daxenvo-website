import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { ApiError, businessAccess, businessError, checkDatabase, readBody } from "@/lib/business/api";
import { responseSession } from "@/lib/supabase/response";
import { choices } from "@/lib/dashboard/services";
import { localServices, probe } from "@/lib/dashboard/service-check";

const service = z.enum(["calendar","intake","reply"]);
const command = z.discriminatedUnion("action", [
  z.strictObject({action:z.literal("save"), service, revision:z.uuid().nullable(), selection:z.string().max(32)}),
  z.strictObject({action:z.literal("verify"), service, revision:z.uuid()}),
]);
const columns = "service,selection,revision";

export async function POST(request: NextRequest) {
  const session = responseSession(request);
  const json = (data: unknown, status = 200) => session.finish(NextResponse.json(data, {status}));
  try {
    if (!localServices()) throw new ApiError(404,"NOT_FOUND");
    const { client, active } = await businessAccess(request, session, "write");
    if (active.role !== "owner") throw new ApiError(403,"FORBIDDEN");
    if (!request.headers.has("x-daxenvo-company")) throw new ApiError(409,"COMPANY_CHANGED");
    const body = command.parse(await readBody(request));
    const company = active.company_id;
    const table = client.from("setup_services");
    const current = async () => {
      const {data,error,status} = await table.select(columns).eq("company_id",company)
        .eq("service",body.service).eq("revision",body.revision).maybeSingle();
      checkDatabase(error,status);
      if (!data || data.selection === "off") throw new ApiError(409,"STALE_SERVICE");
      return data;
    };
    if (body.action === "verify") {
      await probe(company, await current());
      return json(await current());
    }
    const {selection,revision} = body;
    if (selection !== "off" && !Object.hasOwn(choices[body.service],selection))
      throw new ApiError(400,"INVALID_INPUT");
    const change = revision
      ? table.update({selection}).eq("company_id",company).eq("service",body.service).eq("revision",revision)
      : table.insert({company_id:company,service:body.service,selection});
    const {data,error,status} = await change.select(columns).maybeSingle();
    if (error?.code === "23505") throw new ApiError(409,"STALE_SERVICE");
    checkDatabase(error,status);
    if (!data) throw new ApiError(409,"STALE_SERVICE");
    return json(data);
  } catch (e) {
    return businessError(e,json);
  }
}
