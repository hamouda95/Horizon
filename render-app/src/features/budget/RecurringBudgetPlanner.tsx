import { longMonth } from '../../lib/dates';
import { errorMessage } from '../../lib/errors';
import InfoTip from '../../components/InfoTip';
import { appCurrency, currencySymbol } from '../../lib/currency';
import { displayText } from '../../lib/text';
import type { Entry } from '../../hooks/household-data';
import { financialPeriod } from '../../lib/finance-engine';
import { useState } from 'react';
import { supabase } from '../../lib/client';
import { parseEuroCents } from '../../lib/money';
import { localToday } from '../../lib/dates';
import { appLocale } from '../../lib/locale';
import { effectiveCategoryBudget, type BudgetRule, type CategoryBudget } from './recurring-budgets';

// Budgets automatiques : plafonds mensuels ou annuels qui s'appliquent d'eux-mêmes aux mois suivants.

const money = (n: number) =>
  new Intl.NumberFormat(appLocale(), { style: 'currency', currency: appCurrency() }).format(n / 100);
export default function RecurringBudgetPlanner({
  entries = [],
  householdId,
  categories,
  rules,
  overrides,
  month,
  onChanged,
}: {
  entries?: Entry[];
  householdId: string;
  categories: { id: string; name: string; kind: string; active: boolean }[];
  rules: BudgetRule[];
  overrides: CategoryBudget[];
  month: string;
  onChanged: () => Promise<unknown>;
}) {
  const today = localToday().slice(0, 7),
    [effective, setEffective] = useState(month < today ? today : month),
    [draft, setDraft] = useState<Record<string, { amount: string; cadence: string }>>({}),
    [replace, setReplace] = useState(false),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    [notice, setNotice] = useState('');
  const expense = categories.filter((c) => c.kind === 'expense' && c.active);
  const year = month.slice(0, 4);
  async function save() {
    const rows = Object.entries(draft).flatMap(([category_id, d]) => {
      if (!d.amount.trim()) return [];
      const cents = parseEuroCents(d.amount);
      if (cents === null || cents > 100000000000) throw Error('Indiquez des plafonds valides.');
      return [{ category_id, cadence: d.cadence, amount_cents: cents, enabled: true }];
    });
    if (!rows.length) throw Error('Renseignez au moins un plafond.');
    const { error } = await supabase.rpc('configure_category_budgets', {
      p_household_id: householdId,
      p_effective_month: effective + '-01',
      p_rules: rows,
      p_replace_override: replace,
    });
    if (error) throw error;
    setDraft({});
    await onChanged();
    setNotice(
      'Configuration enregistrée pour tous les mois à venir. Les périodes antérieures sont conservées.',
    );
  }
  return (
    <section className="card product-panel">
      <h2>Budgets automatiques</h2>
      <InfoTip>
        Configurez une fois vos enveloppes. Un montant annuel est réparti sur 12 mois, au centime près. Les
        changements s’appliquent au mois choisi et aux suivants ; les plafonds ponctuels restent prioritaires.
      </InfoTip>
      {error && (
        <p className="error" role="alert">
          {displayText(error)}
        </p>
      )}
      {notice && (
        <p className="notice" role="status">
          {displayText(notice)}
        </p>
      )}
      <form
        className="recurring-budget-form"
        onSubmit={(e) => {
          e.preventDefault();
          setBusy(true);
          setError('');
          void save()
            .catch((e) => setError(errorMessage(e)))
            .finally(() => setBusy(false));
        }}
      >
        <label>
          À partir de
          <input
            type="month"
            required
            min={today}
            value={effective}
            onChange={(e) => setEffective(e.target.value)}
          />
        </label>
        <button
          type="button"
          className="secondary"
          disabled={busy}
          onClick={() =>
            setDraft(
              Object.fromEntries(
                expense.flatMap((c) => {
                  const b = effectiveCategoryBudget(overrides, rules, c.id, month);
                  return b ? [[c.id, { amount: String(b.amount_cents / 100), cadence: 'monthly' }]] : [];
                }),
              ),
            )
          }
        >
          Reprendre les plafonds de {longMonth(month)}
        </button>
        <div className="recurring-budget-grid">
          {expense.map((c) => {
            const current = effectiveCategoryBudget(overrides, rules, c.id, effective);
            const annual = Array.from({ length: 12 }, (_, i) =>
              effectiveCategoryBudget(overrides, rules, c.id, `${year}-${String(i + 1).padStart(2, '0')}`),
            );
            const known = annual.filter((x): x is CategoryBudget => x !== null);
            const yearlySpent = Array.from(
              { length: 12 },
              (_, i) =>
                financialPeriod(entries, `${year}-${String(i + 1).padStart(2, '0')}`).byCategory.get(c.id) ||
                0,
            ).reduce((a, b) => a + b, 0);
            return (
              <div className="recurring-budget-row" key={c.id}>
                <b>{displayText(c.name)}</b>
                <small>
                  {current ? money(current.amount_cents) + '/mois actuellement' : 'Non configuré'} · {year} :{' '}
                  {known.length ? money(known.reduce((n, b) => n + b.amount_cents, 0)) : '—'}
                  {known.length > 0 && known.length < 12 ? ' (année partielle)' : ''} · Consommé :{' '}
                  {money(yearlySpent)}
                  {known.length === 12
                    ? ' · Reste : ' + money(known.reduce((n, b) => n + b.amount_cents, 0) - yearlySpent)
                    : ''}
                </small>
                <label>
                  <span className="sr-only">Montant pour {displayText(c.name)}</span>
                  <input
                    type="number"
                    min="0"
                    max="1000000000"
                    step="0.01"
                    placeholder="Conserver"
                    value={draft[c.id]?.amount ?? ''}
                    onChange={(e) =>
                      setDraft((v) => ({
                        ...v,
                        [c.id]: { amount: e.target.value, cadence: v[c.id]?.cadence || 'monthly' },
                      }))
                    }
                  />
                </label>
                <select
                  aria-label={displayText('Périodicité pour ' + c.name)}
                  value={draft[c.id]?.cadence || 'monthly'}
                  onChange={(e) =>
                    setDraft((v) => ({
                      ...v,
                      [c.id]: { amount: v[c.id]?.amount || '', cadence: e.target.value },
                    }))
                  }
                >
                  <option value="monthly">{currencySymbol()} / mois</option>
                  <option value="annual">{currencySymbol()} / an</option>
                </select>
              </div>
            );
          })}
        </div>
        <label className="checkline">
          <input type="checkbox" checked={replace} onChange={(e) => setReplace(e.target.checked)} />
          Remplacer aussi les plafonds ponctuels du mois de prise d’effet
        </label>
        <button className="primary" disabled={busy || !householdId}>
          {busy ? 'Enregistrement…' : 'Enregistrer les enveloppes automatiques'}
        </button>
      </form>
      <details>
        <summary>Historique des configurations ({rules.length})</summary>
        {[...rules]
          .sort((a, b) => b.revision - a.revision)
          .map((r) => (
            <p key={r.id}>
              {displayText(categories.find((c) => c.id === r.category_id)?.name)} · dès{' '}
              {r.effective_month.slice(0, 7)} ·{' '}
              {r.enabled ? money(r.amount_cents) + (r.cadence === 'annual' ? '/an' : '/mois') : 'Désactivé'} ·
              version {r.revision}
            </p>
          ))}
      </details>
    </section>
  );
}
