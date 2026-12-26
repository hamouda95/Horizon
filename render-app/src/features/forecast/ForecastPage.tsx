import { errorMessage } from '../../lib/errors';
import { Fragment, useEffect, useMemo, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { ChevronRight, Pencil } from 'lucide-react';
import { supabase } from '../../lib/client';
import { appCurrency } from '../../lib/currency';
import { appLocale } from '../../lib/locale';
import { localToday } from '../../lib/dates';
import { parseEuroCents } from '../../lib/money';
import { shiftMonth } from '../../lib/period';
import { displayText, plural } from '../../lib/text';
import { ModuleHeader, MetricStrip, ModuleDrawer } from '../../components/ModuleUI';
import type { Entry } from '../../hooks/household-data';
import type { BudgetLine } from '../annual/annual-budget';
import PersonSwitch from '../../components/PersonSwitch';
import { lastStatements, moneyOwner } from '../../lib/person-view';
import type { FilterAccount } from '../../lib/entry-filters';
import {
  detections,
  fixedItems,
  forecastMonths,
  settledIds,
  splitStopped,
  typedTwin,
  usualSpending,
  type FixedItem,
  type ForecastItem,
} from './forecast';

// Page « Prévisions » : revenus et dépenses fixes à venir, à confirmer ou à corriger, et reste estimé par mois.

const money = (n: number) =>
  new Intl.NumberFormat(appLocale(), {
    style: 'currency',
    currency: appCurrency(),
    maximumFractionDigits: 0,
  }).format(Math.round(n / 100) || 0);
const exact = (n: number) =>
  new Intl.NumberFormat(appLocale(), { style: 'currency', currency: appCurrency() }).format(n / 100);
const monthLabel = (m: string) =>
  new Date(m + '-01T12:00:00').toLocaleDateString(appLocale(), { month: 'long', year: 'numeric' });
type Draft = {
  personId: string | null;
  betweenMembers: boolean;
  id: string;
  matchKey: string | null;
  kind: 'income' | 'expense';
  label: string;
  categoryId: string;
  amount: string;
  cadence: 'monthly' | 'yearly';
  start: string;
  end: string;
};

export default function ForecastPage({
  householdId,
  entries,
  categories,
  people,
  holders,
  person,
  setPerson,
  accountOf,
  refreshVersion,
}: {
  householdId: string;
  entries: Entry[];
  categories: { id: string; name: string; kind: string; active: boolean }[];
  people: { id: string; name: string }[];
  holders: { id: string; name: string }[];
  person: string;
  setPerson: (id: string) => void;
  accountOf: (entry: Entry) => FilterAccount | undefined;
  refreshVersion: number;
}) {
  const today = localToday(),
    current = today.slice(0, 7),
    first = shiftMonth(current, 1);
  const [items, setItems] = useState<ForecastItem[]>([]),
    [lines, setLines] = useState<BudgetLine[]>([]),
    [count, setCount] = useState(6),
    [open, setOpen] = useState(''),
    [loading, setLoading] = useState(true),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    [draft, setDraft] = useState<Draft | null>(null);
  const sequence = useRef(0);
  async function refresh() {
    const version = ++sequence.current;
    const [saved, plan] = await Promise.all([
      supabase
        .from('household_forecast_items')
        .select(
          'id,kind,label,category_id,amount_cents,cadence,start_month,end_month,match_key,status,person_id,between_members',
        )
        .eq('household_id', householdId)
        .order('id')
        .limit(500),
      supabase
        .from('household_budget_lines')
        .select('*')
        .eq('household_id', householdId)
        .order('id')
        .limit(1000),
    ]);
    if (version !== sequence.current) return;
    const failure = saved.error || plan.error;
    if (failure) setError(errorMessage(failure));
    else {
      setItems((saved.data || []) as ForecastItem[]);
      setLines((plan.data || []) as BudgetLine[]);
      setError('');
    }
    setLoading(false);
  }
  useEffect(() => {
    void refresh();
    return () => {
      sequence.current++;
    };
  }, [householdId, refreshVersion]);
  const ownerOf = useMemo(() => (e: Entry) => moneyOwner(e, accountOf(e)), [accountOf]);
  const detected = useMemo(
    () => detections(entries, (e) => accountOf(e)?.id, ownerOf, people, today, true),
    [entries, accountOf, ownerOf, people, today],
  );
  const own = useMemo(
    () => (person ? entries.filter((e) => ownerOf(e) === person) : entries),
    [entries, ownerOf, person],
  );
  const { fixed, pending } = useMemo(
    () => fixedItems(items, detected, first, person),
    [items, detected, first, person],
  );
  const months = useMemo(
    () =>
      // The annual budget is the household's: a personal view relies on the person's own spending.
      forecastMonths(
        fixed,
        person ? [] : lines,
        usualSpending(own, current, fixed, settledIds(detected, person)),
        first,
        count,
      ),
    [fixed, lines, own, detected, person, current, first, count],
  );
  // A statement left behind hides recent income and spending: say which accounts are late.
  const late = lastStatements(entries, accountOf)
    .filter(
      (s) => (!person || s.personId === person) && s.date < shiftMonth(current, -1) + '-' + today.slice(8),
    )
    .map((s) => `${displayText(s.name)} (${new Date(s.date + 'T12:00:00').toLocaleDateString(appLocale())})`);
  // Said out loud: a rent that stops leaves the forecast, and its replacement may not be known yet.
  const stopped = detected.filter(
    (d) =>
      d.ended &&
      d.kind === 'expense' &&
      d.cadence === 'monthly' &&
      d.months >= 3 &&
      (person ? d.personId === person : !d.betweenMembers),
  );
  const { kept, gone } = splitStopped(stopped, detected, items, first),
    // Old news after three months, whereas a confirmed one is a wrong figure for as long as it counts.
    recentlyGone = gone.filter((d) => d.lastDate >= shiftMonth(current, -3)),
    names = (rows: typeof stopped) =>
      rows.map((d) => `${displayText(d.label)} (${exact(d.amount)})`).join(', ');
  const categoryName = (id: string | null) => displayText(categories.find((c) => c.id === id)?.name || '');
  const average = (key: 'income' | 'fixed' | 'result') =>
    months.length ? months.reduce((n, m) => n + m[key], 0) / months.length : 0;
  const ignored = items.filter(
    (i) => i.status === 'ignored' && (person ? i.person_id === person : !i.between_members),
  );
  async function write(action: PromiseLike<{ error: { message: string } | null }>) {
    setBusy(true);
    setError('');
    const { error: failure } = await action;
    if (failure) setError(errorMessage(failure));
    else await refresh();
    setBusy(false);
    return !failure;
  }
  const row = (i: FixedItem, status: 'active' | 'ignored') => ({
    household_id: householdId,
    kind: i.kind,
    label: displayText(i.label).slice(0, 80),
    category_id: i.categoryId,
    amount_cents: i.amount,
    cadence: i.cadence,
    start_month: i.start + '-01',
    match_key: i.matchKey,
    status,
    person_id: i.personId,
    between_members: i.betweenMembers,
  });
  const keep = (i: FixedItem) =>
    void write(supabase.from('household_forecast_items').insert(row(i, 'active')));
  // A detected item is remembered as ignored so it does not come back; one added by hand is simply removed.
  const discard = (i: FixedItem) =>
    void write(
      i.source === 'detected'
        ? supabase.from('household_forecast_items').insert(row(i, 'ignored'))
        : i.matchKey
          ? supabase
              .from('household_forecast_items')
              .update({ status: 'ignored' })
              .eq('id', i.id)
              .eq('household_id', householdId)
          : supabase.from('household_forecast_items').delete().eq('id', i.id).eq('household_id', householdId),
    );
  const edit = (i: FixedItem) => {
    setError('');
    setDraft({
      personId: i.personId,
      betweenMembers: i.betweenMembers,
      id: i.source === 'saved' ? i.id : '',
      matchKey: i.matchKey,
      kind: i.kind,
      label: displayText(i.label),
      categoryId: i.categoryId || '',
      amount: String(i.amount / 100),
      cadence: i.cadence,
      start: i.start,
      end: i.end || '',
    });
  };
  async function save(event: FormEvent) {
    event.preventDefault();
    if (!draft) return;
    const amount = parseEuroCents(draft.amount);
    if (!draft.label.trim() || !amount || !draft.start || (draft.end && draft.end < draft.start)) {
      setError('Renseignez un nom, un montant et des mois valides.');
      return;
    }
    const payload = {
      household_id: householdId,
      kind: draft.kind,
      label: draft.label.trim(),
      category_id: draft.categoryId || null,
      amount_cents: amount,
      cadence: draft.cadence,
      start_month: draft.start + '-01',
      end_month: draft.end ? draft.end + '-01' : null,
      match_key: draft.matchKey,
      status: 'active',
      person_id: draft.personId,
      between_members: draft.betweenMembers,
    };
    if (
      await write(
        draft.id
          ? supabase
              .from('household_forecast_items')
              .update(payload)
              .eq('id', draft.id)
              .eq('household_id', householdId)
          : supabase.from('household_forecast_items').insert(payload),
      )
    )
      setDraft(null);
  }
  const list = (kind: 'income' | 'expense', title: string) => {
    const rows = fixed.filter((i) => i.kind === kind).sort((a, b) => b.amount - a.amount);
    return (
      <section className="card forecast-list">
        <div className="module-section-heading">
          <h2>{title}</h2>
          <b>
            {exact(rows.filter((i) => i.cadence === 'monthly').reduce((n, i) => n + i.amount, 0))}{' '}
            <small>Par mois</small>
          </b>
        </div>
        {rows.length === 0 ? (
          <p>Aucune opération régulière trouvée.</p>
        ) : (
          <ul>
            {rows.map((i) => (
              <li key={i.id}>
                <span className="month-label">
                  <b>{displayText(i.label)}</b>
                  <small>
                    {[
                      i.betweenMembers ? 'Virement entre membres' : categoryName(i.categoryId),
                      i.cadence === 'yearly' ? 'Une fois par an' : '',
                      i.start > first ? 'À partir de ' + monthLabel(i.start) : '',
                      i.end ? 'Jusqu’à ' + monthLabel(i.end) : '',
                      typedTwin(i, fixed)
                        ? `Même opération que « ${displayText(typedTwin(i, fixed)!.label)} » ? Retirez l’une des deux`
                        : '',
                    ]
                      .filter(Boolean)
                      .map((t, n) => (
                        <Fragment key={t}>
                          {n > 0 && ' · '}
                          <span>{t}</span>
                        </Fragment>
                      ))}
                  </small>
                </span>
                <span className="flow-tag">
                  {i.source === 'saved'
                    ? 'Confirmé'
                    : plural(i.months || 0, 'mois constaté', 'mois constatés')}
                </span>
                <strong>{exact(i.amount)}</strong>
                <button
                  type="button"
                  className="icon-action"
                  disabled={busy}
                  aria-label={displayText('Modifier ' + i.label)}
                  onClick={() => edit(i)}
                >
                  <Pencil size={15} />
                </button>
                <button type="button" className="textbtn" disabled={busy} onClick={() => discard(i)}>
                  Retirer
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>
    );
  };
  return (
    <div className="module-page forecast-page">
      <ModuleHeader
        title="Prévisions"
        actions={
          <>
            <PersonSwitch people={holders} value={person} onChange={setPerson} />
            <label className="annual-month">
              <span className="sr-only">Période</span>
              <select value={count} onChange={(e) => setCount(Number(e.target.value))}>
                {[3, 6, 12].map((n) => (
                  <option key={n} value={n}>
                    {plural(n, 'mois à venir', 'mois à venir')}
                  </option>
                ))}
              </select>
            </label>
            <button
              className="primary"
              onClick={() => {
                setError('');
                setDraft({
                  personId: person || null,
                  betweenMembers: false,
                  id: '',
                  matchKey: null,
                  kind: 'expense',
                  label: '',
                  categoryId: '',
                  amount: '',
                  cadence: 'monthly',
                  start: first,
                  end: '',
                });
              }}
            >
              + Ajouter une prévision
            </button>
          </>
        }
      />
      {error && !draft && (
        <div className="error" role="alert">
          {displayText(error)}
        </div>
      )}
      {loading ? (
        <div className="card" role="status">
          Chargement de la page…
        </div>
      ) : (
        <>
          <MetricStrip
            items={[
              { label: 'Revenus fixes par mois', value: money(average('income')) },
              { label: 'Dépenses fixes par mois', value: money(average('fixed')) },
              {
                label: 'Reste moyen par mois',
                value: money(average('result')),
                tone: average('result') < 0 ? 'negative' : '',
              },
              {
                label: 'Cumul sur la période',
                value: money(months[months.length - 1].cumulative),
                tone: months[months.length - 1].cumulative < 0 ? 'negative' : '',
              },
            ]}
          />
          {late.length > 0 && (
            <div className="review-hint" role="note">
              <div>
                <b>Relevés à mettre à jour</b>
                <small>
                  <span>Les prévisions s’appuient sur des relevés anciens :</span> {late.join(', ')}
                </small>
              </div>
            </div>
          )}
          {kept.length > 0 && (
            <div className="review-hint" role="note">
              <div>
                <b>Toujours comptées, mais absentes de vos relevés</b>
                <small>
                  <span>Vous les aviez confirmées : retirez-les, ou indiquez leur dernier mois.</span>{' '}
                  {names(kept)}
                </small>
              </div>
            </div>
          )}
          {recentlyGone.length > 0 && (
            <div className="review-hint" role="note">
              <div>
                <b>Dépenses arrêtées récemment</b>
                <small>
                  <span>Elles ne comptent plus dans les prévisions :</span> {names(recentlyGone)}
                </small>
              </div>
            </div>
          )}
          {pending.length > 0 && (
            <section className="card forecast-list">
              <div className="module-section-heading">
                <h2>À confirmer</h2>
                <small>Vus récemment, mais pas encore comptés</small>
              </div>
              <ul>
                {pending.map((i) => (
                  <li key={i.id}>
                    <span className="month-label">
                      <b>{displayText(i.label)}</b>
                      <small>
                        {i.betweenMembers ? <span>Virement entre membres</span> : categoryName(i.categoryId)}
                        {' · '}
                        <span>{i.kind === 'income' ? 'Entrée d’argent' : 'Sortie d’argent'}</span>
                      </small>
                    </span>
                    <span className="flow-tag">
                      {i.cadence === 'yearly'
                        ? 'Une fois par an'
                        : plural(i.months || 0, 'mois constaté', 'mois constatés')}
                    </span>
                    <strong>{exact(i.amount)}</strong>
                    <button type="button" className="primary" disabled={busy} onClick={() => keep(i)}>
                      Ajouter
                    </button>
                    <button type="button" className="textbtn" disabled={busy} onClick={() => discard(i)}>
                      Ignorer
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          )}
          <div className="card data-panel">
            <div className="module-table-scroll">
              <table className="module-table">
                <thead>
                  <tr>
                    {['Mois', 'Revenus fixes', 'Dépenses fixes', 'Dépenses variables', 'Reste', 'Cumul'].map(
                      (h) => (
                        <th key={h} scope="col">
                          {h}
                        </th>
                      ),
                    )}
                  </tr>
                </thead>
                <tbody>
                  {months.map((m) => (
                    <Fragment key={m.month}>
                      <tr>
                        <th scope="row">
                          <button
                            type="button"
                            className="forecast-month"
                            aria-expanded={open === m.month}
                            onClick={() => setOpen(open === m.month ? '' : m.month)}
                          >
                            <ChevronRight size={15} className="month-chevron" aria-hidden />
                            <span>{monthLabel(m.month)}</span>
                          </button>
                        </th>
                        <td>{money(m.income)}</td>
                        <td>{money(m.fixed)}</td>
                        <td>{money(m.variable)}</td>
                        <td className={m.result < 0 ? 'negative' : ''}>
                          <b>{money(m.result)}</b>
                        </td>
                        <td className={m.cumulative < 0 ? 'negative' : ''}>{money(m.cumulative)}</td>
                      </tr>
                      {open === m.month && (
                        <tr className="forecast-detail">
                          <td colSpan={6}>
                            <ul>
                              {[...m.items]
                                .sort((a, b) =>
                                  a.kind === b.kind ? b.amount - a.amount : a.kind === 'income' ? -1 : 1,
                                )
                                .map((i) => (
                                  <li key={i.id}>
                                    <span>{displayText(i.label)}</span>
                                    <span>
                                      {i.kind === 'income' ? '+' : '−'}
                                      {exact(i.amount)}
                                    </span>
                                  </li>
                                ))}
                              <li>
                                <span>
                                  {m.basis === 'budget'
                                    ? 'Dépenses variables, d’après le budget annuel'
                                    : m.basis === 'history'
                                      ? 'Dépenses variables, d’après vos trois derniers mois'
                                      : 'Dépenses variables non estimées'}
                                </span>
                                <span>−{exact(m.variable)}</span>
                              </li>
                            </ul>
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
          <div className="forecast-columns">
            {list('income', 'Revenus fixes')}
            {list('expense', 'Dépenses fixes')}
          </div>
          {ignored.length > 0 && (
            <details className="calculation-note">
              <summary>Prévisions retirées</summary>
              <ul className="forecast-ignored">
                {ignored.map((i) => (
                  <li key={i.id}>
                    <span>
                      {displayText(i.label)} · {exact(i.amount_cents)}
                    </span>
                    <button
                      type="button"
                      className="textbtn"
                      disabled={busy}
                      onClick={() =>
                        void write(
                          supabase
                            .from('household_forecast_items')
                            .delete()
                            .eq('id', i.id)
                            .eq('household_id', householdId),
                        )
                      }
                    >
                      Rétablir
                    </button>
                  </li>
                ))}
              </ul>
            </details>
          )}
          <p className="field-help">
            Estimation d’après vos relevés et votre budget annuel. Un salaire versé en fin de mois compte pour
            le mois suivant.
          </p>
        </>
      )}
      {draft && (
        <ModuleDrawer
          title={draft.id || draft.matchKey ? 'Modifier la prévision' : 'Ajouter une prévision'}
          onClose={() => setDraft(null)}
        >
          <form className="entry-form projection-form" onSubmit={(e) => void save(e)}>
            {error && (
              <div className="error" role="alert">
                {displayText(error)}
              </div>
            )}
            <div className="switch">
              <button
                type="button"
                className={draft.kind === 'expense' ? 'selected' : ''}
                onClick={() =>
                  setDraft({
                    ...draft,
                    kind: 'expense',
                    categoryId: draft.kind === 'expense' ? draft.categoryId : '',
                  })
                }
              >
                Sortie d’argent
              </button>
              <button
                type="button"
                className={draft.kind === 'income' ? 'selected' : ''}
                onClick={() =>
                  setDraft({
                    ...draft,
                    kind: 'income',
                    categoryId: draft.kind === 'income' ? draft.categoryId : '',
                  })
                }
              >
                Entrée d’argent
              </button>
            </div>
            <label>
              Nom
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
                Montant (€)
                <input
                  required
                  inputMode="decimal"
                  value={draft.amount}
                  onChange={(e) => setDraft({ ...draft, amount: e.target.value })}
                />
              </label>
              <label>
                Catégorie
                <select
                  value={draft.categoryId}
                  onChange={(e) => setDraft({ ...draft, categoryId: e.target.value })}
                >
                  <option value="">Aucune</option>
                  {categories
                    .filter((c) => c.kind === draft.kind && (c.active || c.id === draft.categoryId))
                    .map((c) => (
                      <option key={c.id} value={c.id}>
                        {displayText(c.name)}
                      </option>
                    ))}
                </select>
              </label>
              <label>
                Fréquence
                <select
                  value={draft.cadence}
                  onChange={(e) => setDraft({ ...draft, cadence: e.target.value as Draft['cadence'] })}
                >
                  <option value="monthly">Par mois</option>
                  <option value="yearly">Une fois par an</option>
                </select>
              </label>
              <label>
                Premier mois
                <input
                  type="month"
                  required
                  value={draft.start}
                  onChange={(e) => setDraft({ ...draft, start: e.target.value })}
                />
              </label>
              <label>
                Dernier mois (facultatif)
                <input
                  type="month"
                  value={draft.end}
                  onChange={(e) => setDraft({ ...draft, end: e.target.value })}
                />
              </label>
            </div>
            <button className="primary wide" disabled={busy}>
              {busy ? 'Enregistrement…' : 'Enregistrer'}
            </button>
          </form>
        </ModuleDrawer>
      )}
    </div>
  );
}
