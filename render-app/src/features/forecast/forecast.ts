import { budgetMonth, shiftMonth } from '../../lib/period';
import type { Entry } from '../../hooks/household-data';
import { lineMonth, type BudgetLine } from '../annual/annual-budget';
import { detectRecurring, keyStem, type Recurring } from './recurring';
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
  /** Past operations this item stands for: they are left out of everyday spending. */
  ids?: string[];
};
export type Detection = Recurring & { personId: string | null; betweenMembers: boolean };

/** Detections the household already handled, each paired with one saved item: the same key first, then the closest amount
 *  of the same payee, so that two subscriptions of one supplier never erase each other. */
export function matchSaved<T extends Recurring & { personId?: string | null }>(
  detected: T[],
  items: ForecastItem[],
): Map<T, ForecastItem> {
  const pairs = detected.flatMap((d) =>
      items
        .filter((i) => i.match_key && keyStem(i.match_key) === keyStem(d.key))
        .map((i) => ({
          d,
          i,
          exact: i.match_key === d.key,
          same: !i.person_id || !d.personId || i.person_id === d.personId,
          gap: Math.abs(i.amount_cents - d.amount),
        }))
        .filter((p) => p.same && (p.exact || p.gap <= d.amount * 0.25)),
    ),
    result = new Map<T, ForecastItem>(),
    used = new Set<string>();
  pairs.sort((a, b) => Number(b.exact) - Number(a.exact) || a.gap - b.gap);
  for (const { d, i } of pairs)
    if (!result.has(d) && !used.has(i.id)) {
      result.set(d, i);
      used.add(i.id);
    }
  return result;
}
/** `person` keeps the items of one member; in the household, money moving between members is left out.
 *  Saved items first; sure detections count until corrected; possible ones only wait in `pending`. */
export function fixedItems(items: ForecastItem[], found: Detection[], firstMonth: string, person = '') {
  const detected = found.filter((d) => !d.ended);
  const visible = (i: { person_id: string | null; between_members: boolean }) =>
    person ? i.person_id === person : !i.between_members;
  const handled = matchSaved(detected, items),
    history = new Map([...handled].map(([d, i]) => [i.id, d.ids]));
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
      ids: history.get(i.id),
    }));
  const open = detected.filter(
      (d) => visible({ person_id: d.personId, between_members: d.betweenMembers }) && !handled.has(d),
    ),
    asItem = (d: Detection): FixedItem => ({
      id: d.key,
      source: 'detected',
      kind: d.kind,
      label: d.label,
      categoryId: d.categoryId,
      amount: d.amount,
      cadence: d.cadence,
      start: d.cadence === 'yearly' ? shiftMonth(d.lastDate.slice(0, 7), 12) : firstMonth,
      end: null,
      months: d.months,
      matchKey: d.key,
      personId: d.personId,
      betweenMembers: d.betweenMembers,
      ids: d.ids,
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
  withEnded = false,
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
    withEnded,
  ).map((d): Detection => ({ ...d, personId: owner(d), betweenMembers: false }));
  const internal = people.flatMap((p) =>
    detectRecurring(
      entries
        .filter((e) => ownerOf(e) === p.id)
        .map((e) => ({ ...e, flowType: between.has(e.id) ? ('standard' as const) : ('transfer' as const) })),
      accountId,
      [],
      today,
      withEnded,
    ).map((d): Detection => ({ ...d, key: `${p.id}|${d.key}`, personId: p.id, betweenMembers: true })),
  );
  return [...usual, ...internal];
}

type SpendEntry = Pick<
  Entry,
  'id' | 'kind' | 'amount' | 'date' | 'flowType' | 'frequency' | 'incomeAllocation' | 'categoryId'
>;
/** Median everyday spending of the last three complete months, without the operations the fixed items already stand for.
 *  `over` lists the payments that will not come back: an ended rent, or one that now leaves another member's account.
 *  An item typed by hand has no history of its own: the closest payment of its category and amount is taken for it. */
export function usualSpending(
  entries: SpendEntry[],
  currentMonth: string,
  fixed: FixedItem[] = [],
  over: Iterable<string> = [],
): number | null {
  const known = new Set([...fixed.flatMap((i) => i.ids || []), ...over]),
    typed = fixed.filter((i) => i.kind === 'expense' && !i.ids && !i.betweenMembers && i.categoryId);
  const totals = [1, 2, 3]
    .map((n) => {
      const rows = entries.filter(
        (e) =>
          e.kind === 'expense' &&
          e.flowType === 'standard' &&
          budgetMonth(e) === shiftMonth(currentMonth, -n),
      );
      if (!rows.length) return null;
      const left = rows.filter((e) => !known.has(e.id));
      for (const i of typed) {
        const at = left.findIndex(
          (e) => e.categoryId === i.categoryId && Math.abs(e.amount - i.amount) <= i.amount * 0.1,
        );
        if (at >= 0) left.splice(at, 1);
      }
      return left.reduce((sum, e) => sum + e.amount, 0);
    })
    .filter((n) => n !== null)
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
 *  is counted twice; without a budget for that year, usual everyday spending (`usual`, already without fixed items). */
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
      variable = usual;
    }
    const result = income - fixedCents - variable;
    cumulative += result;
    return { month, income, fixed: fixedCents, variable, basis, result, cumulative, items };
  });
}

/** Payments of regular items that no longer weigh on this view: ended, or taken over by another member. */
export const settledIds = (detected: Detection[], person = '') =>
  detected
    .filter((d) => d.kind === 'expense' && !d.betweenMembers && d.confidence === 'sure')
    .filter((d) => d.ended || (person && d.personId !== person))
    .flatMap((d) => d.ids);

/** Item typed by hand that looks like this detected one: both stay counted, the page only says so. Guessing would erase a
 *  second salary, a yearly tax or a future rent. */
export const typedTwin = (item: FixedItem, fixed: FixedItem[]) =>
  item.source !== 'detected'
    ? undefined
    : fixed.find(
        (i) =>
          i.source === 'saved' &&
          !i.matchKey &&
          i.kind === item.kind &&
          i.cadence === item.cadence &&
          i.categoryId !== null &&
          i.categoryId === item.categoryId &&
          Math.abs(i.amount - item.amount) <= item.amount * 0.1,
      );

/** Expenses that left the statements: `kept` ones still count because the household confirmed them (only it knows whether
 *  they are over), `gone` ones no longer do. One already ended or removed by hand is not mentioned again. */
export function splitStopped(
  stopped: Detection[],
  found: Detection[],
  items: ForecastItem[],
  firstMonth: string,
) {
  // Paired among all detections: a live contract keeps its own saved item, whatever its supplier's other one does.
  const saved = matchSaved(found, items);
  const counting = (i?: ForecastItem) =>
    i?.status === 'active' && (!i.end_month || i.end_month.slice(0, 7) >= firstMonth);
  return {
    kept: stopped.filter((d) => counting(saved.get(d))),
    gone: stopped.filter((d) => !saved.has(d)),
  };
}
