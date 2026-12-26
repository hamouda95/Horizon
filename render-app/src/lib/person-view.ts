import type { Entry } from '../hooks/household-data';
import type { FilterAccount } from './entry-filters';
import { counterpartyPart } from '../features/classification/merchant-knowledge';

// Each adult follows their own money, and the household adds everyone up. In a personal view, money sent to the other
// member really leaves the pocket, so it counts; the two sides cancel out in the household, where it never does.
type Person = { id: string; name: string };
type PersonEntry = Pick<Entry, 'id' | 'kind' | 'label' | 'amount' | 'date' | 'flowType'>;
const fold = (value: string) =>
  value
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
const days = (a: string, b: string) =>
  Math.abs(Date.parse(a + 'T12:00:00Z') - Date.parse(b + 'T12:00:00Z')) / 86400000;

/** Whose money an operation moves: the holder of the account that paid, otherwise the person typed on the entry. */
export const moneyOwner = (
  entry: Pick<Entry, 'personId'>,
  account: Pick<FilterAccount, 'owner_person_id'> | undefined,
) => account?.owner_person_id ?? entry.personId ?? null;

/** Transfers going from one member to another. Either the label names the other member, or the bank names nobody and the
 *  other member's statement shows the same amount coming from or going to this holder within three days. */
export function memberTransfers<T extends PersonEntry>(
  entries: T[],
  ownerOf: (entry: T) => string | null,
  people: Person[],
): Set<string> {
  const words = people.map((p) => ({ id: p.id, words: fold(p.name).filter((w) => w.length >= 3) })),
    uses = new Map<string, number>();
  for (const p of words) for (const w of new Set(p.words)) uses.set(w, (uses.get(w) || 0) + 1);
  // A family name shared by several members identifies none of them.
  const named = (label: string) => {
    const present = new Set(fold(label));
    return words.filter((p) => p.words.some((w) => uses.get(w) === 1 && present.has(w))).map((p) => p.id);
  };
  // The holder's own name on the line says nothing about the other side.
  const others = (label: string, owner: string) => {
    const party = named(counterpartyPart(label)).filter((id) => id !== owner);
    return party.length ? party : named(label).filter((id) => id !== owner);
  };
  const rows = entries
    .filter((e) => e.flowType === 'transfer' && ownerOf(e))
    .map((entry) => ({ entry, owner: ownerOf(entry)!, names: others(entry.label, ownerOf(entry)!) }));
  const direct = rows.filter((r) => r.names.length > 0),
    silent = rows.filter((r) => r.names.length === 0),
    result = new Set(direct.map((r) => r.entry.id)),
    paired = new Set<string>();
  const match = (row: (typeof rows)[number], candidates: typeof rows) =>
    candidates
      .filter(
        (c) =>
          !paired.has(c.entry.id) &&
          c.entry.kind !== row.entry.kind &&
          c.entry.amount === row.entry.amount &&
          c.owner !== row.owner &&
          row.names.includes(c.owner) &&
          days(c.entry.date, row.entry.date) <= 3,
      )
      .sort((a, b) => days(a.entry.date, row.entry.date) - days(b.entry.date, row.entry.date))[0];
  for (const pool of [direct, silent])
    for (const row of direct) {
      if (paired.has(row.entry.id)) continue;
      const other = match(row, pool);
      if (other) {
        paired.add(row.entry.id).add(other.entry.id);
        result.add(other.entry.id);
      }
    }
  return result;
}

/**
 * Opérations d'une personne, avec ses virements vers ou depuis un autre membre marqués `betweenMembers` : tous les
 * totaux de l'app (lib/flow.ts) les comptent alors dans son reste du mois.
 */
export function personalEntries(
  entries: Entry[],
  accountOf: (entry: Entry) => Pick<FilterAccount, 'owner_person_id'> | undefined,
  people: Person[],
  person: string,
): Entry[] {
  const ownerOf = (entry: Entry) => moneyOwner(entry, accountOf(entry)),
    between = memberTransfers(entries, ownerOf, people);
  return entries
    .filter((entry) => ownerOf(entry) === person)
    .map((entry) => (between.has(entry.id) ? { ...entry, betweenMembers: true } : entry));
}

/** Last operation known for each bank and holder: a statement left behind hides recent income and spending. */
export function lastStatements<T extends Pick<Entry, 'id' | 'date' | 'bankTransactionId'>>(
  entries: T[],
  accountOf: (entry: T) => FilterAccount | undefined,
) {
  const last = new Map<string, { name: string; personId: string | null; date: string }>();
  for (const e of entries) {
    const a = e.bankTransactionId ? accountOf(e) : undefined;
    if (!a) continue;
    const name = a.source_name || a.name,
      key = (a.owner_person_id || '') + '|' + name,
      known = last.get(key);
    if (!known || e.date > known.date) last.set(key, { name, personId: a.owner_person_id, date: e.date });
  }
  return [...last.values()].sort((a, b) => a.date.localeCompare(b.date));
}
