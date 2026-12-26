import { expect, it } from 'vitest';
import { detectRecurring } from './recurring';
import {
  type FixedItem,
  type ForecastItem,
  detections,
  fixedItems,
  forecastMonths,
  matchSaved,
  settledIds,
  splitStopped,
  typedTwin,
  usualSpending,
} from './forecast';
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
  ).toEqual([[270000, 'possible']]);
  // Classé comme revenu courant, le même virement devient sûr.
  expect(run(wage.map((w) => ({ ...w, flowType: 'standard' as const }))).map((f) => f.confidence)).toEqual([
    'sure',
  ]);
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
    [1000, 10000, 'history'],
    [9000, 10000, 'history'],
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
const months = (label: string, amount: number, dates: string[], x = {}) =>
  dates.map((d) => e(label, amount, d, x));
const last4 = ['2026-09-05', '2026-10-05', '2026-11-05', '2026-12-05'];
it('ajoute une dépense nouvelle ou annuelle au quotidien habituel, sans compter deux fois le fixe connu', () => {
  const rows = [
      ...months('PRLV BAILLEUR', 60000, last4),
      ...['BOUCHER', 'PRIMEUR', 'POISSON'].map((shop, i) => e(shop, 40000, `2026-${['09', 10, 11][i]}-12`)),
    ],
    found = run(rows).map((d) => ({ ...d, personId: null, betweenMembers: false })),
    { fixed } = fixedItems([], found, '2027-01');
  expect(usualSpending(rows, '2026-12', fixed)).toBe(40000);
  const extra = item({ amount: 60000, cadence: 'yearly', start: '2027-03', categoryId: 'autre' });
  expect(
    forecastMonths(
      [...fixed, extra],
      [],
      usualSpending(rows, '2026-12', [...fixed, extra]),
      '2027-01',
      3,
    ).map((m) => m.result),
  ).toEqual([-100000, -100000, -160000]);
  // Un loyer saisi à la main n'est pas compté en plus de celui de l'historique.
  expect(usualSpending(rows, '2026-12', [item({ amount: 60000 })])).toBe(40000);
});
it('retire un abonnement sans toucher à l’autre du même fournisseur', () => {
  const found = run([
      ...months('PRLV TELECOM', 1999, last4),
      ...months('PRLV TELECOM', 2499, ['2026-09-20', '2026-10-20', '2026-11-20', '2026-12-20']),
    ]).map((d) => ({ ...d, personId: null, betweenMembers: false })),
    small = found.find((d) => d.amount === 1999)!;
  expect(found).toHaveLength(2);
  const ignored = {
    id: 's',
    kind: 'expense',
    label: 'x',
    category_id: null,
    amount_cents: 1999,
    cadence: 'monthly',
    start_month: '2027-01-01',
    end_month: null,
    match_key: small.key,
    status: 'ignored',
    person_id: null,
    between_members: false,
  } as ForecastItem;
  expect(fixedItems([ignored], found, '2027-01').fixed.map((f) => f.amount)).toEqual([2499]);
});
it('garde un salaire dont le motif cite le membre, et un commerçant qui porte son nom de famille', () => {
  expect(
    run(months('VIR SEPA RECU SOCIETE FICTIVE · SALAIRE CAMILLE DURAND', 250000, last4, { kind: 'income' })),
  ).toHaveLength(1);
  expect(run(months('PRLV DURAND OPTIQUE', 2500, last4))).toHaveLength(1);
});
it('suit chaque compte quand deux membres paient le même fournisseur', () => {
  const found = run([
    ...months('PRLV MUTUELLE', 4500, last4),
    ...months('PRLV MUTUELLE', 4500, last4, { acc: 'b' }),
  ]);
  expect(found.map((f) => f.amount)).toEqual([4500, 4500]);
  const { fixed } = fixedItems(
    [],
    found.map((d) => ({ ...d, personId: null, betweenMembers: false })),
    '2027-01',
  );
  expect(new Set(fixed.map((f) => f.id)).size).toBe(2);
});
it('suit une augmentation, sans enchaîner des achats isolés', () => {
  const pay = (amount: number, dates: string[]) =>
    months('VIR SEPA EMPLOYEUR FICTIF', amount, dates, { kind: 'income' });
  expect(
    run([
      ...pay(200000, ['2026-07-28', '2026-08-28', '2026-09-28', '2026-10-28']),
      ...pay(230000, ['2026-11-28', '2026-12-23']),
    ]).map((f) => [f.amount, f.confidence]),
  ).toEqual([[230000, 'sure']]);
  expect(
    run([
      e('CB LIBRAIRIE', 3000, '2026-10-05'),
      e('CB LIBRAIRIE', 4000, '2026-11-05'),
      e('CB LIBRAIRIE', 5500, '2026-12-05'),
    ]),
  ).toEqual([]);
});
it('propose une charge annuelle à sa prochaine date, sans la compter d’office', () => {
  const found = run([
      e('PRLV ASSURANCE AUTO', 60000, '2025-03-10'),
      e('PRLV ASSURANCE AUTO', 62000, '2026-03-12'),
    ]),
    { fixed, pending } = fixedItems(
      [],
      found.map((d) => ({ ...d, personId: null, betweenMembers: false })),
      '2027-01',
    );
  expect(fixed).toEqual([]);
  expect(pending.map((p) => [p.cadence, p.start, p.amount])).toEqual([['yearly', '2027-03', 62000]]);
});
const year = [
  '2025-11',
  '2025-12',
  ...Array.from({ length: 12 }, (_, i) => `2026-${String(i + 1).padStart(2, '0')}`),
];
const wage = (amount: (n: number) => number, count = 13) =>
  year
    .slice(0, count)
    .map((m, n) => e('VIR SEPA EMPLOYEUR FICTIF', amount(n), m + '-28', { kind: 'income' }));
