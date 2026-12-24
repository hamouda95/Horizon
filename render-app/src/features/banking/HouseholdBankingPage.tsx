import InfoTip from '../../components/InfoTip';
import { appCurrency, mainCurrencies } from '../../lib/currency';
import { bankName } from './account-organization';
import AccountDestination from './AccountDestination';
import { archiveStatements, readStatementFile, type ArchiveStatement } from './statement-files';
import { startingAccountsPayload } from './StartingAccountsEditor';
import { displayText, plural } from '../../lib/text';
import { ModuleDrawer, ModuleHeader, MetricStrip, ModuleTabs } from '../../components/ModuleUI';
import { currentWealth } from '../overview/overview-metrics';
import BankDuplicateReview from './BankDuplicateReview';
import ClassificationReferenceManager from '../classification/ClassificationReferenceManager';
import { referenceMatch, referenceTaxonomy } from '../classification/classification-reference';
import OperationsPage from '../operations/OperationsPage';
import { accountTypes, accountTypeName } from './account-types';
import ClassificationReview from '../classification/ClassificationReview';
import { keywordCategory, confirmedCounterpartyFlow } from '../classification/bank-classification';
import { isMemberTransfer } from '../classification/member-transfer';
import BankAccountManager from './BankAccountManager';
import { currentBalance } from './balance-check';
import {
  canonicalFingerprint,
  userFingerprints,
  overlappingAccount,
  repeatedUserOperations,
} from './bank-dedup';
import { appLocale } from '../../lib/locale';
import { useEffect, useMemo, useState } from 'react';
import { parseEuroCents } from '../../lib/money';
import { ArrowDownLeft, ArrowUpRight, Building2, CheckCircle2, FileUp, Trash2 } from 'lucide-react';
import type { Tables } from '../../lib/database.types';
import type { Entry, HouseholdPerson } from '../../hooks/household-data';
import type { FlowType } from '../../lib/flow';
import { createHouseholdClassifier } from '../classification/local-classifier';
import type { HouseholdClassifier } from '../classification/local-classifier';
import { collectPages } from '../../lib/pagination';
import {
  decodeStatementText,
  parseCsvTable,
  parseTabularTransactions,
  reconcileStatementBalances,
  inferStatementFlowType,
} from './bank-import';
import type { CsvMapping, StatementPreview, StatementTransaction } from './bank-import';
import {
  cardMerchantKey,
  matchMerchantRule,
  normalizeMerchant,
  transactionMerchantKey,
} from '../classification/merchant-knowledge';
import type { MerchantKnowledgeRule } from '../classification/merchant-knowledge';
import { supabase } from '../../lib/client';

type Category = Pick<Tables<'categories'>, 'id' | 'name' | 'kind' | 'active'>;
type Subcategory = Pick<Tables<'subcategories'>, 'id' | 'name' | 'category_id' | 'active'>;
type Account = Pick<
  Tables<'bank_accounts'>,
  | 'id'
  | 'name'
  | 'source_name'
  | 'account_type'
  | 'currency'
  | 'balance_cents'
  | 'balance_as_of'
  | 'valuation_details'
  | 'provider'
  | 'status'
  | 'owner_user_id'
  | 'owner_person_id'
> & { effective_balance_cents?: number | null };
type BankTransaction = Pick<
  Tables<'bank_transactions'>,
  | 'id'
  | 'bank_account_id'
  | 'external_id'
  | 'transaction_date'
  | 'value_date'
  | 'label'
  | 'amount_cents'
  | 'currency'
  | 'fingerprint'
  | 'created_at'
  | 'canonical_key'
  | 'occurrence_index'
  | 'source_metadata'
>;
type MerchantRule = Omit<
  Pick<
    Tables<'household_merchant_rules'>,
    | 'merchant_key'
    | 'merchant_label'
    | 'kind'
    | 'category_id'
    | 'subcategory_id'
    | 'sample_count'
    | 'flow_type'
  >,
  'kind' | 'flow_type'
> & { kind: 'income' | 'expense'; flow_type: FlowType | null };
type MerchantTrainingRow = { merchant: string; category: string; subcategory: string };
const fmt = (cents: number, currency = appCurrency()) =>
  new Intl.NumberFormat(appLocale(), { style: 'currency', currency, maximumFractionDigits: 2 }).format(
    cents / 100,
  );
