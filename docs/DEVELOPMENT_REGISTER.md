# Registre de suivi Daxenvo AI — J1 à J16

Établi le 8 décembre 2026 à la suite des décisions de suivi des 7 et 8 décembre.
Ce document conserve les acquis et les travaux obligatoires ; il ne remplace ni ne modifie la feuille de route officielle J1–J30.

## Référence de développement

- Branche de référence : `feature/j16-customization`.
- Dernier commit fonctionnel J15 validé et publié : `cf4e48005b60ef5e3be7e6b22b9504c6940016fa`.
- J1 à J16 clôturés en développement selon les validations disponibles, soit 16/30 jalons (53,3 % en nombre, pas en charge de travail ni en préparation à la production).
- J16-1 à J16-5 validés en développement local sur la branche `feature/j16-customization`.
- Le contrôle documentaire des J1–J15 a confirmé la cohérence générale du projet, sans rejeu exhaustif des tests ni vérification de tous les prompts historiques. Ne pas présenter cette appréciation comme une certification de chaque sous-objectif.
- 22 fichiers de migration SQL au J16. La dernière vérification documentaire indiquait 14 migrations installées dans daxenvo-dev. Vérifier l’état distant avant toute intervention sur 013–020.

## Réserves orange : travaux obligatoires ouverts

Les jalons J9, J14, J15 et J16 ont des acquis validés en développement mais des réserves à finaliser. Chaque ligne reste ouverte jusqu'à une preuve explicite. L'ordre proposé ci-dessous n'est pas une modification approuvée de la feuille de route ; confirmer le rattachement au moment du jalon. Ne pas attendre un jalon ultérieur si une réserve devient bloquante pour un développement ou un essai autorisé.

| ID | Origine | Travail restant | Priorité | Preuve de clôture attendue | Rattachement proposé |
| --- | --- | --- | --- | --- | --- |
| R09-01 | J9 | Exécution permanente des relances | Élevée | Planification effective, exécution et reprise vérifiées en environnement autorisé, sans doublons | J19–J21 |
| R09-02 | J9 | Envoi réel, détection des réponses et arrêt des relances selon les règles | Élevée | Parcours réel contrôlé, respect des oppositions, réponses et changements de statut | J19–J21 |
| R14-01 | J14 | Protection du frontal et de l'origine Next.js | Critique | Contrôles d'accès et de débit vérifiés aussi sur les tentatives de contournement de l'origine | J27 |
| R14-02 | J14 | Sécurisation des accès directs Supabase/PostgREST | Critique | Vérifications A/B, autorisations, quotas et refus des contournements sur le périmètre hébergé | J27 |
| R14-03 | J14 | Finalisation du hook PostgREST et des protections HMAC | Critique | Configuration effective et périmètre de protection validés, concurrence/rejeu, rotation et retour arrière vérifiés ; pas d'activation sans accord | J27 |
| R14-04 | J14 | Capacité et robustesse des compteurs | Élevée | Mesures de capacité, concurrence, latence, indisponibilité et limites documentées | J26 |
| R14-05 | J14 | Nettoyage définitif des anciennes publications Cloudflare | Élevée | Inventaire et contrôle des accès aux publications résiduelles ; absence de ressources privées exposées ; traitement des risques résiduels | J27 |
| R15-01 | J15 | Installation et validation hébergée des migrations 013–015 | Élevée | Migrations contrôlées dans l'environnement autorisé, intégrité, permissions et isolation A/B confirmées | J29 |
| R15-02 | J15 | Inscription et confirmation réelle par e-mail | Élevée | Parcours Auth réel avec confirmation obligatoire, livraison, expiration, renvoi et quotas | J29 |
| R15-03 | J15 | Connexions fournisseurs opérationnelles (calendrier, entrée des demandes, e-mail) | Élevée | Connexions réelles autorisées, données d'essai, isolation, reprise et erreurs vérifiées | J29 |
| R15-04 | J15 | Activation réelle de l'espace entreprise | Élevée | Implémentation déployable, non dépendante du script de test local, activation autorisée et idempotente, sans activation factice | J29 |
| R1415-01 | J14/J15 | Validation intégrée en préproduction | Critique | Parcours complet avec dépendances réelles autorisées, sécurité, quotas, récupération, absence de doublons et de fuite interentreprise | J29 |
| R16-01 | J16 | Installation hébergée de 016–020 et preuve serveur | Critique | Vérifier les prérequis, les droits effectifs, les RLS A/B, la gestion de la preuve et les quotas sur les accès directs et applicatifs avant activation | J29 |
| R16-02 | J16 | Invitations et équipes avec services réels | Élevée | Valider le parcours déployable, la livraison et la reprise sur erreur, Auth réel, sessions ouvertes, concurrence, révocation et historiques sur deux entreprises autorisées | J29 |

