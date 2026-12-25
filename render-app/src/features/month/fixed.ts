import { payeeKey, type Recurring } from '../forecast/recurring';
import type { Entry } from '../../hooks/household-data';

// A fixed expense comes back every month. It is found in the history, and the household has the last word: marking one
// payment also marks the others of the same payee and of a close amount.
type FixedEntry = Pick<Entry, 'id' | 'kind' | 'label' | 'amount' | 'date' | 'expenseType' | 'flowType'>;
const close = (a: number, b: number) => Math.abs(a - b) <= Math.max(a, b) * 0.25;
export function fixedExpenses<T extends FixedEntry>(
  entries: T[],
  detected: Pick<Recurring, 'ids' | 'kind'>[],
  betweenMembers?: Set<string>,
): Set<string> {
  const found = new Set(detected.filter((d) => d.kind === 'expense').flatMap((d) => d.ids)),
    choices = new Map<string, T[]>(),
    result = new Set<string>();
  const spending = entries.filter(
    (e) => e.kind === 'expense' && (e.flowType === 'standard' || betweenMembers?.has(e.id)),
  );
  for (const e of spending) {
    const key = e.expenseType && payeeKey(e);
    if (key) choices.set(key, [...(choices.get(key) || []), e]);
  }
  for (const list of choices.values()) list.sort((a, b) => b.date.localeCompare(a.date));
  for (const e of spending) {
    const key = payeeKey(e),
      choice =
        e.expenseType || (key && choices.get(key)?.find((c) => close(c.amount, e.amount))?.expenseType);
    if (choice ? choice === 'recurring' : found.has(e.id)) result.add(e.id);
  }
  return result;
}
/** Fixed expenses of the previous months that no operation of this month matches yet. */
export function stillExpected<T extends FixedEntry>(
  detected: Recurring[],
  fixed: Set<string>,
  monthEntries: T[],
): Recurring[] {
  const inMonth = new Set(monthEntries.map((e) => e.id));
  return detected.filter(
    (d) =>
      d.kind === 'expense' &&
      d.ids.some((id) => fixed.has(id)) &&
      !d.ids.some((id) => inMonth.has(id)) &&
      !monthEntries.some(
        (e) =>
          fixed.has(e.id) && payeeKey(e) === payeeKey(d) && payeeKey(d) !== null && close(e.amount, d.amount),
      ),
  );
}
/** Name of the shop or payee without the bank's wording: "CARTE 17/12/26 TELECOM APP 4 CB*1333" reads "TELECOM APP". */
export function shortLabel(label: string) {
  const short = label
    .replace(/\bCB\*?\s*\d+/gi, ' ')
    .replace(/\b\d{1,2}\/\d{1,2}(\/\d{2,4})?\b/g, ' ')
    .replace(/^\s*(CARTE|CB|PRLV|PRELEVEMENT|VIR(EMENT)?|SEPA|INST|FACTURE)\b/i, ' ')
    .replace(/^\s*(SEPA|INST|CARTE)\b/i, ' ')
    .replace(/^\s*INST\b/i, ' ')
    .replace(/^\s*(CPTE A CPTE\s+)?(RECU|EMIS)\s+(?=\S)/i, ' ')
    .replace(/\*/g, ' ')
    .replace(/(\s+\d+)+\s*$/, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return /\p{L}{3}/u.test(short) && !/^(re[cç]u|[ée]mis|carte)$/i.test(short) ? short : label;
}
