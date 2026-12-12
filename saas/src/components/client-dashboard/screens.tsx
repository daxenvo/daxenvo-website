import Link from "next/link";
import { Assignment } from "./assignment";
import { TeamAccess } from "./team-access";
import { Invitations } from "./invitations";
import { Activation } from "./activation";
import { Services } from "./services";
import { localServices } from "@/lib/dashboard/service-check";
import { SetupWizard } from "./setup";
import { signedActivity } from "@/lib/dashboard/activity";
import { z } from "zod";
import { Notice } from "@/components/notice";
import { statusLabels } from "@/lib/domain/models";
import { prospects } from "@/lib/business/prospects";
import { quoteRequests } from "@/lib/business/quote-requests";
import type { createSupabaseServerClient } from "@/lib/supabase/server";
import {
  activitySchema,
  dateLabel,
  label,
  listSchema,
  metricsSchema,
  prospectSchema,
  requestSchema,
  sections,
  settingsSchema,
  workspaceUrl,
  type Role,
  type Section,
} from "@/lib/dashboard/model";
import { PolicyEditor, ProspectEditor, RequestEditor } from "./editors";
import { Automation, Bookings, Qualifications } from "./workflows";

type Client = Awaited<ReturnType<typeof createSupabaseServerClient>>;
const querySchema = z.object({
  responsable: z.union([z.uuid(), z.literal("none"), z.literal("")]).default(""),
  collaborateursApres: z.uuid().optional(),
  vue: z
    .enum(Object.keys(sections) as [Section, ...Section[]])
    .default("synthese"),
  q: z.string().max(160).default(""),
  filtre: z.string().max(160).default(""),
  apres: z.string().max(64).default(""),
  lie: z.uuid().optional(),
  id: z.uuid().optional(),
  onglet: z
    .enum(["fiche", "qualification", "relances", "reservation"])
    .default("fiche"),
});
type Query = z.infer<typeof querySchema>;
const listViews = ["prospects", "demandes", "relances", "rendez-vous"];
const filters: Record<string, Record<string, string>> = {
  demandes: { ...statusLabels, attention: "Revue humaine" },
  relances: Object.fromEntries(
    [
      "pending",
      "scheduled",
      "prepared",
      "sent",
      "cancelled",
      "error",
      "manual",
      "done",
      "attention",
    ].map((k) => [k, k === "attention" ? "Intervention nécessaire" : label(k)]),
  ),
  "rendez-vous": Object.fromEntries(
    ["manual", "proposed", "pending", "confirmed", "cancelled", "error"].map(
      (k) => [k, label(k)],
    ),
  ),
};
function relatedLinks(id: string, prospect = false) {
  return (
    <nav aria-label="Activité associée" className="client-links">
      {prospect && (
        <a
          className="btn secondary"
          href={workspaceUrl("demandes", { lie: id })}
        >
          Demandes associées
        </a>
      )}
      <a className="btn secondary" href={workspaceUrl("relances", { lie: id })}>
        Relances associées
      </a>
      <a
        className="btn secondary"
        href={workspaceUrl("rendez-vous", { lie: id })}
      >
        Rendez-vous associés
      </a>
    </nav>
  );
}
async function read(client: Client, tenant: string, panel: string, q?: Query) {
  const directory = assignmentsEnabled() && ["prospects", "demandes"].includes(panel);
  const result = await client.rpc(directory ? "case_directory" : "client_dashboard", {
    ...(directory ? { manager: q?.responsable ?? "" } : {}),
    tenant,
    panel,
    term: q?.q ?? "",
    facet: q?.filtre ?? "",
    cursor_key: q?.apres ?? "",
    related: q?.lie ?? null,
  });
  if (result.error) throw Error(result.error.code);
  return result.data;
}
function Activity({ data }: { data: z.infer<typeof activitySchema> }) {
  return (
    <section className="panel client-panel">
      <h2>Activité commerciale récente</h2>
      {!data.length && <p>Aucune activité enregistrée.</p>}
      {data.map((e) => (
        <a
          className="client-row"
          key={e.kind + e.key}
          href={workspaceUrl("demandes", {
            id: e.request_id,
            onglet: (
              {
                qualification: "qualification",
                relance: "relances",
                evenement: "relances",
                "rendez-vous": "reservation",
              } as Record<string, string>
            )[e.kind],
          })}
        >
          <span>
            <strong>{e.title}</strong>
            <small>
              {label(e.kind)}
              {e.detail
                ? " · " + e.detail.split(">").map(label).join(" → ")
                : ""}
            </small>
          </span>
          <time>{dateLabel(e.stamp)}</time>
        </a>
      ))}
    </section>
  );
}
async function activity(client: Client, actor: string, tenant: string) {
  if (process.env.LOCAL_SIGNED_ACTIVITY !== "1")
    return activitySchema.parse(await read(client, tenant, "activite"));
  const result = await signedActivity(client, actor, tenant);
  if (result.error) throw Error(result.error.code);
  return activitySchema.parse(result.data);
}

