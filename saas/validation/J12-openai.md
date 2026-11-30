# Qualification OpenAI côté serveur

J12-3A se valide localement avec `npm run test:ai`, `npm run typecheck` et
`npm run lint` depuis saas. Les transports de test remplacent fetch et ne
contactent aucun fournisseur. L’application et les exemples ne provisionnent
aucun secret, aucun accès et aucun budget.

## Activation ultérieure soumise à autorisation

1. Faire approuver puis installer la migration additive 009 après la 008.
   Vérifier les ACL du gateway et du meter, leur absence de BYPASSRLS et la
   révocation de l’appartenance de l’installateur au meter.
2. Vérifier le tarif standard du modèle daté et les conditions de traitement
   des données applicables au projet OpenAI. Le transport fixe le niveau
   standard, le modèle et l’URL. Il désactive le stockage de la réponse.
   Toute autre grille tarifaire ou version de modèle nécessite une validation
   conjointe du transport, des bornes SQL et du calcul des coûts.
3. Configurer les plafonds quotidiens et mensuels du projet et de chaque
   entreprise admise, les quotas utilisateur/entreprise, la concurrence,
   les limites de jetons et de tentatives. Dans ai_policy, le modèle est
   gpt-5.4-mini-2026-03-17, openai_enabled vaut true uniquement pour les
   entreprises approuvées, input_rate vaut au minimum 1 et output_rate 5
   (micro-USD entiers par jeton de réservation). output_limit est compris
   entre 16 et 4096. Prévoir une marge pour le raisonnement.
4. Provisionner côté serveur le DSN TLS du login J12 dédié, le nom officiel
   du pooler si applicable, le certificat de confiance, SUPABASE_URL et la
   clé publiable. Le serveur vérifie la session, l’entreprise active et
   l’appartenance avant la lecture de la demande.
5. Après autorisation distincte seulement, configurer OPENAI_API_KEY dans
   le gestionnaire de secrets du serveur, DAXENVO_OPENAI_MODEL avec le modèle
   daté, DAXENVO_OPENAI_ENABLED=true et DAXENVO_AI_MODE=openai. La simulation
   utilise DAXENVO_AI_MODE=simulation. Une valeur absente ou inconnue désactive
   le fournisseur. Pour couper les nouvelles analyses réelles, désactiver le
   mode et les politiques concernées. Traiter les appels déjà en vol.
6. Valider séparément le premier appel réel, la comptabilisation fournisseur,
   le périmètre de conservation et la qualité commerciale sur données fictives.

## Comptabilisation et rapprochement opérateur

L'unité de coût est le micro-dollar américain. La réservation compte tous les
octets UTF-8 du corps JSON, instructions et schéma inclus, avec 1024 unités
supplémentaires pour l’encapsulation. Il s’agit d’une borne conservatrice
d’ingénierie à vérifier lors du premier appel autorisé. La sortie maximale
inclut les jetons de raisonnement. Aucun crédit de cache anticipé. Le coût
standard mesuré arrondi au micro-dollar supérieur est
ceil(((entrée − cache) × 750 + cache × 75 + sortie × 4500) / 1000).
Le règlement utilise usage.output_tokens sans ajouter deux fois le raisonnement.
Une réponse comportant un refus ou un JSON métier invalide reste comptabilisée.
Une consommation manquante ou incohérente conserve la réservation.

En cas de coupure, le registre conserve l’opération, son provider_trace et
le plafond réservé, y compris après changement de période. Ne pas relancer.
Le serveur envoie le provider_trace aléatoire comme X-Client-Request-Id.
Pour une opération incertaine, l’opérateur attend la terminaison confirmée
de l’appel, rapproche la référence, le modèle et la consommation auprès
du fournisseur et conserve une preuve à accès restreint avec un UUID de dossier.
Un total agrégé ne suffit pas à attribuer une dépense à une opération.

Avec des quantités confirmées et un dossier unique, utiliser sous contrôle
opérateur ai_reconcile_openai dans daxenvo_private avec les paramètres liés
(operation, provider_trace, UUID du dossier, entrée totale, entrée en cache,
sortie totale). L’opération est atomique, réservée à l’administration, refuse
un second rapprochement et conserve le résultat technique et la réservation
initiale. Vérifier ensuite charge, reconciled_at et reconciliation_ref et
l’absence de nouvelle révision. Sans preuve individualisée, conserver la
réservation. En cas de tarif inattendu ou de consommation supérieure aux
bornes, couper les nouvelles admissions et examiner l’écart avant reprise.

