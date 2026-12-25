import { test } from 'vitest';
import { strict as assert } from 'node:assert';
import { expenseTotals } from './expense-types.ts';
test('sépare les dépenses et laisse les anciennes opérations non classées', () => {
  assert.deepEqual(
    expenseTotals([
      { kind: 'expense', amount: 80000, expenseType: 'recurring' },
      { kind: 'expense', amount: 5000, expenseType: 'one_off' },
      { kind: 'expense', amount: 2000, expenseType: null },
      { kind: 'expense', amount: 50000, expenseType: null, flowType: 'transfer' },
      { kind: 'income', amount: 10000, expenseType: null },
    ]),
    { recurring: 80000, oneOff: 5000, unclassified: 2000 },
  );
});
