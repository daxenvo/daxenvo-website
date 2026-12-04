# J14-2 · Admission HTTP

La migration additive 012 prépare un registre indépendant de l’IA dans le schéma privé
`daxenvo_rate`. Toutes les instances Next.js doivent viser le même primaire et utiliser
la même clé HMAC stable. Un appel admis est compté avant la lecture métier, l’écriture,
la réservation financière ou l’appel fournisseur. Les erreurs métier ultérieures restent comptées.
Les limites temporelles utilisent l’horloge PostgreSQL et des minutes UTC fixes. Deux rafales
de part et d’autre d’une frontière peuvent totaliser deux fois la limite en moins d’une minute.

| Opération | Limite individuelle/min | Limite agrégée/min | Motif du réglage initial |
|---|---:|---:|---|
| Entrée dynamique Next.js | 240 par réseau | 6 000 par site | Navigation et chargements parallèles |
| Connexion, avant lecture du formulaire | 10 par réseau | 120 par site | Réduire les vérifications de mots de passe |
| Connexion, formulaire valide | 8 par adresse normalisée | 120 par site | Tentatives distribuées sur un compte |
| Lecture API et espace avec entreprise active | 120 par utilisateur | 600 par entreprise | Listes, historique et tableau de bord |
| Mutations CRUD | 30 par utilisateur | 150 par entreprise | Saisie interactive |
| Qualification par règles | 10 par utilisateur | 40 par entreprise | Recalculs manuels |
| Analyse IA | 4 par utilisateur | 12 par entreprise | Plafond court avant les réservations et plafonds financiers J12 |
| Mutations de relance | 15 par utilisateur | 60 par entreprise | Événements et configuration |
| Réservation, disponibilités et synchronisation | 10 par utilisateur | 40 par entreprise | Limiter le travail et les appels calendrier |
| Mutations PostgREST directes validées | 30 par utilisateur | Même utilisateur sur tous ses tenants | Protéger les écritures même en dehors de Next.js |

Les seuils sont des hypothèses pour le développement. Un opérateur autorisé peut ajuster
`daxenvo_rate.policy` sans reconstruire Next.js. Les clients et le rôle de connexion
n’ont aucun accès aux compteurs ou à cette configuration. Un utilisateur conserve son
propre plafond en changeant d’entreprise. Les autres utilisateurs d’une autre entreprise
disposent de leur propre capacité. Une même entreprise partage son plafond entre ses membres.

## Exploitation et frontières

- La base verrouille d’abord le compteur agrégé puis le compteur individuel. Un refus
  individuel annule l’incrément agrégé dans la même transaction. Les identifiants venant
  de Next sont hachés avec une clé serveur. Le hook SQL conserve l’UUID Auth interne.
  Le nettoyage opportuniste supprime au plus 16 anciennes lignes par admission.
- Le serveur renvoie 429 avec le délai restant calculé par PostgreSQL. Panne du compteur,
  politique absente, saturation locale ou configuration incomplète ferment le chemin Next
  avec 503. Le pool est borné à quatre connexions par instance de module, avec 32 admissions
  en cours maximum. Aucun redémarrage applicatif ne remet les compteurs à zéro.
- Le nouveau rôle de connexion `daxenvo_rate_runtime` est créé NOLOGIN. Son seul droit
  applicatif est EXECUTE sur la fonction d’admission. Le propriétaire de la fonction est
  NOLOGIN/NOBYPASSRLS, distinct du propriétaire des tables. Le rôle IA reste indépendant.
  Le DSN serveur exige ce nom de rôle et vérifie le certificat et le nom de l’hôte
  Supabase direct ou du pooler Session configuré. Le mode PostgreSQL local vise la boucle locale.
- Chaque instance a besoin de `DAXENVO_RATE_DATABASE_URL` et de la même
  `DAXENVO_RATE_HASH_KEY` (32 octets aléatoires en hexadécimal). Protéger les valeurs
  dans le gestionnaire de secrets. Les renouvellements de la clé HMAC doivent être
  synchronisés à une frontière de minute pour éviter deux jeux de compteurs.
