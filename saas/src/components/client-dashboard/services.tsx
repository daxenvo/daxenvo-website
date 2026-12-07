"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Notice } from "@/components/notice";
import { choices, type Setting, type Service } from "@/lib/dashboard/services";
import { useWorkspaceApi, errorText } from "./actions";

const labels = {calendar:"Calendrier", intake:"Demandes entrantes", reply:"Canal de réponse"};

function ServiceForm({service, initial}: {service: Service; initial?: Setting}) {
  const api = useWorkspaceApi();
  const router = useRouter();
  const [saved,setSaved] = useState(initial);
  const [selection,setSelection] = useState(initial?.selection ?? "off");
  const [busy,setBusy] = useState(false);
  const [verified,setVerified] = useState(false);
  const [error,setError] = useState("");
  const changed = selection !== (saved?.selection ?? "off");
  async function run(action: "save" | "verify") {
    if (busy) return;
    setBusy(true);
    setVerified(false);
    setError("");
    try {
      const result = await api("/api/onboarding/services","POST",{
        service, action, revision:saved?.revision ?? null, ...(action==="save" ? {selection} : {}),
      });
      setSaved(result);
      if (action === "save") router.refresh();
      setVerified(action === "verify");
    } catch (e) {
      const code = e instanceof Error ? e.message : "";
      setError(code === "STALE_SERVICE" ? "Configuration modifiée. Rechargez la page."
        : code === "PROBE_FAILED" ? "Vérification impossible. Configuration conservée. Réessayez."
        : errorText(e));
    } finally {
      setBusy(false);
    }
  }
  return <fieldset disabled={busy}>
    <legend>{labels[service]}</legend>
    <label className="field">Service · {labels[service]}
      <select value={selection} onChange={e=>{setSelection(e.target.value);setVerified(false);setError("");}}>
        <option value="off">Désactivé</option>
        {Object.entries(choices[service]).map(([value,label])=><option key={value} value={value}>{label}</option>)}
      </select>
    </label>
    <div className="client-links">
      <button className="btn secondary" type="button" disabled={!changed} onClick={()=>run("save")}>Enregistrer</button>
      <button className="btn primary" type="button" disabled={changed || selection==="off"} onClick={()=>run("verify")}>Vérifier</button>
    </div>
    {error ? <Notice error>{error}</Notice> : <p role="status">{busy ? "Traitement en cours…"
      : changed ? "Modification non enregistrée" : selection==="off" ? "Non configuré"
      : verified ? "Vérification simulée réussie" : "Configuration enregistrée · À vérifier"}</p>}
  </fieldset>;
}

export function Services({rows}: {rows: Setting[]}) {
  return <section className="panel client-panel">
    <h2>Services · Simulation locale</h2>
    <p>Aucune connexion réelle, réservation ou expédition. Les choix sont conservés. Vérifiez à nouveau après chaque reprise.</p>
    <div className="client-form">
      {(Object.keys(labels) as Service[]).map(service=>
        <ServiceForm key={service} service={service} initial={rows.find(r=>r.service===service)} />)}
    </div>
  </section>;
}
