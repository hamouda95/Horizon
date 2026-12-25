import { Lightbulb, X } from 'lucide-react';
import type { useCorrections } from '../../hooks/useCorrections';
import { appCurrency } from '../../lib/currency';
import { flowTypeLabel } from '../../lib/flow';
import { appLocale } from '../../lib/locale';
import { displayText, plural } from '../../lib/text';
import { changedIds } from './learning';

// Message affiché après une correction. La logique est dans hooks/useCorrections.ts.

const money = (cents: number) =>
  new Intl.NumberFormat(appLocale(), { style: 'currency', currency: appCurrency() }).format(cents / 100);

/** Dit ce qu'Horizon vient de retenir d'une correction, et permet de l'étendre, de la limiter ou de l'annuler. */
export default function LessonToast({
  corrections,
  categories,
}: {
  corrections: ReturnType<typeof useCorrections>;
  categories: { id: string; name: string }[];
}) {
  const { lesson, busy, error } = corrections;
  if (!lesson && !error) return null;
  const rule = lesson?.rules[0],
    past = lesson ? changedIds(lesson.past).length : 0;
  return (
    <aside className="lesson-toast" role="status">
      <Lightbulb size={20} aria-hidden />
      <div>
        {error && <p className="simple-over">{displayText(error)}</p>}
        {lesson && rule && lesson.rules.length > 1 && (
          <b>{plural(lesson.rules.length, 'correction retenue', 'corrections retenues')}</b>
        )}
        {lesson && rule && lesson.rules.length === 1 && (
          <>
            <b>C’est retenu</b>
            <p>
              <span>{`« ${displayText(rule.merchant_label)} »`}</span>
              {rule.amount_cents ? ` ≈ ${money(rule.amount_cents)}` : ''} →{' '}
              <span>{displayText(categories.find((c) => c.id === rule.category_id)?.name || '')}</span>
              {' · '}
              <span>{flowTypeLabel(rule.flow_type || 'standard', rule.kind)}</span>
              {rule.income_allocation === 'next_month' && (
                <>
                  {' · '}
                  <span>Mois suivant</span>
                </>
              )}
            </p>
            {lesson.scope && lesson.corrected.length === 1 && (
              <div className="lesson-scope" role="group" aria-label="Portée de la règle">
                {(
                  [
                    ['payee', 'Tous les montants'],
                    ['amount', 'Autour de ce montant'],
                  ] as const
                ).map(([scope, label]) => (
                  <button
                    key={scope}
                    type="button"
                    disabled={busy}
                    aria-pressed={lesson.scope === scope}
                    className={lesson.scope === scope ? 'selected' : ''}
                    onClick={() => void corrections.changeScope(scope)}
                  >
                    {label}
                  </button>
                ))}
              </div>
            )}
          </>
        )}
        {lesson && (
          <div className="lesson-actions">
            {past > 0 && (
              <button
                type="button"
                className="primary"
                disabled={busy}
                onClick={() => void corrections.applyToPast()}
              >
                {`Corriger aussi ${plural(past, 'opération passée', 'opérations passées')}`}
              </button>
            )}
            <button
              type="button"
              className="textbtn"
              disabled={busy}
              onClick={() => void corrections.forget()}
            >
              Ne pas retenir
            </button>
          </div>
        )}
      </div>
      <button type="button" className="lesson-close" aria-label="Fermer" onClick={corrections.dismiss}>
        <X size={16} />
      </button>
    </aside>
  );
}
