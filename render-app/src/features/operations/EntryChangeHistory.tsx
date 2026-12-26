import { errorMessage } from '../../lib/errors';
import { displayText } from '../../lib/text';
import { useState } from 'react';
import { supabase } from '../../lib/client';

// Historique des modifications d'opérations, écrit par la base.

type Change = {
  id: string;
  entry_id: string;
  operation: string;
  changed_at: string;
  old_data: unknown;
  new_data: unknown;
};
export default function EntryChangeHistory({ householdId }: { householdId: string }) {
  const [rows, setRows] = useState<Change[]>([]),
    [error, setError] = useState(''),
    [busy, setBusy] = useState(false);
  async function load() {
    setBusy(true);
    setError('');
    const { data, error } = await supabase
      .from('financial_entry_history')
      .select('id,entry_id,operation,changed_at,old_data,new_data')
      .eq('household_id', householdId)
      .order('changed_at', { ascending: false })
      .limit(50);
    if (error) setError(errorMessage(error));
    else setRows(data || []);
    setBusy(false);
  }
  return (
    <details
      className="entry-change-history"
      onToggle={(e) => {
        if (e.currentTarget.open) void load();
      }}
    >
      <summary>Historique des 50 dernières modifications</summary>
      {busy ? (
        <p>Chargement…</p>
      ) : error ? (
        <p role="alert">{displayText(error)}</p>
      ) : rows.length ? (
        rows.map((r) => {
          const before = r.old_data as Record<string, unknown> | null,
            after = r.new_data as Record<string, unknown> | null;
          return (
            <div key={r.id}>
              <b>
                {
                  (
                    { INSERT: 'Création', UPDATE: 'Correction', DELETE: 'Suppression' } as Record<
                      string,
                      string
                    >
                  )[r.operation]
                }{' '}
                · {displayText(String(after?.label || before?.label || 'Opération'))}
              </b>
              <small> · {new Date(r.changed_at).toLocaleString('fr-FR')}</small>
              {r.operation === 'UPDATE' && (
                <p>
                  Modification :{' '}
                  {[
                    'label',
                    'amount_cents',
                    'entry_date',
                    'category_id',
                    'flow_type',
                    'account_id',
                    'loan_id',
                    'payment_method',
                  ]
                    .filter((k) => JSON.stringify(before?.[k]) !== JSON.stringify(after?.[k]))
                    .map(
                      (k) =>
                        (
                          ({
                            label: 'Libellé',
                            amount_cents: 'Montant',
                            entry_date: 'Date',
                            category_id: 'Catégorie',
                            flow_type: 'Nature',
                            account_id: 'Compte',
                            loan_id: 'Prêt',
                            payment_method: 'Moyen de paiement',
                          }) as Record<string, string>
                        )[k],
                    )
                    .join(', ')}
                </p>
              )}
            </div>
          );
        })
      ) : (
        <p>Aucune modification enregistrée depuis l’activation du journal.</p>
      )}
    </details>
  );
}
