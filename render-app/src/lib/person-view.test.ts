import { expect, it } from 'vitest';
import { financialPeriod } from './finance-engine';
import { lastStatements, memberTransfers, moneyOwner, personalEntries } from './person-view';
import { monthTree } from '../features/month/month-tree';
import { detections, fixedItems } from '../features/forecast/forecast';
import { fixedExpenses } from '../features/month/fixed';
import type { Entry } from '../hooks/household-data';
type Row = Entry & { who: string | null };
let n = 0;
const e = (
  who: string | null,
  kind: 'income' | 'expense',
  label: string,
  amount: number,
  date: string,
  flowType: Entry['flowType'] = 'standard',
): Row =>
  ({
    id: 'e' + n++,
    who,
    kind,
    label,
    amount,
    date,
    flowType,
    category: 'c',
    categoryId: 'c',
    subcategoryId: null,
    frequency: 'monthly',
    incomeAllocation: 'calendar',
    expenseType: null,
    bankTransactionId: 't',
    personId: null,
  }) as unknown as Row;
const people = [
    { id: 'a', name: 'Camille Durand' },
    { id: 'b', name: 'Alex Durand' },
  ],
  owner = (x: Entry) => (x as Row).who;
// Camille sends her share, Alex pays the whole rent.
const rows = [
  e('a', 'income', 'VIR SOCIETE', 300000, '2026-12-01'),
  e('b', 'income', 'VIR AUTRE', 250000, '2026-12-01'),
  e('b', 'expense', 'BAILLEUR', 140000, '2026-12-05'),
  e('a', 'expense', 'CARTE MARCHE', 5000, '2026-12-06'),
  e('a', 'expense', 'VIR SEPA alex durand', 70000, '2026-12-02', 'transfer'),
  e('b', 'income', 'Paiement de CAMILLE DURAND', 70000, '2026-12-02', 'transfer'),
  e('a', 'expense', 'VIR VERS LIVRET', 20000, '2026-12-03', 'transfer'),
  e('a', 'income', 'VIR VERS LIVRET', 20000, '2026-12-03', 'transfer'),
  e('b', 'expense', 'VIR SEPA INST EMIS', 60000, '2026-12-07', 'transfer'),
  e('a', 'income', 'VIR INST DURAND ALEX', 60000, '2026-12-07', 'transfer'),
  e('b', 'expense', 'VIR SEPA INST EMIS', 60000, '2026-12-07', 'transfer'),
  e('b', 'income', 'Paiement envoyé par DURAND ALEX', 60000, '2026-12-07', 'transfer'),
];
const between = memberTransfers(rows, owner, people),
  left = (who?: string) =>
    monthTree(
      who ? rows.filter((r) => r.who === who) : rows,
      '2026-12',
      '2026-12-24',
      () => false,
      who ? between : undefined,
    ).result;

it('reconnaît les virements entre membres, même quand une banque ne nomme personne', () => {
  expect(rows.filter((r) => between.has(r.id)).map((r) => [r.who, r.kind, r.amount])).toEqual([
    ['a', 'expense', 70000],
    ['b', 'income', 70000],
    ['b', 'expense', 60000],
    ['a', 'income', 60000],
  ]);
});
it('compte la part versée pour chacun, et le loyer une seule fois pour le foyer', () => {
  expect(left('a')).toBe(300000 - 5000 - 70000 + 60000);
  expect(left('b')).toBe(250000 - 140000 + 70000 - 60000);
  expect(left('a') + left('b')).toBe(left());
  expect(left()).toBe(405000);
});
it('ignore un nom de famille partagé', () => {
  expect(
    memberTransfers([e('a', 'expense', 'VIR DURAND', 1000, '2026-12-02', 'transfer')], owner, people).size,
  ).toBe(0);
});
it('rattache l’argent au titulaire du compte avant la personne concernée', () => {
  expect(moneyOwner({ personId: 'enfant' }, { owner_person_id: 'a' })).toBe('a');
  expect(moneyOwner({ personId: 'b' }, undefined)).toBe('b');
  expect(moneyOwner({ personId: null }, undefined)).toBeNull();
});
it('donne la date du dernier relevé par banque et par titulaire', () => {
  const account = (x: Row) => ({ id: x.who!, name: 'Compte', source_name: 'Banque', owner_person_id: x.who });
  expect(lastStatements(rows, account).map((s) => [s.personId, s.date])).toEqual([
    ['a', '2026-12-07'],
    ['b', '2026-12-07'],
  ]);
});
it('prévoit la part mensuelle pour la personne, jamais pour le foyer', () => {
  const past = ['2026-10-02', '2026-11-03', '2026-12-02'].flatMap((d) => [
      e('a', 'expense', 'VIR SEPA alex durand', 70000, d, 'transfer'),
      e('b', 'expense', 'BAILLEUR', 140000, d),
    ]),
    found = detections(past, (x) => owner(x) || undefined, owner, people, '2026-12-24');
  const view = (p?: string) =>
    fixedItems([], found, '2027-01', p).fixed.map((i) => [i.amount, i.betweenMembers]);
  expect(view()).toEqual([[140000, false]]);
  expect(view('a')).toEqual([[70000, true]]);
  expect(view('b')).toEqual([[140000, false]]);
});
it('range le virement mensuel dans les dépenses fixes de la personne, sans changer le foyer', () => {
  const past = [
      ...['2026-11-03', '2026-12-02'].map((d) =>
        e('a', 'expense', 'VIR SEPA alex durand', 70000, d, 'transfer'),
      ),
      e('a', 'expense', 'VIR INST alex durand', 2200, '2026-12-14', 'transfer'),
    ],
    sent = memberTransfers(past, owner, people);
  const found = detections(past, (x) => owner(x) || undefined, owner, people, '2026-12-24'),
    view = (fixed: Set<string>, b?: Set<string>) =>
      monthTree(past, '2026-12', '2026-12-24', (id) => fixed.has(id), b);
  const mine = view(fixedExpenses(past, found, sent), sent);
  expect([mine.groups.fixed.cents, mine.groups.members.cents, mine.result]).toEqual([-70000, -2200, -72200]);
  const home = view(fixedExpenses(past, []));
  expect([home.groups.fixed.cents, home.groups.transfers.cents, home.result]).toEqual([0, -72200, 0]);
  const chosen = past.map((x, i) => (i === 1 ? { ...x, expenseType: 'one_off' as const } : x));
  expect(fixedExpenses(chosen, found, sent).size).toBe(0);
});
it('donne le même reste dans « Mon mois », la vue d’ensemble et le bilan, pour chaque personne', () => {
  const account = (x: Entry) => ({ owner_person_id: owner(x) });
  for (const who of ['a', 'b'])
    expect(
      financialPeriod(personalEntries(rows, account, people, who), '2026-12', '2026-12-24').balance,
    ).toBe(left(who));
  expect(financialPeriod(rows, '2026-12', '2026-12-24').balance).toBe(left());
});
it('compte le virement même si le libellé cite aussi son titulaire', () => {
  const sent = e(
      'a',
      'expense',
      'VIR SEPA EMIS ALEX DURAND · LOYER CAMILLE',
      70000,
      '2026-12-02',
      'transfer',
    ),
    received = e('b', 'income', 'VIR SEPA RECU CAMILLE DURAND', 70000, '2026-12-02', 'transfer'),
    both = e('a', 'expense', 'VIR CAMILLE DURAND VERS ALEX DURAND', 70000, '2026-11-02', 'transfer');
  expect(memberTransfers([sent, received, both], owner, people)).toEqual(
    new Set([sent.id, received.id, both.id]),
  );
});
