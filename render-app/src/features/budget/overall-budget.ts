// One monthly cap for every screen: the category envelopes when the month has any, so editing an envelope
// moves the remaining budget at once; the global figure typed in the forecast form only fills in otherwise.
export type OverallBudget = { cents: number | null; source: 'envelopes' | 'plan' | null };
export function overallBudget(
  planExpenseCents: number | null | undefined,
  envelopes: { amount_cents: number }[],
): OverallBudget {
  if (envelopes.length)
    return { cents: envelopes.reduce((n, b) => n + b.amount_cents, 0), source: 'envelopes' };
  if (planExpenseCents != null) return { cents: planExpenseCents, source: 'plan' };
  return { cents: null, source: null };
}

/** Spending to hold against that cap. Envelopes only cover their own categories: a rent without an envelope is shown
 *  apart, it does not blow the budget of the groceries. */
export function budgetedSpending(
  source: OverallBudget['source'],
  envelopes: { category_id: string }[],
  byCategory: Map<string, number>,
  expenseCents: number,
) {
  if (source !== 'envelopes') return { counted: expenseCents, outside: 0 };
  const counted = [...new Set(envelopes.map((b) => b.category_id))].reduce(
    (n, id) => n + (byCategory.get(id) || 0),
    0,
  );
  return { counted, outside: expenseCents - counted };
}
