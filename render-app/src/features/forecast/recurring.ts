import { hasNoCounterparty, counterpartyPart, normalizeMerchant } from '../classification/merchant-knowledge';
import type { Entry } from '../../hooks/household-data';

// Finds in the bank history what comes back every month. A payee who appears about once a month on a steady day is one
// item, even when the amount moves (wages with overtime, energy); otherwise its operations are split by close amounts.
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
  /** Le compte ne la montre plus : elle explique les mois passés, jamais les mois à venir. */
  ended?: boolean;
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

/** Rows of close amounts together: each stays within `ratio` of the largest of its group, or of its neighbour. */
function amountGroups<T extends HistoryEntry>(rows: T[], ratio: number, chained = false): T[][] {
  const groups: T[][] = [];
  for (const row of [...rows].sort((a, b) => b.amount - a.amount)) {
    const group = groups[groups.length - 1];
    if (group && row.amount >= group[chained ? group.length - 1 : 0].amount * ratio) group.push(row);
    else groups.push([row]);
  }
  return groups;
}
/** Two members may pay the same insurer, or be paid by the same employer: accounts active in the same months follow
 *  their own rhythm. A payment that merely moved from one account to another stays one item. */
function splitAccounts<T extends HistoryEntry>(rows: T[], accountOf: (row: T) => string): T[][] {
  const parts = new Map<string, T[]>(),
    months = new Map<string, Set<string>>();
  for (const row of rows) {
    const account = accountOf(row),
      month = row.date.slice(0, 7);
    parts.set(account, [...(parts.get(account) || []), row]);
    months.set(month, (months.get(month) || new Set()).add(account));
  }
  const shared = [...months.values()].filter((accounts) => accounts.size > 1).length;
  return shared >= 2 ? [...parts.values()] : [rows];
}
/** A payment that stops for more than two months and comes back (wages after a leave) starts a new history. */
function splitPauses<T extends HistoryEntry>(rows: T[]): T[][] {
  const parts: T[][] = [];
  for (const row of [...rows].sort((a, b) => a.date.localeCompare(b.date))) {
    const part = parts[parts.length - 1];
    if (part && daysBetween(part[part.length - 1].date, row.date) <= 80) part.push(row);
    else parts.push([row]);
  }
  return parts;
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
  withEnded = false,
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
  const found: (Recurring & { account: string })[] = [];
  type Limits = { spread: number; dayGap: number; dayShare: number; least: number; sure: number };
  /** Keeps rows as one monthly item if they come about once a month, at the same time of the month. */
  const examine = (key: string, rows: T[], limits: Limits): boolean => {
    if (rows.length < 2) return false;
    const recent = [...rows].sort((a, b) => b.date.localeCompare(a.date)),
      latest = recent[0],
      days = rows.map((r) => Number(r.date.slice(8, 10))),
      far = (d: number) => days.reduce((n, x) => n + dayDistance(x, d), 0),
      day = days.reduce((best, d) => (far(d) < far(best) ? d : best), days[0]);
    if (days.filter((d) => dayDistance(d, day) <= limits.dayGap).length < rows.length * limits.dayShare)
      return false;
    const byCycle = new Map<number, T[]>();
    cycles(recent, day).forEach((cycle, n) => byCycle.set(cycle, [...(byCycle.get(cycle) || []), recent[n]]));
    const seen = [...byCycle.keys()].sort((a, b) => a - b),
      span = seen[seen.length - 1] - seen[0] + 1;
    if (rows.length > seen.length * 1.34 || seen.length < span * 0.75) return false;
    const amounts = rows.map((r) => r.amount),
      middle = median(amounts);
    if (Math.max(...amounts) > middle * limits.spread || Math.min(...amounts) * limits.spread < middle)
      return false;
    // The usual amount of the last months: a bonus does not move it, a raise does from its second month.
    const amount = median(recent.slice(0, 3).map((r) => r.amount)),
      stable = Math.max(...amounts) - Math.min(...amounts) <= Math.max(...amounts) * 0.02;
    if (seen.length < limits.least && !(seen.length === 2 && stable && limits.least === 3)) return false;
    const account = accountId(latest) || '',
      // The latest statement of that account must still show it, give or take a cycle.
      ended = daysBetween(latest.date, lastSeen.get(account) || latest.date) > 40;
    if (!ended || withEnded)
      found.push({
        key: key + '|' + Math.round(Math.log(amount) / Math.log(1.25)),
        kind: latest.kind,
        label: latest.label,
        categoryId: latest.categoryId,
        amount,
        day,
        months: seen.length,
        lastDate: latest.date,
        // One operation a month: a second purchase in the same shop stays everyday spending.
        ids: [...byCycle.values()].map(
          (same) =>
            same.reduce((best, r) =>
              Math.abs(r.amount - amount) < Math.abs(best.amount - amount) ? r : best,
            ).id,
        ),
        confidence: latest.flowType !== 'review' && seen.length >= limits.sure ? 'sure' : 'possible',
        cadence: 'monthly',
        account,
        ...(ended ? { ended } : {}),
      });
    return true;
  };
  for (const [key, all] of groups) {
    if (key.includes('|?')) {
      // Nobody is named: money received may be a wage; for spending (« PayPal »), only an unchanged amount counts.
      const received = all[0].kind === 'income';
      for (const rows of amountGroups(all, received ? 0.9 : 0.98))
        examine(key, rows, {
          spread: received ? 1.12 : 1.03,
          dayGap: received ? 7 : 3,
          dayShare: received ? 0.7 : 0.9,
          least: 3,
          sure: 5,
        });
      continue;
    }
    for (const part of splitAccounts(all, (e) => accountId(e) || '')) {
      const before = found.length;
      // A salary and the small refunds of the same employer are two things: never one item across a gap of half.
      const follow = (level: T[]): boolean => {
        const amounts = level.map((r) => r.amount),
          steady = Math.max(...amounts) <= Math.min(...amounts) * 1.12,
          whole = { spread: 2.2, dayGap: steady ? 7 : 5, dayShare: steady ? 0.7 : 0.8 };
        // An expense whose amount moves needs a longer history: three visits to a shop are not a bill.
        if (
          examine(key, level, {
            ...whole,
            ...(steady || level[0].kind === 'income' ? { least: 3, sure: 3 } : { least: 4, sure: 5 }),
          })
        )
          return true;
        const known = found.length,
          often = level.length > new Set(level.map((r) => r.date.slice(0, 7))).size * 1.5;
        // Where the household also shops, only an unchanged amount on an unchanged day is a subscription.
        if (often)
          for (const rows of amountGroups(level, 0.98))
            examine(key, rows, { spread: 1.03, dayGap: 3, dayShare: 0.9, least: 4, sure: 4 });
        else
          for (const rows of joinRaises(amountGroups(level, 0.9)))
            examine(key, rows, { spread: 1.6, dayGap: 7, dayShare: 0.7, least: 3, sure: 3 });
        return found.length > known;
      };
      // A salary and the small refunds of the same employer are two things: never one item across a gap of half. A pause
      // is only looked for when the whole history does not hold together (two missing statements are not a pause).
      for (const level of amountGroups(part, 0.5, true))
        if (!follow(level)) {
          const periods = splitPauses(level);
          if (periods.length > 1) periods.forEach(follow);
        }
      const once = found.length === before && yearly(key, part, today);
      if (once) found.push({ ...once, account: accountId(part[0]) || '' });
    }
  }
  // Two items with one key could not be told apart once saved: the account, then a number, separates them.
  const uses = new Map<string, number>(),
    given = new Set<string>();
  for (const f of found) uses.set(f.key, (uses.get(f.key) || 0) + 1);
  return found
    .sort((a, b) => Number(a.ended || false) - Number(b.ended || false) || b.amount - a.amount)
    .map(({ account, ...f }) => {
      const cut = f.key.lastIndexOf('|');
      let key = f.key;
      if (uses.get(f.key)! > 1)
        for (let n = 1; key === f.key || given.has(key); n++)
          key = `${f.key.slice(0, cut)}#${account}${n > 1 ? '~' + n : ''}${f.key.slice(cut)}`;
      given.add(key);
      return { ...f, key };
    })
    .sort((a, b) => b.amount - a.amount);
}
/** Payee of a detection key, without its account and its amount: how a saved item recognises it later. */
export const keyStem = (key: string) => key.slice(0, key.lastIndexOf('|')).replace(/#[^|]*$/, '');
