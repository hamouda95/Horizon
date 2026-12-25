import type { StatementPreview, StatementTransaction } from './bank-import';

// Reconnaît d'où vient un relevé : quelle banque, quel type de compte, et quel compte déjà créé dans le foyer.

type SourceAccount = { id: string; name: string; source_name: string | null; account_type: string };
const normalize = (s: string) =>
  s
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
export type DetectedSource = {
  name: string;
  type: 'checking' | 'savings' | 'cash' | 'crypto' | 'investment' | 'credit' | 'other';
  explicitAccountType: boolean;
};
const knownBankSources: [
  RegExp,
  string,
  'checking' | 'savings' | 'cash' | 'crypto' | 'investment' | 'credit' | 'other',
][] = [
  [/bourso|boursorama/, 'BoursoBank', 'checking'],
  [/revolut/, 'Revolut', 'checking'],
  [/credit.?agricole/, 'Crédit Agricole', 'checking'],
  [/banque.?postale/, 'La Banque Postale', 'checking'],
  [/fortuneo/, 'Fortuneo', 'checking'],
  [/bnp|paribas/, 'BNP Paribas', 'checking'],
  [/societe.?generale|\bsg\b/, 'Société Générale', 'checking'],
  [/caisse(?: d)?.?epargne/, 'Caisse d’Épargne', 'checking'],
  [/hello.?bank/, 'Hello bank!', 'checking'],
  [/\blcl\b/, 'LCL', 'checking'],
  [/\bn26\b/, 'N26', 'checking'],
  [/\bwise\b/, 'Wise', 'checking'],
  [/binance|coinbase|crypto/, 'Crypto', 'crypto'],
];
function headerKey(value: string) {
  return normalize(value)
    .replace(/[^a-z0-9]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}
function hasSavingsSignal(value: string) {
  const key = headerKey(value).replace(/caisses? (?:d )?epargne/g, ' ');
  return /\b(livret|epargne|savings|compte epargne)\b/.test(key);
}
/** Banque et type de compte d'un relevé, d'après son nom de fichier puis son contenu. */
export function detectSource(filename: string, statement?: StatementPreview): DetectedSource {
  if (statement?.assetValuation)
    return { name: statement.assetValuation.source, type: 'investment', explicitAccountType: true };
  const filenameKey = normalize(filename),
    headers = statement?.headers || [],
    records = statement?.records || [];
  const accountNameIndex = headers.findIndex((header) =>
    /^(libelle compte|nom compte|account name|account label|bank name|banque)$/.test(headerKey(header)),
  );
  const accountNames =
    accountNameIndex < 0 ? [] : records.map((row) => (row[accountNameIndex] || '').trim()).filter(Boolean);
  const accountNameCounts = new Map<string, number>();
  let accountName = '',
    accountNameCount = 0;
  for (const value of accountNames) {
    const count = (accountNameCounts.get(value) || 0) + 1;
    accountNameCounts.set(value, count);
    if (count > accountNameCount) {
      accountName = value;
      accountNameCount = count;
    }
  }
  const filenameBank = knownBankSources.find(([pattern]) => pattern.test(filenameKey));
  const contentBank = knownBankSources.find(([pattern]) => pattern.test(normalize(accountName)));
  const bankMatch = filenameBank || contentBank;
  const detectedName =
    bankMatch?.[1] ||
    accountName ||
    filename
      .replace(/\.(csv|tsv|txt|xlsx|xml|ofx|qfx|qif)$/i, '')
      .replace(/[_-]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim() ||
    'Relevé importé';
  const descriptor = normalize([filename, accountName].join(' '));
  const filenameHasSavings = hasSavingsSignal(filename);
  const accountHasSavings = hasSavingsSignal(accountName);
  const accountHasChecking = /\b(compte courant|checking)\b/.test(headerKey(accountName));
  const labelColumn = statement?.mapping.label;
  const labels = labelColumn
    ? records
        .slice(0, 2000)
        .map((row) => row[Number(labelColumn)] || '')
        .join(' ')
    : '';
  const hasCardActivity = /\b(carte|cb|paiement carte)\b/.test(normalize(labels));
  const hasEverydayActivity = /\b(prlv|prelevement|salaire|loyer|cheque|retrait)\b/.test(normalize(labels));
  const hasSavingsActivity = hasSavingsSignal(labels);
  let type: DetectedSource['type'] = bankMatch?.[2] || 'checking';
  let explicitAccountType = filenameHasSavings || accountHasSavings || accountHasChecking;
  if (filenameHasSavings || accountHasSavings) type = 'savings';
  else if (accountHasChecking || hasCardActivity) {
    type = 'checking';
    if (hasCardActivity) explicitAccountType = true;
  } else if (hasSavingsActivity && !hasEverydayActivity) {
    // Les libellés ne donnent qu'un indice : un compte courant verse aussi sur un livret.
    type = 'savings';
  } else if (/\b(cash|especes)\b/.test(descriptor)) type = 'cash';
  return { name: detectedName, type, explicitAccountType };
}
function sameDetectedBank(account: SourceAccount, detected: DetectedSource) {
  const accountSource = detectSource(account.source_name || account.name);
  return (
    accountSource.name === detected.name &&
    (!detected.explicitAccountType || account.account_type === detected.type)
  );
}
/** Compte du foyer auquel appartient un relevé ; null si aucun ou si plusieurs conviennent autant. */
export function matchExistingAccount<T extends SourceAccount>(
  accounts: T[],
  detected: DetectedSource,
  statementRows: StatementTransaction[],
  existingRows: { bank_account_id: string; fingerprint: string }[],
) {
  const candidates = accounts.filter((account) => sameDetectedBank(account, detected));
  if (candidates.length === 1) return candidates[0] || null;
  if (!candidates.length) return null;
  const fingerprints = new Set(statementRows.map((row) => row.fingerprint));
  const ranked = candidates
    .map((account) => ({
      account,
      overlap: existingRows.reduce(
        (count, row) =>
          count + (row.bank_account_id === account.id && fingerprints.has(row.fingerprint) ? 1 : 0),
        0,
      ),
    }))
    .sort((a, b) => b.overlap - a.overlap);
  return ranked[0].overlap > 0 && ranked[0].overlap > (ranked[1]?.overlap || 0) ? ranked[0].account : null;
}
