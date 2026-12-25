import { useEffect, useMemo, useState } from 'react';
import type { Dispatch, ReactNode, SetStateAction } from 'react';
import { ChevronRight, Repeat } from 'lucide-react';
import { supabase } from '../../lib/client';
import type { Entry } from '../../hooks/household-data';
import type { CategoryBudget } from '../budget/recurring-budgets';
import { detections } from '../forecast/forecast';
import { appCurrency } from '../../lib/currency';
import { appLocale } from '../../lib/locale';
import { budgetMonth } from '../../lib/period';
import { localToday } from '../../lib/dates';
import { displayText, plural } from '../../lib/text';
import { ModuleHeader } from '../../components/ModuleUI';
import PeriodControl from '../../components/PeriodControl';
import PersonSwitch from '../../components/PersonSwitch';
import { lastStatements, memberTransfers, moneyOwner } from '../../lib/person-view';
import type { FilterAccount } from '../../lib/entry-filters';
import { fixedExpenses, shortLabel, stillExpected } from './fixed';
import { monthTree, signed, type GroupKey, type MonthCategory } from './month-tree';

const format = (n: number, digits: number) =>
  new Intl.NumberFormat(appLocale(), {
    style: 'currency',
    currency: appCurrency(),
    maximumFractionDigits: digits,
    minimumFractionDigits: digits,
  }).format(n / 100);
const money = (n: number) => format(n, 2),
  round = (n: number) => format(Math.round(n / 100) * 100 || 0, 0);
const others: [GroupKey, string, string][] = [
  ['refunds', 'Remboursements', ''],
  ['savings', 'Épargne et placements', ''],
  ['loans', 'Prêts et créances', ''],
  ['review', 'À vérifier', 'Hors du reste tant que leur nature n’est pas confirmée'],
  ['transfers', 'Virements entre vos comptes', 'Ni dépense, ni revenu'],
  ['planned', 'À venir', 'Pas encore réalisées'],
];

