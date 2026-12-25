import type { Entry } from '../../hooks/household-data';
import { financialPeriod } from '../../lib/finance-engine';
import { shiftMonth } from '../../lib/period';

// Dépenses attendues d'ici la fin du mois et montants inhabituels, d'après les mois précédents.

const median = (values: number[]) => {
  const s = [...values].sort((a, b) => a - b);
  return s.length % 2 ? s[(s.length - 1) / 2] : Math.round((s[s.length / 2 - 1] + s[s.length / 2]) / 2);
};
export function financialInsights(entries: Entry[], today: string) {
  const month = today.slice(0, 7),
    day = Number(today.slice(8, 10)),
    lastDay = new Date(Number(today.slice(0, 4)), Number(today.slice(5, 7)), 0).getDate(),
    actual = financialPeriod(entries, month, today);
  const history = [-1, -2, -3]
    .map((offset) => {
      const key = shiftMonth(month, offset);
      return financialPeriod(entries, key, today).rows.filter(
        (e) => e.kind === 'expense' && e.flowType === 'standard',
      );
    })
    .filter((rows) => rows.length > 0);
  const projected =
    history.length >= 2
      ? actual.expense +
        median(
          history.map((rows) =>
            // A payment made on the 31st is due on the last day of a shorter month.
            rows
              .filter((e) => Math.min(Number(e.date.slice(8, 10)), lastDay) > day)
              .reduce((n, e) => n + e.amount, 0),
          ),
        )
      : null;
  const prior = financialPeriod(entries, shiftMonth(month, -1), today)
    .rows.filter(
      (e) => Number(e.date.slice(8, 10)) <= day && e.kind === 'expense' && e.flowType === 'standard',
    )
    .reduce((n, e) => n + e.amount, 0);
  const anomalies = actual.rows
    .filter((e) => e.kind === 'expense' && e.flowType === 'standard')
    .filter((e) => {
      const samples = entries.filter(
        (x) =>
          x.id !== e.id &&
          x.kind === 'expense' &&
          x.flowType === 'standard' &&
          x.categoryId === e.categoryId &&
          x.date < month + '-01' &&
          x.date >= shiftMonth(month, -6) + '-01',
      );
      return samples.length >= 3 && e.amount >= 5000 && e.amount > 3 * median(samples.map((x) => x.amount));
    });
  return {
    projected,
    historyMonths: history.length,
    spent: actual.expense,
    previousComparable: prior,
    anomalies,
  };
}
