import { hasNoCounterparty, counterpartyPart, normalizeMerchant } from '../classification/merchant-knowledge';
import type { Entry } from '../../hooks/household-data';

// Finds in the bank history what comes back every month: same payer or shop, close amount, close day.
// "sure" was seen in three months or more, five when the bank names nobody; "possible" waits for a confirmation, as do
// yearly payments and money received that the household has not classified yet.
type HistoryEntry = Pick<
  Entry,
  'id' | 'kind' | 'label' | 'amount' | 'date' | 'bankTransactionId' | 'flowType' | 'categoryId'
>;
export type Recurring = {
  key: string;
  kind: 'income' | 'expense';
  label: string;
  categoryId: string;
  amount: number;
  day: number;
  months: number;
  lastDate: string;
  confidence: 'sure' | 'possible';
  cadence: 'monthly' | 'yearly';
  ids: string[];
};
const minimumCents = 300,
  yearlyMinimumCents = 2000,
  anonymousMinimumCents = 5000;
const median = (values: number[]) => {
  const s = [...values].sort((a, b) => a - b),
    m = s.length >> 1;
  return s.length % 2 ? s[m] : Math.round((s[m - 1] + s[m]) / 2);
};
const monthIndex = (date: string) => Number(date.slice(0, 4)) * 12 + Number(date.slice(5, 7)) - 1;
const dayDistance = (a: number, b: number) => {
  const d = Math.abs(a - b);
  return Math.min(d, 30 - Math.min(d, 30));
};
const daysBetween = (a: string, b: string) =>
  Math.round((Date.parse(b + 'T12:00:00Z') - Date.parse(a + 'T12:00:00Z')) / 86400000);
/** Same payer or shop from one statement to the next; null when the bank names nobody. Spaces are dropped: a shop may be
 *  written in one word or two. */
export function payeeKey(entry: Pick<Entry, 'kind' | 'label'>): string | null {
  const words = normalizeMerchant(counterpartyPart(entry.label));
  return !words || hasNoCounterparty(entry.label) ? null : entry.kind + '|' + words.replace(/ /g, '');
}
/** Month a payment belongs to: a payment due on the 1st can be booked on the 30th before, or on the 2nd. */
const cycles = (rows: HistoryEntry[], day: number) =>
  rows.map((r) => {
    const d = Number(r.date.slice(8, 10)),
      shift = d - day > 15 ? 1 : d - day < -15 ? -1 : 0;
    return monthIndex(r.date) + shift;
  });

/** Rows of close amounts together: each group stays within 10 % of its first (largest) amount. */
function amountGroups<T extends HistoryEntry>(rows: T[]): T[][] {
  const groups: T[][] = [];
  for (const row of [...rows].sort((a, b) => b.amount - a.amount)) {
    const last = groups[groups.length - 1];
    if (last && row.amount >= last[0].amount * 0.9) last.push(row);
    else groups.push([row]);
  }
  return groups;
}
/** Same payee before and after a raise: a rhythm of three months or more stops where a new amount, already seen twice,
 *  takes over. Isolated purchases are never chained. */
function joinRaises<T extends HistoryEntry>(groups: T[][]): T[][] {
  const first = (g: T[]) => g.reduce((d, r) => (r.date < d ? r.date : d), g[0].date),
    last = (g: T[]) => g.reduce((d, r) => (r.date > d ? r.date : d), g[0].date),
    level = (g: T[]) => median(g.map((r) => r.amount));
  const ordered = [...groups].sort((a, b) => first(a).localeCompare(first(b))),
    joined: T[][] = [];
  for (const group of ordered) {
    const before = joined.find((g) => {
      const gap = daysBetween(last(g), first(group)),
        newest = g.filter((r) => r.date === last(g)),
        ratio = level(group) / level(newest);
      return g.length >= 3 && group.length >= 2 && gap >= 20 && gap <= 40 && ratio >= 0.67 && ratio <= 1.5;
    });
    if (before) before.push(...group);
    else joined.push([...group]);
  }
  return joined;
}
/** A named payee seen only once a year, at the same season and for a close amount. */
function yearly<T extends HistoryEntry>(key: string, all: T[], today: string): Recurring | null {
  if (key.includes('|?') || all.length < 2 || all.length > 6) return null;
  const rows = [...all].sort((a, b) => b.date.localeCompare(a.date)),
    amounts = rows.map((r) => r.amount);
  if (Math.min(...amounts) < yearlyMinimumCents || Math.min(...amounts) < Math.max(...amounts) * 0.75)
    return null;
  for (let i = 1; i < rows.length; i++)
    if (Math.abs(daysBetween(rows[i].date, rows[i - 1].date) - 365) > 20) return null;
  if (daysBetween(rows[0].date, today) > 385) return null;
  return {
    key: key + '|y' + Math.round(Math.log(amounts[0]) / Math.log(1.25)),
    kind: rows[0].kind,
    label: rows[0].label,
    categoryId: rows[0].categoryId,
    amount: amounts[0],
    day: Number(rows[0].date.slice(8, 10)),
    months: rows.length,
    lastDate: rows[0].date,
    ids: rows.map((r) => r.id),
    confidence: 'possible',
    cadence: 'yearly',
  };
}

