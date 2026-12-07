import Link from "next/link";
import { AccessPanel } from "@/components/access-panel";
import { Notice } from "@/components/notice";

export const dynamic = "force-dynamic";
export const metadata = { title: "Inscription" };

export default async function Registration({
  searchParams,
}: {
  searchParams: Promise<{ etape?: string; erreur?: string }>;
}) {
  const { etape, erreur } = await searchParams;
  const verify = etape === "code";
  return (
    <AccessPanel title={verify ? "Vérifiez votre adresse e-mail" : "Créer votre compte"}>
      {erreur && <Notice error>{erreur === "service"
        ? "Service indisponible. Réessayez dans quelques instants."
        : verify ? "Code incorrect ou expiré. Vérifiez aussi votre adresse."
        : "Vérifiez votre adresse et choisissez un mot de passe de 12 caractères minimum, 72 octets maximum."}</Notice>}
      {verify && <p>Si votre inscription est possible, un code vous sera envoyé. Si vous avez déjà un compte, connectez-vous.</p>}
      <form action={verify ? "/auth/verification" : "/auth/inscription"} method="post">
        <label className="field"><span>Adresse e-mail</span>
          <input type="email" name="email" autoComplete="username" required maxLength={254} />
        </label>
        {verify ? <label className="field"><span>Code reçu par e-mail</span>
          <input name="code" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6,10}" required />
        </label> : <label className="field"><span>Mot de passe (12 caractères minimum, 72 octets maximum)</span>
          <input type="password" name="password" autoComplete="new-password" minLength={12} maxLength={72} required />
        </label>}
        <button className="btn primary">{verify ? "Vérifier mon adresse" : "Recevoir mon code"}</button>
      </form>
      {verify && <Link href="/inscription">Recommencer l’inscription</Link>}
      <Link href="/connexion">Se connecter</Link>
    </AccessPanel>
  );
}
