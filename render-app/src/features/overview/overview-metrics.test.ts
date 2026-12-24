import { expect, it } from 'vitest';
import { categoryBudgetProgress, currentWealth } from './overview-metrics';
import { referenceMatch } from '../classification/classification-reference';
import { parseDelimitedStatement, transactionFingerprint } from '../banking/bank-import';
import { canonicalFingerprint } from '../banking/bank-dedup';
it('applique exactement les seuils et gère zéro ou absence de plafond', () => {
  for (const [spent, tone] of [
    [0, 'light-green'],
    [49.9, 'light-green'],
    [50, 'green'],
    [79.9, 'green'],
    [80, 'orange'],
    [90, 'orange'],
    [99.9, 'orange'],
    [100, 'red'],
    [110, 'red'],
  ] as const)
    expect(categoryBudgetProgress(spent, 100).tone).toBe(tone);
  expect(categoryBudgetProgress(100, null).percent).toBeNull();
  expect(categoryBudgetProgress(1, 0).percent).toBe(100);
  expect(categoryBudgetProgress(0, 0).percent).toBe(0);
});
it('sépare patrimoine, dette, devises et soldes inconnus', () => {
  const result = currentWealth([
    { account_type: 'checking', currency: 'EUR', balance_cents: 10000 },
    { account_type: 'savings', currency: 'EUR', balance_cents: null },
    { account_type: 'cash', currency: 'EUR', balance_cents: 5000 },
    { account_type: 'credit', currency: 'EUR', balance_cents: -6000 },
    { account_type: 'investment', currency: 'USD', balance_cents: 9000 },
  ]);
  expect(result[0]).toMatchObject({ total: 15000, netTotal: 9000, missing: 1, known: 3 });
  expect(result[1]).toMatchObject({ total: 9000, missing: 0 });
});
it('reconnaît commerçants, sens du loyer et phrases complètes', () => {
  expect(referenceMatch('CB FRANPRIX PARIS', 'expense')?.subcategory).toBe('Supermarchés et alimentation');
  expect(referenceMatch('CARREFOUR MARKET', 'expense')?.category).toBe('Courses');
  expect(referenceMatch('VIR LOYER OCTOBRE', 'income')?.category).toBe('Revenus locatifs');
  expect(referenceMatch('VIR LOYER OCTOBRE', 'expense')?.category).toBe('Logement');
  expect(referenceMatch('CB UBER EATS PARIS', 'expense')?.category).toBe('Loisirs');
  expect(referenceMatch('CB BOULANGER', 'expense')).toBeNull();
  expect(referenceMatch('VIR CARREFOUR', 'income')).toBeNull();
});
it('déduplique OFX et QIF indépendamment des références, sans perdre deux achats identiques', () => {
  const qif = parseDelimitedStatement(
    '!Type:Bank\nD30/10/2026\nT-12.50\nPCafé Fiction\n^\nD30/10/2026\nT-12.50\nPCafé Fiction\n^',
    'fixture.qif',
  );
  const ofx = parseDelimitedStatement(
    '<OFX><CURDEF>EUR<STMTTRN><DTPOSTED>20261030<TRNAMT>-12.50<FITID>bank-1<NAME>Café Fiction</STMTTRN><STMTTRN><DTPOSTED>20261030<TRNAMT>-12.50<FITID>bank-2<NAME>Café Fiction</STMTTRN></OFX>',
    'fixture.ofx',
  );
  expect(ofx.transactions.map((t) => t.fingerprint)).toEqual(qif.transactions.map((t) => t.fingerprint));
  expect(new Set(ofx.transactions.map((t) => t.fingerprint)).size).toBe(2);
  const base = transactionFingerprint('2026-10-30', -1250, 'EUR', 'Café Fiction');
  expect(canonicalFingerprint(base + '|id:old')).toBe(qif.transactions[0].fingerprint);
});
import { banksByAccountType, budgetPercentLabel } from './overview-metrics';
it('regroupe les banques dans leur type de compte sans mélanger devises ni soldes inconnus', () => {
  const rows = [
    {
      name: 'Courant 1',
      source_name: 'Banque exemple',
      account_type: 'checking',
      currency: 'EUR',
      balance_cents: 1000,
    },
    {
      name: 'Courant 2',
      source_name: 'Banque exemple',
      account_type: 'checking',
      currency: 'EUR',
      balance_cents: null,
    },
    {
      name: 'Livret',
      source_name: 'Banque exemple',
      account_type: 'savings',
      currency: 'EUR',
      balance_cents: 9000,
    },
    {
      name: 'Dollar',
      source_name: 'Banque exemple',
      account_type: 'checking',
      currency: 'USD',
      balance_cents: 99999,
    },
  ];
  expect(banksByAccountType(rows, ['checking'], 'EUR')).toEqual([
    { bank: 'Banque exemple', known: 1000, knownCount: 1, missing: 1, count: 2 },
  ]);
  expect(banksByAccountType(rows, ['savings'], 'EUR')[0].known).toBe(9000);
});
it('n’affiche jamais 100 % en orange à cause d’un arrondi', () => {
  expect(categoryBudgetProgress(99999, 100000).tone).toBe('orange');
  expect(budgetPercentLabel(99.999)).toBe('99,9');
  expect(budgetPercentLabel(100)).toBe('100');
});
