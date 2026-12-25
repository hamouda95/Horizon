import type { HouseholdPerson } from '../../hooks/household-data';
import { isMemberTransfer } from '../classification/member-transfer';

// Mouvements qui semblent rester dans le foyer mais faussent les totaux : un virement entre ses propres comptes encore
// « à vérifier », ou un virement qui nomme un membre et compte comme dépense ou revenu. Proposés, jamais corrigés seuls.

type Reviewable = { id: string; label: string; flowType?: string; amount: number };
const fold = (value: string) =>
  ` ${value
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()} `;
const ownAccounts = / (cpte a cpte|compte a compte|virement interne|vir interne) /;

export function likelyInternal<T extends Reviewable>(
  entries: T[],
  people: Pick<HouseholdPerson, 'name' | 'relationship' | 'active'>[],
): T[] {
  // Un prénom de trois lettres se confond trop facilement avec un sigle.
  const known = people.filter((p) =>
    fold(p.name)
      .split(' ')
      .some((w) => w.length >= 4),
  );
  return entries.filter((e) =>
    e.flowType === 'review'
      ? ownAccounts.test(fold(e.label)) || isMemberTransfer(e.label, known)
      : (e.flowType || 'standard') === 'standard' && isMemberTransfer(e.label, known),
  );
}
