import InfoTip from '../../components/InfoTip';
import { appCurrency } from '../../lib/currency';
import { displayText } from '../../lib/text';
import { niceAxisMax } from '../../lib/chart-scale';
import { budgetedSpending, overallBudget } from '../budget/overall-budget';
import { useState } from 'react';
import type { Dispatch, ReactNode, SetStateAction } from 'react';
import type { Entry } from '../../hooks/household-data';
import type { CategoryBudget } from '../budget/recurring-budgets';
import { financialPeriod } from '../../lib/finance-engine';
import { annualProvision, monthlyForecast, shiftMonth } from '../../lib/period';
import { expenseDistribution } from '../../lib/financial';
import { downloadMonthlyReport } from './report-export';
import { appLocale } from '../../lib/locale';
import PeriodControl from '../../components/PeriodControl';
import FinancialInsights from './FinancialInsights';
import CategoryDonut from '../../components/CategoryDonut';
import { ModuleHeader, MetricStrip, ModuleTabs } from '../../components/ModuleUI';

// Page « Bilan » : synthèse du mois, évolution sur douze mois et export CSV.

type Plan = { month: string; income_cents: number; expense_cents: number };
const fmt = (n: number) =>
  new Intl.NumberFormat(appLocale(), { style: 'currency', currency: appCurrency() }).format(n / 100);
const monthName = (m: string) =>
  new Date(m + '-01T12:00:00').toLocaleDateString(appLocale(), { month: 'short', year: 'numeric' });
