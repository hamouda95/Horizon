import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import BudgetWorkspace from './BudgetWorkspace';
import type { Entry } from '../../hooks/household-data';
it('le budget restant compte aussi les sorties hors enveloppe, sans inventer un plafond pour les sorties non configurées', () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-10-30T12:00:00Z'));
  try {
    const row = (id: string, amount: number): Entry => ({
      id,
      categoryId: id,
      category: id,
      amount,
      kind: 'expense',
      flowType: 'standard',
      label: id,
      date: '2026-10-20',
      frequency: 'monthly',
      incomeAllocation: 'calendar',
      expenseType: null,
      bankTransactionId: null,
      personId: null,
      subcategoryId: null,
    });
    const html = renderToStaticMarkup(
      createElement(BudgetWorkspace, {
        categories: [
          { id: 'a', name: 'Courses', kind: 'expense', active: true },
          { id: 'b', name: 'Transport', kind: 'expense', active: true },
        ],
        entries: [row('a', 10000), row('b', 5000)],
        budgets: [{ id: 'cap', category_id: 'a', month: '2026-10-01', amount_cents: 20000 }],
        month: '2026-10',
        setMonth: () => {},
        loading: false,
        error: '',
        settings: 'Réglages internes à ouvrir',
      }),
    );
    expect(html).toContain('100,00');
    expect(html).toContain('150,00');
    expect(html).toContain('50,00');
    expect(html).toContain('Budget restant');
    expect(html).toMatch(/dont 50,00\s€ hors enveloppe/);
    expect(html).toContain('Non défini');
    expect(html).not.toContain('Réglages internes à ouvrir');
  } finally {
    vi.useRealTimers();
  }
});
