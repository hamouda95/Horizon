import { errorMessage } from '../../lib/errors';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { Pencil, Trash2 } from 'lucide-react';
import { supabase } from '../../lib/client';
import { collectPages } from '../../lib/pagination';
import { appCurrency } from '../../lib/currency';
import { appLocale } from '../../lib/locale';
import { displayText } from '../../lib/text';
import { parseEuroCents } from '../../lib/money';
import { localToday } from '../../lib/dates';
import { translateDisplayed } from '../../lib/dom-translation';
import { ModuleHeader, MetricStrip, ModuleTabs, ModuleDrawer } from '../../components/ModuleUI';
import type { Entry } from '../../hooks/household-data';
import {
  lineMonth,
  lineSaving,
  lineYear,
  monthRows,
  monthlyCeilings,
  weeksOfMonth,
  type BudgetLine,
  type Cadence,
  type LineOrigin,
} from './annual-budget';

// Page « Budget annuel » : postes prévus sur l'année, comparés au réel par catégorie.

const money = (n: number) =>
  new Intl.NumberFormat(appLocale(), {
    style: 'currency',
    currency: appCurrency(),
    maximumFractionDigits: 0,
  }).format(Math.round(n / 100) || 0);
const exact = (n: number) =>
  new Intl.NumberFormat(appLocale(), { style: 'currency', currency: appCurrency() }).format(n / 100);
const monthName = (m: number, format: 'long' | 'short' = 'long') =>
  new Date(2027, m - 1, 1).toLocaleDateString(appLocale(), { month: format });
const shortDate = (d: string) =>
  new Date(d + 'T12:00:00').toLocaleDateString(appLocale(), { day: '2-digit', month: '2-digit' });
const cadences: Record<Cadence, string> = { weekly: 'Par semaine', monthly: 'Par mois', once: 'Une fois' };
const origins: Record<LineOrigin, string> = { given: 'Connu', estimate: 'Estimation', todo: 'À compléter' };
type Draft = {
  id: string;
  label: string;
  categoryId: string;
  subcategoryId: string;
  amount: string;
  cadence: Cadence;
  start: number;
  end: number;
  target: string;
  origin: LineOrigin;
  note: string;
};
const emptyDraft: Draft = {
  id: '',
  label: '',
  categoryId: '',
  subcategoryId: '',
  amount: '',
  cadence: 'monthly',
  start: 1,
  end: 12,
  target: '',
  origin: 'estimate',
  note: '',
};
type View = 'month' | 'year' | 'lines' | 'savings';
const columns =
  'id,year,category_id,subcategory_id,label,amount_cents,cadence,start_month,end_month,target_cents,origin,note';

