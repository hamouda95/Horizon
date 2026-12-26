import { confirmText } from '../../lib/confirm';
import { shortDate } from '../../lib/dates';
import { errorMessage } from '../../lib/errors';
import type { Dispatch, SetStateAction } from 'react';
import { useEffect, useMemo, useState } from 'react';
import CategoryDonut from '../../components/CategoryDonut';
import CategoryPicker from '../../components/CategoryPicker';
import FilterBar, { type FilterField } from '../../components/FilterBar';
import { MetricStrip, ModuleHeader } from '../../components/ModuleUI';
import PeriodControl from '../../components/PeriodControl';
import { SortButton, ariaSort, sortRows, type SortState } from '../../components/SortHeader';
import type { Entry, HouseholdPerson } from '../../hooks/household-data';
import { useAccountDirectory } from '../../hooks/useAccountDirectory';
import { balancesAt, periodEnd } from '../../lib/account-history';
import { supabase } from '../../lib/client';
import { appCurrency } from '../../lib/currency';
import { localToday } from '../../lib/dates';
import { translateDisplayed } from '../../lib/dom-translation';
import {
  emptyEntryFilters,
  entryPerson,
  matchesFilters,
  matchesQuery,
  type EntryContext,
  type EntryFilterValues,
} from '../../lib/entry-filters';
import { flowTypeLabel, flowTypeLabels, summarizeFlows, type FlowType } from '../../lib/flow';
import { appLocale } from '../../lib/locale';
import { displayText, plural } from '../../lib/text';
import EntryChangeHistory from './EntryChangeHistory';
import { runInBatches } from './bulk';
import { entryStatus, mergeManualIntoImported, reconcileCandidates, statementCoverage } from './reconcile';
import { likelyInternal } from './review-hints';
import { transferPairs } from './transfer-pairs';

// Registre des entrées ou des sorties : filtres, actions groupées, rapprochement des saisies avec la banque.

type Category = { id: string; name: string; kind: string; active: boolean };
const money = (n: number) =>
  new Intl.NumberFormat(appLocale(), { style: 'currency', currency: appCurrency() }).format(n / 100);
