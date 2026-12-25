import { budgetPercentLabel, categoryBudgetProgress } from '../features/overview/overview-metrics';
import { appCurrency } from '../lib/currency';
import { savingsBudget } from '../lib/financial';
import { appLocale } from '../lib/locale';
import InfoTip from './InfoTip';

// Jauge de consommation du budget mensuel, avec l'objectif d'épargne du foyer.

const money = (v: number) =>
  new Intl.NumberFormat(appLocale(), { style: 'currency', currency: appCurrency() }).format(v / 100);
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
          style={{ background: `conic-gradient(var(--meter) ${ring}%, var(--soft) 0)` }}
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
