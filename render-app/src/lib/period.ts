import type { FlowType } from './flow';

// Mois du budget. Un salaire versé en fin de mois peut compter dans le mois suivant, celui qu'il finance.

export type BudgetEntry = {
  date: string;
  kind: 'income' | 'expense';
  amount: number;
  frequency: 'monthly' | 'annual';
  incomeAllocation: 'calendar' | 'next_month';
  flowType?: FlowType;
};
export function nextMonth(date: string): string {
  const year = Number(date.slice(0, 4)),
    month = Number(date.slice(5, 7));
  return month === 12 ? `${year + 1}-01` : `${year}-${String(month + 1).padStart(2, '0')}`;
}
export function budgetMonth(entry: BudgetEntry): string {
  return entry.kind === 'income' &&
    (entry.flowType || 'standard') === 'standard' &&
    entry.incomeAllocation === 'next_month'
    ? nextMonth(entry.date)
    : entry.date.slice(0, 7);
}
export function annualProvision(entry: BudgetEntry, month: string): number {
  if (
    entry.kind !== 'expense' ||
    entry.frequency !== 'annual' ||
    entry.date.slice(0, 4) !== month.slice(0, 4)
  )
    return 0;
  const index = Number(month.slice(5, 7)) - 1;
  return Math.floor(entry.amount / 12) + (index < entry.amount % 12 ? 1 : 0);
}
export function monthlyForecast(entries: BudgetEntry[], month: string) {
  return {
    income: entries
      .filter(
        (e) => e.kind === 'income' && (e.flowType || 'standard') === 'standard' && budgetMonth(e) === month,
      )
      .reduce((sum, e) => sum + e.amount, 0),
    expense:
      entries
        .filter(
          (e) =>
            e.kind === 'expense' &&
            (e.flowType || 'standard') === 'standard' &&
            e.frequency === 'monthly' &&
            budgetMonth(e) === month,
        )
        .reduce((sum, e) => sum + e.amount, 0) +
      entries.reduce(
        (sum, e) => sum + ((e.flowType || 'standard') === 'standard' ? annualProvision(e, month) : 0),
        0,
      ),
  };
}
export function shiftMonth(value: string, offset: number): string {
  const year = Number(value.slice(0, 4)),
    month = Number(value.slice(5, 7));
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(value) || !Number.isInteger(offset)) return value;
  const absolute = year * 12 + month - 1 + offset;
  const y = Math.floor(absolute / 12),
    m = (((absolute % 12) + 12) % 12) + 1;
  if (y < 1 || y > 9999) return value;
  return `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}`;
}
export function monthOverview(
  entries: BudgetEntry[],
  plans: { month: string; income_cents: number; expense_cents: number }[],
  month: string,
) {
  const matching = entries.filter((e) => budgetMonth(e) === month);
  const income = matching
      .filter((e) => e.kind === 'income' && (e.flowType || 'standard') === 'standard')
      .reduce((s, e) => s + e.amount, 0),
    expense = matching
      .filter((e) => e.kind === 'expense' && (e.flowType || 'standard') === 'standard')
      .reduce((s, e) => s + e.amount, 0);
  const plan = plans.find((p) => p.month === month + '-01');
  return {
    hasEntries: matching.length > 0,
    income,
    expense,
    plan: plan ? { income: Number(plan.income_cents), expense: Number(plan.expense_cents) } : null,
  };
}

/** Copies a saved plan first; otherwise keeps monthly spending and the target year’s provisions. */
export function suggestMonthlyBudget(
  entries: BudgetEntry[],
  plans: { month: string; income_cents: number; expense_cents: number }[],
  month: string,
) {
  const previous = shiftMonth(month, -1),
    plan = plans.find((p) => p.month === previous + '-01');
  if (plan) return { income: plan.income_cents, expense: plan.expense_cents };
  const prior = monthlyForecast(entries, previous);
  const provision = (key: string) =>
    entries.reduce(
      (sum, e) => sum + ((e.flowType || 'standard') === 'standard' ? annualProvision(e, key) : 0),
      0,
    );
  return { income: prior.income, expense: prior.expense - provision(previous) + provision(month) };
}