type OperationSort = 'date' | 'label' | 'category' | 'account' | 'person' | 'amount';
const readFilters = (key: string): EntryFilterValues => {
  try {
    return { ...emptyEntryFilters, ...JSON.parse(sessionStorage.getItem(key) || '{}') };
  } catch {
    return emptyEntryFilters;
  }
};
export default function OperationsPage({
  householdId,
  entries,
  categories,
  subcategories = [],
  people,
  month,
  setMonth,
  kind,
  onEdit,
  onAdd,
  onChanged,
  onLearn,
}: {
  householdId: string;
  entries: Entry[];
  categories: Category[];
  subcategories?: { id: string; name: string; category_id: string; active: boolean }[];
  people: HouseholdPerson[];
  month: string;
  setMonth: Dispatch<SetStateAction<string>>;
  kind?: 'income' | 'expense';
  onEdit: (entry: Entry) => void;
  onAdd?: () => void;
  onChanged: () => Promise<unknown>;
  /** Retient une correction groupée, pour que les prochains imports la suivent. */
  onLearn?: (corrected: Entry[]) => Promise<void>;
}) {
  const storageKey = `horizon.filters.operations.${householdId}.${kind || 'all'}`;
  const [filters, setFilters] = useState<EntryFilterValues>(() => readFilters(storageKey)),
    [onlyInternal, setOnlyInternal] = useState(false),
    [query, setQuery] = useState(''),
    [page, setPage] = useState(0),
    [selected, setSelected] = useState(new Set<string>()),
    [action, setAction] = useState('category'),
    [value, setValue] = useState(''),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    [notice, setNotice] = useState(''),
    [progress, setProgress] = useState('');
  useEffect(() => {
    setPage(0);
    setSelected(new Set());
  }, [query, filters, month, kind, householdId, onlyInternal]);
  useEffect(() => {
    try {
      sessionStorage.setItem(storageKey, JSON.stringify(filters));
    } catch {
      /* préférence facultative */
    }
  }, [filters, storageKey]);
  const setFilter = (key: string, value: string) => setFilters((f) => ({ ...f, [key]: value })),
    category = filters.category || null,
    setCategory = (name: string | null) => setFilter('category', name || ''),
    flow = filters.flow;
  const directory = useAccountDirectory(householdId, entries.length),
    personName = (id: string | null) => people.find((p) => p.id === id)?.name || '';
  const ctx = useMemo<EntryContext>(
    () => ({ account: directory.account, personName: (id) => people.find((p) => p.id === id)?.name || '' }),
    [directory, people],
  );
  useEffect(() => {
    const ids = new Set(entries.map((e) => e.id));
    setSelected((current) => {
      const next = new Set([...current].filter((id) => ids.has(id)));
      return next.size === current.size ? current : next;
    });
  }, [entries]);
  // The chart follows the period and the nature filter; everyday and to-check movements by default, never internal transfers.
  // Manual entries waiting for the bank, and the imported operations that confirm them.
  const today = localToday(),
    reconcile = useMemo(
      () => reconcileCandidates(entries, directory.account, today),
      [entries, directory, today],
    ),
    coverage = useMemo(() => statementCoverage(entries, directory.account), [entries, directory]);
  const certain = reconcile.certain.filter((p) => !kind || p.imported.kind === kind),
    uncertain = reconcile.uncertain.filter((g) => !kind || g.imported.kind === kind);
  const status = (e: Entry) =>
    entryStatus(e, directory.account, coverage, today, reconcile.matchedManual.has(e.id));
  async function confirmManual(pairs: Array<{ manual: Entry; imported: Entry }>) {
    setBusy(true);
    setError('');
    setNotice('');
    let done = 0;
    try {
      for (const pair of pairs) {
        await mergeManualIntoImported(householdId, pair.manual, pair.imported);
        done++;
      }
      setNotice(plural(done, 'saisie confirmée par la banque', 'saisies confirmées par la banque'));
    } catch (e) {
      setError(
        (done ? plural(done, 'saisie confirmée', 'saisies confirmées') + '. ' : '') +
          errorMessage(e, 'Confirmation impossible.'),
      );
    } finally {
      setBusy(false);
      await onChanged();
    }
  }
  const internal = useMemo(
      () =>
        likelyInternal(
          entries.filter((e) => !kind || e.kind === kind),
          people,
        ),
      [entries, kind, people],
    ),
    internalIds = useMemo(() => new Set(internal.map((e) => e.id)), [internal]);
  // Both sides of a transfer between the household's accounts, whoever holds them; confirmed by hand.
  const transfers = useMemo(
    () =>
      transferPairs(
        entries,
        (e) => directory.account(e)?.id,
        people.filter((p) => p.active).map((p) => p.name),
      ),
    [entries, directory, people],
  );
  const classifyPairs = (pairs: typeof transfers) =>
    void apply(
      pairs
        .flatMap((p) => [p.out, p.in])
        .filter((e) => e.flowType !== 'transfer')
        .map((e) => e.id),
      'flow',
      'transfer',
    );
  // The chart follows every filter but the category, which it sets itself.
  const donut = useMemo(
    () =>
      kind
        ? entries
            .filter(
              (e) =>
                e.kind === kind &&
                e.date <= localToday() &&
                matchesFilters(e, { ...filters, category: '' }, ctx, month) &&
                matchesQuery(e, query, ctx) &&
                (flow || (e.flowType || 'standard') === 'standard'),
            )
            .map((e) => ({ name: e.category, amount: e.amount }))
        : [],
    [entries, kind, filters, ctx, month, query, flow],
  );
  const filtered = useMemo(
    () =>
      entries.filter(
        (e) =>
          (!kind || e.kind === kind) &&
          (onlyInternal ? internalIds.has(e.id) : matchesFilters(e, filters, ctx, month)) &&
          matchesQuery(e, query, ctx),
      ),
    [entries, kind, filters, ctx, month, query, onlyInternal, internalIds],
  );
  const [sort, setSort] = useState<SortState<OperationSort>>({ key: 'date', dir: 'desc' });
  const ordered = useMemo(
    () =>
      sortRows(
        filtered,
        sort,
        (e, key) => {
          const a = directory.account(e);
          return key === 'date'
            ? e.date
            : key === 'label'
              ? displayText(e.label)
              : key === 'category'
                ? `${e.category} ${e.subcategory || ''}`
                : key === 'account'
                  ? a
                    ? a.source_name || a.name
                    : ''
                  : key === 'person'
                    ? ctx.personName(entryPerson(e, ctx))
                    : e.amount;
        },
        (a, b) => b.date.localeCompare(a.date) || a.id.localeCompare(b.id),
      ),
    [filtered, sort, directory, ctx],
  );
  const sortBy = (next: SortState<OperationSort>) => {
    setSort(next);
    setPage(0);
  };
  const pages = Math.max(1, Math.ceil(filtered.length / 50)),
    safePage = Math.min(page, pages - 1),
    visible = ordered.slice(safePage * 50, safePage * 50 + 50),
    chosen = entries.filter((e) => selected.has(e.id)),
    kinds = new Set(chosen.map((e) => e.kind)),
    totals = summarizeFlows(filtered.filter((e) => e.date <= localToday())),
    pageSelected = visible.length > 0 && visible.every((e) => selected.has(e.id));
  const options = categories.filter(
    (c) => c.active && kinds.size === 1 && kinds.has(c.kind as 'income' | 'expense'),
  );
  function check(id: string, checked: boolean) {
    setSelected((current) => {
      const next = new Set(current);
      if (checked) next.add(id);
      else if (!checked) next.delete(id);
      return next;
    });
  }
  const picked = chosen.map((e) => e.id);
  async function apply(ids = picked, act = action, val = value) {
    if (busy || !ids.length) return;
    if (
      act === 'delete' &&
      !confirmText(
        (ids.length === 1
          ? 'Supprimer cette opération ? Sa transaction bancaire liée et son rapprochement éventuel seront aussi supprimés.'
          : `Supprimer ${plural(ids.length, 'opération sélectionnée', 'opérations sélectionnées')} ? Leurs transactions bancaires liées et leurs rapprochements seront aussi supprimés.`) +
          ' Les soldes relevés sont conservés ; les soldes calculés seront actualisés.',
      )
    )
      return;
    setBusy(true);
    setError('');
    setNotice('');
    setProgress('');
    const done = (n: number) =>
      plural(
        n,
        act === 'delete' ? 'opération supprimée' : 'opération modifiée',
        act === 'delete' ? 'opérations supprimées' : 'opérations modifiées',
      );
    try {
      const result = await runInBatches(
        ids,
        async (batch) => {
          const { data, error } = await supabase.rpc('bulk_manage_entries', {
            p_household_id: householdId,
            p_entry_ids: batch,
            p_action: act,
            p_value: act === 'delete' ? null : val,
          });
          if (error) throw error;
          return data ?? batch.length;
        },
        (p) => {
          if (p.done < p.total) setProgress(`${p.done} / ${p.total} opérations traitées…`);
        },
      );
      if (result.error) {
        setError(
          `${result.processed ? done(result.processed) + ' avant l’interruption. ' : ''}${errorMessage(result.error, 'Action groupée impossible.')}`,
        );
      } else {
        setSelected(new Set());
        setNotice(`${done(result.processed)}.`);
        // Un choix fait à la main s'apprend ; une paire de virements reconnue par ses montants, non.
        if (onLearn && ids === picked && (act === 'category' || act === 'flow')) {
          const category = categories.find((c) => c.id === val);
          await onLearn(
            chosen.map((e) =>
              act === 'category' && category
                ? { ...e, categoryId: category.id, category: category.name, subcategoryId: null }
                : { ...e, flowType: val as FlowType, incomeAllocation: 'calendar' },
            ),
          );
        }
      }
      await onChanged();
    } catch (e) {
      setError(errorMessage(e, 'Action groupée impossible.'));
      await onChanged();
    } finally {
      setProgress('');
      setBusy(false);
    }
  }
  // With one account or one bank filtered, its balance at the end of the period shown.
  const accountBalance = useMemo(() => {
    const f = filters.account;
    if (!f || f === 'none' || onlyInternal) return null;
    const today = localToday(),
      chosen = directory.accounts.filter((a) =>
        f.startsWith('bank:') ? (a.source_name || a.name) === f.slice(5) : a.id === f,
      );
    const known = chosen.filter((a) => (a.effective_balance_cents ?? a.balance_cents) != null);
    if (!known.length) return null;
    const date =
      filters.period === 'month'
        ? periodEnd(month, today)
        : filters.period === 'range' && filters.to && filters.to < today
          ? filters.to
          : today;
    const ids = new Set(known.map((a) => a.id)),
      moves = entries.flatMap((e) => {
        const a = directory.account(e);
        return a && ids.has(a.id)
          ? [{ accountId: a.id, date: e.date, signedCents: e.kind === 'income' ? e.amount : -e.amount }]
          : [];
      });
    const rows = balancesAt(
      known.map((a) => ({
        id: a.id,
        account_type: a.account_type || 'checking',
        balance_cents: a.effective_balance_cents ?? a.balance_cents ?? null,
      })),
      moves,
      date,
      today,
    );
    return {
      date,
      cents: rows.reduce((n, a) => n + (a.balance_cents || 0), 0),
      missing: chosen.length - known.length,
    };
  }, [filters, month, entries, directory, onlyInternal]);
  const bankOf = (e: Entry) => {
    const a = directory.account(e);
    return a ? a.source_name || a.name : '';
  };
  const banks = [...new Set(directory.accounts.map((a) => a.source_name || a.name))].sort((a, b) =>
    a.localeCompare(b),
  );
  const fields: FilterField[] = [
    {
      key: 'period',
      label: 'Période',
      type: 'select',
      neutral: 'month',
      options: [
        { value: 'month', label: 'Mois sélectionné' },
        { value: 'all', label: 'Tout l’historique' },
        { value: 'range', label: 'Dates choisies' },
      ],
    },
    { key: 'from', label: 'Du', type: 'date', hidden: filters.period !== 'range' },
    { key: 'to', label: 'Au', type: 'date', hidden: filters.period !== 'range' },
    {
      key: 'person',
      label: 'Argent de',
      type: 'select',
      options: [
        { value: '', label: 'Tout le foyer' },
        ...people.filter((p) => p.active).map((p) => ({ value: p.id, label: p.name })),
        { value: 'common', label: 'Sans titulaire' },
      ],
    },
    {
      key: 'account',
      label: 'Banque ou compte',
      type: 'select',
      options: [
        { value: '', label: 'Tous les comptes' },
        ...banks.flatMap((bank) => [
          { value: 'bank:' + bank, label: 'Toute la banque', group: bank },
          ...directory.accounts
            .filter((a) => (a.source_name || a.name) === bank)
            .map((a) => ({ value: a.id, label: a.name, group: bank })),
        ]),
        { value: 'none', label: 'Saisies sans compte' },
      ],
    },
    {
      key: 'flow',
      label: 'Nature',
      type: 'select',
      options: [
        { value: '', label: 'Toutes' },
        ...Object.entries(flowTypeLabels).map(([value, label]) => ({ value, label })),
      ],
    },
    {
      key: 'category',
      label: 'Catégorie',
      type: 'select',
      options: [
        { value: '', label: 'Toutes' },
        ...[
          ...new Set([
            ...categories.filter((c) => c.active && (!kind || c.kind === kind)).map((c) => c.name),
            ...(category ? [category] : []),
          ]),
        ].map((name) => ({ value: name, label: name })),
      ],
    },
    { key: 'min', label: 'Montant min.', type: 'amount', placeholder: '0' },
    { key: 'max', label: 'Montant max.', type: 'amount', placeholder: '∞' },
  ];
  const review = filtered.filter((e) => e.flowType === 'review').length;
  return (
    <section className="operations-page module-page">
      <ModuleHeader
        title={displayText(
          kind === 'income'
            ? 'Entrées d’argent'
            : kind === 'expense'
              ? 'Sorties d’argent'
              : 'Opérations importées',
        )}
        actions={
          <>
            <PeriodControl month={month} setMonth={setMonth} />
            {onAdd && (
              <button className="primary" disabled={busy} onClick={onAdd}>
                + Ajouter
              </button>
            )}
          </>
        }
      />
      <MetricStrip
        items={[
          {
            label: kind === 'expense' ? 'Mouvements sortants' : 'Mouvements entrants',
            value: money(kind === 'expense' ? totals.moneyOut : totals.moneyIn),
            hint: 'Tous les mouvements de compte réalisés',
          },
          {
            label: kind === 'expense' ? 'Consommation' : 'Entrées courantes',
            value: money(kind === 'expense' ? totals.expense : totals.income),
            hint: 'Confirmées, hors transferts et prêts',
          },
          {
            label: 'Virements, épargne et prêts',
            value: money(
              kind === 'expense'
                ? totals.transfersSent +
                    totals.savingsDeposits +
                    totals.investmentDeposits +
                    totals.loanAdvances
                : totals.transfersReceived +
                    totals.savingsWithdrawals +
                    totals.investmentWithdrawals +
                    totals.loanRepayments,
            ),
            hint: 'Entre vos comptes, vers l’épargne, les placements et les prêts : hors budget',
          },
          {
            label: 'À vérifier',
            value: String(review),
            hint: 'Classification à compléter',
            tone: review ? 'warning' : '',
          },
        ]}
      />
      {kind && (
        <CategoryDonut
          kind={kind}
          title={kind === 'income' ? 'Entrées par catégorie' : 'Sorties par catégorie'}
          items={donut}
          selected={category}
          onSelect={setCategory}
          emptyText={
            kind === 'income'
              ? 'Aucune entrée d’argent sur cette période.'
              : 'Aucune sortie d’argent sur cette période.'
          }
        />
      )}
      <div className="card operations-register">
        <FilterBar
          query={query}
          onQuery={setQuery}
          placeholder="Libellé, catégorie, banque, montant…"
          fields={fields}
          values={filters}
          onChange={setFilter}
          onReset={() => setFilters(emptyEntryFilters)}
          count={filtered.length}
        />
        {accountBalance && (
          <p className="account-balance-at" role="status">
            <span>
              {'Solde au ' + new Date(accountBalance.date + 'T12:00:00').toLocaleDateString(appLocale())}
            </span>
            <b>{money(accountBalance.cents)}</b>
            {accountBalance.missing > 0 && (
              <small>{plural(accountBalance.missing, 'solde inconnu', 'soldes inconnus')}</small>
            )}
          </p>
        )}
        {(certain.length > 0 || uncertain.length > 0) && (
          <div className="review-hint reconcile-hint" role="note">
            <div>
              <b>
                {plural(
                  certain.length + uncertain.length,
                  'saisie retrouvée dans vos relevés',
                  'saisies retrouvées dans vos relevés',
                )}
              </b>
              <small>
                La banque fait foi pour le montant, la date et le libellé ; votre catégorie et « Pour qui »
                sont conservés.
              </small>
            </div>
            <div className="review-hint-actions">
              {certain.length > 0 && (
                <button
                  type="button"
                  className="primary"
                  disabled={busy}
                  onClick={() => void confirmManual(certain)}
                >
                  {'Confirmer ' + plural(certain.length, 'saisie', 'saisies')}
                </button>
              )}
            </div>
            <details
              className="reconcile-list"
              open={certain.some((p) => p.manual.amount !== p.imported.amount) || undefined}
            >
              <summary>Voir le détail</summary>
              <ul>
                {certain.map((p) => (
                  <li key={p.imported.id}>
                    <span>
                      <b>{displayText(p.manual.label)}</b>
                      <small>
                        {displayText(`${shortDate(p.manual.date)} · saisie · ${money(p.manual.amount)}`)}
                      </small>
                    </span>
                    <span>
                      <b>{displayText(p.imported.label)}</b>
                      <small>{displayText(`${shortDate(p.imported.date)} · banque`)}</small>
                    </span>
                    <strong>{money(p.imported.amount)}</strong>
                    <button
                      type="button"
                      className="secondary"
                      disabled={busy}
                      onClick={() => void confirmManual([p])}
                    >
                      Confirmer
                    </button>
                  </li>
                ))}
                {uncertain.map((g) => (
                  <li key={g.imported.id} className="reconcile-choice">
                    <span>
                      <b>{displayText(g.imported.label)}</b>
                      <small>
                        {displayText(`${shortDate(g.imported.date)} · banque · plusieurs saisies possibles`)}
                      </small>
                    </span>
                    <strong>{money(g.imported.amount)}</strong>
                    {g.candidates.map((m) => (
                      <button
                        type="button"
                        className="secondary"
                        key={m.id}
                        disabled={busy}
                        onClick={() => void confirmManual([{ manual: m, imported: g.imported }])}
                      >
                        {displayText(`C’est « ${m.label} » du ${shortDate(m.date)}`)}
                      </button>
                    ))}
                  </li>
                ))}
              </ul>
            </details>
          </div>
        )}
        {transfers.length > 0 && (
          <div className="review-hint reconcile-hint" role="note">
            <div>
              <b>
                {plural(
                  transfers.length,
                  'virement entre vos comptes à confirmer',
                  'virements entre vos comptes à confirmer',
                )}
              </b>
              <small>{`${money(transfers.reduce((n, p) => n + p.out.amount, 0))} sortis d’un compte et entrés dans un autre. Tant qu’ils ne sont pas classés, ils gonflent vos dépenses ou vos revenus.`}</small>
            </div>
            <div className="review-hint-actions">
              <button
                type="button"
                className="primary"
                disabled={busy}
                onClick={() => {
                  if (
                    confirmText(
                      translateDisplayed(
                        `Classer ces ${transfers.length} virements comme transferts internes ? Ils ne compteront plus ni comme dépenses, ni comme revenus.`,
                      ),
                    )
                  )
                    classifyPairs(transfers);
                }}
              >
                Tout classer
              </button>
            </div>
            <details className="reconcile-list">
              <summary>Voir le détail</summary>
              <ul>
                {transfers.map((p) => (
                  <li key={p.out.id}>
                    <span>
                      <b>{displayText(p.out.label)}</b>
                      <small>{displayText(`${shortDate(p.out.date)} · ${bankOf(p.out)}`)}</small>
                    </span>
                    <span>
                      <b>{displayText(p.in.label)}</b>
                      <small>{displayText(`${shortDate(p.in.date)} · ${bankOf(p.in)}`)}</small>
                    </span>
                    <strong>{money(p.out.amount)}</strong>
                    <button
                      type="button"
                      className="secondary"
                      disabled={busy}
                      onClick={() => classifyPairs([p])}
                    >
                      Classer
                    </button>
                  </li>
                ))}
              </ul>
            </details>
          </div>
        )}
        {internal.length > 0 && (
          <div className="review-hint" role="note">
            <div>
              <b>{`${internal.length} ${internal.length > 1 ? 'virements internes probables' : 'virement interne probable'} à vérifier`}</b>
              <small>{`${money(internal.reduce((n, e) => n + e.amount, 0))} entre vos comptes ou les membres du foyer.`}</small>
            </div>
            <div className="review-hint-actions">
              <button
                type="button"
                className="secondary"
                aria-pressed={onlyInternal}
                onClick={() => setOnlyInternal((v) => !v)}
              >
                {onlyInternal ? 'Revenir à la liste' : 'Les afficher'}
              </button>
              <button
                type="button"
                className="primary"
                disabled={busy}
                onClick={() => {
                  if (
                    confirmText(
                      translateDisplayed(
                        `Classer ${internal.length} opérations comme virements internes ? Elles ne compteront plus comme ${kind === 'expense' ? 'dépenses' : 'revenus'}. Vous pourrez modifier chacune ensuite.`,
                      ),
                    )
                  ) {
                    setOnlyInternal(false);
                    void apply(
                      internal.map((e) => e.id),
                      'flow',
                      'transfer',
                    );
                  }
                }}
              >
                Classer en virements internes
              </button>
            </div>
          </div>
        )}
        {error && (
          <div className="error" role="alert">
            {displayText(error)}
          </div>
        )}
        {notice && (
          <div className="notice" role="status">
            {displayText(notice)}
          </div>
        )}
        <div className="selection-toolbar">
          <button
            type="button"
            className="textbtn"
            disabled={busy || !filtered.length}
            onClick={() => setSelected(new Set(filtered.map((e) => e.id)))}
          >
            Sélectionner {plural(filtered.length, 'résultat', 'résultats')}
          </button>
          {selected.size > 0 && (
            <>
              <span>{plural(selected.size, 'opération sélectionnée', 'opérations sélectionnées')}</span>
              <button className="textbtn" disabled={busy} onClick={() => setSelected(new Set())}>
                Désélectionner
              </button>
            </>
          )}
        </div>
        {selected.size > 0 && (
          <div className="bulk-actions">
            <label>
              Action
              <select
                disabled={busy}
                value={action}
                onChange={(e) => {
                  setAction(e.target.value);
                  setValue('');
                }}
              >
                <option value="category">Changer la catégorie</option>
                <option value="flow">Changer la nature</option>
                <option value="person">Attribuer à une personne</option>
                <option value="delete">Supprimer</option>
              </select>
            </label>
            {action === 'category' &&
              (kinds.size !== 1 ? (
                <p className="bulk-note">Sélectionnez uniquement des entrées ou des sorties.</p>
              ) : (
                <CategoryPicker
                  label="Catégorie"
                  categories={options}
                  subcategories={subcategories}
                  allowSubcategories={false}
                  disabled={busy}
                  value={{ categoryId: value || null, subcategoryId: null }}
                  onChange={(v) => setValue(v.categoryId || '')}
                />
              ))}
            {action === 'flow' && (
              <label>
                Nature
                <select disabled={busy} value={value} onChange={(e) => setValue(e.target.value)}>
                  <option value="">Choisir</option>
                  {Object.entries(flowTypeLabels)
                    .filter(([key]) => key !== 'loan')
                    .map(([key, label]) => (
                      <option key={key} value={key}>
                        {displayText(label)}
                      </option>
                    ))}
                </select>
              </label>
            )}
            {action === 'person' && (
              <label>
                Personne
                <select disabled={busy} value={value} onChange={(e) => setValue(e.target.value)}>
                  <option value="">En commun</option>
                  {people
                    .filter((p) => p.active)
                    .map((p) => (
                      <option key={p.id} value={p.id}>
                        {displayText(p.name)}
                      </option>
                    ))}
                </select>
              </label>
            )}
            <button
              className={action === 'delete' ? 'secondary' : 'primary'}
              disabled={busy || (['category', 'flow'].includes(action) && !value)}
              onClick={() => void apply()}
            >
              {busy ? 'Application…' : `Appliquer à ${plural(chosen.length, 'opération', 'opérations')}`}
            </button>
          </div>
        )}
        {progress && (
          <p className="notice" role="status">
            {progress}
          </p>
        )}
        <div className="ops-table" role="table" aria-label="Opérations">
          <div className="ops-row ops-head" role="row">
            <span role="columnheader" className="ops-check">
              <input
                type="checkbox"
                aria-label="Sélectionner la page"
                checked={pageSelected}
                disabled={busy || !visible.length}
                onChange={(e) =>
                  setSelected((current) => {
                    const next = new Set(current);
                    for (const row of visible) {
                      if (e.target.checked) next.add(row.id);
                      else next.delete(row.id);
                    }
                    return next;
                  })
                }
              />
            </span>
            {(
              [
                ['date', 'Date', 'desc'],
                ['label', 'Libellé', 'asc'],
                ['category', 'Catégorie', 'asc'],
                ['account', 'Compte', 'asc'],
                ['person', 'Pour qui', 'asc'],
                ['amount', 'Montant', 'desc'],
              ] as Array<[OperationSort, string, 'asc' | 'desc']>
            ).map(([key, label, first]) => (
              <span role="columnheader" key={key} aria-sort={ariaSort(sort, key)} className={'ops-' + key}>
                <SortButton label={label} column={key} sort={sort} onSort={sortBy} firstDir={first} />
              </span>
            ))}
            <span role="columnheader" className="ops-actions">
              <span className="sr-only">Actions</span>
            </span>
          </div>
          {visible.length === 0 ? (
            <p className="operations-empty">Aucune opération pour ces filtres.</p>
          ) : (
            visible.map((e) => {
              const person = personName(entryPerson(e, ctx)),
                bank = bankOf(e),
                planned = e.date > localToday();
              return (
                <div
                  className={'ops-row' + (selected.has(e.id) ? ' is-selected' : '')}
                  role="row"
                  key={e.id}
                  onClick={(event) => {
                    if (!busy && !(event.target as HTMLElement).closest('input,button')) onEdit(e);
                  }}
                >
                  <span role="cell" className="ops-check">
                    <input
                      type="checkbox"
                      aria-label={displayText(`Sélectionner ${e.label}`)}
                      checked={selected.has(e.id)}
                      disabled={busy}
                      onChange={(event) => check(e.id, event.target.checked)}
                    />
                  </span>
                  <span role="cell" className="ops-date">
                    <time dateTime={e.date}>
                      {new Date(e.date + 'T12:00:00').toLocaleDateString(appLocale(), {
                        day: '2-digit',
                        month: 'short',
                      })}
                    </time>
                  </span>
                  <span role="cell" className="ops-label">
                    <button
                      type="button"
                      className="operation-main"
                      disabled={busy}
                      onClick={() => onEdit(e)}
                    >
                      <b>{displayText(e.label)}</b>
                    </button>
                    <span className="ops-tags">
                      {(e.flowType || 'standard') !== 'standard' && (
                        <span className={'flow-tag flow-' + e.flowType}>
                          {flowTypeLabel(e.flowType as FlowType, e.kind)}
                        </span>
                      )}
                      {planned && <span className="flow-tag">Prévu</span>}
                      {(() => {
                        const s = status(e);
                        return s === 'pending' ? (
                          <span className="flow-tag" title="Saisie à confirmer par le relevé bancaire">
                            En attente de la banque
                          </span>
                        ) : s === 'missing' ? (
                          <span
                            className="flow-tag flow-review"
                            title="Le relevé de ce compte couvre cette date sans la montrer : oubliée, annulée ou payée autrement ?"
                          >
                            Introuvable dans le relevé
                          </span>
                        ) : null;
                      })()}
                    </span>
                  </span>
                  <span className="ops-meta" aria-hidden>
                    {[
                      new Date(e.date + 'T12:00:00').toLocaleDateString(appLocale(), {
                        day: '2-digit',
                        month: 'short',
                      }),
                      displayText(e.category) + (e.subcategory ? ' › ' + displayText(e.subcategory) : ''),
                      displayText(bank),
                      displayText(person),
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </span>
                  <span role="cell" className="ops-category">
                    <span className="ops-chip">{displayText(e.category)}</span>
                    {e.subcategory && <small>{displayText(e.subcategory)}</small>}
                  </span>
                  <span role="cell" className="ops-account">
                    {displayText(bank)}
                  </span>
                  <span role="cell" className="ops-person">
                    {displayText(person)}
                  </span>
                  <span role="cell" className={'ops-amount' + (e.kind === 'income' ? ' positive' : '')}>
                    {e.kind === 'income' ? '+' : '−'}
                    {money(e.amount)}
                  </span>
                  <span role="cell" className="ops-actions">
                    <button
                      className="icon-action operation-delete"
                      disabled={busy}
                      aria-label={displayText(`Supprimer ${e.label}`)}
                      title="Supprimer"
                      onClick={() => void apply([e.id], 'delete')}
                    >
                      ×
                    </button>
                  </span>
                </div>
              );
            })
          )}
        </div>
        {pages > 1 && (
          <div className="operations-pagination">
            <span>
              {plural(filtered.length, 'résultat', 'résultats')} · page {safePage + 1}/{pages}
            </span>
            <button
              className="secondary"
              disabled={busy || safePage === 0}
              onClick={() => setPage(safePage - 1)}
            >
              Précédent
            </button>
            <button
              className="secondary"
              disabled={busy || safePage >= pages - 1}
              onClick={() => setPage(safePage + 1)}
            >
              Suivant
            </button>
          </div>
        )}
      </div>
      <EntryChangeHistory householdId={householdId} />
    </section>
  );
}
