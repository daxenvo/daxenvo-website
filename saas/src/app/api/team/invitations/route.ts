import { randomBytes, createHash, randomUUID } from "node:crypto";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { ApiError, businessAccess, businessError, checkDatabase, readBody } from "@/lib/business/api";
import { admit } from "@/lib/rate/admission";
import { responseSession } from "@/lib/supabase/response";
import { activeCompanyCookie, verifiedUser } from "@/lib/supabase/session";

const command = z.discriminatedUnion("action",[
  z.strictObject({action:z.literal("invite"),email:z.email().max(254)}),
  z.strictObject({action:z.literal("revoke"),id:z.uuid()}),
  z.strictObject({action:z.literal("accept"),code:z.string().regex(/^[0-9a-f]{64}$/)}),
]);
export async function POST(request: NextRequest) {
  const session = responseSession(request);
  const json = (value:unknown,status=200) => session.finish(NextResponse.json(value,{status}));
  try {
    if(request.headers.get("origin") !== request.nextUrl.protocol+"//"+request.headers.get("host"))
      throw new ApiError(403,"ORIGIN_REFUSED");
    const body = command.parse(await readBody(request));
    const proof = process.env.DAXENVO_INVITATION_ADMISSION;
    if (!proof || !/^[0-9a-f]{64}$/.test(proof) || process.env.SUPABASE_URL !== "http://127.0.0.1:3249")
      throw new ApiError(503,"UNAVAILABLE");
    if(body.action==="accept") {
      const client = session.client();
      const user = await verifiedUser(client);
      if(!user.email_confirmed_at || !user.email || user.is_anonymous) throw new ApiError(403,"FORBIDDEN");
      await admit("write",user.id,"invitation-acceptance");
      const {data,error,status} = await client.rpc("accept_team_invitation",{invitation_code:body.code}).setHeader("x-invitation-admission",proof);
      if(error?.code==="PT404") throw new ApiError(404,"UNAVAILABLE_INVITATION");
      checkDatabase(error,status);
      const company=z.uuid().parse(data);
      const response=NextResponse.json({accepted:true});
      response.cookies.set(activeCompanyCookie,company,{path:"/",httpOnly:true,sameSite:"lax",secure:process.env.NODE_ENV==="production"});
      return session.finish(response);
    }
    const {client,active} = await businessAccess(request,session,"write");
    if(active.role!=="owner") throw new ApiError(403,"FORBIDDEN");
    if(request.headers.get("x-daxenvo-company")!==active.company_id) throw new ApiError(409,"COMPANY_CHANGED");
    const issue=body.action==="invite";
    const token=issue ? randomBytes(32).toString("hex") : null;
    let messageFile: string | undefined;
    if(issue) {
      const dir=process.env.DAXENVO_LOCAL_MAILBOX;
      if(!dir) throw new ApiError(503,"UNAVAILABLE");
      messageFile=join(dir,randomUUID()+".json");

    }
    const {data:invitation,error,status} = await client.rpc("manage_team_invitation",{tenant:active.company_id,
      recipient_email:issue ? body.email.toLowerCase() : null,
      token_digest:token ? createHash("sha256").update(token).digest("hex") : null,
      revoke_id:body.action==="revoke" ? body.id : null}).setHeader("x-invitation-admission",proof);
    if(error) {
      if(error.code==="23505") throw new ApiError(409,"INVITATION_PENDING");
      if(error.code==="PT404") throw new ApiError(404,"UNAVAILABLE_INVITATION");
      checkDatabase(error,status);
    }
    if(issue && messageFile) {
      try {
        await writeFile(messageFile,JSON.stringify({to:body.email.toLowerCase(),subject:"Invitation Daxenvo",
          text:"Connectez-vous avec cette adresse confirmée puis ouvrez /invitation et saisissez le code.",code:token}),
          {mode:0o600,flag:"wx"});
      } catch {
        // If compensation itself fails, the owner can still revoke the pending invitation.
        await client.rpc("manage_team_invitation",{tenant:active.company_id,recipient_email:null,
          token_digest:null,revoke_id:invitation}).setHeader("x-invitation-admission",proof);
        throw new ApiError(503,"UNAVAILABLE");
      }
    }
    return json({ok:true},issue ? 201 : 200);
  } catch(e) {return businessError(e,json);}
}
