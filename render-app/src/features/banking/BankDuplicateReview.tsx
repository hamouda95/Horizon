import { confirmText } from '../../lib/confirm';
import { errorMessage } from '../../lib/errors';
import { displayText, plural } from '../../lib/text';
import { useMemo, useState } from 'react';
import { supabase } from '../../lib/client';
import type { Entry } from '../../hooks/household-data';
import { appLocale } from '../../lib/locale';
import { shiftedDuplicatePairs } from './bank-dedup';

// Doublons possibles entre relevés. Rien n'est supprimé sans choix explicite de l'opération à garder.

type Transaction = {
  id: string;
  bank_account_id: string;
  canonical_key: string;
  occurrence_index: number;
  label: string;
  transaction_date: string;
  amount_cents: number;
  currency: string;
};
export default function BankDuplicateReview({
  transactions,
  accounts,
  entries,
  householdId,
  userId,
  onChanged,
}: {
  transactions: Transaction[];
  accounts: { id: string; name: string; owner_user_id: string }[];
  entries: Entry[];
  householdId: string;
  userId: string;
  onChanged: () => Promise<void>;
}) {
  const [selected, setSelected] = useState(new Set<string>()),
    [choices, setChoices] = useState<Record<string, string>>({}),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    [notice, setNotice] = useState('');
  const groups = useMemo(() => {
    const owned = new Set(accounts.filter((a) => a.owner_user_id === userId).map((a) => a.id)),
      map = new Map<string, Transaction[]>();
    for (const t of transactions) {
      if (!owned.has(t.bank_account_id)) continue;
      const key = t.bank_account_id + '|' + t.canonical_key + '|' + t.occurrence_index;
      map.set(key, [...(map.get(key) || []), t]);
    }
    const score = (t: Transaction) => {
      const e = entries.find((e) => e.bankTransactionId === t.id);
      return e ? (e.flowType !== 'review' ? 4 : 0) + (e.subcategoryId ? 2 : 0) + 1 : 0;
    };
    const rank = (a: Transaction, b: Transaction) => score(b) - score(a) || a.id.localeCompare(b.id);
    const exact = [...map]
      .filter(([, rows]) => rows.length > 1)
      .map(([key, rows]) => ({ key, shifted: false, rows: rows.sort(rank) }));
    const shifted = shiftedDuplicatePairs(transactions.filter((t) => owned.has(t.bank_account_id))).map(
      (pair) => ({
        key: 'shift|' + pair[0].id + '|' + pair[1].id,
        shifted: true,
        rows: [...pair].sort(rank),
      }),
    );
    return [...exact, ...shifted];
  }, [accounts, transactions, entries, userId]);
  async function resolve() {
    const chosen = groups.filter((g) => selected.has(g.key)).slice(0, 250);
    if (!chosen.length || busy) return;
    if (
      !confirmText(
        `Supprimer les copies de ${plural(chosen.length, 'groupe', 'groupes')} ? La ligne choisie et sa catégorisation seront conservées. Les soldes de comptes ne changent pas.`,
      )
    )
      return;
    setBusy(true);
    setError('');
    try {
      const keep = (g: (typeof chosen)[number]) => choices[g.key] || g.rows[0].id,
        exact = chosen.filter((g) => !g.shifted),
        shifted = chosen.filter((g) => g.shifted);
      let data = 0;
      if (exact.length) {
        const r = await supabase.rpc('resolve_bank_duplicates', {
          p_household_id: householdId,
          p_keep_ids: exact.map(keep),
        });
        if (r.error) throw r.error;
        data += r.data;
      }
      if (shifted.length) {
        const r = await supabase.rpc('resolve_bank_shifted_duplicates', {
          p_household_id: householdId,
          p_keep_ids: shifted.map(keep),
          p_remove_ids: shifted.map((g) => g.rows.find((t) => t.id !== keep(g))!.id),
        });
        if (r.error) throw r.error;
        data += r.data;
      }
      setSelected(new Set());
      setChoices({});
      setNotice(
        `${plural(data, 'copie supprimée', 'copies supprimées')}. Les dépenses et revenus ont été recalculés.`,
      );
      await onChanged();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }
  if (!groups.length && !notice) return null;
  return (
    <details className="card product-panel" open>
      <summary>Doublons à vérifier · {plural(groups.length, 'groupe', 'groupes')}</summary>
      <p>
        Même compte, montant et libellé normalisé, à la même date ou à un jour d’écart pour un paiement par
        carte exporté deux fois. Vérifiez les opérations : deux achats identiques peuvent être réels.
        Choisissez la ligne à conserver ; sa catégorie sera gardée.
      </p>
      {error && (
        <p role="alert" className="error">
          {displayText(error)}
        </p>
      )}
      {notice && (
        <p className="notice" role="status">
          {displayText(notice)}
        </p>
      )}
      {groups.length > 0 && (
        <>
          <button
            className="secondary"
            disabled={busy}
            onClick={() => setSelected(new Set(groups.slice(0, 250).map((g) => g.key)))}
          >
            Sélectionner les {Math.min(250, groups.length)} groupes affichés
          </button>
          <button className="textbtn" disabled={busy} onClick={() => setSelected(new Set())}>
            Désélectionner
          </button>
          {groups.slice(0, 250).map((g) => (
            <div className="duplicate-group" key={g.key}>
              <label>
                <input
                  type="checkbox"
                  disabled={busy}
                  checked={selected.has(g.key)}
                  onChange={(e) =>
                    setSelected((v) => {
                      const n = new Set(v);
                      e.target.checked ? n.add(g.key) : n.delete(g.key);
                      return n;
                    })
                  }
                />
                <b>
                  {g.shifted
                    ? `${g.rows
                        .map((t) => t.transaction_date)
                        .sort()
                        .join(' → ')} · ${displayText(g.rows[0].label)}`
                    : `${g.rows[0].transaction_date} · ${displayText(g.rows[0].label)}`}
                </b>{' '}
                ·{' '}
                {new Intl.NumberFormat(appLocale(), {
                  style: 'currency',
                  currency: g.rows[0].currency,
                }).format(g.rows[0].amount_cents / 100)}
              </label>
              <div className="duplicate-options">
                {g.rows.map((t, i) => {
                  const entry = entries.find((e) => e.bankTransactionId === t.id);
                  return (
                    <label key={t.id}>
                      <input
                        type="radio"
                        name={'keep-' + g.key}
                        disabled={busy}
                        checked={(choices[g.key] || g.rows[0].id) === t.id}
                        onChange={() => setChoices((v) => ({ ...v, [g.key]: t.id }))}
                      />
                      Conserver la copie {i + 1}
                      {g.shifted ? ` (${t.transaction_date})` : ''} ·{' '}
                      {entry
                        ? entry.category +
                          (entry.subcategory ? ' / ' + entry.subcategory : '') +
                          ' · ' +
                          (entry.flowType === 'review' ? 'à vérifier' : 'confirmée')
                        : 'Absente du budget'}
                    </label>
                  );
                })}
              </div>
            </div>
          ))}
          <button className="primary" disabled={busy || !selected.size} onClick={() => void resolve()}>
            {busy ? 'Correction…' : `Supprimer les copies de ${plural(selected.size, 'groupe', 'groupes')}`}
          </button>
        </>
      )}
    </details>
  );
}
