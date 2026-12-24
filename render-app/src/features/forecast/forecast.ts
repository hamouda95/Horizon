import { budgetMonth, shiftMonth } from '../../lib/period';
import type { Entry } from '../../hooks/household-data';
import { lineMonth, type BudgetLine } from '../annual/annual-budget';
import { detectRecurring, type Recurring } from './recurring';
import { memberTransfers } from '../../lib/person-view';

// Calcul des mois à venir à partir des opérations régulières, des choix du foyer et du budget annuel.

export type ForecastItem = {
  id: string;
  kind: 'income' | 'expense';
  label: string;
  category_id: string | null;
  amount_cents: number;
  cadence: 'monthly' | 'yearly';
  start_month: string;
  end_month: string | null;
  match_key: string | null;
  status: 'active' | 'ignored';
  person_id: string | null;
  between_members: boolean;
};
export type Source = 'saved' | 'detected';
export type FixedItem = {
  id: string;
  source: Source;
  kind: 'income' | 'expense';
  label: string;
  categoryId: string | null;
  amount: number;
  cadence: 'monthly' | 'yearly';
  start: string;
  end: string | null;
  months?: number;
  matchKey: string | null;
  personId: string | null;
  betweenMembers: boolean;
};
export type Detection = Recurring & { personId: string | null; betweenMembers: boolean };

/** A detection already handled by the household: same key, or the same item after its amount moved a little. */
export function savedMatch(detected: Recurring, items: ForecastItem[]) {
  const stem = (key: string) => key.slice(0, key.lastIndexOf('|'));
  return (
    items.find((i) => i.match_key === detected.key) ||
    items.find(
      (i) =>
        i.match_key &&
        stem(i.match_key) === stem(detected.key) &&
        Math.abs(i.amount_cents - detected.amount) <= detected.amount * 0.25,
    )
  );
}
/** `person` keeps the items of one member; in the household, money moving between members is left out.
 *  Saved items first; sure detections count until corrected; possible ones only wait in `pending`. */
export function fixedItems(items: ForecastItem[], detected: Detection[], firstMonth: string, person = '') {
  const visible = (i: { person_id: string | null; between_members: boolean }) =>
    person ? i.person_id === person : !i.between_members;
  const saved = items
    .filter((i) => i.status === 'active' && visible(i))
    .map((i): FixedItem => ({
      id: i.id,
      source: 'saved',
      kind: i.kind,
      label: i.label,
      categoryId: i.category_id,
      amount: i.amount_cents,
      cadence: i.cadence,
      start: i.start_month.slice(0, 7),
      end: i.end_month ? i.end_month.slice(0, 7) : null,
      matchKey: i.match_key,
      personId: i.person_id,
      betweenMembers: i.between_members,
    }));
  const open = detected.filter(
      (d) => visible({ person_id: d.personId, between_members: d.betweenMembers }) && !savedMatch(d, items),
    ),
    asItem = (d: Detection): FixedItem => ({
      id: d.key,
      source: 'detected',
      kind: d.kind,
      label: d.label,
      categoryId: d.categoryId,
      amount: d.amount,
      cadence: 'monthly',
      start: firstMonth,
      end: null,
      months: d.months,
      matchKey: d.key,
      personId: d.personId,
      betweenMembers: d.betweenMembers,
    });
  return {
    fixed: [...saved, ...open.filter((d) => d.confidence === 'sure').map(asItem)],
    pending: open.filter((d) => d.confidence === 'possible').map(asItem),
  };
}
export function appliesTo(item: FixedItem, month: string) {
  return (
    month >= item.start &&
    (!item.end || month <= item.end) &&
    (item.cadence === 'monthly' || month.slice(5) === item.start.slice(5))
  );
}

/** Regular operations with their holder, plus the regular transfers between members, which only personal views count. */
export function detections(
  entries: Entry[],
  accountId: (entry: Entry) => string | undefined,
  ownerOf: (entry: Entry) => string | null,
  people: { id: string; name: string }[],
  today: string,
): Detection[] {
  const byId = new Map(entries.map((e) => [e.id, e])),
    owner = (d: Recurring) => {
      const last = d.ids.map((id) => byId.get(id)!).find((e) => e.date === d.lastDate);
      return last ? ownerOf(last) : null;
    },
    between = memberTransfers(entries, ownerOf, people);
  const usual = detectRecurring(
    entries,
    accountId,
    people.map((p) => p.name),
    today,
  ).map((d): Detection => ({ ...d, personId: owner(d), betweenMembers: false }));
  const internal = people.flatMap((p) =>
    detectRecurring(
      entries
        .filter((e) => ownerOf(e) === p.id)
        .map((e) => ({ ...e, flowType: between.has(e.id) ? ('standard' as const) : ('transfer' as const) })),
      accountId,
      [],
      today,
    ).map((d): Detection => ({ ...d, key: `${p.id}|${d.key}`, personId: p.id, betweenMembers: true })),
  );
  return [...usual, ...internal];
}

type SpendEntry = Pick<Entry, 'kind' | 'amount' | 'date' | 'flowType' | 'frequency' | 'incomeAllocation'>;
/** Median everyday spending of the last three complete months that hold operations. */
export function usualSpending(entries: SpendEntry[], currentMonth: string): number | null {
  const totals = [1, 2, 3]
    .map((n) =>
      entries
        .filter(
          (e) =>
            e.kind === 'expense' &&
            e.flowType === 'standard' &&
            budgetMonth(e) === shiftMonth(currentMonth, -n),
        )
        .reduce((n, e) => n + e.amount, 0),
    )
    .filter((n) => n > 0)
    .sort((a, b) => a - b);
  return totals.length < 2 ? null : totals.length === 2 ? Math.round((totals[0] + totals[1]) / 2) : totals[1];
}
export type ForecastMonth = {
  month: string;
  income: number;
  fixed: number;
  variable: number;
  basis: 'budget' | 'history' | 'none';
  result: number;
  cumulative: number;
  items: FixedItem[];
};
/** Coming months. Variable spending is what the annual budget adds on top of the fixed items of each category, so nothing
 *  is counted twice; without a budget for that month, usual spending minus the fixed items. */
export function forecastMonths(
  fixed: FixedItem[],
  lines: BudgetLine[],
  usual: number | null,
  firstMonth: string,
  count: number,
): ForecastMonth[] {
  let cumulative = 0;
  return Array.from({ length: count }, (_, n) => {
    const month = shiftMonth(firstMonth, n),
      year = Number(month.slice(0, 4)),
      number = Number(month.slice(5)),
      items = fixed.filter((i) => appliesTo(i, month)),
      sum = (rows: FixedItem[]) => rows.reduce((t, i) => t + i.amount, 0);
    const income = sum(items.filter((i) => i.kind === 'income')),
      spending = items.filter((i) => i.kind === 'expense'),
      fixedCents = sum(spending),
      plan = lines.filter((l) => l.year === year);
    let variable = 0,
      basis: ForecastMonth['basis'] = 'none';
    if (plan.length) {
      basis = 'budget';
      for (const category of new Set(plan.map((l) => l.category_id)))
        variable += Math.max(
          0,
          plan.filter((l) => l.category_id === category).reduce((t, l) => t + lineMonth(l, number), 0) -
            sum(spending.filter((i) => i.categoryId === category)),
        );
    } else if (usual !== null) {
      basis = 'history';
      variable = Math.max(0, usual - sum(spending.filter((i) => !i.betweenMembers)));
    }
    const result = income - fixedCents - variable;
    cumulative += result;
    return { month, income, fixed: fixedCents, variable, basis, result, cumulative, items };
  });
}