const normalize = (s: string) =>
  s
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
const typeName = accountTypeName;
const fileSize = 10 * 1024 * 1024;
type DetectedSource = {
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
  const key = headerKey(value).replace(/caisse d epargne/g, '');
  return /\b(livret|epargne|savings|compte epargne)\b/.test(key);
}
function detectSource(filename: string, statement?: StatementPreview): DetectedSource {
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
  const hasSavingsActivity = hasSavingsSignal(labels);
  let type: DetectedSource['type'] = bankMatch?.[2] || 'checking';
  let explicitAccountType = filenameHasSavings || accountHasSavings || accountHasChecking;
  if (filenameHasSavings || accountHasSavings) type = 'savings';
  else if (accountHasChecking || hasCardActivity) {
    type = 'checking';
    explicitAccountType = true;
  } else if (hasSavingsActivity) {
    type = 'savings';
    explicitAccountType = true;
  } else if (/\b(cash|especes)\b/.test(descriptor)) type = 'cash';
  return { name: detectedName, type, explicitAccountType };
}
function sameDetectedBank(account: Account, detected: DetectedSource) {
  const accountSource = detectSource(account.source_name || account.name);
  return (
    accountSource.name === detected.name &&
    (!detected.explicitAccountType || account.account_type === detected.type)
  );
}
function matchExistingAccount(
  accounts: Account[],
  detected: DetectedSource,
  statementRows: StatementTransaction[],
  existingRows: BankTransaction[],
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
function suggestedCategory(
  label: string,
  kind: 'income' | 'expense',
  categories: Category[],
  classifier: HouseholdClassifier,
) {
  const learned = classifier(label, kind);
  if (learned) return learned.categoryId;
  const text = normalize(label);
  const rules: Record<string, RegExp[]> = {
    Courses: [/supermarche|market|epicerie|carrefour|auchan|lidl|aldi|intermarche|courses|alimentation/],
    Transport: [/sncf|ratp|metro|bus|essence|carburant|uber|bolt|parking|transport|auto|moto|voyage/],
    Logement: [/loyer|rent|immobilier|syndic|foncier|logement/],
    Factures: [/electricite|edf|engie|\beau\b|internet|telephone|orange|free mobile|assurance|abonnement/],
    Santé: [/pharmacie|medical|sante|medecin|dentiste/],
    Loisirs: [/restaurant|cinema|streaming|loisir|spotify|netflix|culture|sortie/],
    Salaire: [/salaire|payroll|virement employeur|remuneration/],
  };
  const options = categories.filter((category) => category.active && category.kind === kind);
  for (const category of options)
    if ((rules[category.name] || []).some((pattern) => pattern.test(text))) return category.id;
  return (
    options.find(
      (category) => normalize(category.name) === (kind === 'expense' ? 'autres depenses' : 'autres revenus'),
    )?.id ||
    options[0]?.id ||
    ''
  );
}
const bankCategoryAliases: Record<string, Record<string, string[]>> = {
  expense: {
    'vie quotidienne': ['courses', 'alimentation'],
    'loisirs et sorties': ['loisirs'],
    'auto moto': ['transport'],
    'voyages transports': ['transport'],
    'abonnements telephonie': ['factures'],
    'services financiers professionnels': ['autres depenses'],
    'virements emis': ['autres depenses'],
    'mouvements internes debiteurs': ['autres depenses'],
    'non categorise': ['autres depenses'],
  },
  income: {
    'virements recus': ['autres revenus'],
    'mouvements internes crediteurs': ['autres revenus'],
    remboursements: ['autres revenus'],
    'non categorise': ['autres revenus'],
  },
};
function suggestedStatementFlowType(
  row: StatementTransaction,
  kind: 'income' | 'expense',
  rules: MerchantKnowledgeRule[],
  accountType: Account['account_type'] | undefined,
  people: HouseholdPerson[],
): FlowType {
  const inferred = inferStatementFlowType(row, accountType);
  if (inferred === 'transfer') return inferred;
  const confirmed = confirmedCounterpartyFlow(`${row.label} ${row.suggestedLabel || ''}`, kind, rules);
  if (confirmed) return confirmed;
  if (isMemberTransfer(`${row.label} ${row.suggestedLabel || ''}`, people)) return 'transfer';
  const reference = referenceMatch(`${row.label} ${row.categoryHint || ''}`, kind);
  if (reference?.flowType) return reference.flowType;
  const rule = matchMerchantRule(`${row.label} ${row.suggestedLabel || ''}`, kind, rules);
  return rule?.flow_type || inferred;
}
function suggestClassification(
  row: StatementTransaction,
  kind: 'income' | 'expense',
  categories: Category[],
  subcategories: Subcategory[],
  classifier: HouseholdClassifier,
  merchantRules: MerchantKnowledgeRule[],
) {
  const fullLabel = `${row.label} ${row.suggestedLabel || ''}`;
  const ambiguousMerchant = Boolean(classifier.isAmbiguous?.(fullLabel, kind));
  const active = categories.filter((category) => category.active && category.kind === kind);
  const parent = normalize(row.parentCategoryHint || '');
  const leaf = normalize(row.categoryHint || '');
  const merchantRule = ambiguousMerchant ? null : matchMerchantRule(fullLabel, kind, merchantRules);
  const learned = ambiguousMerchant ? null : classifier(fullLabel, kind);
  let category = merchantRule ? active.find((item) => item.id === merchantRule.category_id) || null : null;
  if (!category) {
    const id = keywordCategory(`${fullLabel} ${row.categoryHint || ''}`, kind, categories);
    category = active.find((c) => c.id === id) || null;
  }
  if (!category && learned) category = active.find((item) => item.id === learned.categoryId) || null;
  if (!category) category = active.find((item) => normalize(item.name) === parent) || null;
  if (!category && parent) {
    const aliases = bankCategoryAliases[kind][parent] || [];
    category = active.find((item) => aliases.includes(normalize(item.name))) || null;
  }
  if (!category && leaf) category = active.find((item) => normalize(item.name) === leaf) || null;
  if (
    !category &&
    ambiguousMerchant &&
    !/restaurant|resto|supermarche|courses|alimentaire|epicerie|loisirs|cinema|voyage|transport/.test(
      normalize(`${fullLabel} ${row.categoryHint || ''}`),
    )
  )
    return { categoryId: '', subcategoryValue: '' };
  if (!category) {
    const id = suggestedCategory(`${fullLabel} ${row.categoryHint || ''}`, kind, categories, classifier);
    category = active.find((item) => item.id === id) || null;
  }
  const reference = referenceMatch(`${fullLabel} ${row.categoryHint || ''}`, kind);
  const referenceSub =
    category && reference
      ? subcategories.find(
          (item) =>
            item.active &&
            item.category_id === category.id &&
            normalize(item.name) === normalize(reference.subcategory),
        )
      : undefined;
  const usefulLeaf = Boolean(
    row.categoryHint &&
    leaf !== 'non categorise' &&
    leaf !== 'non classe' &&
    leaf !== parent &&
    leaf !== normalize(category?.name || ''),
  );
  const sourceSubcategory =
    category && usefulLeaf
      ? subcategories.find(
          (item) => item.category_id === category!.id && item.active && normalize(item.name) === leaf,
        )
      : undefined;
  const learnedSubcategory =
    category && learned?.categoryId === category.id && learned.subcategoryId
      ? subcategories.find(
          (item) => item.id === learned.subcategoryId && item.category_id === category!.id && item.active,
        )
      : undefined;
  return {
    categoryId: category?.id || '',
    subcategoryValue:
      learnedSubcategory?.id ||
      referenceSub?.id ||
      sourceSubcategory?.id ||
      (category && usefulLeaf ? `new:${row.categoryHint!.trim()}` : ''),
  };
}

type BalanceScope = Account[];
function consolidatedAmount(accounts: BalanceScope) {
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
function BankAccountConsolidation({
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
const localDate = () => {
  const now = new Date();
  return new Date(now.getTime() - now.getTimezoneOffset() * 60_000).toISOString().slice(0, 10);
};

export default function HouseholdBankingPage({
  householdId,
  userId,
  categories,
  subcategories,
  people,
  entries,
  refreshVersion,
  onImported,
  onEditEntry,
  multiCurrency = false,
}: {
  multiCurrency?: boolean;
  householdId: string;
  userId: string;
  categories: Category[];
  subcategories: Subcategory[];
  people: HouseholdPerson[];
  entries: Entry[];
  refreshVersion: number;
  onImported: () => Promise<boolean>;
  onEditEntry: (entry: Entry) => void;
}) {
  const [newCurrency, setNewCurrency] = useState(appCurrency());
  const [accountSection, setAccountSection] = useState<
    'accounts' | 'import' | 'review' | 'settings' | 'create'
  >('accounts');
  const [accounts, setAccounts] = useState<Account[]>([]),
    [transactions, setTransactions] = useState<BankTransaction[]>([]),
    [merchantRules, setMerchantRules] = useState<MerchantRule[]>([]),
    [loading, setLoading] = useState(true),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    [notice, setNotice] = useState(''),
    [fileFeedback, setFileFeedback] = useState<{ kind: 'error' | 'success'; message: string } | null>(null);
  const [operationsMonth, setOperationsMonth] = useState(localDate().slice(0, 7));
  const [manualBalance, setManualBalance] = useState('');
  const [allowCrossDuplicates, setAllowCrossDuplicates] = useState(false);
  const repeatedCount = repeatedUserOperations(accounts, transactions, userId);
  const localClassifier = useMemo(
    () => createHouseholdClassifier(categories, entries, merchantRules as MerchantKnowledgeRule[]),
    [categories, entries, merchantRules],
  );
  const [fileName, setFileName] = useState(''),
    [detailsOpen, setDetailsOpen] = useState(false),
    [preview, setPreview] = useState<StatementPreview | null>(null),
    [mapping, setMapping] = useState<CsvMapping | null>(null),
    [categoryChoice, setCategoryChoice] = useState<Record<number, string>>({}),
    [suggestedCategoryChoice, setSuggestedCategoryChoice] = useState<Record<number, string>>({}),
    [subcategoryChoice, setSubcategoryChoice] = useState<Record<number, string>>({}),
    [flowChoice, setFlowChoice] = useState<Record<number, FlowType>>({}),
    [personChoice, setPersonChoice] = useState<Record<number, string>>({}),
    [ignored, setIgnored] = useState<Set<number>>(new Set());
  const [knowledgeRows, setKnowledgeRows] = useState<MerchantTrainingRow[]>([]),
    [knowledgeFileName, setKnowledgeFileName] = useState(''),
    [knowledgeCategoryMap, setKnowledgeCategoryMap] = useState<Record<string, string>>({});
  const [archiveEntries, setArchiveEntries] = useState<ArchiveStatement[]>([]);
  const [newBalance, setNewBalance] = useState(''),
    [newBalanceDate, setNewBalanceDate] = useState(localDate());
  const [accountId, setAccountId] = useState(''),
    [ownerPersonChoice, setOwnerPersonChoice] = useState(''),
    [balanceAccountId, setBalanceAccountId] = useState(''),
    [balanceValue, setBalanceValue] = useState(''),
    [balanceDate, setBalanceDate] = useState(localDate()),
    [newName, setNewName] = useState(''),
    [newType, setNewType] = useState<
      'checking' | 'savings' | 'cash' | 'crypto' | 'investment' | 'credit' | 'other'
    >('checking'),
    [bankLabel, setBankLabel] = useState(''),
    [isHouseholdOwner, setIsHouseholdOwner] = useState(false),
    [cleanupMonth, setCleanupMonth] = useState(localDate().slice(0, 7)),
    [cleanupScope, setCleanupScope] = useState<'mine' | 'household'>('mine'),
    [cleanupAccountId, setCleanupAccountId] = useState(''),
    [cleanupConfirm, setCleanupConfirm] = useState(''),
    [cleanupOpen, setCleanupOpen] = useState(false);
  async function refresh() {
    if (!householdId) {
      setAccounts([]);
      setTransactions([]);
      setMerchantRules([]);
      setLoading(false);
      return;
    }
    setLoading(true);
    setError('');
    try {
      const [accountResult, transactionRows, householdResult] = await Promise.all([
        supabase
          .from('financial_accounts')
          .select(
            'valuation_details,effective_balance_cents,id,name,source_name,account_type,currency,balance_cents,balance_as_of,provider,status,owner_user_id,owner_person_id',
          )
          .eq('household_id', householdId)
          .order('created_at', { ascending: false }),
        collectPages(async (after) => {
          let query = supabase
            .from('bank_transactions')
            .select(
              'id,bank_account_id,external_id,transaction_date,value_date,label,amount_cents,currency,fingerprint,created_at,canonical_key,occurrence_index,source_metadata',
            )
            .eq('household_id', householdId)
            .order('id', { ascending: true })
            .limit(500);
          if (after) query = query.gt('id', after);
          const { data, error: qError } = await query;
          if (qError) throw qError;
          return (data || []) as BankTransaction[];
        }),
        supabase.from('households').select('owner_id').eq('id', householdId).maybeSingle(),
      ]);
      if (accountResult.error) throw accountResult.error;
      if (householdResult.error) throw householdResult.error;
      const { data: merchantRuleRows, error: merchantRuleError } = await supabase
        .from('household_merchant_rules')
        .select('merchant_key,merchant_label,kind,category_id,subcategory_id,sample_count,flow_type')
        .eq('household_id', householdId);
      if (merchantRuleError) throw merchantRuleError;
      setMerchantRules((merchantRuleRows || []) as MerchantRule[]);
      const accountRows = (accountResult.data || []) as Account[];
      setIsHouseholdOwner(householdResult.data?.owner_id === userId);
      setAccounts(accountRows);
      setTransactions(
        transactionRows.sort(
          (a, b) =>
            b.transaction_date.localeCompare(a.transaction_date) || b.created_at.localeCompare(a.created_at),
        ),
      );
      if (!accountId && accountRows[0]) setAccountId(accountRows[0].id);
    } catch (e) {
      setError((e as Error).message || 'Impossible de charger les comptes bancaires.');
    } finally {
      setLoading(false);
    }
  }
  useEffect(() => {
    void refresh();
  }, [householdId, refreshVersion]);

  const existingFingerprints = userFingerprints(
    accounts,
    transactions,
    userId,
    accountId,
    allowCrossDuplicates,
  );
  const selectedAccount = accounts.find((account) => account.id === accountId) || null;
  useEffect(() => {
    if (selectedAccount) setOwnerPersonChoice(selectedAccount.owner_person_id || '');
    else if (people.length === 1) setOwnerPersonChoice(people[0].id);
    else setOwnerPersonChoice('');
  }, [selectedAccount?.id]);
  const editableAccounts = accounts.filter(
    (account) => account.provider === 'import' && account.owner_user_id === userId,
  );
  const selectedBalanceAccount = editableAccounts.find((account) => account.id === balanceAccountId) || null;
  // The form starts from the balance shown everywhere, never from an older reading.
  useEffect(() => {
    const shown = selectedBalanceAccount ? currentBalance(selectedBalanceAccount, localDate()) : null;
    setBalanceValue(shown ? String(shown.cents / 100) : '');
    setBalanceDate(shown?.date || localDate());
  }, [
    selectedBalanceAccount?.id,
    selectedBalanceAccount?.balance_cents,
    selectedBalanceAccount?.balance_as_of,
    selectedBalanceAccount?.effective_balance_cents,
  ]);
  const parsed = useMemo(() => {
    if (!preview) return [];
    return (preview.format === 'csv' || preview.format === 'xlsx') && mapping
      ? parseTabularTransactions(
          preview.records,
          mapping,
          selectedAccount?.currency || appCurrency(),
          preview.format === 'csv' || preview.hasHeaders ? 2 : 1,
        )
      : preview.transactions;
  }, [preview, mapping, selectedAccount?.currency]);
  const linkedTransactionIds = useMemo(
    () => new Set(entries.flatMap((entry) => (entry.bankTransactionId ? [entry.bankTransactionId] : []))),
    [entries],
  );
  const pendingTransactions = useMemo(
    () => transactions.filter((transaction) => !linkedTransactionIds.has(transaction.id)),
    [transactions, linkedTransactionIds],
  );
  const pendingFingerprints = useMemo(
    () =>
      new Set(
        pendingTransactions
          .filter((transaction) => transaction.bank_account_id === accountId)
          .map((transaction) => canonicalFingerprint(transaction.fingerprint)),
      ),
    [pendingTransactions, accountId],
  );
  const syncablePending = useMemo(
    () =>
      pendingTransactions.filter(
        (transaction) =>
          isHouseholdOwner ||
          accounts.find((account) => account.id === transaction.bank_account_id)?.owner_user_id === userId,
      ),
    [pendingTransactions, isHouseholdOwner, accounts, userId],
  );
  const valuation = preview?.assetValuation;
  const balanceReconciliation = useMemo(() => reconcileStatementBalances(parsed), [parsed]);
  const lastOperationDate = parsed
    .filter((row) => !row.error && row.transactionDate)
    .map((row) => row.transactionDate)
    .sort()
    .at(-1);
  useEffect(() => {
    setManualBalance('');
  }, [preview]);
  const duplicateCount = parsed.filter(
    (row) =>
      (row.possibleDuplicate && ignored.has(row.rowNumber)) ||
      (existingFingerprints.has(row.fingerprint) && !pendingFingerprints.has(row.fingerprint)),
  ).length;
  const sameAccountFingerprints = new Set(
    transactions
      .filter((t) => t.bank_account_id === accountId)
      .map((t) => canonicalFingerprint(t.fingerprint)),
  );
  const complementaryCount = parsed.filter(
    (r) =>
      !r.error &&
      !ignored.has(r.rowNumber) &&
      sameAccountFingerprints.has(canonicalFingerprint(r.fingerprint)),
  ).length;
  const validCount = parsed.filter(
    (row) =>
      !row.error &&
      !ignored.has(row.rowNumber) &&
      (!existingFingerprints.has(row.fingerprint) || pendingFingerprints.has(row.fingerprint)),
  ).length;
  const canProcessStatement =
    validCount > 0 ||
    complementaryCount > 0 ||
    Boolean(valuation) ||
    Boolean(selectedAccount && balanceReconciliation?.latestBalance);
  async function chooseFile(file: File | null, fromArchive = false) {
    if (!fromArchive) setArchiveEntries([]);
    setError('');
    setNotice('');
    setFileFeedback(null);
    setFileName('');
    setPreview(null);
    setMapping(null);
    setCategoryChoice({});
    setSubcategoryChoice({});
    setFlowChoice({});
    setPersonChoice({});
    setIgnored(new Set());
    setAllowCrossDuplicates(false);
    if (!file) return;
    if (file.size > fileSize) {
      setFileFeedback({ kind: 'error', message: 'Fichier limité à 10 Mo.' });
      return;
    }
    const extension = file.name.toLowerCase().split('.').pop();
    if (!['zip', 'pdf', 'csv', 'tsv', 'txt', 'xlsx', 'xml', 'ofx', 'qfx', 'qif'].includes(extension || '')) {
      setFileFeedback({
        kind: 'error',
        message:
          'Format non pris en charge. Choisissez une archive ZIP ou un relevé CSV, Excel, CAMT, OFX, QIF ou PDF.',
      });
      return;
    }
    setBusy(true);
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      if (extension === 'zip') {
        const files = archiveStatements(bytes);
        setArchiveEntries(files);
        setFileName(file.name);
        setFileFeedback({
          kind: 'success',
          message: `${files.length} fichier${files.length > 1 ? 's' : ''} dans l’archive. Choisissez le relevé à analyser.`,
        });
        return;
      }
      const data = await readStatementFile(file.name, bytes);
      if (data.transactions.length > 10000)
        throw Error('Fichier limité à 10 000 opérations. Importez-le en plusieurs périodes.');
      const { data: taxonomy, error: taxonomyError } = data.assetValuation
        ? { data: { categories, subcategories }, error: null }
        : await supabase.rpc('ensure_classification_reference', {
            p_household_id: householdId,
            p_definitions: referenceTaxonomy(),
          });
      if (taxonomyError) throw taxonomyError;
      const ref = taxonomy as unknown as { categories: Category[]; subcategories: Subcategory[] };
      const preparedCategories = ref.categories || categories,
        preparedSubcategories = ref.subcategories || subcategories;
      const preparedClassifier = createHouseholdClassifier(preparedCategories, entries, merchantRules);
      setFileName(file.name);
      setDetailsOpen(false);
      setPreview(data);
      setMapping(data.mapping);
      const detected = detectSource(file.name, data);
      setBankLabel(detected.name);
      setNewType(detected.type);
      setNewName(data.assetValuation?.plan === 'PEE' ? 'Plan d’épargne entreprise' : typeName(detected.type));
      const matching =
        overlappingAccount(
          accounts,
          transactions,
          data.transactions.map((t) => t.fingerprint),
          userId,
        ) ||
        matchExistingAccount(
          accounts.filter((a) => a.owner_user_id === userId),
          detected,
          data.transactions,
          transactions,
        );
      setAccountId(data.assetValuation ? '' : matching?.id || '');
      const defaults: Record<number, string> = {},
        subDefaults: Record<number, string> = {},
        ignoredRows = new Set<number>();
      for (const row of data.transactions) {
        const kind = row.amountCents > 0 ? 'income' : 'expense';
        const match = suggestClassification(
          row,
          kind,
          preparedCategories,
          preparedSubcategories,
          preparedClassifier,
          merchantRules as MerchantKnowledgeRule[],
        );
        defaults[row.rowNumber] = match.categoryId;
        subDefaults[row.rowNumber] = match.subcategoryValue;
      }
      setCategoryChoice(defaults);
      setSuggestedCategoryChoice(defaults);
      setSubcategoryChoice(subDefaults);
      setIgnored(ignoredRows);
      if (data.assetValuation) {
        setFileFeedback({
          kind: 'success',
          message:
            'État de placement détecté. Choisissez le compte concerné ou créez un compte de placement, puis confirmez la valorisation.',
        });
      } else if (data.transactions.length) {
        setFileFeedback({
          kind: 'success',
          message: `${data.transactions.length} opération${data.transactions.length === 1 ? '' : 's'} détectée${data.transactions.length === 1 ? '' : 's'}. Vérifiez-les avant l’import.`,
        });
      } else setFileFeedback({ kind: 'error', message: 'Aucune opération détectée dans ce fichier.' });
      await onImported();
    } catch (e) {
      setFileFeedback({ kind: 'error', message: (e as Error).message || 'Le relevé n’a pas pu être lu.' });
    } finally {
      setBusy(false);
    }
  }
  function updateMapping(key: keyof CsvMapping, value: string) {
    if (!mapping || !preview) return;
    const next = { ...mapping, [key]: value };
    setMapping(next);
    const rows =
      preview.format === 'csv' || preview.format === 'xlsx'
        ? parseTabularTransactions(
            preview.records,
            next,
            selectedAccount?.currency || appCurrency(),
            preview.format === 'csv' || preview.hasHeaders ? 2 : 1,
          )
        : preview.transactions;
    const defaults: Record<number, string> = {},
      subDefaults: Record<number, string> = {},
      ignoredRows = new Set<number>();
    for (const row of rows) {
      const kind = row.amountCents > 0 ? 'income' : 'expense';
      const match = suggestClassification(
        row,
        kind,
        categories,
        subcategories,
        localClassifier,
        merchantRules as MerchantKnowledgeRule[],
      );
      defaults[row.rowNumber] = match.categoryId;
      subDefaults[row.rowNumber] = match.subcategoryValue;
    }
    setCategoryChoice(defaults);
    setSuggestedCategoryChoice(defaults);
    setSubcategoryChoice(subDefaults);
    setIgnored(ignoredRows);
  }
  async function chooseKnowledgeFile(file: File | null) {
    setError('');
    setNotice('');
    setKnowledgeRows([]);
    setKnowledgeFileName('');
    setKnowledgeCategoryMap({});
    if (!file) return;
    if (file.size > fileSize) {
      setError('La base ne peut pas dépasser 10 Mo.');
      return;
    }
    if (!file.name.toLowerCase().endsWith('.csv')) {
      setError('Choisissez un fichier CSV avec les colonnes Marque, Catégorie et Sous-catégorie.');
      return;
    }
    try {
      const grid = parseCsvTable(decodeStatementText(await file.arrayBuffer()));
      const normalized = grid.headers.map(normalizeMerchant);
      const find = (names: string[]) => normalized.findIndex((name) => names.includes(name));
      const merchantIndex = find(['marque', 'brand', 'merchant', 'enseigne', 'commercant', 'nom marchand']);
      const categoryIndex = find(['categorie', 'category', 'categorie principale', 'main category']);
      const subcategoryIndex = find(['sous categorie', 'subcategory', 'sub category']);
      if (merchantIndex < 0 || categoryIndex < 0) throw Error('Colonnes Marque et Catégorie introuvables.');
      const rows = grid.records
        .map((row) => ({
          merchant: (row[merchantIndex] || '').trim(),
          category: (row[categoryIndex] || '').trim(),
          subcategory: subcategoryIndex < 0 ? '' : (row[subcategoryIndex] || '').trim(),
        }))
        .filter((row) => row.merchant && row.category);
      if (!rows.length) throw Error('Aucune association marque/catégorie trouvée.');
      const categoriesMap: Record<string, string> = {};
      for (const source of new Set(rows.map((row) => row.category))) {
        const exact = categories.find(
          (category) =>
            category.active &&
            category.kind === 'expense' &&
            normalizeMerchant(category.name) === normalizeMerchant(source),
        );
        if (exact) categoriesMap[source] = exact.id;
      }
      setKnowledgeRows(rows);
      setKnowledgeFileName(file.name);
      setKnowledgeCategoryMap(categoriesMap);
    } catch (e) {
      setError((e as Error).message || 'Ce fichier de connaissance n’a pas pu être lu.');
    }
  }
  async function reloadMerchantRules() {
    const { data, error: ruleError } = await supabase
      .from('household_merchant_rules')
      .select('merchant_key,merchant_label,kind,category_id,subcategory_id,sample_count,flow_type')
      .eq('household_id', householdId);
    if (ruleError) throw ruleError;
    setMerchantRules((data || []) as MerchantRule[]);
  }
  async function importMerchantKnowledge() {
    if (!knowledgeRows.length) return;
    const groups = new Map<
      string,
      { merchant: string; rows: Array<{ categoryId: string; subcategoryId: string | null }> }
    >();
    let unmapped = 0;
    for (const row of knowledgeRows) {
      const categoryId = knowledgeCategoryMap[row.category];
      const category = categories.find(
        (item) => item.id === categoryId && item.active && item.kind === 'expense',
      );
      if (!category) {
        unmapped++;
        continue;
      }
      const key = normalizeMerchant(row.merchant);
      if (!key || key.length < 2) {
        unmapped++;
        continue;
      }
      const subcategory = row.subcategory
        ? subcategories.find(
            (item) =>
              item.active &&
              item.category_id === category.id &&
              normalizeMerchant(item.name) === normalizeMerchant(row.subcategory),
          )
        : undefined;
      const group = groups.get(key) || { merchant: row.merchant.trim(), rows: [] };
      group.rows.push({ categoryId: category.id, subcategoryId: subcategory?.id || null });
      groups.set(key, group);
    }
    const rules: Array<{
      household_id: string;
      merchant_key: string;
      merchant_label: string;
      kind: 'expense';
      category_id: string;
      subcategory_id: string | null;
      sample_count: number;
      created_by: string;
    }> = [];
    const rulesToClear = new Set<string>();
    let ambiguous = 0,
      existingConflict = 0;
    for (const [key, group] of groups) {
      const current = merchantRules.find((rule) => rule.kind === 'expense' && rule.merchant_key === key);
      const categoryIds = [...new Set(group.rows.map((row) => row.categoryId))];
      if (categoryIds.length !== 1) {
        ambiguous++;
        if (current) rulesToClear.add(key);
        continue;
      }
      const categoryId = categoryIds[0];
      const subcategoryIds = [
        ...new Set(group.rows.map((row) => row.subcategoryId).filter((id): id is string => Boolean(id))),
      ];
      const subcategoryId = subcategoryIds.length === 1 ? subcategoryIds[0] : null;
      if (current && current.category_id !== categoryId) {
        existingConflict++;
        rulesToClear.add(key);
        continue;
      }
      rules.push({
        household_id: householdId,
        merchant_key: key,
        merchant_label: group.merchant,
        kind: 'expense',
        category_id: categoryId,
        subcategory_id: subcategoryId,
        sample_count: (current?.sample_count || 0) + group.rows.length,
        created_by: userId,
      });
    }
    if (!rules.length && !rulesToClear.size) {
      setNotice(
        `Aucune règle ajoutée. ${plural(ambiguous, 'marque ambiguë', 'marques ambiguës')}, ${plural(unmapped, 'catégorie', 'catégories')} à associer, ${plural(existingConflict, 'conflit avec la mémoire actuelle', 'conflits avec la mémoire actuelle')}.`,
      );
      return;
    }
    setBusy(true);
    setError('');
    setNotice('');
    try {
      if (rulesToClear.size) {
        const { error: clearError } = await supabase
          .from('household_merchant_rules')
          .delete()
          .eq('household_id', householdId)
          .eq('kind', 'expense')
          .in('merchant_key', [...rulesToClear]);
        if (clearError) throw clearError;
      }
      if (rules.length) {
        const { error: saveError } = await supabase
          .from('household_merchant_rules')
          .upsert(rules, { onConflict: 'household_id,merchant_key,kind' });
        if (saveError) throw saveError;
      }
      await reloadMerchantRules();
      setNotice(
        `${plural(rules.length, 'marque ajoutée', 'marques ajoutées')} à la mémoire; ${plural(rulesToClear.size, 'règle ambiguë retirée', 'règles ambiguës retirées')}. ${plural(ambiguous, 'ambiguïté', 'ambiguïtés')}, ${plural(unmapped, 'catégorie non associée', 'catégories non associées')}, ${plural(existingConflict, 'conflit détecté', 'conflits détectés')}.`,
      );
      setKnowledgeRows([]);
      setKnowledgeFileName('');
    } catch (e) {
      setError((e as Error).message || 'Les règles de classement n’ont pas pu être enregistrées.');
    } finally {
      setBusy(false);
    }
  }
  async function forgetMerchantRule(merchantKey: string) {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const { error: deleteError } = await supabase
        .from('household_merchant_rules')
        .delete()
        .eq('household_id', householdId)
        .eq('merchant_key', merchantKey);
      if (deleteError) throw deleteError;
      setMerchantRules((rows) => rows.filter((rule) => rule.merchant_key !== merchantKey));
      setNotice('Règle retirée de la mémoire du foyer.');
    } catch (e) {
      setError((e as Error).message || 'Impossible de retirer cette règle.');
    } finally {
      setBusy(false);
    }
  }
  async function createAccount(e: React.FormEvent) {
    e.preventDefault();
    const name = newName.trim(),
      source = bankLabel.trim();
    if (!name || name.length > 100) {
      setError('Saisissez un nom de compte valide.');
      return;
    }
    if (source.length > 100) {
      setError('Le nom de la source ne peut pas dépasser 100 caractères.');
      return;
    }
    if (!ownerPersonChoice) {
      setError('Sélectionnez la personne titulaire du compte.');
      return;
    }
    let opening;
    try {
      opening = startingAccountsPayload([
        { id: 'new', name, type: newType, source, balance: newBalance, date: newBalanceDate },
      ])[0];
    } catch (e) {
      setError((e as Error).message);
      return;
    }
    setBusy(true);
    setError('');
    const account = {
      balance_cents: opening.balance_cents,
      balance_as_of: opening.balance_date ? opening.balance_date + 'T12:00:00.000Z' : null,
      household_id: householdId,
      owner_user_id: userId,
      owner_person_id: ownerPersonChoice,
      provider: 'import' as const,
      external_account_id: crypto.randomUUID(),
      name,
      source_name: source || name,
      account_type: newType,
      currency: multiCurrency ? newCurrency : appCurrency(),
      status: 'import' as const,
    };
    const { data, error: createError } = await supabase
      .from('bank_accounts')
      .insert(account)
      .select(
        'id,name,source_name,account_type,currency,balance_cents,balance_as_of,provider,status,owner_user_id,owner_person_id',
      )
      .single();
    if (createError) setError(createError.message);
    else {
      setAccounts((rows) => [data as Account, ...rows]);
      setAccountId(data.id);
      setBalanceAccountId(data.id);
      setNewName('');
      setBankLabel('');
      setNewBalance('');
      setNewBalanceDate(localDate());
      setNotice(
        opening.balance_cents === null
          ? 'Compte ajouté. Renseignez son solde dans « Mes comptes » ou importez un relevé contenant un solde.'
          : 'Compte ajouté avec son solde. Vos avoirs ont été actualisés.',
      );
      setAccountSection('accounts');
      await onImported();
    }
    setBusy(false);
  }
  async function saveManualBalance(e: React.FormEvent) {
    e.preventDefault();
    const account = accounts.find((row) => row.id === balanceAccountId);
    const amount = Number(balanceValue);
    const cents = Math.round(amount * 100);
    if (!account || account.owner_user_id !== userId || account.provider !== 'import') {
      setError('Choisissez un compte manuel que vous gérez.');
      return;
    }
    if (!balanceValue.trim() || !Number.isFinite(amount) || !Number.isSafeInteger(cents)) {
      setError('Saisissez un solde valide.');
      return;
    }
    if (!balanceDate) {
      setError('Indiquez la date à laquelle le solde a été relevé.');
      return;
    }
    const shown = currentBalance(account, localDate());
    if (shown && shown.cents === cents && shown.date === balanceDate) {
      setError('');
      setNotice('Ce solde est déjà celui du compte.');
      return;
    }
    setBusy(true);
    setError('');
    setNotice('');
    const { data, error: saveError } = await supabase
      .from('bank_accounts')
      .update({ balance_cents: cents, balance_as_of: new Date(`${balanceDate}T12:00:00.000Z`).toISOString() })
      .eq('id', account.id)
      .select(
        'id,name,source_name,account_type,currency,balance_cents,balance_as_of,provider,status,owner_user_id,owner_person_id',
      )
      .single();
    if (saveError)
      setError('Le solde n’a pas pu être enregistré. Vérifiez que vous êtes bien titulaire de ce compte.');
    else {
      setAccounts((rows) => rows.map((row) => (row.id === account.id ? (data as Account) : row)));
      setNotice('Solde du compte enregistré. Il est inclus dans la consolidation du foyer.');
    }
    setBusy(false);
  }
  async function cleanBankData() {
    const month = cleanupMonth ? `${cleanupMonth}-01` : null;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const { data, error: cleanupError } = await supabase.rpc('delete_bank_data', {
        p_household_id: householdId,
        p_month: month,
        p_scope: cleanupScope,
        p_bank_account_id: cleanupAccountId || null,
      });
      if (cleanupError) throw cleanupError;
      const result = data as {
        accounts_deleted: number;
        transactions_deleted: number;
        entries_deleted: number;
        balances_cleared: number;
      };
      setNotice(
        month
          ? `${plural(result.transactions_deleted, 'opération', 'opérations')} et ${plural(result.entries_deleted, 'ligne', 'lignes')} du bilan supprimées pour ${new Date(`${month}T12:00:00`).toLocaleDateString(appLocale(), { month: 'long', year: 'numeric' })}.`
          : `Données bancaires réinitialisées : ${plural(result.accounts_deleted, 'compte', 'comptes')}, ${plural(result.transactions_deleted, 'opération', 'opérations')} et ${plural(result.entries_deleted, 'ligne', 'lignes')} du bilan supprimés.`,
      );
      setCleanupOpen(false);
      setCleanupConfirm('');
      await refresh();
    } catch (e) {
      setError((e as Error).message || 'La suppression n’a pas abouti.');
    } finally {
      setBusy(false);
    }
  }
  async function syncPendingToBudget() {
    if (!syncablePending.length) return;
    setBusy(true);
    setError('');
    setNotice('');
    let imported = 0,
      duplicates = 0;
    try {
      const grouped = new Map<string, BankTransaction[]>();
      for (const transaction of syncablePending) {
        const group = grouped.get(transaction.bank_account_id) || [];
        group.push(transaction);
        grouped.set(transaction.bank_account_id, group);
      }
      for (const [bankAccountId, rows] of grouped) {
        const payload = rows.map((transaction) => {
          const kind = transaction.amount_cents > 0 ? 'income' : 'expense';
          const learned = localClassifier(transaction.label, kind);
          const categoryId =
            learned?.categoryId || suggestedCategory(transaction.label, kind, categories, localClassifier);
          if (!categoryId)
            throw Error(
              `Ajoutez d’abord une catégorie de ${kind === 'income' ? 'revenu' : 'dépense'} pour « ${transaction.label} ».`,
            );
          const learnedSubcategory = learned?.subcategoryId
            ? subcategories.find(
                (item) => item.id === learned.subcategoryId && item.category_id === categoryId && item.active,
              )
            : undefined;
          return {
            external_id: transaction.external_id,
            fingerprint: transaction.fingerprint,
            transaction_date: transaction.transaction_date,
            value_date: transaction.value_date,
            label: transaction.label,
            amount_cents: transaction.amount_cents,
            currency: transaction.currency,
            category_id: categoryId,
            subcategory_id: learnedSubcategory?.id || null,
            person_id: null,
            flow_type: suggestedStatementFlowType(
              {
                rowNumber: 0,
                transactionDate: transaction.transaction_date,
                valueDate: transaction.value_date,
                label: transaction.label,
                suggestedLabel: '',
                categoryHint: '',
                parentCategoryHint: '',
                amountCents: transaction.amount_cents,
                currency: transaction.currency,
                externalId: transaction.external_id,
                fingerprint: transaction.fingerprint,
                possibleDuplicate: false,
              },
              kind,
              merchantRules,
              accounts.find((account) => account.id === bankAccountId)?.account_type,
              people,
            ),
            source_metadata: { source: 'pending_bank_transaction_sync' },
          };
        });
        for (let offset = 0; offset < payload.length; offset += 500) {
          const { data, error: rpcError } = await supabase.rpc('import_bank_transactions', {
            p_bank_account_id: bankAccountId,
            p_transactions: payload.slice(offset, offset + 500),
          });
          if (rpcError) throw rpcError;
          const result = data as { imported: number; duplicates: number };
          imported += result.imported;
          duplicates += result.duplicates;
        }
      }
      const synced = await onImported();
      await refresh();
      setNotice(
        `${plural(imported, 'opération ajoutée', 'opérations ajoutées')} au bilan${duplicates ? `; ${plural(duplicates, 'opération déjà synchronisée', 'opérations déjà synchronisées')}` : ''}. Catégories estimées automatiquement, à vérifier dans le bilan.${synced ? '' : ' Actualisez le bilan si les chiffres ne se mettent pas à jour.'}`,
      );
    } catch (e) {
      setError((e as Error).message || 'Les opérations n’ont pas pu être ajoutées au bilan.');
    } finally {
      setBusy(false);
    }
  }
  async function importRows(reclassify = false) {
    const rows = parsed.filter(
      (row) =>
        !row.error &&
        !ignored.has(row.rowNumber) &&
        (!existingFingerprints.has(row.fingerprint) ||
          pendingFingerprints.has(row.fingerprint) ||
          sameAccountFingerprints.has(canonicalFingerprint(row.fingerprint))),
    );
    if (!rows.length && !balanceReconciliation?.latestBalance && !valuation) {
      setError('Aucune opération ni aucun solde à mettre à jour.');
      return;
    }
    if (!accountId) {
      setError('Choisissez un compte existant ou demandez explicitement la création d’un compte.');
      return;
    }
    if (rows.some((row) => row.currency !== appCurrency())) {
      setError(
        `Le budget du foyer est en ${appCurrency()}. Ce relevé contient des opérations dans une autre devise : convertissez-les avant import, ou changez la devise principale dans les préférences.`,
      );
      return;
    }
    if (!ownerPersonChoice) {
      setError('Choisissez le titulaire du compte avant de valider.');
      return;
    }
    if (rows.some((row) => !categoryChoice[row.rowNumber])) {
      setError('Choisissez une catégorie pour chaque opération sélectionnée.');
      return;
    }
    setBusy(true);
    setError('');
    setNotice('');
    let imported = 0,
      duplicates = 0,
      learnedCount = 0,
      learningConflictCount = 0,
      learningError = false;
    try {
      const detected = detectSource(fileName, preview || undefined);
      let targetAccount = selectedAccount;
      if (valuation && (targetAccount?.account_type || newType) !== 'investment' && !reclassify)
        throw Error('Choisissez un compte de placement pour enregistrer cette valorisation.');
      if (valuation && valuation.asOf > localDate())
        throw Error('La date de valorisation est dans le futur. Vérifiez le document.');
      if (
        valuation &&
        targetAccount?.balance_as_of &&
        targetAccount.balance_as_of.slice(0, 10) > valuation.asOf
      )
        throw Error(
          'Ce relevé est antérieur à la dernière valorisation du compte. Conservez la valeur la plus récente.',
        );
      if (
        targetAccount &&
        detected.explicitAccountType &&
        targetAccount.account_type !== detected.type &&
        !(valuation && reclassify)
      )
        throw Error(
          `Ce relevé semble provenir d’un compte ${typeName(detected.type).toLowerCase()}, mais le compte choisi est un ${typeName(targetAccount.account_type).toLowerCase()}. Sélectionnez un compte du bon type.`,
        );
      if (targetAccount && targetAccount.owner_person_id !== ownerPersonChoice) {
        const { data: updated, error: updateError } = await supabase
          .from('bank_accounts')
          .update({ owner_person_id: ownerPersonChoice })
          .eq('id', targetAccount.id)
          .eq('owner_user_id', userId)
          .select(
            'id,name,source_name,account_type,currency,balance_cents,balance_as_of,provider,status,owner_user_id,owner_person_id',
          )
          .maybeSingle();
        if (updateError) throw updateError;
        if (!updated)
          throw Error(
            'Vous ne pouvez pas modifier le titulaire de ce compte. Choisissez un autre compte ou demandez au titulaire de le corriger.',
          );
        targetAccount = updated as Account;
        setAccounts((current) =>
          current.map((account) => (account.id === targetAccount!.id ? targetAccount! : account)),
        );
      }
      if (!targetAccount) {
        if (accountId !== 'new') throw Error('Choisissez le compte de destination.');
        const accountType = newType;
        const name =
          newName.trim() ||
          (valuation
            ? valuation.plan === 'PEE'
              ? 'Plan d’épargne entreprise'
              : displayText(valuation.plan)
            : accountType === 'checking'
              ? 'Compte courant'
              : typeName(accountType));
        if (!ownerPersonChoice) throw Error('Sélectionnez la personne titulaire du compte.');
        const bank = bankLabel.trim() || detected.name;
        const account = {
          household_id: householdId,
          owner_user_id: userId,
          owner_person_id: ownerPersonChoice,
          provider: 'import' as const,
          external_account_id: crypto.randomUUID(),
          name: `${name} · ${bank}`.slice(0, 100),
          source_name: bank.slice(0, 100),
          account_type: accountType,
          currency: parsed[0]?.currency || appCurrency(),
          status: 'import' as const,
        };
        const { data, error: createError } = await supabase
          .from('bank_accounts')
          .insert(account)
          .select(
            'id,name,source_name,account_type,currency,balance_cents,balance_as_of,provider,status,owner_user_id,owner_person_id',
          )
          .single();
        if (createError) throw createError;
        targetAccount = data as Account;
        setAccountId(targetAccount.id);
        setAccounts((current) => [targetAccount!, ...current]);
      }
      const categoryByRow = new Map<number, Category>();
      const subcategoryByRow = new Map<number, string | null>();
      const toCreate = new Map<
        string,
        { household_id: string; category_id: string; kind: 'income' | 'expense'; name: string }
      >();
      for (const row of rows) {
        const category = categories.find((item) => item.id === categoryChoice[row.rowNumber] && item.active);
        if (!category)
          throw Error('Une catégorie sélectionnée n’est plus disponible. Actualisez la page puis réessayez.');
        categoryByRow.set(row.rowNumber, category);
        const selected = subcategoryChoice[row.rowNumber] || '';
        if (selected.startsWith('new:')) {
          const name = selected.slice(4).trim();
          if (!name || name.length > 60)
            throw Error('Une sous-catégorie doit contenir entre 1 et 60 caractères.');
          const existing = subcategories.find(
            (item) => item.category_id === category.id && normalize(item.name) === normalize(name),
          );
          if (existing) subcategoryByRow.set(row.rowNumber, existing.id);
          else {
            const key = `${category.id}|${normalize(name)}`;
            toCreate.set(key, {
              household_id: householdId,
              category_id: category.id,
              kind: category.kind as 'income' | 'expense',
              name,
            });
            subcategoryByRow.set(row.rowNumber, null);
          }
        } else if (selected) {
          const existing = subcategories.find(
            (item) => item.id === selected && item.category_id === category.id,
          );
          if (!existing) throw Error('Une sous-catégorie ne correspond pas à la catégorie choisie.');
          subcategoryByRow.set(row.rowNumber, existing.id);
        } else subcategoryByRow.set(row.rowNumber, null);
      }
      let resolvedSubcategories = subcategories;
      if (toCreate.size) {
        const { error: createError } = await supabase
          .from('subcategories')
          .upsert([...toCreate.values()], { onConflict: 'category_id,name', ignoreDuplicates: true });
        if (createError) throw createError;
        const { data, error: fetchError } = await supabase
          .from('subcategories')
          .select('id,name,category_id,active')
          .eq('household_id', householdId);
        if (fetchError) throw fetchError;
        resolvedSubcategories = (data || []) as Subcategory[];
        for (const row of rows) {
          if (
            subcategoryByRow.get(row.rowNumber) !== null ||
            !subcategoryChoice[row.rowNumber]?.startsWith('new:')
          )
            continue;
          const category = categoryByRow.get(row.rowNumber)!;
          const name = subcategoryChoice[row.rowNumber].slice(4).trim();
          const match = resolvedSubcategories.find(
            (item) => item.category_id === category.id && normalize(item.name) === normalize(name),
          );
          if (!match) throw Error(`La sous-catégorie « ${name} » n’a pas pu être créée.`);
          subcategoryByRow.set(row.rowNumber, match.id);
        }
      }
      for (let offset = 0; offset < rows.length; offset += 500) {
        const chunk = rows
          .slice(offset, offset + 500)
          .map((row) => ({
            external_id: row.externalId,
            fingerprint: row.fingerprint,
            transaction_date: row.transactionDate,
            value_date: row.valueDate,
            label: row.label,
            amount_cents: row.amountCents,
            currency: row.currency,
            category_id: categoryChoice[row.rowNumber],
            subcategory_id: subcategoryByRow.get(row.rowNumber) || null,
            person_id: personChoice[row.rowNumber] || null,
            flow_type:
              flowChoice[row.rowNumber] ||
              suggestedStatementFlowType(
                row,
                row.amountCents > 0 ? 'income' : 'expense',
                merchantRules,
                targetAccount.account_type,
                people,
              ),
            source_metadata: {
              occurrence_index: Number(row.fingerprint.match(/\|occurrence:([0-9]+)$/)?.[1] || 1),
              duplicate_override: allowCrossDuplicates,
              format: preview?.format || 'unknown',
              suggested_label: row.suggestedLabel || null,
              category_hint: row.categoryHint || null,
              parent_category_hint: row.parentCategoryHint || null,
              reference: row.externalId || null,
              row_number: row.rowNumber,
              balance_cents: row.balanceCents ?? null,
            },
          }));
        const { data, error: rpcError } = await supabase.rpc('import_bank_transactions', {
          p_bank_account_id: targetAccount.id,
          p_transactions: chunk,
        });
        if (rpcError) throw rpcError;
        const result = data as { imported: number; duplicates: number };
        imported += result.imported;
        duplicates += result.duplicates;
      }
      const correctionGroups = new Map<
        string,
        Array<{ categoryId: string; subcategoryId: string | null; label: string; kind: 'income' | 'expense' }>
      >();
      for (const row of rows) {
        if (categoryChoice[row.rowNumber] === suggestedCategoryChoice[row.rowNumber]) continue;
        const merchantKey = cardMerchantKey(row.label);
        const category = categoryByRow.get(row.rowNumber);
        if (!merchantKey || !category) continue;
        const group = correctionGroups.get(merchantKey) || [];
        group.push({
          categoryId: category.id,
          subcategoryId: subcategoryByRow.get(row.rowNumber) || null,
          label: row.label,
          kind: category.kind as 'income' | 'expense',
        });
        correctionGroups.set(merchantKey, group);
      }
      const learnedRules = [];
      for (const [merchantKey, group] of correctionGroups) {
        const categoriesForKey = [...new Set(group.map((item) => item.categoryId))];
        const kindsForKey = [...new Set(group.map((item) => item.kind))];
        if (categoriesForKey.length !== 1 || kindsForKey.length !== 1) continue;
        const categoryId = categoriesForKey[0],
          kind = kindsForKey[0];
        const subcategoriesForKey = [
          ...new Set(group.map((item) => item.subcategoryId).filter((id): id is string => Boolean(id))),
        ];
        const existing = merchantRules.find(
          (rule) => rule.merchant_key === merchantKey && rule.kind === kind,
        );
        if (existing && existing.category_id !== categoryId) {
          learningConflictCount++;
          continue;
        }
        learnedRules.push({
          household_id: householdId,
          merchant_key: merchantKey,
          merchant_label: existing?.merchant_label || group[0].label.slice(0, 120),
          kind,
          category_id: categoryId,
          subcategory_id: subcategoriesForKey.length === 1 ? subcategoriesForKey[0] : null,
          sample_count: (existing?.sample_count || 0) + group.length,
          created_by: userId,
          updated_at: new Date().toISOString(),
        });
      }
      if (learnedRules.length) {
        try {
          const { error: learnError } = await supabase
            .from('household_merchant_rules')
            .upsert(learnedRules, { onConflict: 'household_id,merchant_key,kind' });
          if (learnError) throw learnError;
          learnedCount = learnedRules.length;
          await reloadMerchantRules();
        } catch {
          learningError = true;
        }
      }
      const flowRuleGroups = new Map<
        string,
        { flowType: FlowType; kind: 'income' | 'expense'; categoryId: string; label: string; count: number }
      >();
      for (const row of rows) {
        const category = categoryByRow.get(row.rowNumber);
        if (!category) continue;
        const kind = category.kind as 'income' | 'expense';
        const suggested = suggestedStatementFlowType(
          row,
          kind,
          merchantRules,
          targetAccount.account_type,
          people,
        );
        const chosen = flowChoice[row.rowNumber] || suggested;
        if (chosen === suggested) continue;
        const key = cardMerchantKey(row.label) || transactionMerchantKey(row.label);
        if (!key) continue;
        const groupKey = kind + '|' + key;
        const old = flowRuleGroups.get(groupKey);
        if (old && (old.flowType !== chosen || old.categoryId !== category.id)) {
          flowRuleGroups.delete(groupKey);
          continue;
        }
        flowRuleGroups.set(groupKey, {
          flowType: chosen,
          kind,
          categoryId: category.id,
          label: row.label,
          count: (old?.count || 0) + 1,
        });
      }
      if (flowRuleGroups.size) {
        const learnedFlowRules = [...flowRuleGroups].map(([groupKey, group]) => {
          const key = groupKey.slice(groupKey.indexOf('|') + 1);
          const existing = merchantRules.find(
            (rule) => rule.merchant_key === key && rule.kind === group.kind,
          );
          return {
            household_id: householdId,
            merchant_key: key,
            merchant_label: existing?.merchant_label || group.label.slice(0, 120),
            kind: group.kind,
            category_id: existing?.category_id || group.categoryId,
            subcategory_id: existing?.subcategory_id || null,
            flow_type: group.flowType,
            sample_count: (existing?.sample_count || 0) + group.count,
            created_by: userId,
            updated_at: new Date().toISOString(),
          };
        });
        try {
          const { error: flowLearnError } = await supabase
            .from('household_merchant_rules')
            .upsert(learnedFlowRules, { onConflict: 'household_id,merchant_key,kind' });
          if (flowLearnError) throw flowLearnError;
          learnedCount += learnedFlowRules.length;
          await reloadMerchantRules();
        } catch {
          learningError = true;
        }
      }
      // A file without any balance uses the one typed once in the preview, dated at its last operation.
      const typedBalance = typedBalanceCents(manualBalance),
        statementBalance = valuation
          ? { date: valuation.asOf, balanceCents: valuation.grossCents }
          : (balanceReconciliation?.latestBalance ??
            (typedBalance !== null && lastOperationDate
              ? { date: lastOperationDate, balanceCents: typedBalance }
              : undefined));
      if (
        statementBalance &&
        (!targetAccount.balance_as_of || statementBalance.date >= targetAccount.balance_as_of.slice(0, 10))
      ) {
        const balanceDate = statementBalance.date || new Date().toISOString();
        const { error: balanceError } = await supabase
          .from('bank_accounts')
          .update({
            balance_cents: statementBalance.balanceCents,
            balance_as_of: balanceDate,
            ...(valuation
              ? { valuation_details: valuation, ...(reclassify ? { account_type: 'investment' } : {}) }
              : {}),
          })
          .eq('id', targetAccount.id);
        if (balanceError) throw balanceError;
        setAccounts((current) =>
          current.map((account) =>
            account.id === targetAccount.id
              ? { ...account, balance_cents: statementBalance.balanceCents, balance_as_of: balanceDate }
              : account,
          ),
        );
      }
      const synced = await onImported();
      setNotice(
        `${valuation ? 'Valorisation enregistrée dans les avoirs, sans création de revenu ni de dépense. ' : statementBalance ? 'Solde du relevé traité. ' : ''}${complementaryCount ? `${plural(complementaryCount, 'opération existante examinée', 'opérations existantes examinées')} : informations manquantes complétées, corrections conservées. ` : ''}${synced ? `${plural(imported, 'opération ajoutée', 'opérations ajoutées')} au bilan; ${plural(duplicates, 'doublon ignoré', 'doublons ignorés')}.` : `Import validé : ${plural(imported, 'opération', 'opérations')}. Actualisez le bilan si les chiffres ne se mettent pas à jour.`}${learnedCount ? ` ${plural(learnedCount, 'règle mémorisée', 'règles mémorisées')}.` : ''}${learningConflictCount ? ` ${plural(learningConflictCount, 'règle contradictoire non remplacée', 'règles contradictoires non remplacées')}.` : ''}${learningError ? ' La mémoire n’a pas pu être mise à jour.' : ''}${!statementBalance && targetAccount.balance_cents === null ? ' Aucun solde détecté : ouvrez « Mes comptes », puis « Renseigner le solde » pour compléter vos avoirs.' : ''}`,
      );
      setPreview(null);
      setMapping(null);
      setFileName('');
      await refresh();
    } catch (e) {
      setError((e as Error).message || 'L’import a échoué. Vérifiez l’historique avant de relancer.');
    } finally {
      setBusy(false);
    }
  }
  const mappingFields: [keyof CsvMapping, string, boolean][] = [
    ['date', 'Date', true],
    ['valueDate', 'Date valeur', false],
    ['label', 'Libellé', true],
    ['suggestedLabel', 'Libellé suggéré', false],
    ['amount', 'Montant signé', false],
    ['debit', 'Débit', false],
    ['credit', 'Crédit', false],
    ['parentCategory', 'Catégorie parente', false],
    ['category', 'Catégorie', false],
    ['balance', 'Solde', false],
    ['reference', 'Référence', false],
    ['currency', 'Devise', false],
  ];
  const knowledgeCategories = [...new Set(knowledgeRows.map((row) => row.category))];
  const wealth = currentWealth(
    accounts.map((a) => ({ ...a, balance_cents: a.effective_balance_cents ?? a.balance_cents })),
  );
  const euroWealth = wealth.find((w) => w.currency === appCurrency());
  return (
    <div
      className={'module-page accounts-workspace ' + (accountSection === 'create' ? 'bank-create-mode' : '')}
    >
      <ModuleHeader
        title="Comptes et avoirs"
        actions={
          <>
            <button className="secondary" onClick={() => setAccountSection('import')}>
              Importer un relevé
            </button>
            <button className="primary" onClick={() => setAccountSection('create')}>
              + Ajouter un compte
            </button>
          </>
        }
      />
      <MetricStrip
        items={[
          {
            label: 'Avoirs connus en euros',
            value: loading ? '—' : euroWealth?.known ? fmt(euroWealth.total) : 'À renseigner',
            hint: wealth.length > 1 ? 'Autres devises dans la liste' : 'Crédits exclus',
          },
          {
            label: 'Comptes',
            value: loading ? '—' : String(accounts.length),
            hint: 'Courant, épargne, espèces et placements',
          },
          {
            label: 'Soldes à compléter',
            value: loading ? '—' : String(accounts.filter((a) => a.balance_cents === null).length),
            hint: 'Aucun solde manquant assimilé à zéro',
          },
        ]}
      />
      <ModuleTabs
        items={[
          { id: 'accounts', label: 'Mes comptes' },
          { id: 'import', label: 'Importer' },
          { id: 'review', label: 'Catégorisation' },
          { id: 'settings', label: 'Avancé' },
        ]}
        value={accountSection === 'create' ? 'accounts' : accountSection}
        onChange={setAccountSection}
      />
      {error && (
        <div className="error" role="alert">
          {displayText(error)}
        </div>
      )}
      {notice && (
        <div className="notice" role="status">
          {displayText(notice)}
          <button onClick={() => setNotice('')} aria-label="Fermer">
            ×
          </button>
        </div>
      )}
      {syncablePending.length > 0 && (
        <div className="bank-sync-pending" role="status">
          <span>
            <b>
              {syncablePending.length} opération{syncablePending.length === 1 ? '' : 's'} importée
              {syncablePending.length === 1 ? '' : 's'} absente{syncablePending.length === 1 ? '' : 's'} du
              bilan.
            </b>{' '}
            Catégories suggérées automatiquement.
          </span>
          <button
            type="button"
            className="bank-sync-action"
            disabled={busy}
            onClick={() => void syncPendingToBudget()}
          >
            {busy ? 'Synchronisation…' : 'Ajouter au bilan'}
          </button>
        </div>
      )}
      {repeatedCount > 0 && (
        <div className="notice" role="status">
          {plural(repeatedCount, 'opération répétée', 'opérations répétées')} sur vos comptes. Vérifiez les
          fiches ci-dessous ; vous pouvez les modifier ou les fusionner.
        </div>
      )}
      {accountSection === 'review' && (
        <>
          <BankDuplicateReview
            transactions={transactions}
            accounts={accounts}
            entries={entries}
            householdId={householdId}
            userId={userId}
            onChanged={async () => {
              await onImported();
              await refresh();
            }}
          />
          <ClassificationReferenceManager
            householdId={householdId}
            userId={userId}
            categories={categories}
            subcategories={subcategories}
            rules={merchantRules}
            onChanged={async () => {
              await onImported();
              await refresh();
            }}
          />
          <ClassificationReview
            people={people}
            subcategories={subcategories}
            entries={entries}
            categories={categories}
            rules={merchantRules}
            householdId={householdId}
            onChanged={async () => {
              await onImported();
              await refresh();
            }}
          />
        </>
      )}
      {(accountSection === 'accounts' || accountSection === 'create') && (
        <BankAccountManager
          loading={loading}
          accounts={accounts}
          people={people}
          userId={userId}
          householdId={householdId}
          onChanged={async () => {
            await refresh();
            await onImported();
          }}
        />
      )}
      {accountSection === 'settings' && (
        <details className="card product-panel bank-knowledge">
          <summary>Mémoire des marques · {merchantRules.length}</summary>
          <p>Importez votre référentiel pour mieux classer les prochains relevés.</p>
          <label className="bank-dropzone">
            <FileUp size={20} />
            <b>{knowledgeFileName || 'Choisir une base CSV'}</b>
            <small>Marque · Catégorie · Sous-catégorie</small>
            <input
              disabled={busy}
              type="file"
              accept=".csv,text/csv"
              onChange={(e) => void chooseKnowledgeFile(e.target.files?.[0] || null)}
            />
          </label>
          {knowledgeRows.length > 0 && (
            <>
              <div className="bank-knowledge-mappings">
                {knowledgeCategories.map((source) => (
                  <label key={source}>
                    {source}
                    <select
                      value={knowledgeCategoryMap[source] || ''}
                      onChange={(e) =>
                        setKnowledgeCategoryMap((current) => ({ ...current, [source]: e.target.value }))
                      }
                    >
                      <option value="">Ignorer</option>
                      {categories
                        .filter((category) => category.active && category.kind === 'expense')
                        .map((category) => (
                          <option key={category.id} value={category.id}>
                            {displayText(category.name)}
                          </option>
                        ))}
                    </select>
                  </label>
                ))}
              </div>
              <small>
                {knowledgeRows.length} exemples lus. Seules les marques et catégories sont mémorisées, jamais
                les montants, dates, lieux ou noms.
              </small>
              <button
                className="secondary"
                type="button"
                disabled={busy}
                onClick={() => void importMerchantKnowledge()}
              >
                {busy ? 'Enregistrement…' : 'Ajouter à la mémoire du foyer'}
              </button>
            </>
          )}
          {merchantRules.length > 0 && (
            <div className="bank-knowledge-rules">
              {merchantRules.map((rule) => (
                <div key={`${rule.kind}:${rule.merchant_key}`}>
                  <span>
                    <b>{displayText(rule.merchant_label)}</b>
                    <small>
                      {categories.find((category) => category.id === rule.category_id)?.name || 'Catégorie'}
                      {rule.subcategory_id
                        ? ` · ${subcategories.find((item) => item.id === rule.subcategory_id)?.name || ''}`
                        : ''}{' '}
                      · {rule.sample_count} exemple{rule.sample_count === 1 ? '' : 's'}
                    </small>
                  </span>
                  <button
                    className="textbtn"
                    type="button"
                    disabled={busy}
                    onClick={() => void forgetMerchantRule(rule.merchant_key)}
                    aria-label={displayText(`Oublier ${rule.merchant_label}`)}
                  >
                    Oublier
                  </button>
                </div>
              ))}
            </div>
          )}
        </details>
      )}
      {accountSection === 'settings' && accounts.length > 0 && (
        <section className="card product-panel">
          <div className="sectionhead">
            <h2>Soldes</h2>
          </div>
          <BankAccountConsolidation
            accounts={accounts.map((a) => ({
              ...a,
              balance_cents: a.effective_balance_cents ?? a.balance_cents,
            }))}
            userId={userId}
            people={people}
          />
          {editableAccounts.length > 0 && (
            <form className="bank-balance-form" onSubmit={saveManualBalance}>
              <div className="bank-balance-title">
                <h3>Modifier un solde</h3>
              </div>
              <label>
                Compte
                <select value={balanceAccountId} onChange={(e) => setBalanceAccountId(e.target.value)}>
                  {editableAccounts.map((account) => (
                    <option value={account.id} key={account.id}>
                      {displayText(account.name)}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Solde (€)
                <input
                  type="number"
                  inputMode="decimal"
                  min="-1000000000"
                  max="1000000000"
                  step="0.01"
                  required
                  value={balanceValue}
                  onChange={(e) => setBalanceValue(e.target.value)}
                  placeholder="2 450,00"
                />
              </label>
              <label>
                Au
                <input
                  type="date"
                  required
                  value={balanceDate}
                  onChange={(e) => setBalanceDate(e.target.value)}
                />
              </label>
              <button className="secondary" type="submit" disabled={busy || !selectedBalanceAccount}>
                {busy ? '…' : 'Enregistrer'}
              </button>
            </form>
          )}
        </section>
      )}
      {accountSection === 'import' && (
        <section className="card product-panel bank-import-panel">
          <div className="sectionhead">
            <div>
              <span className="overline">Import intelligent</span>
              <h2>Importer un relevé</h2>
            </div>
            <FileUp size={20} />
          </div>
          <label className="bank-dropzone">
            <FileUp size={23} />
            <b>{fileName || 'Choisir un relevé'}</b>
            <small>Csv · tsv · Excel · camt · ofx · qif · pdf · zip</small>
            <small className="bank-local-note">
              Lecture locale. Vérifiez les opérations avant de confirmer. Les PDF scannés nécessitent un
              export texte ou bancaire.
            </small>
            <input
              disabled={busy}
              type="file"
              accept=".zip,.csv,.tsv,.txt,.xlsx,.xml,.ofx,.qfx,.qif,.pdf,application/zip,text/csv,text/tab-separated-values,text/plain,application/xml,text/xml,application/x-ofx,application/pdf,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
              onChange={(e) => {
                const file = e.currentTarget.files?.[0] || null;
                e.currentTarget.value = '';
                void chooseFile(file);
              }}
            />
          </label>
          {archiveEntries.length > 0 && (
            <section className="archive-file-list" aria-label="Relevés dans l’archive">
              <InfoTip>
                Traitez chaque relevé séparément pour choisir le bon compte. Les doublons seront contrôlés à
                chaque import.
              </InfoTip>
              {archiveEntries.map((entry, i) => (
                <button
                  key={entry.name}
                  className="secondary"
                  disabled={busy}
                  onClick={() =>
                    void chooseFile(
                      new File(
                        [entry.bytes.slice().buffer as ArrayBuffer],
                        entry.name.split('/').pop() || `releve-${i}`,
                      ),
                      true,
                    )
                  }
                >
                  {displayText(entry.name)}
                </button>
              ))}
            </section>
          )}
          {preview?.format === 'pdf' && !valuation && (
            <p className="notice" role="status">
              Extraction PDF : vérifiez les dates, les montants et le sens débit/crédit. Les lignes ambiguës
              sont exclues. Le solde doit être confirmé depuis la banque.
            </p>
          )}
          {fileFeedback && (
            <div
              className={fileFeedback.kind === 'error' ? 'error' : 'notice'}
              role={fileFeedback.kind === 'error' ? 'alert' : 'status'}
            >
              {displayText(fileFeedback.message)}
            </div>
          )}
          {preview && (
            <>
              <AccountDestination
                accounts={editableAccounts}
                people={people}
                bank={bankLabel}
                setBank={setBankLabel}
                accountId={accountId}
                setAccountId={(id) => {
                  setAccountId(id);
                  setError('');
                  const a = accounts.find((a) => a.id === id);
                  if (a) setBankLabel(a.source_name || '');
                }}
                owner={ownerPersonChoice}
                setOwner={setOwnerPersonChoice}
                newName={newName}
                setNewName={setNewName}
                newType={newType}
                setNewType={setNewType}
                valuation={Boolean(valuation)}
                busy={busy}
                onReclassify={() => void importRows(true)}
              />
              {valuation && (
                <section className="valuation-preview">
                  <h3>
                    Valorisation du placement au{' '}
                    {new Date(valuation.asOf + 'T12:00:00').toLocaleDateString(appLocale())}
                  </h3>
                  <p>
                    <b>Valeur brute retenue : {fmt(valuation.grossCents)}</b>
                  </p>
                  {valuation.estimatedNetCents !== null && (
                    <p>Net estimé : {fmt(valuation.estimatedNetCents)} · information, sans ajout au total</p>
                  )}
                  {valuation.lockedCents !== null && (
                    <p>Part bloquée au relevé : {fmt(valuation.lockedCents)}</p>
                  )}
                  {valuation.gainLossCents !== null && (
                    <p>
                      Plus ou moins-value latente : {fmt(valuation.gainLossCents)} · déjà comprise dans la
                      valeur
                    </p>
                  )}
                  <p>
                    Les fonds et les échéances sont des détails du même placement. Ils ne sont pas ajoutés une
                    deuxième fois. Ce relevé ne contient pas un historique d’opérations.
                  </p>
                  {valuation.releaseNotes.length > 0 && (
                    <details>
                      <summary>Informations de déblocage à confirmer</summary>
                      {valuation.releaseNotes.map((n, i) => (
                        <p key={i}>{displayText(n)}</p>
                      ))}
                      <p>Dates reproduites depuis le document ; aucun déblocage automatique.</p>
                    </details>
                  )}
                </section>
              )}
              <div className="bank-auto-summary">
                <div className="bank-auto-summary-copy">
                  <b>
                    {valuation
                      ? 'Une valorisation, aucune opération'
                      : `${validCount} nouvelle${validCount > 1 ? 's' : ''} opération${validCount > 1 ? 's' : ''}`}
                  </b>
                  {complementaryCount > 0 && (
                    <small>
                      {plural(
                        complementaryCount,
                        'opération existante à vérifier pour complément',
                        'opérations existantes à vérifier pour complément',
                      )}
                    </small>
                  )}
                  {!valuation && !balanceReconciliation?.latestBalance && lastOperationDate && (
                    <label className="bank-manual-balance">
                      <small>
                        Aucun solde dans ce fichier. Solde du compte au{' '}
                        {new Date(lastOperationDate + 'T12:00:00').toLocaleDateString(appLocale())}{' '}
                        (facultatif, visible dans votre appli bancaire)
                      </small>
                      <input
                        inputMode="decimal"
                        placeholder="ex. 1 250,00"
                        value={manualBalance}
                        onChange={(e) => setManualBalance(e.target.value)}
                        aria-invalid={
                          manualBalance.trim() !== '' && typedBalanceCents(manualBalance) === null
                        }
                      />
                    </label>
                  )}
                  {balanceReconciliation?.latestBalance && (
                    <small>
                      Solde détecté : {fmt(balanceReconciliation.latestBalance.balanceCents)} au{' '}
                      {new Date(balanceReconciliation.latestBalance.date + 'T12:00:00').toLocaleDateString(
                        appLocale(),
                      )}
                    </small>
                  )}
                  <small>
                    {bankLabel || detectSource(fileName, preview || undefined).name}
                    {selectedAccount
                      ? ` · ${selectedAccount.name}`
                      : ' · choisissez le compte de destination'}
                    {duplicateCount
                      ? ` · ${duplicateCount} doublon${duplicateCount > 1 ? 's' : ''} ignoré${duplicateCount > 1 ? 's' : ''}`
                      : ''}
                    {parsed.some((row) => row.error)
                      ? ` · ${parsed.filter((row) => row.error).length} ligne${parsed.filter((row) => row.error).length > 1 ? 's' : ''} à vérifier`
                      : ''}
                  </small>
                </div>
                <button
                  className="primary"
                  type="button"
                  disabled={
                    busy ||
                    !canProcessStatement ||
                    !accountId ||
                    !ownerPersonChoice ||
                    Boolean(valuation && selectedAccount && selectedAccount.account_type !== 'investment') ||
                    Boolean(valuation && accountId === 'new' && newType !== 'investment')
                  }
                  onClick={() => void importRows()}
                >
                  <CheckCircle2 size={16} />
                  {busy
                    ? 'Traitement…'
                    : valuation
                      ? 'Enregistrer la valorisation'
                      : validCount
                        ? 'Importer et compléter'
                        : 'Compléter le relevé'}
                </button>
              </div>
              {balanceReconciliation && (
                <details className="bank-advanced bank-balance-details">
                  <summary>Soldes du relevé</summary>
                  <small
                    className="bank-local-note"
                    role={
                      balanceReconciliation.mismatches.length || balanceReconciliation.unresolvedDates.length
                        ? 'alert'
                        : 'status'
                    }
                  >
                    {balanceReconciliation.checkedIntervals
                      ? `Solde : ${balanceReconciliation.matchedIntervals}/${balanceReconciliation.checkedIntervals} intervalles réconciliés.`
                      : 'Solde détecté, mais pas assez de dates pour le réconcilier.'}
                    {balanceReconciliation.mismatches.length
                      ? ` ${plural(balanceReconciliation.mismatches.length, 'écart à vérifier', 'écarts à vérifier')}.`
                      : ''}
                    {balanceReconciliation.unresolvedDates.length
                      ? ` Dates de solde à vérifier : ${balanceReconciliation.unresolvedDates.join(', ')}.`
                      : ''}
                    {balanceReconciliation.conflictingSnapshots
                      .filter((item) => item.candidateBalancesCents.length > 1)
                      .map(
                        (item) =>
                          ` Valeurs divergentes le ${item.date}: ${item.candidateBalancesCents.map((value) => fmt(value)).join(' / ')}${item.selectedBalanceCents !== null ? ` (${fmt(item.selectedBalanceCents)} retenu par réconciliation)` : ''}.`,
                      )
                      .join('')}
                  </small>
                </details>
              )}
              {!valuation && (
                <label className="bank-duplicate-override">
                  <input
                    type="checkbox"
                    checked={allowCrossDuplicates}
                    onChange={(e) => setAllowCrossDuplicates(e.target.checked)}
                  />{' '}
                  Autoriser les opérations identiques présentes sur un autre de mes comptes (comptes
                  réellement distincts).
                </label>
              )}
              {(preview.format === 'csv' || preview.format === 'xlsx') && (
                <details
                  className="bank-advanced"
                  open={
                    !mapping?.date ||
                    !mapping?.label ||
                    (!mapping?.amount && !mapping?.debit && !mapping?.credit) ||
                    parsed.some((row) => row.error)
                  }
                >
                  <summary>Colonnes csv</summary>
                  {(!mapping?.date ||
                    !mapping?.label ||
                    (!mapping?.amount && !mapping?.debit && !mapping?.credit)) && (
                    <p className="bank-local-note">Confirmez date, libellé et montant pour continuer.</p>
                  )}
                  <div className="bank-mapping">
                    {mappingFields.map(([key, label, required]) => (
                      <label key={key}>
                        {displayText(label)}
                        {required && ' *'}
                        <select
                          value={mapping?.[key] || ''}
                          onChange={(e) => updateMapping(key, e.target.value)}
                        >
                          <option value="">{required ? 'Choisir une colonne' : 'Ignorer'}</option>
                          {preview.headers.map((header, index) => (
                            <option key={index} value={String(index)}>
                              {displayText(header)}
                            </option>
                          ))}
                        </select>
                      </label>
                    ))}
                  </div>
                </details>
              )}
              {parsed.length > 0 && (
                <details className="bank-advanced">
                  <summary>Vérifier et corriger les opérations ({parsed.length})</summary>
                  <div className="bank-preview-table">
                    <div className="bank-preview-row bank-preview-title">
                      <span>Inclure</span>
                      <span>Date opération</span>
                      <span>Libellé</span>
                      <span>Montant</span>
                      <span>Catégorie et sous-catégorie</span>
                    </div>
                    {parsed.map((row) => {
                      const kind = row.amountCents > 0 ? 'income' : 'expense';
                      const duplicate =
                        existingFingerprints.has(row.fingerprint) &&
                        !pendingFingerprints.has(row.fingerprint);
                      const needsBudgetSync =
                        existingFingerprints.has(row.fingerprint) && pendingFingerprints.has(row.fingerprint);
                      const chosenCategory = categories.find(
                        (category) => category.id === categoryChoice[row.rowNumber] && category.kind === kind,
                      );
                      const sourceSubcategory = row.categoryHint?.trim() || '';
                      const sourceKey = normalize(sourceSubcategory);
                      const createSubcategoryValue = `new:${sourceSubcategory}`;
                      const createSubcategory = Boolean(
                        chosenCategory &&
                        sourceSubcategory &&
                        sourceSubcategory.length <= 60 &&
                        sourceKey !== 'non categorise' &&
                        sourceKey !== 'non classe' &&
                        sourceKey !== normalize(row.parentCategoryHint || '') &&
                        sourceKey !== normalize(chosenCategory.name),
                      );
                      return (
                        <div
                          className={'bank-preview-row ' + (row.error ? 'row-invalid' : '')}
                          key={row.rowNumber}
                        >
                          <span>
                            {row.error ? (
                              <small>{row.error}</small>
                            ) : duplicate ? (
                              <small>Déjà au bilan</small>
                            ) : (
                              <>
                                <input
                                  type="checkbox"
                                  aria-label={displayText(`Importer ${row.label}`)}
                                  checked={!ignored.has(row.rowNumber)}
                                  onChange={(e) =>
                                    setIgnored((current) => {
                                      const next = new Set(current);
                                      if (e.target.checked) next.delete(row.rowNumber);
                                      else next.add(row.rowNumber);
                                      return next;
                                    })
                                  }
                                />
                                {needsBudgetSync && <small>À ajouter au bilan</small>}
                                {row.possibleDuplicate && (
                                  <small>
                                    Opération identique le même jour : elle est comptée deux fois, décochez-la
                                    seulement s’il s’agit d’un doublon
                                  </small>
                                )}
                              </>
                            )}
                          </span>
                          <span>
                            {row.transactionDate
                              ? new Date(`${row.transactionDate}T12:00:00`).toLocaleDateString(appLocale())
                              : row.error}
                          </span>
                          <span title={displayText(row.label)}>
                            {row.label || '—'}
                            {row.valueDate && row.valueDate !== row.transactionDate && (
                              <small>
                                Valeur :{' '}
                                {new Date(`${row.valueDate}T12:00:00`).toLocaleDateString(appLocale())}
                              </small>
                            )}
                          </span>
                          <strong className={kind === 'income' ? 'positive' : 'negative'}>
                            {row.amountCents > 0 ? '+' : '−'}
                            {fmt(Math.abs(row.amountCents), row.currency)}
                          </strong>
                          <div className="bank-category-picks">
                            <select
                              aria-label={displayText(
                                `Catégorie pour ${row.label || `ligne ${row.rowNumber}`}`,
                              )}
                              value={categoryChoice[row.rowNumber] || ''}
                              onChange={(e) => {
                                setCategoryChoice((current) => ({
                                  ...current,
                                  [row.rowNumber]: e.target.value,
                                }));
                                setSubcategoryChoice((current) => ({ ...current, [row.rowNumber]: '' }));
                              }}
                              disabled={Boolean(row.error) || duplicate}
                            >
                              <option value="">Choisir une catégorie</option>
                              {categories
                                .filter((category) => category.active && category.kind === kind)
                                .map((category) => (
                                  <option value={category.id} key={category.id}>
                                    {displayText(category.name)}
                                  </option>
                                ))}
                            </select>
                            <select
                              aria-label={displayText(
                                `Sous-catégorie pour ${row.label || `ligne ${row.rowNumber}`}`,
                              )}
                              value={subcategoryChoice[row.rowNumber] || ''}
                              onChange={(e) =>
                                setSubcategoryChoice((current) => ({
                                  ...current,
                                  [row.rowNumber]: e.target.value,
                                }))
                              }
                              disabled={Boolean(row.error) || duplicate || !chosenCategory}
                            >
                              <option value="">Sans sous-catégorie</option>
                              {subcategories
                                .filter((item) => item.active && item.category_id === chosenCategory?.id)
                                .map((item) => (
                                  <option value={item.id} key={item.id}>
                                    {displayText(item.name)}
                                  </option>
                                ))}
                              {createSubcategory && (
                                <option value={createSubcategoryValue}>Créer « {sourceSubcategory} »</option>
                              )}
                            </select>
                            <label className="bank-flow-choice">
                              <span className="sr-only">Nature du mouvement</span>
                              <select
                                aria-label="Nature du mouvement"
                                value={
                                  flowChoice[row.rowNumber] ||
                                  suggestedStatementFlowType(
                                    row,
                                    kind,
                                    merchantRules,
                                    selectedAccount?.account_type || newType,
                                    people,
                                  )
                                }
                                onChange={(e) =>
                                  setFlowChoice((current) => ({
                                    ...current,
                                    [row.rowNumber]: e.target.value as FlowType,
                                  }))
                                }
                                disabled={Boolean(row.error) || duplicate}
                              >
                                <option value="standard">{kind === 'income' ? 'Revenu' : 'Dépense'}</option>
                                <option value="transfer">Transfert interne</option>
                                <option value="refund">Remboursement</option>
                                <option value="savings">Mouvement d’épargne</option>
                                <option value="investment">Versement / retrait de placement</option>
                                <option value="review">À vérifier</option>
                              </select>
                            </label>
                            <select
                              aria-label={displayText(
                                `Personne concernée pour ${row.label || `ligne ${row.rowNumber}`}`,
                              )}
                              value={personChoice[row.rowNumber] || ''}
                              onChange={(e) =>
                                setPersonChoice((current) => ({
                                  ...current,
                                  [row.rowNumber]: e.target.value,
                                }))
                              }
                              disabled={Boolean(row.error) || duplicate}
                            >
                              <option value="">Foyer</option>
                              {people
                                .filter((person) => person.active)
                                .map((person) => (
                                  <option key={person.id} value={person.id}>
                                    {displayText(person.name)}
                                  </option>
                                ))}
                            </select>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </details>
              )}
              <button
                className="textbtn"
                type="button"
                disabled={busy}
                onClick={() => {
                  setPreview(null);
                  setFileName('');
                  setMapping(null);
                }}
              >
                Annuler
              </button>
            </>
          )}
        </section>
      )}
      {accountSection === 'create' && (
        <ModuleDrawer title="Ajouter un compte" onClose={() => setAccountSection('accounts')}>
          {error && (
            <p className="error" role="alert">
              {displayText(error)}
            </p>
          )}
          <form className="product-form bank-account-form" onSubmit={createAccount}>
            <label>
              Nom
              <input
                required
                maxLength={100}
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                placeholder="Compte courant principal"
              />
            </label>
            <label>
              Banque ou organisme
              <input
                list="create-account-banks"
                maxLength={100}
                value={bankLabel}
                onChange={(e) => setBankLabel(e.target.value)}
                placeholder="Rechercher ou saisir une banque"
              />
              <datalist id="create-account-banks">
                {[...new Set(accounts.map((a) => bankName(a.source_name)))]
                  .filter((b) => b !== 'Banque ou source à préciser')
                  .map((b) => (
                    <option key={b} value={b} />
                  ))}
              </datalist>
            </label>
            <label>
              Titulaire
              <select
                required
                value={ownerPersonChoice}
                onChange={(e) => setOwnerPersonChoice(e.target.value)}
              >
                <option value="">Choisir une personne</option>
                {people
                  .filter((person) => person.active)
                  .map((person) => (
                    <option key={person.id} value={person.id}>
                      {displayText(person.name)}
                    </option>
                  ))}
              </select>
            </label>
            {multiCurrency && (
              <label>
                Devise du compte
                <select value={newCurrency} onChange={(e) => setNewCurrency(e.target.value)}>
                  {mainCurrencies.map((c) => (
                    <option key={c.code} value={c.code}>
                      {c.code} · {displayText(c.label)}
                      {c.code === appCurrency() ? ' (principale)' : ''}
                    </option>
                  ))}
                </select>
              </label>
            )}
            <label>
              Nature du compte
              <select value={newType} onChange={(e) => setNewType(e.target.value as typeof newType)}>
                {accountTypes.map(([value, label]) => (
                  <option key={value} value={value}>
                    {displayText(label)}
                  </option>
                ))}
              </select>
            </label>
            <label>
              {newType === 'credit' ? 'Reste à rembourser (€)' : 'Solde à la date choisie (€)'}
              <input
                inputMode="decimal"
                value={newBalance}
                onChange={(e) => setNewBalance(e.target.value)}
                placeholder="Facultatif, à renseigner plus tard"
              />
            </label>
            <label>
              Date du solde
              <input
                type="date"
                required={Boolean(newBalance.trim())}
                max={localDate()}
                value={newBalanceDate}
                onChange={(e) => setNewBalanceDate(e.target.value)}
              />
            </label>
            <p>
              Solde de fin de journée. Ce montant représente ce que vous possédez déjà : il ne crée ni revenu
              ni dépense.
            </p>
            <button className="primary" disabled={busy}>
              Ajouter
            </button>
          </form>
        </ModuleDrawer>
      )}
      {accountSection === 'import' && (
        <details className="card product-panel">
          <summary>Historique des opérations importées</summary>
          <OperationsPage
            householdId={householdId}
            entries={entries.filter((e) => e.bankTransactionId)}
            categories={categories}
            people={people}
            month={operationsMonth}
            setMonth={setOperationsMonth}
            onEdit={onEditEntry}
            onChanged={async () => {
              await onImported();
              await refresh();
            }}
          />
        </details>
      )}

      {accountSection === 'settings' && (
        <section className="bank-danger-zone" aria-labelledby="bank-danger-title">
          <div className="bank-danger-heading">
            <span className="bank-danger-icon">
              <Trash2 size={18} />
            </span>
            <div>
              <span className="overline">Zone sensible</span>
              <h2 id="bank-danger-title">Supprimer des données bancaires</h2>
              <p>Ces actions retirent aussi du bilan les opérations importées concernées.</p>
            </div>
          </div>
          {!cleanupOpen ? (
            <button className="bank-danger-button" type="button" onClick={() => setCleanupOpen(true)}>
              Gérer les suppressions
            </button>
          ) : (
            <div className="bank-cleanup-form">
              <label>
                Période
                <select value={cleanupMonth} onChange={(e) => setCleanupMonth(e.target.value)}>
                  <option value="">Tout l’historique</option>
                  {[
                    ...new Set([
                      localDate().slice(0, 7),
                      ...transactions.map((row) => row.transaction_date.slice(0, 7)),
                    ]),
                  ]
                    .sort((a, b) => b.localeCompare(a))
                    .map((month) => (
                      <option key={month} value={month}>
                        {new Date(`${month}-01T12:00:00`).toLocaleDateString(appLocale(), {
                          month: 'long',
                          year: 'numeric',
                        })}
                      </option>
                    ))}
                </select>
              </label>
              {isHouseholdOwner && (
                <label>
                  Portée
                  <select
                    value={cleanupScope}
                    onChange={(e) => {
                      setCleanupScope(e.target.value as 'mine' | 'household');
                      setCleanupAccountId('');
                    }}
                  >
                    <option value="mine">Comptes gérés par moi</option>
                    <option value="household">Tout le foyer</option>
                  </select>
                </label>
              )}
              <label>
                Compte
                <select value={cleanupAccountId} onChange={(e) => setCleanupAccountId(e.target.value)}>
                  <option value="">Tous les comptes de la portée</option>
                  {accounts
                    .filter((account) => cleanupScope === 'household' || account.owner_user_id === userId)
                    .map((account) => (
                      <option key={account.id} value={account.id}>
                        {displayText(account.name)} · {account.source_name || typeName(account.account_type)}
                      </option>
                    ))}
                </select>
              </label>
              <div className="bank-cleanup-explainer">
                {cleanupMonth ? (
                  <>
                    Supprime les opérations du mois choisi et leurs lignes importées dans le bilan. Les
                    comptes restent en place. Un solde daté de ce mois sera effacé.
                  </>
                ) : (
                  <>
                    Réinitialise les comptes, soldes, opérations importées et lignes liées à la portée choisie
                    {cleanupAccountId ? ' pour ce compte' : ' pour tous ces comptes'}.
                  </>
                )}
              </div>
              <label>
                Pour confirmer, saisissez <b>{cleanupMonth ? 'supprimer' : 'réinitialiser'}</b>
                <input
                  value={cleanupConfirm}
                  onChange={(e) => setCleanupConfirm(e.target.value)}
                  autoComplete="off"
                  placeholder={displayText(cleanupMonth ? 'supprimer' : 'réinitialiser')}
                />
              </label>
              <div className="bank-cleanup-actions">
                <button
                  className="bank-danger-button"
                  type="button"
                  disabled={busy || cleanupConfirm !== (cleanupMonth ? 'supprimer' : 'réinitialiser')}
                  onClick={() => void cleanBankData()}
                >
                  <Trash2 size={15} />
                  {busy ? 'Suppression…' : cleanupMonth ? 'Supprimer la période' : 'Tout réinitialiser'}
                </button>
                <button
                  className="secondary"
                  type="button"
                  disabled={busy}
                  onClick={() => {
                    setCleanupOpen(false);
                    setCleanupConfirm('');
                  }}
                >
                  Annuler
                </button>
              </div>
              <small>
                {isHouseholdOwner && cleanupScope === 'household'
                  ? 'En tant que propriétaire, vous agissez sur tous les comptes du foyer.'
                  : 'Vous agissez sur les comptes que vous gérez dans l’application.'}{' '}
                Cette suppression est définitive.
              </small>
            </div>
          )}
        </section>
      )}
    </div>
  );
}
/** Reads a balance typed by the user: spaces, euro sign and a leading minus are accepted. */
export function typedBalanceCents(value: string): number | null {
  const compact = value.replace(/[\s  €]/g, '');
  if (!compact) return null;
  const cents = parseEuroCents(compact.replace(/^[+−-]/, ''));
  return cents === null ? null : /^[−-]/.test(compact) ? -cents : cents;
}
