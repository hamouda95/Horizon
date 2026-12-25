import { expect, it } from 'vitest';
import { shortLabel } from '../month/fixed';
import { suggestedStatementFlowType } from '../banking/statement-classification';
import type { StatementTransaction } from '../banking/bank-import';
import { readableBankLabel } from './bank-label';
import { rulesFromCorrections } from './learning';
import { matchMerchantRule, transactionMerchantKey, type MerchantKnowledgeRule } from './merchant-knowledge';

const incoming = '/DE SOCIETE FICTIVE /MOTIF  /REF SOCIETE FICTIVE NATIONALE0000000000000000';

it('ajoute le payeur, le bénéficiaire ou le commerçant rangé dans le détail', () => {
  const cases: [string, string, string][] = [
    ['VIR SEPA RECU', incoming, 'VIR SEPA RECU SOCIETE FICTIVE'],
    [
      'VIR SEPA RECU',
      '/DE MUTUELLE FICTIVE /MOTIF REGLEMENT 00012345678 DU 07/11',
      'VIR SEPA RECU MUTUELLE FICTIVE · REGLEMENT DU 07/11',
    ],
    [
      'VIR SEPA INST EMIS',
      '/MOTIF LOYER MAI /BEN CAMILLE EXEMPLE /REFDO 4AFF3DF7E10E4A84',
      'VIR SEPA INST EMIS CAMILLE EXEMPLE · LOYER MAI',
    ],
    [
      'VIR SEPA INST EMIS',
      '/MOTIF VIREMENT DE CAMILLE EXEMPLE /BEN ALEX EXEMPLE /REFD',
      'VIR SEPA INST EMIS ALEX EXEMPLE',
    ],
    [
      'FACTURE CARTE',
      'DU 071025 CAFE &amp; THE       CARTE   4974XXXXXXXX0000                FRA',
      'FACTURE CARTE CAFE & THE',
    ],
    [
      'PRLV SEPA',
      'ENERGIE FICTIVE ECH/101025 ID EMETTEUR/FR00ZZZ000000 MDT/00S000',
      'PRLV SEPA ENERGIE FICTIVE',
    ],
    ['FACTURE CARTE', 'DU 140826 99GOURMANDISE /  CARTE   4974XXXXXXXX0000', 'FACTURE CARTE 99GOURMANDISE'],
  ];
  for (const [label, detail, expected] of cases) expect(readableBankLabel(label, detail)).toBe(expected);
});
it('laisse un libellé déjà parlant, ou sans détail utile, tel quel', () => {
  expect(readableBankLabel('VIR SEPA SOCIETE FICTIVE', 'Vir Sepa Societe Fictive')).toBe(
    'VIR SEPA SOCIETE FICTIVE',
  );
  expect(readableBankLabel('CHEQUE', '0000001')).toBe('CHEQUE');
  expect(readableBankLabel('VIR SEPA RECU', '')).toBe('VIR SEPA RECU');
  expect(readableBankLabel('VIR SEPA RECU', null)).toBe('VIR SEPA RECU');
});
it('apprend le payeur, jamais le motif', () => {
  const label = 'VIR SEPA INST EMIS ALEX EXEMPLE · LOYER MAI';
  expect(transactionMerchantKey(label)).toBe('alex exemple');
  const rent: MerchantKnowledgeRule = {
    merchant_key: 'loyer',
    merchant_label: 'loyer',
    kind: 'expense',
    category_id: 'logement',
    subcategory_id: null,
    sample_count: 1,
    flow_type: 'standard',
  };
  expect(matchMerchantRule(label, 'expense', [rent])).toBeNull();
  expect(shortLabel(label)).toBe('ALEX EXEMPLE · LOYER MAI');
});
it('une correction sur un salaire anonyme classe le suivant', () => {
  const row = (amountCents: number): StatementTransaction => ({
    rowNumber: 1,
    transactionDate: '2026-12-29',
    valueDate: null,
    label: 'VIR SEPA RECU',
    suggestedLabel: incoming,
    categoryHint: '',
    parentCategoryHint: '',
    amountCents,
    currency: 'EUR',
    externalId: null,
    fingerprint: 'f',
    possibleDuplicate: false,
  });
  expect(suggestedStatementFlowType(row(270000), 'income', [], 'checking', [])).toBe('review');
  const rules = rulesFromCorrections(
    [
      {
        id: 'a',
        kind: 'income',
        label: readableBankLabel('VIR SEPA RECU', incoming),
        amount: 268000,
        date: '2026-11-30',
        categoryId: 'salaire',
        subcategoryId: null,
        flowType: 'standard',
        incomeAllocation: 'next_month',
      },
    ],
    [],
    [],
  );
  expect(suggestedStatementFlowType(row(270000), 'income', rules, 'checking', [])).toBe('standard');
});
