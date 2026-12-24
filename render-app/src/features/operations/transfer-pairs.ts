import type { Entry } from '../../hooks/household-data';

// Money moving between two accounts of the household appears twice in the statements: out of one, into the other.
// Counted as everyday movements it inflates both spending and income. The database pairs transfers of a single
// holder on the same day; these pairs cover the couple's accounts and bank delays, and are always confirmed by hand.
type PairEntry = Pick<Entry, 'id' | 'kind' | 'label' | 'amount' | 'date' | 'bankTransactionId' | 'flowType'>;
export type TransferPair<T> = { out: T; in: T };
export const TRANSFER_DAYS_BEFORE = 1,
  TRANSFER_DAYS_AFTER = 3;
const minimumCents = 1000;
const days = (from: string, to: string) =>
  Math.round((Date.parse(to + 'T12:00:00Z') - Date.parse(from + 'T12:00:00Z')) / 86400000);
const fold = (value: string) =>
  value
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
const cardPayment = /\b(carte|cb|facture)\b/;
// What is left of a transfer label once the bank wording is removed: empty for an anonymous transfer.
const bankWords = new Set(
  'vir virement virements inst instantane sepa recu recus emis emise de du des a au aux vers depuis par pour le la les to from paiement envoye envoyee cpte compte comptes interne eur euro ref m mme mr mlle swift international top up recharge avec courant epargne livret'.split(
    ' ',
  ),
);
const strangerWords = (label: string) =>
  fold(label)
    .split(' ')
    .filter((w) => w.length >= 3 && !/\d/.test(w) && !bankWords.has(w));

/** A label is compatible with an internal transfer when it names nobody, or names a member of the household. */
export function namesOutsider(label: string, memberNames: string[]) {
  const words = strangerWords(label);
  if (!words.length) return false;
  const members = new Set(memberNames.flatMap((n) => fold(n).split(' ')).filter((w) => w.length >= 4));
  return !words.some((w) => members.has(w));
}

/** Pairs where each side has exactly one possible counterpart. Anything ambiguous is left out. */
export function transferPairs<T extends PairEntry>(
  entries: T[],
  accountId: (entry: T) => string | undefined,
  memberNames: string[],
): TransferPair<T>[] {
  const eligible = entries.filter(
    (e) =>
      e.bankTransactionId &&
      e.amount >= minimumCents &&
      ['standard', 'review', 'transfer'].includes(e.flowType) &&
      accountId(e) &&
      !cardPayment.test(fold(e.label)) &&
      !namesOutsider(e.label, memberNames),
  );
  const incoming = new Map<number, T[]>();
  for (const e of eligible)
    if (e.kind === 'income') incoming.set(e.amount, [...(incoming.get(e.amount) || []), e]);
  const matches = eligible
    .filter((e) => e.kind === 'expense')
    .map((out) => ({
      out,
      candidates: (incoming.get(out.amount) || []).filter((i) => {
        const gap = days(out.date, i.date);
        return accountId(i) !== accountId(out) && gap >= -TRANSFER_DAYS_BEFORE && gap <= TRANSFER_DAYS_AFTER;
      }),
    }));
  const uses = new Map<string, number>();
  for (const m of matches) for (const c of m.candidates) uses.set(c.id, (uses.get(c.id) || 0) + 1);
  return matches
    .flatMap(({ out, candidates }) =>
      candidates.length === 1 &&
      uses.get(candidates[0].id) === 1 &&
      (out.flowType !== 'transfer' || candidates[0].flowType !== 'transfer')
        ? [{ out, in: candidates[0] }]
        : [],
    )
    .sort((a, b) => b.out.date.localeCompare(a.out.date));
}
