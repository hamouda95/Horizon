import { confirmText } from '../../lib/confirm';
import { errorMessage } from '../../lib/errors';
import {
  accountGroups,
  accountsOfPerson,
  bankName,
  SHARED_OWNER,
  sharedOwnerLabel,
} from './account-organization';
import { assetValuation } from './asset-valuation';
import { displayText, plural } from '../../lib/text';
import { ModuleDrawer } from '../../components/ModuleUI';
import { appLocale } from '../../lib/locale';
import { parseEuroCents } from '../../lib/money';
import { localToday } from '../../lib/dates';
import { currentBalance } from './balance-check';
import { accountTypes, accountTypeName } from './account-types';
import { useCallback, useEffect, useState } from 'react';
import { ChevronDown } from 'lucide-react';
import BalanceVerification from './BalanceVerification';
import type { Tables } from '../../lib/database.types';
import type { HouseholdPerson } from '../../hooks/household-data';
import { supabase } from '../../lib/client';

// Liste des comptes et avoirs : soldes, titulaires, ajout, modification et fusion.

type Account = Pick<
  Tables<'bank_accounts'>,
  | 'id'
  | 'name'
  | 'source_name'
  | 'account_type'
  | 'owner_user_id'
  | 'owner_person_id'
  | 'provider'
  | 'currency'
  | 'balance_cents'
  | 'balance_as_of'