export function detectRecurring<T extends HistoryEntry>(
  entries: T[],
  accountId: (entry: T) => string | undefined,
  memberNames: string[],
  today: string,
): Recurring[] {
  const memberWords = memberNames.map((n) =>
      normalizeMerchant(n)
        .split(' ')
        .filter((w) => w.length >= 3),
    ),
    anyMember = new Set(memberWords.flat());
  // The payee is a member when it holds a whole member name, or nothing but words of their names. A shop that shares a
  // family name, or a wage whose reason quotes the member, is kept.
  const isMember = (label: string) => {
    const words = normalizeMerchant(counterpartyPart(label)).split(' ').filter(Boolean);
    return (
      words.length > 0 &&
      (memberWords.some((name) => name.length > 0 && name.every((w) => words.includes(w))) ||
        words.every((w) => anyMember.has(w)))
    );
  };
  const groups = new Map<string, T[]>(),
    lastSeen = new Map<string, string>();
  for (const e of entries) {
    if (!e.bankTransactionId || e.date > today) continue;
    const account = accountId(e) || '';
    if (e.date > (lastSeen.get(account) || '')) lastSeen.set(account, e.date);
    if (
      e.amount < minimumCents ||
      !(e.flowType === 'standard' || (e.flowType === 'review' && e.kind === 'income')) ||
      isMember(e.label)
    )
      continue;
    const payee = payeeKey(e);
    if (!payee && e.amount < anonymousMinimumCents) continue;
    const key = payee || e.kind + '|?' + account;
    const list = groups.get(key);
    if (list) list.push(e);
    else groups.set(key, [e]);
  }
  const found: Recurring[] = [];
  const examine = (key: string, rows: T[]): void => {
    if (rows.length < 2) return;
    const recent = [...rows].sort((a, b) => b.date.localeCompare(a.date)),
      latest = recent[0];
    // The latest statement of that account must still show it, give or take a cycle.
    const fresh = daysBetween(latest.date, lastSeen.get(accountId(latest) || '') || latest.date) <= 40;
    const days = rows.map((r) => Number(r.date.slice(8, 10))),
      day = days.reduce(
        (best, d) =>
          days.reduce((n, x) => n + dayDistance(x, d), 0) < days.reduce((n, x) => n + dayDistance(x, best), 0)
            ? d
            : best,
        days[0],
      );
    const seen = [...new Set(cycles(rows, day))].sort((a, b) => a - b),
      span = seen[seen.length - 1] - seen[0] + 1,
      byAccount = new Map<string, T[]>();
    if (rows.length > seen.length * 1.34) {
      // Two members paying the same insurer, or paid by the same employer: each account has its own rhythm.
      for (const r of rows)
        byAccount.set(accountId(r) || '', [...(byAccount.get(accountId(r) || '') || []), r]);
      if (byAccount.size > 1) for (const part of byAccount.values()) examine(key, part);
      return;
    }
    if (!fresh || days.filter((d) => dayDistance(d, day) <= 7).length < rows.length * 0.7) return;
    if (seen.length < span * 0.75) return;
    // After a raise, the forecast follows the new amount.
    const current = recent.filter((r) => Math.abs(r.amount - latest.amount) <= latest.amount * 0.1),
      amount = median(current.slice(0, 3).map((r) => r.amount)),
      amounts = rows.map((r) => r.amount),
      stable = Math.max(...amounts) - Math.min(...amounts) <= Math.max(...amounts) * 0.02;
    if (seen.length < 3 && !(seen.length === 2 && stable)) return;
    found.push({
      key: key + '|' + Math.round(Math.log(amount) / Math.log(1.25)),
      kind: latest.kind,
      label: latest.label,
      categoryId: latest.categoryId,
      amount,
      day,
      months: seen.length,
      lastDate: latest.date,
      ids: rows.map((r) => r.id),
      confidence:
        latest.flowType !== 'review' && seen.length >= (key.includes('|?') ? 5 : 3) ? 'sure' : 'possible',
      cadence: 'monthly',
    });
  };
  for (const [key, all] of groups) {
    const before = found.length;
    for (const rows of key.includes('|?') ? amountGroups(all) : joinRaises(amountGroups(all)))
      examine(key, rows);
    const once = found.length === before && yearly(key, all, today);
    if (once) found.push(once);
  }
  return found.sort((a, b) => b.amount - a.amount);
}