it('garde le salaire malgré une prime ou des heures supplémentaires', () => {
  const bonus = run([...wage((n) => (n === 0 || n === 12 ? 430000 : 240000)), e('X', 500, '2026-12-23')]);
  expect(bonus.map((f) => [f.amount, f.confidence])).toEqual([[240000, 'sure']]);
  const amounts = [2310, 2540, 2190, 2480, 2620, 2250, 2400, 2580, 2210, 2350, 2600, 2280, 2450];
  const varied = run(wage((n) => amounts[n] * 100));
  expect(varied.map((f) => [f.amount, f.confidence, f.months])).toEqual([[245000, 'sure', 13]]);
  // Le petit remboursement du même employeur reste à part.
  expect(
    run([...wage(() => 240000), e('VIR SEPA EMPLOYEUR FICTIF', 10800, '2026-10-12', { kind: 'income' })]).map(
      (f) => f.amount,
    ),
  ).toEqual([240000]);
});
it('sépare deux membres clients du même assureur, avec des clés distinctes', () => {
  const found = run([
    ...year.map((m) => e('PRLV ASSUREUR', 8500, m + '-05')),
    ...year.slice(-4).map((m) => e('PRLV ASSUREUR', 8500, m + '-05', { acc: 'b' })),
  ]);
  expect(found.map((f) => [f.amount, f.months])).toEqual([
    [8500, 14],
    [8500, 4],
  ]);
  expect(new Set(found.map((f) => f.key)).size).toBe(2);
  // Une ancienne ligne enregistrée, sans compte dans sa clé, est toujours reconnue.
  const old = { id: 's', match_key: found[0].key.replace(/#[^|]*/, ''), amount_cents: 8500 } as ForecastItem;
  expect(matchSaved(found, [old]).size).toBe(1);
});
it('ne prend pas des achats répétés pour une dépense fixe', () => {
  let seed = 7;
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  let wrong = 0;
  for (let home = 0; home < 60; home++) {
    const rows = year.flatMap((m) =>
      Array.from({ length: 7 }, () =>
        e(
          'CARTE SUPERMARCHE FICTIF',
          Math.round(1500 + random() * 10000),
          `${m}-${String(1 + Math.floor(random() * 23)).padStart(2, '0')}`,
        ),
      ),
    );
    wrong += run(rows).filter((f) => f.confidence === 'sure').length;
  }
  expect(wrong).toBeLessThanOrEqual(1);
});
it('garde un loyer terminé pour les mois passés seulement', () => {
  const rows = [
    ...year.slice(0, 9).map((m) => e('PRLV ANCIEN BAILLEUR', 85000, m + '-05')),
    e('X', 500, '2026-12-20'),
  ];
  expect(run(rows)).toEqual([]);
  expect(detectRecurring(rows, (x) => x.acc, [], '2026-12-24', true)).toMatchObject([
    { ended: true, amount: 85000 },
  ]);
});
it('oublie un loyer terminé, et n’ajoute pas deux fois celui qui le remplace', () => {
  const people = [{ id: 'p', name: 'Camille Durand' }],
    rows = [
      ...['2026-06', '2026-07', '2026-08', '2026-09', '2026-10'].map((m) =>
        e('PRLV ANCIEN BAILLEUR', 80000, m + '-05'),
      ),
      ...['2026-10', '2026-11', '2026-12'].map((m) => e('PRLV NOUVELLE AGENCE', 90000, m + '-05')),
      ...['BOUCHER', 'PRIMEUR', 'POISSON'].map((shop, i) => e(shop, 40000, `2026-${['09', 10, 11][i]}-12`)),
    ],
    found = detections(
      rows,
      (x) => (x as { acc?: string }).acc,
      () => 'p',
      people,
      '2026-12-24',
      true,
    ),
    { fixed } = fixedItems([], found, '2027-01');
  expect(fixed.map((f) => f.amount)).toEqual([90000]);
  expect(usualSpending(rows, '2026-12', fixed, settledIds(found))).toBe(40000);
  // Une prévision saisie à la main n'efface jamais une opération détectée : la page signale seulement la ressemblance.
  const typed = (x: Partial<ForecastItem>) =>
    ({
      id: 's',
      kind: 'expense',
      label: 'Taxe foncière',
      category_id: 'c',
      amount_cents: 95000,
      cadence: 'yearly',
      start_month: '2027-10-01',
      end_month: null,
      match_key: null,
      status: 'active',
      person_id: null,
      between_members: false,
      ...x,
    }) as ForecastItem;
  const tax = fixedItems([typed({})], found, '2027-01').fixed;
  expect(tax.map((f) => f.amount).sort()).toEqual([90000, 95000]);
  expect(
    typedTwin(
      tax.find((f) => f.source === 'detected')!,
      tax,
    ),
  ).toBeUndefined();
  const rent = fixedItems([typed({ label: 'Loyer', cadence: 'monthly' })], found, '2027-01').fixed;
  expect(
    typedTwin(
      rent.find((f) => f.source === 'detected')!,
      rent,
    )?.label,
  ).toBe('Loyer');
});
it('retrouve un salaire après une longue pause', () => {
  const paid = (months: string[]) =>
    months.map((m) => e('VIR SEPA EMPLOYEUR FICTIF', 240000, m + '-28', { kind: 'income' }));
  expect(
    run([
      ...paid(['2026-01', '2026-02', '2026-03', '2026-04']),
      ...paid(['2026-09', '2026-10', '2026-11']),
    ]).map((f) => [f.amount, f.months, f.confidence]),
  ).toEqual([[240000, 3, 'sure']]);
});
it('garde un salaire variable malgré deux relevés manquants', () => {
  const amounts = [2190, 2540, 2310, 2620, 2250, 2480, 2400, 2580];
  const months = [
    '2026-01',
    '2026-02',
    '2026-03',
    '2026-04',
    '2026-05',
    '2026-06',
    '2026-07',
    '2026-08',
    '2026-11',
  ];
  expect(
    run(
      months.map((m, n) =>
        e('VIR SEPA EMPLOYEUR FICTIF', (amounts[n] || 2450) * 100, m + '-28', { kind: 'income' }),
      ),
    ),
  ).toHaveLength(1);
});
it('dit si une dépense arrêtée compte encore parce que le foyer l’avait confirmée', () => {
  const old = { key: 'bailleur#a|monthly', amount: 80000, personId: null, ended: true } as Detection,
    live = { key: 'bailleur#a~2|monthly', amount: 82000, personId: null } as Detection;
  const saved = (x: Partial<ForecastItem>) =>
    ({
      id: 's',
      match_key: 'bailleur#a|monthly',
      amount_cents: 80000,
      status: 'active',
      end_month: null,
      person_id: null,
      ...x,
    }) as ForecastItem;
  const split = (...items: ForecastItem[]) => {
    const { kept, gone } = splitStopped([old], [old, live], items, '2027-01');
    return [kept.length, gone.length];
  };
  expect(split()).toEqual([0, 1]);
  expect(split(saved({}))).toEqual([1, 0]);
  expect(split(saved({ end_month: '2026-10-01' }))).toEqual([0, 0]);
  // La prévision enregistrée du contrat toujours actif ne concerne pas celui qui s'est arrêté.
  expect(split(saved({ match_key: 'bailleur#a~2|monthly', amount_cents: 82000 }))).toEqual([0, 1]);
});
