import { hasNoCounterparty, counterpartyPart, normalizeMerchant } from '../classification/merchant-knowledge';
import type { Entry } from '../../hooks/household-data';

// Finds in the bank history what comes back every month: same payer or shop, close amount, close day.
// "sure" was seen in three months or more, five when the bank names nobody; "possible" waits for a confirmation.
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
  ids: string[];
};
const minimumCents = 300,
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
export function detectRecurring<T extends HistoryEntry>(
  entries: T[],
  accountId: (entry: T) => string | undefined,
  memberNames: string[],
  today: string,
): Recurring[] {
  const members = new Set(
    memberNames.flatMap((n) => normalizeMerchant(n).split(' ')).filter((w) => w.length >= 4),
  );
  const groups = new Map<string, T[]>(),
    lastSeen = new Map<string, string>();
  for (const e of entries) {
    if (!e.bankTransactionId || e.date > today) continue;
    const account = accountId(e) || '';
    if (e.date > (lastSeen.get(account) || '')) lastSeen.set(account, e.date);
    if (
      e.amount < minimumCents ||
      !(e.flowType === 'standard' || (e.flowType === 'review' && e.kind === 'income'))
    )
      continue;
    const words = normalizeMerchant(e.label);
    if (words.split(' ').some((w) => members.has(w))) continue;
    const payee = payeeKey(e);
    if (!payee && e.amount < anonymousMinimumCents) continue;
    const key = payee || e.kind + '|?' + account;
    groups.set(key, [...(groups.get(key) || []), e]);
  }
  const found: Recurring[] = [];
  for (const [key, all] of groups)
    for (const rows of amountGroups(all)) {
      if (rows.length < 2) continue;
      const recent = [...rows].sort((a, b) => b.date.localeCompare(a.date)),
        latest = recent[0];
      // The latest statement of that account must still show it, give or take a cycle.
      if (daysBetween(latest.date, lastSeen.get(accountId(latest) || '') || latest.date) > 40) continue;
      const days = rows.map((r) => Number(r.date.slice(8, 10))),
        day = days.reduce(
          (best, d) =>
            days.reduce((n, x) => n + dayDistance(x, d), 0) <
            days.reduce((n, x) => n + dayDistance(x, best), 0)
              ? d
              : best,
          days[0],
        );
      if (days.filter((d) => dayDistance(d, day) <= 7).length < rows.length * 0.7) continue;
      const seen = [...new Set(cycles(rows, day))].sort((a, b) => a - b),
        span = seen[seen.length - 1] - seen[0] + 1;
      if (rows.length > seen.length * 1.34 || seen.length < span * 0.75) continue;
      const amounts = recent.slice(0, 3).map((r) => r.amount),
        stable = Math.abs(rows[0].amount - rows[rows.length - 1].amount) <= rows[0].amount * 0.02;
      if (seen.length < 3 && !(seen.length === 2 && stable)) continue;
      found.push({
        key: key + '|' + Math.round(Math.log(median(amounts)) / Math.log(1.25)),
        kind: latest.kind,
        label: latest.label,
        categoryId: latest.categoryId,
        amount: median(amounts),
        day,
        months: seen.length,
        lastDate: latest.date,
        ids: rows.map((r) => r.id),
        confidence: seen.length >= (key.includes('|?') ? 5 : 3) ? 'sure' : 'possible',
      });
    }
  return found.sort((a, b) => b.amount - a.amount);
}
