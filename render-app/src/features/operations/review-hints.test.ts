import { expect, it } from 'vitest';
import { likelyInternal } from './review-hints';

const e = (id: string, label: string, flowType = 'review') => ({ id, label, flowType, amount: 1000 });
const person = (name: string, relationship: 'self' | 'child' = 'self') => ({
  name,
  relationship,
  active: true,
});

it('repère les virements entre membres, même déjà comptés comme dépense ou revenu', () => {
  const rows = [
    e('a', 'VIR INST TRISTAN EXEMPLE'),
    e('b', 'VIR CPTE A CPTE RECU'),
    e('c', 'VIR SEPA RECU'),
    e('d', 'VIR INST SONIA BENALI', 'standard'),
    e('e', 'CB TRISTANA MARKET', 'standard'),
    e('f', 'To Nadia Benali', 'standard'),
    e('g', 'VIR INST SONIA BENALI', 'transfer'),
  ];
  expect(likelyInternal(rows, [person('Tristan'), person('Sonia')]).map((r) => r.id)).toEqual([
    'a',
    'b',
    'd',
  ]);
});

it('ignore les prénoms trop courts pour être fiables et ceux des enfants', () => {
  expect(
    likelyInternal(
      [e('a', 'VIR INST ABM SERVICES'), e('b', 'VIR INST NOEMIE')],
      [person('ABM'), person('Noemie', 'child')],
    ),
  ).toEqual([]);
});
