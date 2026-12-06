# J14-2 — Validation locale du 6 décembre 2026

Base fbdafaeefafca44feb1e6bb7571b4329222d50ca. Depuis ce répertoire, définir PG_BIN
(répertoire de PostgreSQL 17.12 avec pgcrypto) et POSTGREST_BIN (exécutable
PostgREST 14.1), puis lancer `node check.mjs --native` avec les dépendances du SaaS.
Archive Linux x86-64 v14.1 vérifiée par SHA-256
`bdab6ab3389ca0d6c1f3b8363491674dbca71875c3f30261d92d8fecdde35277`.
Next.js 16.4.6. Cluster jetable local, JWT HS256 de test, Auth simulée,
passerelle locale retirant /rest/v1. Aucun accès hébergé requis.

Avec seuils individuels de test à 1 par minute, chaque entreprise obtient 200 puis
429 avec Retry-After 11 s, sans seconde RPC. A peut lire après épuisement de son
quota d’écriture. Les lectures croisées et preuves manquantes sont refusées (403).
Ancienne RPC STABLE refusée (403). Les deux écritures légitimes passent (201).
État SQL avant injection : read 2, rest_write 2 par niveau (individuel cumulé
et agrégé), deux preuves consommées, zéro insertion interdite.

Injection isolée du conflit via la fonction de prérequête du cluster jetable et
seuil read relevé à 2 localement. Le 429 natif conserve Retry-After 11 s dans
Next.js. État final read 3, rest_write 2, deux preuves. L’admission Next.js
reste débitée lors du refus aval. Le délai dépend de la minute en cours.

Portée limitée à la projection activité, au schéma public et aux chemins testés.
Les refus SQL annulés ne débitent pas rest_write. Les tentatives invalides répétées
restent à limiter en amont. Aucun verdict sur la configuration Supabase hébergée.
