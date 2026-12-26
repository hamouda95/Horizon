import { shortDate } from '../../lib/dates';
import { appCurrency } from '../../lib/currency';
import { displayText } from '../../lib/text';
import type { Entry } from '../../hooks/household-data';
import { financialInsights } from './financial-insights';
import { localToday } from '../../lib/dates';
import { appLocale } from '../../lib/locale';

// Estimation de fin de mois et dépenses inhabituelles, dans le bilan.

const money = (n: number) =>
  new Intl.NumberFormat(appLocale(), { style: 'currency', currency: appCurrency() }).format(n / 100);
export default function FinancialInsights({ entries }: { entries: Entry[] }) {
  const today = localToday(),
    insights = financialInsights(entries, today);
  return (
    <section className="card product-panel">
      <h2>À surveiller ce mois-ci</h2>
      <div className="report-summary-grid">
        <div>
          <small>Estimation en fin de mois</small>
          <b>{insights.projected === null ? 'Historique insuffisant' : money(insights.projected)}</b>
          <span>
            {insights.projected === null
              ? 'Deux mois d’historique de consommation sont nécessaires.'
              : `Consommation actuelle + dépenses médianes restant après ce jour dans ${insights.historyMonths} mois précédents. Estimation indicative.`}
          </span>
        </div>
        <div>
          <small>Comparaison à date équivalente</small>
          <b>{money(insights.spent)}</b>
          <span>
            Mois précédent jusqu’au même jour : {money(insights.previousComparable)}. Un historique incomplet
            limite la comparaison.
          </span>
        </div>
        <div>
          <small>Opérations inhabituelles</small>
          <b>{insights.anomalies.length}</b>
          <span>
            Plus de 3 fois le montant médian de leur catégorie, avec au moins 3 références antérieures et un
            montant d’au moins 50 €.
          </span>
        </div>
      </div>
      {insights.anomalies.map((e) => (
        <p key={e.id}>
          {shortDate(e.date)} · {displayText(e.label)} · {money(e.amount)} : à examiner, sans correction
          automatique.
        </p>
      ))}
    </section>
  );
}
