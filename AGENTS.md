# Horizon — guide pour les assistants de code

Application de budget de foyer en français : React 19 + TypeScript + Vite 8 (`render-app/`), Supabase (Postgres + RLS) pour les données.

## Commandes (depuis `render-app/`)

- `npm run dev` : serveur local (http://localhost:5173)
- `npm run format` met le code en forme (Prettier).
- `npm run format:check`, `npm run typecheck`, `npm run lint`, `npm test`, `npm run build` : à lancer tous les cinq avant chaque commit. La CI GitHub fait de même.

## Carte du code (`render-app/src/`)

- Chaque fichier commence par un commentaire qui dit son rôle : le tenir à jour, et en écrire un pour tout nouveau fichier.
- `app/` : `Budget.tsx` (coquille : données, page affichée, dialogues), `Sidebar.tsx`, `TopBar.tsx`, `navigation.ts` (registre des pages).
- `lib/` : `client.ts` (Supabase), `database.types.ts`, `money.ts` (centimes), `dates.ts`, `period.ts`, `flow.ts` (natures d'opération : ce qui compte ou non), `finance-engine.ts` (total d'un mois, seule référence pour toutes les pages).
- **Mémoire des corrections** : `hooks/useCorrections.ts` (corriger, retenir, étendre au passé, annuler), `features/classification/learning.ts` (calcul pur des règles, y compris par montant et par mois de salaire), `rule-store.ts` (seul accès à `household_merchant_rules`), `LessonToast.tsx`. Tout écran qui corrige un classement passe par là. `bank-label.ts` rend lisibles les libellés anonymes (« VIR SEPA RECU » + payeur rangé dans le détail) ; après « · », le motif n’entre jamais dans une règle. Ordre de décision : règle du foyer, virement interne reconnu, dictionnaire, ressemblance.
- `hooks/useHouseholdData.ts` : chargement et temps réel des données du foyer ; type `Entry` dans `hooks/household-data.ts`.
- `features/<domaine>/` : une page par dossier avec ses tests — `overview`, `month` (« Mon mois » : fixe et quotidien jusqu’à la transaction, `month-tree.ts` et `fixed.ts`), `forecast` (« Prévisions » : opérations régulières détectées `recurring.ts`, mois à venir `forecast.ts`), `annual` (budget annuel par poste `annual-budget.ts`, projection long terme `projection.ts`), `operations` (registre, actions groupées par lots de 500 dans `bulk.ts`), `banking` (comptes et import : `bank-import.ts` lit le fichier, `statement-source.ts` reconnaît la banque, `statement-classification.ts` propose un classement), `classification` (règles « libellé contient → catégorie » dans `household_merchant_rules` ; dictionnaire `reference-data.ts` et suggestions automatiques locales `local-suggestions.ts` / `AiCategorizationPanel.tsx`, voir `docs/ia-categorisation.md`), `budget`, `categories`, `household`, `security` (double authentification TOTP, force du mot de passe ; la migration `mfa_required` exige le niveau aal2 dès qu’un facteur est vérifié), `obligations`, `goals`, `documents`, `loans`, `reports`.
- Vue « Foyer » ou d’un membre (`lib/person-view.ts`, `components/PersonSwitch.tsx`, dans la vue d’ensemble, « Mon mois », « Prévisions » et « Bilan ») : l’argent appartient au titulaire du compte ; un virement entre membres compte dans la vue personnelle et s’annule dans celle du foyer.
- Langues et devise : dictionnaire `lib/ui-messages.ts` (clé = texte français, `en` et `ar` ; clés à `{0}`, `{1}` = messages composés). `lib/dom-translation.ts` traduit à l'affichage tout texte, infobulle et placeholder présent dans le dictionnaire, sans toucher à la mise en page ; tout nouveau texte visible doit y être ajouté (`[data-i18n-skip]` pour l'exclure). Montants avec `appCurrency()` (`lib/currency.ts`), jamais `'EUR'` en dur ; écrire « (€) » dans les libellés, le symbole est remplacé. En dev, `?lang=en` ou `?lang=ar` prévisualise une langue.
- Erreurs : toujours `errorMessage()` (`lib/errors.ts`), jamais le message brut du serveur. Questions : `confirmText()` (`lib/confirm.ts`). Fenêtres et tiroirs : `components/useDialog.ts` (clavier, Échap, saisie protégée), avec `data-autofocus` sur le premier champ.
- Couleurs : `light-dark(claire, sombre)` ou une variable de `:root` ; aucune règle par thème.
- `components/` : UI partagée (`ModuleUI.tsx`, `PeriodControl.tsx`, `Charts.tsx`). `styles/` : CSS.

## Base de données

- Migrations dans `supabase/migrations/` (appliquées en production), tests SQL dans `supabase/tests/`.
- Montants toujours en centimes entiers. Toute table est scopée par `household_id` avec RLS.
- Une migration doit être appliquée avant le frontend qui l'utilise. Préférer des changements côté interface quand c'est possible.

- Le relevé bancaire fait foi : montant, date et sens d’une opération liée à la banque sont verrouillés (trigger `check_entry_matches_bank`). Une saisie manuelle se confirme par la RPC `confirm_manual_entry`.
- Une référence bancaire ne prouve un doublon qu'avec le même montant et une date voisine ; `bank-dedup.ts` (`alignWithKnown`) reconnaît d'abord les opérations déjà importées, puis la base tranche. Un lot de 500 lignes doit rester sous 8 secondes quel que soit l'historique : chercher ligne par ligne avec un index.
- `supabase/tests/local/run.sh` reconstruit la base sur un Postgres local vide et lance tous les tests SQL.
- Une fonction `SECURITY DEFINER` appelable par un utilisateur commence par `session_meets_mfa()` (contrôlé par `supabase/tests/mfa_on_privileged_functions.sql`).
- Le dépôt est public : aucune donnée réelle du foyer dans le code, les tests ou la documentation.

## Règles de travail

- Ne jamais committer de secret ; `.env.local` contient uniquement la clé publiable.
- Une branche et une PR par sujet ; Render déploie la branche `deploy/render-supabase`.
- `.horizon-preview/` est un dossier de prototypes locaux non suivi : ne pas le committer.
- Rapport d'audit et feuille de route : voir le document « Audit Horizon — octobre 2026 ».
