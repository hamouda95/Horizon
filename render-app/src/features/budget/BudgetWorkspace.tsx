import { errorMessage } from '../../lib/errors';
import { appCurrency } from '../../lib/currency';
import { Pencil } from 'lucide-react';
import CategoryBudgetEditor from './CategoryBudgetEditor';
import BudgetSuggestions, { applySuggestions } from './BudgetSuggestions';
import { suggestCategoryBudgets } from './budget-suggestions';
import { movementCategories } from '../classification/reference-data';
import { SortButton, ariaSort, sortRows, type SortState } from '../../components/SortHeader';
import { localToday } from '../../lib/dates';
import { displayText, plural } from '../../lib/text';
import { useMemo, useState } from 'react';
import type { ReactNode, Dispatch, SetStateAction } from 'react';
import { ModuleHeader, MetricStrip, ModuleDrawer, ModuleTabs } from '../../components/ModuleUI';
import PeriodControl from '../../components/PeriodControl';
import { financialPeriod } from '../../lib/finance-engine';
import { categoryBudgetProgress, budgetPercentLabel } from '../overview/overview-metrics';
import type { Entry } from '../../hooks/household-data';
import type { CategoryBudget } from './recurring-budgets';
import { appLocale } from '../../lib/locale';

// Page « Budget » : plafonds et dépenses par catégorie pour le mois, avec accès aux réglages.

const money = (n: number) =>
  new Intl.NumberFormat(appLocale(), { style: 'currency', currency: appCurrency() }).format(n / 100);
