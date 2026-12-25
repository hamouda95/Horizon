// Reconnaît une opération déjà importée, même si la banque l'exporte autrement ou avec un jour de décalage.

import { readableBankLabel } from '../classification/bank-label';
import {
  hasNoCounterparty,
  isGenericMerchantKey,
  normalizeMerchant,
} from '../classification/merchant-knowledge';
import type { StatementTransaction } from './bank-import';

export function canonicalFingerprint(value: string) {
  const result = value.replace(/\|id:.*$/, '|occurrence:1');
  return result.startsWith('row:') && !/\|occurrence:[0-9]+$/.test(result)
    ? result + '|occurrence:1'
    : result;
}
type Account = { id: string; owner_user_id: string };
type Transaction = { bank_account_id: string; fingerprint: string };
export function userFingerprints(
  accounts: Account[],
  transactions: Transaction[],
  userId: string,
  accountId: string,
  allowOtherAccountDuplicates = false,
) {
  const ids = new Set(
    accounts
      .filter((a) => a.owner_user_id === userId && (!allowOtherAccountDuplicates || a.id === accountId))
      .map((a) => a.id),
  );
  return new Set(
    transactions.filter((t) => ids.has(t.bank_account_id)).map((t) => canonicalFingerprint(t.fingerprint)),
  );
}
export function overlappingAccount<T extends Account>(
  accounts: T[],
  transactions: Transaction[],
  fingerprints: string[],
  userId: string,
): T | null {
  const keys = new Set(fingerprints.map(canonicalFingerprint)),
    ranked = accounts
      .filter((a) => a.owner_user_id === userId)
      .map((account) => ({
        account,
        count: transactions.filter(
          (t) => t.bank_account_id === account.id && keys.has(canonicalFingerprint(t.fingerprint)),
        ).length,
      }))
      .sort((a, b) => b.count - a.count);
  return ranked[0]?.count > 0 && ranked[0].count > (ranked[1]?.count || 0) ? ranked[0].account : null;
}
export function repeatedUserOperations(accounts: Account[], transactions: Transaction[], userId: string) {
  const ids = new Set(accounts.filter((a) => a.owner_user_id === userId).map((a) => a.id)),
    seen = new Set<string>();
  let duplicates = 0;
  for (const t of transactions)
    if (ids.has(t.bank_account_id)) {
      if (seen.has(canonicalFingerprint(t.fingerprint))) duplicates++;
      else seen.add(canonicalFingerprint(t.fingerprint));
    }
  return duplicates;
}

type Booked = {
  id: string;
  bank_account_id: string;
  canonical_key: string;
  label: string;
  transaction_date: string;
};
const dayAfter = (date: string) => {
  const d = new Date(date + 'T12:00:00Z');
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
};
/** The same card payment exported twice with booking dates one day apart: its label carries the purchase
 * date ("CARTE 19/09 …"), so equal amounts and labels one day apart are one operation, not two. */
export function shiftedDuplicatePairs<T extends Booked>(transactions: T[]): Array<[T, T]> {
  const groups = new Map<string, T[]>();
  for (const t of transactions) {
    if (!/\b\d{2}\/\d{2}\b/.test(t.label)) continue;
    const key = t.bank_account_id + '|' + t.canonical_key.replace(/^[^|]*\|/, '');
    groups.set(key, [...(groups.get(key) || []), t]);
  }
  const pairs: Array<[T, T]> = [];
  for (const rows of groups.values()) {
    const byDate = new Map<string, T[]>();
    for (const t of rows) byDate.set(t.transaction_date, [...(byDate.get(t.transaction_date) || []), t]);
    const used = new Set<string>();
    for (const date of [...byDate.keys()].sort()) {
      const later = (byDate.get(dayAfter(date)) || []).filter((t) => !used.has(t.id));
      for (const first of byDate.get(date)!.filter((t) => !used.has(t.id))) {
        const second = later.find((t) => !used.has(t.id));
        if (!second) break;
        used.add(first.id);
        used.add(second.id);
        pairs.push([first, second]);
      }
    }
  }
  return pairs;
}

