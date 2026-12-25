import { test } from 'vitest';
import { strict as assert } from 'node:assert';
import { generateTips } from './tips.ts';
const e = (x: Partial<Parameters<typeof generateTips>[0][number]>) => ({
  id: 'x',
  label: 'x',
  category: 'Divers',
  date: '2026-01-01',
  kind: 'income' as const,
  amount: 100,
  frequency: 'monthly' as const,
  incomeAllocation: 'calendar' as const,
  ...x,
});
test('compare les revenus affectés et ne suggère aucun mois sans données', () => {
  const t = generateTips(
    [
      e({ id: 'a', date: '2026-01-31', incomeAllocation: 'next_month', amount: 2000 }),
      e({ id: 'b', date: '2026-03-01', amount: 1000 }),
      e({
        id: 'c',
        kind: 'expense',
        date: '2026-03-10',
        frequency: 'annual',
        label: 'Assurance',
        amount: 900,
      }),
    ],
    '2026',
  );
  assert.equal(t[0].type, 'timing');
  assert.equal(t[0].betterMonth, '2026-02');
  assert.equal(t[0].currentIncome, 1000);
});
test('ne déduit rien à partir de revenus absents', () => {
  const t = generateTips(
    [
      e({ id: 'a', date: '2026-02-01', amount: 2000 }),
      e({ id: 'b', date: '2026-03-01', amount: 1000 }),
      e({ id: 'c', kind: 'expense', date: '2026-04-10', frequency: 'annual' }),
    ],
    '2026',
  );
  assert.equal(t.filter((x) => x.type === 'timing').length, 0);
});
test('limite les analyses à l’année choisie', () => {
  const t = generateTips([e({ kind: 'expense', date: '2025-01-01', amount: 1000 })], '2026');
  assert.equal(t.length, 0);
});