async function Overview({
  actor,
  client,
  tenant,
}: {
  actor: string;
  client: Client;
  tenant: string;
}) {
  const [metrics, events] = await Promise.allSettled([
    read(client, tenant, "synthese").then((v) => metricsSchema.parse(v)),
    activity(client, actor, tenant),
  ]);
  const cards: Array<[keyof z.infer<typeof metricsSchema>, string]> = [
    ["prospects", "Prospects"],
    ["new", "Nouvelles demandes"],
    ["open", "À traiter · nouvelles ou à qualifier"],
    ["priority", "Priorité élevée · demandes ouvertes"],
    ["scheduled", "Relances planifiées"],
    ["attention", "Relances nécessitant une intervention"],
    ["confirmed", "Rendez-vous fournisseur confirmés à venir"],
    ["won", "Demandes gagnées"],
    ["lost", "Demandes perdues"],
  ];
  return (
    <>
      {metrics.status === "fulfilled" ? (
        <div className="stats-grid">
          {cards.map(([key, title]) => (
            <article className="stat-card" key={key}>
              <p className="stat-label">{title}</p>
              <strong className="stat-value">{metrics.value[key]}</strong>
            </article>
          ))}
        </div>
      ) : (
        <Notice error>Indicateurs indisponibles.</Notice>
      )}
      <div className="client-links">
        <a
          className="btn secondary"
          href={workspaceUrl("relances", { filtre: "attention" })}
        >
          Relances à examiner
        </a>
        <a
          className="btn secondary"
          href={workspaceUrl("demandes", { filtre: "attention" })}
        >
          Qualifications à vérifier
        </a>
      </div>
      {events.status === "fulfilled" ? (
        <Activity data={events.value} />
      ) : (
        <Notice error>Activité indisponible.</Notice>
      )}
    </>
  );
}
function assignmentsEnabled() {
  return process.env.SUPABASE_URL === "http://127.0.0.1:3249" && !!process.env.DAXENVO_INVITATION_ADMISSION;
}
type People = Record<string, string>;
async function collaborators(client: Client, tenant: string): Promise<People> {
  const { data, error } = await client.rpc("assignment_people", { tenant })
    .setHeader("x-invitation-admission", process.env.DAXENVO_INVITATION_ADMISSION!);
  if (error) throw Error(error.code);
  return z.record(z.uuid(), z.string()).parse(data);
}
function person(people: People, id: string | null) {
  return id ? people[id] ?? "Ancien collaborateur · " + id : "Sans responsable";
}
async function responsibility(client: Client, tenant: string, q: Query, role: Role) {
  const people = await collaborators(client, tenant);
  const {data, error} = await client.from("assignment_history")
    .select("revision,actor,previous_user,next_user,changed_at")
    .eq("company_id", tenant).eq("kind", q.vue).eq("record_id", q.id!)
    .order("revision", {ascending:false}).limit(25);
  if (error) throw Error(error.code);
  const latest = data[0];
  return <section className="panel client-panel">
    <h2>Attribution du dossier</h2>
    <p>{person(people, latest?.next_user)}</p>
    {role !== "member" && <Assignment panel={q.vue} dossier={q.id!} people={people}
      current={latest?.next_user ?? ""} revision={latest?.revision ?? 0} />}
    <details>
      <summary>Historique des attributions · 25 derniers changements</summary>
      {!latest && <p>Aucune attribution enregistrée.</p>}
      {data.map(event => <p key={event.revision}>{dateLabel(event.changed_at)} · {event.actor ? person(people,event.actor) : "Système"}
        {" · "}{person(people,event.previous_user)} → {person(people,event.next_user)}</p>)}
    </details>
  </section>;
}
function Directory({
  people,
  q,
  data,
}: {
  q: Query;
  people?: People;
  data: z.infer<typeof listSchema>;
}) {
  return (
    <>
      {q.vue === "prospects" && (
        <details className="panel client-panel">
          <summary>Ajouter un prospect</summary>
          <ProspectEditor />
        </details>
      )}
      <section className="panel client-panel">
        <form className="client-filters" method="get" action="/espace">
          <input type="hidden" name="vue" value={q.vue} />
          {q.lie && <input type="hidden" name="lie" value={q.lie} />}
          <label className="field">
            <span>Recherche</span>
            <input
              name="q"
              maxLength={160}
              defaultValue={q.q}
              placeholder={
                q.vue === "prospects" ? "Nom ou ville" : "Objet ou libellé"
              }
            />
          </label>
          <label className="field">
            <span>{q.vue === "prospects" ? "Secteur" : "Filtre"}</span>
            {q.vue === "prospects" ? (
              <input name="filtre" maxLength={160} defaultValue={q.filtre} />
            ) : (
              <select name="filtre" defaultValue={q.filtre}>
                <option value="">Tous</option>
                {Object.entries(filters[q.vue] ?? {}).map(([v, t]) => (
                  <option key={v} value={v}>
                    {t}
                  </option>
                ))}
              </select>
            )}
          </label>
          {people && <label className="field">Responsable
            <select name="responsable" defaultValue={q.responsable}>
              <option value="">Tous les dossiers</option>
              <option value="none">Sans responsable</option>
              {Object.entries(people).map(([id,name]) => <option key={id} value={id}>{name}</option>)}
            </select>
          </label>}
          <button className="btn secondary">Appliquer</button>
        </form>
        {q.lie && (
          <p>
            Vue limitée à la fiche sélectionnée.{" "}
            <a href={workspaceUrl(q.vue)}>Afficher tout</a>
          </p>
        )}
        {!data.length && <p>Aucun résultat pour cette sélection.</p>}
        {data.slice(0, 25).map((row) => {
          const dest =
            q.vue === "prospects"
              ? workspaceUrl("prospects", { id: row.id })
              : workspaceUrl("demandes", {
                  id: row.request_id ?? row.id,
                  onglet:
                    q.vue === "relances"
                      ? "relances"
                      : q.vue === "rendez-vous" && row.state !== "manual"
                        ? "reservation"
                        : "fiche",
                });
          return (
            <a className="client-row" key={row.key} href={dest}>
              <span>
                <strong>{row.title}</strong>
                <small>
                  {row.detail}
                  {people && " · " + person(people, row.responsible ?? null)}
                  {row.priority ? " · Priorité " + label(row.priority) : ""}
                  {row.reason ? " · " + label(row.reason) : ""}
                </small>
              </span>
              <span className="client-meta">
                <b className={"badge status-" + row.state}>
                  {q.vue === "prospects" ? row.state : label(row.state)}
                </b>
                {row.stamp && <small>{dateLabel(row.stamp)}</small>}
              </span>
            </a>
          );
        })}
        <nav className="client-links" aria-label="Pagination">
          {q.apres && (
            <a
              href={workspaceUrl(q.vue, {
                q: q.q,
                filtre: q.filtre,
                responsable: q.responsable,
                lie: q.lie,
              })}
            >
              Première page
            </a>
          )}
          {data.length > 25 && (
            <a
              className="btn secondary"
              href={workspaceUrl(q.vue, {
                q: q.q,
                filtre: q.filtre,
                responsable: q.responsable,
                lie: q.lie,
                apres: data[24].key,
              })}
            >
              Page suivante
            </a>
          )}
        </nav>
      </section>
    </>
  );
}
async function detail(client: Client, tenant: string, q: Query, role: Role) {
  const isProspect = q.vue === "prospects";
  const resource = isProspect ? prospects : quoteRequests;
  const row = await client
    .from(resource.table)
    .select(resource.columns)
    .eq("company_id", tenant)
    .eq("id", q.id!)
    .maybeSingle();
  if (row.error) throw Error(row.error.code);
  if (!row.data)
    return <Notice error>Fiche introuvable dans l’entreprise active.</Notice>;
  const assignment = assignmentsEnabled() ? await responsibility(client, tenant, q, role) : null;
  if (isProspect) {
    const p = prospectSchema.parse(row.data);
    return (
      <>
        <section className="panel client-panel">
          <h2>{p.name}</h2>
          <p>
            {p.sector} · {p.city}
          </p>
          <p>
            {p.email || "E-mail non renseigné"} ·{" "}
            {p.phone || "Téléphone non renseigné"}
          </p>
          {relatedLinks(p.id, true)}
          <details>
            <summary>Modifier le prospect</summary>
            <ProspectEditor key={JSON.stringify(p)} record={p} />
          </details>
        </section>
        {assignment}
        <details className="panel client-panel">
          <summary>Créer une demande pour ce prospect</summary>
          <RequestEditor prospect={p.id} />
        </details>
      </>
    );
  }
  const r = requestSchema.parse(row.data);
  const tabs = {
    fiche: "Fiche",
    qualification: "Qualifications",
    relances: "Suivi des relances",
    reservation: "Réservations",
  };
  return (
    <>
      {assignment}
      <div>
        <h2>{r.title}</h2>
        <p>
          {label(r.status)} ·{" "}
          <a
            className="client-link"
            href={workspaceUrl("prospects", { id: r.prospect_id })}
          >
            Ouvrir le prospect
          </a>
        </p>
      </div>
      <nav className="client-tabs" aria-label="Rubriques de la demande">
        {Object.entries(tabs).map(([k, v]) => (
          <a
            aria-current={k === q.onglet ? "page" : undefined}
            key={k}
            href={workspaceUrl("demandes", { id: r.id, onglet: k })}
          >
            {v}
          </a>
        ))}
      </nav>
      {q.onglet === "qualification" ? (
        <Qualifications id={r.id} />
      ) : q.onglet === "relances" ? (
        <Automation id={r.id} role={role} />
      ) : q.onglet === "reservation" ? (
        <Bookings id={r.id} role={role} />
      ) : (
        <section className="panel client-panel">
          <h3>Projet</h3>
          <p>{r.description}</p>
          <p>Travaux · {r.project_type || "Non renseignés"}</p>
          <p>Ville · {r.city || "Non renseignée"}</p>
          <p>
            Budget ·{" "}
            {r.budget > 0
              ? r.budget.toLocaleString("fr-FR") + " €"
              : "Non renseigné"}
          </p>
          <p>Délai · {r.requested_timeline || "Non renseigné"}</p>
          {relatedLinks(r.id)}
          <details>
            <summary>Modifier la demande</summary>
            <RequestEditor
              record={r}
              prospect={r.prospect_id}
              key={JSON.stringify(r)}
            />
          </details>
        </section>
      )}
    </>
  );
}
export async function Screens({
  actor,
  client,
  tenant,
  role,
  params,
  email,
}: {
  actor: string;
  client: Client;
  tenant: string;
  role: Role;
  params: Record<string, string | string[] | undefined>;
  email: string;
}) {
  const parsed = querySchema.safeParse(params);
  if (!parsed.success)
    return (
      <Notice error>Les paramètres de consultation sont invalides.</Notice>
    );
  const q = parsed.data;
  async function renderScreen() {
    if (q.id && ["prospects", "demandes"].includes(q.vue))
      return await detail(client, tenant, q, role);
    if (q.vue === "synthese") return await Overview({ actor, client, tenant });
    if (listViews.includes(q.vue))
      return (
        <Directory
          people={assignmentsEnabled() && ["prospects","demandes"].includes(q.vue) ? await collaborators(client, tenant) : undefined}
          q={q}
          data={listSchema.parse(await read(client, tenant, q.vue, q))}
        />
      );
    if (q.vue === "activite")
      return (
        <>
          <Activity
            data={await activity(client, actor, tenant)}
          />
          <section className="panel client-panel">
            <h2>Conversations</h2>
            <p>La messagerie sera disponible ultérieurement.</p>
            <p>
              Les changements de statut sont enregistrés depuis l’installation
              du tableau de bord.
            </p>
          </section>
        </>
      );
    const proof = process.env.DAXENVO_INVITATION_ADMISSION;
    const roster = role === "owner" && proof && process.env.SUPABASE_URL === "http://127.0.0.1:3249"
      ? await client.rpc("team_roster", { tenant, after_user: q.collaborateursApres ?? null }).setHeader("x-invitation-admission", proof)
      : null;
    const invitations = role === "owner" && process.env.DAXENVO_LOCAL_MAILBOX
      ? await client.from("team_invitations").select("id,recipient,state,expires_at").eq("company_id",tenant)
        .eq("state","pending").gt("expires_at",new Date().toISOString()).order("issued_at",{ascending:false})
      : null;
    const services = role === "owner" && localServices()
      ? await client.from("setup_services").select("service,selection,revision").eq("company_id",tenant)
      : null;
    const setup = role === "owner"
      ? await client.from("company_setup").select().eq("company_id", tenant).maybeSingle()
      : null;
    const activation = services && process.env.LOCAL_ACTIVATION_TOKEN
      ? await client.from("local_activation").select("request_id").eq("company_id",tenant).maybeSingle()
      : null;
    const s = settingsSchema.parse(await read(client, tenant, "parametres"));
    return (
      <>
        {setup && (setup.error
          ? <Notice error>Impossible de charger votre configuration. Rechargez la page.</Notice>
          : <SetupWizard initial={setup.data} zones={["UTC", ...Intl.supportedValuesOf("timeZone")]} />)}
        {services && (services.error
          ? <Notice error>Impossible de charger les services. Rechargez la page.</Notice>
          : <Services rows={services.data ?? []} />)}
        {activation && (activation.error || setup?.error || services?.error
          ? <Notice error>État de l’activation indisponible.</Notice>
          : <Activation profile={setup?.data} rows={services?.data ?? []} request={activation.data?.request_id} />)}
        <section className="panel client-panel">
          <h2>Profil et collaborateurs</h2>
          <p>{email}</p>
          <p>
            <Link href="/invitation">Accepter une invitation reçue</Link>
          </p>
        </section>
        {roster && (roster.error ? <Notice error>Lecture des accès indisponible.</Notice> : <TeamAccess rows={roster.data} />)}
        {invitations && (invitations.error
          ? <Notice error>Lecture des invitations indisponible.</Notice>
          : <Invitations rows={invitations.data ?? []}/> )}
        <section className="panel client-panel">
          <h2>Calendrier</h2>
          <p>
            {s.calendar
              ? "Configuration enregistrée en base"
              : "Aucun calendrier provisionné"}
          </p>
          <p>Provisionnement par un opérateur. Synchronisation à la demande.</p>
        </section>
        <section className="panel client-panel">
          <h2>Paramètres des relances</h2>
          {s.policy ? (
            <p>
              Délai standard · {s.policy.delay_hours} h · Prioritaire ·{" "}
              {s.policy.urgent_hours} h · Maximum · {s.policy.max_attempts} ·
              Lot · {s.policy.batch_size}
            </p>
          ) : (
            <p>Aucune politique de relance configurée.</p>
          )}
          {role !== "member" && (
            <details>
              <summary>Configurer les relances</summary>
              <PolicyEditor policy={s.policy} />
            </details>
          )}
        </section>
      </>
    );
  }
  return renderScreen().catch((e) => (
    <Notice error>
      {e instanceof Error && e.message === "42501"
        ? "Accès refusé pour cette entreprise."
        : "Données indisponibles. Rechargez la page pour réessayer."}
    </Notice>
  ));
}