export default function BudgetWorkspace({
  householdId,
  onChanged,
  categories,
  entries,
  budgets,
  month,
  setMonth,
  loading,
  error,
  settings,
}: {
  householdId?: string;
  onChanged?: () => Promise<unknown>;
  categories: { id: string; name: string; kind: string; active: boolean }[];
  entries: Entry[];
  budgets: CategoryBudget[];
  month: string;
  setMonth: Dispatch<SetStateAction<string>>;
  loading: boolean;
  error: string;
  settings: ReactNode;
}) {
  const [editing, setEditing] = useState<{ id: string; name: string; limit: number | null } | null>(null);
  const [sort, setSort] = useState<SortState<'name' | 'limit' | 'spent' | 'remaining' | 'percent'>>({
    key: 'percent',
    dir: 'desc',
  });
  // Suggestions only make sense for the current month and the months ahead.
  const current = localToday().slice(0, 7),
    canSuggest = Boolean(householdId) && month >= current;
  const suggestions = useMemo(
    () =>
      canSuggest
        ? suggestCategoryBudgets(
            entries,
            categories.filter((c) => c.active && c.kind === 'expense').map((c) => c.id),
            current,
          )
        : [],
    [canSuggest, entries, categories, current],
  );
  const [applying, setApplying] = useState(''),
    [inlineError, setInlineError] = useState('');
  const quickApply = (categoryId: string, cents: number) => {
    if (!householdId) return;
    setApplying(categoryId);
    setInlineError('');
    void applySuggestions(householdId, month, [{ categoryId, suggestedCents: cents }], true)
      .then(() => onChanged?.())
      .catch((e) => setInlineError(errorMessage(e, 'Enregistrement impossible.')))
      .finally(() => setApplying(''));
  };
  const [configure, setConfigure] = useState(false),
    [period, setPeriod] = useState<'month' | 'year'>('month');
  const months =
    period === 'month'
      ? [month]
      : Array.from({ length: 12 }, (_, i) => month.slice(0, 4) + '-' + String(i + 1).padStart(2, '0'));
  const rows = categories
    .filter((c) => c.kind === 'expense')
    .map((c) => {
      const caps = budgets.filter((b) => b.category_id === c.id && months.includes(b.month.slice(0, 7))),
        spent = months.reduce((n, m) => n + (financialPeriod(entries, m).byCategory.get(c.id) || 0), 0),
        limit = caps.length === months.length ? caps.reduce((n, b) => n + b.amount_cents, 0) : null;
      return {
        ...c,
        spent,
        limit,
        partial: caps.length > 0 && caps.length < months.length,
        ...categoryBudgetProgress(spent, limit),
      };
    })
    .filter((c) => c.spent > 0 || c.limit !== null || (c.active && !movementCategories.has(c.name)))
    .sort((a, b) => (b.percent ?? -1) - (a.percent ?? -1) || a.name.localeCompare(b.name));
  const cap = rows.reduce((n, r) => n + (r.limit ?? 0), 0),
    spent = rows.reduce((n, r) => n + r.spent, 0),
    alerts = rows.filter((r) => r.percent !== null && r.percent >= 90).length,
    allocated = rows.filter((r) => r.limit !== null),
    allocatedSpent = allocated.reduce((n, r) => n + r.spent, 0),
    margin = cap - allocatedSpent,
    unavailable = loading || Boolean(error);
  return (
    <div className="module-page budget-workspace">
      <ModuleHeader
        title="Budget"
        actions={
          <>
            <PeriodControl month={month} setMonth={setMonth} />
            <button className="primary" onClick={() => setConfigure(true)}>
              Configurer le budget
            </button>
          </>
        }
      />
      <MetricStrip
        items={[
          {
            label: 'Enveloppes définies',
            value: unavailable ? '—' : money(cap),
            hint: period === 'year' ? 'Catégories configurées sur douze mois' : 'Plafonds par catégorie',
          },
          { label: 'Consommé', value: money(spent), hint: 'Sorties de consommation confirmées' },
          {
            label: margin < 0 && allocated.length ? 'Dépassement du budget' : 'Budget restant',
            value: unavailable ? '—' : allocated.length ? money(Math.abs(margin)) : 'À définir',
            note:
              allocated.length && spent > allocatedSpent
                ? 'Dont ' + money(spent - allocatedSpent) + ' hors enveloppe, non comparés'
                : undefined,
            hint:
              spent > allocatedSpent
                ? 'Catégories avec enveloppe ; ' + money(spent - allocatedSpent) + ' dépensés hors enveloppe'
                : 'Enveloppes − sorties de consommation',
            tone: allocated.length && margin < 0 ? 'negative' : '',
          },
          {
            label: 'Catégories en alerte',
            value: unavailable ? '—' : String(alerts),
            hint: 'À partir de 90 % du plafond',
            tone: alerts ? 'warning' : '',
          },
        ]}
      />
      {canSuggest && householdId && !loading && !error && (
        <BudgetSuggestions
          key={month}
          householdId={householdId}
          month={month}
          categories={categories}
          suggestions={suggestions}
          budgets={budgets}
          onChanged={onChanged || (async () => {})}
        />
      )}
      {inlineError && (
        <p className="error" role="alert">
          {displayText(inlineError)}
        </p>
      )}
      <div className="module-section-heading">
        <ModuleTabs
          items={[
            { id: 'month', label: 'Ce mois' },
            { id: 'year', label: 'Année ' + month.slice(0, 4) },
          ]}
          value={period}
          onChange={setPeriod}
        />
        <small>
          {plural(
            rows.filter((r) => r.limit === null).length,
            'catégorie sans plafond complet',
            'catégories sans plafond complet',
          )}
        </small>
      </div>
      <div className="card data-panel">
        {error ? (
          <p role="alert">{displayText(error)}</p>
        ) : loading ? (
          <p role="status">Chargement des enveloppes…</p>
        ) : (
          <div className="module-table-scroll">
            <table className="module-table">
              <thead>
                <tr>
                  {(
                    [
                      ['name', 'Catégorie', 'asc'],
                      ['limit', 'Budget', 'desc'],
                      ['spent', 'Consommé', 'desc'],
                      ['remaining', 'Restant', 'asc'],
                      ['percent', 'Progression', 'desc'],
                    ] as const
                  ).map(([key, label, first]) => (
                    <th key={key} scope="col" aria-sort={ariaSort(sort, key)}>
                      <SortButton label={label} column={key} sort={sort} onSort={setSort} firstDir={first} />
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {sortRows(
                  rows,
                  sort,
                  (c, key) => (key === 'name' ? displayText(c.name) : c[key]),
                  (a, b) => a.name.localeCompare(b.name),
                ).map((c) => (
                  <tr key={c.id}>
                    <th scope="row">
                      <span className="budget-category-name">
                        <button
                          type="button"
                          className="budget-pencil"
                          aria-label={displayText('Modifier le plafond : ' + displayText(c.name))}
                          title={displayText('Modifier le plafond : ' + displayText(c.name))}
                          disabled={!householdId || loading}
                          onClick={() =>
                            setEditing({
                              ...c,
                              limit:
                                budgets.find((b) => b.category_id === c.id && b.month === month + '-01')
                                  ?.amount_cents ?? null,
                            })
                          }
                        >
                          <Pencil size={14} />
                        </button>
                        {displayText(c.name)}
                      </span>
                    </th>
                    <td>
                      {c.limit === null
                        ? (() => {
                            const hint =
                              period === 'month'
                                ? suggestions.find((x) => x.categoryId === c.id && x.suggestedCents > 0)
                                : undefined;
                            return (
                              <span className="budget-undefined">
                                {c.partial ? 'Année partielle' : 'Non défini'}
                                {hint && (
                                  <button
                                    type="button"
                                    className="suggest-pill"
                                    disabled={Boolean(applying)}
                                    title={displayText(
                                      'Moyenne des trois derniers mois, reconduite chaque mois',
                                    )}
                                    onClick={() => quickApply(c.id, hint.suggestedCents)}
                                  >
                                    {applying === c.id ? '…' : '+ ' + money(hint.suggestedCents)}
                                  </button>
                                )}
                              </span>
                            );
                          })()
                        : money(c.limit)}
                    </td>
                    <td>{money(c.spent)}</td>
                    <td className={c.remaining !== null && c.remaining < 0 ? 'negative' : ''}>
                      {c.remaining === null ? '—' : money(c.remaining)}
                    </td>
                    <td>
                      <div className={'category-meter tone-' + c.tone}>
                        <i style={{ width: Math.min(100, c.percent ?? 0) + '%' }} />
                      </div>
                      <small>{c.percent === null ? '—' : budgetPercentLabel(c.percent) + ' %'}</small>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
      {editing && householdId && (
        <CategoryBudgetEditor
          key={editing.id + month}
          householdId={householdId}
          category={editing}
          month={month}
          onClose={() => setEditing(null)}
          onChanged={onChanged || (async () => {})}
        />
      )}
      {configure && (
        <ModuleDrawer title="Configurer mon budget" onClose={() => setConfigure(false)}>
          {settings}
        </ModuleDrawer>
      )}
    </div>
  );
}
