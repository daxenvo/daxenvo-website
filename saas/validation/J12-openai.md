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