export default function MonthPage({
  householdId,
  entries,
  month,
  setMonth,
  budgets,
  people,
  holders,
  person,
  setPerson,
  accountOf,
  onEdit,
  onChanged,
}: {
  householdId: string;
  entries: Entry[];
  month: string;
  setMonth: Dispatch<SetStateAction<string>>;
  budgets: CategoryBudget[];
  people: { id: string; name: string }[];
  holders: { id: string; name: string }[];
  person: string;
  setPerson: (id: string) => void;
  accountOf: (entry: Entry) => FilterAccount | undefined;
  onEdit: (entry: Entry) => void;
  onChanged: () => Promise<unknown>;
}) {
  const today = localToday(),
    [open, setOpen] = useState(''),
    [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  useEffect(() => setOpen(''), [month, person]);
  const ownerOf = useMemo(() => (e: Entry) => moneyOwner(e, accountOf(e)), [accountOf]);
  const own = useMemo(
    () => (person ? entries.filter((e) => ownerOf(e) === person) : entries),
    [entries, ownerOf, person],
  );
  const between = useMemo(
    () => (person ? memberTransfers(entries, ownerOf, people) : undefined),
    [entries, ownerOf, people, person],
  );
  const detected = useMemo(
    () =>
      detections(entries, (e) => accountOf(e)?.id, ownerOf, people, today).filter(
        (d) => person || !d.betweenMembers,
      ),
    [entries, accountOf, ownerOf, people, person, today],
  );
  const fixed = useMemo(() => fixedExpenses(entries, detected, between), [entries, detected, between]);
  const { groups, result } = useMemo(
    () => monthTree(own, month, today, (id) => fixed.has(id), between),
    [own, month, today, fixed, between],
  );
  const paid = useMemo(
    () => monthTree(entries, month, today, (id) => fixed.has(id), between).groups.fixed.entries,
    [entries, month, today, fixed, between],
  );
  const mine = useMemo(() => new Set(own.map((e) => e.id)), [own]),
    accountName = (e: Entry) => {
      const a = accountOf(e);
      return a ? a.source_name || a.name : '';
    };
  const late =
    month <= today.slice(0, 7)
      ? lastStatements(entries, accountOf).filter(
          (s) => s.date.slice(0, 7) < month && (!person || s.personId === person),
        )
      : [];
  const shared = person ? entries.filter((e) => ownerOf(e) === null && budgetMonth(e) === month).length : 0,
    members = groups.members;
  const expected =
      month === today.slice(0, 7)
        ? stillExpected(
            detected.filter((d) => d.ids.some((id) => mine.has(id))),
            fixed,
            paid,
          )
        : [],
    income = groups.income.cents,
    fixedCents = 0 - groups.fixed.cents,
    daily = 0 - groups.daily.cents;
  const scale = Math.max(1, income, fixedCents + daily, Math.abs(members.cents)),
    other = others.filter(([key]) => groups[key].entries.length > 0);
  const day = (date: string) =>
    new Date(date + 'T12:00:00').toLocaleDateString(appLocale(), { day: 'numeric', month: 'short' });
  async function setFixed(entry: Entry, value: boolean) {
    setBusy(true);
    setError('');
    const { data, error: failure } = await supabase
      .from('entries')
      .update({ expense_type: value ? 'recurring' : 'one_off' })
      .eq('id', entry.id)
      .eq('household_id', householdId)
      .select('id')
      .maybeSingle();
    if (failure || !data)
      setError(failure?.message || 'Modification impossible : opération introuvable ou droits insuffisants.');
    else await onChanged();
    setBusy(false);
  }
  const ownerName = (id: string | null) => {
    const name = people.find((p) => p.id === id)?.name.split(' ')[0];
    return name ? ' · ' + displayText(name) : '';
  };
  const operation = (e: Entry) => {
    const canFix = e.kind === 'expense' && (e.flowType === 'standard' || between?.has(e.id)),
      isFixed = fixed.has(e.id);
    return (
      <li key={e.id} className="simple-row">
        <button type="button" className="simple-main" title={displayText(e.label)} onClick={() => onEdit(e)}>
          <span className="month-label">
            <b>{displayText(shortLabel(e.label))}</b>
            <small>
              {[day(e.date), displayText(e.subcategory || e.category), displayText(accountName(e))]
                .filter(Boolean)
                .map((t, i) => (
                  <span key={i}>
                    {i > 0 && ' · '}
                    <span>{t}</span>
                  </span>
                ))}
              {!e.bankTransactionId && (
                <>
                  {' '}
                  · <span>Saisie manuelle</span>
                </>
              )}
            </small>
          </span>
          <strong className={e.kind === 'income' ? 'positive' : ''}>
            {e.kind === 'income' ? '+' : ''}
            {money(e.kind === 'income' ? e.amount : Math.abs(signed(e)))}
          </strong>
        </button>
        {canFix && (
          <button
            type="button"
            className={'fix-toggle' + (isFixed ? ' is-fixed' : '')}
            disabled={busy}
            aria-pressed={isFixed}
            title={isFixed ? 'Dépense fixe : cliquer pour la retirer' : 'Marquer comme dépense fixe'}
            aria-label={isFixed ? 'Dépense fixe : cliquer pour la retirer' : 'Marquer comme dépense fixe'}
            onClick={() => void setFixed(e, !isFixed)}
          >
            <Repeat size={16} />
          </button>
        )}
      </li>
    );
  };
  const folded = (
    key: string,
    title: string,
    hint: ReactNode,
    cents: string,
    rows: Entry[],
    meter?: ReactNode,
  ) => (
    <li key={key}>
      <button
        type="button"
        className="simple-main simple-fold"
        aria-expanded={open === key}
        onClick={() => setOpen(open === key ? '' : key)}
      >
        <ChevronRight size={16} className="month-chevron" aria-hidden />
        <span className="month-label">
          <b>{title}</b>
          <small>{hint}</small>
          {meter}
        </span>
        <strong>{cents}</strong>
      </button>
      {open === key && <ul className="simple-nested">{rows.map(operation)}</ul>}
    </li>
  );
  const category = (c: MonthCategory<Entry>) => {
    // The ceiling covers the whole category, so its fixed part is taken off before comparing everyday spending.
    const cap = person
        ? undefined
        : budgets.find((b) => b.category_id === c.categoryId && b.month === month + '-01')?.amount_cents,
      fixedPart = -(groups.fixed.categories.find((f) => f.categoryId === c.categoryId)?.cents || 0),
      limit = cap === undefined ? null : Math.max(0, cap - fixedPart),
      spent = -c.cents,
      over = limit !== null && spent > limit;
    return folded(
      'daily/' + c.categoryId,
      displayText(c.label),
      limit === null ? (
        plural(c.entries.length, 'achat', 'achats')
      ) : over ? (
        <span className="simple-over">{`Budget dépassé de ${round(spent - limit)}`}</span>
      ) : (
        <span>{`Reste ${round(limit - spent)} sur ${round(limit)}`}</span>
      ),
      money(spent),
      c.entries,
      limit !== null && (
        <span className={'category-meter tone-' + (over ? 'red' : 'green')}>
          <i style={{ width: Math.min(100, limit ? (spent / limit) * 100 : 100) + '%' }} />
        </span>
      ),
    );
  };
  return (
    <div className="module-page simple-month">
      <ModuleHeader
        title="Mon mois"
        actions={
          <>
            <PersonSwitch people={holders} value={person} onChange={setPerson} />
            <PeriodControl month={month} setMonth={setMonth} />
          </>
        }
      />
      {error && (
        <div className="error" role="alert">
          {displayText(error)}
        </div>
      )}
      {late.length > 0 && (
        <div className="review-hint" role="note">
          <div>
            <b>Relevés à mettre à jour</b>
            <small>
              <span>Ce mois est incomplet tant que ces relevés manquent :</span>{' '}
              {late
                .map((s) => `${displayText(s.name)}${person ? '' : ownerName(s.personId)} (${day(s.date)})`)
                .join(', ')}
            </small>
          </div>
        </div>
      )}
      <section className="card simple-summary">
        <div className="simple-result">
          <span>{person ? 'Reste du mois' : 'Il vous reste'}</span>
          <strong className={result < 0 ? 'negative' : ''}>{round(result)}</strong>
        </div>
        <div className="simple-bars">
          {(
            [
              ['Revenus', income, 'income'],
              ['Dépenses fixes', fixedCents, 'fixed'],
              ['Dépenses du quotidien', daily, 'daily'],
              ...(members.entries.length
                ? [
                    [
                      members.cents < 0 ? 'Versé au foyer' : 'Reçu du foyer',
                      Math.abs(members.cents),
                      'members',
                    ],
                  ]
                : []),
            ] as [string, number, string][]
          ).map(([label, cents, tone]) => (
            <div key={tone}>
              <span>{label}</span>
              <i className={'bar-' + tone} style={{ width: Math.max(0, (cents / scale) * 100) + '%' }} />
              <b>{round(cents)}</b>
            </div>
          ))}
        </div>
      </section>
      <section className="card simple-card">
        <header>
          <h2>
            <Repeat size={18} aria-hidden /> <span>Dépenses fixes</span>
          </h2>
          <strong>{money(fixedCents)}</strong>
        </header>
        <p>Elles reviennent chaque mois.</p>
        {groups.fixed.entries.length === 0 && expected.length === 0 ? (
          <p className="module-empty">Aucune dépense fixe repérée ce mois-ci.</p>
        ) : (
          <ul>
            {[...groups.fixed.entries].sort((a, b) => b.amount - a.amount).map(operation)}
            {expected.map((d) => (
              <li key={d.key} className="simple-row simple-expected">
                <span className="simple-main">
                  <span className="month-label">
                    <b>{displayText(shortLabel(d.label))}</b>
                    <small>Pas encore vue ce mois-ci, non comptée</small>
                  </span>
                  <strong>≈ {money(d.amount)}</strong>
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>
      <section className="card simple-card">
        <header>
          <h2>
            <span>Dépenses du quotidien</span>
          </h2>
          <strong>{money(daily)}</strong>
        </header>
        <p>Celles sur lesquelles vous pouvez agir.</p>
        {groups.daily.categories.length === 0 ? (
          <p className="module-empty">Aucune dépense du quotidien ce mois-ci.</p>
        ) : (
          <ul>{groups.daily.categories.map(category)}</ul>
        )}
      </section>
      <section className="card simple-card">
        <header>
          <h2>
            <span>Revenus</span>
          </h2>
          <strong className="positive">{money(income)}</strong>
        </header>
        {groups.income.entries.length === 0 ? (
          <p className="module-empty">Aucun revenu compté ce mois-ci.</p>
        ) : (
          <ul>{groups.income.entries.map(operation)}</ul>
        )}
      </section>
      {members.entries.length > 0 && (
        <section className="card simple-card">
          <header>
            <h2>
              <span>Échanges avec le foyer</span>
            </h2>
            <strong className={members.cents > 0 ? 'positive' : ''}>
              {members.cents > 0 ? '+' : ''}
              {money(members.cents)}
            </strong>
          </header>
          <p>Virements entre membres : ils comptent ici, mais s’annulent dans la vue du foyer.</p>
          <ul>{members.entries.map(operation)}</ul>
        </section>
      )}
      {other.length > 0 && (
        <section className="card simple-card">
          <header>
            <h2>
              <span>Autres mouvements</span>
            </h2>
          </header>
          <ul>
            {other.map(([key, label, hint]) =>
              folded(
                key,
                label,
                <>
                  <span>{plural(groups[key].entries.length, 'opération', 'opérations')}</span>
                  {hint && (
                    <>
                      {' '}
                      · <span>{hint}</span>
                    </>
                  )}
                </>,
                (groups[key].cents > 0 ? '+' : '') + money(groups[key].cents),
                groups[key].entries,
              ),
            )}
          </ul>
        </section>
      )}
      {shared > 0 && (
        <p className="field-help">
          Les opérations sans compte ni personne n’apparaissent que dans la vue du foyer.
        </p>
      )}
      <p className="field-help">
        Les deux flèches à côté d’une dépense la classent comme fixe, ou l’en retirent, pour tous les
        paiements semblables.
      </p>
    </div>
  );
}
