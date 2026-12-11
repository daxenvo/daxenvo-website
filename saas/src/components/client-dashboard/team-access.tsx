"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { Notice } from "@/components/notice";
import { roleLabels, type Role } from "@/lib/dashboard/model";
import { errorText, useWorkspaceApi } from "./actions";

type Collaborator = { user_id: string; email: string | null; role: Role };
export function TeamAccess({ rows }: { rows: Collaborator[] }) {
  const api = useWorkspaceApi();
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState({ message: "", error: false });
  async function submit(row: Collaborator, next: Role | null) {
    if (busy || row.role === next) return;
    const person = row.email || row.user_id;
    const question = next ? `Attribuer le rôle « ${roleLabels[next]} » à ${person} ?` : `Révoquer l’accès de ${person} à cette entreprise ?`;
    if (!window.confirm(question)) return;
    setBusy(true);
    try {
      await api("/api/team/access", "POST", { user: row.user_id, expectedRole: row.role, newRole: next });
      setFeedback({ message: next ? "Rôle modifié." : "Accès révoqué.", error: false });
    } catch (error) {
      setFeedback({ message: errorText(error), error: true });
    } finally {
      setBusy(false);
      router.refresh();
    }
  }
  return <section className="panel client-panel">
    <h2>Gestion des accès</h2>
    {rows.slice(0, 25).map(row => <form key={row.user_id + row.role} className="client-form" onSubmit={event => {
      event.preventDefault();
      const value = new FormData(event.currentTarget).get("role");
      if (typeof value === "string" && Object.hasOwn(roleLabels, value)) void submit(row, value as Role);
    }}>
      <label className="field">Rôle de {row.email || row.user_id}
        <select name="role" defaultValue={row.role}>
          {Object.entries(roleLabels).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
        </select>
      </label>
      <button className="btn primary" disabled={busy}>Enregistrer le rôle</button>
      <button className="btn secondary" type="button" disabled={busy} onClick={() => submit(row, null)}>Révoquer l’accès</button>
    </form>)}
    {rows.length > 25 && <a href={`/espace?vue=parametres&collaborateursApres=${rows[24].user_id}`}>Collaborateurs suivants</a>}
    {feedback.message && <Notice error={feedback.error}>{feedback.message}</Notice>}
  </section>;
}
