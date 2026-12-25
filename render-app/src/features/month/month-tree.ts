import { budgetMonth } from '../../lib/period';
import type { Entry } from '../../hooks/household-data';

// One month, from the overall result down to each operation. Amounts are signed (money in +, money out −) so that
// every level is exactly the sum of the level below, and the counted groups add up to what is left of the month.
// `betweenMembers` is only given in a personal view: there, money sent to the other member counts,
// and a transfer sent every month is one of the person's fixed expenses.
export type GroupKey =
  | 'income'
  | 'fixed'
  | 'daily'
  | 'members'
  | 'refunds'
  | 'savings'
  | 'loans'
  | 'review'
  | 'transfers'
  | 'planned';
export const uncounted: GroupKey[] = ['review', 'transfers', 'planned'];
type MonthEntry = Pick<
  Entry,
  | 'id'
  | 'kind'
  | 'amount'
  | 'date'
  | 'frequency'
  | 'incomeAllocation'
  | 'flowType'
  | 'categoryId'
  | 'category'
>;
export type MonthCategory<T> = { categoryId: string; label: string; cents: number; entries: T[] };
export type MonthGroup<T> = { cents: number; entries: T[]; categories: MonthCategory<T>[] };

export const signed = (e: Pick<Entry, 'kind' | 'amount'>) => (e.kind === 'income' ? e.amount : -e.amount);
export function groupOf(
  e: MonthEntry,
  today: string,
  isFixed: (id: string) => boolean,
  betweenMembers?: Set<string>,
): GroupKey {
  if (e.date > today) return 'planned';
  switch (e.flowType) {
    case 'transfer':
      return !betweenMembers?.has(e.id)
        ? 'transfers'
        : e.kind === 'expense' && isFixed(e.id)
          ? 'fixed'
          : 'members';
    case 'refund':
      return 'refunds';
    case 'savings':
    case 'investment':
      return 'savings';
    case 'loan':
      return 'loans';
    case 'review':
      return 'review';
    default:
      return e.kind === 'income' ? 'income' : isFixed(e.id) ? 'fixed' : 'daily';
  }
}
const total = (rows: Pick<Entry, 'kind' | 'amount'>[]) => rows.reduce((n, e) => n + signed(e), 0);
export function monthTree<T extends MonthEntry>(
  entries: T[],
  month: string,
  today: string,
  isFixed: (id: string) => boolean = () => false,
  betweenMembers?: Set<string>,
): { groups: Record<GroupKey, MonthGroup<T>>; result: number } {
  const keys: GroupKey[] = [
      'income',
      'fixed',
      'daily',
      'members',
      'refunds',
      'savings',
      'loans',
      ...uncounted,
    ],
    own = entries.filter((e) => budgetMonth(e) === month);
  const groups = Object.fromEntries(
    keys.map((key) => {
      const rows = own
          .filter((e) => groupOf(e, today, isFixed, betweenMembers) === key)
          .sort((a, b) => b.date.localeCompare(a.date) || b.amount - a.amount),
        byCategory = new Map<string, T[]>();
      for (const e of rows) byCategory.set(e.categoryId, [...(byCategory.get(e.categoryId) || []), e]);
      return [
        key,
        {
          cents: total(rows),
          entries: rows,
          categories: [...byCategory]
            .map(([categoryId, list]) => ({
              categoryId,
              label: list[0].category,
              cents: total(list),
              entries: list,
            }))
            .sort((a, b) => Math.abs(b.cents) - Math.abs(a.cents) || a.label.localeCompare(b.label)),
        },
      ];
    }),
  ) as Record<GroupKey, MonthGroup<T>>;
  return {
    groups,
    result: keys.filter((k) => !uncounted.includes(k)).reduce((n, k) => n + groups[k].cents, 0),
  };
}
