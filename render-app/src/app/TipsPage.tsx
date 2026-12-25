import type { Dispatch, SetStateAction } from 'react';
import { Sparkles } from 'lucide-react';
import PeriodControl from '../components/PeriodControl';
import type { Entry } from '../hooks/household-data';
import { appCurrency } from '../lib/currency';
import { appLocale } from '../lib/locale';
import { displayText } from '../lib/text';
import { generateTips } from './tips';

// Page « Astuces » : pistes calculées par tips.ts à partir des opérations de l'année.

const fmt = (n: number) =>
  new Intl.NumberFormat(appLocale(), { style: 'currency', currency: appCurrency() }).format(n / 100);

export default function TipsPage({
  entries,
  month,
  setMonth,
}: {
  entries: Entry[];
  month: string;
  setMonth: Dispatch<SetStateAction<string>>;
}) {
  const tips = generateTips(entries, month.slice(0, 4));
  const monthLabel = (value: string) =>
    new Date(Number(value.slice(0, 4)), Number(value.slice(5, 7)) - 1, 1).toLocaleDateString(appLocale(), {
      month: 'long',
      year: 'numeric',
    });
  return (
    <div className="tips-page">
      <div className="period">
        <div>
          <span className="periodlabel">Conseils personnalisés</span>
          <h2>Vos pistes pour {month.slice(0, 4)}</h2>
        </div>
        <PeriodControl month={month} setMonth={setMonth} />
      </div>
      <div className="tips-intro">
        <Sparkles size={19} />
        <div>
          <b>Des idées à adapter à votre foyer</b>
          <p>Basées sur vos opérations enregistrées cette année.</p>
        </div>
      </div>
      {tips.length === 0 ? (
        <div className="card tips-empty">
          <h2>Vos astuces prendront forme ici</h2>
          <p>Ajoutez vos entrées d’argent et dépenses pour obtenir des pistes adaptées à votre historique.</p>
        </div>
      ) : (
        <div className="tips-grid">
          {tips.map((t) => (
            <article className="card tip-card" key={t.id}>
              <div className="tip-badge">
                <Sparkles size={15} /> {t.type === 'timing' ? 'Calendrier' : 'Vos habitudes'}
              </div>
              {t.type === 'timing' ? (
                <>
                  <h2>Regarder la date de « {displayText(t.label)} »</h2>
                  <p>
                    Cette dépense annuelle de <b>{fmt(t.amount)}</b> est datée de{' '}
                    {monthLabel(t.currentMonth!)}. Les revenus enregistrés y sont de{' '}
                    <b>{fmt(t.currentIncome!)}</b>, contre <b>{fmt(t.betterIncome!)}</b> en{' '}
                    {monthLabel(t.betterMonth!)}.
                  </p>
                  <div className="tip-action">
                    Si votre fournisseur le permet, examinez la possibilité de déplacer une prochaine échéance
                    vers {monthLabel(t.betterMonth!)}. Vérifiez les autres charges, le solde disponible et les
                    éventuels frais avant de décider.
                  </div>
                  <small>
                    Comparaison fondée sur les revenus saisis, sans garantie qu’ils se reproduisent.
                  </small>
                </>
              ) : (
                <>
                  <h2>Faire le point sur {displayText(t.label)}</h2>
                  <p>
                    Cette catégorie représente <b>{fmt(t.amount)}</b> de dépenses enregistrées en{' '}
                    {month.slice(0, 4)}. C’est la catégorie la plus importante dans les données saisies.
                  </p>
                  <div className="tip-action">
                    Consultez son détail pour identifier les dépenses récurrentes ou ajustables selon vos
                    priorités.
                  </div>
                  <small>
                    Le total dépend de l’exhaustivité de vos saisies et ne suppose pas qu’une dépense soit
                    superflue.
                  </small>
                </>
              )}
            </article>
          ))}
        </div>
      )}
      <p className="tips-foot">Conseils fondés sur vos saisies; vérifiez les conditions avant d’agir.</p>
    </div>
  );
}
