"use client";

import { useState } from "react";
import { Notice } from "@/components/notice";
import { workspaceUrl } from "@/lib/dashboard/model";
import { choices, type Service, type Setting } from "@/lib/dashboard/services";
import type { Setup } from "@/lib/dashboard/setup";
import { useWorkspaceApi, errorText } from "./actions";

export function Activation({profile,rows,request}: {
  profile: Setup | null; rows: Setting[]; request?: string;
}) {
  const api = useWorkspaceApi();
  const [id,setId] = useState(request);
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState("");
  const bindings = Object.fromEntries(rows.filter(r=>r.selection!=="off").map(r=>[r.service,r.revision]));
  const names = Object.keys(choices) as Service[];
  const ready = profile?.timezone && names.every(name=>bindings[name]);
  async function activate() {
    if (!ready || busy || id) return;
    setBusy(true);
    setError("");
    try {
      const result = await api("/api/onboarding/activate","POST",{setup_revision:profile.revision,bindings});
      setId(result.request_id);
    } catch (e) {
      const message = e instanceof Error ? e.message : "";
      setError(message==="CONFIG_CHANGED" ? "Configuration modifiée. Rechargez la page."
        : message==="PROBE_FAILED" ? "Vérification simulée impossible. Réessayez."
        : errorText(e));
    } finally {
      setBusy(false);
    }
  }
  return <section className="panel client-panel">
    <h2>Activation locale</h2>
    <p>Simulation uniquement. Aucun paiement, envoi ou service réel.</p>
    <p>{profile?.timezone ? `${profile.city} · ${profile.sector} · ${profile.timezone}` : "Terminez les quatre étapes de configuration."}</p>
    <ul>{names.map((name,i)=>{
      const selection = rows.find(r=>r.service===name)?.selection;
      const options: Record<string,string> = choices[name];
      return <li key={name}>{["Calendrier","Source","Réponse"][i]} · {options[selection ?? ""] ?? "À configurer"}</li>;
    })}</ul>
    {error && <Notice error>{error}</Notice>}
    {id ? <>
      <Notice>Espace activé en local.</Notice>
      <a className="btn primary" href={workspaceUrl("demandes",{id})}>Voir la demande fictive</a>
    </> : <>
      <p>La vérification des trois services simulés précède la création d’un prospect et d’une demande fictifs.</p>
      <button className="btn primary" disabled={!ready || busy} onClick={activate}>
        {busy ? "Vérification…" : "Activer en local"}
      </button>
    </>}
  </section>;
}
