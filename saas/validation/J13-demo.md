# J13 · Démonstration commerciale locale

Depuis le répertoire `saas`, avec Node compatible avec le projet, les dépendances du
lockfile et Chromium pour Playwright, construire l’application puis lancer la visite :

```sh
npm run build
npm run demo:j13
```

Pour suivre la visite dans une fenêtre sur un poste graphique : `npm run demo:j13 -- --headed`.
Un Chromium déjà installé peut être sélectionné via `PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH`.
Les ports locaux 3128 et 3129 doivent être libres. Exécuter les suites Playwright
successivement car elles partagent le répertoire de résultats.

## Ce que voit le commercial

1. Ouvrir le tableau de bord d’Alpha, créer un prospect, le modifier et lui rattacher un devis. Qualifier la demande par les règles J6 puis consulter la révision. Changer d’entreprise et constater le refus de lecture du dossier précédent.
2. Sur mobile, consulter un dossier en opposition. Observer l’absence de reprise pour le membre. Passer à un rendez-vous proposé, demander la réservation fictive, observer l’attente puis la confirmation simulée après synchronisation.
3. Déclencher une analyse au clavier sur ordinateur et mobile. Examiner le repli J6, l’indication de revue humaine et le message de plafond atteint.
4. Sur une demande fictive, lire un résultat du moteur de simulation J12, son origine, le budget à préciser et la recommandation. Recharger la page : la révision est relue sans nouvelle analyse.

## Portée de la preuve

Le serveur Next.js, les composants et le navigateur s’exécutent localement. Un double HTTP local représente Auth et PostgREST. Les états du calendrier et de l’opposition sont injectés dans le navigateur pour la présentation. Le dernier scénario utilise le moteur de simulation et un historique en mémoire pour la durée du test. Les deux écritures durables — historique de qualification et comptabilisation — ont leurs propres preuves PostgreSQL J12.

Les serveurs de test sont liés à la boucle locale. La configuration du serveur de démonstration authentifié force le mode IA désactivé, le registre distant sans DSN et les calendriers sans identifiants. Les scènes simulées sont limitées aux tests. Les intégrations opérationnelles J1–J5 restent hors connexion pendant la présentation.

## Points d’audit

- Les huit tables métier publiques de développement avaient RLS active à la lecture du catalogue. Les rôles client n’avaient aucun privilège de lecture ou écriture sur les tables privées ni d’exécution sur les fonctions privées de comptabilisation IA.
- Les limites de corps sont mesurées pendant la lecture, avant décodage. Les formulaires de connexion et de changement d’entreprise acceptent jusqu’à 65 536 octets encodés. Les mutations métier JSON conservent leur limite de 32 768 octets.
- Les réservations IA appliquent les plafonds journaliers utilisateur et entreprise, la concurrence et les plafonds financiers projet et entreprise avant le transport. Le contrôle de débit de toutes les requêtes HTTP en amont de l’application reste une question distincte pour la production.
- RPC J9 : les fonctions privées lèvent `no_data_found` sur une demande inaccessible. Le contrat HTTP direct 500/P0002 déjà observé reste ouvert. Le test du parcours Next.js simule cette réponse amont et exige 404 avec `{"error":"NOT_FOUND"}` côté client. Aucun changement de SQL installé.