Aucune ligne n'est résolue par ce commit documentaire. Pour clôturer une réserve, conserver date, SHA, environnement, preuve et verdict ; ne jamais déduire une validation réelle d'une simulation.

## Acquis et limites à conserver

- J6–J8 : moteur de règles distinct de l'IA, architecture Next.js/TypeScript/PostgreSQL, authentification et isolation multiclient validées sur les périmètres testés.
- J9–J11 : moteur de relances, rendez-vous et tableau de bord construits ; ne pas confondre tâches planifiées et messages réellement envoyés, ni simulation et connexion opérationnelle.
- J12 : premier appel OpenAI autorisé réalisé sur données fictives ; clé révoquée selon la validation historique, IA désactivée à la clôture. Toute nouvelle activation exige un accord.
- J13–J14 : démonstration et parcours commercial intégrés en développement ; réserves de sécurité ci-dessus.
- J15 : inscription, création d'entreprise, configuration, trois services simulés, activation de découverte, première demande fictive, tableau de bord et déconnexion testés localement. Les paramètres sont persistés, mais ne pilotent pas encore toutes les fonctionnalités métier. Les migrations 013–015 et l'activation réelle restent à valider à distance.
- Les objectifs d'autonomie, internationalisation et valeur commerciale restent à préserver. La validation commerciale auprès d'entreprises n'est pas démontrée dans les éléments de suivi disponibles.

## J16-1 — Personnalisation métier avancée

Les quatre objectifs doivent figurer explicitement dans le prompt :

- Modification des prestations proposées par l'entreprise.
- Critères de qualification propres à l'entreprise.
- Paramètres commerciaux et préférences.
- Adaptation effective des fonctionnalités existantes à ces paramètres.

Réutiliser les paramètres et composants J15 ; préserver le comportement par défaut, l'historique, la cohérence des données et la qualification déterministe. Vérifier permissions, isolation A/B, quotas, persistance, validation et application effective. Respecter le design system.

Le J16 est prévu pour la personnalisation métier, les collaborateurs, les rôles/permissions, l'attribution des dossiers et la validation finale. Ce découpage de travail est un cadrage, pas une autorisation de développer ou de modifier la feuille de route. Ne pas lancer J16 sans GO.

## Références techniques

- [Fondations J7](../saas/README.md)
- [Qualification J6](../j6/README.md)
- [Démonstration J13](../saas/validation/J13-demo.md)
- [Admission HTTP J14-2](../saas/validation/J14-2-rate.md)
- [Parcours intégré J14-3](../saas/validation/j14-3/README.md)
- [Onboarding J15](../saas/validation/j15/README.md)

Vérifier la tête distante et les commits documentaires avant chaque reprise.

### Résultat local du J16-1

Base distante `ebcef8258a96a2673377ef0286e763461d10fd0c`. Migration additive
016 locale. Le propriétaire modifie le catalogue et les seuils dans Paramètres
et peut activer les critères ou demander une revue humaine systématique.
Par défaut les qualifications persistées appliquent J6 standard. En mode
personnalisé, les prestations sont comparées par libellé complet, sans tenir
compte de la casse et des espaces de bord. Un libellé hors catalogue ou un
budget déclaré sous le minimum appelle une clarification. Zéro reste un
budget inconnu. Les délais explicites en jours utilisent le seuil inclusif.
Les autres formulations conservent l’interprétation du calendrier par J6.
Chaque résultat personnalisé conserve la révision du profil à sa création.

