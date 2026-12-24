import { expect, it } from 'vitest';
import { detectRecurring } from './recurring';
import { fixedItems, forecastMonths, usualSpending, type FixedItem, type ForecastItem } from './forecast';
import type { Entry } from '../../hooks/household-data';
import type { BudgetLine } from '../annual/annual-budget';
let n = 0;
const e = (
  label: string,
  amount: number,
  date: string,
  x: Partial<Entry> & { acc?: string } = {},
): Entry & { acc?: string } =>
  ({
    id: 'e' + n++,
    kind: 'expense',
    label,
    category: '',
    categoryId: 'c',
    subcategoryId: null,
    amount,
    date,
    frequency: 'monthly',
    incomeAllocation: 'calendar',
    expenseType: null,
    bankTransactionId: 't',
    personId: null,
    flowType: 'standard',
    acc: 'a',
    ...x,
  }) as Entry & { acc?: string };
const run = (rows: ReturnType<typeof e>[], today = '2026-12-24') =>
  detectRecurring(rows, (x) => x.acc, ['Camille Durand'], today);

it('retient un salaire et un abonnement réguliers malgré de petites variations', () => {
  const found = run([
    e('VIR SEPA EMPLOYEUR FICTIF', 250000, '2026-09-30', { kind: 'income' }),
    e('VIR SEPA EMPLOYEUR FICTIF', 255000, '2026-10-30', { kind: 'income' }),
    e('VIR SEPA EMPLOYEUR FICTIF', 252000, '2026-11-27', { kind: 'income' }),
    e('PRLV TELECOM', 1999, '2026-10-18'),
    e('PRLV TELECOM', 1999, '2026-11-18'),
    e('PRLV TELECOM', 1999, '2026-12-18'),
  ]);
  expect(found.map((f) => [f.kind, f.amount, f.months, f.confidence])).toEqual([
    ['income', 252000, 3, 'sure'],
    ['expense', 1999, 3, 'sure'],
  ]);
});
it('relie un paiement du 30 au suivant du 2, et un nom écrit en un ou deux mots', () => {
  const found = run([
    e('Bail leur', 80000, '2026-10-02'),
    e('Bailleur', 80000, '2026-10-31'),
    e('Bailleur', 80000, '2026-12-01'),
  ]);
  expect(found).toHaveLength(1);
  expect(found[0].months).toBe(3);
});
it('demande confirmation pour deux mois, et rejette courses, membres du foyer et charges arrêtées', () => {
  expect(
    run([e('ABONNEMENT NEUF', 10800, '2026-11-02'), e('ABONNEMENT NEUF', 10800, '2026-12-01')])[0].confidence,
  ).toBe('possible');
  expect(
    run(
      ['2026-10-02', '2026-10-12', '2026-10-25', '2026-11-04', '2026-11-18', '2026-12-03', '2026-12-20'].map(
        (d) => e('CARTE EPICERIE', 2000, d),
      ),
    ),
  ).toEqual([]);
  expect(
    run(['2026-10-05', '2026-11-05', '2026-12-05'].map((d) => e('VIR CAMILLE DURAND', 30000, d))),
  ).toEqual([]);
  expect(
    run([
      ...['2026-06-05', '2026-07-05', '2026-08-05'].map((d) => e('SALLE DE SPORT', 3000, d)),
      e('AUTRE', 500, '2026-12-20'),
    ]),
  ).toEqual([]);
});
it('juge la fraîcheur d’après le relevé du compte et reconnaît un virement anonyme par son montant', () => {
  const wage = ['2026-06-30', '2026-07-30', '2026-08-28', '2026-09-30', '2026-10-29'].map((d) =>
    e('VIR SEPA RECU', 270000, d, { kind: 'income', flowType: 'review', acc: 'b' }),
  );
  expect(
    run([
      ...wage,
      e('VIR SEPA RECU', 12000, '2026-09-11', { kind: 'income', flowType: 'review', acc: 'b' }),
      e('X', 500, '2026-12-20'),
    ]).map((f) => [f.amount, f.confidence]),
  ).toEqual([[270000, 'sure']]);
  expect(run(wage.slice(2)).map((f) => f.confidence)).toEqual(['possible']);
});
const item = (x: Partial<FixedItem>): FixedItem => ({
  id: 'i',
  source: 'saved',
  kind: 'expense',
  label: 'x',
  categoryId: 'c',
  amount: 1000,
  cadence: 'monthly',
  start: '2027-01',
  end: null,
  matchKey: null,
  personId: null,
  betweenMembers: false,
  ...x,
});
const line = (x: Partial<BudgetLine>): BudgetLine => ({
  id: 'l',
  year: 2027,
  category_id: 'c',
  subcategory_id: null,
  label: 'l',
  amount_cents: 5000,
  cadence: 'monthly',
  start_month: 1,
  end_month: 12,
  target_cents: null,
  origin: 'estimate',
  note: '',
  ...x,
});
it('n’ajoute au fixe que la part du budget qui ne le contient pas déjà', () => {
  const months = forecastMonths(
    [
      item({ kind: 'income', categoryId: 's', amount: 20000 }),
      item({}),
      item({ categoryId: 'z', amount: 700 }),
    ],
    [line({}), line({ id: 'b', category_id: 'bebe', amount_cents: 3000, start_month: 2 })],
    null,
    '2027-01',
    2,
  );
  expect(months.map((m) => [m.income, m.fixed, m.variable, m.result, m.cumulative])).toEqual([
    [20000, 1700, 4000, 14300, 14300],
    [20000, 1700, 7000, 11300, 25600],
  ]);
});
it('respecte début, fin et rythme annuel, et se rabat sur l’historique sans budget', () => {
  const months = forecastMonths(
    [item({ start: '2027-02', end: '2027-02' }), item({ amount: 9000, cadence: 'yearly', start: '2027-03' })],
    [],
    10000,
    '2027-01',
    3,
  );
  expect(months.map((m) => [m.fixed, m.variable, m.basis])).toEqual([
    [0, 10000, 'history'],
    [1000, 9000, 'history'],
    [9000, 1000, 'history'],
  ]);
});
it('laisse la correction du foyer remplacer la détection, même si le montant bouge un peu', () => {
  const found = run(['2026-10-18', '2026-11-18', '2026-12-18'].map((d) => e('PRLV TELECOM', 1999, d))).map(
      (d) => ({ ...d, personId: null, betweenMembers: false }),
    ),
    saved = (x: Partial<ForecastItem>): ForecastItem => ({
      id: 's',
      kind: 'expense',
      label: 'Box',
      category_id: null,
      amount_cents: 2100,
      cadence: 'monthly',
      start_month: '2027-01-01',
      end_month: null,
      match_key: 'expense|telecom|1',
      status: 'active',
      person_id: null,
      between_members: false,
      ...x,
    });
  expect(fixedItems([], found, '2027-01').fixed[0].source).toBe('detected');
  expect(fixedItems([saved({})], found, '2027-01').fixed.map((f) => f.label)).toEqual(['Box']);
  expect(fixedItems([saved({ status: 'ignored' })], found, '2027-01').fixed).toEqual([]);
});
it('prend la médiane de trois mois complets', () => {
  expect(
    usualSpending(
      [
        e('a', 100, '2026-11-02'),
        e('a', 900, '2026-10-02'),
        e('a', 300, '2026-09-02'),
        e('a', 5000, '2026-12-02'),
      ],
      '2026-12',
    ),
  ).toBe(300);
  expect(usualSpending([], '2026-12')).toBeNull();
});
