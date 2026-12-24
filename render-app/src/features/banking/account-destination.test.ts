import { it, expect } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import AccountDestination from './AccountDestination';
const noop = () => {};
const props = {
  accounts: [{ id: 'plan', name: 'Épargne entreprise', source_name: 'BNP', account_type: 'savings' }],
  people: [{ id: 'person', name: 'Exemple', active: true }],
  bank: 'BNP Paribas',
  setBank: noop,
  accountId: 'plan',
  setAccountId: noop,
  owner: 'person',
  setOwner: noop,
  newName: 'Placement',
  setNewName: noop,
  newType: 'investment' as const,
  setNewType: noop,
  valuation: true,
  onReclassify: noop,
};
it('propose une correction explicite sur un compte mal classé', () => {
  const html = renderToStaticMarkup(createElement(AccountDestination, props));
  expect(html).toContain('Classer ce compte en placement et enregistrer');
  expect(html).toContain('Dans cette banque');
  expect(html).toContain('Épargne entreprise');
});
it('permet de nommer un autre compte dans la même banque', () => {
  const html = renderToStaticMarkup(createElement(AccountDestination, { ...props, accountId: 'new' }));
  expect(html).toContain('Nom de ce compte');
  expect(html).toContain('Nature du compte');
  expect(html).not.toContain('Classer ce compte en placement et enregistrer');
});
it('ne propose pas de reclassement inutile sur un placement', () => {
  const html = renderToStaticMarkup(
    createElement(AccountDestination, {
      ...props,
      accounts: [{ ...props.accounts[0], account_type: 'investment' }],
    }),
  );
  expect(html).not.toContain('Classer ce compte en placement et enregistrer');
});
