import type { FlowType } from '../../lib/flow';
import {
  closeAmounts,
  matchMerchantRule,
  transactionMerchantKey,
  type MerchantKnowledgeRule,
} from './merchant-knowledge';

// Mémoire des corrections. Quand le foyer corrige une opération, sa décision devient une règle qui s'applique aux
// prochains imports et peut corriger les opérations passées. Calcul pur : l'enregistrement est dans rule-store.ts.

export type Classified = {
  id: string;
  kind: 'income' | 'expense';
  label: string;
  amount: number;
  date: string;
  categoryId: string;
  subcategoryId: string | null;
  flowType: FlowType;
  incomeAllocation: 'calendar' | 'next_month';
};
/** « payee » : toutes les opérations de ce payeur ; « amount » : seulement autour du montant corrigé. */
export type RuleScope = 'payee' | 'amount';

/** Vrai si la correction porte sur le classement (et pas seulement sur la date, le libellé ou la personne). */
export function classificationChanged(before: Classified, after: Classified): boolean {
  return (
    before.categoryId !== after.categoryId ||
    (before.subcategoryId || null) !== (after.subcategoryId || null) ||
    before.flowType !== after.flowType ||
    before.incomeAllocation !== after.incomeAllocation
  );
}

const decision = (e: Classified) => `${e.categoryId}|${e.flowType}`;
const ruleFor = (e: Classified, key: string, amountCents: number | null): MerchantKnowledgeRule => ({
  merchant_key: key,
  merchant_label: key,
  kind: e.kind,
  category_id: e.categoryId,
  subcategory_id: e.subcategoryId || null,
  flow_type: e.flowType,
  sample_count: 1,
  amount_cents: amountCents,
  // Un seul salaire « mois suivant » suffit à le retenir ; « mois du versement » est le comportement normal.
  income_allocation:
    e.kind === 'income' && e.flowType === 'standard' && e.incomeAllocation === 'next_month'
      ? 'next_month'
      : null,
});

/** Corriger la sous-catégorie d'un salaire versé en début de mois ne fait pas oublier « compte le mois suivant », qui ne
 *  concerne que les versements de fin de mois. */
function keepNextMonth(
  rule: MerchantKnowledgeRule,
  corrected: Classified[],
  rules: MerchantKnowledgeRule[],
): MerchantKnowledgeRule {
  const before = rules.find((r) => ruleKey(r) === ruleKey(rule)),
    late = corrected.some(
      (e) => Number(e.date.slice(8, 10)) >= 16 && matchMerchantRule(e.label, e.kind, [rule], e.amount),
    );
  return before?.income_allocation === 'next_month' &&
    before.flow_type === rule.flow_type &&
    rule.flow_type === 'standard' &&
    !late
    ? { ...rule, income_allocation: 'next_month' }
    : rule;
}

/** Le foyer a déjà décidé ce classement : une de ses règles dit la même chose. */
const confirmed = (e: Classified, rules: MerchantKnowledgeRule[]) => {
  const rule = matchMerchantRule(e.label, e.kind, rules, e.amount);
  return Boolean(rule && rule.category_id === e.categoryId && (rule.flow_type || e.flowType) === e.flowType);
};

/**
 * Règles à retenir d'opérations que le foyer vient de corriger (dans leur état corrigé).
 * Une règle vaut pour tout le payeur, sauf si l'historique confirme un autre classement pour des montants
 * différents : elle est alors limitée au montant corrigé. La dernière correction l'emporte toujours.
 * Un classement automatique que personne n'a confirmé ne limite rien, sauf pour l'argent reçu ou une autre nature :
 * un employeur verse un salaire et rembourse des frais, un commerçant ne vend qu'une sorte de chose.
 */
