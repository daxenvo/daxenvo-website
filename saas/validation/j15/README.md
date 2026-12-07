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

## J15-2 • Configuration initiale

Après le build, lancer `node validation/j15/run.mjs --setup` avec
PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH pointant vers Chromium. Ce mode utilise
la migration additive 014 sur un cluster jetable, sans hook. Auth simulée,
serveur Next.js compilé, Chromium 143, PostgREST et PostgreSQL locaux.
Le scénario s’appuie sur les entreprises et propriétaires fictifs précréés.

Résultats observés :
- Saisie à 1280 puis 390 px, reprise aux étapes 2 et 3 après rechargement,
  synthèse finale relue et égalité de tous les champs en SQL à la révision 4.
- Sept entrées invalides refusées, contexte obsolète refusé en 409.
- Admin et membre sans assistant, écriture API interdite (403), aucune ligne
  accessible sous leur identité SQL. Chaque propriétaire voit une seule ligne,
  zéro modification croisée dans les deux sens.
- Deux sauvegardes sur la même révision donnent 200 et 409. Une seule révision
  supplémentaire, horaires préservés et entreprise B inchangée.

Le nom provient de companies. Les étapes validées sont conservées, les champs
non enregistrés restent dans le formulaire. Une plage horaire locale commune
aux jours sélectionnés, sans conversion UTC. Les seuils et horaires enregistrés
ne déclenchent aucune action commerciale. Aucun test hébergé.

## J15-3 • Services simulés

Après compilation, lancer `node validation/j15/run.mjs --services` avec
PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH. Même banc isolé avec 015.
L’écran et la route exigent DAXENVO_LOCAL_SERVICES=simulation et l’URL
Supabase locale exacte du banc. Seules les sélections et révisions sont
persistées. Une vérification est ponctuelle et doit être renouvelée à la reprise.

- Chromium (1280 puis 390 px) : enregistrement et vérification des trois
  services, reprise après rechargement, panne simulée puis nouvelle vérification.
- Adaptateur Calendly avec transport GET exclusivement sur boucle locale,
  contrôle du type, du propriétaire et des créneaux. Contrat de création
  de devis appliqué à un exemple de formulaire sans insertion. Disponibilité
  simulée du canal e-mail sans message ni modification des préférences client.
- Réponse d’une autre entreprise refusée, aucun identifiant fournisseur
  renvoyé. Owner uniquement, rôles admin/member refusés, RLS A/B, origine
  étrangère, entrées hors contrat et ancienne révision refusées.
- Deux désactivations simultanées : 200/409. Limite write abaissée uniquement
  dans le cluster jetable, 429 avec Retry-After sans requête supplémentaire
  au simulateur. Aucun test de fournisseur distant ni activation opérationnelle.

## J15-4 • Activation de découverte

Après compilation, `node validation/j15/run.mjs --activation` avec Chromium
local. Le banc installe activation.local.sql uniquement sur le cluster jetable.
Le serveur reçoit une valeur aléatoire éphémère, dont seul le condensat est
placé dans la fonction locale. Aucune migration hébergée. La preuve d’activation
est conservée même si la demande est ensuite retirée, sans la recréer au rejeu.

Résultats locaux sur deux entreprises fictives, Auth et services simulés :
- Prérequis incomplets ou révisions étrangères refusés, admin et membre 403,
  insertion directe refusée même au propriétaire sans preuve serveur.
- Indisponibilité simulée puis panne injectée à l’insertion du devis, aucune
  ligne résiduelle dans les trois tables. Reprise réussie après levée de la panne.
- Deux appels simultanés, 201 et 200 avec le même identifiant. Rejeu sans
  nouveau contrôle fournisseur. Une demande et un prospect par entreprise sous RLS.
- Chromium ordinateur, relecture du lien et ouverture du détail. Activation
  mobile sur B. Quota local réduit, 429 et Retry-After. Aucun paiement ou envoi.

## J15-5 • Parcours intégré

Base 243df7954350acbe8c0d979b89035440a22fcb59. Après le build J15-4,
lancer `node validation/j15/run.mjs --integrated` avec Chromium local.
Un scénario Playwright réussi. Deux essais de mise au point interrompus
avant le code : le test doit attendre la navigation vers l’inscription avant
de remplir les champs également présents sur la connexion.

Sans précréation d’entreprise, inscription et code simulé, propriétaire
confirmé en SQL, fermeture de l’onglet et reprise à l’étape 3 dans la même
session. Configuration terminée et trois services enregistrés. Activation
accessible sans rechargement, demande retrouvée après rechargement par son
identifiant, ville et prestation conformes en base. Neuf indicateurs affichés
(1,1,1,0,0,0,0,0,0), déconnexion et redirection privée vers la connexion.
013, 014, 015 et le script local d’activation appliqués ensemble en base jetable.
Preuves complémentaires A/B, quotas, rollback et concurrence des étapes
précédentes conservées sans rejeu. Auth et services simulés. Aucune preuve
de livraison de courriel ni de connexion réelle. Activation hors migrations.
