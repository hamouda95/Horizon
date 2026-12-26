import { confirmText } from '../../lib/confirm';
import { shortDate } from '../../lib/dates';
import { errorMessage } from '../../lib/errors';
import { appCurrency } from '../../lib/currency';
import { displayText, plural } from '../../lib/text';
import { ModuleHeader, MetricStrip, ModuleTabs, ModuleDrawer } from '../../components/ModuleUI';
import { useState } from 'react';
import type { Entry } from '../../hooks/household-data';
import { loanPosition, type Loan } from '../../lib/finance-engine';
import { supabase } from '../../lib/client';
import { parseEuroCents } from '../../lib/money';
import { appLocale } from '../../lib/locale';
import { localToday } from '../../lib/dates';
import { loanErrorMessage, repaymentStatus } from './loan-corrections';
import OperationPicker from './OperationPicker';
import { likelyDuplicates, openingLooksDuplicated, unattachedForBorrower } from './loan-insights';

// Page « Prêts et créances » : argent prêté, remboursements reçus et reste dû.

const money = (n: number) =>
  new Intl.NumberFormat(appLocale(), { style: 'currency', currency: appCurrency() }).format(n / 100);
export default function LoansPage({
  householdId,
  loans,
  entries,
  accounts,
  onChanged,
  onAdd,
  onEdit,
}: {
  householdId: string;
  loans: Loan[];
  entries: Entry[];
  accounts: { id: string; name: string; account_type: string }[];
  onChanged: () => Promise<unknown>;
  onAdd: (kind: 'income' | 'expense', loan: Loan) => void;
  onEdit: (entry: Entry) => void;
}) {
  const [createOpen, setCreateOpen] = useState(false),
    [scope, setScope] = useState<'all' | 'open' | 'settled'>('all');
  const [linking, setLinking] = useState(''),
    [linkKind, setLinkKind] = useState<'income' | 'expense'>('expense'),
    [linkId, setLinkId] = useState(''),
    [linkMethod, setLinkMethod] = useState('transfer');
  const [editing, setEditing] = useState(''),
    [editName, setEditName] = useState(''),
    [editNote, setEditNote] = useState(''),
    [editOpening, setEditOpening] = useState(''),
    [editOpened, setEditOpened] = useState(''),
    [editExpected, setEditExpected] = useState('');
  const [name, setName] = useState(''),
    [opening, setOpening] = useState(''),
    [date, setDate] = useState(''),
    [note, setNote] = useState(''),
    [existing, setExisting] = useState(''),
    [account, setAccount] = useState(''),
    [method, setMethod] = useState('cash'),
    [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  function startLink(loan: Loan) {
    setLinking((current) => (current === loan.id ? '' : loan.id));
    setEditing('');
    setLinkKind('expense');
    setLinkId('');
    setError('');
  }
  function chooseLink(id: string) {
    setLinkId(id);
    const entry = entries.find((e) => e.id === id);
    if (entry)
      setLinkMethod(
        entry.paymentMethod ||
          (/\b(vir|virement)/i.test(entry.label)
            ? 'transfer'
            : /\b(cb|carte)\b/i.test(entry.label)
              ? 'card'
              : 'other'),
      );
  }
  async function linkEntry(loan: Loan) {
    const entry = entries.find((e) => e.id === linkId);
    if (!entry) throw Error('Choisissez une opération.');
    const category = await loanCategory(entry);
    const { data, error } = await supabase
      .from('entries')
      .update({
        loan_id: loan.id,
        flow_type: 'loan',
        payment_method: linkMethod,
        ...(category ? { category_id: category, subcategory_id: null } : {}),
      })
      .eq('id', entry.id)
      .eq('household_id', householdId)
      .select('id')
      .maybeSingle();
    if (error) throw Error(loanErrorMessage(error));
    if (!data) throw Error('Opération introuvable ou accès refusé.');
    setLinking('');
    setLinkId('');
    await onChanged();
  }
  const guessMethod = (label: string) =>
    /\b(vir|virement)/i.test(label)
      ? 'transfer'
      : /\b(cb|carte)\b/i.test(label)
        ? 'card'
        : /\b(retrait|especes)\b/i.test(label)
          ? 'cash'
          : 'other';
  async function loanCategory(entry: Entry): Promise<string | null> {
    const { data } = await supabase
      .from('categories')
      .select('id')
      .eq('household_id', householdId)
      .eq('kind', entry.kind)
      .eq('name', entry.kind === 'income' ? 'Remboursement de prêt' : 'Prêt à un ami')
      .maybeSingle();
    return data?.id || null;
  }
  // Attaches an existing operation to a loan: nature « Prêt », loan category, payment method kept or guessed.
  async function attachEntry(loan: Loan, entry: Entry, method: string) {
    const category = await loanCategory(entry);
    const { data, error } = await supabase
      .from('entries')
      .update({
        loan_id: loan.id,
        flow_type: 'loan',
        payment_method: method,
        ...(category ? { category_id: category, subcategory_id: null } : {}),
      })
      .eq('id', entry.id)
      .eq('household_id', householdId)
      .select('id')
      .maybeSingle();
    if (error) throw Error(loanErrorMessage(error));
    if (!data) throw Error('Opération introuvable ou accès refusé.');
  }
  async function quickAttach(loan: Loan, entry: Entry) {
    await attachEntry(loan, entry, entry.paymentMethod || guessMethod(entry.label));
    await onChanged();
  }
  // A manual loan entry doubling a real bank operation: keep the real one, attached, and remove the manual copy.
  async function replaceDuplicate(loan: Loan, manual: Entry, real: Entry) {
    if (
      !confirmText(
        `Remplacer la saisie « ${manual.label} » du ${shortDate(manual.date)} par le vrai virement « ${real.label} » du ${shortDate(real.date)} ? La saisie manuelle sera supprimée et le virement rattaché au prêt : les ${money(real.amount)} ne compteront plus deux fois.`,
      )
    )
      return;
    const { error } = await supabase.rpc('replace_loan_entry', {
      p_household_id: householdId,
      p_manual_id: manual.id,
      p_real_id: real.id,
      p_loan_id: loan.id,
      p_payment_method: real.paymentMethod || guessMethod(real.label),
      p_category_id: await loanCategory(real),
    });
    if (error) throw Error(loanErrorMessage(error));
    await onChanged();
  }
  function startEdit(loan: Loan) {
    setLinking('');
    setEditing(loan.id);
    setEditName(loan.borrower);
    setEditNote(loan.notes);
    setEditOpening(loan.opening_principal_cents ? String(loan.opening_principal_cents / 100) : '');
    setEditOpened(loan.opened_on || '');
    setEditExpected(loan.expected_repayment_on || '');
    setError('');
  }
  async function updateLoan() {
    const loan = loans.find((l) => l.id === editing);
    if (!loan) throw Error('Prêt introuvable.');
    const cents = editOpening.trim() ? parseEuroCents(editOpening.replace(',', '.')) : 0;
    if (cents === null || cents > 100000000000) throw Error('Créance antérieure invalide.');
    // Only send what changed, so a name fix never trips the rules on amounts and dates.
    const changes: Record<string, unknown> = { borrower: editName.trim(), notes: editNote };
    if (cents !== loan.opening_principal_cents) changes.opening_principal_cents = cents;
    if ((editOpened || null) !== (loan.opened_on || null)) changes.opened_on = editOpened || null;
    if ((editExpected || null) !== (loan.expected_repayment_on || null))
      changes.expected_repayment_on = editExpected || null;
    const { data, error } = await supabase
      .from('household_loans')
      .update(changes)
      .eq('id', editing)
      .eq('household_id', householdId)
      .select('id')
      .maybeSingle();
    if (error) throw Error(loanErrorMessage(error));
    if (!data) throw Error('Prêt introuvable ou accès refusé.');
    await onChanged();
    setEditing('');
  }
  async function removeLoan(loan: Loan) {
    const linked = entries.filter((e) => e.loanId === loan.id),
      imported = linked.filter((e) => e.bankTransactionId).length;
    const detail = linked.length
      ? ` Ses ${plural(linked.length, 'opération liée', 'opérations liées')} seront ${imported ? `supprimées, sauf ${plural(imported, 'opération importée', 'opérations importées')} d’un relevé, qui ${imported > 1 ? 'repassent' : 'repasse'} « à vérifier »` : 'supprimées'}.`
      : '';
    if (!confirmText(`Supprimer le prêt « ${loan.borrower} » ?${detail} Cette action est définitive.`))
      return;
    const { error } = await supabase.rpc('delete_household_loan', {
      p_household_id: householdId,
      p_loan_id: loan.id,
      p_with_operations: linked.length > 0,
    });
    if (error) throw Error(loanErrorMessage(error));
    setEditing('');
    await onChanged();
  }
  async function create() {
    const cents = opening.trim() ? parseEuroCents(opening) : 0;
    if (cents === null || cents > 100000000000) throw Error('Créance initiale invalide.');
    const { error } = await supabase.rpc('create_household_loan', {
      p_household_id: householdId,
      p_borrower: name,
      p_opening_cents: cents,
      p_opened_on: date || null,
      p_notes: note,
      p_existing_entry_id: existing || null,
      p_account_id: existing ? account || null : null,
      p_payment_method: existing ? method : null,
    });
    if (error) throw error;
    setName('');
    setOpening('');
    setDate('');
    setNote('');
    setExisting('');
    await onChanged();
    setCreateOpen(false);
  }
  const positions = loans.map((l) => ({ loan: l, ...loanPosition(l, entries) }));
  return (
    <div className="module-page loans-workspace">
      <ModuleHeader
        title="Prêts et créances"
        actions={
          <button className="primary" onClick={() => setCreateOpen(true)}>
            + Ajouter un prêt
          </button>
        }
      />
      {error && (
        <p className="error" role="alert">
          {displayText(error)}
        </p>
      )}
      <MetricStrip
        items={[
          {
            label: 'À récupérer',
            value: money(positions.reduce((n, p) => n + p.outstanding, 0)),
            hint: plural(
              positions.filter((p) => p.outstanding > 0).length,
              'prêt en cours',
              'prêts en cours',
            ),
          },
          {
            label: 'Remboursé',
            value: money(positions.reduce((n, p) => n + p.repaid, 0)),
            hint: 'Remboursements reçus',
          },
          {
            label: 'Total prêté',
            value: money(positions.reduce((n, p) => n + p.lent, 0)),
            hint: 'Avances et créances initiales',
          },
        ]}
      />
      <ModuleTabs
        items={[
          { id: 'all', label: 'Tous (' + positions.length + ')' },
          { id: 'open', label: 'À récupérer (' + positions.filter((p) => p.outstanding > 0).length + ')' },
          {
            id: 'settled',
            label: 'Remboursés (' + positions.filter((p) => p.outstanding === 0).length + ')',
          },
        ]}
        value={scope}
        onChange={setScope}
      />
      {createOpen && (
        <ModuleDrawer title="Ajouter un prêt ou une créance" onClose={() => setCreateOpen(false)}>
          {error && (
            <p className="error" role="alert">
              {displayText(error)}
            </p>
          )}
          <form
            className="loan-form"
            onSubmit={(e) => {
              e.preventDefault();
              setBusy(true);
              setError('');
              void create()
                .catch((e) => setError(errorMessage(e)))
                .finally(() => setBusy(false));
            }}
          >
            <label>
              Personne concernée
              <input required maxLength={100} value={name} onChange={(e) => setName(e.target.value)} />
            </label>
            <label>
              Créance antérieure à Horizon (€)
              <input
                type="number"
                min="0"
                max="1000000000"
                step="0.01"
                value={opening}
                onChange={(e) => setOpening(e.target.value)}
                placeholder="0 pour un nouveau prêt"
              />
            </label>
            <p className="field-help">
              Une créance initiale n’ajoute aucun mouvement d’argent. Pour un nouveau prêt, laissez zéro puis
              enregistrez la sortie correspondante.
            </p>
            <label>
              Date initiale connue (facultatif)
              <input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
            </label>
            <label>
              Note
              <input maxLength={1000} value={note} onChange={(e) => setNote(e.target.value)} />
            </label>
            <OperationPicker
              entries={entries}
              kind="income"
              borrower={name}
              targetCents={parseEuroCents(opening.replace(',', '.')) ?? 0}
              value={existing}
              onChange={setExisting}
              label="Rattacher une entrée déjà saisie"
            />
            {existing && (
              <>
                <label>
                  Moyen de remboursement
                  <select
                    value={method}
                    onChange={(e) => {
                      setMethod(e.target.value);
                      setAccount('');
                    }}
                  >
                    <option value="cash">Espèces</option>
                    <option value="transfer">Virement</option>
                    <option value="card">Carte</option>
                    <option value="cheque">Chèque</option>
                    <option value="other">Autre</option>
                  </select>
                </label>
                <label>
                  Compte de réception
                  <select value={account} onChange={(e) => setAccount(e.target.value)}>
                    <option value="">À préciser</option>
                    {accounts
                      .filter((a) => method !== 'cash' || a.account_type === 'cash')
                      .map((a) => (
                        <option key={a.id} value={a.id}>
                          {displayText(a.name)}
                        </option>
                      ))}
                  </select>
                </label>
              </>
            )}
            <button className="primary" disabled={busy}>
              {busy ? 'Enregistrement…' : 'Créer le suivi'}
            </button>
          </form>
        </ModuleDrawer>
      )}
      {positions
        .filter((p) => scope === 'all' || (scope === 'open' ? p.outstanding > 0 : p.outstanding === 0))
        .map((p) => (
          <details className="card loan-card" key={p.loan.id}>
            <summary>
              <span className="loan-person">
                <b>{displayText(p.loan.borrower)}</b>
                <small>
                  {p.outstanding === 0 ? 'Remboursé' : 'En cours'}
                  {(() => {
                    const status = repaymentStatus(p.loan.expected_repayment_on, p.outstanding, localToday());
                    return status ? (
                      <em className={status.late ? 'loan-late' : ''}> · {status.label}</em>
                    ) : null;
                  })()}
                </small>
              </span>
              <span className="loan-progress-copy">
                <small>Remboursé / prêté</small>
                <b>
                  {money(p.repaid)} / {money(p.lent)}
                </b>
                <span
                  className="loan-bar"
                  role="progressbar"
                  aria-valuemin={0}
                  aria-valuemax={p.lent}
                  aria-valuenow={p.repaid}
                >
                  <i
                    style={{ width: `${p.lent ? Math.min(100, Math.round((p.repaid / p.lent) * 100)) : 0}%` }}
                  />
                </span>
              </span>
              <span className="loan-outstanding">
                <small>Encore dû</small>
                <b>{money(p.outstanding)}</b>
              </span>
              <span className="loan-expand">Détail et actions ↓</span>
            </summary>
            <section className="loan-card-detail">
              <div className="sectionhead">
                <div>
                  <h2>{displayText(p.loan.borrower)}</h2>
                  <p>
                    Prêté {money(p.lent)} · Reçu {money(p.repaid)} · Reste {money(p.outstanding)}
                  </p>
                  <small>
                    {p.loan.opened_on || 'Date initiale inconnue'}
                    {p.loan.opening_principal_cents > 0
                      ? ' · Créance antérieure ' + money(p.loan.opening_principal_cents)
                      : ''}
                  </small>
                  {(() => {
                    const status = repaymentStatus(p.loan.expected_repayment_on, p.outstanding, localToday());
                    return status && <small className={status.late ? 'loan-late' : ''}>{status.label}</small>;
                  })()}
                </div>
                <div className="plan-actions">
                  <button className="textbtn" disabled={busy} onClick={() => startEdit(p.loan)}>
                    Modifier
                  </button>
                  <button className="textbtn" disabled={busy} onClick={() => startLink(p.loan)}>
                    Rattacher une opération
                  </button>
                  <button className="secondary" onClick={() => onAdd('expense', p.loan)}>
                    Prêter
                  </button>
                  <button
                    className="primary"
                    disabled={p.outstanding <= 0}
                    onClick={() => onAdd('income', p.loan)}
                  >
                    Recevoir un remboursement
                  </button>
                </div>
              </div>
              {editing === p.loan.id && (
                <form
                  className="loan-form"
                  onSubmit={(e) => {
                    e.preventDefault();
                    setBusy(true);
                    setError('');
                    void updateLoan()
                      .catch((e) => setError(errorMessage(e)))
                      .finally(() => setBusy(false));
                  }}
                >
                  <label>
                    Personne concernée
                    <input
                      required
                      maxLength={100}
                      value={editName}
                      onChange={(e) => setEditName(e.target.value)}
                    />
                  </label>
                  <label>
                    Note
                    <input maxLength={1000} value={editNote} onChange={(e) => setEditNote(e.target.value)} />
                  </label>
                  <label>
                    Créance antérieure à Horizon (€)
                    <input
                      inputMode="decimal"
                      value={editOpening}
                      onChange={(e) => setEditOpening(e.target.value)}
                      placeholder="0"
                    />
                  </label>
                  <label>
                    Date du prêt
                    <input type="date" value={editOpened} onChange={(e) => setEditOpened(e.target.value)} />
                  </label>
                  <label>
                    Remboursement prévu le
                    <input
                      type="date"
                      min={editOpened || undefined}
                      value={editExpected}
                      onChange={(e) => setEditExpected(e.target.value)}
                    />
                  </label>
                  <p className="loan-edit-hint">
                    Les sommes prêtées ou remboursées ensuite se corrigent depuis la liste des opérations du
                    prêt, ci-dessous.
                  </p>
                  <button className="primary" disabled={busy || !editName.trim()}>
                    Enregistrer
                  </button>
                  <button type="button" className="textbtn" disabled={busy} onClick={() => setEditing('')}>
                    Annuler
                  </button>
                  <button
                    type="button"
                    className="danger-link"
                    disabled={busy}
                    onClick={() => {
                      setBusy(true);
                      setError('');
                      void removeLoan(p.loan)
                        .catch((e) => setError(errorMessage(e)))
                        .finally(() => setBusy(false));
                    }}
                  >
                    Supprimer ce prêt
                  </button>
                </form>
              )}
              {linking === p.loan.id && (
                <form
                  className="loan-form"
                  onSubmit={(e) => {
                    e.preventDefault();
                    setBusy(true);
                    setError('');
                    void linkEntry(p.loan)
                      .catch((err) => setError(errorMessage(err)))
                      .finally(() => setBusy(false));
                  }}
                >
                  <label>
                    Type d’opération
                    <select
                      value={linkKind}
                      onChange={(e) => {
                        setLinkKind(e.target.value as 'income' | 'expense');
                        setLinkId('');
                      }}
                    >
                      <option value="expense">Somme prêtée (sortie d’argent)</option>
                      <option value="income">Remboursement reçu (entrée d’argent)</option>
                    </select>
                  </label>
                  <OperationPicker
                    entries={entries}
                    kind={linkKind}
                    borrower={p.loan.borrower}
                    targetCents={linkKind === 'income' ? p.outstanding : 0}
                    value={linkId}
                    onChange={chooseLink}
                    label="Opération à rattacher"
                  />
                  <label>
                    Moyen de paiement
                    <select value={linkMethod} onChange={(e) => setLinkMethod(e.target.value)}>
                      <option value="transfer">Virement</option>
                      <option value="cash">Espèces</option>
                      <option value="card">Carte</option>
                      <option value="cheque">Chèque</option>
                      <option value="other">Autre</option>
                    </select>
                  </label>
                  <p className="loan-edit-hint">
                    L’opération passe en nature « Prêt » et n’est plus comptée dans les dépenses ou revenus
                    courants.
                  </p>
                  <button className="primary" disabled={busy || !linkId}>
                    Rattacher
                  </button>
                  <button type="button" className="textbtn" disabled={busy} onClick={() => setLinking('')}>
                    Annuler
                  </button>
                </form>
              )}
              {p.loan.notes && <p>{displayText(p.loan.notes)}</p>}
              {(() => {
                const duplicates = likelyDuplicates(entries, p.loan),
                  dupIds = new Set(duplicates.map((d) => d.real.id)),
                  loose = unattachedForBorrower(entries, p.loan).filter((e) => !dupIds.has(e.id));
                const twin = openingLooksDuplicated(entries, p.loan);
                const run = (fn: () => Promise<void>) => {
                  setBusy(true);
                  setError('');
                  void fn()
                    .catch((err) => setError(errorMessage(err)))
                    .finally(() => setBusy(false));
                };
                return (
                  (duplicates.length > 0 || loose.length > 0 || twin) && (
                    <div className="loan-insights">
                      {twin && (
                        <p className="loan-insight-warning">
                          La créance antérieure de {money(p.loan.opening_principal_cents)} a le même montant
                          que le virement « {displayText(twin.label)} » du {shortDate(twin.date)}, déjà
                          rattaché : la même somme est peut-être comptée deux fois.{' '}
                          <button
                            className="secondary"
                            disabled={busy}
                            onClick={() =>
                              run(async () => {
                                if (
                                  !confirmText(
                                    `Mettre la créance antérieure à 0 ? Le prêt ne comptera plus que les opérations rattachées.`,
                                  )
                                )
                                  return;
                                const { error } = await supabase
                                  .from('household_loans')
                                  .update({ opening_principal_cents: 0 })
                                  .eq('id', p.loan.id)
                                  .eq('household_id', householdId);
                                if (error) throw Error(loanErrorMessage(error));
                                await onChanged();
                              })
                            }
                          >
                            Mettre la créance antérieure à 0
                          </button>
                        </p>
                      )}
                      {duplicates.map(({ manual, real }) => (
                        <p key={manual.id} className="loan-insight-warning">
                          Doublon probable : la saisie « {displayText(manual.label)} » de{' '}
                          {money(manual.amount)} du {shortDate(manual.date)} correspond au virement «{' '}
                          {displayText(real.label)} » du {shortDate(real.date)}, qui compte encore comme{' '}
                          {real.kind === 'expense' ? 'dépense' : 'revenu'}.{' '}
                          <button
                            className="secondary"
                            disabled={busy}
                            onClick={() => run(() => replaceDuplicate(p.loan, manual, real))}
                          >
                            Garder le virement réel
                          </button>
                        </p>
                      ))}
                      {loose.length > 0 && (
                        <>
                          <p>
                            Opérations au nom de {displayText(p.loan.borrower)} non rattachées à ce prêt :
                          </p>
                          <ul>
                            {loose.slice(0, 8).map((e) => (
                              <li key={e.id}>
                                <span>
                                  {shortDate(e.date)} · {displayText(e.label)} ·{' '}
                                  {e.kind === 'expense' ? '−' : '+'}
                                  {money(e.amount)}
                                </span>
                                <button
                                  className="textbtn"
                                  disabled={busy}
                                  onClick={() => run(() => quickAttach(p.loan, e))}
                                >
                                  Rattacher comme {e.kind === 'expense' ? 'somme prêtée' : 'remboursement'}
                                </button>
                              </li>
                            ))}
                          </ul>
                        </>
                      )}
                    </div>
                  )
                );
              })()}
              <div className="loan-entries">
                {p.loan.opening_principal_cents > 0 && (
                  <div className="loan-entry loan-entry-opening">
                    <span>{p.loan.opened_on || 'Date inconnue'} · Créance antérieure à Horizon</span>
                    <b>{money(p.loan.opening_principal_cents)}</b>
                    <small>Modifiable via « Modifier »</small>
                  </div>
                )}
                {entries
                  .filter((e) => e.loanId === p.loan.id)
                  .sort((a, b) => b.date.localeCompare(a.date))
                  .map((e) => (
                    <button className="loan-entry" key={e.id} onClick={() => onEdit(e)}>
                      <span>
                        {shortDate(e.date)} ·{' '}
                        <b className={e.kind === 'income' ? 'loan-tag-in' : 'loan-tag-out'}>
                          {e.kind === 'income' ? 'Remboursement reçu' : 'Somme prêtée'}
                        </b>{' '}
                        · {displayText(e.label)} ·{' '}
                        {(
                          {
                            cash: 'Espèces',
                            transfer: 'Virement',
                            card: 'Carte',
                            cheque: 'Chèque',
                            other: 'Autre',
                          } as Record<string, string>
                        )[e.paymentMethod || ''] || 'Moyen à préciser'}
                        {e.accountId
                          ? ' · ' + (accounts.find((a) => a.id === e.accountId)?.name || 'Compte')
                          : ''}
                      </span>
                      <b>
                        {e.kind === 'income' ? '+' : '−'}
                        {money(e.amount)}
                      </b>
                      <small>Modifier →</small>
                    </button>
                  ))}
              </div>
            </section>
          </details>
        ))}
      {positions.length === 0 && (
        <div className="card module-empty">
          <h2>Aucun prêt à suivre</h2>
          <p>Ajoutez un prêt ou rattachez un remboursement déjà enregistré.</p>
          <button className="secondary" onClick={() => setCreateOpen(true)}>
            Ajouter un prêt
          </button>
        </div>
      )}
    </div>
  );
}