Preuves : `node validation/j15/run.mjs --customization` depuis saas, puis
`--setup` pour la compatibilité J15, Chromium local, Auth simulée, PostgreSQL,
PostgREST et routes Next.js compilées. Deux entreprises, propriétaire, admin,
membre et anonyme. Contrôles de persistance et de révision, défaut J6 avant
et après personnalisation, 429 sans nouvelle écriture, accès croisés refusés.
Build avec typage, ESLint ciblé et cinq tests unitaires J6 réussis.
Migration et parcours hébergés à valider avant production.

### Résultat local du J16-2

Base `05a5c3ef1db87639abca10bb6bac79ee099a6b7d`. La migration additive
017 permet au propriétaire d’inviter un membre dans son entreprise et de
révoquer une invitation en attente. Le code à usage unique expire après 24 h.
Seul son condensat est conservé en base. La livraison locale utilise une
boîte e-mail simulée privée. L’acceptation vérifie l’adresse confirmée du
compte Auth connecté et enregistre l’adhésion et la consommation du code
dans la même transaction. Une adhésion préexistante conserve son rôle.

Validation ciblée avec `node validation/j15/run.mjs --invitations` depuis
`saas/`, Chromium, Next.js, PostgREST et PostgreSQL locaux, Auth et courrier
simulés. Les contrôles couvrent l’isolation A/B, les permissions, le rejet
d’une adresse différente, la révocation, l’expiration, les invitations et
acceptations concurrentes, le rejeu et le plafond de 20 émissions par heure
et par entreprise. Build Next.js avec typage et ESLint ciblé réussis.
La migration hébergée, la délivrabilité et le parcours avec Auth réel
restent à valider avant production.

#### Reprise du 11 décembre 2026

Commit J16-2 récupéré `89ec05e6c70d174f6965dfc4d38a7fecb926e11f`, parent
identique à la base distante indiquée ci-dessus. La migration additive 018
réserve les opérations internes au rôle dédié. Chaque RPC publique exige
une preuve fournie par le serveur applicatif après admission. Le banc local
crée une preuve éphémère. Sans configuration, les opérations sont refusées.

Sur la version corrigée, un scénario intégré `node validation/j15/run.mjs --invitations`
réussi avec Chromium 143, deux entreprises fictives et une boîte simulée.
Refus des deux RPC sans preuve sous identités ordinaires, lectures et révocations
croisées refusées dans les deux sens, limites utilisateur, entreprise et site
vérifiées. Le scénario contrôle aussi les opérations simultanées, le rôle final
et le nombre de messages. Compilation Next.js avec typage et ESLint ciblé réussis.
Une première tentative s’est arrêtée au lancement du navigateur système absent.
Le scénario complet a ensuite réussi avec un exécutable Chromium local.
Verdict J16-2 validé localement. Les réserves hébergées ci-dessus restent ouvertes.

### J16-3 — Gestion des rôles et des permissions

Base distante vérifiée `6b2dc4500bd21febe18ada9346535a34b9edf2ef`.
La migration locale additive 019 conserve les adhésions et les trois rôles.
Le propriétaire peut consulter les collaborateurs, attribuer un rôle et révoquer
une adhésion de son entreprise. Les administrateurs conservent leurs droits
métier, dont la suppression de prospects. Les membres conservent leurs droits
métier ordinaires. Aucun de ces deux rôles ne peut administrer les adhésions.

La mutation contrôle le rôle courant de l’auteur et le rôle attendu de la
cible sous verrou par entreprise. Elle annule aussi les invitations en attente
pour l’adresse actuelle lors du retrait. Une rétrogradation ou une suppression
du dernier propriétaire est refusée en base, y compris par cascade depuis Auth.
La route et les RLS relisent les adhésions. Une session ouverte synchronise
son affichage au retour au premier plan et toutes les 30 secondes si elle est
visible. Les droits serveur s’appliquent dès la requête suivant le commit.

Deux scénarios intégrés réussis depuis `saas/` après compilation Next.js avec
typage et ESLint ciblé. PostgreSQL 17.12, PostgREST 14.1 et Chromium 143 locaux,
deux entreprises, identités fictives et services simulés exclusivement.