- Pour distinguer les réseaux, le frontal TLS doit **supprimer** les en-têtes entrants
  `x-daxenvo-ingress` et `x-daxenvo-client-ip`, puis poser son secret de 32 octets
  hexadécimaux et l’adresse du pair établie par son infrastructure. Restreindre l’accès
  à l’origine et exclure ces en-têtes des journaux. Next ignore X-Forwarded-For,
  Forwarded et CF-Connecting-IP. Les IPv6 sont regroupées par /64. Avec secret configuré,
  une preuve absente ou incorrecte entraîne 403. Sans frontal configuré, tous les clients
  partagent un seul budget réseau, ce qui réduit la disponibilité derrière un NAT.
- Le CDN doit limiter le trafic avant le serveur, y compris assets, optimisation d’images,
  site vitrine indépendant et requêtes invalides de grand volume. Chaque requête atteignant
  le compteur coûte du travail en base. Les limites globales et par adresse de compte
  peuvent être épuisées par un tiers, d’où le besoin de filtrage en amont et de mesures
  de faux positifs avant production.
- Le hook facultatif `daxenvo_rate.check_rest` utilise le rôle et le sujet du JWT vérifié
  par PostgREST. Il limite les transactions d’écriture authentifiées **commises**. Les
  transactions en lecture seule et les échecs avec rollback nécessitent une protection
  en amont de la Data API elle-même. La limite directe est par utilisateur, y compris
  pour les RPC, sans déduire une entreprise d’un en-tête ou d’un corps client.
  Les budgets Next et direct PostgREST sont distincts. Restreindre ou filtrer l’origine
  Data API est indispensable si un plafond commun à tous les chemins doit être garanti.
  Vérifier la configuration `db-pre-request` déjà en place avant de chaîner le hook.
  La migration prépare la fonction sans modifier la configuration PostgREST.
- Supabase Auth applique ses propres contrôles aux endpoints Auth directs. Leurs réglages
  hébergés et les protections du frontal sont à valider en préproduction. Aucun récepteur
  de webhook public dans les routes Next.js auditées. Les intégrations externes historiques
  et leurs passerelles demeurent hors du compteur Next. Une future route de webhook devra
  aussi vérifier authenticité et rejeu. Les signatures, idempotences et plafonds de
  réservation calendrier, relance et IA restent dans leurs services métier.

## Reproduire localement

Depuis `saas`, utiliser Node compatible, les dépendances du lockfile, PostgreSQL avec
`initdb` et `pg_ctl` dans PATH (ou `PG_BIN`) et un compte OS non-root. Construire avec
`npm run build`, puis exécuter `POSTGREST_BIN=/chemin/postgrest npm run test:rate`.
Sans ce binaire, le test HTTP PostgREST est explicitement ignoré. La campagne utilise un
cluster éphémère, Auth et les données commerciales simulés, sans clé fournisseur.
`npm run test:auth -- ai-analysis.spec.ts automation.spec.ts prospects.spec.ts` vérifie
les contrats historiques avec des limites de fixture élevées. Les réglages de test ne
sont jamais envoyés à Supabase. L’installation distante de 012, les accès dédiés,
le frontal, le hook et la validation de charge en préproduction restent à autoriser.

## Réservation et refus après l’appel calendrier

L’admission Next.js compte une requête par utilisateur et entreprise. Le hook
PostgREST, lorsqu’il est activé, compte séparément les transactions d’écriture
commises sous le JWT utilisateur, y compris les RPC signées émises par Next.js.
Une réservation peut donc consommer plusieurs admissions REST. Aucun en-tête
client ou serveur ne dispense une RPC de la limite. Le refus de la transaction
d’observation conserve la prise en charge déjà enregistrée et le créneau.

Après une tentative de création ou d’annulation suivie d’un refus de persistance
429/503, la route conserve le statut et le Retry-After disponible, et indique
`X-Daxenvo-Booking-Recovery: sync`. Le tableau de bord propose une synchronisation
manuelle du même identifiant. Celle-ci repasse par les limites Next, REST et
calendrier ainsi que les contrôles d’entreprise et de demande. Elle observe
le fournisseur sans lui envoyer une nouvelle création ou annulation.
