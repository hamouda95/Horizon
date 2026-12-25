import { supabase } from '../../lib/client';
import type { MerchantKnowledgeRule } from './merchant-knowledge';
import type { RulePlan } from './learning';

// Seul point de lecture et d'écriture des règles du foyer (table household_merchant_rules).

const RULE_COLUMNS =
  'merchant_key,merchant_label,kind,category_id,subcategory_id,sample_count,flow_type,amount_cents,income_allocation';
/** Une adresse trop longue est refusée par le serveur : les identifiants partent par lots. */
const IDS_PER_REQUEST = 100;

export async function loadRules(householdId: string): Promise<MerchantKnowledgeRule[]> {
  const { data, error } = await supabase
    .from('household_merchant_rules')
    .select(RULE_COLUMNS)
    .eq('household_id', householdId)
    .order('merchant_label');
  if (error) throw error;
  return (data || []) as MerchantKnowledgeRule[];
}

/** Ajoute les règles, ou remplace celles qui ont la même expression, le même sens et le même montant. */
export async function saveRules(householdId: string, userId: string, rules: MerchantKnowledgeRule[]) {
  if (!rules.length) return;
  const { error } = await supabase.from('household_merchant_rules').upsert(
    rules.map((rule) => ({
      household_id: householdId,
      created_by: userId,
      merchant_key: rule.merchant_key,
      merchant_label: rule.merchant_label.slice(0, 120),
      kind: rule.kind,
      category_id: rule.category_id,
      subcategory_id: rule.subcategory_id,
      flow_type: rule.flow_type ?? null,
      sample_count: rule.sample_count,
      amount_cents: rule.amount_cents ?? null,
      income_allocation: rule.income_allocation ?? null,
      updated_at: new Date().toISOString(),
    })),
    { onConflict: 'household_id,merchant_key,kind,amount_cents' },
  );
  if (error) throw error;
}

export async function deleteRules(householdId: string, rules: MerchantKnowledgeRule[]) {
  for (const rule of rules) {
    const query = supabase
      .from('household_merchant_rules')
      .delete()
      .eq('household_id', householdId)
      .eq('kind', rule.kind)
      .eq('merchant_key', rule.merchant_key);
    const { error } = await (rule.amount_cents
      ? query.eq('amount_cents', rule.amount_cents)
      : query.is('amount_cents', null));
    if (error) throw error;
  }
}

/** Applique un plan aux opérations. Montant, date et libellé ne changent jamais : le relevé bancaire fait foi. */
export async function applyRulePlan(householdId: string, plan: RulePlan): Promise<number> {
  let done = 0;
  for (const { patch, ids } of plan.changes)
    for (let i = 0; i < ids.length; i += IDS_PER_REQUEST) {
      const { data, error } = await supabase
        .from('entries')
        .update(patch)
        .eq('household_id', householdId)
        .in('id', ids.slice(i, i + IDS_PER_REQUEST))
        .select('id');
      if (error) throw error;
      done += data?.length || 0;
    }
  return done;
}
