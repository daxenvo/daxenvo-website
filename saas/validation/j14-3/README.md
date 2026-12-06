# J14-3 — Parcours commercial local

Campagne du 6 décembre 2026 sur la base `08403c1f11db4ad4188d11001b96126c76ddc36e`.
Exécution depuis `saas/` avec Node 24, PostgreSQL 17.12 avec pgcrypto, PostgREST 14.1,
Next.js 16.4.6 et Chromium 143. Les variables PG_BIN (répertoire des binaires),
POSTGREST_BIN et PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH (exécutables) pointent vers
les outils locaux. Les ports 3248 à 3250 doivent être libres. Utiliser un espace
de test sans fichier .env privé.

```sh
npm run build -- --webpack
node validation/j14-3/run.mjs
node_modules/.bin/eslint validation/j14-3 --max-warnings=0
node validation/j14-rate-local.mjs --suite -c playwright.auth.config.ts dashboard.spec.ts booking-recovery.spec.ts --grep 'en attente|second onglet|mobile, chargement|après un refus|429 après' --output=test-results/j143 --trace off
```

## Périmètre et observations

Le parcours intégré lance un cluster jetable par le lanceur local existant.
Il applique les schémas métier 001 à 009, 011 et 012. La fenêtre opérateur 010,
le hook PostgREST et la lecture HMAC expérimentale sont exclus. Les plafonds
HTTP de 012 restent ceux de la migration dans le parcours intégré. Le lanceur
des cinq régressions historiques utilise ses plafonds de test relevés.

L'entrée fictive commence aux API prospects et demandes. Auth est simulé sur
boucle locale avec des JWT HS256 éphémères vérifiés par PostgREST. Le véritable
SDK SSR, les routes Next.js, les RLS et les écritures PostgreSQL sont exercés.
Le calendrier est intercepté localement et les autres destinations fetch externes
sont bloquées dans le serveur Next.js. Les navigateurs sont limités à l'origine locale.

| Assertion du parcours | Observation |
| --- | --- |
| Deux entreprises et trois sessions | Admin A, membre B, membre A également propriétaire B. Création dans chaque entreprise, refus croisés, changement d'entreprise et rejet 409 d'un contexte périmé. |
| Même devis Alpha | Nouvelle → en cours → gagnée. Deux transitions relues dans l'ordre en SQL. Le devis Beta reste nouveau. |
| Revue humaine | Budget absent, relance suspendue pour revue. Avertissement visible, saisie du budget par l'opérateur fictif, deux révisions J6 conservées et relance planifiée. |
| IA simulée | Budget et quota refusés avant appel. Une simulation, un rejeu reconnu et un conflit sur la même source. Une seule consommation simulée, bornée par la réservation. Révision relue via Next.js et affichée dans Chromium. |
| Relance | Réponse perdue après validation de la pause en base. Rejeu avec le même UUID, une seule écriture, refus du changement de sens de l'opération, reprise puis opposition persistante. |
| Rendez-vous | Proposition rejouée sans duplication. Après acceptation fictive, persistance refusée avec 429 et Retry-After 17. Nouvelle demande en attente, deux synchronisations, une création fournisseur simulée et un rendez-vous visible uniquement dans A. Relance suspendue. |
| Synthèse | Neuf indicateurs contrôlés à trois étapes. Relances planifiées 1 → 0 → 0, rendez-vous confirmés 0 → 1 → 1, demandes gagnées 0 → 0 → 1. |
| Accès directs et sortie | Lectures PostgREST des demandes et de l'historique IA limitées au tenant pour les deux comptes monoentreprise. Trois déconnexions, trois refus 401 et zéro session simulée restante. |

Le moteur IA utilise son transport de simulation et un adaptateur de test vers
les fonctions SQL du registre sous le rôle gateway du cluster jetable. La route
POST IA, sa connexion TLS hébergée et les intégrations entrantes externes ne sont
pas exercées. La revue humaine couvre l'avertissement et la correction manuelle
des données. Aucune approbation formelle supplémentaire n'est présumée.

## Résultats complémentaires

Build avec TypeScript et ESLint ciblé réussis. Cinq régressions Playwright réussies
avec Auth et REST simulés, dont quatre après remplacement du lanceur Chromium
incomplet. Elles couvrent le mobile, la propagation entre onglets, la réponse
tardive après bascule, la reprise par synchronisation dans le formulaire et
la reprise de la route de réservation compilée. Les essais intermédiaires ont
corrigé deux attentes du banc de test (ordre des refus et encodage du formulaire
de déconnexion). Aucun correctif applicatif nécessaire.
