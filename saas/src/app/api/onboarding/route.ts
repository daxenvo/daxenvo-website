import { NextRequest, NextResponse } from "next/server";
import { ApiError, businessAccess, businessError, checkDatabase, readBody } from "@/lib/business/api";
import { responseSession } from "@/lib/supabase/response";
import { setupChange } from "@/lib/dashboard/setup";

export async function PATCH(request: NextRequest) {
  const session = responseSession(request);
  const json = (data: unknown, status = 200) => session.finish(NextResponse.json(data, { status }));
  try {
    const { client, active } = await businessAccess(request, session, "write");
    if (active.role !== "owner") throw new ApiError(403, "FORBIDDEN");
    if (!request.headers.has("x-daxenvo-company")) throw new ApiError(409, "COMPANY_CHANGED");
    const { revision, fields } = setupChange.parse(await readBody(request));
    if (!revision && !("city" in fields)) throw new ApiError(400, "INVALID_INPUT");
    const table = client.from("company_setup");
    const values = { ...fields, revision: revision + 1 };
    const query = revision
      ? table.update(values).eq("company_id", active.company_id).eq("revision", revision)
      : table.insert({ ...values, company_id: active.company_id });
    const { data, error, status } = await query.select().maybeSingle();
    if (error && ["23505", "PT409"].includes(error.code)) throw new ApiError(409, "STALE_SETUP");
    if (error && ["23514", "22023"].includes(error.code)) throw new ApiError(400, "INVALID_INPUT");
    checkDatabase(error, status);
    if (!data) throw new ApiError(409, "STALE_SETUP");
    return json(data);
  } catch (error) {
    return businessError(error, json);
  }
}