## Essai unique après autorisation explicite

1. Dans les paramètres de l’organisation OpenAI, créer un projet dédié
   « Daxenvo AI — essai dev ». Restreindre les modèles au modèle approuvé,
   configurer le budget mensuel et les destinataires des alertes. Vérifier
   l’accès au modèle et la facturation avant d’activer quoi que ce soit.
   Aucune recharge automatique pour cet essai.
2. Dans les clés du projet, créer une clé restreinte pour le serveur de test.
   Autoriser uniquement la création de réponses via POST /v1/responses.
   Vérifier les droits effectifs de la clé et du principal. Si les permissions
   disponibles ne permettent pas cette restriction, laisser le fournisseur coupé.
3. Vérifier dans Data controls les réglages effectifs du projet. Conserver
   store=false, désactiver tout partage volontaire et utiliser uniquement
   des signaux commerciaux fictifs. La conservation des journaux anti-abus peut
   atteindre 30 jours par défaut, sous réserve des exceptions documentées.
   Une exigence de rétention zéro nécessite une approbation OpenAI préalable.
4. Garder le serveur arrêté pendant le provisionnement. Vérifier que le
   registre est vide de réservations en cours. Autoriser seulement A.
   Utiliser une tentative, une place simultanée, un appel par utilisateur et
   entreprise dans la journée. Exemple de limites pour l’essai : 4 096 jetons
   d’entrée, 512 de sortie, 4 608 jetons par jour et par mois, et 6 656
   micro-USD de budget journalier et mensuel pour A et pour le projet.
   La réservation maximale est 4096 × 1 + 512 × 5. Mesurer la borne du
   corps fictif hors ligne avant l’essai. Si elle dépasse 4 096, arrêter.
5. Ouvrir le login PostgreSQL dédié pour la fenêtre approuvée avec son
   vérificateur existant et les seuls droits du gateway. Placer la clé et
   le DSN dans le gestionnaire de secrets serveur. Utiliser le modèle daté et
   les variables d’activation décrites plus haut. Depuis une session Auth A,
   soumettre une seule demande fictive avec un UUID d’opération neuf.
6. Dès la première tentative terminée ou interrompue, couper le mode réel
   et l’autorisation de A, arrêter le processus de test, révoquer la clé
   OpenAI et fermer le login temporaire. Conserver les écritures du registre.
   Comparer la réservation initiale, la consommation attribuable à la trace
   et la charge finale. En cas de timeout ou d’écart, suivre la procédure
   opérateur ci-dessus et conserver la réserve en l’absence de preuve.

Références officielles :
- https://help.openai.com/en/articles/9186755-managing-projects-in-the-api-platform
- https://developers.openai.com/api/docs/guides/your-data
- https://developers.openai.com/api/docs/models/gpt-5.4-mini

## Contrôle opérateur J12-3C sur daxenvo-dev

Le job dédié utilise le runner GitHub hébergé et le serveur Next.js en boucle
locale. Dans l’environnement protégé j12-3c-openai-dev, ajouter le DSN
existant sous J12_RUNTIME_DSN, le mot de passe actuel du seul compte fictif A
sous J12_A_PASSWORD et la clé publiable du projet sous J12_PUBLISHABLE_KEY.
Vérifier uniquement les noms après sauvegarde. Le DSN attendu utilise le login
daxenvo_ai_runtime_j122.mniconjzkvvvwqoxtzwu, le session pooler officiel
aws-1-eu-west-3.pooler.supabase.com, le port 5432 et la base postgres.
Utiliser le mot de passe existant encodé pour une URL. Si aucune copie valide
n’est disponible, suspendre l’essai. Ne pas extraire le vérificateur SCRAM.

Sur daxenvo-dev, la migration opérateur 010 utilise pg_cron dans PostgreSQL.
Aucun job récurrent ne subsiste après une fermeture vérifiée. Le runner ne
reçoit aucun droit opérateur. Le compte postgres est réservé à l’opérateur.
Avant chaque essai, vérifier le projet, le SHA et le registre initial.

