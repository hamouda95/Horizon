import { expect, it } from 'vitest';
import { alignWithKnown, type KnownTransaction } from './bank-dedup';
import {
  excelNumber,
  inferStatementFlowType,
  parseDelimitedStatement,
  reconcileStatementBalances,
} from './bank-import';
import { detectSource } from './statement-source';
import { referenceMatch } from '../classification/classification-reference';

// Relevés mal formés ou inhabituels, et reconnaissance d'une opération déjà importée sous une autre forme.
const ofx = (rows: string[], extra = '') =>
  parseDelimitedStatement(
    `<OFX>${extra}<BANKACCTFROM><ACCTID>1</BANKACCTFROM><BANKTRANLIST>${rows.join('')}</BANKTRANLIST></OFX>`,
    'r.ofx',
  );
const op = (amount: string, name: string, memo = '', id = '') =>
  `<STMTTRN>\n<DTPOSTED>20261205\n<TRNAMT>${amount}\n${id && `<FITID>${id}\n`}<NAME>${name}\n<MEMO>${memo}\n</STMTTRN>`;
const store = (preview: ReturnType<typeof ofx>): KnownTransaction[] =>
  preview.transactions.map((t, i) => ({
    id: 'k' + i,
    external_id: t.externalId,
    transaction_date: t.transactionDate,
    amount_cents: t.amountCents,
    currency: t.currency,
    label: t.label,
    fingerprint: t.fingerprint,
    source_metadata: { format: preview.format, suggested_label: t.suggestedLabel },
  }));

