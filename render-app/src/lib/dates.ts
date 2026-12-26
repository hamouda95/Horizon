import { appLocale } from './locale';

/** Browser-local civil date. Never use a UTC ISO slice for household periods. */
export function localToday() {
  const date = new Date();
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

const civil = (date: string, options: Intl.DateTimeFormatOptions) =>
  new Date((date.length === 7 ? date + '-01' : date) + 'T12:00:00').toLocaleDateString(appLocale(), options);
/** « 19/12/2026 », in the language of the app. */
export const shortDate = (date: string) => civil(date, { day: '2-digit', month: '2-digit', year: 'numeric' });
/** « décembre 2026 ». */
export const longMonth = (month: string) => civil(month, { month: 'long', year: 'numeric' });
