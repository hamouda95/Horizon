import { expect, it } from 'vitest';
import {
  lineMonth,
  lineSaving,
  lineYear,
  monthRows,
  monthlyCeilings,
  weeksOfMonth,
  type BudgetLine,
} from './annual-budget';
import type { Entry } from '../../hooks/household-data';
const line = (x: Partial<BudgetLine>): BudgetLine => ({
  id: 'l',
  year: 2027,
  category_id: 'c',
  subcategory_id: null,
  label: 'Poste',
  amount_cents: 7000,
  cadence: 'monthly',
  start_month: 1,
  end_month: 12,
  target_cents: null,
  origin: 'estimate',
  note: '',
  ...x,
});
const spend = (date: string, amount: number, x: Partial<Entry> = {}): Entry =>
  ({
    id: date + amount,
    kind: 'expense',
    label: 'x',
    category: '',
    amount,
    date,
    frequency: 'monthly',
    incomeAllocation: 'calendar',
    expenseType: null,
    categoryId: 'c',
    subcategoryId: null,
    bankTransactionId: 't',
    personId: null,
    flowType: 'standard',
    ...x,
  }) as Entry;

it('calcule un poste hebdomadaire, mensuel ou unique', () => {
  expect(lineMonth(line({ cadence: 'weekly' }), 1)).toBe(31000);
  expect(lineMonth(line({ cadence: 'weekly' }), 2)).toBe(28000);
  expect(lineYear(line({ cadence: 'weekly' }))).toBe(365000);
  expect(lineYear(line({ start_month: 9 }))).toBe(28000);
  expect(lineYear(line({ cadence: 'once', start_month: 6, end_month: 6 }))).toBe(7000);
});
it('mesure l’économie visée sans jamais la rendre négative', () => {
  expect(lineSaving(line({ target_cents: 5000 }))).toBe(24000);
  expect(lineSaving(line({ target_cents: 9000 }))).toBe(0);
  expect(lineSaving(line({}))).toBe(0);
});
it('compare le prévu au réel sans compter transferts ni opérations futures', () => {
  const entries = [
    spend('2027-01-05', 4000),
    spend('2027-02-05', 5000),
    spend('2027-02-06', 90000, { flowType: 'transfer' }),
    spend('2027-02-28', 800),
    spend('2027-02-07', 300, { categoryId: 'autre' }),
  ];
  const rows = monthRows([line({})], entries, 2027, 2, '2027-02-10');
  expect(rows[0]).toMatchObject({
    categoryId: 'c',
    planned: 7000,
    real: 5000,
    // Février n'est pas terminé : la marge s'arrête à janvier.
    plannedToDate: 7000,
    realToDate: 4000,
  });
  expect(monthRows([line({})], entries, 2027, 2, '2027-03-01')[0]).toMatchObject({
    plannedToDate: 14000,
    realToDate: 9800,
  });
  expect(rows[1]).toMatchObject({ categoryId: 'autre', planned: 0, real: 300 });
});
it('n’attribue un réel à un poste que si sa sous-catégorie lui est propre', () => {
  const entries = [spend('2027-01-05', 4000, { subcategoryId: 's' })],
    lines = [line({ id: 'a', subcategory_id: 's' }), line({ id: 'b' })];
  expect(monthRows(lines, entries, 2027, 1, '2027-12-31')[0].lines.map((l) => l.real)).toEqual([4000, null]);
  expect(
    monthRows(
      [lines[0], line({ id: 'd', subcategory_id: 's' })],
      entries,
      2027,
      1,
      '2027-12-31',
    )[0].lines.map((l) => l.real),
  ).toEqual([null, null]);
});
it('découpe le mois en semaines dont les plafonds font le mois', () => {
  const weeks = weeksOfMonth(line({ cadence: 'weekly' }), [spend('2027-01-02', 2500)], 2027, 1, '2027-12-31');
  expect(weeks[0]).toEqual({
    from: '2027-01-01',
    to: '2027-01-03',
    limit: 3000,
    spent: 2500,
    cumulative: 500,
  });
  expect(weeks[1].from).toBe('2027-01-04');
  expect(weeks.reduce((n, w) => n + w.limit, 0)).toBe(31000);
});
it('produit douze plafonds par catégorie', () => {
  const rows = monthlyCeilings([line({}), line({ id: 'b', start_month: 12 })], 2027);
  expect(rows).toHaveLength(12);
  expect(rows[0]).toEqual({ category_id: 'c', month: '2027-01-01', amount_cents: 7000 });
  expect(rows[11].amount_cents).toBe(14000);
  expect(monthlyCeilings([line({ amount_cents: 0, origin: 'todo' })], 2027)).toEqual([]);
});
