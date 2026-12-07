# J15-1 • Inscription autonome

Depuis saas, lancer `node_modules/.bin/next build --webpack` puis
`node validation/j15/run.mjs` avec les binaires locaux du banc J14.
Le cluster jetable utilise 001–009 (dont 003b/c), 011–013.
010 concerne la fenêtre opérateur IA et reste exclue.
Next.js et PostgREST sont natifs. Le serveur Auth local simule la livraison
et la vérification du code puis signe des JWT de test. Aucun e-mail sortant.
Les formulaires sont testés par HTTP avec cookies, sans navigateur graphique.

Contrôles bloquants vérifiés localement :
- Inscription répétée, code erroné puis valide, session SSR, refus anonyme et origine étrangère.
- Refus SQL avant confirmation et pour un membre préexistant. Aucun rôle choisi par le client.
- Échec injecté sur l’adhésion, zéro entreprise, adhésion ou reçu après rollback.
- Deux connexions, attente advisory observée dans pg_stat_activity, puis rejeu et un seul propriétaire par espace.
- Deux espaces indépendants, paramètres affichés, lectures et mises à jour croisées bloquées par RLS.
- Limite atteinte, 429 répété sans transmission supplémentaire à Auth.

Quota de création : une initialisation par identité, même après retrait de l’adhésion.
Le nom commercial ne constitue pas une identité unique. Une nouvelle soumission
ne renomme jamais une entreprise. Les protections HTTP reprennent les limites
login et account de 012. Les accès directs à Auth nécessitent aussi les limites
du fournisseur. Aucun droit IA ou fournisseur n’est accordé par cette migration.

Avant tout essai hébergé, vérifier les droits de lecture des colonnes auth.users
pour le rôle dédié, la confirmation obligatoire des e-mails, le modèle Supabase
Confirm signup avec {{ .Token }} et les quotas Auth. Vérifier le code signup
sur le vrai service, y compris expiration et renvoi. Ces réglages et la migration
013 ne sont pas appliqués à distance. La cible provisoire est la vue Paramètres.