export function rulesFromCorrections(
  corrected: Classified[],
  rules: MerchantKnowledgeRule[],
  history: Classified[],
  forcedScope?: RuleScope,
): MerchantKnowledgeRule[] {
  const groups = new Map<string, Classified[]>();
  for (const e of corrected) {
    // « À vérifier » n'est pas une décision, et un prêt dépend d'un emprunteur précis.
    if (e.flowType === 'review' || e.flowType === 'loan') continue;
    const key = transactionMerchantKey(e.label);
    if (key) groups.set(`${e.kind}|${key}`, [...(groups.get(`${e.kind}|${key}`) || []), e]);
  }
  const learned: MerchantKnowledgeRule[] = [];
  for (const [id, group] of groups) {
    const key = id.slice(id.indexOf('|') + 1),
      kind = group[0].kind,
      recent = [...group].sort((a, b) => b.date.localeCompare(a.date));
    const settled = history.filter(
      (h) =>
        !group.some((e) => e.id === h.id) &&
        h.kind === kind &&
        // Un salaire encore « à vérifier » suffit à limiter la règle d'un petit remboursement du même employeur, et
        // un petit versement « à vérifier » empêche la règle du salaire de l'emporter avec lui.
        (h.flowType !== 'review' ||
          (kind === 'income' &&
            (recent[0].flowType !== 'standard' || group.every((e) => h.amount * 2 < e.amount)))) &&
        transactionMerchantKey(h.label) === key &&
        (kind === 'income' || h.flowType !== recent[0].flowType || confirmed(h, rules)),
    );
    const unanimous = new Set(group.map(decision)).size === 1,
      contradicted =
        settled.some(
          (h) => decision(h) !== decision(recent[0]) && !group.some((e) => closeAmounts(e.amount, h.amount)),
        ) ||
        // Une règle « salaire » du même payeur n'est pas remplacée par la règle d'un remboursement, ni l'inverse.
        (kind === 'income' &&
          rules.some(
            (r) =>
              r.kind === kind &&
              r.merchant_key === key &&
              !r.amount_cents &&
              (r.flow_type || 'standard') !== recent[0].flowType,
          ));
    if (forcedScope ? forcedScope === 'payee' && unanimous : unanimous && !contradicted) {
      learned.push(ruleFor(recent[0], key, null));
      continue;
    }
    // Une règle par montant ; deux décisions opposées pour des montants proches ne s'apprennent pas.
    const done: Classified[] = [];
    for (const e of recent) {
      if (done.some((d) => closeAmounts(d.amount, e.amount))) continue;
      done.push(e);
      if (group.some((o) => closeAmounts(o.amount, e.amount) && decision(o) !== decision(e))) continue;
      const known = rules
        .filter(
          (r) =>
            r.kind === kind &&
            r.merchant_key === key &&
            r.amount_cents &&
            closeAmounts(r.amount_cents, e.amount),
        )
        .sort((a, b) => Math.abs(a.amount_cents! - e.amount) - Math.abs(b.amount_cents! - e.amount))[0];
      const rule = ruleFor(e, key, known?.amount_cents || e.amount);
      // Deux corrections proches d'une même règle ne l'écrivent qu'une fois : la plus récente.
      if (!learned.some((l) => ruleKey(l) === ruleKey(rule))) learned.push(rule);
    }
  }
  // Une règle qui ne reconnaîtrait pas l'opération corrigée ne servirait à rien : ne pas annoncer qu'elle est retenue.
  return learned
    .filter((rule) =>
      corrected.some((e) => e.kind === rule.kind && matchMerchantRule(e.label, e.kind, [rule], e.amount)),
    )
    .map((rule) => keepNextMonth(rule, corrected, rules));
}

/**
 * Anciennes règles qui passeraient encore avant la correction (expression plus longue, ou montant proche) et diraient
 * autre chose. Il faut les retirer, sinon Horizon referait la même erreur.
 */
