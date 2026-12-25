import { expect, it } from 'vitest';
import { strToU8, zipSync } from 'fflate';
import { alignWithKnown, type KnownTransaction } from './bank-dedup';
import { inferStatementFlowType, parseDelimitedStatement, parseXlsxStatement } from './bank-import';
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
  const cell = (r: string, v: string) => `<c r="${r}" t="inlineStr"><is><t>${v}</t></is></c>`,
    sheet = `<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData><row>${cell('A1', 'Banque')}</row><row>${cell('A2', 'Date')}${cell('B2', 'Libellé')}${cell('C2', 'Montant')}</row><row>${cell('A3', '05/12/2026')}${cell('B3', 'PAIN')}<c r="C3"><v>-35.200000000000003</v></c></row></sheetData></worksheet>`,
    preview = parseXlsxStatement(
      zipSync({
        'xl/worksheets/sheet1.xml': strToU8(sheet),
        'xl/workbook.xml': strToU8(
          '<workbook xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="A" sheetId="1" r:id="rId1"/></sheets></workbook>',
        ),
        'xl/_rels/workbook.xml.rels': strToU8(
          '<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>',
        ),
      }),
    );
  expect(preview.transactions.map((t) => [t.rowNumber, t.amountCents])).toEqual([[3, -3520]]);
  expect(preview.firstRowNumber).toBe(3);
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
