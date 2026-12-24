import { expect, it } from 'vitest';
import { aiCandidates, isCatchAll } from './ai-suggestions';

const categories = [
  { id: 'other', name: 'Autres dépenses' },
  { id: 'food', name: 'Courses' },
  { id: 'misc', name: 'Divers' },
];
const e = (
  id: string,
  label: string,
  categoryId: string,
  flowType = 'standard',
  date = '2026-10-10',
  kind: 'income' | 'expense' = 'expense',
) => ({ id, label, date, kind, categoryId, subcategoryId: null, flowType });

it('reconnaît les catégories fourre-tout', () => {
  expect(['Autres dépenses', 'Autre', 'Divers', 'À classer'].map(isCatchAll)).toEqual([
    true,
    true,
    true,
    true,
  ]);
  expect(['Courses', 'Autoroute', 'Diversification'].map(isCatchAll)).toEqual([false, false, false]);
});

it('propose les opérations à vérifier ou rangées dans un fourre-tout, sans toucher aux virements décidés', () => {
  const list = aiCandidates(
    [
      e('a', 'CB X', 'food', 'review', '2026-10-01'),
      e('b', 'CB Y', 'other', 'standard', '2026-10-05'),
      e('c', 'VIR', 'other', 'transfer'),
      e('d', 'CB Z', 'food'),
      e('f', 'CB W', 'misc', 'standard', '2026-10-20'),
    ],
    categories,
  );
  expect(list.map((x) => x.id)).toEqual(['f', 'b', 'a']);
});
