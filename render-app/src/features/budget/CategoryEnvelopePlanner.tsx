import { errorMessage } from '../../lib/errors';
import { appCurrency, currencySymbol } from '../../lib/currency';
import { displayText } from '../../lib/text';
import type { CategoryBudget } from './recurring-budgets';
import { financialPeriod } from '../../lib/finance-engine';
import { appLocale } from '../../lib/locale';
import { useEffect, useState, useRef } from 'react';
import { Trash2 } from 'lucide-react';
import { supabase } from '../../lib/client';
import { parseEuroCents } from '../../lib/money';
import { categoryBudgetProgress, budgetPercentLabel } from '../overview/overview-metrics';
import type { Entry } from '../../hooks/household-data';

// Enveloppes du mois, catégorie par catégorie.

type Category = { id: string; name: string; active: boolean };
type Envelope = { id: string; category_id: string; amount_cents: number };
const euro = (amount: number) =>
  new Intl.NumberFormat(appLocale(), {
    style: 'currency',
    currency: appCurrency(),
    maximumFractionDigits: 2,
  }).format(amount / 100);

export default function CategoryEnvelopePlanner({
  householdId,
  categories,
  month,
  entries,
  refreshVersion,
  onChanged,
  effectiveBudgets = [],
}: {
  effectiveBudgets?: CategoryBudget[];
  householdId: string;
  categories: Category[];
  month: string;
  entries: Entry[];
  refreshVersion: number;
  onChanged?: () => Promise<unknown>;
}) {
  const [envelopes, setEnvelopes] = useState<Envelope[]>([]),
    [amounts, setAmounts] = useState<Record<string, string>>({}),
    [loading, setLoading] = useState(true),
    [saving, setSaving] = useState<string | null>(null),
    [error, setError] = useState(''),
    [notice, setNotice] = useState('');
  const sequence = useRef(0),
    draftKey = useRef(''),
    dirty = useRef(new Set<string>());
  async function refresh() {
    const version = ++sequence.current;
    const key = householdId + '|' + month;
    if (draftKey.current !== key) {
      draftKey.current = key;
      dirty.current.clear();
    }
    if (!householdId) {
      setEnvelopes([]);
      setLoading(false);
      return;
    }
    setLoading(true);
    setError('');
    const { data, error: queryError } = await supabase
      .from('monthly_category_budgets')
      .select('id,category_id,amount_cents')
      .eq('household_id', householdId)
      .eq('month', `${month}-01`);
    if (version !== sequence.current) return;
    if (queryError) {
      setError(errorMessage(queryError));
      setLoading(false);
      return;
    }
    const rows = (data || []) as Envelope[];
    setEnvelopes(rows);
    setAmounts((current) =>
      Object.fromEntries(
        categories.map((c) => {
          const row = rows.find((x) => x.category_id === c.id);
          return [
            c.id,
            dirty.current.has(c.id) ? current[c.id] || '' : row ? String(row.amount_cents / 100) : '',
          ];
        }),
      ),
    );
    setLoading(false);
  }
  useEffect(() => {
    void refresh();
    return () => {
      sequence.current++;
    };
  }, [householdId, month, categories, refreshVersion]);
  async function save(category: Category) {
    const cents = parseEuroCents(amounts[category.id] || '');
    if (cents === null || cents < 0 || cents > 100000000000) {
      setError('Saisissez un montant de budget valide.');
      return;
    }
    setSaving(category.id);
    setError('');
    setNotice('');
    const { error: saveError } = await supabase
      .from('monthly_category_budgets')
      .upsert(
        { household_id: householdId, category_id: category.id, month: `${month}-01`, amount_cents: cents },
        { onConflict: 'household_id,category_id,month' },
      );
    if (saveError) setError(errorMessage(saveError));
    else {
      dirty.current.delete(category.id);
      setNotice(`Enveloppe « ${category.name} » enregistrée.`);
      await refresh();
      await onChanged?.();
    }
    setSaving(null);
  }
  async function remove(category: Category) {
    const envelope = envelopes.find((x) => x.category_id === category.id);
    if (!envelope) return;
    setSaving(category.id);
    setError('');
    setNotice('');
    const { error: deleteError } = await supabase
      .from('monthly_category_budgets')
      .delete()
      .eq('id', envelope.id);
    if (deleteError) setError(errorMessage(deleteError));
    else {
      dirty.current.delete(category.id);
      setNotice(`Enveloppe « ${category.name} » supprimée.`);
      await refresh();
      await onChanged?.();
    }
    setSaving(null);
  }
  return (
    <section className="card envelope-planner">
      <div>
        <span className="overline">Répartir les dépenses</span>
        <h2>Enveloppes par catégorie</h2>
        <p>
          Plafond et dépenses enregistrées pour{' '}
          {new Date(`${month}-01T12:00:00`).toLocaleDateString(appLocale(), {
            month: 'long',
            year: 'numeric',
          })}
          .
        </p>
      </div>
      {error && (
        <div className="error" role="alert">
          {displayText(error)}
        </div>
      )}
      {notice && (
        <div className="sharing-notice" role="status">
          {displayText(notice)}
        </div>
      )}
      {!householdId ? (
        <p>Créez un foyer pour définir des plafonds.</p>
      ) : loading ? (
        <p>Chargement des enveloppes…</p>
      ) : categories.length === 0 ? (
        <p>Ajoutez une catégorie pour créer son plafond.</p>
      ) : (
        <div className="envelope-list">
          {categories.map((category) => {
            const envelope = envelopes.find((x) => x.category_id === category.id),
              limit =
                effectiveBudgets.find((b) => b.category_id === category.id && b.month === month + '-01')
                  ?.amount_cents ??
                envelope?.amount_cents ??
                null;
            const spent = financialPeriod(entries, month).byCategory.get(category.id) || 0;
            const status = categoryBudgetProgress(spent, limit);
            const percent = Math.min(100, Math.round(status.percent ?? 0));
            return (
              <form
                className="envelope-row"
                key={category.id}
                onSubmit={(e) => {
                  e.preventDefault();
                  void save(category);
                }}
              >
                <div className="envelope-heading">
                  <div>
                    <b>{displayText(category.name)}</b>
                    <small>
                      {limit !== null
                        ? `${euro(spent)} dépensés sur ${euro(limit)}`
                        : `Dépenses : ${euro(spent)}`}
                    </small>
                  </div>
                  <label className="envelope-input">
                    <span className="sr-only">
                      Budget mensuel pour {displayText(category.name)}, en euros
                    </span>
                    <input
                      type="number"
                      min="0"
                      max="1000000000"
                      step="0.01"
                      required
                      value={amounts[category.id] ?? ''}
                      onChange={(e) => {
                        dirty.current.add(category.id);
                        setAmounts((v) => ({ ...v, [category.id]: e.target.value }));
                      }}
                      placeholder={'0,00 ' + currencySymbol()}
                    />
                    <span>{currencySymbol()}</span>
                  </label>
                  <button className="primary envelope-save" disabled={saving === category.id}>
                    {saving === category.id ? '…' : 'Enregistrer'}
                  </button>
                  {envelope && (
                    <button
                      className="delete"
                      type="button"
                      disabled={saving === category.id}
                      aria-label={displayText(`Supprimer l’enveloppe ${category.name}`)}
                      onClick={() => void remove(category)}
                    >
                      <Trash2 size={16} />
                    </button>
                  )}
                </div>
                {limit !== null && (
                  <div
                    className="envelope-progress"
                    role="progressbar"
                    aria-label={displayText(`Dépenses de ${category.name}`)}
                    aria-valuemin={0}
                    aria-valuemax={limit}
                    aria-valuenow={Math.min(spent, limit)}
                  >
                    <span className={'tone-' + status.tone} style={{ width: `${percent}%` }} />
                  </div>
                )}
                {status.percent !== null && status.percent >= 90 && limit !== null && spent <= limit && (
                  <small className="envelope-warning" role="status">
                    {spent === limit ? 'Enveloppe consommée' : '90 % de cette enveloppe atteint'} ·{' '}
                    {budgetPercentLabel(status.percent || 0)} % utilisé
                  </small>
                )}
                {limit !== null && limit !== null && spent > limit && (
                  <small className="envelope-over">Dépassement de {euro(spent - limit)}</small>
                )}
              </form>
            );
          })}
        </div>
      )}
    </section>
  );
}
