// Suggested budget per category for a coming month, from what the household actually spent.
import { transactionMerchantKey } from '../classification/merchant-knowledge';

type SpendEntry = {
  label?: string;
  kind: 'income' | 'expense';
  categoryId: string;
  amount: number;
  date: string;
  flowType: string;
  frequency: 'monthly' | 'annual';
};
export type CategorySuggestion = {
  categoryId: string;
  averageCents: number;
  annualShareCents: number;
  suggestedCents: number;
  months: number;
};

const monthKey = (date: string) => date.slice(0, 7);
const shiftMonth = (month: string, delta: number) => {
  const d = new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)) - 1 + delta, 1));
  return d.toISOString().slice(0, 7);
};
/** Months of history needed before « seen once » means « once a year », and from which amount. */
const LONG_HISTORY = 6,
  LARGE_CENTS = 20000;
const roundUpTo5 = (cents: number) => Math.ceil(cents / 500) * 500;

/**
 * Average of everyday spending over the last three complete months (fewer when the household is newer),
 * plus a twelfth of yearly bills paid in the last twelve months, rounded up to the next 5 €.
 * A large payment seen in a single month (property tax, yearly insurance) counts as a yearly bill: averaged over three
 * months, it would ask for four times what it costs.
 */
export function suggestCategoryBudgets(
  entries: SpendEntry[],
  categoryIds: string[],
  currentMonth: string,
): CategorySuggestion[] {
  const spending = entries.filter((e) => e.kind === 'expense' && e.flowType === 'standard');
  const windowMonths = [1, 2, 3].map((n) => shiftMonth(currentMonth, -n));
  const firstMonth = spending.map((e) => monthKey(e.date)).sort()[0];
  // Months before the first recorded operation are unknown, not zero.
  const known = firstMonth ? windowMonths.filter((m) => m >= firstMonth) : [];
  const yearStart = shiftMonth(currentMonth, -12);
  const payee = (e: SpendEntry) => transactionMerchantKey(e.label || '') || '',
    monthsOf = new Map<string, Set<string>>();
  for (const e of spending)
    if (monthKey(e.date) >= yearStart && payee(e))
      monthsOf.set(payee(e), (monthsOf.get(payee(e)) || new Set()).add(monthKey(e.date)));
  const longHistory = Boolean(firstMonth) && firstMonth <= shiftMonth(currentMonth, -LONG_HISTORY);
  const isYearly = (e: SpendEntry) =>
    e.frequency === 'annual' ||
    (longHistory && e.amount >= LARGE_CENTS && monthsOf.get(payee(e))?.size === 1);
  return categoryIds.map((categoryId) => {
    const own = spending.filter((e) => e.categoryId === categoryId);
    const everyday = own
      .filter((e) => !isYearly(e) && known.includes(monthKey(e.date)))
      .reduce((n, e) => n + e.amount, 0);
    const yearly = own
      .filter((e) => isYearly(e) && monthKey(e.date) >= yearStart && monthKey(e.date) < currentMonth)
      .reduce((n, e) => n + e.amount, 0);
    const averageCents = known.length ? Math.round(everyday / known.length) : 0,
      annualShareCents = Math.round(yearly / 12);
    return {
      categoryId,
      averageCents,
      annualShareCents,
      suggestedCents: averageCents + annualShareCents > 0 ? roundUpTo5(averageCents + annualShareCents) : 0,
      months: known.length,
    };
  });
}
export const nextMonth = (month: string) => shiftMonth(month, 1);
