"use client";
import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { Notice } from "@/components/notice";
import { useWorkspaceApi, errorText } from "./actions";

export function Assignment({ panel, dossier, people, revision, current }: {
  panel: string; dossier: string; people: Record<string,string>; revision: number; current: string;
}) {
  const api = useWorkspaceApi();
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState({ message: "", error: false });
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const assignee = String(new FormData(event.currentTarget).get("responsable") ?? "");
    if (busy || assignee === current) return;
    setBusy(true);
    try {
      await api("/api/team/assignments", "POST", { panel, dossier, assignee: assignee || null, expected: revision });
      setFeedback({ message: "Attribution enregistrée.", error: false });
    } catch (error) {
      const conflict = error instanceof Error && error.message === "ASSIGNMENT_CHANGED";
      setFeedback({ message: conflict ? "L’attribution a changé. Vérifiez le responsable actuel." : errorText(error), error: true });
    } finally {
      router.refresh();
      setBusy(false);
    }
  }
  return <>
    <form key={revision} className="client-form" onSubmit={submit}>
      <label className="field">Responsable du dossier
        <select name="responsable" defaultValue={current}>
          <option value="">Sans responsable</option>
          {Object.entries(people).map(([id,name]) => <option key={id} value={id}>{name}</option>)}
        </select>
      </label>
      <button className="btn primary" disabled={busy}>Enregistrer l’attribution</button>
    </form>
    {feedback.message && <Notice error={feedback.error}>{feedback.message}</Notice>}
  </>;
}
