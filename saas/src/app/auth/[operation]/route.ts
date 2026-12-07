import { admit, AdmissionError, clientNetwork, rejection } from "@/lib/rate/admission";
import { NextRequest, NextResponse } from "next/server";
import { readBoundedText, BodyReadError } from "@/lib/http/body";
import { z } from "zod";
import { responseSession } from "@/lib/supabase/response";
import {
  activeCompanyCookie,
  errorCode,
  memberships,
  selectCompany,
  verifiedUser,
} from "@/lib/supabase/session";

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ operation: string }> },
) {
  const session = responseSession(request);
  const redirect = (path: string) =>
    new NextResponse(null, { status: 303, headers: { Location: path } });
  const { operation } = await params;
  if (
    request.headers.get("origin") !==
    request.nextUrl.protocol + "//" + request.headers.get("host")
  )
    return session.finish(new NextResponse("Origine refusée", { status: 403 }));
  if (!["connexion", "deconnexion", "entreprise", "inscription", "verification", "creation"].includes(operation))
    return session.finish(new NextResponse(null, { status: 404 }));
  if (
    request.headers.get("content-type")?.split(";")[0] !==
    "application/x-www-form-urlencoded"
  )
    return session.finish(new NextResponse(null, { status: 415 }));
  const clearCompany = (response: NextResponse) => {
    response.cookies.delete(activeCompanyCookie);
    return session.finish(response);
  };
  try {
    if (["connexion", "inscription", "verification"].includes(operation))
      await admit("login",clientNetwork(request.headers,process.env.DAXENVO_INGRESS_SECRET),"site");
    const client = session.client();
    if (operation === "deconnexion") {
      const { error } = await client.auth.signOut({ scope: "local" });
      if (error) return session.finish(redirect("/connexion?etat=UNAVAILABLE"));
      return clearCompany(redirect("/connexion"));
    }
    // Bound the encoded bytes before decoding credentials (including percent-encoded Unicode).
    const form = new URLSearchParams(await readBoundedText(request, 65536));
    if (operation === "inscription" || operation === "verification") {
      const verify = operation === "verification";
      const page = verify ? "/inscription?etape=code&" : "/inscription?";
      const fail = (reason: string) => session.finish(redirect(page + "erreur=" + reason));
      const email = z.email().max(254).safeParse(form.get("email")?.trim().toLowerCase());
      if (!email.success) return fail("saisie");
      await admit("account", email.data, "site");
      if (verify) {
        const token = form.get("code")?.trim();
        if (!token || !/^[0-9]{6,10}$/.test(token)) return fail("saisie");
        const { data, error } = await client.auth.verifyOtp({
          email: email.data, token, type: "signup",
        });
        if (error || !data.session) return fail(error && error.status && error.status >= 500 ? "service" : "saisie");
        const user = await verifiedUser(client);
        if (!user.email_confirmed_at || user.email?.toLowerCase() !== email.data || user.id !== data.user?.id)
          return clearCompany(redirect("/connexion?etat=UNAUTHENTICATED"));
        return clearCompany(redirect("/espace"));
      }
      const password = form.get("password");
      if (!password || password.length < 12 || Buffer.byteLength(password) > 72)
        return fail("saisie");
      const { data, error } = await client.auth.signUp({ email: email.data, password });
      if (data.session) {
        // Fail closed if the provider silently auto-confirms email.
        await client.auth.signOut({scope: "local"});
        return fail("service");
      }
      if (error?.code === "weak_password") return fail("saisie");
      if (error && (!error.status || error.status >= 500)) return fail("service");
      return session.finish(redirect("/inscription?etape=code"));
    }
    if (operation === "connexion") {
      const email = z.email().max(320).safeParse(form.get("email"));
      const password = z
        .string()
        .min(1)
        .max(4096)
        .safeParse(form.get("password"));
      if (!email.success || !password.success)
        return session.finish(redirect("/connexion?etat=INVALID"));
      await admit("account",email.data.toLowerCase(),"site");
      const { data, error } = await client.auth.signInWithPassword({
        email: email.data,
        password: password.data,
      });
      if (error?.status === 429) {
        return session.finish(NextResponse.json({error:"RATE_LIMITED"},{status:429}));
      }
      if (error || !data.session) {
        const state =
          error?.code === "invalid_credentials" ? "INVALID" : "UNAVAILABLE";
        return session.finish(redirect("/connexion?etat=" + state));
      }
      await verifiedUser(client);
      return clearCompany(redirect("/espace"));
    }
    const user = await verifiedUser(client);
    if (operation === "creation") {
      if (!user.email_confirmed_at || !user.email || user.is_anonymous)
        return session.finish(new NextResponse(null, {status: 403}));
      await admit("account", user.id, "site");
      const name = z.string().trim().min(2).max(160).regex(/^[^\p{Cc}]+$/u).safeParse(form.get("name"));
      if (!name.success || [...form.keys()].length !== 1)
        return session.finish(redirect("/espace?etat=CREATION"));
      const { data, error } = await client.rpc("create_first_company", { company_name: name.data });
      if (error || !z.uuid().safeParse(data).success)
        return session.finish(redirect("/espace?etat=CREATION"));
      return clearCompany(redirect("/espace?vue=parametres"));
    }
    const candidate = z.uuid().safeParse(form.get("company_id"));
    if (!candidate.success)
      return session.finish(redirect("/espace?etat=FORBIDDEN"));
    const company = selectCompany(
      await memberships(client, user.id),
      candidate.data,
    );
    const response = redirect("/espace");
    response.cookies.set(activeCompanyCookie, company.company_id, {
      httpOnly: true,
      sameSite: "lax",
      secure: process.env.NODE_ENV === "production",
      path: "/",
    });
    return session.finish(response);
  } catch (error) {
    if (error instanceof AdmissionError) return session.finish(NextResponse.json({error:error.message},rejection(error)));
    if (error instanceof BodyReadError) return session.finish(new NextResponse(null, {status: error.status}));
    const state = errorCode(error);
    return session.finish(
      redirect(
        state === "FORBIDDEN"
          ? "/espace?etat=FORBIDDEN"
          : "/connexion?etat=" + state,
      ),
    );
  }
}