export default function MonthlyReportPage({
  viewSwitch,
  categoryBudgets = [],
  entries,
  plans,
  month,
  setMonth,
}: {
  /** Choix « Foyer » ou membre, affiché à côté du mois. */
  viewSwitch?: ReactNode;
  categoryBudgets?: CategoryBudget[];
  entries: Entry[];
  plans: Plan[];
  month: string;
  setMonth: Dispatch<SetStateAction<string>>;
}) {
  const [view, setView] = useState<'summary' | 'categories' | 'history' | 'forecast'>('summary');
  const p = financialPeriod(entries, month),
    flows = p.flows,
    plan = plans.find((x) => x.month === month + '-01'),
    caps = categoryBudgets.filter((b) => b.month === month + '-01'),
    { cents: limit, source } = overallBudget(plan?.expense_cents, caps),
    { counted, outside } = budgetedSpending(source, caps, p.byCategory, p.expense);
  const forecast = monthlyForecast(entries, month),
    reserve = entries.reduce((n, e) => n + (e.flowType === 'standard' ? annualProvision(e, month) : 0), 0),
    categories = expenseDistribution(p.rows),
    history = Array.from({ length: 12 }, (_, i) => {
      const key = shiftMonth(month, i - 11),
        data = financialPeriod(entries, key);
      return { key, income: data.income, expense: data.expense };
    }),
    max = niceAxisMax(Math.max(...history.flatMap((r) => [r.income, r.expense])));
  const trend = (
    <section className="card report-trend">
      <div className="module-section-heading">
        <h2>Évolution sur 12 mois</h2>
        <small>Entrées courantes · consommation</small>
      </div>
      <div
        className="report-chart"
        role="img"
        aria-label="Comparaison mensuelle des entrées courantes et de la consommation"
      >
        <div className="report-y-labels">
          <span>{fmt(max)}</span>
          <span>{fmt(Math.round(max / 2))}</span>
          <span>{fmt(0)}</span>
        </div>
        <div className="report-columns">
          {history.map((r) => (
            <div
              className="report-month"
              key={r.key}
              title={displayText(
                `${monthName(r.key)} · entrées ${fmt(r.income)} · consommation ${fmt(r.expense)}`,
              )}
            >
              <div className="report-bars">
                <span
                  className="report-bar income-bar"
                  style={{ height: Math.max(2, (r.income / max) * 100) + '%' }}
                />
                <span
                  className="report-bar expense-bar"
                  style={{ height: Math.max(2, (r.expense / max) * 100) + '%' }}
                />
              </div>
              <small>
                {new Date(r.key + '-01T12:00:00').toLocaleDateString(appLocale(), { month: 'short' })}
              </small>
            </div>
          ))}
        </div>
      </div>
      <div className="report-legend">
        <span>
          <i className="income-dot" /> Entrées courantes
        </span>
        <span>
          <i className="expense-dot" /> Consommation
        </span>
      </div>
    </section>
  );
  const breakdown = (
    <section className="card report-breakdown">
      <div className="module-section-heading">
        <h2>Où va votre argent ?</h2>
        <small>{categories.length} catégories</small>
      </div>
      {!categories.length ? (
        <p className="module-empty">Aucune consommation enregistrée.</p>
      ) : (
        <div className="report-category-list">
          {categories.map(([name, amount]) => (
            <div className="report-category" key={name}>
              <div>
                <b>{displayText(name)}</b>
                <strong>{fmt(amount)}</strong>
              </div>
              <div className="category-meter tone-green">
                <i style={{ width: (p.expense ? (amount / p.expense) * 100 : 0) + '%' }} />
              </div>
              <small>{p.expense ? Math.round((amount / p.expense) * 100) : 0} % de la consommation</small>
            </div>
          ))}
        </div>
      )}
    </section>
  );
  const slices = (kind: 'income' | 'expense') =>
    p.rows
      .filter((e) => e.kind === kind && (e.flowType || 'standard') === 'standard')
      .map((e) => ({ name: e.category, amount: e.amount }));
  const donuts = (
    <div className="overview-donuts">
      <CategoryDonut
        kind="income"
        overline={monthName(month)}
        title="Entrées par catégorie"
        items={slices('income')}
        emptyText="Aucune entrée d’argent sur ce mois."
      />
      <CategoryDonut
        kind="expense"
        overline={monthName(month)}
        title="Sorties par catégorie"
        items={slices('expense')}
        emptyText="Aucune sortie d’argent sur ce mois."
      />
      <InfoTip>
        Mouvements courants, hors opérations à vérifier, virements internes, épargne, placements et prêts.
      </InfoTip>
    </div>
  );
  return (
    <div className="module-page report-workspace">
      <ModuleHeader
        title="Bilan"
        actions={
          <>
            {viewSwitch}
            <PeriodControl month={month} setMonth={setMonth} />
            <button className="secondary" onClick={() => downloadMonthlyReport(entries, month)}>
              Exporter csv
            </button>
          </>
        }
      />
      <MetricStrip
        items={[
          {
            label: 'Entrées courantes',
            value: fmt(p.income),
            hint: plan ? 'Prévu : ' + fmt(plan.income_cents) : 'Confirmées sur la période',
          },
          {
            label: 'Consommation',
            value: fmt(p.expense),
            hint:
              limit === null
                ? 'Aucun plafond global'
                : 'Plafond : ' + fmt(limit) + (outside > 0 ? ' · hors plafond : ' + fmt(outside) : ''),
          },
          {
            label: 'Reste après mouvements',
            value: fmt(p.balance),
            hint: 'Après prêts, épargne et placements',
            tone: p.balance < 0 ? 'negative' : '',
          },
          {
            label: 'À vérifier',
            value: String(p.rows.filter((e) => e.flowType === 'review').length),
            hint: 'Opérations hors des totaux courants',
          },
        ]}
      />
      <ModuleTabs
        items={[
          { id: 'summary', label: 'Synthèse' },
          { id: 'categories', label: 'Par catégorie' },
          { id: 'history', label: 'Évolution' },
          { id: 'forecast', label: 'Prévisions et pistes' },
        ]}
        value={view}
        onChange={setView}
      />
      {view === 'summary' ? (
        <>
          {donuts}
          <div className="report-main-grid">
            {trend}
            {breakdown}
          </div>
        </>
      ) : view === 'categories' ? (
        <>
          {donuts}
          {breakdown}
        </>
      ) : view === 'history' ? (
        trend
      ) : (
        <>
          <FinancialInsights entries={entries} />
          <section className="card product-panel">
            <h2>Prévision et provisions</h2>
            <div className="report-summary-grid">
              <div>
                <small>Équilibre prévisionnel</small>
                <b>{fmt(forecast.income - forecast.expense)}</b>
                <span>Entrées courantes − consommation prévue</span>
              </div>
              <div>
                <small>Provision annuelle du mois</small>
                <b>{fmt(reserve)}</b>
                <span>Répartition indicative des charges annuelles</span>
              </div>
              <div>
                <small>Marge budgétaire</small>
                <b>{limit === null ? '—' : fmt(limit - counted)}</b>
                <span>Plafond − consommation confirmée</span>
              </div>
            </div>
          </section>
        </>
      )}
      <details className="calculation-note">
        <summary>Comprendre les montants et mouvements séparés</summary>
        <p>
          {flows.membersReceived + flows.membersSent > 0 && (
            <>
              Échanges avec le foyer : +{fmt(flows.membersReceived)} / −{fmt(flows.membersSent)} ·{' '}
            </>
          )}
          Transferts : +{fmt(flows.transfersReceived)} / −{fmt(flows.transfersSent)} · épargne : −
          {fmt(flows.savingsDeposits)} / +{fmt(flows.savingsWithdrawals)} · placements : −
          {fmt(flows.investmentDeposits)} / +{fmt(flows.investmentWithdrawals)} · prêts : −
          {fmt(flows.loanAdvances)} / +{fmt(flows.loanRepayments)} · remboursements : +
          {fmt(flows.refundsReceived)} / −{fmt(flows.refundsReversed)}. Les mouvements à vérifier restent
          exclus des totaux courants. Une provision ne crée pas de paiement.
        </p>
      </details>
    </div>
  );
}