export default function AnnualBudgetPage({
  householdId,
  entries,
  categories,
  subcategories,
  refreshVersion,
  onChanged,
}: {
  householdId: string;
  entries: Entry[];
  categories: { id: string; name: string; kind: string; active: boolean }[];
  subcategories: { id: string; name: string; category_id: string; active: boolean }[];
  refreshVersion: number;
  onChanged: () => Promise<unknown>;
}) {
  const today = localToday(),
    firstYear = Number(today.slice(0, 4)) + (today.slice(5, 7) === '12' ? 1 : 0);
  const [year, setYear] = useState(firstYear),
    [month, setMonth] = useState(today.startsWith(String(firstYear)) ? Number(today.slice(5, 7)) : 1),
    [view, setView] = useState<View>('month');
  const [lines, setLines] = useState<BudgetLine[]>([]),
    [loading, setLoading] = useState(true),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    [notice, setNotice] = useState(''),
    [draft, setDraft] = useState<Draft | null>(null);
  const sequence = useRef(0);
  async function refresh() {
    const version = ++sequence.current;
    try {
      const rows = await collectPages<BudgetLine>(async (after) => {
        let q = supabase
          .from('household_budget_lines')
          .select(columns)
          .eq('household_id', householdId)
          .order('id')
          .limit(500);
        if (after) q = q.gt('id', after);
        const { data, error } = await q;
        if (error) throw error;
        return (data || []) as BudgetLine[];
      });
      if (version === sequence.current) {
        setLines(rows);
        setError('');
      }
    } catch (e) {
      if (version === sequence.current) setError(errorMessage(e, 'Budget annuel indisponible.'));
    } finally {
      if (version === sequence.current) setLoading(false);
    }
  }
  useEffect(() => {
    void refresh();
    return () => {
      sequence.current++;
    };
  }, [householdId, refreshVersion]);
  const own = useMemo(
    () =>
      lines
        .filter((l) => l.year === year)
        .sort((a, b) => lineYear(b) - lineYear(a) || a.label.localeCompare(b.label)),
    [lines, year],
  );
  const rows = useMemo(
    () => monthRows(lines, entries, year, month, today),
    [lines, entries, year, month, today],
  );
  const categoryName = (id: string) => displayText(categories.find((c) => c.id === id)?.name || 'Autre');
  const total = own.reduce((n, l) => n + lineYear(l), 0),
    planned = rows.reduce((n, r) => n + r.planned, 0),
    real = rows.reduce((n, r) => n + r.real, 0),
    margin = rows.reduce((n, r) => n + r.plannedToDate - r.realToDate, 0);
  const months = Array.from({ length: 12 }, (_, i) => i + 1),
    weekly = own.filter((l) => l.cadence === 'weekly'),
    saving = own.reduce((n, l) => n + lineSaving(l), 0);
  const expenseCategories = categories.filter(
    (c) => c.kind === 'expense' && (c.active || c.id === draft?.categoryId),
  );
  const edit = (l: BudgetLine) => {
    setError('');
    setDraft({
      id: l.id,
      label: l.label,
      categoryId: l.category_id,
      subcategoryId: l.subcategory_id || '',
      amount: String(l.amount_cents / 100),
      cadence: l.cadence,
      start: l.start_month,
      end: l.end_month,
      target: l.target_cents === null ? '' : String(l.target_cents / 100),
      origin: l.origin,
      note: l.note,
    });
  };
  async function save(event: FormEvent) {
    event.preventDefault();
    if (!draft) return;
    const amount = parseEuroCents(draft.amount),
      target = draft.target.trim() === '' ? null : parseEuroCents(draft.target);
    if (
      !draft.label.trim() ||
      !draft.categoryId ||
      amount === null ||
      (draft.target.trim() !== '' && target === null)
    ) {
      setError('Renseignez un nom, une catégorie et des montants valides.');
      return;
    }
    setBusy(true);
    setError('');
    const payload = {
      household_id: householdId,
      year,
      category_id: draft.categoryId,
      subcategory_id: draft.subcategoryId || null,
      label: draft.label.trim(),
      amount_cents: amount,
      cadence: draft.cadence,
      start_month: draft.start,
      end_month: draft.cadence === 'once' ? draft.start : Math.max(draft.start, draft.end),
      target_cents: target,
      origin: draft.origin,
      note: draft.note.trim(),
    };
    const { error: failure } = draft.id
      ? await supabase
          .from('household_budget_lines')
          .update(payload)
          .eq('id', draft.id)
          .eq('household_id', householdId)
      : await supabase.from('household_budget_lines').insert(payload);
    if (failure) setError(errorMessage(failure));
    else {
      setDraft(null);
      setNotice('Poste enregistré.');
      await refresh();
    }
    setBusy(false);
  }
  async function remove(line: BudgetLine) {
    if (!window.confirm(translateDisplayed(`Supprimer le poste « ${line.label} » ?`))) return;
    setBusy(true);
    const { error: failure } = await supabase
      .from('household_budget_lines')
      .delete()
      .eq('id', line.id)
      .eq('household_id', householdId);
    if (failure) setError(errorMessage(failure));
    else {
      setNotice('Poste supprimé.');
      await refresh();
    }
    setBusy(false);
  }
  async function applyCeilings() {
    if (
      !window.confirm(
        translateDisplayed(
          `Remplacer les plafonds mensuels de ${year} par ce budget ? Les plafonds déjà saisis pour ces catégories seront écrasés.`,
        ),
      )
    )
      return;
    setBusy(true);
    setError('');
    const { error: failure } = await supabase.from('monthly_category_budgets').upsert(
      monthlyCeilings(own, year).map((r) => ({ ...r, household_id: householdId })),
      { onConflict: 'household_id,category_id,month' },
    );
    if (failure) setError(errorMessage(failure));
    else {
      setNotice('Plafonds mensuels mis à jour dans la page Budget.');
      await onChanged();
    }
    setBusy(false);
  }
  const signed = (n: number) => <td className={Math.round(n / 100) < 0 ? 'negative' : ''}>{money(n)}</td>;
  return (
    <div className="module-page annual-page">
      <ModuleHeader
        title="Budget annuel"
        actions={
          <>
            <label className="annual-year">
              <span className="sr-only">Année</span>
              <select value={year} onChange={(e) => setYear(Number(e.target.value))}>
                {[...new Set([firstYear - 1, firstYear, firstYear + 1, ...lines.map((l) => l.year)])]
                  .sort()
                  .map((y) => (
                    <option key={y} value={y}>
                      {y}
                    </option>
                  ))}
              </select>
            </label>
            <button className="secondary" disabled={busy || !own.length} onClick={() => void applyCeilings()}>
              Appliquer aux plafonds
            </button>
            <button
              className="primary"
              onClick={() => {
                setError('');
                setDraft({ ...emptyDraft });
              }}
            >
              + Ajouter un poste
            </button>
          </>
        }
      />
      <MetricStrip
        items={[
          { label: 'Total prévu sur l’année', value: money(total) },
          { label: 'Prévu sur le mois', value: money(planned), hint: `${monthName(month)} ${year}` },
          {
            label: 'Dépensé sur le mois',
            value: money(real),
            hint: `${monthName(month)} ${year}`,
          },
          {
            label: 'Marge depuis janvier',
            value: money(margin),
            hint: 'Mois terminés. Tant qu’elle est positive, l’année tient.',
            tone: margin < 0 ? 'negative' : '',
          },
        ]}
      />
      {error && !draft && (
        <div className="error" role="alert">
          {displayText(error)}
        </div>
      )}
      {notice && (
        <div className="notice" role="status">
          {displayText(notice)}
        </div>
      )}
      <div className="module-section-heading">
        <ModuleTabs<View>
          items={[
            { id: 'month', label: 'Prévu et réel' },
            { id: 'year', label: 'Mois par mois' },
            { id: 'lines', label: 'Postes' },
            { id: 'savings', label: 'Économies' },
          ]}
          value={view}
          onChange={setView}
        />
        {view === 'month' && (
          <label className="annual-month">
            <span className="sr-only">Mois</span>
            <select value={month} onChange={(e) => setMonth(Number(e.target.value))}>
              {months.map((m) => (
                <option key={m} value={m}>
                  {monthName(m)}
                </option>
              ))}
            </select>
          </label>
        )}
      </div>
      <div className="card data-panel">
        {loading ? (
          <p role="status">Chargement du budget…</p>
        ) : !own.length && view !== 'month' ? (
          <p>Ajoutez un premier poste pour préparer cette année.</p>
        ) : (
          <div className="module-table-scroll">
            {view === 'month' && (
              <table className="module-table">
                <thead>
                  <tr>
                    {['Catégorie', 'Prévu', 'Dépensé', 'Reste', 'Marge depuis janvier'].map((h) => (
                      <th key={h} scope="col">
                        {h}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {rows.length === 0 ? (
                    <tr>
                      <td colSpan={5}>Aucune dépense ni plafond ce mois-ci.</td>
                    </tr>
                  ) : (
                    rows.flatMap((r) => [
                      <tr key={r.categoryId}>
                        <th scope="row">{categoryName(r.categoryId)}</th>
                        <td>{money(r.planned)}</td>
                        <td>{money(r.real)}</td>
                        {signed(r.planned - r.real)}
                        {signed(r.plannedToDate - r.realToDate)}
                      </tr>,
                      ...r.lines
                        .filter((l) => l.planned > 0 || l.real)
                        .map((l) => (
                          <tr key={l.line.id} className="annual-line">
                            <th scope="row">{displayText(l.line.label)}</th>
                            <td>{money(l.planned)}</td>
                            <td>{l.real === null ? '—' : money(l.real)}</td>
                            <td>{l.real === null ? '—' : money(l.planned - l.real)}</td>
                            <td />
                          </tr>
                        )),
                    ])
                  )}
                </tbody>
              </table>
            )}
            {view === 'year' && (
              <table className="module-table">
                <thead>
                  <tr>
                    <th scope="col">Poste</th>
                    <th scope="col">Total</th>
                    {months.map((m) => (
                      <th key={m} scope="col">
                        {monthName(m, 'short')}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {own.map((l) => (
                    <tr key={l.id}>
                      <th scope="row">{displayText(l.label)}</th>
                      <td>
                        <b>{money(lineYear(l))}</b>
                      </td>
                      {months.map((m) => (
                        <td key={m}>{lineMonth(l, m) ? money(lineMonth(l, m)) : '—'}</td>
                      ))}
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr>
                    <th scope="row">Total</th>
                    <td>
                      <b>{money(total)}</b>
                    </td>
                    {months.map((m) => (
                      <td key={m}>
                        <b>{money(own.reduce((n, l) => n + lineMonth(l, m), 0))}</b>
                      </td>
                    ))}
                  </tr>
                </tfoot>
              </table>
            )}
            {view === 'lines' && (
              <table className="module-table">
                <thead>
                  <tr>
                    {['Poste', 'Catégorie', 'Montant', 'Fréquence', 'Période', 'Origine', 'Remarque'].map(
                      (h) => (
                        <th key={h} scope="col">
                          {h}
                        </th>
                      ),
                    )}
                    <th scope="col">
                      <span className="sr-only">Actions</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {own.map((l) => (
                    <tr key={l.id}>
                      <th scope="row">{displayText(l.label)}</th>
                      <td>
                        {categoryName(l.category_id)}
                        {l.subcategory_id && (
                          <small>
                            {' '}
                            › {displayText(subcategories.find((s) => s.id === l.subcategory_id)?.name)}
                          </small>
                        )}
                      </td>
                      <td>{exact(l.amount_cents)}</td>
                      <td>{cadences[l.cadence]}</td>
                      <td>
                        {l.start_month === l.end_month
                          ? monthName(l.start_month)
                          : `${monthName(l.start_month, 'short')} – ${monthName(l.end_month, 'short')}`}
                      </td>
                      <td>
                        <span className={'flow-tag' + (l.origin === 'todo' ? ' flow-review' : '')}>
                          {origins[l.origin]}
                        </span>
                      </td>
                      <td className="annual-note">{l.note}</td>
                      <td className="annual-actions">
                        <button
                          type="button"
                          className="icon-action"
                          aria-label={displayText('Modifier ' + l.label)}
                          disabled={busy}
                          onClick={() => edit(l)}
                        >
                          <Pencil size={15} />
                        </button>
                        <button
                          type="button"
                          className="icon-action"
                          aria-label={displayText('Supprimer ' + l.label)}
                          disabled={busy}
                          onClick={() => void remove(l)}
                        >
                          <Trash2 size={15} />
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
            {view === 'savings' &&
              (own.some((l) => l.target_cents !== null) ? (
                <table className="module-table">
                  <thead>
                    <tr>
                      {['Poste', 'Montant actuel', 'Cible', 'Économie sur l’année'].map((h) => (
                        <th key={h} scope="col">
                          {h}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {own
                      .filter((l) => l.target_cents !== null)
                      .sort((a, b) => lineSaving(b) - lineSaving(a))
                      .map((l) => (
                        <tr key={l.id}>
                          <th scope="row">{displayText(l.label)}</th>
                          <td>{exact(l.amount_cents)}</td>
                          <td>{exact(l.target_cents!)}</td>
                          <td>{money(lineSaving(l))}</td>
                        </tr>
                      ))}
                  </tbody>
                  <tfoot>
                    <tr>
                      <th scope="row">Total</th>
                      <td />
                      <td />
                      <td>
                        <b>{money(saving)}</b>
                      </td>
                    </tr>
                  </tfoot>
                </table>
              ) : (
                <p>Indiquez une cible sur un poste pour mesurer l’économie possible.</p>
              ))}
          </div>
        )}
      </div>
      {view === 'month' &&
        weekly.map((line) => (
          <section className="card data-panel" key={line.id}>
            <h2>
              {displayText(line.label)} <small>semaine par semaine</small>
            </h2>
            <div className="module-table-scroll">
              <table className="module-table">
                <thead>
                  <tr>
                    {['Semaine', 'Plafond', 'Dépensé', 'Reste', 'Reste cumulé'].map((h) => (
                      <th key={h} scope="col">
                        {h}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {weeksOfMonth(line, entries, year, month, today).map((w) => (
                    <tr key={w.from}>
                      <th scope="row">
                        {shortDate(w.from)} – {shortDate(w.to)}
                      </th>
                      <td>{money(w.limit)}</td>
                      <td>{money(w.spent)}</td>
                      {signed(w.limit - w.spent)}
                      {w.from > today ? <td>—</td> : signed(w.cumulative)}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        ))}
      {draft && (
        <ModuleDrawer
          title={draft.id ? 'Modifier le poste' : 'Ajouter un poste'}
          onClose={() => setDraft(null)}
        >
          <form className="entry-form" onSubmit={(e) => void save(e)}>
            {error && (
              <div className="error" role="alert">
                {displayText(error)}
              </div>
            )}
            <label>
              Nom du poste
              <input
                data-autofocus
                required
                maxLength={80}
                value={draft.label}
                onChange={(e) => setDraft({ ...draft, label: e.target.value })}
              />
            </label>
            <div className="formgrid">
              <label>
                Catégorie
                <select
                  required
                  value={draft.categoryId}
                  onChange={(e) => setDraft({ ...draft, categoryId: e.target.value, subcategoryId: '' })}
                >
                  <option value="">Choisir</option>
                  {expenseCategories.map((c) => (
                    <option key={c.id} value={c.id}>
                      {displayText(c.name)}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Sous-catégorie
                <select
                  value={draft.subcategoryId}
                  onChange={(e) => setDraft({ ...draft, subcategoryId: e.target.value })}
                >
                  <option value="">Aucune</option>
                  {subcategories
                    .filter(
                      (s) => s.category_id === draft.categoryId && (s.active || s.id === draft.subcategoryId),
                    )
                    .map((s) => (
                      <option key={s.id} value={s.id}>
                        {displayText(s.name)}
                      </option>
                    ))}
                </select>
              </label>
              <label>
                Montant (€)
                <input
                  required
                  inputMode="decimal"
                  value={draft.amount}
                  onChange={(e) => setDraft({ ...draft, amount: e.target.value })}
                />
              </label>
              <label>
                Fréquence
                <select
                  value={draft.cadence}
                  onChange={(e) => setDraft({ ...draft, cadence: e.target.value as Cadence })}
                >
                  {Object.entries(cadences).map(([v, l]) => (
                    <option key={v} value={v}>
                      {l}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                {draft.cadence === 'once' ? 'Mois' : 'Premier mois'}
                <select
                  value={draft.start}
                  onChange={(e) => setDraft({ ...draft, start: Number(e.target.value) })}
                >
                  {months.map((m) => (
                    <option key={m} value={m}>
                      {monthName(m)}
                    </option>
                  ))}
                </select>
              </label>
              {draft.cadence !== 'once' && (
                <label>
                  Dernier mois
                  <select
                    value={Math.max(draft.start, draft.end)}
                    onChange={(e) => setDraft({ ...draft, end: Number(e.target.value) })}
                  >
                    {months
                      .filter((m) => m >= draft.start)
                      .map((m) => (
                        <option key={m} value={m}>
                          {monthName(m)}
                        </option>
                      ))}
                  </select>
                </label>
              )}
              <label>
                Cible d’économie (€)
                <input
                  inputMode="decimal"
                  value={draft.target}
                  onChange={(e) => setDraft({ ...draft, target: e.target.value })}
                />
              </label>
              <label>
                Origine
                <select
                  value={draft.origin}
                  onChange={(e) => setDraft({ ...draft, origin: e.target.value as LineOrigin })}
                >
                  {Object.entries(origins).map(([v, l]) => (
                    <option key={v} value={v}>
                      {l}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            <label>
              Remarque
              <input
                maxLength={300}
                value={draft.note}
                onChange={(e) => setDraft({ ...draft, note: e.target.value })}
              />
            </label>
            <button className="primary wide" disabled={busy}>
              {busy ? 'Enregistrement…' : 'Enregistrer'}
            </button>
          </form>
        </ModuleDrawer>
      )}
    </div>
  );
}
