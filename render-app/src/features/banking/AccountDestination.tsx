import { displayText } from '../../lib/text';
import { accountTypes, accountTypeName, type AccountType } from './account-types';
import { bankKey, bankName } from './account-organization';

// Première étape d'un import : banque et compte où ranger le relevé, existant ou à créer.

type Account = { id: string; name: string; source_name: string | null; account_type: string };
type Person = { id: string; name: string; active: boolean };
export default function AccountDestination({
  accounts,
  people,
  bank,
  setBank,
  accountId,
  setAccountId,
  owner,
  setOwner,
  newName,
  setNewName,
  newType,
  setNewType,
  valuation = false,
  busy = false,
  onReclassify,
}: {
  accounts: Account[];
  people: Person[];
  bank: string;
  setBank: (v: string) => void;
  accountId: string;
  setAccountId: (v: string) => void;
  owner: string;
  setOwner: (v: string) => void;
  newName: string;
  setNewName: (v: string) => void;
  newType: AccountType;
  setNewType: (v: AccountType) => void;
  valuation?: boolean;
  busy?: boolean;
  onReclassify: () => void;
}) {
  const selected = accounts.find((a) => a.id === accountId),
    mismatch = valuation && selected && selected.account_type !== 'investment';
  const banks = [
      ...new Set(
        accounts.map((a) => bankName(a.source_name)).filter((b) => b !== 'Banque ou source à préciser'),
      ),
    ],
    matching = accounts.filter((a) => bankKey(bankName(a.source_name)) === bankKey(bankName(bank))),
    others = accounts.filter((a) => !matching.includes(a));
  return (
    <section className="account-destination" aria-label="Destination du relevé">
      <h3>1. Choisir la banque et le compte</h3>
      <div className="account-destination-grid">
        <label>
          Banque ou organisme
          <input
            list="account-bank-sources"
            value={bank}
            maxLength={100}
            onChange={(e) => {
              setBank(e.target.value);
              if (selected && bankKey(bankName(selected.source_name)) !== bankKey(bankName(e.target.value)))
                setAccountId('');
            }}
            placeholder="Rechercher ou saisir une banque"
          />
          <datalist id="account-bank-sources">
            {banks.map((b) => (
              <option key={b} value={b} />
            ))}
          </datalist>
        </label>
        <label>
          Compte concerné
          <select value={accountId} onChange={(e) => setAccountId(e.target.value)}>
            <option value="">Choisir un compte</option>
            <option value="new">+ Ajouter un compte dans cette banque</option>
            {matching.length > 0 && (
              <optgroup label="Dans cette banque">
                {matching.map((a) => (
                  <option key={a.id} value={a.id}>
                    {displayText(a.name)} · {accountTypeName(a.account_type)}
                  </option>
                ))}
              </optgroup>
            )}
            {others.length > 0 && (
              <optgroup label="Autres banques et sources">
                {others.map((a) => (
                  <option key={a.id} value={a.id}>
                    {displayText(bankName(a.source_name))} · {displayText(a.name)} ·{' '}
                    {accountTypeName(a.account_type)}
                  </option>
                ))}
              </optgroup>
            )}
          </select>
        </label>
        <label>
          Titulaire
          <select value={owner} onChange={(e) => setOwner(e.target.value)}>
            <option value="">Choisir une personne</option>
            {people
              .filter((p) => p.active)
              .map((p) => (
                <option key={p.id} value={p.id}>
                  {displayText(p.name)}
                </option>
              ))}
          </select>
        </label>
      </div>
      {selected && (
        <p className="destination-account-meta">
          {displayText(bankName(selected.source_name))} → {displayText(selected.name)} ·{' '}
          {accountTypeName(selected.account_type)}
        </p>
      )}
      {accountId === 'new' && (
        <div className="account-destination-grid">
          <label>
            Nom de ce compte
            <input
              required
              value={newName}
              maxLength={100}
              onChange={(e) => setNewName(e.target.value)}
              placeholder="Livret A, compte joint, épargne entreprise…"
            />
          </label>
          <label>
            Nature du compte
            <select value={newType} onChange={(e) => setNewType(e.target.value as AccountType)}>
              {accountTypes.map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
          </label>
          <p>
            Une banque peut contenir plusieurs comptes de même nature. Chaque compte garde ses opérations et
            son solde.
          </p>
        </div>
      )}
      {valuation && accountId === 'new' && newType !== 'investment' && (
        <p className="destination-warning">
          Ce document décrit un placement.{' '}
          <button type="button" className="textbtn" onClick={() => setNewType('investment')}>
            Utiliser la nature placement
          </button>
        </p>
      )}
      {mismatch && (
        <div className="destination-warning" role="status">
          <p>
            Ce compte est classé « {accountTypeName(selected.account_type)} ». Le document décrit un
            placement. S’il s’agit bien du même compte, vous pouvez corriger sa nature et enregistrer la
            valorisation en une étape.
          </p>
          <button type="button" className="secondary" disabled={busy || !owner} onClick={onReclassify}>
            Classer ce compte en placement et enregistrer
          </button>
        </div>
      )}
    </section>
  );
}
