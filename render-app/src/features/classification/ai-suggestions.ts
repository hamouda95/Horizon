import type { FlowType } from '../../lib/flow';

// Choisit les opérations qui méritent une suggestion : « à vérifier », ou rangées dans une catégorie fourre-tout.

export type AiSuggestion = {
  entryId: string;
  categoryId: string;
  subcategoryId: string | null;
  flowType: FlowType;
  confidence: 'high' | 'medium' | 'low';
  reason: string;
};
type Candidate = {
  id: string;
  label: string;
  date: string;
  kind: 'income' | 'expense';
  categoryId: string;
  flowType: string;
};
type Category = { id: string; name: string };

const folded = (value: string) => value.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();
/** Catch-all categories ("Autres dépenses", "Divers"…) are where unrecognised operations end up. */
export const isCatchAll = (name: string) =>
  /^(autres?|divers|non classe|a classer|inconnu)\b/.test(folded(name));
// Natures the user or the import already decided: the AI does not second-guess them.
const settledFlows = new Set(['transfer', 'savings', 'investment', 'loan']);

/** Operations worth a suggestion: still to review, or parked in a catch-all category; most recent first. */
export function aiCandidates<T extends Candidate>(entries: T[], categories: Category[], limit = 300): T[] {
  const catchAll = new Set(categories.filter((c) => isCatchAll(c.name)).map((c) => c.id));
  return entries
    .filter((e) => e.flowType === 'review' || (catchAll.has(e.categoryId) && !settledFlows.has(e.flowType)))
    .sort((a, b) => b.date.localeCompare(a.date))
    .slice(0, limit);
}