export function outdatedRules(
  corrected: Classified[],
  learned: MerchantKnowledgeRule[],
  known: MerchantKnowledgeRule[],
): MerchantKnowledgeRule[] {
  const learnedKeys = new Set(learned.map(ruleKey)),
    outdated: MerchantKnowledgeRule[] = [];
  let current = [...known.filter((rule) => !learnedKeys.has(ruleKey(rule))), ...learned];
  for (const e of corrected) {
    // Rien n'a été retenu pour cette opération : les règles existantes gardent leur sens.
    if (!matchMerchantRule(e.label, e.kind, learned, e.amount)) continue;
    for (;;) {
      const winner = matchMerchantRule(e.label, e.kind, current, e.amount);
      if (!winner || learnedKeys.has(ruleKey(winner))) break;
      outdated.push(winner);
      current = current.filter((rule) => rule !== winner);
    }
  }
  return outdated;
}

/** Mois du budget d'un revenu : une règle « mois suivant » ne vaut que pour un versement en seconde moitié de mois. */
export function allocationFor(
  rule: Pick<MerchantKnowledgeRule, 'income_allocation'> | null,
  date: string,
  flowType: string,
): 'calendar' | 'next_month' {
  return rule?.income_allocation === 'next_month' &&
    flowType === 'standard' &&
    Number(date.slice(8, 10)) >= 16
    ? 'next_month'
    : 'calendar';
}

export type Patch = {
  category_id: string;
  subcategory_id: string | null;
  flow_type: FlowType;
  income_allocation: 'calendar' | 'next_month';
};
export type RulePlan = { matched: number; changes: { patch: Patch; ids: string[] }[] };

/** Réunit les opérations qui reçoivent la même modification, pour les enregistrer ensemble. */
export function groupUpdates(updates: { id: string; patch: Patch }[]): RulePlan['changes'] {
  const groups = new Map<string, { patch: Patch; ids: string[] }>();
  for (const { id, patch } of updates) {
    const key = JSON.stringify(patch),
      group = groups.get(key) || { patch, ids: [] };
    group.ids.push(id);
    groups.set(key, group);
  }
  return [...groups.values()];
}

/** Opérations dont le classement s'écarte de la règle qui leur correspond, regroupées par modification à faire. */
export function planRuleApplication(
  entries: readonly Classified[],
  rules: MerchantKnowledgeRule[],
  only?: MerchantKnowledgeRule[],
): RulePlan {
  const updates: { id: string; patch: Patch }[] = [],
    wanted = only && new Set(only.map(ruleKey));
  let matched = 0;
  for (const e of entries) {
    if (e.flowType === 'loan') continue;
    const rule = matchMerchantRule(e.label, e.kind, rules, e.amount);
    if (!rule || (wanted && !wanted.has(ruleKey(rule)))) continue;
    matched++;
    const flowType = rule.flow_type || e.flowType,
      patch: Patch = {
        category_id: rule.category_id,
        // Une règle sans sous-catégorie ne retire pas celle de l'opération, tant que la catégorie reste la même.
        subcategory_id:
          rule.subcategory_id || (rule.category_id === e.categoryId ? e.subcategoryId || null : null),
        flow_type: flowType,
        // Une règle muette sur le mois garde le choix déjà fait pour cette opération.
        income_allocation:
          flowType !== 'standard'
            ? 'calendar'
            : rule.income_allocation
              ? allocationFor(rule, e.date, flowType)
              : e.incomeAllocation,
      };
    if (
      patch.category_id === e.categoryId &&
      patch.subcategory_id === (e.subcategoryId || null) &&
      patch.flow_type === e.flowType &&
      patch.income_allocation === e.incomeAllocation
    )
      continue;
    updates.push({ id: e.id, patch });
  }
  return { matched, changes: groupUpdates(updates) };
}
export const changedIds = (plan: RulePlan) => plan.changes.flatMap((c) => c.ids);

/** Identité d'une règle : sens, expression et montant de référence éventuel. */
export const ruleKey = (rule: Pick<MerchantKnowledgeRule, 'kind' | 'merchant_key' | 'amount_cents'>) =>
  `${rule.kind}:${rule.merchant_key}:${rule.amount_cents || ''}`;
