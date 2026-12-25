import { shortDate } from '../../lib/dates';
import { errorMessage } from '../../lib/errors';
import { CheckCircle2, FileUp } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import InfoTip from '../../components/InfoTip';
import { MetricStrip, ModuleDrawer, ModuleHeader, ModuleTabs } from '../../components/ModuleUI';
import type { Entry, HouseholdPerson } from '../../hooks/household-data';
import { supabase } from '../../lib/client';
import { appCurrency, mainCurrencies } from '../../lib/currency';
import type { Tables } from '../../lib/database.types';
import { localToday } from '../../lib/dates';
import type { FlowType } from '../../lib/flow';
import { appLocale } from '../../lib/locale';
import { parseEuroCents } from '../../lib/money';
import { collectPages } from '../../lib/pagination';
import { displayText, plural } from '../../lib/text';
import ClassificationReferenceManager from '../classification/ClassificationReferenceManager';
import ClassificationReview from '../classification/ClassificationReview';
import { referenceTaxonomy } from '../classification/classification-reference';
import {
  allocationFor,
  outdatedRules,
  rulesFromCorrections,
  type Classified,
} from '../classification/learning';
import { createHouseholdClassifier } from '../classification/local-classifier';
import type { MerchantKnowledgeRule } from '../classification/merchant-knowledge';
import { deleteRules, loadRules, saveRules } from '../classification/rule-store';
import OperationsPage from '../operations/OperationsPage';
import { currentWealth } from '../overview/overview-metrics';
import AccountConsolidation from './AccountConsolidation';
import AccountDestination from './AccountDestination';
import BankAccountManager from './BankAccountManager';
import BankDataCleanup from './BankDataCleanup';
import BankDuplicateReview from './BankDuplicateReview';
import MerchantKnowledgeImport from './MerchantKnowledgeImport';
import { startingAccountsPayload } from './StartingAccountsEditor';
import { bankName } from './account-organization';
import { accountTypeName, accountTypes } from './account-types';
import { currentBalance } from './balance-check';
import {
  canonicalFingerprint,
  overlappingAccount,
  repeatedUserOperations,
  userFingerprints,
  alignWithKnown,
} from './bank-dedup';
import type { CsvMapping, StatementPreview, StatementTransaction } from './bank-import';
import { parseTabularTransactions, reconcileStatementBalances } from './bank-import';
import {
  rowLabel,
  ruleForRow,
  suggestClassification,
  suggestedCategory,
  suggestedStatementFlowType,
} from './statement-classification';
import { archiveStatements, readStatementFile, type ArchiveStatement } from './statement-files';
import { detectSource, matchExistingAccount } from './statement-source';