it('lit les décimales, la devise, les entités et le CDATA d’un OFX', () => {
  const { transactions } = ofx(
    [op('-45.0000', 'DUPONT &amp; FILS'), op('-12.500', '<![CDATA[H&M]]>'), op('-8,10', 'CAF&#201;')],
    '<CURDEF>USD',
  );
  expect(transactions.map((t) => [t.amountCents, t.label, t.currency])).toEqual([
    [-4500, 'DUPONT & FILS', 'USD'],
    [-1250, 'H&M', 'USD'],
    [-810, 'CAFÉ', 'USD'],
  ]);
});
it('refuse un fichier qui mélange plusieurs comptes', () => {
  expect(() => ofx([op('-1', 'A')], '<BANKACCTFROM><ACCTID>2</BANKACCTFROM>')).toThrow('2 comptes');
});
it('écarte soldes, totaux et opérations annulées, et sépare les frais', () => {
  const { transactions } = parseDelimitedStatement(
    'Date;Libellé;Montant;Fee;State\n05/12/2026;SOLDE CREDITEUR AU 05/12;972,00;0;COMPLETED\n05/12/2026;TOTAL DES OPERATIONS;-28,00;0;COMPLETED\n05/12/2026;TOTAL ANTONY;-40,00;0;COMPLETED\n05/12/2026;SOLDE TOUT COMPTE;900,00;0;COMPLETED\n05/12/2026;HOTEL;-200,00;0;REVERTED\n05/12/2026;RETRAIT;-50,00;1,50;COMPLETED',
    'r.csv',
  );
  expect(transactions.filter((t) => !t.error).map((t) => [t.label, t.amountCents])).toEqual([
    ['TOTAL ANTONY', -4000],
    ['SOLDE TOUT COMPTE', 90000],
    ['RETRAIT', -5000],
    ['Frais · RETRAIT', -150],
  ]);
});
it('suit la colonne du sens, et lit un signe moins final', () => {
  const { transactions } = parseDelimitedStatement(
    'Date;Libellé;Montant;Sens\n20261205;ACHAT;12,50;D\n20261205;PAIE;100,00;C\n20261206;AUTRE;3,00-;D',
    'r.csv',
  );
  expect(transactions.map((t) => [t.transactionDate, t.amountCents])).toEqual([
    ['2026-12-05', -1250],
    ['2026-12-05', 10000],
    ['2026-12-06', -300],
  ]);
});
it('ne se laisse pas tromper par un guillemet isolé ou des virgules dans les libellés', () => {
  const quote = parseDelimitedStatement(
    'Date;Libellé;Montant\n05/12/2026;CB ECRAN 24" MAGASIN;-10,00\n06/12/2026;PAIN;-2,00',
    'r.csv',
  );
  expect(quote.transactions.map((t) => t.amountCents)).toEqual([-1000, -200]);
  const commas = parseDelimitedStatement(
    'Date;Libellé;Montant\n05/12/2026;CB A, PARIS, FR;-10,00\n06/12/2026;CB B, LYON, FR;-2,00',
    'r.csv',
  );
  expect(commas.transactions.map((t) => t.label)).toEqual(['CB A, PARIS, FR', 'CB B, LYON, FR']);
});
it('arrondit les nombres d’Excel et numérote les lignes après les titres', () => {
  expect(['-35.200000000000003', '-8.0999999999999996', '12.5', '46000'].map(excelNumber)).toEqual([
    '-35.20',
    '-8.10',
    '12.5',
    '46000',
  ]);
  const preview = parseDelimitedStatement('Banque\nDate;Libellé;Montant\n05/12/2026;PAIN;-2,00', 'r.csv');
  expect([preview.firstRowNumber, preview.transactions[0].rowNumber]).toEqual([3, 3]);
  const untitled = parseDelimitedStatement('05/12/2026;PAIN;-2,00\n06/12/2026;LAIT;-1,00', 'r.csv');
  expect([untitled.firstRowNumber, untitled.transactions[0].rowNumber]).toEqual([1, 1]);
});
it('n’impose pas un compte épargne à un relevé courant qui verse sur un livret', () => {
  const file = parseDelimitedStatement(
    'Date;Libellé;Montant\n05/12/2026;VIR VERS LIVRET A;-100,00\n06/12/2026;PRLV TELECOM;-20,00\n07/12/2026;VIR SALAIRE;2000,00',
    'releve.csv',
  );
  expect(detectSource('releve.csv', file)).toMatchObject({ type: 'checking', explicitAccountType: false });
});
it('garde un second paiement identique du même jour quand son bénéficiaire diffère', () => {
  const morning = ofx([op('-10', 'FACTURE CARTE', 'DU 051226 BOULANGERIE   CARTE 4974', 'A1')]),
    evening = ofx([
      op('-10', 'FACTURE CARTE', 'DU 051226 PARKING   CARTE 4974', 'B7'),
      op('-10', 'FACTURE CARTE', 'DU 051226 BOULANGERIE   CARTE 4974', 'A1'),
    ]),
    rows = alignWithKnown(evening.transactions, store(morning), 'ofx');
  expect(rows.map((r) => r.fingerprint.split('occurrence:')[1])).toEqual(['2', '1']);
});
it('reconnaît la même opération dans un autre format, sans confondre deux commerçants', () => {
  const known = store(
      ofx([
        op('2410', 'VIR SEPA RECU', '/DE SOCIETE EXEMPLE /MOTIF PAIE', 'A'),
        op('-20', 'PRLV SEPA TELECOM EXEMPLE FRANCE', '', 'B'),
      ]),
    ),
    csv = parseDelimitedStatement(
      'Date;Libellé;Montant\n05/12/2026;VIR SEPA RECU /DE SOCIETE EXEMPLE /MOTIF PAIE;2410,00\n05/12/2026;PRLV SEPA TELECOM EXEMPLE FRANCE SA ABONNEMENT 12;-20,00\n05/12/2026;CB BOULANGERIE;-20,00',
      'r.csv',
    ),
    rows = alignWithKnown(csv.transactions, known, 'csv'),
    keys = new Set(known.map((k) => k.fingerprint));
  expect(rows.map((r) => keys.has(r.fingerprint))).toEqual([true, true, false]);
});
it('compare des mots entiers', () => {
  const flow = (label: string, amountCents: number) =>
    inferStatementFlowType({
      ...ofx([op('1', 'x')]).transactions[0],
      label,
      suggestedLabel: '',
      amountCents,
    });
  expect(flow('VIR SEPA RECU LAURENT MARTIN', 50000)).toBe('review');
  expect(flow('PAIEMENT RECU WERO NINA', 50000)).toBe('review');
  expect(flow('CB DELIVRETOUT', -2000)).toBe('standard');
  expect(flow('REMBT PRLV SEPA TELECOM', 2000)).toBe('refund');
  expect(referenceMatch('CB LE CABINET DU COIN', 'expense')?.subcategory).not.toBe('Taxis et VTC');
  expect(referenceMatch('CB UBEREATS PARIS', 'expense')).not.toBeNull();
});
it('n’efface pas l’abonnement du mois quand la banque recommence ses références', () => {
  const file = (date: string) =>
    ofx([op('-13.99', 'PRLV SEPA STREAMING FICTIF', '', '1').replace('20261205', date)]);
  const [row] = alignWithKnown(file('20261205').transactions, store(file('20261105')), 'ofx');
  expect(row.transactionDate).toBe('2026-12-05');
  expect(row.fingerprint).toContain('2026-12-05');
});
it('rapproche un QIF, un nom coupé et un prélèvement détaillé avec leur CSV', () => {
  const csv = (label: string, amount: string) =>
    parseDelimitedStatement(`Date;Libellé;Montant\n05/12/2026;${label};${amount}`, 'r.csv').transactions;
  const same = (known: KnownTransaction[], rows: ReturnType<typeof csv>) =>
    alignWithKnown(rows, known, 'csv')[0].fingerprint === known[0].fingerprint;
  const qif = parseDelimitedStatement(
    '!Type:Bank\nD05/12/2026\nT2410.00\nPVIR SEPA RECU\nM/DE SOCIETE EXEMPLE /MOTIF PAIE\n^',
    'r.qif',
  );
  expect(qif.transactions[0].suggestedLabel).toContain('SOCIETE EXEMPLE');
  expect(same(store(qif), csv('VIR SEPA RECU /DE SOCIETE EXEMPLE /MOTIF PAIE', '2410,00'))).toBe(true);
  // Ancien import QIF, sans détail : une seule opération possible ce jour-là.
  const bare = store(qif).map((k) => ({ ...k, source_metadata: { format: 'qif' } }));
  expect(same(bare, csv('VIR SEPA RECU /DE SOCIETE EXEMPLE /MOTIF PAIE', '2410,00'))).toBe(true);
  expect(
    same(
      store(ofx([op('-35.20', 'CARTE 04/12 SUPERMARCHE FICTIF LY')])),
      csv('CARTE 04/12 SUPERMARCHE FICTIF LYON', '-35,20'),
    ),
  ).toBe(true);
  expect(
    same(
      store(ofx([op('-20', 'PRLV SEPA', 'ENERGIE FICTIVE ECH/051226 ID EMETTEUR/FR00ZZZ MDT/X1')])),
      csv('PRLV SEPA ENERGIE FICTIVE CLIENTS PARTICULIERS', '-20,00'),
    ),
  ).toBe(true);
  expect(same(store(ofx([op('-20', 'CB BOULANGERIE')])), csv('CB LIBRAIRIE', '-20,00'))).toBe(false);
});
it('ne compte pas deux fois une commission déjà comprise dans le net', () => {
  const { transactions } = parseDelimitedStatement(
    'Date;Nom;Brut;Frais;Net\n05/12/2026;Client Un;100,00;-3,20;96,80\n06/12/2026;Client Deux;50,00;-1,60;48,40',
    'r.csv',
  );
  expect(transactions.map((t) => t.amountCents)).toEqual([9680, 4840]);
});
it('accepte un relevé « caisse_epargne » pour un compte courant et garde les vrais « Total »', () => {
  expect(detectSource('caisse_epargne_decembre.ofx')).toMatchObject({
    type: 'checking',
    explicitAccountType: false,
  });
  const { transactions } = parseDelimitedStatement(
    'Date;Libellé;Montant\n05/12/2026;TOTAL CREDIT AGRICOLE;-10,00\n05/12/2026;TOTAL DES VOSGES;-12,5000\n05/12/2026;TOTAL DES OPERATIONS;-22,50',
    'r.csv',
  );
  expect(transactions.map((t) => [t.amountCents, Boolean(t.error)])).toEqual([
    [-1000, false],
    [-1250, false],
    [-2250, true],
  ]);
});
it('trouve le solde de fin de journée quand chaque ligne porte le sien', () => {
  const lines = [
    '01/12/2026;A;-10,00;90,00',
    '01/12/2026;B;-20,00;70,00',
    '02/12/2026;C;50,00;120,00',
    '02/12/2026;D;-5,00;115,00',
  ];
  for (const order of [lines, [...lines].reverse()]) {
    const { transactions } = parseDelimitedStatement(
      `Date;Libellé;Montant;Solde\n${order.join('\n')}`,
      'r.csv',
    );
    expect(reconcileStatementBalances(transactions)).toMatchObject({
      latestBalance: { date: '2026-12-02', balanceCents: 11500 },
      mismatches: [],
      unresolvedDates: [],
    });
  }
});
it('ne double ni ne perd un trajet quand les références recommencent à chaque fichier', () => {
  const file = (rows: [string, string, string, string][]) =>
    ofx(rows.map(([date, amount, name, id]) => op(amount, name, '', id).replace('20261205', date)));
  const first = file([
      ['20261201', '-4', 'CB BOULANGERIE', '1'],
      ['20261203', '-1.90', 'CB BUS', '2'],
    ]),
    second = file([
      ['20261203', '-1.90', 'CB BUS', '1'],
      ['20261207', '-1.90', 'CB BUS', '2'],
    ]),
    rows = alignWithKnown(second.transactions, store(first), 'ofx'),
    known = new Set(store(first).map((k) => k.fingerprint));
  expect(rows.map((r) => known.has(r.fingerprint))).toEqual([true, false]);
  expect(rows[1].externalId).toBeNull();
});

it('ne prend pas des libellés qui se répètent pour une colonne de catégories', () => {
  const rows = Array.from(
    { length: 12 },
    (_, i) =>
      `0${(i % 9) + 1}/10/2026;${i % 2 ? 'PRLV BAILLEUR FICTIF' : 'CARTE EPICERIE FICTIVE'};${i + 3},10;`,
  );
  const { transactions, mapping } = parseDelimitedStatement(
    ['Date;Libellé;Débit;Crédit', ...rows].join('\n'),
    'r.csv',
  );
  expect(mapping?.category).toBe('');
  expect(transactions.every((t) => !t.categoryHint)).toBe(true);
});
