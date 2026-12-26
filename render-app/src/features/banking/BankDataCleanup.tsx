import { errorMessage } from '../../lib/errors';
import { useState } from 'react';
import { Trash2 } from 'lucide-react';
import { supabase } from '../../lib/client';
import { localToday } from '../../lib/dates';
import { appLocale } from '../../lib/locale';
import { displayText, plural } from '../../lib/text';
import { accountTypeName as typeName } from './account-types';

// Zone sensible : suppression définitive d'opérations importées, pour un mois ou pour tout l'historique. Un mot à
// saisir confirme l'action, et la base revérifie les droits.

export default function BankDataCleanup({
  householdId,
  userId,
  isHouseholdOwner,
  accounts,
  months,
  onDeleted,
  busy,
  setBusy,
  setError,
  setNotice,
}: {
  householdId: string;
  userId: string;
  isHouseholdOwner: boolean;
  accounts: {
    id: string;
    name: string;
    source_name: string | null;
    account_type: string;
    owner_user_id: string;
  }[];
  /** Mois qui contiennent des opérations importées. */
  months: string[];
  onDeleted: () => Promise<void>;
  busy: boolean;
  setBusy: (busy: boolean) => void;
  setError: (message: string) => void;
  setNotice: (message: string) => void;
}) {
  const [cleanupMonth, setCleanupMonth] = useState(localToday().slice(0, 7)),
    [cleanupScope, setCleanupScope] = useState<'mine' | 'household'>('mine'),
    [cleanupAccountId, setCleanupAccountId] = useState(''),
    [cleanupConfirm, setCleanupConfirm] = useState(''),
    [cleanupOpen, setCleanupOpen] = useState(false);
  async function cleanBankData() {
    const month = cleanupMonth ? `${cleanupMonth}-01` : null;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const { data, error: cleanupError } = await supabase.rpc('delete_bank_data', {
        p_household_id: householdId,
        p_month: month,
        p_scope: cleanupScope,
        p_bank_account_id: cleanupAccountId || null,
      });
      if (cleanupError) throw cleanupError;
      const result = data as {
        accounts_deleted: number;
        transactions_deleted: number;
        entries_deleted: number;
        balances_cleared: number;
      };
      setNotice(
        month
          ? `${plural(result.transactions_deleted, 'opération', 'opérations')} et ${plural(result.entries_deleted, 'ligne', 'lignes')} du bilan supprimées pour ${new Date(`${month}T12:00:00`).toLocaleDateString(appLocale(), { month: 'long', year: 'numeric' })}.`
          : `Données bancaires réinitialisées : ${plural(result.accounts_deleted, 'compte', 'comptes')}, ${plural(result.transactions_deleted, 'opération', 'opérations')} et ${plural(result.entries_deleted, 'ligne', 'lignes')} du bilan supprimés.`,
      );
      setCleanupOpen(false);
      setCleanupConfirm('');
      await onDeleted();
    } catch (e) {
      setError(errorMessage(e, 'La suppression n’a pas abouti.'));
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="bank-danger-zone" aria-labelledby="bank-danger-title">
      <div className="bank-danger-heading">
        <span className="bank-danger-icon">
          <Trash2 size={18} />
        </span>
        <div>
          <span className="overline">Zone sensible</span>
          <h2 id="bank-danger-title">Supprimer des données bancaires</h2>
          <p>Ces actions retirent aussi du bilan les opérations importées concernées.</p>
        </div>
      </div>
      {!cleanupOpen ? (
        <button className="bank-danger-button" type="button" onClick={() => setCleanupOpen(true)}>
          Gérer les suppressions
        </button>
      ) : (
        <div className="bank-cleanup-form">
          <label>
            Période
            <select value={cleanupMonth} onChange={(e) => setCleanupMonth(e.target.value)}>
              <option value="">Tout l’historique</option>
              {[...new Set([localToday().slice(0, 7), ...months])]
                .sort((a, b) => b.localeCompare(a))
                .map((month) => (
                  <option key={month} value={month}>
                    {new Date(`${month}-01T12:00:00`).toLocaleDateString(appLocale(), {
                      month: 'long',
                      year: 'numeric',
                    })}
                  </option>
                ))}
            </select>
          </label>
          {isHouseholdOwner && (
            <label>
              Portée
              <select
                value={cleanupScope}
                onChange={(e) => {
                  setCleanupScope(e.target.value as 'mine' | 'household');
                  setCleanupAccountId('');
                }}
              >
                <option value="mine">Comptes gérés par moi</option>
                <option value="household">Tout le foyer</option>
              </select>
            </label>
          )}
          <label>
            Compte
            <select value={cleanupAccountId} onChange={(e) => setCleanupAccountId(e.target.value)}>
              <option value="">Tous les comptes de la portée</option>
              {accounts
                .filter((account) => cleanupScope === 'household' || account.owner_user_id === userId)
                .map((account) => (
                  <option key={account.id} value={account.id}>
                    {displayText(account.name)} · {account.source_name || typeName(account.account_type)}
                  </option>
                ))}
            </select>
          </label>
          <div className="bank-cleanup-explainer">
            {cleanupMonth ? (
              <>
                Supprime les opérations du mois choisi et leurs lignes importées dans le bilan. Les comptes
                restent en place. Un solde daté de ce mois sera effacé.
              </>
            ) : (
              <>
                Réinitialise les comptes, soldes, opérations importées et lignes liées à la portée choisie
                {cleanupAccountId ? ' pour ce compte' : ' pour tous ces comptes'}.
              </>
            )}
          </div>
          <label>
            Pour confirmer, saisissez <b>{cleanupMonth ? 'supprimer' : 'réinitialiser'}</b>
            <input
              value={cleanupConfirm}
              onChange={(e) => setCleanupConfirm(e.target.value)}
              autoComplete="off"
              placeholder={displayText(cleanupMonth ? 'supprimer' : 'réinitialiser')}
            />
          </label>
          <div className="bank-cleanup-actions">
            <button
              className="bank-danger-button"
              type="button"
              disabled={busy || cleanupConfirm !== (cleanupMonth ? 'supprimer' : 'réinitialiser')}
              onClick={() => void cleanBankData()}
            >
              <Trash2 size={15} />
              {busy ? 'Suppression…' : cleanupMonth ? 'Supprimer la période' : 'Tout réinitialiser'}
            </button>
            <button
              className="secondary"
              type="button"
              disabled={busy}
              onClick={() => {
                setCleanupOpen(false);
                setCleanupConfirm('');
              }}
            >
              Annuler
            </button>
          </div>
          <small>
            {isHouseholdOwner && cleanupScope === 'household'
              ? 'En tant que propriétaire, vous agissez sur tous les comptes du foyer.'
              : 'Vous agissez sur les comptes que vous gérez dans l’application.'}{' '}
            Cette suppression est définitive.
          </small>
        </div>
      )}
    </section>
  );
}
