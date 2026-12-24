import { expect, it } from 'vitest';
import { financialPeriod, loanPosition } from './finance-engine';
import {
  effectiveCategoryBudget,
  resolvedCategoryBudgets,
  type BudgetRule,
} from '../features/budget/recurring-budgets';
import type { Entry } from '../hooks/household-data';
const e = (
  id: string,
  kind: Entry['kind'],
  amount: number,
  flowType: Entry['flowType'],
  date = '2026-10-20',
): Entry => ({
  id,
  kind,
  amount,
  flowType,
  date,
  category: 'Test',
  categoryId: 'c',
  frequency: 'monthly',
  incomeAllocation: 'calendar',
  expenseType: null,
  label: 'Fixture',
  bankTransactionId: null,
  personId: null,
  subcategoryId: null,
  loanId: flowType === 'loan' ? 'l' : null,
});
it('un remboursement de créance augmente la trésorerie sans gonfler les revenus ni le budget consommé', () => {
  const rows = [
    e('a', 'income', 60000, 'loan'),
    e('b', 'expense', 20000, 'loan'),
    e('c', 'income', 250000, 'standard'),
    e('d', 'expense', 10000, 'standard'),
    e('f', 'expense', 99999, 'standard', '2026-11-01'),
  ];
  const p = financialPeriod(rows, '2026-10', '2026-10-30');
  expect(p).toMatchObject({ income: 250000, expense: 10000, balance: 280000 });
  expect(p.flows).toMatchObject({
    loanRepayments: 60000,
    loanAdvances: 20000,
    moneyIn: 310000,
    moneyOut: 30000,
  });
  expect(p.byCategory.get('c')).toBe(10000);
  expect(
    loanPosition(
      { id: 'l', borrower: 'Fixture', opening_principal_cents: 100000, opened_on: null, notes: '' },
      rows,
      '2026-10-30',
    ),
  ).toEqual({ lent: 120000, repaid: 60000, outstanding: 60000 });
});
const rule = (
  id: string,
  effective_month: string,
  amount_cents: number,
  revision = 1,
  cadence = 'monthly',
): BudgetRule => ({
  id,
  category_id: 'c',
  effective_month,
  amount_cents,
  revision,
  cadence,
  enabled: true,
  created_at: '',
});
it('reconduit les enveloppes sans réécrire le passé et conserve les plafonds ponctuels', () => {
  const rules = [rule('a', '2026-10-01', 35000), rule('b', '2026-12-01', 40000, 2)];
  expect(effectiveCategoryBudget([], rules, 'c', '2026-11')?.amount_cents).toBe(35000);
  expect(effectiveCategoryBudget([], rules, 'c', '2027-01')?.amount_cents).toBe(40000);
  expect(effectiveCategoryBudget([], rules, 'c', '2026-09')).toBeNull();
  expect(
    effectiveCategoryBudget(
      [{ id: 'override', category_id: 'c', month: '2026-11-01', amount_cents: 123 }],
      rules,
      'c',
      '2026-11',
    )?.amount_cents,
  ).toBe(123);
  expect(
    effectiveCategoryBudget([], [...rules, rule('c', '2026-12-01', 50000, 3)], 'c', '2026-12')?.amount_cents,
  ).toBe(50000);
});
it('répartit les budgets annuels au centime près et conserve une année mixte', () => {
  const months = Array.from({ length: 12 }, (_, i) => '2027-' + String(i + 1).padStart(2, '0'));
  const rules = [rule('a', '2027-01-01', 100001, 1, 'annual')];
  expect(resolvedCategoryBudgets([], rules, months).reduce((n, b) => n + b.amount_cents, 0)).toBe(100001);
  expect(
    resolvedCategoryBudgets([], [...rules, rule('b', '2027-07-01', 20000, 2)], months).reduce(
      (n, b) => n + b.amount_cents,
      0,
    ),
  ).toBe(170003);
});
import { financialInsights } from '../features/reports/financial-insights';
it('ne projette pas sans historique et sépare les remboursements des anomalies de consommation', () => {
  expect(financialInsights([e('a', 'income', 60000, 'loan')], '2026-10-20').projected).toBeNull();
  const rows = [
    e('a', 'expense', 1000, 'standard', '2026-09-25'),
    e('b', 'expense', 2000, 'standard', '2026-08-25'),
    e('c', 'expense', 1000, 'standard', '2026-08-10'),
    e('d', 'expense', 10000, 'standard'),
    e('r', 'income', 60000, 'loan'),
  ];
  expect(financialInsights(rows, '2026-10-20')).toMatchObject({ projected: 11500, spent: 10000 });
  expect(financialInsights(rows, '2026-10-20').anomalies.map((e) => e.id)).toEqual(['d']);
});
