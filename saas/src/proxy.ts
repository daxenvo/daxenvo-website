import { admit, AdmissionError, clientNetwork, rejection } from "@/lib/rate/admission";
import { NextRequest, NextResponse } from "next/server";
import { responseSession } from "@/lib/supabase/response";
import { activeCompanyCookie, errorCode, memberships, verifiedUser } from "@/lib/supabase/session";

export async function proxy(request: NextRequest) {
  try {
    await admit("edge", clientNetwork(request.headers, process.env.DAXENVO_INGRESS_SECRET), "site");
  } catch (e) {
    const error = e instanceof AdmissionError ? e : new AdmissionError(503);
    return NextResponse.json({error:error.message}, rejection(error));
  }
  if (!request.nextUrl.pathname.startsWith("/espace") && request.nextUrl.pathname !== "/connexion")
    return NextResponse.next();
  const session = responseSession(request);
  if (request.nextUrl.pathname.startsWith("/espace")) {
    try {
      const client = session.client();
      const user = await verifiedUser(client);
      const list = await memberships(client,user.id);
      const requested = request.cookies.get(activeCompanyCookie)?.value;
      const active = requested === undefined ? list[0] : list.find(m=>m.company_id===requested);
      if (active) await admit("read",user.id,active.company_id);
    } catch (error) {
      if (error instanceof AdmissionError) return session.finish(NextResponse.json({error:error.message},rejection(error)));
      const url = new URL("/connexion", request.url);
      url.searchParams.set("etat", errorCode(error));
      return session.finish(NextResponse.redirect(url, 303));
    }
  }
  return session.finish(
    NextResponse.next({ request: { headers: request.headers } }),
  );
}
export const config = { matcher: ["/((?!_next/static/|_next/image(?:/|$)).*)"] };
