import { appCurrency } from '../../lib/currency';
import { plural } from '../../lib/text';
import { collectPages } from '../../lib/pagination';
import { obligationsForMonth, type Settlement } from '../obligations/obligations';
import { appLocale } from '../../lib/locale';
import { useEffect, useMemo, useState } from 'react';
import { ArrowRight, Plus } from 'lucide-react';
import type { Tables } from '../../lib/database.types';
import { supabase } from '../../lib/client';

// Prochaines échéances à régler, dans la vue d'ensemble.

type Obligation = Pick<
  Tables<'household_obligations'>,
  'id' | 'title' | 'amount_cents' | 'frequency' | 'due_day' | 'due_month'
>;
const fmt = (cents: number) =>
  new Intl.NumberFormat(appLocale(), { style: 'currency', currency: appCurrency() }).format(cents / 100);
const monthName = (month: string) =>
  new Date(month + '-01T12:00:00').toLocaleDateString(appLocale(), { month: 'long', year: 'numeric' });

export default function HouseholdPulse({
  householdId,
  month,
  refreshVersion,
  onOpenBills,
}: {
  householdId: string;
  month: string;
  refreshVersion: number;
  onOpenBills: () => void;
}) {
  const [settlements, setSettlements] = useState<Settlement[]>([]);
  const [obligations, setObligations] = useState<Obligation[]>([]),
    [loading, setLoading] = useState(true),
    [loadError, setLoadError] = useState(false);
  useEffect(() => {
    let active = true;
    async function load() {
      setLoading(true);
      setLoadError(false);
      try {
        const [data, payments] = await Promise.all([
          collectPages(async (after) => {
            let q = supabase
              .from('household_obligations')
              .select('id,title,amount_cents,frequency,due_day,due_month,created_at')
              .eq('household_id', householdId)
              .eq('active', true)
              .order('id')
              .limit(500);
            if (after) q = q.gt('id', after);
            const { data, error } = await q;
            if (error) throw error;
            return (data || []) as Obligation[];
          }),
          collectPages(async (after) => {
            let q = supabase
              .from('household_obligation_settlements')
              .select('id,obligation_id,entry_id,settled_month')
              .eq('household_id', householdId)
              .eq('settled_month', month + '-01')
              .order('id')
              .limit(500);
            if (after) q = q.gt('id', after);
            const { data, error } = await q;
            if (error) throw error;
            return (data || []) as Settlement[];
          }),
        ]);
        if (!active) return;
        setObligations(data);
        setSettlements(payments);
      } catch {
        if (!active) return;
        setLoadError(true);
        setObligations([]);
        setSettlements([]);
      }
      setLoading(false);
    }
    void load();
    return () => {
      active = false;
    };
  }, [householdId, refreshVersion, month]);
  const dueRows = useMemo(
    () => obligationsForMonth(obligations, settlements, month).filter((row) => row.status !== 'paid'),
    [obligations, settlements, month],
  );
  return (
    <section className="card household-pulse pulse-upcoming" aria-labelledby="pulse-title">
      <div className="pulse-heading">
        <div>
          <span className="overline">À régler</span>
          <h2 id="pulse-title">Échéances · {monthName(month)}</h2>
        </div>
        <button className="textbtn" onClick={onOpenBills}>
          Calendrier <ArrowRight size={15} />
        </button>
      </div>
      {loading ? (
        <p className="pulse-muted">Chargement…</p>
      ) : loadError ? (
        <p className="pulse-muted">
          Échéances indisponibles.{' '}
          <button className="textbtn" onClick={onOpenBills}>
            Ouvrir le calendrier
          </button>
        </p>
      ) : dueRows.length === 0 ? (
        <div className="pulse-no-plan">
          <p>Aucune échéance restant à régler.</p>
          <button className="secondary" onClick={onOpenBills}>
            Ajouter une échéance <Plus size={15} />
          </button>
        </div>
      ) : (
        <>
          <div className="pulse-due-total">
            <strong>{fmt(dueRows.reduce((sum, row) => sum + row.amount_cents, 0))}</strong>
            <span>{plural(dueRows.length, 'échéance à rapprocher', 'échéances à rapprocher')}</span>
          </div>
          <ul className="pulse-due-list">
            {dueRows.slice(0, 3).map((row) => (
              <li key={row.id}>
                <span className="pulse-date">
                  <b>{String(row.day).padStart(2, '0')}</b>
                </span>
                <span className="pulse-due-name">
                  {row.title}
                  <small>
                    {row.status === 'overdue'
                      ? 'En retard'
                      : row.frequency === 'annual'
                        ? 'Annuelle'
                        : 'Mensuelle'}
                  </small>
                </span>
                <strong>{fmt(row.amount_cents)}</strong>
              </li>
            ))}
          </ul>
          {dueRows.length > 3 && (
            <button className="textbtn" onClick={onOpenBills}>
              Voir les {dueRows.length} échéances <ArrowRight size={15} />
            </button>
          )}
        </>
      )}
    </section>
  );
}