/** Opération déjà enregistrée sur le compte, telle que la page des comptes la charge. */
export type KnownTransaction = {
  id: string;
  external_id: string | null;
  transaction_date: string;
  amount_cents: number;
  currency: string;
  label: string;
  fingerprint: string;
  occurrence_index?: number | null;
  source_metadata?: unknown;
};
const metadata = (known: KnownTransaction, key: string) => {
  const value = (known.source_metadata as Record<string, unknown> | null | undefined)?.[key];
  return typeof value === 'string' ? value : '';
};
const decode = (value: string) => value.replace(/&amp;/g, '&');
/** Mots qui nomment le payeur ou le commerçant, sans les références techniques d'un prélèvement. */
const nameWords = (text: string) =>
  normalizeMerchant(decode(text).replace(/\b(?:ECH|MDT|ID EMETTEUR|REF|REFDO)\/\S*/gi, ' '))
    .split(' ')
    .filter((word) => word.length > 1 && !isGenericMerchantKey(word));
/** Deux exports d'une même opération : tous les mots de l'un se retrouvent dans l'autre. Un nom coupé par la banque ne
 *  l'est qu'à la fin : deux lettres suffisent alors, si tout le reste concorde. */
function sameWords(a: string[], b: string[]) {
  const [short, long] = a.length <= b.length ? [a, b] : [b, a];
  return (
    short.length > 0 &&
    short.every((word, n) => {
      const least = n === short.length - 1 && n > 0 ? 2 : 4;
      return long.some(
        (other) =>
          other === word ||
          (word.length >= least && other.startsWith(word)) ||
          (other.length >= 4 && word.startsWith(other)),
      );
    })
  );
}
type Wording = { label: string; detail: string };
/** Le nom peut être dans le libellé, ou dans le détail : comparer les deux façons de l'écrire. */
const sameWording = (a: Wording, b: Wording) =>
  [a.label, `${a.label} ${a.detail}`].some((x) =>
    [b.label, `${b.label} ${b.detail}`].some(
      (y) => sameWords(nameWords(x), nameWords(y)) || sameWords(nameWords(y), nameWords(x)),
    ),
  );
/** Un export sans aucun nom (« VIR SEPA RECU ») face à un export qui commence pareil et nomme quelqu'un. */
const plain = (value: string) =>
  decode(value)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
const namelessTwin = (a: Wording, b: Wording) =>
  [
    [a, b],
    [b, a],
  ].some(
    ([bare, full]) =>
      !nameWords(`${bare.label} ${bare.detail}`).length && plain(full.label).startsWith(plain(bare.label)),
  );
const baseOf = (fingerprint: string) => canonicalFingerprint(fingerprint).replace(/\|occurrence:\d+$/, '');

/**
 * Donne à chaque ligne du relevé l'identité de l'opération déjà enregistrée qu'elle répète, une seule fois chacune :
 * 1. même libellé et même détail ; 2. même identifiant de la banque ; 3. même libellé, le détail manquant d'un côté ;
 * 4. même jour, même montant et mêmes noms, venus d'un autre format de fichier.
 * Une ligne vraiment nouvelle reçoit un numéro libre : un second paiement identique le même jour n'est jamais perdu.
 */
