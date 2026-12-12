import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { ApiError, businessAccess, businessError, checkDatabase, readBody } from "@/lib/business/api";
import { responseSession } from "@/lib/supabase/response";

const command = z.strictObject({
  panel: z.enum(["prospects", "demandes"]),
  dossier: z.uuid(),
  assignee: z.uuid().nullable(),
  expected: z.int().min(0).max(2147483647),
});

export async function POST(request: NextRequest) {
  const session = responseSession(request);
  const json = (value: unknown, status = 200) => session.finish(NextResponse.json(value, { status }));
  try {
    const { client, active } = await businessAccess(request, session, "write");
    if (request.headers.get("x-daxenvo-company") !== active.company_id) throw new ApiError(409, "COMPANY_CHANGED");
    if (active.role === "member") throw new ApiError(403, "FORBIDDEN");
    const body = command.parse(await readBody(request));
    const proof = process.env.DAXENVO_INVITATION_ADMISSION;
    if (process.env.SUPABASE_URL !== "http://127.0.0.1:3249" || !proof || !/^[0-9a-f]{64}$/.test(proof))
      throw new ApiError(503, "UNAVAILABLE");
    const { data, error, status } = await client.rpc("assign_case", { tenant: active.company_id, ...body })
      .setHeader("x-invitation-admission", proof);
    if (error?.code === "PT409") throw new ApiError(409, "ASSIGNMENT_CHANGED");
    if (error?.code === "PT404") throw new ApiError(404, "NOT_FOUND");
    checkDatabase(error, status);
    return json({ revision: data });
  } catch (error) {
    return businessError(error, json);
  }
}
