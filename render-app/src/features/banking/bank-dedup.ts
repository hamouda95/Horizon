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
/** Mots qui nomment le payeur ou le commerçant dans un libellé et son détail. */
const nameWords = (label: string, detail: string) =>
  normalizeMerchant(decode(`${label} ${detail}`))
    .split(' ')
    .filter((word) => word.length > 1 && !isGenericMerchantKey(word));
/** Deux exports d'une même opération : tous les mots de l'un se retrouvent dans l'autre, même coupés. */
function sameWording(a: string[], b: string[]) {
  const [short, long] = a.length <= b.length ? [a, b] : [b, a];
  return (
    short.length > 0 &&
    short.every((word) =>
      long.some(
        (other) =>
          other === word ||
          (Math.min(word.length, other.length) >= 4 && (other.startsWith(word) || word.startsWith(other))),
      ),
    )
  );
}
const baseOf = (fingerprint: string) => canonicalFingerprint(fingerprint).replace(/\|occurrence:\d+$/, '');

/**
 * Donne à chaque ligne du relevé l'identité de l'opération déjà enregistrée qu'elle répète, une seule fois chacune :
 * 1. même identifiant de la banque ; 2. même libellé (et même détail quand le libellé ne nomme personne) ;
 * 3. même jour, même montant et mêmes noms, venus d'un autre format de fichier.
 * Une ligne vraiment nouvelle reçoit un numéro libre : un second paiement identique le même jour n'est jamais perdu.
 */
export function alignWithKnown(
  rows: StatementTransaction[],
  known: KnownTransaction[],
  format: string | undefined,
): StatementTransaction[] {
  if (!known.length) return rows;
  const used = new Set<string>(),
    matched = new Map<StatementTransaction, KnownTransaction>(),
    byReference = new Map<string, KnownTransaction>(),
    byBase = new Map<string, KnownTransaction[]>(),
    byAmount = new Map<string, KnownTransaction[]>();
  const push = (map: Map<string, KnownTransaction[]>, key: string, value: KnownTransaction) => {
    const list = map.get(key);
    if (list) list.push(value);
    else map.set(key, [value]);
  };
  for (const k of known) {
    if (k.external_id) byReference.set(k.external_id, k);
    push(byBase, baseOf(k.fingerprint), k);
    push(byAmount, `${k.transaction_date}|${k.amount_cents}|${k.currency}`, k);
  }
  const take = (row: StatementTransaction, k: KnownTransaction | undefined) => {
    if (!k || used.has(k.id)) return;
    used.add(k.id);
    matched.set(row, k);
  };
  const usable = rows.filter((row) => !row.error);
  for (const row of usable) {
    const k = row.externalId ? byReference.get(row.externalId) : undefined;
    if (k && k.amount_cents === row.amountCents) take(row, k);
  }
  const readable = (label: string, detail: string) => decode(readableBankLabel(label, detail));
  for (const exact of [true, false])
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
  for (const row of usable) {
    if (matched.has(row)) continue;
    const words = nameWords(row.label, row.suggestedLabel || '');
    take(
      row,
      (byAmount.get(`${row.transactionDate}|${row.amountCents}|${row.currency}`) || []).find((k) => {
        const other = metadata(k, 'format');
        return (
          !used.has(k.id) &&
          other !== '' &&
          other !== 'unknown' &&
          other !== format &&
          sameWording(words, nameWords(k.label, metadata(k, 'suggested_label')))
        );
      }),
    );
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
    const base = baseOf(row.fingerprint);
    if (!numbers.has(base)) return row;
    const next = numbers.get(base)! + 1;
    numbers.set(base, next);
    return { ...row, fingerprint: `${base}|occurrence:${next}` };
  });
}