export function alignWithKnown(
  rows: StatementTransaction[],
  known: KnownTransaction[],
  format: string | undefined,
): StatementTransaction[] {
  // A reference without a digit (« NCB »), or repeated in the file, identifies nothing.
  const references = new Map<string, number>();
  for (const row of rows)
    if (row.externalId) references.set(row.externalId, (references.get(row.externalId) || 0) + 1);
  rows = rows.map((row) =>
    row.externalId && (!/\d/.test(row.externalId) || references.get(row.externalId)! > 1)
      ? { ...row, externalId: null, reference: row.reference || row.externalId }
      : row,
  );
  if (!known.length) return rows;
  const used = new Set<string>(),
    matched = new Map<StatementTransaction, KnownTransaction>(),
    byReference = new Map<string, KnownTransaction[]>(),
    byBase = new Map<string, KnownTransaction[]>(),
    byAmount = new Map<string, KnownTransaction[]>();
  const push = (map: Map<string, KnownTransaction[]>, key: string, value: KnownTransaction) => {
    const list = map.get(key);
    if (list) list.push(value);
    else map.set(key, [value]);
  };
  for (const k of known) {
    if (k.external_id) push(byReference, k.external_id, k);
    push(byBase, baseOf(k.fingerprint), k);
    push(byAmount, `${k.transaction_date}|${k.amount_cents}|${k.currency}`, k);
  }
  const take = (row: StatementTransaction, k: KnownTransaction | undefined) => {
    if (!k || used.has(k.id)) return;
    used.add(k.id);
    matched.set(row, k);
  };
  const usable = rows.filter((row) => !row.error);
  const readable = (label: string, detail: string) => decode(readableBankLabel(label, detail));
  const byReferenceToo = () => {
    for (const row of usable) {
      if (matched.has(row)) continue;
      // Some banks restart their references in every file: the amount and a close date must agree too.
      take(
        row,
        (byReference.get(row.externalId || '') || []).find(
          (k) =>
            !used.has(k.id) &&
            k.amount_cents === row.amountCents &&
            Math.abs(Date.parse(k.transaction_date) - Date.parse(row.transactionDate)) <= 10 * 86400000,
        ),
      );
    }
  };
  // The very same line first: a reference that restarts would otherwise claim the operation of another line.
  for (const exact of [true, false]) {
    if (!exact) byReferenceToo();
    for (const row of usable) {
      if (matched.has(row)) continue;
      const detail = row.suggestedLabel || '',
        free = (byBase.get(baseOf(row.fingerprint)) || []).filter((k) => !used.has(k.id));
      take(
        row,
        free.find((k) => {
          const other = metadata(k, 'suggested_label');
          if (readable(row.label, detail) === readable(k.label, other)) return true;
          // Two anonymous payments with different payees are two operations, whatever their common wording.
          return !exact && (!detail || !other || !hasNoCounterparty(row.label));
        }),
      );
    }
  }
  const dayKey = (row: StatementTransaction) => `${row.transactionDate}|${row.amountCents}|${row.currency}`;
  for (const nameless of [false, true])
    for (const row of usable) {
      if (matched.has(row)) continue;
      const mine = { label: row.label, detail: row.suggestedLabel || '' },
        free = (byAmount.get(dayKey(row)) || []).filter((k) => {
          const other = metadata(k, 'format');
          return !used.has(k.id) && other !== '' && other !== 'unknown' && other !== format;
        }),
        theirs = (k: KnownTransaction) => ({ label: k.label, detail: metadata(k, 'suggested_label') });
      if (!nameless)
        take(
          row,
          free.find((k) => sameWording(mine, theirs(k))),
        );
      // Without a name, only a day with a single operation of that amount on each side leaves no doubt.
      else if (
        free.length === 1 &&
        usable.filter((x) => !matched.has(x) && dayKey(x) === dayKey(row)).length === 1 &&
        namelessTwin(mine, theirs(free[0]))
      )
        take(row, free[0]);
    }
  const numbers = new Map<string, number>();
  for (const [base, list] of byBase)
    numbers.set(
      base,
      Math.max(
        ...list.map(
          (k) => k.occurrence_index || Number(k.fingerprint.match(/\|occurrence:(\d+)$/)?.[1] || 1),
        ),
      ),
    );
  return rows.map((row) => {
    if (row.error) return row;
    const k = matched.get(row);
    if (k)
      return {
        ...row,
        label: k.label,
        fingerprint: `${baseOf(k.fingerprint)}|occurrence:${k.occurrence_index || Number(k.fingerprint.match(/\|occurrence:(\d+)$/)?.[1] || 1)}`,
      };
    // The database would take a known reference for a repeat: this line is new, whatever its reference says.
    if (row.externalId && byReference.has(row.externalId))
      row = { ...row, externalId: null, reference: row.reference || row.externalId };
    const base = baseOf(row.fingerprint);
    if (!numbers.has(base)) return row;
    const next = numbers.get(base)! + 1;
    numbers.set(base, next);
    return { ...row, fingerprint: `${base}|occurrence:${next}` };
  });
}
