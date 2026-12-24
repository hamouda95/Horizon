import { expect, it } from 'vitest';
import { namesOutsider, transferPairs } from './transfer-pairs';
type Row = {
  id: string;
  kind: 'income' | 'expense';
  label: string;
  amount: number;
  date: string;
  bankTransactionId: string | null;
  flowType: 'standard' | 'review' | 'transfer';
  account: string;
};
const row = (
  id: string,
  kind: Row['kind'],
  label: string,
  amount: number,
  date: string,
  account: string,
  extra: Partial<Row> = {},
): Row => ({
  id,
  kind,
  label,
  amount,
  date,
  account,
  bankTransactionId: 't' + id,
  flowType: 'standard',
  ...extra,
});
const members = ['Camille Durand', 'Alex Martin'],
  pairs = (rows: Row[]) => transferPairs(rows, (e) => e.account, members).map((p) => p.out.id + p.in.id);

it('apparie un virement entre deux titulaires malgré un jour de décalage', () => {
  expect(
    pairs([
      row('a', 'expense', 'To Alex MARTIN', 75000, '2026-09-20', 'x'),
      row('b', 'income', 'VIR INST CAMILLE DURAND', 75000, '2026-09-21', 'y'),
    ]),
  ).toEqual(['ab']);
});
it('accepte un libellé anonyme mais jamais un tiers nommé, une carte ou une saisie manuelle', () => {
  expect(
    pairs([
      row('a', 'expense', 'VIR SEPA INST EMIS', 30000, '2026-09-28', 'x'),
      row('b', 'income', 'Paiement envoyé par MARTIN ALEX', 30000, '2026-09-28', 'y', { flowType: 'review' }),
    ]),
  ).toEqual(['ab']);
  expect(
    pairs([
      row('a', 'expense', 'To Dominique Petit', 30000, '2026-09-28', 'x'),
      row('b', 'income', 'VIR SEPA RECU', 30000, '2026-09-28', 'y'),
    ]),
  ).toEqual([]);
  expect(
    pairs([
      row('a', 'expense', 'CARTE 28/09 MARCHE', 30000, '2026-09-28', 'x'),
      row('b', 'income', 'VIR SEPA RECU', 30000, '2026-09-28', 'y'),
    ]),
  ).toEqual([]);
  expect(
    pairs([
      row('a', 'expense', 'VIR SEPA EMIS', 30000, '2026-09-28', 'x', { bankTransactionId: null }),
      row('b', 'income', 'VIR SEPA RECU', 30000, '2026-09-28', 'y'),
    ]),
  ).toEqual([]);
});
it('laisse de côté les cas ambigus, le même compte, un délai trop long et les paires déjà classées', () => {
  const out = row('a', 'expense', 'VIR EMIS', 30000, '2026-09-28', 'x'),
    into = row('b', 'income', 'VIR RECU', 30000, '2026-09-28', 'y');
  expect(pairs([out, into, row('c', 'income', 'VIR RECU', 30000, '2026-09-29', 'z')])).toEqual([]);
  expect(pairs([out, { ...into, account: 'x' }])).toEqual([]);
  expect(pairs([out, { ...into, date: '2026-10-02' }])).toEqual([]);
  expect(
    pairs([
      { ...out, flowType: 'transfer' },
      { ...into, flowType: 'transfer' },
    ]),
  ).toEqual([]);
  expect(pairs([{ ...out, flowType: 'transfer' }, into])).toEqual(['ab']);
});
it('reconnaît un tiers dans un libellé de virement', () => {
  expect(namesOutsider('VIR SEPA INST RECU', members)).toBe(false);
  expect(namesOutsider('Virement à : Alex MARTIN', members)).toBe(false);
  expect(namesOutsider('VIR SEPA SOCIETE FICTIVE', members)).toBe(true);
});
