import { errorMessage } from '../../lib/errors';
import { useState } from 'react';
import { ModuleDrawer } from '../../components/ModuleUI';
import { parseEuroCents } from '../../lib/money';
import { supabase } from '../../lib/client';
import { localToday } from '../../lib/dates';
import { displayText } from '../../lib/text';
import { appLocale } from '../../lib/locale';

// Modifie le plafond d'une catégorie, pour ce mois seulement ou pour tous les mois suivants.

export default function CategoryBudgetEditor({
  householdId,
  category,
  month,
  onClose,
  onChanged,
}: {
  householdId: string;
  category: { id: string; name: string; limit: number | null };
  month: string;
  onClose: () => void;
  onChanged: () => Promise<unknown>;
}) {
  const [amount, setAmount] = useState(category.limit === null ? '' : String(category.limit / 100)),
    [scope, setScope] = useState<'month' | 'future'>('month'),
    [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  async function save() {
    const cents = parseEuroCents(amount);
    if (cents === null || cents < 0 || cents > 100000000000)
      throw Error('Saisissez un plafond valide, supérieur ou égal à zéro.');
    if (scope === 'future' && month < localToday().slice(0, 7))
      throw Error('La reconduction doit commencer ce mois-ci ou plus tard.');
    const result =
      scope === 'month'
        ? await supabase.from('monthly_category_budgets').upsert(
            {
              household_id: householdId,
              category_id: category.id,
              month: month + '-01',
              amount_cents: cents,
            },
            { onConflict: 'household_id,category_id,month' },
          )
        : await supabase.rpc('configure_category_budgets', {
            p_household_id: householdId,
            p_effective_month: month + '-01',
            p_rules: [{ category_id: category.id, cadence: 'monthly', amount_cents: cents, enabled: true }],
            p_replace_override: true,
          });
    if (result.error) throw result.error;
    await onChanged();
    onClose();
  }
  return (
    <ModuleDrawer title={displayText('Plafond · ' + displayText(category.name))} onClose={onClose}>
      <p className="field-help">
        Modifiez le plafond pour{' '}
        {new Date(month + '-01T12:00:00').toLocaleDateString(appLocale(), { month: 'long', year: 'numeric' })}
        . Les opérations déjà enregistrées ne changent pas.
      </p>
      {error && (
        <p role="alert" className="error">
          {displayText(error)}
        </p>
      )}
      <form
        className="product-form"
        onSubmit={(e) => {
          e.preventDefault();
          if (busy) return;
          setBusy(true);
          setError('');
          void save()
            .catch((e) => setError(errorMessage(e)))
            .finally(() => setBusy(false));
        }}
      >
        <label>
          Plafond mensuel (€)
          <input
            required
            type="number"
            min="0"
            max="1000000000"
            step="0.01"
            data-autofocus
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
          />
        </label>
        <label>
          Appliquer la modification
          <select value={scope} onChange={(e) => setScope(e.target.value as 'month' | 'future')}>
            <option value="month">À ce mois uniquement</option>
            <option value="future" disabled={month < localToday().slice(0, 7)}>
              À ce mois et aux mois suivants
            </option>
          </select>
        </label>
        <p className="field-help">
          Les dérogations déjà définies pour d’autres mois restent prioritaires sur la reconduction.
        </p>
        <button className="primary" disabled={busy}>
          {busy ? 'Enregistrement…' : 'Enregistrer le plafond'}
        </button>
        <button type="button" className="secondary" disabled={busy} onClick={onClose}>
          Annuler
        </button>
      </form>
    </ModuleDrawer>
  );
}
