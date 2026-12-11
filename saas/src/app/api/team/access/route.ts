import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { ApiError, businessAccess, businessError, checkDatabase, readBody } from "@/lib/business/api";
import { responseSession } from "@/lib/supabase/response";

const role = z.enum(["owner", "admin", "member"]);
const change = z.strictObject({ user: z.uuid(), expectedRole: role, newRole: role.nullable() });

async function handle(request: NextRequest) {
  const session = responseSession(request);
  const json = (value: unknown, status = 200) => session.finish(NextResponse.json(value, { status }));
  try {
    const reading = request.method === "GET";
    const { client, active } = await businessAccess(request, session, reading ? "read" : "write");
    if (request.headers.get("x-daxenvo-company") !== active.company_id) throw new ApiError(409, "COMPANY_CHANGED");
    if (reading) return json({ role: active.role });
    if (active.role !== "owner") throw new ApiError(403, "FORBIDDEN");
    const body = change.parse(await readBody(request));
    const proof = process.env.DAXENVO_INVITATION_ADMISSION;
    if (process.env.SUPABASE_URL !== "http://127.0.0.1:3249" || !proof || !/^[0-9a-f]{64}$/.test(proof))
      throw new ApiError(503, "UNAVAILABLE");
    const { error, status } = await client.rpc("change_team_access", {
      tenant: active.company_id, target_user: body.user, expected_role: body.expectedRole, new_role: body.newRole,
    }).setHeader("x-invitation-admission", proof);
    if (error?.code === "PT409") throw new ApiError(409, error.message === "LAST_OWNER" ? "LAST_OWNER" : "ROLE_CHANGED");
    if (error?.code === "PT404") throw new ApiError(404, "NOT_FOUND");
    checkDatabase(error, status);
    return json({ ok: true });
  } catch (error) {
    return businessError(error, json);
  }
}
export { handle as GET, handle as POST };
