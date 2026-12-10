import Link from "next/link";
import { AccessPanel } from "@/components/access-panel";
import { AcceptInvitation } from "@/components/client-dashboard/invitations";

export default function InvitationPage() {
  return <AccessPanel title="Rejoindre une entreprise">
    <p>Connectez-vous avec l’adresse qui a reçu l’invitation. Après connexion, revenez ici pour saisir votre code.</p>
    <Link href="/connexion">Se connecter</Link>
    <Link href="/inscription">Créer un compte</Link>
    <AcceptInvitation/>
  </AccessPanel>;
}
