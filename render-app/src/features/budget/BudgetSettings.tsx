import { errorMessage } from '../../lib/errors';
import { useEffect, useRef, useState, type Dispatch, type SetStateAction } from 'react';
import { Consumption } from '../../components/Charts';
import PeriodControl from '../../components/PeriodControl';
import type { Entry, Home } from '../../hooks/household-data';
import type { useCategoryBudgets } from '../../hooks/useCategoryBudgets';
import { supabase } from '../../lib/client';
import { appCurrency } from '../../lib/currency';
import { financialPeriod } from '../../lib/finance-engine';
import { appLocale } from '../../lib/locale';
import { parseEuroCents } from '../../lib/money';
import { annualProvision, suggestMonthlyBudget } from '../../lib/period';
import CategoryEnvelopePlanner from './CategoryEnvelopePlanner';
import RecurringBudgetPlanner from './RecurringBudgetPlanner';
import SavingsMovementTracker from './SavingsMovementTracker';
import { overallBudget } from './overall-budget';

// Réglages de la page « Budget » : plafonds récurrents, budget prévu du mois, enveloppes et épargne.

const fmt = (n: number) =>
  new Intl.NumberFormat(appLocale(), { style: 'currency', currency: appCurrency() }).format(n / 100);

export default function BudgetSettings({
  home,
  entries,
  plans,
  month,
  setMonth,
  categoryBudgets,
  refreshVersion,
  reload,
  setError,
  setNotice,
  onSavingsRate,
  onCustomize,
}: {
  home: Home | null;
  entries: Entry[];
  plans: { month: string; income_cents: number; expense_cents: number }[];
  month: string;
  setMonth: Dispatch<SetStateAction<string>>;
  categoryBudgets: ReturnType<typeof useCategoryBudgets>;
  refreshVersion: number;
  reload: () => Promise<boolean>;
  setError: (message: string) => void;
  setNotice: (message: string) => void;
  onSavingsRate: () => void;
  onCustomize: () => void;
}) {
  const [planIncome, setPlanIncome] = useState(''),
    [planExpense, setPlanExpense] = useState(''),
    [saving, setSaving] = useState(false);
  // Une saisie en cours n'est pas écrasée par une actualisation, sauf en changeant de mois ou de foyer.
  const planDirty = useRef(false),
    planDraftKey = useRef('');
  useEffect(() => {
    const key = (home?.id || '') + '|' + month;
    if (planDraftKey.current !== key) {
      planDraftKey.current = key;
      planDirty.current = false;
    }
    if (planDirty.current) return;
    const p = plans.find((x) => x.month === month + '-01');
    setPlanIncome(p ? String(p.income_cents / 100) : '');
    setPlanExpense(p ? String(p.expense_cents / 100) : '');
  }, [plans, month, home?.id]);
  const period = financialPeriod(entries, month),
    { income, expense } = period,
    provision = entries.reduce(
      (sum, x) => sum + (x.flowType === 'standard' ? annualProvision(x, month) : 0),
      0,
    ),
    overall = overallBudget(
      plans.find((p) => p.month === month + '-01')?.expense_cents,
      categoryBudgets.rows.filter((b) => b.month === month + '-01'),
    );
  async function saveBudget(e: React.FormEvent) {
    e.preventDefault();
    if (!home) return;
    const i = planIncome.trim() === '' ? 0 : parseEuroCents(planIncome),
      x = planExpense.trim() === '' ? 0 : parseEuroCents(planExpense);
    if (i === null || x === null || i > 100000000000 || x > 100000000000) {
      setError('Saisissez des montants prévisionnels valides.');
      return;
    }
    setSaving(true);
    setError('');
    const { error: err } = await supabase
      .from('monthly_budgets')
      .upsert(
        { household_id: home.id, month: month + '-01', income_cents: i, expense_cents: x },
        { onConflict: 'household_id,month' },
      );
    if (err) setError(errorMessage(err));
    else {
      planDirty.current = false;
      if (!(await reload()))
        setError('Budget enregistré, mais actualisation impossible. Rechargez les données.');
      setNotice('Budget prévisionnel enregistré pour la période sélectionnée.');
    }
    setSaving(false);
  }
  function suggestBudget() {
    planDirty.current = true;
    const prev = suggestMonthlyBudget(entries, plans, month);
    setPlanIncome(String(prev.income / 100));
    setPlanExpense(String(prev.expense / 100));
    setNotice(
      'Proposition issue du budget précédent, ou des opérations du mois précédent et des provisions de la période choisie. Vérifiez-la avant de l’enregistrer.',
    );
  }

  return (
    <div className="budget-page">
      <div className="budget-period">
        <PeriodControl month={month} setMonth={setMonth} />
      </div>
      {home && (
        <RecurringBudgetPlanner
          entries={entries}
          householdId={home.id}
          categories={home.categories}
          rules={categoryBudgets.rules}
          overrides={categoryBudgets.overrides}
          month={month}
          onChanged={reload}
        />
      )}
      <div className="budget-page-grid">
        <section className="card budget-plan">
          <div>
            <span className="overline">Préparer la suite</span>
            <h2>Budget prévisionnel</h2>
            <p>
              Définissez vos objectifs pour la période sélectionnée. Les dépenses annuelles sont présentées
              séparément.
            </p>
          </div>
          <form onSubmit={saveBudget}>
            <label>
              Entrées courantes prévues (€)
              <input
                type="number"
                min="0"
                max="1000000000"
                step="0.01"
                required
                value={planIncome}
                onChange={(e) => {
                  planDirty.current = true;
                  setPlanIncome(e.target.value);
                }}
              />
            </label>
            {overall.source === 'envelopes' && (
              <p className="field-help">
                Ce mois a des enveloppes par catégorie : le budget de dépenses suivi est leur somme, soit{' '}
                <b>{fmt(overall.cents || 0)}</b>. Le montant ci-dessous ne sert que pour un mois sans
                enveloppe.
              </p>
            )}
            <label>
              Sorties de consommation prévues (€)
              <input
                type="number"
                min="0"
                max="1000000000"
                step="0.01"
                required
                value={planExpense}
                onChange={(e) => {
                  planDirty.current = true;
                  setPlanExpense(e.target.value);
                }}
              />
            </label>
            <div className="plan-actions">
              <button type="button" className="secondary" onClick={suggestBudget}>
                Reprendre le mois précédent
              </button>
              <button className="primary" disabled={!home || saving}>
                {saving ? 'Enregistrement…' : 'Enregistrer'}
              </button>
            </div>
          </form>
          {plans.some((p) => p.month === month + '-01') && (
            <p className="plan-summary">
              Reste prévu : <b>{fmt(Math.round((Number(planIncome) - Number(planExpense)) * 100))}</b> ·
              Dépenses enregistrées : <b>{fmt(expense)}</b>
            </p>
          )}
          <p className="annual-note">
            Provision des dépenses annuelles pour ce mois : <b>{fmt(provision)}</b>. Montant réparti de
            janvier à décembre de l’année indiquée, sans créer d’opérations mensuelles.
          </p>
        </section>
        <Consumption
          income={income}
          expense={expense}
          rate={home?.savingsRate ?? null}
          onEdit={onSavingsRate}
        />
      </div>
      <details className="budget-tool">
        <summary>Plafonds par catégorie</summary>
        <CategoryEnvelopePlanner
          effectiveBudgets={categoryBudgets.rows}
          onChanged={reload}
          householdId={home?.id || ''}
          categories={home?.categories.filter((c) => c.kind === 'expense' && c.active) || []}
          month={month}
          entries={period.rows}
          refreshVersion={refreshVersion}
        />
      </details>
      {home && (
        <details className="budget-tool">
          <summary>Mouvements d’épargne</summary>
          <SavingsMovementTracker householdId={home.id} refreshVersion={refreshVersion} />
        </details>
      )}
      <button className="secondary" disabled={home?.role !== 'owner'} onClick={onCustomize}>
        Personnaliser mon foyer
      </button>
    </div>
  );
}