- `node validation/j15/run.mjs --permissions` : cinq groupes de contrôles.
  Matrice UI/API/RLS et isolement A/B dans les deux sens, rétrogradation et
  révocation en session connectée, refus des écritures directes, préservation
  de l’adhésion dans B, plafonds utilisateur/entreprise/site. Deux transactions
  observées en attente du même verrou donnent un succès et un conflit ; un
  propriétaire subsiste. Contrôles clavier et thèmes clair/sombre/système
  sur des largeurs de 1280, 800 et 320 px.
- `node validation/j15/run.mjs --invitations` : non-régression J16-2 réussie
  après précision du libellé exact de révocation dans le sélecteur de test.

Verdict : validé localement. Migration et configuration hébergées, sessions
Auth réelles et parcours en production restent hors du périmètre validé.

### J16-4 — Attribution des dossiers et organisation des équipes

Base vérifiée `bbee6aeb2160de294818b1e5fa0baa860608a728` le 12 décembre 2026.
Migration additive 020. Chaque prospect et chaque demande a une attribution
indépendante. Sans ligne initiale, le dossier est libre à la révision zéro.
Propriétaires et administrateurs attribuent, réattribuent ou retirent le
responsable. Les trois rôles voient les adresses des collaborateurs de leur
entreprise pour filtrer et identifier les responsables. La fiche affiche les
25 dernières transitions avec date, auteur et responsables avant et après.
Les anciens collaborateurs sont identifiés par UUID. L’historique suit la
durée de vie du dossier. Une révocation libère les dossiers dans la transaction
de retrait de l’adhésion et augmente leur révision.

Validation locale réussie sur données fictives avec PostgreSQL 17.12,
PostgREST 14.1, Chromium 143 et Auth simulée. Build Next.js avec typage et
ESLint ciblé réussis. Depuis saas, deux scénarios intégrés réussis avec
`node validation/j15/run.mjs` et les options suivantes, séparément.

- `--assignments` couvre les deux types de fiches, clavier, filtres,
  pagination, thèmes et largeurs 320/800/1280, RLS A/B, autorisations,
  refus anonymes et directs, concurrence HTTP (200 et 409), révocation,
  historique et plafonds utilisateur, entreprise et site.
- `--permissions` confirme les contrôles de rôles et de révocation J16-3.

Deux sélecteurs Playwright précisés pendant la mise au point. Le parcours
reste limité au banc local avec preuve serveur. Migration hébergée,
configuration d’admission et authentification réelle restent à valider.

### J16-5 — Validation intégrée du 12 décembre 2026

J16 clôturé en développement local sur la base applicative
`1616995093e83fc3397fa7ce4899705bd16ada02`. Seuls le banc de validation,
le scénario intégré et ce registre évoluent. Toutes les réserves antérieures
restent ouvertes. La sauvegarde GitHub du commit de clôture est à confirmer
par lecture du SHA distant après publication.

Depuis saas, compilation Next.js avec typage, ESLint ciblé et contrôle de
syntaxe des deux scripts réussis. Cinq scénarios exécutés et réussis, zéro
échec, omission ou blocage. Commande `node validation/j15/run.mjs` avec
chacune des options suivantes sur un cluster jetable distinct. PostgreSQL
17.12, PostgREST 14.1, Chromium 143, Auth et courrier simulés, IA désactivée.

| Scénario | Preuve locale |
| --- | --- |
| `--customization` | Critères par entreprise, révisions et refus à la limite sans écriture |
| `--invitations` | Identité, expiration, révocation, concurrence, rejeu, absence de doublon et quotas |
| `--permissions` | Changement en session, droits SQL, dernier propriétaire sous contention et isolation |
| `--assignments` | Deux types de dossiers, filtres, pagination, UI, concurrence, historique, plafonds utilisateur, entreprise et site |
| `--team-journey` | Continuité réelle entre les quatre parcours sur les mêmes comptes et dossiers fictifs |

