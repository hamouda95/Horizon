import { budgetedSpending } from '../budget/overall-budget';
import type { Dispatch, ReactNode, SetStateAction } from 'react';
import CategoryDonut from '../../components/CategoryDonut';
import InfoTip from '../../components/InfoTip';
import PeriodControl from '../../components/PeriodControl';
import type { Entry } from '../../hooks/household-data';
import type { CategoryBudget } from '../../hooks/useCategoryBudgets';
import { balancesAt, periodEnd } from '../../lib/account-history';
import { appCurrency } from '../../lib/currency';
import { financialPeriod } from '../../lib/finance-engine';
import { appLocale } from '../../lib/locale';
import { budgetMonth } from '../../lib/period';
import { displayText, plural } from '../../lib/text';
import { assetValuation } from '../banking/asset-valuation';
import CategoryBudgetSummary, { type BudgetCategory } from './CategoryBudgetSummary';
import {
  banksByAccountType,
  budgetPercentLabel,
  categoryBudgetProgress,
  currentWealth,
} from './overview-metrics';

// Page « Vue d'ensemble » : budget du mois, répartition et avoirs, pour le foyer ou pour un membre.

export type OverviewAccount = {
  id: string;
  name: string;
  source_name?: string | null;
  valuation_details?: unknown;
  account_type: string;
  currency: string;
  balance_cents: number | null;
  balance_as_of: string | null;
};
type Props = {
  /** Choix « Foyer » ou membre, affiché à côté du mois. */
  viewSwitch?: ReactNode;
  /** Vue d'un membre : les plafonds du foyer ne s'y appliquent pas. */
  personal?: boolean;
  lateLoans?: { borrower: string; outstanding: number }[];
  onLoans?: () => void;
  householdId?: string;
  onBudgetChanged?: () => Promise<unknown>;
  budgetLabel?: string;
  /** « capped » : le plafond est la somme des enveloppes et ne couvre que leurs catégories. */
  budgetScope?: 'all' | 'capped';
  accountLoading?: boolean;
  receivablesCents?: number;
  duplicateCount?: number;
  duplicateError?: string;
  categories?: BudgetCategory[];
  categoryBudgets?: CategoryBudget[];
  categoryBudgetError?: string;
  categoryBudgetsLoading?: boolean;
  accounts: OverviewAccount[];
  accountOf?: (entry: Entry) => string | undefined;
  accountError: string;
  entries: Entry[];
  month: string;
  setMonth: Dispatch<SetStateAction<string>>;
  budgetCents: number | null;
  today: string;
  loading: boolean;
  onBank: () => void;
  onBudget: () => void;
  onIncome: () => void;
  onExpenses: () => void;
  onReport: () => void;
};
const money = (cents: number, currency = appCurrency()) =>
  new Intl.NumberFormat(appLocale(), { style: 'currency', currency }).format(cents / 100);
