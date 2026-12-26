import { budgetMonth } from '../../lib/period';
import type { Entry } from '../../hooks/household-data';

// Calcul du budget annuel : montant d'un poste par mois selon son rythme, et comparaison au réel.

export type Cadence = 'weekly' | 'monthly' | 'once';
export type LineOrigin = 'given' | 'estimate' | 'todo';
export type BudgetLine = {
  id: string;
  year: number;
  category_id: string;
  subcategory_id: string | null;
  label: string;
  amount_cents: number;
  cadence: Cadence;
  start_month: number;
  end_month: number;
  target_cents: number | null;
  origin: LineOrigin;
  note: string;
};
type AnnualEntry = Pick<
  Entry,
  'kind' | 'amount' | 'date' | 'flowType' | 'categoryId' | 'subcategoryId' | 'frequency' | 'incomeAllocation'
>;

export const daysInMonth = (year: number, month: number) => new Date(Date.UTC(year, month, 0)).getUTCDate();
/** Planned amount of a line for a month (1 to 12). A weekly amount follows the length of the month. */
export function plannedCents(
  line: Pick<BudgetLine, 'year' | 'cadence' | 'start_month' | 'end_month'>,
  amount: number,
  month: number,
) {
  if (month < line.start_month || month > line.end_month) return 0;
  return line.cadence === 'weekly' ? Math.round((amount * daysInMonth(line.year, month)) / 7) : amount;
}
export const lineMonth = (line: BudgetLine, month: number) => plannedCents(line, line.amount_cents, month);
const months = Array.from({ length: 12 }, (_, i) => i + 1);
export const lineYear = (line: BudgetLine) => months.reduce((n, m) => n + lineMonth(line, m), 0);
/** Yearly saving if the target replaces the current amount; never negative. */
export function lineSaving(line: BudgetLine) {
  return line.target_cents === null
    ? 0
    : Math.max(
        0,
        months.reduce((n, m) => n + lineMonth(line, m) - plannedCents(line, line.target_cents!, m), 0),
      );
}

/** Real spending: everyday expenses already made, whatever their source. Transfers and savings are never spending. */
export function realSpending<T extends AnnualEntry>(entries: T[], year: number, today: string) {
  return entries.filter(
    (e) =>
      e.kind === 'expense' &&
      e.flowType === 'standard' &&
      e.date <= today &&
      budgetMonth(e).startsWith(String(year)),
  );
}
export type CategoryRow = {
  categoryId: string;
  lines: Array<{ line: BudgetLine; planned: number; real: number | null }>;
  planned: number;
  real: number;
  plannedToDate: number;
  realToDate: number;
};
/** Planned against real for one month, by category, with the margin since January.
 *  A line only shows its own real amount when it alone uses its subcategory; otherwise only the category compares. */
export function monthRows<T extends AnnualEntry>(
  lines: BudgetLine[],
  entries: T[],
  year: number,
  month: number,
  today: string,
): CategoryRow[] {
  const spending = realSpending(entries, year, today),
    monthOf = (e: T) => Number(budgetMonth(e).slice(5, 7));
  // The margin only covers finished months: a whole month planned against a few days spent would look generous.
  const current = Number(today.slice(5, 7)),
    thisYear = Number(today.slice(0, 4)),
    closed = year < thisYear ? month : year > thisYear ? 0 : Math.min(month, current - 1);
  const inYear = lines.filter((l) => l.year === year),
    ids = [
      ...new Set([
        ...inYear.map((l) => l.category_id),
        ...spending.filter((e) => monthOf(e) <= month).map((e) => e.categoryId),
      ]),
    ];
  return ids
    .map((categoryId) => {
      const own = inYear.filter((l) => l.category_id === categoryId),
        spent = spending.filter((e) => e.categoryId === categoryId),
        sum = (rows: T[]) => rows.reduce((n, e) => n + e.amount, 0);
      return {
        categoryId,
        lines: own.map((line) => ({
          line,
          planned: lineMonth(line, month),
          real:
            line.subcategory_id && own.filter((l) => l.subcategory_id === line.subcategory_id).length === 1
              ? sum(spent.filter((e) => monthOf(e) === month && e.subcategoryId === line.subcategory_id))
              : null,
        })),
        planned: own.reduce((n, l) => n + lineMonth(l, month), 0),
        real: sum(spent.filter((e) => monthOf(e) === month)),
        plannedToDate: own.reduce(
          (n, l) => n + months.filter((m) => m <= closed).reduce((k, m) => k + lineMonth(l, m), 0),
          0,
        ),
        realToDate: sum(spent.filter((e) => monthOf(e) <= closed)),
      };
    })
    .sort((a, b) => b.planned - a.planned || b.real - a.real);
}
export type Week = { from: string; to: string; limit: number; spent: number; cumulative: number };
/** Weeks (Monday to Sunday) overlapping a month, cut to the month so that their limits add up to the month. */
export function weeksOfMonth<T extends AnnualEntry>(
  line: BudgetLine,
  entries: T[],
  year: number,
  month: number,
  today: string,
): Week[] {
  const last = daysInMonth(year, month),
    iso = (d: number) => `${year}-${String(month).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  const active = month >= line.start_month && month <= line.end_month,
    spending = entries.filter(
      (e) =>
        e.kind === 'expense' &&
        e.flowType === 'standard' &&
        e.date <= today &&
        e.categoryId === line.category_id &&
        (!line.subcategory_id || e.subcategoryId === line.subcategory_id),
    );
  const weeks: Week[] = [];
  let start = 1,
    cumulative = 0;
  while (start <= last) {
    const weekday = (new Date(Date.UTC(year, month - 1, start)).getUTCDay() + 6) % 7,
      end = Math.min(last, start + 6 - weekday),
      from = iso(start),
      to = iso(end);
    const limit = active ? Math.round((line.amount_cents * (end - start + 1)) / 7) : 0,
      spent = spending.filter((e) => e.date >= from && e.date <= to).reduce((n, e) => n + e.amount, 0);
    cumulative += limit - spent;
    weeks.push({ from, to, limit, spent, cumulative });
    start = end + 1;
  }
  return weeks;
}
/** Monthly ceilings for the Budget page: one row per category and month. A category still at zero over the year is not
 *  planned yet: giving it a zero ceiling would raise an alert at the first expense. */
export function monthlyCeilings(lines: BudgetLine[], year: number) {
  const own = lines.filter((l) => l.year === year);
  return [...new Set(own.filter((l) => lineYear(l) > 0).map((l) => l.category_id))].flatMap((category_id) =>
    months.map((m) => ({
      category_id,
      month: `${year}-${String(m).padStart(2, '0')}-01`,
      amount_cents: own.filter((l) => l.category_id === category_id).reduce((n, l) => n + lineMonth(l, m), 0),
    })),
  );
}
