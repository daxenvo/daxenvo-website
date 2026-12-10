"use client";

import { useRouter } from "next/navigation";
import { useRef, useState, type FormEvent } from "react";
import type { Setup } from "@/lib/dashboard/setup";
import { Notice } from "@/components/notice";
import { errorText, useWorkspaceApi } from "./actions";

const titles = ["Entreprise", "Activité", "Qualification", "Disponibilités"];
const days = ["Lundi", "Mardi", "Mercredi", "Jeudi", "Vendredi", "Samedi", "Dimanche"];

function resume(data: Setup | null) {
  if (!data) return 0;
  if (!data.sector) return 1;
  if (!data.urgent_days) return 2;
  return data.timezone ? 4 : 3;
}

export function SetupWizard({ initial, zones }: { initial: Setup | null; zones: string[] }) {
  const api = useWorkspaceApi();
  const router = useRouter();
  const [saved, setSaved] = useState(initial);
  const [step, setStep] = useState(resume(initial));
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [success, setSuccess] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  function move(to: number, done = false) {
    setStep(to);
    setError("");
    setSuccess(done);
    requestAnimationFrame(() => heading.current?.focus());
  }
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const form = new FormData(event.currentTarget);
    const fields: Record<string, unknown> = Object.fromEntries(form);
    if (step === 2) {
      fields.custom_rules = form.has("custom_rules");
      fields.review_all = form.has("review_all");
      fields.minimum_budget = Number(fields.minimum_budget);
      fields.urgent_days = Number(fields.urgent_days);
    }
    if (step === 3) {
      fields.weekdays = form.getAll("weekdays").map(Number);
      if (!form.has("weekdays") || String(fields.opens) >= String(fields.closes)) {
        setError("Sélectionnez au moins un jour et une fin après le début.");
        return;
      }
    }
    setBusy(true);
    setError("");
    setSuccess(false);
    try {
      const next: Setup = await api("/api/onboarding", "PATCH", {
        revision: saved?.revision ?? 0, fields,
      });
      setSaved(next);
      router.refresh();
      move(step + 1, true);
    } catch (e) {
      setError(e instanceof Error && e.message === "STALE_SETUP"
        ? "Cette configuration a changé. Rechargez la page pour retrouver la dernière sauvegarde."
        : errorText(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="panel client-panel" aria-labelledby="setup-title">
      <h2 id="setup-title" ref={heading} tabIndex={-1}>
        {step === 4 ? "Configuration enregistrée" : `Étape ${step + 1} sur 4 · ${titles[step]}`}
      </h2>
      {success && <Notice>Étape enregistrée.</Notice>}
      {error && <Notice error>{error}</Notice>}
      {step === 4 && saved ? <>
        <p>{saved.city} · {saved.sector} — {saved.services}</p>
        <p>Budget minimum · {saved.minimum_budget} € · Urgence sous {saved.urgent_days} j</p>
        <p>{saved.weekdays?.map(n => days[n - 1]).join(", ")} · {saved.opens} – {saved.closes} ({saved.timezone})</p>
        <p>Qualification · {saved.custom_rules ? "Critères de l’entreprise" : "Règles standard J6"}{saved.custom_rules && saved.review_all && " · Revue humaine systématique"}</p>
        <button className="btn secondary" onClick={() => move(1)}>Modifier les prestations</button>
        <button className="btn secondary" onClick={() => move(2)}>Modifier les critères commerciaux</button>
        <button className="btn secondary" onClick={() => move(0)}>Modifier la configuration</button>
      </> : <form key={step} className="client-form" onSubmit={submit}>
        <p>Chaque étape enregistrée est conservée. Revenez dans Paramètres pour reprendre.</p>
        {step === 0 && <label className="field">Ville de l’entreprise
          <input name="city" autoComplete="address-level2" defaultValue={saved?.city} required minLength={2} maxLength={100} />
        </label>}
        {step === 1 && <>
          <label className="field">Secteur d’activité
            <input name="sector" defaultValue={saved?.sector ?? ""} required minLength={2} maxLength={100} />
          </label>
          <label className="field">Prestations proposées, séparées par des virgules
            <input name="services" defaultValue={saved?.services ?? ""} required minLength={2} maxLength={500} />
          </label>
        </>}
        {step === 2 && <>
          <label><input type="checkbox" name="custom_rules" defaultChecked={saved?.custom_rules} /> Appliquer les critères de l’entreprise aux nouvelles qualifications J6</label>
          <p>Une prestation hors catalogue ou un budget déclaré inférieur au minimum demande une clarification. Le seuil urgent s’applique aux délais exprimés en jours.</p>
          <label><input type="checkbox" name="review_all" defaultChecked={saved?.review_all} /> Exiger une revue humaine pour chaque qualification personnalisée</label>
          <label className="field">Budget minimum en euros (0 si aucun)
            <input name="minimum_budget" type="number" min={0} max={1000000000} required defaultValue={saved?.minimum_budget ?? ""} />
          </label>
          <label className="field">Délai considéré comme urgent, en jours
            <input name="urgent_days" type="number" min={1} max={365} required defaultValue={saved?.urgent_days ?? ""} />
          </label>
        </>}
        {step === 3 && <>
          <label className="field">Fuseau horaire
            <select name="timezone" required defaultValue={saved?.timezone ?? ""}>
              <option value="">Choisir un fuseau</option>
              {zones.map(zone => <option key={zone}>{zone}</option>)}
            </select>
          </label>
          <fieldset><legend>Jours disponibles</legend>
            {days.map((day, i) => <label key={day}>
              <input type="checkbox" name="weekdays" value={i + 1} defaultChecked={saved?.weekdays?.includes(i+1)} /> {day}
            </label>)}
          </fieldset>
          <label className="field">Début de disponibilité
            <input type="time" name="opens" required defaultValue={saved?.opens ?? ""} />
          </label>
          <label className="field">Fin de disponibilité
            <input type="time" name="closes" required defaultValue={saved?.closes ?? ""} />
          </label>
        </>}
        <div className="client-links">
          {step > 0 && <button type="button" className="btn secondary" disabled={busy} onClick={() => move(step-1)}>Retour</button>}
          <button type="submit" className="btn primary" disabled={busy}>
            {busy ? "Enregistrement…" : step === 3 ? "Enregistrer et terminer" : "Enregistrer et continuer"}
          </button>
        </div>
      </form>}
      <p>Les horaires sont enregistrés pour la configuration du calendrier.</p>
    </section>
  );
}
