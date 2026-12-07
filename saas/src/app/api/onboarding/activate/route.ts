import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { ApiError, businessAccess, businessError, checkDatabase, readBody } from "@/lib/business/api";
import { responseSession } from "@/lib/supabase/response";
import { localServices, probe } from "@/lib/dashboard/service-check";

const snapshot = z.strictObject({
  setup_revision: z.int().positive(),
  bindings: z.strictObject({ calendar:z.uuid(), intake:z.uuid(), reply:z.uuid() }),
});

export async function POST(request: NextRequest) {
  const session = responseSession(request);
  const json = (value: unknown,status=200) => session.finish(NextResponse.json(value,{status}));
  try {
    const key = process.env.LOCAL_ACTIVATION_TOKEN;
    if (!localServices() || !key || !/^[a-f0-9]{64}$/.test(key)) throw new ApiError(404,"NOT_FOUND");
    const {client,active} = await businessAccess(request,session,"write");
    if (active.role !== "owner") throw new ApiError(403,"FORBIDDEN");
    const company = active.company_id;
    if (request.headers.get("x-daxenvo-company") !== company) throw new ApiError(409,"COMPANY_CHANGED");
    const expected = snapshot.parse(await readBody(request));
    async function existing() {
      const row = await client.from("local_activation").select("request_id").eq("company_id",company).maybeSingle();
      checkDatabase(row.error,row.status);
      return row.data;
    }
    const previous = await existing();
    if (previous) return json(previous);
    const setup = await client.from("company_setup").select("revision,timezone").eq("company_id",company).maybeSingle();
    checkDatabase(setup.error,setup.status);
    if (!setup.data?.timezone || setup.data.revision !== expected.setup_revision)
      throw new ApiError(409,"CONFIG_CHANGED");
    const services = await client.from("setup_services").select("service,revision,selection").eq("company_id",company);
    checkDatabase(services.error,services.status);
    for (const [name,revision] of Object.entries(expected.bindings)) {
      const row = services.data?.find(s=>s.service===name && s.revision===revision && s.selection!=="off");
      if (!row) throw new ApiError(409,"CONFIG_CHANGED");
    }
    await Promise.all(services.data!.map(row=>probe(company,row)));
    const result = await client.from("local_activation").insert({company_id:company,...expected})
      .select("request_id").single().setHeader("x-local-activation",key);
    if (result.error?.code === "23505") {
      const replay = await existing();
      if (replay) return json(replay);
    }
    if (result.error?.code === "PT409") throw new ApiError(409,"CONFIG_CHANGED");
    checkDatabase(result.error,result.status);
    return json(result.data,201);
  } catch (e) {
    return businessError(e,json);
  }
}