Après autorisation explicite, appeler `daxenvo_private.j12_arm(600)` et
conserver le UUID retourné. Attendre le premier heartbeat écrit par cron.
Appeler `daxenvo_private.j12_open(:id)` dans une transaction courte. Pour
un futur appel réel autorisé, appliquer la politique A et les plafonds dans
cette même transaction, puis vérifier les prédicats ci-dessous avant COMMIT.
Une erreur de contrôle impose ROLLBACK. Pour un essai de fermeture uniquement,
laisser toutes les politiques OpenAI désactivées et le budget absent.
Ne jamais ouvrir le rôle ou réactiver la politique après cette transaction. Il configure les limites
exactes ci-dessous et vérifie la disponibilité du responsable du nettoyage.
Vérifier les contrôles immédiatement avant d’approuver le job dans GitHub.
Toute valeur fausse arrête la campagne. La politique de B reste désactivée.

```sql
select
  (select count(*) = 1 from daxenvo_private.ai_policy where openai_enabled)
    as une_entreprise,
  exists(select from daxenvo_private.ai_policy
    where company_id = 'ff15a951-012b-44cf-b45c-10dd42a3aebe'
    and openai_enabled and model = 'gpt-5.4-mini-2026-03-17'
    and user_daily = 1 and company_daily = 1 and attempts = 1 and simultaneous = 1
    and input_limit = 4096 and output_limit = 512
    and daily_tokens = 4608 and monthly_tokens = 4608
    and daily_budget = 6656 and monthly_budget = 6656
    and input_rate = 1 and output_rate = 5) as politique_a,
  exists(select from daxenvo_private.ai_project where singleton and simultaneous = 1
    and daily_budget = 6656 and monthly_budget = 6656) as plafond_projet,
  not exists(select from daxenvo_private.ai_attempt) as registre_initial_vide;
```

Dans les variables de cet environnement, J12_REVIEWED_SHA contient le SHA
complet audité du commit de préparation. Seulement après autorisation, créer
sur la branche J12 un commit enfant ajoutant exclusivement le fichier
.github/j12-first-openai.approval contenant ce SHA suivi d’un saut de ligne.
Le dépôt du workflow seul ne déclenche pas l’essai. L’approbateur contrôle le
SHA parent, le diff, les protections, le mode debug désactivé et les limites
avant d’approuver. Aucune donnée sensible dans le marqueur.

L’opération réservée à cet essai est dc8f18dc-53d3-4407-8545-1184b33aa8b3.
Après succès, erreur, expiration ou annulation du runner, couper immédiatement
l’autorisation OpenAI de A, fermer le login, révoquer son appartenance
temporaire au gateway et terminer les éventuelles connexions de ce login.
Utiliser `select daxenvo_private.j12_tick(:id,true)` en autocommit.
La première transaction pose les barrières. Répéter dans une nouvelle
transaction pour drainer et vérifier, ou laisser le job de deux secondes le
faire. Attendre state=closed, contrôler closed_at, failures, last_error, OID,
NOLOGIN, zéro session, révocation du gateway, politique A et absence du job.
Les anomalies des barrières restent dans la ligne de fenêtre et génèrent un
WARNING expurgé. Une erreur empêchant toute transaction reste observable dans
cron.job_run_details et par une fenêtre échue non fermée. En cas de panne de
la base ou du planificateur, intervenir hors runner et contrôler à la reprise.
La borne d'expiration du mot de passe reste une défense complémentaire.
Vérifier les sessions Auth de test et révoquer celle de cette campagne si
la déconnexion locale a été interrompue. Révoquer la clé dans OpenAI, retirer
les quatre secrets et la variable temporaires de l’environnement GitHub.
Vérifier les compteurs et les permissions. Ces opérations sont réalisées
hors runner pour éviter de lui confier des identifiants administratifs.
Conserver les comptes, les données métier et la ligne financière, même en cas
de timeout. Comparer reserved_cost, charge, input_used, cached_input et
output_used pour l’opération ci-dessus. La disponibilité du résultat dans
Next.js ne vaut pas confirmation de la facturation finale par le fournisseur.
