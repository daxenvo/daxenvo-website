"use client";
import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { Notice } from "@/components/notice";
import { useWorkspaceApi, errorText } from "./actions";

type Invite = {id:string; recipient:string; state:string; expires_at:string};
export function Invitations({rows}: {rows:Invite[]}) {
  const api=useWorkspaceApi();
  const router=useRouter();
  const [busy,setBusy]=useState(false);
  const [message,setMessage]=useState("");
  const [failed,setFailed]=useState(false);
  async function submit(data:Record<string,string>) {
    if(busy) return;
    setBusy(true);
    try {
      await api("/api/team/invitations","POST",data);
      setMessage(data.action==="invite" ? "Invitation déposée dans la messagerie simulée." : "Invitation révoquée.");
      setFailed(false);
      router.refresh();
    } catch(e) {
      setFailed(true);
      setMessage(e instanceof Error && e.message==="INVITATION_PENDING" ? "Une invitation est déjà en attente." : errorText(e));
    } finally {setBusy(false);}
  }
  return <section className="panel client-panel">
    <h2>Inviter un collaborateur</h2>
    <p>Le destinataire rejoindra cette entreprise comme membre. Son code sera valable 24 heures.</p>
    <form className="client-form" onSubmit={(e:FormEvent<HTMLFormElement>)=>{
      e.preventDefault();
      void submit({action:"invite",email:String(new FormData(e.currentTarget).get("email")).trim()});
    }}>
      <label className="field">Adresse e-mail du collaborateur<input name="email" type="email" required maxLength={254}/></label>
      <button className="btn primary" disabled={busy}>Envoyer l’invitation simulée</button>
    </form>
    {message && <Notice error={failed}>{message}</Notice>}
    <h3>Invitations en attente</h3>
    {rows.length===0 && <p>Aucune invitation en attente.</p>}
    {rows.map(row=><p key={row.id}>{row.recipient} · Expire le {new Date(row.expires_at).toLocaleString("fr-FR",{timeZone:"UTC"})} UTC{" "}
      <button className="btn secondary" disabled={busy} onClick={()=>submit({action:"revoke",id:row.id})}>Révoquer</button></p>)}
  </section>;
}

export function AcceptInvitation() {
  const [message,setMessage]=useState("");
  const [busy,setBusy]=useState(false);
  async function accept(e:FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if(busy) return;
    setBusy(true);
    try {
      const code=String(new FormData(e.currentTarget).get("code")).trim();
      const response=await fetch("/api/team/invitations",{method:"POST",cache:"no-store",
        headers:{"content-type":"application/json"},body:JSON.stringify({action:"accept",code})});
      if(response.ok) {
        const channel=new BroadcastChannel("daxenvo-access");
        channel.postMessage("invitation-accepted");
        channel.close();
        location.replace("/espace");
        return;
      }
      setMessage(response.status===429 ? "Trop de tentatives. Réessayez plus tard."
        : response.status===503 ? "Service indisponible. Réessayez dans quelques instants."
        : "Invitation indisponible. Vérifiez le code et l’adresse du compte connecté.");
    } catch {setMessage("Connexion interrompue. Consultez votre espace avant de réessayer.");}
    finally {setBusy(false);}
  }
  return <form className="client-form" onSubmit={accept}>
    <label className="field">Code d’invitation<input name="code" type="password" autoComplete="off" required maxLength={64} pattern="[0-9a-f]{64}"/></label>
    <button className="btn primary" disabled={busy}>Accepter l’invitation</button>
    {message && <Notice error>{message}</Notice>}
  </form>;
}