Le membre de B accepte l’invitation de A dans sa session ouverte. L’administrateur
de A lui attribue prospect et demande. La qualification utilise la révision 4
dans A et les critères standard dans B. Le collaborateur promu administrateur
réattribue le devis, sans pouvoir modifier les critères du propriétaire.
Après rétrogradation la même action est refusée. Le retrait de A libère les
deux dossiers et le code consommé reste inutilisable. Sous l’identité retirée,
les RLS ne montrent que B pour les prospects, devis, qualifications, attributions
et historiques d’attribution. Le collaborateur retrouve son devis dans B.
Le propriétaire de A retrouve les deux fiches, les six transitions avec leurs
auteurs et la qualification initiale. Ces preuves portent sur les parcours
J16 locaux. Les contrôles hébergés restent inscrits dans les réserves.

### A01 — Compatibilité Auth, 12 décembre 2026

Base `9111670ff062dd3382e5330ddaec20a9afe36d3e`, branche
`feature/j16-customization`. État observé en lecture seule sur daxenvo-dev :
14 migrations jusqu’à 012. L’installateur dispose de la lecture initiale des
cinq colonnes nécessaires, de TRIGGER et de REFERENCES sur auth.users.
Il ne peut pas déléguer USAGE sur auth. Les RLS de cette table sont actives
sans politique de lecture. Les noms des nouveaux rôles, schémas et du
déclencheur sont disponibles lors du contrôle.

Les fichiers 013, 017, 019 et 020 non installés sur cette cible ont été
corrigés ensemble. À partir de 013, la fonction privée actor_id reprend
le sujet du JWT vérifié par PostgREST comme en 003b. La table privée
daxenvo_onboarding.identities contient l’UUID, l’adresse et l’état vérifié.
La migration refuse une reprise initiale filtrée par RLS. Le déclencheur
synchronise les changements Auth dans la transaction d’origine sous un rôle
dédié sans connexion ni contournement RLS. La suppression physique se propage
par clé étrangère. Les droits de lecture sont limités à soi pour la création
et l’acceptation, et aux adhésions communes pour les fonctions d’équipe.
Les RPC vérifient aussi l’entreprise et le rôle de l’appelant.

Ordre contrôlé : 013 fournit le schéma à 014 et 015. La 016 dépend de 014
et du moteur de qualification 003–003c. La 017 lit l’identité issue de 013,
018 protège ses RPC et 019 réutilise la preuve de 018 et l’identité de 013.
La 020 dépend du rôle de 019 et utilisait aussi directement auth.users.
Les contrôles auth.uid() réservés au rôle authenticated restent en place.

Banc PostgreSQL 17.12 jetable, Next.js, Chromium 143, PostgREST 14.1, Auth et
messagerie simulés. Depuis saas, huit scénarios réussis avec
`node validation/j15/run.mjs` sans option puis avec les options séparées
`--auth-compat`, `--integrated`, `--invitations`, `--permissions`,
`--assignments`, `--customization` et `--team-journey`. Aucun échec final
ni scénario ignoré. Une première version du déclencheur a rencontré 42501
sur l’insertion avec conflit. Les opérations INSERT et UPDATE ont été séparées
pour conserver la restriction de lecture à l’identifiant. Contrôles de reprise
des comptes, changement d’adresse en session, confirmation, anonymat, suppression,
rollback, ACL, isolation A/B, rejeu, concurrence, plafonds et historiques réussis.

**Correction validée localement. Les 14 réserves restent ouvertes.**
Le banc donne à l’installateur la propriété de la table Auth fictive pour
représenter la visibilité initiale, sans délégation du schéma ni BYPASSRLS.
La propriété réelle appartient à supabase_auth_admin. R15-01 et R16-01
requièrent encore une installation hébergée autorisée, la vérification des
droits et du chargement initial, puis des essais Auth réels sur les créations,
modifications et suppressions. Un échec du déclencheur peut bloquer l’opération
Auth correspondante. Les restrictions applicatives locales de J16 subsistent.

Références : [Supabase Auth](https://supabase.com/docs/guides/auth/managing-user-data),
[JWT](https://supabase.com/docs/guides/auth/jwt-fields),
[PostgreSQL 17 RLS](https://www.postgresql.org/docs/17/ddl-rowsecurity.html)
et [fonctions à privilèges définis](https://www.postgresql.org/docs/17/sql-createfunction.html).
