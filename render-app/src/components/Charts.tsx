import InfoTip from './InfoTip';
import { appCurrency } from '../lib/currency';
import { categoryBudgetProgress, budgetPercentLabel } from '../features/overview/overview-metrics';
import { displayText } from '../lib/text';
import { appLocale } from '../lib/locale';
import { monthOverview } from '../lib/period';
import type { BudgetEntry } from '../lib/period';
import { savingsBudget, expenseDistribution } from '../lib/financial';
const money = (v: number) =>
  new Intl.NumberFormat(appLocale(), { style: 'currency', currency: appCurrency() }).format(v / 100);
const palette = [
  '#315e4d',
  '#80a988',
  '#d5a47f',
  '#a7b9ce',
  '#c9b4a2',
  '#b6c49b',
  '#8092a8',
  '#b98479',
  '#dfc589',
  '#8a9e80',
];
type Plan = { month: string; income_cents: number; expense_cents: number };
export function YearChart({
  months,
  entries,
  plans,
  month,
  onChange,
}: {
  months: string[];
  entries: BudgetEntry[];
  plans: Plan[];
  month: string;
  onChange: (m: string) => void;
}) {
  const data = months.map((m) => ({ m, ...monthOverview(entries, plans, m) })),
    max = Math.max(1, ...data.flatMap((x) => [x.income, x.expense]));
  return (
    <section className="card year-chart">
      <div className="chart-head">
        <div>
          <span className="overline">Vue d’ensemble</span>
          <h2>Entrées et sorties d’argent</h2>
          <p>12 mois autour de la période sélectionnée</p>
        </div>
        <div className="chart-legend">
          <span>
            <i className="legend-income" />
            Entrées courantes
          </span>
          <span>
            <i className="legend-expense" />
            Sorties courantes
          </span>
        </div>
      </div>
      <div className="chart-scroll">
        <div className="bars">
          {data.map((x) => {
            const date = new Date(Number(x.m.slice(0, 4)), Number(x.m.slice(5, 7)) - 1, 1),
              label = date.toLocaleDateString(appLocale(), { month: 'short', year: '2-digit' });
            const description = `${label} : ${x.hasEntries ? `revenus ${money(x.income)}, dépenses ${money(x.expense)}` : 'aucune opération'} ; ${x.plan ? `budget prévu : revenus ${money(x.plan.income)}, dépenses ${money(x.plan.expense)}` : 'aucun budget prévu'}`;
            return (
              <button
                type="button"
                className={'bar-month ' + (x.m === month ? 'active' : '')}
                key={x.m}
                onClick={() => onChange(x.m)}
                title={displayText(description)}
                aria-label={displayText(description)}
                aria-pressed={x.m === month}
              >
                <span className="bar-area">
                  <span className="bar income-bar" style={{ height: `${(x.income / max) * 100}%` }} />
                  <span className="bar expense-bar" style={{ height: `${(x.expense / max) * 100}%` }} />
                </span>
                <span className="bar-label">{displayText(label)}</span>
                {x.plan && <span className="plan-dot" title="Budget prévisionnel enregistré" />}
              </button>
            );
          })}
        </div>
      </div>
      <InfoTip>
        Montants enregistrés, revenus affectés au mois choisi. Cliquez sur un mois pour le détail. Un point
        indique un budget prévu.
      </InfoTip>
    </section>
  );
}
export function Consumption({
  income,
  expense,
  rate,
  onEdit,
  actionLabel,
}: {
  income: number;
  expense: number;
  rate: number | null;
  onEdit: () => void;
  actionLabel?: string;
}) {
  const b = savingsBudget(income, expense, rate),
    status = categoryBudgetProgress(expense, b?.spending ?? null),
    pct = status.percent,
    ring = pct == null ? 0 : Math.max(0, Math.min(100, pct));
  return (
    <section className="card consumption">
      <div className="chart-head">
        <div>
          <span className="overline">Ce mois-ci</span>
          <h2>Budget disponible</h2>
        </div>
        <button className="textbtn" onClick={onEdit}>
          {actionLabel || (rate === null ? 'Définir' : 'Modifier')}
        </button>
      </div>
      <div className="consumption-body">
        <div
          className={'gauge tone-' + status.tone}
          style={{ background: `conic-gradient(var(--meter) ${ring}%, #e8eee6 0)` }}
        >
          <div>
            <strong>{pct == null ? '—' : `${budgetPercentLabel(pct)} %`}</strong>
            <small>consommé</small>
          </div>
        </div>
        <div className="consumption-info">
          {rate === null ? (
            <p>
              Choisissez une part de vos entrées d’argent à réserver à l’épargne pour calculer votre budget de
              dépenses.
            </p>
          ) : income <= 0 ? (
            <p>Ajoutez des revenus à cette période pour calculer votre budget.</p>
          ) : (
            <>
              <p>
                Objectif d’épargne : <b>{rate / 100} %</b> · {money(b!.savings)}
              </p>
              <p>
                Budget de dépenses : <b>{money(b!.spending)}</b>
              </p>
              <p>
                Dépenses enregistrées : <b>{money(expense)}</b>
              </p>
              <p>
                Reste après objectif : <b>{money(b!.remaining)}</b>
              </p>
              {pct === null && (
                <small>Budget de dépenses nul : le pourcentage ne peut pas être calculé.</small>
              )}
            </>
          )}
        </div>
      </div>
      <InfoTip>
        Objectif indicatif calculé sur les revenus affectés au mois ; ce n’est pas une épargne réellement
        transférée.
      </InfoTip>
    </section>
  );
}
export function CategoryChart({
  entries,
  selectedCategory,
  onSelectCategory,
}: {
  entries: { category: string; amount: number; kind: string }[];
  selectedCategory?: string | null;
  onSelectCategory?: (category: string | null) => void;
}) {
  const data = expenseDistribution(entries),
    total = data.reduce((s, x) => s + x[1], 0);
  let current = 0;
  const stops = data.map(([_, value], i) => {
    const start = current;
    current += (value / total) * 100;
    return `${palette[i % palette.length]} ${start}% ${current}%`;
  });
  return (
    <section className="card category-chart">
      <span className="overline">Ce mois-ci</span>
      <div className="category-title">
        <h2>Répartition des dépenses</h2>
        {selectedCategory && onSelectCategory && (
          <button type="button" className="textbtn" onClick={() => onSelectCategory(null)}>
            Tout voir
          </button>
        )}
      </div>
      {!total ? (
        <div className="chart-empty">Ajoutez une dépense pour afficher sa répartition.</div>
      ) : (
        <div className="category-body">
          <div
            className="category-ring"
            role="img"
            aria-label={displayText(`Répartition de ${money(total)} de dépenses par catégorie`)}
            style={{ background: `conic-gradient(${stops.join(',')})` }}
          >
            <div>
              <strong>{money(total)}</strong>
              <small>de dépenses</small>
            </div>
          </div>
          <div className="category-legend">
            {data.map(([name, amount], i) => {
              const content = (
                <>
                  <i style={{ background: palette[i % palette.length] }} />
                  <span>{displayText(name)}</span>
                  <b>{money(amount)}</b>
                  <small>{Math.round((amount / total) * 100)} %</small>
                </>
              );
              return onSelectCategory ? (
                <button
                  type="button"
                  key={name}
                  className={'category-legend-item ' + (selectedCategory === name ? 'selected' : '')}
                  aria-pressed={selectedCategory === name}
                  aria-label={displayText(
                    `${name}, ${money(amount)}, ${Math.round((amount / total) * 100)} %`,
                  )}
                  onClick={() => onSelectCategory(selectedCategory === name ? null : name)}
                >
                  {content}
                </button>
              ) : (
                <div key={name}>{content}</div>
              );
            })}
          </div>
        </div>
      )}
    </section>
  );
}
