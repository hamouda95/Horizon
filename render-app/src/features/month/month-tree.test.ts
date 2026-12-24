import { expect, it } from 'vitest';
import { monthTree, uncounted, type GroupKey } from './month-tree';
import { fixedExpenses, shortLabel, stillExpected } from './fixed';
import { detectRecurring } from '../forecast/recurring';
import { financialPeriod } from '../../lib/finance-engine';
import type { Entry } from '../../hooks/household-data';
let n = 0;
const e = (kind: 'income' | 'expense', amount: number, date: string, x: Partial<Entry> = {}): Entry =>
  ({
    id: 'e' + n++,
    kind,
    label: 'x',
    category: 'Courses',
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
    ...x,
  }) as Entry;
const today = '2026-12-15',
  rent = e('expense', 90000, '2026-12-03', { categoryId: 'l', category: 'Logement' });
const rows = [
  e('income', 300000, '2026-12-01', { categoryId: 'i', category: 'Salaire' }),
  e('expense', 5000, '2026-12-05'),
  e('expense', 2000, '2026-12-09'),
  e('expense', 9000, '2026-12-09', { categoryId: 't', category: 'Transport' }),
  rent,
  e('income', 1000, '2026-12-04', { flowType: 'refund' }),
  e('expense', 20000, '2026-12-06', { flowType: 'savings' }),
  e('expense', 75000, '2026-12-10', { flowType: 'transfer' }),
  e('income', 4000, '2026-12-11', { flowType: 'review' }),
  e('expense', 999, '2026-12-30'),
];
const { groups, result } = monthTree(rows, '2026-12', today, (id) => id === rent.id);

it('donne à chaque niveau la somme exacte du niveau inférieur, sans perdre une opération', () => {
  const sum = (list: Entry[]) => list.reduce((s, x) => s + (x.kind === 'income' ? x.amount : -x.amount), 0);
  for (const g of Object.values(groups)) {
    expect(sum(g.entries)).toBe(g.cents);
    expect(g.categories.reduce((s, c) => s + c.cents, 0)).toBe(g.cents + 0);
    for (const c of g.categories) expect(sum(c.entries)).toBe(c.cents);
  }
  expect(Object.values(groups).reduce((s, g) => s + g.entries.length, 0)).toBe(rows.length);
});
it('retrouve le reste du mois du moteur financier, quel que soit le partage entre fixe et quotidien', () => {
  expect(result).toBe(financialPeriod(rows, '2026-12', today).balance);
  expect(monthTree(rows, '2026-12', today).result).toBe(result);
});
it('sépare le fixe du quotidien, trié par montant', () => {
  expect(groups.fixed.cents).toBe(-90000);
  expect(groups.daily.categories.map((c) => [c.label, c.cents])).toEqual([
    ['Transport', -9000],
    ['Courses', -7000],
  ]);
});
it('garde hors du reste virements, opérations à vérifier et à venir', () => {
  expect((uncounted as GroupKey[]).map((k) => groups[k].cents)).toEqual([4000, -75000, -999]);
});

const box = (date: string, amount = 1999, x: Partial<Entry> = {}) =>
  e('expense', amount, date, { label: 'PRLV TELECOM FICTIF', ...x });
const months = [box('2026-10-08'), box('2026-11-08'), box('2026-12-08')],
  find = (list: Entry[]) => detectRecurring(list, () => 'a', [], today);
it('repère les dépenses fixes dans l’historique', () => {
  expect([...fixedExpenses(months, find(months))]).toEqual(months.map((m) => m.id));
});
it('laisse le dernier mot au foyer, pour tous les paiements semblables', () => {
  const removed = [...months.slice(0, 2), { ...months[2], expenseType: 'one_off' } as Entry];
  expect(fixedExpenses(removed, find(removed)).size).toBe(0);
  const club = [
    e('expense', 4000, '2026-11-02', { label: 'CLUB FICTIF', expenseType: 'recurring' }),
    e('expense', 4100, '2026-12-20', { label: 'CLUB FICTIF' }),
    e('expense', 900, '2026-12-21', { label: 'CLUB FICTIF' }),
  ];
  expect([...fixedExpenses(club, [])]).toEqual([club[0].id, club[1].id]);
});
it('signale une dépense fixe pas encore passée ce mois-ci', () => {
  const past = [box('2026-09-08'), box('2026-10-08'), box('2026-11-08')],
    found = find(past),
    fixed = fixedExpenses(past, found);
  expect(stillExpected(found, fixed, []).map((d) => d.amount)).toEqual([1999]);
  const paid = box('2026-12-09', 2099),
    all = [...past, paid];
  expect(stillExpected(found, new Set([...fixed, paid.id]), [paid])).toEqual([]);
  expect(all).toHaveLength(4);
});
it('raccourcit les libellés bancaires sans vider les virements anonymes', () => {
  expect(shortLabel('CARTE 17/12/26 TELECOM APP 4 CB*1333')).toBe('TELECOM APP');
  expect(shortLabel('PRLV SEPA ASSUREUR')).toBe('ASSUREUR');
  expect(shortLabel('VIR SEPA RECU')).toBe('VIR SEPA RECU');
  expect(shortLabel('Marché')).toBe('Marché');
});