export default function CompactOverview({
  viewSwitch,
  personal = false,
  lateLoans = [],
  onLoans,
  householdId,
  onBudgetChanged,
  budgetLabel = 'Plafond',
  budgetScope = 'all',
  accountLoading = false,
  receivablesCents = 0,
  duplicateCount = 0,
  duplicateError = '',
  categories = [],
  categoryBudgets = [],
  categoryBudgetError = '',
  categoryBudgetsLoading = false,
  accounts: latestAccounts,
  accountOf,
  accountError,
  entries,
  month,
  setMonth,
  budgetCents,
  today,
  loading,
  onBank,
  onBudget,
  onIncome,
  onExpenses,
  onReport,
}: Props) {
  // Balances follow the period: a past month shows each account as it stood on its last day.
  const asOf = periodEnd(month, today),
    past = asOf < today;
  const accounts =
    past && accountOf
      ? balancesAt(
          latestAccounts,
          entries.flatMap((e) => {
            const accountId = accountOf(e);
            return accountId
              ? [{ accountId, date: e.date, signedCents: e.kind === 'income' ? e.amount : -e.amount }]
              : [];
          }),
          asOf,
          today,
        )
      : latestAccounts;
  const period = financialPeriod(entries, month, today),
    rows = period.rows,
    totals = period.flows;
  const review = rows.filter((e) => e.flowType === 'review'),
    reviewIncome = review.filter((e) => e.kind === 'income').length;
  // Until the envelopes load, the plan figure would stand in for them and could show a false overrun.
  const budgetPending = categoryBudgetsLoading;
  const { counted, outside } = budgetedSpending(
    budgetScope === 'capped' ? 'envelopes' : 'plan',
    categoryBudgets.filter((b) => b.month.slice(0, 7) === month),
    period.byCategory,
    totals.expense,
  );
  const remaining = budgetCents === null || budgetPending ? null : budgetCents - counted;
  const percent =
    budgetCents !== null && budgetCents > 0
      ? (counted / budgetCents) * 100
      : counted > 0 && budgetCents === 0
        ? 100
        : 0;
  const lockedWealth = accounts.reduce(
    (sum, a) => sum + (assetValuation(a.valuation_details)?.lockedCents || 0),
    0,
  );
  const wealth = currentWealth(accounts),
    budgetStatus = categoryBudgetProgress(totals.expense, budgetCents);
  return (
    <section className="compact-overview" aria-label="Résumé du foyer">
      <div className="compact-heading">
        <div>
          <h1>Vue d’ensemble</h1>
          <p>{personal ? 'Vos comptes et vos opérations.' : 'L’essentiel de votre foyer.'}</p>
        </div>
        <div className="compact-heading-actions">
          {viewSwitch}
          <PeriodControl month={month} setMonth={setMonth} />
        </div>
      </div>
      {duplicateCount > 0 && (
        <div className="error" role="alert">
          <b>{plural(duplicateCount, 'copie potentielle', 'copies potentielles')} à vérifier.</b> Les revenus
          et dépenses peuvent être surévalués.{' '}
          <button className="textbtn" onClick={onBank}>
            Revoir les doublons →
          </button>
        </div>
      )}
      {duplicateError && <p role="alert">{duplicateError}</p>}
      {loading ? (
        <div className="card" role="status">
          Chargement du résumé…
        </div>
      ) : (
        <>
          <section className="card compact-budget" aria-labelledby="compact-budget-title">
            <div className="compact-section-title">
              <h2 id="compact-budget-title">{personal ? 'Où en est le mois ?' : 'Où en est le budget ?'}</h2>
              {!personal && (
                <button className="textbtn" onClick={onBudget}>
                  {budgetCents === null && !budgetPending ? 'Définir le budget' : 'Modifier'}
                </button>
              )}
            </div>
            <div className="compact-kpis">
              <button onClick={onIncome}>
                <span>Entrées courantes confirmées</span>
                <strong>{money(totals.income)}</strong>
                {reviewIncome > 0 && (
                  <small>{plural(reviewIncome, 'entrée à vérifier', 'entrées à vérifier')}</small>
                )}
              </button>
              <button onClick={onExpenses}>
                <span>Sorties de consommation confirmées</span>
                <strong>{money(totals.expense)}</strong>
                <small>
                  {budgetPending
                    ? 'Chargement du budget…'
                    : budgetCents === null
                      ? personal
                        ? 'Fixes et quotidien'
                        : 'Plafond non défini'
                      : `${budgetLabel} ${money(budgetCents)}`}
                </small>
              </button>
              <div className="compact-main-number">
                <span>
                  {remaining === null
                    ? 'Équilibre du mois'
                    : remaining < 0
                      ? 'Dépassement du budget'
                      : 'Budget restant'}
                </span>
                <strong className={(remaining ?? totals.availableBalance) < 0 ? 'negative' : ''}>
                  {money(remaining === null ? totals.availableBalance : Math.abs(remaining))}
                </strong>
                <small>
                  {remaining === null
                    ? personal
                      ? 'Après épargne, prêts et échanges avec le foyer'
                      : 'Après remboursements, prêts, épargne et placements'
                    : outside > 0
                      ? `Catégories avec plafond ; ${money(outside)} hors plafond`
                      : 'Plafond − sorties de consommation confirmées'}
                </small>
              </div>
            </div>
            {budgetCents !== null && !budgetPending && (
              <div className="compact-budget-meter">
                <div
                  role="progressbar"
                  aria-label="Budget consommé"
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-valuenow={Math.min(100, Math.round(percent))}
                >
                  <i
                    className={'tone-' + budgetStatus.tone}
                    style={{ width: Math.min(100, percent) + '%' }}
                  />
                </div>
                <span>
                  {budgetCents === 0 ? 'Plafond zéro' : budgetPercentLabel(percent) + ' % consommé'}
                </span>
              </div>
            )}
            <div className="compact-budget-footer">
              <span>
                Après prêts, épargne et placements : <b>{money(totals.availableBalance)}</b>
              </span>
              <button className="textbtn" onClick={onReport}>
                Voir le bilan →
              </button>
            </div>
            {totals.loanAdvances + totals.loanRepayments > 0 && (
              <InfoTip>
                Prêts : −{money(totals.loanAdvances)} · remboursements de créances : +
                {money(totals.loanRepayments)}. Inclus dans le reste, séparés des entrées courantes.
              </InfoTip>
            )}
            {lateLoans.length > 0 && (
              <button className="compact-review" onClick={onLoans}>
                {lateLoans.length === 1
                  ? `Prêt à ${lateLoans[0].borrower} : ${money(lateLoans[0].outstanding)} toujours dû après la date de remboursement prévue.`
                  : `${lateLoans.length} prêts dépassent leur date de remboursement prévue (${money(lateLoans.reduce((n, l) => n + l.outstanding, 0))} encore dus).`}{' '}
                Voir les prêts →
              </button>
            )}
            {review.length > 0 && (
              <button className="compact-review" onClick={reviewIncome ? onIncome : onExpenses}>
                {plural(review.length, 'opération', 'opérations')} à vérifier (
                {[
                  reviewIncome ? plural(reviewIncome, 'entrée', 'entrées') : '',
                  review.length - reviewIncome
                    ? plural(review.length - reviewIncome, 'sortie', 'sorties')
                    : '',
                ]
                  .filter(Boolean)
                  .join(', ')}
                ) · hors des totaux. Corriger →
              </button>
            )}
          </section>
          {(() => {
            const own = entries.filter(
                (e) =>
                  budgetMonth(e) === month && e.date <= today && (e.flowType || 'standard') === 'standard',
              ),
              slices = (kind: 'income' | 'expense') =>
                own.filter((e) => e.kind === kind).map((e) => ({ name: e.category, amount: e.amount }));
            return (
              <div className="overview-donuts">
                <CategoryDonut
                  kind="income"
                  overline="Ce mois-ci"
                  title="Entrées par catégorie"
                  items={slices('income')}
                  emptyText="Aucune entrée d’argent ce mois-ci."
                />
                <CategoryDonut
                  kind="expense"
                  overline="Ce mois-ci"
                  title="Sorties par catégorie"
                  items={slices('expense')}
                  emptyText="Aucune sortie d’argent ce mois-ci."
                />
                <div className="overview-donuts-links">
                  <button className="textbtn" onClick={onIncome}>
                    Détail des entrées →
                  </button>{' '}
                  <button className="textbtn" onClick={onExpenses}>
                    Détail des sorties →
                  </button>
                </div>
              </div>
            );
          })()}
          <section className="card wealth-summary">
            <div className="compact-section-title">
              <h2>
                {past
                  ? 'Ce que vous possédiez au ' + new Date(asOf + 'T12:00:00').toLocaleDateString(appLocale())
                  : 'Ce que vous possédez'}
              </h2>
              <button className="textbtn" onClick={onBank}>
                Actualiser les soldes →
              </button>
            </div>
            {accountError ? (
              <p role="alert">{accountError}</p>
            ) : accountLoading ? (
              <p role="status">Actualisation des soldes…</p>
            ) : !wealth.length ? (
              <p>Aucun avoir renseigné. Ajoutez vos comptes, espèces et placements.</p>
            ) : (
              wealth.map((w) => (
                <div key={w.currency}>
                  {w.missing > 0 && (
                    <p role="status">
                      Total incomplet : {plural(w.missing, 'solde à renseigner', 'soldes à renseigner')}. Les
                      opérations seules ne permettent pas de connaître votre patrimoine.
                    </p>
                  )}
                  <div className="wealth-grid">
                    {(
                      [
                        ['Compte courant', 'checking'],
                        ['Épargne', 'savings'],
                        ['Espèces', 'cash'],
                        ['Placements', 'investment'],
                        ['Cryptoactifs', 'crypto'],
                        ['Autres avoirs', 'other'],
                        ['Crédits', 'credit'],
                      ] as const
                    )
                      .filter(([, type]) =>
                        accounts.some((a) => a.currency === w.currency && a.account_type === type),
                      )
                      .map(([label, type]) => {
                        const banks = banksByAccountType(accounts, [type], w.currency);
                        return (
                          <div className="wealth-type" key={type}>
                            <span>{displayText(label)}</span>
                            <strong>
                              {banks.some((b) => b.missing)
                                ? 'À compléter'
                                : money(
                                    banks.reduce((n, b) => n + b.known, 0),
                                    w.currency,
                                  )}
                            </strong>
                            <div className="wealth-bank-list">
                              {banks.map((bank) => (
                                <button
                                  type="button"
                                  className="wealth-bank-row"
                                  key={bank.bank}
                                  onClick={onBank}
                                >
                                  <span>{displayText(bank.bank)}</span>
                                  <b>{bank.knownCount ? money(bank.known, w.currency) : 'À renseigner'}</b>
                                  {bank.missing > 0 && <small>Solde incomplet</small>}
                                </button>
                              ))}
                            </div>
                          </div>
                        );
                      })}
                    <div className="wealth-total">
                      <span>{w.missing ? 'Total des avoirs connus' : 'Total des avoirs déclarés'}</span>
                      <strong>{w.known ? money(w.total, w.currency) : 'Non renseigné'}</strong>
                    </div>
                  </div>
                  {accounts.some((a) => a.currency === w.currency && a.account_type === 'credit') && (
                    <p>
                      Comptes de crédit : {money(w.debts, w.currency)} · Situation nette connue :{' '}
                      {money(w.netTotal, w.currency)}
                    </p>
                  )}
                </div>
              ))
            )}
            {(() => {
              const unassigned = entries.filter(
                (e) => !e.bankTransactionId && !e.accountId && e.date <= today,
              ).length;
              return (
                <details className="calculation-note">
                  <summary>Méthode de calcul</summary>
                  <p>
                    Soldes de fin de journée relevés, augmentés des opérations rattachées après cette date.
                    Une opération sans compte ne modifie pas les soldes. Devises séparées ; crédits exclus du
                    total des avoirs.
                  </p>
                  {unassigned > 0 && (
                    <p>{plural(unassigned, 'opération', 'opérations')} sans compte · hors des soldes.</p>
                  )}
                  {lockedWealth > 0 && (
                    <p>
                      Dont placements bloqués déclarés : {money(lockedWealth)} · déjà compris dans le
                      patrimoine, indisponibles pour les dépenses courantes.
                    </p>
                  )}
                </details>
              );
            })()}
          </section>
          {receivablesCents > 0 && (
            <p className="receivables-summary">
              Créances à récupérer : <b>{money(receivablesCents)}</b> · distinctes de l’argent disponible.
              Avoirs en euros et créances connus :{' '}
              <b>
                {money((wealth.find((w) => w.currency === appCurrency())?.total || 0) + receivablesCents)}
              </b>
              .
            </p>
          )}
          {!personal && (
            <CategoryBudgetSummary
              householdId={householdId}
              onChanged={onBudgetChanged}
              categories={categories}
              entries={entries}
              budgets={categoryBudgets}
              month={month}
              today={today}
              error={categoryBudgetError}
              loading={categoryBudgetsLoading}
              onBudget={onBudget}
            />
          )}
        </>
      )}
    </section>
  );
}