// Page « Comptes et avoirs » : comptes, import d'un relevé (lecture, aperçu, corrections, validation) et réglages.
// La lecture des fichiers est dans bank-import.ts, le classement proposé dans statement-classification.ts.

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
  onLearn,
  onDraft,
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
  /** Retient une correction groupée faite dans l'historique importé. */
  onLearn: (corrected: Entry[]) => Promise<void>;
  /** Prévient l'app qu'un relevé est en cours de vérification : la page est alors gardée quand on va ailleurs. */
  onDraft?: (open: boolean) => void;
}) {
  const [newCurrency, setNewCurrency] = useState(appCurrency());
  const [accountSection, setAccountSection] = useState<
    'accounts' | 'import' | 'review' | 'settings' | 'create'
  >('accounts');
  const [accounts, setAccounts] = useState<Account[]>([]),
    [transactions, setTransactions] = useState<BankTransaction[]>([]),
    [merchantRules, setMerchantRules] = useState<MerchantKnowledgeRule[]>([]),
    [loading, setLoading] = useState(true),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    [notice, setNotice] = useState(''),
    [fileFeedback, setFileFeedback] = useState<{ kind: 'error' | 'success'; message: string } | null>(null);
  const [operationsMonth, setOperationsMonth] = useState(localToday().slice(0, 7));
  const [manualBalance, setManualBalance] = useState('');
  const [allowCrossDuplicates, setAllowCrossDuplicates] = useState(false);
  const repeatedCount = repeatedUserOperations(accounts, transactions, userId);
  const localClassifier = useMemo(
    () => createHouseholdClassifier(categories, entries, merchantRules),
    [categories, entries, merchantRules],
  );
  const [fileName, setFileName] = useState(''),
    [preview, setPreview] = useState<StatementPreview | null>(null),
    [mapping, setMapping] = useState<CsvMapping | null>(null),
    [categoryChoice, setCategoryChoice] = useState<Record<number, string>>({}),
    [suggestedCategoryChoice, setSuggestedCategoryChoice] = useState<Record<number, string>>({}),
    [subcategoryChoice, setSubcategoryChoice] = useState<Record<number, string>>({}),
    [suggestedSubcategoryChoice, setSuggestedSubcategoryChoice] = useState<Record<number, string>>({}),
    [flowChoice, setFlowChoice] = useState<Record<number, FlowType>>({}),
    [personChoice, setPersonChoice] = useState<Record<number, string>>({}),
    [ignored, setIgnored] = useState<Set<number>>(new Set());
  const drafting = preview !== null;
  useEffect(() => onDraft?.(drafting), [drafting]);
  const [archiveEntries, setArchiveEntries] = useState<ArchiveStatement[]>([]);
  const [newBalance, setNewBalance] = useState(''),
    [newBalanceDate, setNewBalanceDate] = useState(localToday());
  const [accountId, setAccountId] = useState(''),
    [ownerPersonChoice, setOwnerPersonChoice] = useState(''),
    [balanceAccountId, setBalanceAccountId] = useState(''),
    [balanceValue, setBalanceValue] = useState(''),
    [balanceDate, setBalanceDate] = useState(localToday()),
    [newName, setNewName] = useState(''),
    [newType, setNewType] = useState<
      'checking' | 'savings' | 'cash' | 'crypto' | 'investment' | 'credit' | 'other'
    >('checking'),
    [bankLabel, setBankLabel] = useState(''),
    [isHouseholdOwner, setIsHouseholdOwner] = useState(false);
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
      setMerchantRules(await loadRules(householdId));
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
      setError(errorMessage(e, 'Impossible de charger les comptes bancaires.'));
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
    const shown = selectedBalanceAccount ? currentBalance(selectedBalanceAccount, localToday()) : null;
    setBalanceValue(shown ? String(shown.cents / 100) : '');
    setBalanceDate(shown?.date || localToday());
  }, [
    selectedBalanceAccount?.id,
    selectedBalanceAccount?.balance_cents,
    selectedBalanceAccount?.balance_as_of,
    selectedBalanceAccount?.effective_balance_cents,
  ]);
  const readRows = useMemo(() => {
    if (!preview) return [];
    return (preview.format === 'csv' || preview.format === 'xlsx') && mapping
      ? parseTabularTransactions(
          preview.records,
          mapping,
          selectedAccount?.currency || appCurrency(),
          preview.firstRowNumber,
        )
      : preview.transactions;
  }, [preview, mapping, selectedAccount?.currency]);
  // Rows this account already holds take their stored identity, even when another export words them differently.
  const parsed = useMemo(
    () =>
      alignWithKnown(
        readRows,
        transactions.filter((transaction) => transaction.bank_account_id === accountId),
        preview?.format,
      ),
    [readRows, transactions, accountId, preview?.format],
  );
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
          merchantRules,
        );
        defaults[row.rowNumber] = match.categoryId;
        subDefaults[row.rowNumber] = match.subcategoryValue;
      }
      setCategoryChoice(defaults);
      setSuggestedCategoryChoice(defaults);
      setSubcategoryChoice(subDefaults);
      setSuggestedSubcategoryChoice(subDefaults);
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
          message: `${plural(data.transactions.length, 'opération détectée', 'opérations détectées')}. Vérifiez avant d’importer.`,
        });
      } else setFileFeedback({ kind: 'error', message: 'Aucune opération détectée dans ce fichier.' });
      await onImported();
    } catch (e) {
      setFileFeedback({ kind: 'error', message: errorMessage(e, 'Le relevé n’a pas pu être lu.') });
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
            preview.firstRowNumber,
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
        merchantRules,
      );
      defaults[row.rowNumber] = match.categoryId;
      subDefaults[row.rowNumber] = match.subcategoryValue;
    }
    setCategoryChoice(defaults);
    setSuggestedCategoryChoice(defaults);
    setSubcategoryChoice(subDefaults);
    setSuggestedSubcategoryChoice(subDefaults);
    setIgnored(ignoredRows);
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
      setError(errorMessage(e));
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
    if (createError) setError(errorMessage(createError));
    else {
      setAccounts((rows) => [data as Account, ...rows]);
      setAccountId(data.id);
      setBalanceAccountId(data.id);
      setNewName('');
      setBankLabel('');
      setNewBalance('');
      setNewBalanceDate(localToday());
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
    const shown = currentBalance(account, localToday());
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
          const cents = Math.abs(transaction.amount_cents);
          const learned = localClassifier(transaction.label, kind, cents);
          const categoryId =
            learned?.categoryId ||
            suggestedCategory(transaction.label, kind, categories, localClassifier, cents);
          if (!categoryId)
            throw Error(
              `Ajoutez d’abord une catégorie de ${kind === 'income' ? 'revenu' : 'dépense'} pour « ${transaction.label} ».`,
            );
          const learnedSubcategory = learned?.subcategoryId
            ? subcategories.find(
                (item) => item.id === learned.subcategoryId && item.category_id === categoryId && item.active,
              )
            : undefined;
          const row: StatementTransaction = {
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
          };
          const flowType = suggestedStatementFlowType(
            row,
            kind,
            merchantRules,
            accounts.find((account) => account.id === bankAccountId)?.account_type,
            people,
          );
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
            flow_type: flowType,
            income_allocation: allocationFor(
              ruleForRow(row, merchantRules),
              transaction.transaction_date,
              flowType,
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
      setError(errorMessage(e, 'Les opérations n’ont pas pu être ajoutées au bilan.'));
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
      learningError = false;
    try {
      const detected = detectSource(fileName, preview || undefined);
      let targetAccount = selectedAccount;
      if (valuation && (targetAccount?.account_type || newType) !== 'investment' && !reclassify)
        throw Error('Choisissez un compte de placement pour enregistrer cette valorisation.');
      if (valuation && valuation.asOf > localToday())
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
      const accountType = targetAccount.account_type;
      const suggestedFlow = (row: StatementTransaction) =>
        suggestedStatementFlowType(
          row,
          row.amountCents > 0 ? 'income' : 'expense',
          merchantRules,
          accountType,
          people,
        );
      const chosenFlow = (row: StatementTransaction) => flowChoice[row.rowNumber] || suggestedFlow(row);
      for (let offset = 0; offset < rows.length; offset += 500) {
        const chunk = rows.slice(offset, offset + 500).map((row) => ({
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
          flow_type: chosenFlow(row),
          income_allocation: allocationFor(
            ruleForRow(row, merchantRules),
            row.transactionDate,
            chosenFlow(row),
          ),
          // Nom affiché et classé ; le libellé d'origine ci-dessus sert à reconnaître les doublons.
          entry_label: rowLabel(row),
          source_metadata: {
            occurrence_index: Number(row.fingerprint.match(/\|occurrence:([0-9]+)$/)?.[1] || 1),
            duplicate_override: allowCrossDuplicates,
            format: preview?.format || 'unknown',
            suggested_label: row.suggestedLabel || null,
            category_hint: row.categoryHint || null,
            parent_category_hint: row.parentCategoryHint || null,
            reference: row.externalId || row.reference || null,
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
      // Chaque ligne corrigée dans l'aperçu est retenue, même si elle contredit une ancienne règle.
      const classified = (row: StatementTransaction): Classified => ({
        id: row.fingerprint,
        kind: row.amountCents > 0 ? 'income' : 'expense',
        label: rowLabel(row),
        amount: Math.abs(row.amountCents),
        date: row.transactionDate,
        categoryId: categoryChoice[row.rowNumber],
        subcategoryId: subcategoryByRow.get(row.rowNumber) || null,
        flowType: chosenFlow(row),
        incomeAllocation: allocationFor(ruleForRow(row, merchantRules), row.transactionDate, chosenFlow(row)),
      });
      const corrected = rows
        .filter(
          (row) =>
            categoryChoice[row.rowNumber] !== suggestedCategoryChoice[row.rowNumber] ||
            (subcategoryChoice[row.rowNumber] || '') !== (suggestedSubcategoryChoice[row.rowNumber] || '') ||
            chosenFlow(row) !== suggestedFlow(row),
        )
        .map(classified);
      // Les autres lignes du fichier comptent aussi : corriger un petit remboursement ne doit pas déclasser le salaire.
      const history = [...entries, ...rows.map(classified)];
      const learnedRules = rulesFromCorrections(corrected, merchantRules, history);
      if (learnedRules.length) {
        try {
          await saveRules(householdId, userId, learnedRules);
          await deleteRules(householdId, outdatedRules(corrected, learnedRules, merchantRules));
          learnedCount = learnedRules.length;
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
        `${valuation ? 'Valorisation enregistrée dans les avoirs, sans création de revenu ni de dépense. ' : statementBalance ? 'Solde du relevé traité. ' : ''}${complementaryCount ? `${plural(complementaryCount, 'opération existante examinée', 'opérations existantes examinées')} : informations manquantes complétées, corrections conservées. ` : ''}${synced ? `${plural(imported, 'opération ajoutée', 'opérations ajoutées')} au bilan; ${plural(duplicates, 'doublon ignoré', 'doublons ignorés')}.` : `Import validé : ${plural(imported, 'opération', 'opérations')}. Actualisez le bilan si les chiffres ne se mettent pas à jour.`}${learnedCount ? ` ${plural(learnedCount, 'règle mémorisée', 'règles mémorisées')}.` : ''}${learningError ? ' La mémoire n’a pas pu être mise à jour.' : ''}${!statementBalance && targetAccount.balance_cents === null ? ' Aucun solde détecté : ouvrez « Mes comptes », puis « Renseigner le solde » pour compléter vos avoirs.' : ''}`,
      );
      setPreview(null);
      setMapping(null);
      setFileName('');
      setFileFeedback(null);
      await refresh();
    } catch (e) {
      setError(errorMessage(e, 'L’import a échoué. Vérifiez l’historique avant de relancer.'));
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
        <MerchantKnowledgeImport
          householdId={householdId}
          userId={userId}
          categories={categories}
          subcategories={subcategories}
          merchantRules={merchantRules}
          setMerchantRules={setMerchantRules}
          busy={busy}
          setBusy={setBusy}
          setError={setError}
          setNotice={setNotice}
        />
      )}
      {accountSection === 'settings' && accounts.length > 0 && (
        <section className="card product-panel">
          <div className="sectionhead">
            <h2>Soldes</h2>
          </div>
          <AccountConsolidation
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
                        {balanceReconciliation
                          ? 'Soldes du fichier incomplets.'
                          : 'Aucun solde dans ce fichier.'}{' '}
                        Solde du compte au{' '}
                        {new Date(lastOperationDate + 'T12:00:00').toLocaleDateString(appLocale())}{' '}
                        (facultatif, visible dans votre appli bancaire)
                      </small>
                      <input
                        className="plain-field"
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
                          ` Valeurs divergentes le ${shortDate(item.date)} : ${item.candidateBalancesCents.map((value) => fmt(value)).join(' / ')}${item.selectedBalanceCents !== null ? ` (${fmt(item.selectedBalanceCents)} retenu par réconciliation)` : ''}.`,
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
                          <span title={displayText(rowLabel(row))}>
                            {rowLabel(row) || '—'}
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
                max={localToday()}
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
            onLearn={onLearn}
            onChanged={async () => {
              await onImported();
              await refresh();
            }}
          />
        </details>
      )}

      {accountSection === 'settings' && (
        <BankDataCleanup
          householdId={householdId}
          userId={userId}
          isHouseholdOwner={isHouseholdOwner}
          accounts={accounts}
          months={transactions.map((row) => row.transaction_date.slice(0, 7))}
          onDeleted={refresh}
          busy={busy}
          setBusy={setBusy}
          setError={setError}
          setNotice={setNotice}
        />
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
