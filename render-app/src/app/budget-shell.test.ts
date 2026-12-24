import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, expect, it, vi } from 'vitest';
import type { User } from '@supabase/supabase-js';
vi.mock('../hooks/useHouseholdData', () => ({
  useHouseholdData: () => ({
    home: {
      id: 'fixture',
      name: 'Foyer fictif',
      role: 'owner',
      savingsRate: null,
      incomeTypes: '["Salaire"]',
      expenseTypes: '["Courses"]',
      categories: [{ id: 'food', name: 'Courses', kind: 'expense', active: true }],
      people: [],
    },
    households: [],
    entries: [],
    loans: [
      { id: 'loan', borrower: 'Personne fictive', opening_principal_cents: 0, opened_on: null, notes: '' },
    ],
    selectHousehold: () => {},
    loading: false,
    error: '',
    setError: () => {},
    subcategories: [],
    setSubcategories: () => {},
    plans: [],
    refreshVersion: 0,
    load: async () => true,
  }),
}));
import Budget from './Budget';
afterEach(() => vi.unstubAllGlobals());
it('rend le module des prêts une seule fois, hors du fil d’Ariane', () => {
  vi.stubGlobal('window', { location: { hash: '#/loans' } });
  const user = { id: 'fixture', email: 'fixture@example.invalid', user_metadata: {} } as User;
  const html = renderToStaticMarkup(createElement(Budget, { user, onSignOut: () => {} }));
  const header = html.match(/<header>[\s\S]*?<\/header>/)?.[0] || '';
  expect(header).toContain('Prêts et créances');
  expect(header).not.toContain('loans-workspace');
  expect(header).not.toContain('<h1>');
  expect(html.match(/class="module-page loans-workspace"/g)).toHaveLength(1);
});
