import type { HouseholdPerson } from '../../hooks/household-data';
import { appCurrency } from '../../lib/currency';
import { appLocale } from '../../lib/locale';
import { displayText } from '../../lib/text';
import { accountTypeName as typeName } from './account-types';

// Soldes déclarés, par type de compte : ceux que j'ai ajoutés, et ceux de tout le foyer.

type Account = {
  id: string;
  name: string;
  source_name: string | null;
  account_type: string;
  currency: string;
  balance_cents: number | null;
  balance_as_of: string | null;
  owner_user_id: string | null;
  owner_person_id: string | null;
};
const fmt = (cents: number, currency = appCurrency()) =>
  new Intl.NumberFormat(appLocale(), { style: 'currency', currency, maximumFractionDigits: 2 }).format(
    cents / 100,
  );
function consolidatedAmount(accounts: Account[]) {
  const currencies = [...new Set(accounts.map((account) => account.currency))].sort();
  const amounts = currencies.map((currency) => {
    const knownAccounts = accounts.filter(
      (account) => account.currency === currency && account.balance_cents !== null,
    );
    return {
      currency,
      known: knownAccounts.reduce((sum, account) => sum + (account.balance_cents || 0), 0),
      knownCount: knownAccounts.length,
      missing: accounts.filter((account) => account.currency === currency && account.balance_cents === null)
        .length,
    };
  });
  return (
    <div className="consolidated-amount">
      {accounts.length === 0 ? (
        <span className="consolidated-empty">Aucun compte</span>
      ) : (
        amounts.map(({ currency, known, knownCount, missing }) => (
          <span key={currency}>
            <b>{knownCount ? fmt(known, currency) : 'Solde à renseigner'}</b>
            {missing > 0 && (
              <small>
                {missing} solde{missing > 1 ? 's' : ''} indisponible{missing > 1 ? 's' : ''}
              </small>
            )}
          </span>
        ))
      )}
    </div>
  );
}
export default function AccountConsolidation({
  accounts,
  userId,
  people,
}: {
  accounts: Account[];
  userId: string;
  people: HouseholdPerson[];
}) {
  const mine = accounts.filter((account) => account.owner_user_id === userId);
  const groups: [string, (account: Account) => boolean][] = [
    ['Solde courant', (account) => account.account_type === 'checking'],
    ['Épargne', (account) => account.account_type === 'savings'],
    ['Espèces', (account) => account.account_type === 'cash'],
    ['Placements', (account) => account.account_type === 'investment'],
    ['Crypto', (account) => account.account_type === 'crypto'],
    ['Dettes (montants dus négatifs)', (account) => account.account_type === 'credit'],
    ['Autres comptes', (account) => account.account_type === 'other'],
    ['Avoirs nets déclarés', () => true],
  ];
  return (
    <section className="account-consolidation" aria-label="Comptes et épargne cumulés">
      <div className="account-consolidation-heading">
        <h3>Soldes et valeurs déclarés</h3>
        <span className="account-count">
          {accounts.length} compte{accounts.length === 1 ? '' : 's'}
        </span>
      </div>
      <div className="account-consolidation-table" role="table" aria-label="Soldes par type de compte">
        <div className="account-consolidation-row account-consolidation-header" role="row">
          <span role="columnheader">Type de compte</span>
          <span role="columnheader">Comptes ajoutés par moi</span>
          <span role="columnheader">Tout le foyer</span>
        </div>
        {groups.map(([label, matches]) => {
          const userAccounts = mine.filter(matches),
            householdAccounts = accounts.filter(matches);
          return (
            <div
              className={'account-consolidation-row ' + (label === 'Épargne' ? 'account-savings-row' : '')}
              role="row"
              key={label}
            >
              <strong role="rowheader">{displayText(label)}</strong>
              <div role="cell">{consolidatedAmount(userAccounts)}</div>
              <div role="cell">{consolidatedAmount(householdAccounts)}</div>
            </div>
          );
        })}
      </div>
      <div className="bank-source-split">
        <h4>Comptes</h4>
        {accounts.length === 0 ? (
          <p>Aucun compte à afficher.</p>
        ) : (
          accounts.map((account) => (
            <div className="bank-source-row" key={account.id}>
              <span>
                <b>{account.source_name || account.name}</b>
                <small>
                  {displayText(account.name)} · {typeName(account.account_type)}
                  {account.owner_person_id
                    ? ` · ${people.find((person) => person.id === account.owner_person_id)?.name || 'Titulaire du foyer'}`
                    : ' · Titulaire à préciser'}
                  {account.balance_as_of
                    ? ` · ${new Date(account.balance_as_of).toLocaleDateString(appLocale())}`
                    : ''}
                </small>
              </span>
              <strong>
                {account.balance_cents === null
                  ? 'Solde à renseigner'
                  : fmt(account.balance_cents, account.currency)}
              </strong>
            </div>
          ))
        )}
      </div>
    </section>
  );
}