> & { effective_balance_cents?: number | null; valuation_details?: unknown };
export default function BankAccountManager({
  accounts,
  people,
  userId,
  householdId,
  onChanged,
  loading = false,
}: {
  loading?: boolean;
  accounts: Account[];
  people: HouseholdPerson[];
  userId: string;
  householdId: string;
  onChanged: () => Promise<void>;
}) {
  const [start, setStart] = useState<{ cents: number; date: string } | null>(null),
    [editing, setEditing] = useState<Account | null>(null),
    [name, setName] = useState(''),
    [bank, setBank] = useState(''),
    [type, setType] = useState('checking'),
    [person, setPerson] = useState(''),
    [source, setSource] = useState(''),
    [target, setTarget] = useState(''),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    [notice, setNotice] = useState('');
  const [groupBy, setGroupBy] = useState<'bank' | 'type' | 'person'>('bank'),
    [search, setSearch] = useState(''),
    [personFilter, setPersonFilter] = useState('');
  const [netValue, setNetValue] = useState(''),
    [lockedValue, setLockedValue] = useState('');
  const [selectionMode, setSelectionMode] = useState(false),
    [balanceOnly, setBalanceOnly] = useState(false);
  const [checked, setChecked] = useState(new Set<string>()),
    [balance, setBalance] = useState(''),
    [balanceDate, setBalanceDate] = useState(localToday());
  const personName = (id: string) => {
    const p = people.find((x) => x.id === id);
    return p ? p.name + (p.active ? '' : ' (inactif)') : undefined;
  };
  const owners = people.filter((p) => p.active || accounts.some((a) => a.owner_person_id === p.id)),
    hasShared = accounts.some((a) => !a.owner_person_id || !personName(a.owner_person_id));
  const groups = accountGroups(
    accountsOfPerson(accounts, personFilter, (id) => Boolean(personName(id))),
    groupBy,
    search,
    accountTypeName,
    personName,
  );
  // Folded groups are remembered on this device for each way of grouping; a search always shows its results.
  const foldKey = 'horizon.accounts.folded.' + groupBy;
  const [folded, setFolded] = useState<Set<string> | null>(null);
  useEffect(() => {
    try {
      const saved = localStorage.getItem(foldKey);
      setFolded(saved ? new Set(JSON.parse(saved) as string[]) : null);
    } catch {
      setFolded(null);
    }
  }, [foldKey]);
  const foldedSet = folded ?? new Set(groups.length > 2 ? groups.map((g) => g.key) : []);
  const isFolded = (key: string) => !search.trim() && foldedSet.has(key);
  const saveFolded = (next: Set<string>) => {
    setFolded(next);
    try {
      localStorage.setItem(foldKey, JSON.stringify([...next]));
    } catch {
      /* repli non mémorisé */
    }
  };
  const toggle = (key: string) => {
    const next = new Set(foldedSet);
    if (next.has(key)) next.delete(key);
    else next.add(key);
    saveFolded(next);
  };
  const allFolded = groups.length > 0 && groups.every((g) => foldedSet.has(g.key));
  const mine = accounts.filter((a) => a.owner_user_id === userId && a.provider === 'import');
  function edit(a: Account, onlyBalance = false) {
    const v = assetValuation(a.valuation_details);
    setNetValue(v?.estimatedNetCents != null ? String(v.estimatedNetCents / 100) : '');
    setLockedValue(v?.lockedCents != null ? String(v.lockedCents / 100) : '');
    setBalanceOnly(onlyBalance);
    setEditing(a);
    setName(a.name);
    setBank(a.source_name || '');
    setType(a.account_type);
    setPerson(a.owner_person_id || '');
    const shown =
      a.account_type === 'investment'
        ? a.balance_cents === null || !a.balance_as_of
          ? null
          : { cents: a.balance_cents, date: a.balance_as_of.slice(0, 10) }
        : currentBalance(a, localToday());
    setStart(shown);
    setBalance(
      shown === null ? '' : String((a.account_type === 'credit' ? Math.abs(shown.cents) : shown.cents) / 100),
    );
    setBalanceDate(shown?.date || localToday());
    setError('');
  }
  const [balanceValid, setBalanceValid] = useState(true),
    onBalanceValid = useCallback((valid: boolean) => setBalanceValid(valid), []);
  // Signed balance as it will be stored, so the verification compares like with like.
  const typedSignedCents = (() => {
    const raw = balance.trim().replace(/[\s\u00a0€]/g, '');
    if (!raw) return null;
    const negative = /^[−-]/.test(raw),
      absolute = parseEuroCents(raw.replace(/^[+−-]/, ''));
    return absolute === null ? null : type === 'credit' || negative ? -absolute : absolute;
  })();
  // Renaming an account or re-saving the balance shown must not replace its reading with the same amount.
  const balanceChanged = (cents: number | null) =>
    type === 'investment' ||
    cents !== (start?.cents ?? null) ||
    (cents !== null && balanceDate !== start?.date);
  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (!editing || busy) return;
    if (type !== 'investment' && !balanceValid) {
      setError('Vérifiez le solde saisi avec les opérations du compte avant d’enregistrer.');
      return;
    }
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const raw = balance.trim(),
        negative = raw.startsWith('-'),
        absolute = raw ? parseEuroCents(negative ? raw.slice(1) : raw) : null;
      if (raw && (absolute === null || absolute > 100000000000)) throw Error('Saisissez un solde valide.');
      if (raw && (!balanceDate || balanceDate > localToday()))
        throw Error('Choisissez une date de relevé passée ou actuelle.');
      if (['cash', 'investment', 'crypto', 'credit'].includes(type) && negative)
        throw Error('Saisissez ce montant sans signe négatif.');
      const net = netValue.trim() ? parseEuroCents(netValue) : null,
        locked = lockedValue.trim() ? parseEuroCents(lockedValue) : null;
      if (
        type === 'investment' &&
        ((netValue.trim() && net === null) ||
          (lockedValue.trim() && locked === null) ||
          (locked !== null && absolute !== null && locked > absolute))
      )
        throw Error(
          'Vérifiez le net estimé et la part bloquée : celle-ci ne peut pas dépasser la valeur totale.',
        );
      const previous = assetValuation(editing.valuation_details);
      const valuation =
        type === 'investment' && editing.currency === 'EUR' && absolute !== null
          ? {
              kind: 'investment' as const,
              currency: 'EUR' as const,
              asOf: balanceDate,
              grossCents: absolute,
              estimatedNetCents: net,
              gainLossCents:
                previous?.grossCents === absolute && previous.asOf === balanceDate
                  ? previous.gainLossCents
                  : null,
              lockedCents: locked,
              source: bank.trim(),
              plan: previous?.plan || 'Placement',
              releaseNotes: previous?.asOf === balanceDate ? previous.releaseNotes : [],
            }
          : null;
      const { data, error } = await supabase
        .from('bank_accounts')
        .update({
          valuation_details: valuation,
          ...(balanceChanged(absolute === null ? null : type === 'credit' || negative ? -absolute : absolute)
            ? {
                balance_cents:
                  absolute === null ? null : type === 'credit' || negative ? -absolute : absolute,
                balance_as_of: raw ? `${balanceDate}T12:00:00.000Z` : null,
              }
            : {}),
          ...(!balanceOnly
            ? {
                name: name.trim(),
                source_name: bank.trim() || null,
                account_type: type,
                owner_person_id: person || null,
              }
            : {}),
        })
        .eq('id', editing.id)
        .eq('household_id', householdId)
        .eq('owner_user_id', userId)
        .select('id')
        .maybeSingle();
      if (error) throw error;
      if (!data) throw Error('Compte introuvable ou droits insuffisants.');
      setEditing(null);
      setNotice(balanceOnly ? 'Solde enregistré. Vos avoirs ont été actualisés.' : 'Compte modifié.');
      await onChanged();
    } catch (e) {
      setError(errorMessage(e, 'Modification impossible.'));
    } finally {
      setBusy(false);
    }
  }
  async function remove(ids: string[]) {
    if (
      busy ||
      !ids.length ||
      !confirmText(
        `Supprimer ${plural(ids.length, 'compte', 'comptes')} et leurs opérations importées ? Cette action supprime aussi les lignes liées dans le budget et leurs rapprochements. Les autres comptes restent conservés.`,
      )
    )
      return;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const { error } = await supabase.rpc('delete_manual_accounts', {
        p_household_id: householdId,
        p_account_ids: ids,
      });
      if (error) throw error;
      setChecked(new Set());
      setEditing(null);
      setSource('');
      setTarget('');
      setNotice(`${plural(ids.length, 'compte supprimé', 'comptes supprimés')}.`);
      await onChanged();
    } catch (e) {
      setError(errorMessage(e, 'Suppression impossible.'));
    } finally {
      setBusy(false);
    }
  }
  async function merge() {
    if (!source || !target || source === target || busy) return;
    const from = mine.find((a) => a.id === source),
      to = mine.find((a) => a.id === target);
    if (!from || !to) return;
    if (
      !confirmText(
        `Fusionner « ${from.name} » dans « ${to.name} » ? Les opérations uniques seront conservées, les doublons stricts retirés, les corrections du compte destination conservées et le solde le plus récent retenu. La fiche source sera supprimée.`,
      )
    )
      return;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const { error } = await supabase.rpc('merge_import_accounts', {
        p_source_id: source,
        p_target_id: target,
      });
      if (error) throw error;
      setSource('');
      setTarget('');
      setEditing(null);
      setNotice('Comptes fusionnés. Les opérations uniques et le solde le plus récent sont conservés.');
      await onChanged();
    } catch (e) {
      setError(errorMessage(e, 'Fusion impossible.'));
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="card product-panel account-manager">
      <div className="sectionhead">
        <h2>Mes comptes</h2>
        <button
          className="textbtn"
          onClick={() => {
            setSelectionMode((v) => !v);
            setChecked(new Set());
          }}
        >
          {selectionMode ? 'Terminer la sélection' : 'Sélectionner des comptes'}
        </button>
      </div>
      <div className="account-organization-toolbar">
        <input
          aria-label="Rechercher un compte ou une banque"
          placeholder="Rechercher un compte, une banque ou un type"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
        <div role="group" aria-label="Regrouper les comptes">
          <button className="secondary" aria-pressed={groupBy === 'bank'} onClick={() => setGroupBy('bank')}>
            Par banque
          </button>
          <button className="secondary" aria-pressed={groupBy === 'type'} onClick={() => setGroupBy('type')}>
            Par nature
          </button>
          <button
            className="secondary"
            aria-pressed={groupBy === 'person'}
            onClick={() => setGroupBy('person')}
          >
            Par personne
          </button>
        </div>
        {owners.length > 0 && (
          <select
            className="plain-field"
            aria-label="Filtrer par personne"
            value={personFilter}
            onChange={(e) => setPersonFilter(e.target.value)}
          >
            <option value="">Toutes les personnes</option>
            {owners.map((p) => (
              <option key={p.id} value={p.id}>
                {displayText(personName(p.id) || p.name)}
              </option>
            ))}
            {hasShared && <option value={SHARED_OWNER}>{sharedOwnerLabel}</option>}
          </select>
        )}
      </div>
      {error && (
        <p className="error" role="alert">
          {displayText(error)}
        </p>
      )}
      {notice && (
        <p className="notice" role="status">
          {displayText(notice)}
        </p>
      )}
      {selectionMode && mine.length > 0 && (
        <div className="selection-toolbar">
          <label>
            <input
              type="checkbox"
              checked={mine.slice(0, 100).every((a) => checked.has(a.id))}
              disabled={busy}
              onChange={(e) =>
                setChecked(e.target.checked ? new Set(mine.slice(0, 100).map((a) => a.id)) : new Set())
              }
            />{' '}
            Sélectionner les comptes (100 maximum)
          </label>
          <button
            className="secondary"
            disabled={busy || !checked.size}
            onClick={() => void remove([...checked])}
          >
            Supprimer la sélection ({checked.size})
          </button>
        </div>
      )}
      {groups.length > 1 && (
        <div className="account-fold-all">
          <button
            type="button"
            className="textbtn"
            onClick={() => saveFolded(allFolded ? new Set() : new Set(groups.map((g) => g.key)))}
          >
            {allFolded ? 'Tout déplier' : 'Tout replier'}
          </button>
        </div>
      )}
      {loading && accounts.length === 0 ? (
        <p className="module-empty" role="status">
          Chargement de vos comptes…
        </p>
      ) : accounts.length === 0 ? (
        <p>Aucun compte ajouté. Utilisez « Ajouter un compte » pour démarrer.</p>
      ) : !groups.length ? (
        <p className="module-empty">Aucun compte ne correspond à votre recherche ou à la personne choisie.</p>
      ) : (
        groups.map((group) => (
          <section className={'account-bank-group' + (isFolded(group.key) ? ' folded' : '')} key={group.key}>
            <div className="account-bank-heading foldable" onClick={() => toggle(group.key)}>
              <div>
                <h3>
                  <button
                    type="button"
                    className="fold-toggle"
                    aria-expanded={!isFolded(group.key)}
                    onClick={(e) => {
                      e.stopPropagation();
                      toggle(group.key);
                    }}
                  >
                    <ChevronDown size={16} className="fold-chevron" aria-hidden="true" />
                    {displayText(group.label)}
                  </button>
                </h3>
                <small>
                  {plural(group.accounts.length, 'compte', 'comptes')} ·{' '}
                  {groupBy === 'bank'
                    ? 'Comptes distincts, soldes séparés'
                    : groupBy === 'person'
                      ? 'Comptes de cette personne, soldes séparés'
                      : 'Comptes regroupés par nature'}
                </small>
              </div>
              <div>
                {group.totals.map((total) => (
                  <span key={total.currency}>
                    <b>
                      {total.knownCount
                        ? new Intl.NumberFormat(appLocale(), {
                            style: 'currency',
                            currency: total.currency,
                          }).format(total.known / 100)
                        : 'À renseigner'}
                    </b>
                    <small>
                      {total.missing
                        ? `${plural(total.missing, 'solde à compléter', 'soldes à compléter')} · total partiel`
                        : 'Solde net des comptes'}
                    </small>
                  </span>
                ))}
              </div>
            </div>
            {!isFolded(group.key) &&
              group.accounts.map((a) => (
                <div className="account-manager-row" key={a.id}>
                  {selectionMode && mine.some((m) => m.id === a.id) && (
                    <input
                      type="checkbox"
                      aria-label={displayText(`Sélectionner ${a.name}`)}
                      disabled={busy || (!checked.has(a.id) && checked.size >= 100)}
                      checked={checked.has(a.id)}
                      onChange={(e) =>
                        setChecked((current) => {
                          const next = new Set(current);
                          if (e.target.checked) next.add(a.id);
                          else next.delete(a.id);
                          return next;
                        })
                      }
                    />
                  )}
                  <span>
                    <b>{displayText(a.name)}</b>
                    <small>
                      {displayText(a.source_name || 'Source non renseignée')} ·{' '}
                      {accountTypeName(a.account_type)}
                      {groupBy !== 'person' && owners.length > 0
                        ? ' · ' +
                          displayText(
                            (a.owner_person_id && personName(a.owner_person_id)) || sharedOwnerLabel,
                          )
                        : ''}
                    </small>
                    {assetValuation(a.valuation_details) && (
                      <small>
                        Valeur brute ·{' '}
                        {assetValuation(a.valuation_details)!.lockedCents === null
                          ? 'Disponibilité à préciser'
                          : 'Part bloquée au relevé : ' +
                            new Intl.NumberFormat(appLocale(), {
                              style: 'currency',
                              currency: a.currency,
                            }).format(assetValuation(a.valuation_details)!.lockedCents! / 100)}
                        {assetValuation(a.valuation_details)!.estimatedNetCents !== null
                          ? ' · Net estimé : ' +
                            new Intl.NumberFormat(appLocale(), {
                              style: 'currency',
                              currency: a.currency,
                            }).format(assetValuation(a.valuation_details)!.estimatedNetCents! / 100)
                          : ''}
                      </small>
                    )}
                    {assetValuation(a.valuation_details) && (
                      <details>
                        <summary>Détails de la valorisation</summary>
                        <p>
                          Valeur déclarative, sans cours en temps réel. Le net estimé et la plus-value ne sont
                          pas ajoutés au total.
                        </p>
                        {assetValuation(a.valuation_details)!.gainLossCents !== null && (
                          <p>
                            Plus ou moins-value latente au relevé :{' '}
                            {new Intl.NumberFormat(appLocale(), {
                              style: 'currency',
                              currency: a.currency,
                            }).format(assetValuation(a.valuation_details)!.gainLossCents! / 100)}
                          </p>
                        )}
                        {assetValuation(a.valuation_details)!.releaseNotes.map((n, i) => (
                          <p key={i}>{displayText(n)}</p>
                        ))}
                        {assetValuation(a.valuation_details)!.releaseNotes.length > 0 && (
                          <p>Dates du document à confirmer ; aucun déblocage automatique.</p>
                        )}
                      </details>
                    )}
                  </span>
                  <strong className="account-row-balance">
                    {(a.effective_balance_cents ?? a.balance_cents) === null
                      ? 'À renseigner'
                      : new Intl.NumberFormat(appLocale(), {
                          style: 'currency',
                          currency: a.currency,
                        }).format((a.effective_balance_cents ?? a.balance_cents)! / 100)}
                    <small>
                      {!a.balance_as_of
                        ? 'Solde manquant'
                        : a.effective_balance_cents != null && a.effective_balance_cents !== a.balance_cents
                          ? 'Relevé du ' +
                            new Date(a.balance_as_of).toLocaleDateString(appLocale()) +
                            ' + opérations suivantes'
                          : 'Base au ' + new Date(a.balance_as_of).toLocaleDateString(appLocale())}
                    </small>
                  </strong>
                  {mine.some((m) => m.id === a.id) && (
                    <>
                      <button className="secondary" disabled={busy} onClick={() => edit(a, true)}>
                        {a.account_type === 'investment'
                          ? a.balance_cents === null
                            ? 'Renseigner la valeur'
                            : 'Actualiser la valeur'
                          : a.balance_cents === null
                            ? 'Renseigner le solde'
                            : 'Actualiser le solde'}
                      </button>
                      <button className="textbtn" disabled={busy} onClick={() => edit(a)}>
                        Gérer
                      </button>
                      {selectionMode && (
                        <button className="textbtn" disabled={busy} onClick={() => void remove([a.id])}>
                          Supprimer
                        </button>
                      )}
                    </>
                  )}
                </div>
              ))}
          </section>
        ))
      )}
      {editing && (
        <ModuleDrawer
          title={
            balanceOnly
              ? displayText((type === 'investment' ? 'Valorisation · ' : 'Solde · ') + editing.name)
              : 'Modifier le compte'
          }
          onClose={() => setEditing(null)}
        >
          {error && (
            <p role="alert" className="error">
              {displayText(error)}
            </p>
          )}
          <form className="product-form" onSubmit={save}>
            {!balanceOnly && (
              <>
                <label>
                  Nom
                  <input required maxLength={100} value={name} onChange={(e) => setName(e.target.value)} />
                </label>
                <label>
                  Banque ou organisme
                  <input
                    list="managed-bank-sources"
                    maxLength={100}
                    value={bank}
                    onChange={(e) => setBank(e.target.value)}
                  />
                  <datalist id="managed-bank-sources">
                    {[...new Set(accounts.map((a) => bankName(a.source_name)))].map((b) => (
                      <option key={b} value={b} />
                    ))}
                  </datalist>
                </label>
                <label>
                  Type
                  <select value={type} onChange={(e) => setType(e.target.value)}>
                    {accountTypes.map(([value, label]) => (
                      <option key={value} value={value}>
                        {displayText(label)}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  Titulaire
                  <select value={person} onChange={(e) => setPerson(e.target.value)}>
                    <option value="">Non renseigné</option>
                    {people
                      .filter((p) => p.active || p.id === person)
                      .map((p) => (
                        <option key={p.id} value={p.id}>
                          {displayText(p.name)}
                        </option>
                      ))}
                  </select>
                </label>
              </>
            )}
            <p>
              {type === 'investment'
                ? 'Indiquez la valeur brute du placement à la date du relevé. Cette valeur est déclarative : les cours ne sont pas actualisés automatiquement.'
                : 'Indiquez le solde affiché par votre banque à la fin de la date choisie. Les opérations ultérieures seront ajoutées automatiquement.'}{' '}
              Ce montant ne crée ni revenu ni dépense.
            </p>
            <label>
              {type === 'credit'
                ? 'Reste à rembourser (€)'
                : type === 'investment'
                  ? 'Valeur brute à la date choisie (€)'
                  : 'Solde à la date choisie (€)'}
              <input
                data-autofocus={balanceOnly || undefined}
                inputMode="decimal"
                value={balance}
                onChange={(e) => setBalance(e.target.value)}
                placeholder="Non renseigné"
              />
            </label>
            {type === 'investment' && (
              <>
                <label>
                  Valeur nette estimée (€), facultative
                  <input
                    inputMode="decimal"
                    value={netValue}
                    onChange={(e) => setNetValue(e.target.value)}
                    placeholder="Inconnue"
                  />
                </label>
                <label>
                  Part bloquée à cette date (€), facultative
                  <input
                    inputMode="decimal"
                    value={lockedValue}
                    onChange={(e) => setLockedValue(e.target.value)}
                    placeholder="Inconnue · 0 si tout est disponible"
                  />
                </label>
                <p>
                  Une seule valeur brute entre dans le patrimoine. Le net estimé est informatif ; la part
                  bloquée est comprise dans la valeur totale.
                </p>
              </>
            )}
            <label>
              Date du relevé
              <input
                type="date"
                required={Boolean(balance.trim())}
                max={localToday()}
                value={balanceDate}
                onChange={(e) => setBalanceDate(e.target.value)}
              />
            </label>
            {type !== 'investment' && (
              <BalanceVerification
                householdId={householdId}
                accountId={editing.id}
                currency={editing.currency}
                previous={start}
                typedCents={typedSignedCents}
                typedDate={balanceDate}
                onValidChange={onBalanceValid}
              />
            )}
            <button
              className="primary"
              disabled={busy || !name.trim() || (type !== 'investment' && !balanceValid)}
            >
              Enregistrer
            </button>
            <button type="button" className="textbtn" disabled={busy} onClick={() => setEditing(null)}>
              Annuler
            </button>
            {!balanceOnly && (
              <button
                type="button"
                className="danger-link"
                disabled={busy}
                onClick={() => void remove([editing.id])}
              >
                Supprimer ce compte
              </button>
            )}
          </form>
        </ModuleDrawer>
      )}
      {mine.length > 1 && (
        <details className="bank-advanced">
          <summary>Corriger des fiches de compte en double</summary>
          <p>
            À utiliser seulement si deux fiches représentent le même compte réel. Les soldes ne seront pas
            additionnés.
          </p>
          <div className="product-form">
            <label>
              Fiche à fusionner
              <select value={source} onChange={(e) => setSource(e.target.value)}>
                <option value="">Choisir</option>
                {mine.map((a) => (
                  <option key={a.id} value={a.id}>
                    {displayText(a.name)} · {a.source_name}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Fiche à conserver
              <select value={target} onChange={(e) => setTarget(e.target.value)}>
                <option value="">Choisir</option>
                {mine
                  .filter((a) => a.id !== source)
                  .map((a) => (
                    <option key={a.id} value={a.id}>
                      {displayText(a.name)} · {a.source_name}
                    </option>
                  ))}
              </select>
            </label>
            <button
              className="secondary"
              disabled={busy || !source || !target || source === target}
              onClick={() => void merge()}
            >
              Vérifier et fusionner
            </button>
          </div>
        </details>
      )}
    </section>
  );
}
