import { errorMessage } from '../lib/errors';
import { useEffect, useState } from 'react';
import { supabase } from '../lib/client';
import type { Entry } from './household-data';
import {
  changedIds,
  classificationChanged,
  outdatedRules,
  planRuleApplication,
  ruleKey,
  rulesFromCorrections,
  type Classified,
  type RulePlan,
  type RuleScope,
} from '../features/classification/learning';
import type { MerchantKnowledgeRule } from '../features/classification/merchant-knowledge';
import { applyRulePlan, deleteRules, loadRules, saveRules } from '../features/classification/rule-store';

// Correction d'une opération et mémoire de cette correction. Chaque écran passe par ici : une correction faite dans
// « Mon mois », dans le registre ou dans la fiche s'apprend de la même façon, et s'annule de la même façon.

export type Correction = Partial<
  Pick<Entry, 'categoryId' | 'subcategoryId' | 'flowType' | 'incomeAllocation'>
>;
/** Ce qui vient d'être retenu : assez d'informations pour l'expliquer, l'étendre au passé ou l'annuler. */
export type Lesson = {
  corrected: Classified[];
  rules: MerchantKnowledgeRule[];
  /** Règles remplacées par la leçon, remises en place si on l'annule. */
  replaced: MerchantKnowledgeRule[];
  /** Opérations passées que la nouvelle règle classerait autrement. */
  past: RulePlan;
  /** Le choix « tous les montants / autour de ce montant » n'a de sens que pour un seul payeur. */
  scope: RuleScope | null;
};

export function useCorrections({
  householdId,
  userId,
  entries,
  refreshVersion,
  reload,
}: {
  householdId: string;
  userId: string;
  entries: Entry[];
  refreshVersion: number;
  reload: () => Promise<unknown>;
}) {
  const [rules, setRules] = useState<MerchantKnowledgeRule[]>([]),
    [lesson, setLesson] = useState<Lesson | null>(null),
    [busy, setBusy] = useState(false),
    [error, setError] = useState('');

  // Les règles servent aussi à proposer une catégorie pendant la saisie. Sans elles, la saisie reste possible.
  useEffect(() => {
    let live = true;
    setRules([]);
    if (householdId)
      void loadRules(householdId).then(
        (rows) => live && setRules(rows),
        () => {},
      );
    return () => {
      live = false;
    };
  }, [householdId, refreshVersion]);

  /** Retient des opérations déjà corrigées, et prépare ce qui changerait dans le passé. */
  async function learn(corrected: Classified[], forcedScope?: RuleScope) {
    const known = await loadRules(householdId),
      rules = rulesFromCorrections(corrected, known, entries, forcedScope);
    if (!rules.length) {
      setLesson(null);
      return;
    }
    const keys = new Set(rules.map(ruleKey)),
      outdated = outdatedRules(corrected, rules, known),
      after = [...known.filter((rule) => !keys.has(ruleKey(rule)) && !outdated.includes(rule)), ...rules],
      fixed = new Map(corrected.map((e) => [e.id, e]));
    // Enregistrer avant de retirer : une coupure entre les deux ne perd jamais une règle.
    await saveRules(householdId, userId, rules);
    await deleteRules(householdId, outdated);
    setLesson({
      corrected,
      rules,
      replaced: known.filter((rule) => keys.has(ruleKey(rule)) || outdated.includes(rule)),
      past: planRuleApplication(
        entries.map((e) => fixed.get(e.id) || e),
        after,
        rules,
      ),
      scope: rules.length === 1 ? (rules[0].amount_cents ? 'amount' : 'payee') : null,
    });
  }

  /** Remet les règles d'avant la leçon, puis retire celles qu'elle avait ajoutées. */
  async function restore({ rules: added, replaced }: Lesson) {
    const kept = new Set(replaced.map(ruleKey));
    await saveRules(householdId, userId, replaced);
    await deleteRules(
      householdId,
      added.filter((rule) => !kept.has(ruleKey(rule))),
    );
  }

  /** Une leçon qui échoue n'annule jamais la correction : elle est seulement signalée. */
  async function remember(corrected: Classified[], forcedScope?: RuleScope) {
    try {
      await learn(corrected, forcedScope);
    } catch {
      setLesson(null);
      setError('La correction est enregistrée, mais elle n’a pas pu être mémorisée.');
    }
  }

  async function run(task: () => Promise<void>) {
    if (busy) return false;
    setBusy(true);
    setError('');
    try {
      await task();
      return true;
    } catch (e) {
      setError(errorMessage(e, 'Correction impossible.'));
      return false;
    } finally {
      setBusy(false);
    }
  }

  return {
    /** Règles du foyer, à jour après chaque actualisation. */
    rules,
    lesson,
    busy,
    error,
    remember,
    dismiss: () => {
      setLesson(null);
      setError('');
    },
    /** Corrige une opération, recharge les chiffres et retient la décision. */
    correct: (entry: Entry, change: Correction) =>
      run(async () => {
        const after: Entry = { ...entry, ...change };
        if (after.flowType !== 'standard') after.incomeAllocation = 'calendar';
        if (!classificationChanged(entry, after)) return;
        const { data, error } = await supabase
          .from('entries')
          .update({
            category_id: after.categoryId,
            subcategory_id: after.subcategoryId,
            flow_type: after.flowType,
            income_allocation: after.incomeAllocation,
          })
          .eq('id', entry.id)
          .eq('household_id', householdId)
          .select('id')
          .maybeSingle();
        if (error) throw error;
        if (!data) throw Error('Modification impossible : opération introuvable ou droits insuffisants.');
        await remember([after]);
        await reload();
      }),
    /** Étend la leçon aux opérations passées qui s'en écartent. */
    applyToPast: () =>
      run(async () => {
        if (!lesson || !changedIds(lesson.past).length) return;
        await applyRulePlan(householdId, lesson.past);
        setLesson(null);
        await reload();
      }),
    /** Remet les règles d'avant ; la correction de l'opération elle-même est conservée. */
    forget: () =>
      run(async () => {
        if (!lesson) return;
        await restore(lesson);
        setLesson(null);
      }),
    changeScope: (scope: RuleScope) =>
      run(async () => {
        if (!lesson || lesson.scope === scope) return;
        await restore(lesson);
        await learn(lesson.corrected, scope);
      }),
  };
}
