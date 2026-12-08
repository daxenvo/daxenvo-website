# Identité visuelle Daxenvo

Consulter et respecter [la charte officielle](docs/BRAND_GUIDELINES.md) avant chaque développement d’interface. Pour le logiciel, utiliser les tokens de saas/src/app/tokens.css et les composants partagés. Le logo est provisoire. Réserver le violet fonctionnel aux résultats et actions d’une véritable IA. Conserver les libellés explicites du moteur de règles J6.

Vérifier les contrastes, le clavier, les trois thèmes, la réduction des animations et les mises en page ordinateur, tablette et mobile. Toute adaptation de contraste doit être documentée. La section dédiée au site vitrine servira lors d’une mission ultérieure.

# Pilotage du développement Daxenvo AI

## Objectif et périmètre

- Construire un véritable SaaS multientreprise, professionnel, sécurisé, fiable, autonome, maintenable, évolutif et international. La qualité prime sur la vitesse et sur la consommation de tokens.
- Respecter la feuille de route officielle J1–J30 et tous les objectifs fonctionnels du jalon. Ne pas modifier le plan sans accord de Jonathan. Un J désigne un jalon, pas une durée calendaire.
- Avant chaque mission : vérifier branche, SHA distant, état local et sauvegardes ; identifier objectifs, dépendances, composants existants, risques, critères de validation et autorisations. En cas de divergence, arrêter les écritures concernées.
- Consulter le [registre des validations et réserves](docs/DEVELOPMENT_REGISTER.md). Réutiliser les acquis ; ne pas rouvrir un jalon par principe. Traiter les anomalies bloquantes et les réserves obligatoires au moment approprié, sans les oublier ni les masquer. Ne pas commencer le sous-jalon suivant sans clôture ou dérogation explicite.

## Exécution et économie des ressources

- Astra Moyen par défaut pour Work/Codex lorsque disponible ; effort supérieur uniquement si nécessaire. Charger uniquement les compétences Daxenvo pertinentes et réellement accessibles (development, database, testing, security-audit, code-review, design-system).
- Prompts complets sur les objectifs, courts sur les instructions répétitives. Un objectif, un périmètre, des critères de validation, une clôture.
- Lecture ciblée du dépôt, réutilisation des composants et preuves de tests encore applicables à la révision et au périmètre concernés. Exécuter les tests nécessaires aux changements et aux risques ; compléter les preuves manquantes. Pas d'audit général redondant, refonte facultative ou élargissement non autorisé.
- Développer en autonomie dans le périmètre autorisé, en privilégiant l'environnement local isolé, les données fictives et les fournisseurs simulés. Minimiser les manipulations manuelles. Aucun accès ou effet externe non autorisé.
- Préserver les données, l'historique, les contrats et la compatibilité des fonctionnalités validées. Préférer une architecture simple et modulaire, des entrées validées, des transactions atomiques et des opérations idempotentes.
- En fin de mission : revoir le diff, vérifier les tests pertinents (dont compilation, typage et lint pour les modifications applicatives), consigner résultats, réserves, environnement, SHA et verdict. Sauvegarder sur la branche dédiée si autorisé, vérifier le SHA distant ; si le push est impossible, préserver le travail et fournir un bundle vérifiable. En cas de quota faible, sauvegarder les acquis.
- Ne pas modifier main, forcer un push, supprimer une branche, déployer, appliquer une migration distante, activer un fournisseur réel, consommer une API payante ou modifier des secrets sans autorisation explicite correspondant à l'action et à la cible.

## Trois contrôles de sécurité bloquants

1. Isolation multiclient : RLS activées, vérifications A/B (lecture et écriture, accès directs et API concernés), permissions et moindre privilège. Ne jamais désactiver les RLS ni exposer service_role ou d'autres secrets côté client.
2. Routes API : authentification et autorisation objet par objet, validation serveur des entrées et permissions ; sécuriser les endpoints publics intentionnels.
3. Abus et consommation : rate limiting, quotas par utilisateur et entreprise, plafonds globaux et IA, protection contre concurrence abusive et rejeu. Ne pas contourner ces protections pour faire réussir un test.

Toute anomalie critique bloque le périmètre affecté. La validation d'une simulation ou d'un test local ne prouve pas une intégration réelle ni une sécurité en production.

## Clôture et production

- Distinguer développé, testé localement, validé à distance et opérationnel en production. Rattacher les preuves au SHA et à l'environnement. Ne jamais annoncer une validation, sauvegarde ou couverture non démontrée.
- Statuts : vert = objectif validé sur son périmètre ; orange = validation acquise avec travaux obligatoires restants ; rouge = anomalie bloquante ; blanc = non commencé.
- Maintenir les réserves ouvertes jusqu'à une preuve de résolution. La clôture en développement n'autorise pas une mise en production. Aucune réserve critique ni fonctionnalité indispensable ne doit rester ouverte à la commercialisation.
- La progression en nombre de jalons ne représente pas un pourcentage du volume de travail ni un niveau de préparation à la production.
