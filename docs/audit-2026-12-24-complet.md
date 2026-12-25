# Audit complet — 24 décembre 2026 (soir)

Suite de `audit-2026-12-24.md`. Portée : tout le code de `render-app/src`, les calculs, l'apprentissage du classement,
les droits de la base. Aucune donnée personnelle n'est reproduite ici.

## Ce qui empêchait l'app d'apprendre

| Constat | Correction |
| --- | --- |
| Contredire une règle pendant un import gardait l'ancienne règle | La dernière correction remplace toujours l'ancienne |
| Une règle ignorait le montant : un payeur ne pouvait pas être à la fois un salaire et un petit remboursement | Règle « tous les montants » ou « autour de ce montant » (25 %) |
| Une règle confirmée était ignorée si le commerçant avait été classé de deux façons par le passé | La règle du foyer passe avant toute déduction |
| Un virement deviné « interne » passait avant le choix du foyer | Même correction |
| Le salaire de fin de mois devait être déplacé à la main chaque mois | La règle retient « compter au mois suivant », pour un versement à partir du 16 |
| Modifier seulement la date ou la personne créait quand même une règle | Une règle n'est créée que si le classement change |
| « Annuler » supprimait la règle sans remettre la précédente | L'ancienne règle est restaurée |
| Les actions groupées n'apprenaient rien ; la saisie manuelle ignorait les règles | Les deux passent par la même mémoire |
| Le nom du mois faisait partie de la règle (« loyer novembre ») | Il est retiré du libellé retenu |

## Chiffres

- Les virements entre membres déjà comptés comme dépense ou revenu n'étaient jamais signalés. « Mon mois » les signale et le registre les classe en une fois.
- « Vue d'ensemble » et « Bilan » ne connaissaient pas la vue personnelle. Un test garantit le même reste sur les trois pages, pour chaque membre.
- Le filtre « Personne » du registre suivait « pour qui », pas « argent de qui » : ses totaux ne correspondaient pas à la vue personnelle.
- Modifier un virement mensuel par la fiche effaçait sa marque « dépense fixe ».
- « Mon mois » explique son total ligne par ligne et permet de classer sur place les opérations à vérifier.

## Sécurité

- Neuf fonctions `SECURITY DEFINER` ignoraient la double authentification, dont la suppression des données bancaires. Une session ouverte par mot de passe seul pouvait les appeler. Migration `mfa_on_privileged_functions`, et test qui l'interdit à l'avenir.
- Les noms réels présents dans des tests sont remplacés par des noms fictifs. Ils restent dans l'historique Git.
- Outil de lint mis à jour : aucune vulnérabilité connue restante dans les dépendances.

## Organisation du code

- Code mis en forme par Prettier, contrôlé en CI, comme l'absence d'import ou de variable inutilisés.
- `Budget.tsx` découpé (menu, barre du haut, réglages du budget, fiche d'opération, corrections) ; page Banque découpée en cinq modules.
- Code mort retiré. Un commentaire de rôle en tête de chaque fichier.

## Reste à faire

- La page Banque reste le plus gros fichier : l'aperçu d'import pourrait devenir un composant à part.
- Dans Supabase Auth, activer la protection contre les mots de passe compromis (réglage du propriétaire).
- Une règle créée avant cette version garde sa portée « tous les montants » jusqu'à la prochaine correction.
