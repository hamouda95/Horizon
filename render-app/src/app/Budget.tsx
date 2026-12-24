import { appCurrency } from '../lib/currency';
import { displayText, plural } from '../lib/text';
import { overallBudget } from '../features/budget/overall-budget';
import BudgetWorkspace from '../features/budget/BudgetWorkspace';
import LoansPage from '../features/loans/LoansPage';
import RecurringBudgetPlanner from '../features/budget/RecurringBudgetPlanner';
import { financialPeriod, loanPosition, type Loan } from '../lib/finance-engine';
import BudgetNotifications from './BudgetNotifications';
import { useCategoryBudgets } from '../hooks/useCategoryBudgets';
import OperationsPage from '../features/operations/OperationsPage';
import {
  startingAccountsPayload,
  startingBudgetPayload,
  type StartingAccountDraft,
} from '../features/banking/StartingAccountsEditor';
import { transactionMerchantKey } from '../features/classification/merchant-knowledge';
import CompactOverview from '../features/overview/CompactOverview';
import { localToday, realizedEntries } from '../lib/dates';
import { mergeManualIntoImported, reconcileCandidates } from '../features/operations/reconcile';
import { flowTypeLabel, summarizeFlows } from '../lib/flow';
import type { FlowType } from '../lib/flow';
import { appLocale } from '../lib/locale';
import { SavingsDialog, ProfileDialog } from '../features/banking/AccountDialogs';
import HouseholdSharingDialog from '../features/household/HouseholdSharingDialog';
import EntryDialog from '../features/operations/EntryDialog';
import QuickAdd, { type QuickEntry } from '../features/operations/QuickAdd';
import HouseholdPulse from '../features/overview/HouseholdPulse';
import { keywordCategory } from '../features/classification/bank-classification';
import HouseholdSetupDialog from '../features/household/HouseholdSetupDialog';
import HouseholdJoinDialog from '../features/household/HouseholdJoinDialog';
import SettingsDialog, {
  isLanguagePreference,
  type ThemePreference,
  type LanguagePreference,
} from './SettingsDialog';
import { setUiLanguage, translateUi } from '../lib/i18n';
import { translateScreen } from '../lib/dom-translation';
import { setAppCurrency } from '../lib/currency';
import { parseEuroCents } from '../lib/money';
import PeriodControl from '../components/PeriodControl';
import type { Entry } from '../hooks/household-data';
import { useHouseholdData } from '../hooks/useHouseholdData';
import {
  pageFromHash,
  hashForPage,
  isLandingVisit,
  normalizeNavigation,
  moveNavigation,
  navigationSections,
  pageDescriptions,
  pageRegistry,
} from './navigation';
import CategoryManager from '../features/categories/CategoryManager';
import ClassificationReferenceManager from '../features/classification/ClassificationReferenceManager';
import AiCategorizationPanel from '../features/classification/AiCategorizationPanel';
import CategoryEnvelopePlanner from '../features/budget/CategoryEnvelopePlanner';
import SavingsMovementTracker from '../features/budget/SavingsMovementTracker';
import { Consumption, CategoryChart } from '../components/Charts';
import type { User } from '@supabase/supabase-js';
import type { Tables } from '../lib/database.types';
import { expenseTotals } from '../lib/expense-types';
import { monthlyBudgetStatus } from '../lib/financial';
import { filterEntriesByCategory } from '../lib/category-filter';
import type { ExpenseType } from '../lib/expense-types';
import { generateTips } from './tips';
import {
  budgetMonth,
  annualProvision,
  monthlyForecast,
  shiftMonth,
  monthOverview,
  suggestMonthlyBudget,
} from '../lib/period';
import { supabase } from '../lib/client';
import { useAccountDirectory } from '../hooks/useAccountDirectory';
import { lazy, Suspense, useCallback, useEffect, useMemo, useState, useRef } from 'react';
import type { CSSProperties } from 'react';
import {
  ArrowDownLeft,
  ArrowUpRight,
  FileUp,
  Plus,
  Sparkles,
  ChevronDown,
  ArrowRight,
  Wallet,
  Trash2,
  X,
  Menu,
  Pencil,
  GripVertical,
  ChevronUp,
  ChevronDown as DownIcon,
  Home as HomeIcon,
  UsersRound,
  UserPlus,
  Settings,
  LogOut,
  Check,
  ShieldCheck,
} from 'lucide-react';
const SecurityPanel = lazy(() => import('../features/security/SecurityPanel'));
const HouseholdBankingPage = lazy(() => import('../features/banking/HouseholdBankingPage'));
const HouseholdDocumentsPage = lazy(() => import('../features/documents/HouseholdDocumentsPage'));
const HouseholdGoalsPage = lazy(() => import('../features/goals/HouseholdGoalsPage'));
const HouseholdObligationsPage = lazy(() => import('../features/obligations/HouseholdObligationsPage'));
const MonthPage = lazy(() => import('../features/month/MonthPage'));
const ForecastPage = lazy(() => import('../features/forecast/ForecastPage'));
const AnnualBudgetPage = lazy(() => import('../features/annual/AnnualBudgetPage'));
const ProjectionPage = lazy(() => import('../features/annual/ProjectionPage'));
const MonthlyReportPage = lazy(() => import('../features/reports/MonthlyReportPage'));
// Starting categories use the names of the bank dictionary (reference-data.ts), so imported operations land in them.
const incomeDefaults = ['Salaire', 'Aides', 'Remboursements', 'Autres revenus'];
const expenseDefaults = [
  'Logement',
  'Courses',
  'Transport',
  'Factures',
  'Loisirs',
  'Santé',
  'Shopping',
  'Impôts et taxes',
  'Banque et frais',
  'Autres dépenses',
];
const fmt = (n: number) =>
  new Intl.NumberFormat(appLocale(), {
    style: 'currency',
    currency: appCurrency(),
    maximumFractionDigits: 2,
  }).format(n / 100);
const now = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
type DashboardAccount = Pick<
  Tables<'bank_accounts'>,
  | 'id'
  | 'valuation_details'
  | 'name'
  | 'source_name'
  | 'account_type'
  | 'currency'
  | 'balance_cents'
  | 'balance_as_of'
>;
export default function Budget({ user, onSignOut }: { user: User; onSignOut: () => void }) {
  const userId = user.id;
  const firstName = String(
    user.user_metadata.first_name ||
      user.user_metadata.given_name ||
      user.user_metadata.full_name?.split(' ')[0] ||
      '',
  ).trim();
  const [profileOpen, setProfileOpen] = useState(false),
    [householdOpen, setHouseholdOpen] = useState(false),
    [profileFirst, setProfileFirst] = useState(firstName),
    [profileLast, setProfileLast] = useState(
      String(user.user_metadata.last_name || user.user_metadata.family_name || ''),
    ),
    [profileBirth, setProfileBirth] = useState(String(user.user_metadata.date_of_birth || '')),
    [profileBusy, setProfileBusy] = useState(false);
  const inviteHandled = useRef(false);
  const bankCallbackHandled = useRef(false);
  const profileMenuRef = useRef<HTMLDivElement | null>(null),
    householdMenuRef = useRef<HTMLDivElement | null>(null);
  const sidebarKey = `horizon.sidebarWidth.${userId}`;
  const [sidebarWidth, setSidebarWidth] = useState(() => {
      try {
        const saved = localStorage.getItem(sidebarKey);
        const value = saved === null ? 224 : Number(saved);
        return Number.isFinite(value) && value >= 200 && value <= 420 ? value : 248;
      } catch {
        return 224;
      }
    }),
    [resizingSidebar, setResizingSidebar] = useState(false);
  const sidebarWidthRef = useRef(sidebarWidth);
  function changeSidebarWidth(value: number, persist = false) {
    const next = Math.max(200, Math.min(420, Math.round(value)));
    sidebarWidthRef.current = next;
    setSidebarWidth(next);
    if (persist) {
      try {
        localStorage.setItem(sidebarKey, String(next));
      } catch {
        /* affichage valable pour cette session */
      }
    }
  }
  const [navOrder, setNavOrder] = useState(() => normalizeNavigation(user.user_metadata.navigation_order)),
    [dragName, setDragName] = useState<string | null>(null),
    [dropName, setDropName] = useState<string | null>(null);
  const navOrderRef = useRef(navOrder),
    navSaveQueue = useRef<Promise<void>>(Promise.resolve());
  function reorderNav(from: string, to: string) {
    const next = moveNavigation(navOrderRef.current, from, to);
    if (next === navOrderRef.current) return;
    navOrderRef.current = next;
    setNavOrder(next);
    navSaveQueue.current = navSaveQueue.current
      .catch(() => {})
      .then(async () => {
        const { error: err } = await supabase.auth.updateUser({ data: { navigation_order: next } });
        if (err) throw err;
      })
      .catch(() => {
        setError('L’ordre du menu a changé ici, mais n’a pas pu être enregistré sur votre compte.');
      });
  }
  function pointerTarget(x: number, y: number) {
    return document.elementFromPoint(x, y)?.closest('[data-nav-name]')?.getAttribute('data-nav-name') || null;
  }
  const [navigationEditing, setNavigationEditing] = useState(false),
    [moreNavigation, setMoreNavigation] = useState(false);
  const [tab, setTab] = useState(() => pageFromHash(window.location.hash)),
    [modal, setModal] = useState(''),
    [menu, setMenu] = useState(false),
    [month, setMonth] = useState(now().slice(0, 7)),
    [selectedCategory, setSelectedCategory] = useState<string | null>(null);
  const [compactOverview, setCompactOverview] = useState(false),
    [overviewDetailsOpen, setOverviewDetailsOpen] = useState(false),
    [overviewMonthOpen, setOverviewMonthOpen] = useState(false);
  const {
    loans,
    home,
    households,
    selectHousehold,
    entries,
    loading,
    error,
    setError,
    subcategories,
    setSubcategories,
    plans,
    refreshVersion,
    load,
  } = useHouseholdData(userId, modal, tab, setModal);
  const accountDirectory = useAccountDirectory(home?.id || '', entries.length + refreshVersion);
  // Household or one member: the choice is remembered on this device and shared by « Mon mois » and « Prévisions ».
  const viewKey = `horizon.view.${userId}`,
    [view, setView] = useState(() => {
      try {
        return localStorage.getItem(viewKey) || '';
      } catch {
        return '';
      }
    });
  const activePeople = useMemo(() => (home?.people || []).filter((p) => p.active), [home]),
    holders = useMemo(
      () => activePeople.filter((p) => accountDirectory.accounts.some((a) => a.owner_person_id === p.id)),
      [activePeople, accountDirectory],
    );
  const person = holders.length > 1 && holders.some((p) => p.id === view) ? view : '';
  function choosePerson(id: string) {
    setView(id);
    try {
      localStorage.setItem(viewKey, id);
    } catch {
      /* choix valable pour cette session */
    }
  }
  // After a statement import, manual entries with exactly one matching bank operation are confirmed by it;
  // the others stay in the register's list to be chosen by hand.
  const reconcileAfterImport = useRef(false);
  useEffect(() => {
    if (!reconcileAfterImport.current || !home) return;
    reconcileAfterImport.current = false;
    const pairs = reconcileCandidates(entries, accountDirectory.account, localToday()).certain;
    if (!pairs.length) return;
    void (async () => {
      let done = 0;
      try {
        for (const pair of pairs) {
          await mergeManualIntoImported(home.id, pair.manual, pair.imported);
          done++;
        }
      } catch {
        /* The rest stays proposed in the register. */
      }
      if (done) {
        setNotice(
          plural(
            done,
            'saisie manuelle confirmée par le relevé',
            'saisies manuelles confirmées par le relevé',
          ),
        );
        await load(home.id);
      }
    })();
  }, [entries, accountDirectory, home]);
  const routeStarted = useRef(false),
    landingEntry = useRef(isLandingVisit(window.location.hash));
  useEffect(() => {
    const readRoute = () => setTab(pageFromHash(window.location.hash));
    window.addEventListener('popstate', readRoute);
    window.addEventListener('hashchange', readRoute);
    return () => {
      window.removeEventListener('popstate', readRoute);
      window.removeEventListener('hashchange', readRoute);
    };
  }, []);
  useEffect(() => {
    setNotice('');
    setLearnedRule(null);
  }, [tab]);
  useEffect(() => {
    const hash = hashForPage(tab);
    if (window.location.hash !== hash) {
      if (routeStarted.current) window.history.pushState(null, '', hash);
      else window.history.replaceState(null, '', hash);
    }
    routeStarted.current = true;
    window.scrollTo({ top: 0, behavior: 'auto' });
  }, [tab]);
  const categoryBudgets = useCategoryBudgets(home?.id || '', refreshVersion, month);
  const [duplicateState, setDuplicateState] = useState({ householdId: '', count: 0, error: '' });
  useEffect(() => {
    let active = true;
    const householdId = home?.id || '';
    setDuplicateState({ householdId, count: 0, error: '' });
    if (householdId)
      void supabase.rpc('bank_duplicate_count', { p_household_id: householdId }).then(({ data, error }) => {
        if (active)
          setDuplicateState({
            householdId,
            count: data || 0,
            error: error ? 'La vérification des doublons est indisponible.' : '',
          });
      });
    return () => {
      active = false;
    };
  }, [home?.id, refreshVersion]);
  const [accountSnapshotVersion, setAccountSnapshotVersion] = useState(-1),
    [accountSnapshotHousehold, setAccountSnapshotHousehold] = useState('');
  const [accountSnapshots, setAccountSnapshots] = useState<DashboardAccount[]>([]),
    [accountSnapshotError, setAccountSnapshotError] = useState('');
  const [subId, setSubId] = useState(''),
    [subName, setSubName] = useState(''),
    [editingId, setEditingId] = useState<string | null>(null),
    [savingsRate, setSavingsRate] = useState('');
  const planDirty = useRef(false),
    planDraftKey = useRef('');
  const [planIncome, setPlanIncome] = useState(''),
    [planExpense, setPlanExpense] = useState(''),
    [notice, setNotice] = useState(''),
    [saving, setSaving] = useState(false);
  const [name, setName] = useState('Mon foyer'),
    [inc, setInc] = useState<string[]>(incomeDefaults),
    [exp, setExp] = useState<string[]>(expenseDefaults),
    [custom, setCustom] = useState(''),
    [customKind, setCustomKind] = useState<'income' | 'expense'>('income');
  const [setupIncome, setSetupIncome] = useState(''),
    [setupExpense, setSetupExpense] = useState('');
  const [startingAccounts, setStartingAccounts] = useState<StartingAccountDraft[]>([]);
  const [peopleDraft, setPeopleDraft] = useState<
    { id?: string; name: string; relationship: 'self' | 'partner' | 'child' | 'other'; isPrimary?: boolean }[]
  >([{ name: 'Moi', relationship: 'self', isPrimary: true }]);
  const [createNewHousehold, setCreateNewHousehold] = useState(false);
  const [theme, setTheme] = useState<ThemePreference>(
      ['light', 'dark', 'system'].includes(String(user.user_metadata.theme_preference))
        ? (user.user_metadata.theme_preference as ThemePreference)
        : 'system',
    ),
    [language, setLanguage] = useState<LanguagePreference>(() => {
      const preview = import.meta.env.DEV ? new URLSearchParams(window.location.search).get('lang') : null;
      return isLanguagePreference(preview)
        ? preview
        : isLanguagePreference(user.user_metadata.language_preference)
          ? user.user_metadata.language_preference
          : 'fr';
    }),
    [multiCurrency, setMultiCurrency] = useState(user.user_metadata.multi_currency === true);
  const [kind, setKind] = useState<'income' | 'expense'>('expense'),
    [label, setLabel] = useState(''),
    [quickOpen, setQuickOpen] = useState(false),
    [learnedRule, setLearnedRule] = useState<{
      key: string;
      kind: 'income' | 'expense';
      category: string;
    } | null>(null),
    [category, setCategory] = useState(''),
    [amount, setAmount] = useState(''),
    [date, setDate] = useState(now()),
    [frequency, setFrequency] = useState<'monthly' | 'annual'>('monthly'),
    [allocation, setAllocation] = useState<'calendar' | 'next_month'>('calendar'),
    [expenseType, setExpenseType] = useState<'' | 'recurring' | 'one_off'>(''),
    [flowType, setFlowType] = useState<FlowType>('standard'),
    [personId, setPersonId] = useState('');
  const [entryAccountId, setEntryAccountId] = useState(''),
    [entryLoanId, setEntryLoanId] = useState(''),
    [paymentMethod, setPaymentMethod] = useState('');
  useEffect(() => {
    setModal('');
    setEditingId(null);
    setSelectedCategory(null);
    setNotice('');
    setLabel('');
    setAmount('');
    setCategory('');
    setSubId('');
    setSubName('');
    setPersonId('');
    setAccountSnapshots([]);
  }, [home?.id]);
  // A plain visit lands on a new expense once the household is loaded and nothing else (setup, MFA…) is open.
  // Declared after the reset above: effects run in order, so the reset on household load does not close it.
  useEffect(() => {
    if (!landingEntry.current || loading || !home || modal) return;
    landingEntry.current = false;
    openNewEntry('expense');
  }, [loading, home, modal]);
  // Set before rendering the pages, so every label and amount below uses them.
  setUiLanguage(language);
  setAppCurrency(home?.currency);
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    document.documentElement.lang = language;
    document.documentElement.dir = 'ltr';
  }, [theme, language]);
  useEffect(() => {
    translateScreen(language);
    try {
      const saved = JSON.parse(localStorage.getItem('horizon.preferences') || '{}');
      localStorage.setItem('horizon.preferences', JSON.stringify({ ...saved, language }));
    } catch {
      /* l’écran de connexion restera en français */
    }
  }, [language]);
  useEffect(() => {
    const query = window.matchMedia('(max-width:760px)');
    const sync = () => setCompactOverview(query.matches);
    sync();
    query.addEventListener('change', sync);
    return () => query.removeEventListener('change', sync);
  }, []);
  useEffect(() => {
    let active = true;
    if (!home?.id) {
      setAccountSnapshots([]);
      setAccountSnapshotError('');
      return () => {
        active = false;
      };
    }
    void supabase
      .from('financial_accounts')
      .select(
        'id,valuation_details,name,source_name,account_type,currency,balance_cents,balance_as_of,effective_balance_cents',
      )
      .eq('household_id', home.id)
      .order('created_at', { ascending: false })
      .then(({ data, error: accountError }) => {
        if (!active) return;
        if (accountError) {
          setAccountSnapshots([]);
          setAccountSnapshotError('Les soldes des comptes sont indisponibles pour le moment.');
          return;
        }
        setAccountSnapshotError('');
        setAccountSnapshotVersion(refreshVersion);
        setAccountSnapshotHousehold(home.id);
        setAccountSnapshots(
          (data || []).map((a) => ({ ...a, balance_cents: a.effective_balance_cents })) as DashboardAccount[],
        );
      });
    return () => {
      active = false;
    };
  }, [home?.id, refreshVersion]);
  useEffect(() => {
    if (!profileOpen && !householdOpen) return;
    const closeOutside = (event: PointerEvent) => {
      const target = event.target as Node;
      if (profileOpen && !profileMenuRef.current?.contains(target)) setProfileOpen(false);
      if (householdOpen && !householdMenuRef.current?.contains(target)) setHouseholdOpen(false);
    };
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setProfileOpen(false);
        setHouseholdOpen(false);
      }
    };
    document.addEventListener('pointerdown', closeOutside);
    document.addEventListener('keydown', closeOnEscape);
    return () => {
      document.removeEventListener('pointerdown', closeOutside);
      document.removeEventListener('keydown', closeOnEscape);
    };
  }, [profileOpen, householdOpen]);
  useEffect(() => {
    if (
      new URLSearchParams(window.location.search).get('bank') === 'connected' &&
      !bankCallbackHandled.current
    ) {
      bankCallbackHandled.current = true;
      setTab('Banque');
    }
  }, []);
  useEffect(() => {
    const token = new URLSearchParams(window.location.search).get('invite');
    if (!token || inviteHandled.current) return;
    inviteHandled.current = true;
    void (async () => {
      setError('');
      try {
        const { data, error: inviteError } = await supabase.rpc('accept_household_invite', {
          p_token: token,
        });
        if (inviteError) throw inviteError;
        const accepted = Array.isArray(data) ? data[0] : data;
        if (!accepted?.household_id) throw Error('L’invitation n’a pas pu être acceptée.');
        await load(accepted.household_id);
        setNotice(`Vous avez rejoint « ${accepted.household_name} ».`);
      } catch (e) {
        setError((e as Error).message || 'Invitation impossible à accepter.');
      } finally {
        const url = new URL(window.location.href);
        url.searchParams.delete('invite');
        window.history.replaceState({}, '', url.toString());
      }
    })();
  }, [userId]);
  useEffect(() => {
    const key = (home?.id || '') + '|' + month;
    if (planDraftKey.current !== key) {
      planDraftKey.current = key;
      planDirty.current = false;
    }
    if (planDirty.current) return;
    const p = plans.find((x) => x.month === month + '-01');
    setPlanIncome(p ? String(p.income_cents / 100) : '');
    setPlanExpense(p ? String(p.expense_cents / 100) : '');
  }, [plans, month, home?.id]);
  async function post(data: any) {
    setError('');
    let createdHouseholdId: string | undefined;
    try {
      if (data.action === 'household') {
        const { data: hid, error } = await supabase.rpc('configure_household_with_accounts', {
          p_household_id: data.createNew ? null : home?.id || null,
          p_name: data.name,
          p_income_types: data.incomeTypes,
          p_expense_types: data.expenseTypes,
          p_people: data.people || [],
          p_accounts: startingAccountsPayload(data.createNew || !home ? startingAccounts : []),
          p_budget: data.createNew || !home ? startingBudgetPayload(setupIncome, setupExpense) : null,
        });
        if (error) throw error;
        if (!hid) throw Error('Foyer introuvable.');
        createdHouseholdId = hid;
      } else if (data.action === 'entry') {
        if (!home) throw Error('Créez d’abord votre foyer.');
        const original = entries.find((x) => x.id === data.id);
        const cat = home.categories.find(
          (x) =>
            x.kind === data.kind && x.name === data.category && (x.active || x.id === original?.categoryId),
        );
        if (!cat) throw Error('Choisissez une catégorie valide.');
        const payload = {
          account_id: data.accountId || null,
          loan_id: data.flowType === 'loan' ? data.loanId || null : null,
          payment_method: data.paymentMethod || null,
          category_id: cat.id,
          kind: data.kind,
          label: data.label.trim(),
          amount_cents: data.amount,
          entry_date: data.date,
          frequency: data.frequency,
          income_allocation:
            data.kind === 'income' && data.flowType === 'standard' ? data.allocation : 'calendar',
          expense_type:
            data.kind === 'expense' && data.flowType === 'standard' ? data.expenseType || null : null,
          flow_type: data.flowType || 'standard',
          subcategory_id: data.subId || null,
          person_id: data.personId || null,
        };
        if (data.id) {
          const { data: updated, error } = await supabase
            .from('entries')
            .update(payload)
            .eq('id', data.id)
            .eq('household_id', home.id)
            .select('id')
            .maybeSingle();
          if (error) throw error;
          if (!updated)
            throw Error('Modification impossible : opération introuvable ou droits insuffisants.');
        } else {
          const { error } = await supabase.from('entries').insert({ ...payload, household_id: home.id });
          if (error) throw error;
        }
      } else if (data.action === 'classify') {
        const { data: updated, error } = await supabase
          .from('entries')
          .update({ expense_type: data.expenseType })
          .eq('id', data.id)
          .select('id')
          .maybeSingle();
        if (error) throw error;
        if (!updated) throw Error('Impossible de modifier cette dépense.');
      } else if (data.action === 'delete') {
        const original = entries.find((x) => x.id === data.id);
        if (!original) throw Error('Suppression impossible : opération introuvable.');
        if (original.bankTransactionId) {
          const { error } = await supabase.rpc('delete_imported_bank_transaction', {
            p_bank_transaction_id: original.bankTransactionId,
          });
          if (error) throw error;
        } else {
          const { data: deleted, error } = await supabase
            .from('entries')
            .delete()
            .eq('id', data.id)
            .eq('household_id', home?.id || '')
            .select('id')
            .maybeSingle();
          if (error) throw error;
          if (!deleted) throw Error('Suppression impossible : opération introuvable ou droits insuffisants.');
        }
      }
      if (data.action === 'household' && data.createNew && createdHouseholdId) {
        try {
          localStorage.setItem(`horizon.household.${userId}`, createdHouseholdId);
        } catch {
          /* sélection valable pour cette session */
        }
      }
      if (data.action === 'entry' && data.id && home && data.flowType !== 'loan') {
        const key = transactionMerchantKey(data.label);
        const cat = home.categories.find((c) => c.kind === data.kind && c.name === data.category);
        if (key && cat) {
          const { error: learnError } = await supabase
            .from('household_merchant_rules')
            .upsert(
              {
                household_id: home.id,
                merchant_key: key,
                merchant_label: key,
                kind: data.kind,
                category_id: cat.id,
                subcategory_id: data.subId || null,
                flow_type: data.flowType || 'standard',
                sample_count: 1,
                created_by: userId,
              },
              { onConflict: 'household_id,merchant_key,kind' },
            );
          if (learnError)
            setNotice('Opération enregistrée. La règle de catégorisation n’a pas pu être mémorisée.');
          else setLearnedRule({ key, kind: data.kind, category: cat.name });
        }
      }
      const refreshed = await load(data.action === 'household' ? createdHouseholdId || home?.id : undefined);
      if (!refreshed)
        setError(
          'La modification est enregistrée, mais l’actualisation a échoué. Actualisez les données avant de continuer.',
        );
      return true;
    } catch (e) {
      if (data.action === 'household' && !home) await load();
      setError((e as Error).message || 'Une erreur est survenue');
      return false;
    }
  }
  async function saveSavings(e: React.FormEvent) {
    e.preventDefault();
    if (!home || home.role !== 'owner') return;
    const value = Number(savingsRate);
    if (savingsRate.trim() === '' || !Number.isFinite(value) || value < 0 || value > 100) {
      setError('Choisissez un taux compris entre 0 et 100 %.');
      return;
    }
    setSaving(true);
    setError('');
    try {
      const { data: updated, error: err } = await supabase
        .from('households')
        .update({ savings_rate_bps: Math.round(value * 100) })
        .eq('id', home.id)
        .select('id')
        .maybeSingle();
      if (err) throw err;
      if (!updated) throw Error('Impossible de modifier ce foyer.');
      if (!(await load()))
        setError('Objectif enregistré, mais actualisation impossible. Rechargez les données.');
      setModal('');
      setNotice('Objectif d’épargne enregistré.');
    } catch (err) {
      setError((err as Error).message || 'Impossible d’enregistrer cet objectif.');
    } finally {
      setSaving(false);
    }
  }
  async function addSubcategory() {
    if (!home) return;
    const cat = home.categories.find((x) => x.name === (category || cats[0]) && x.kind === kind && x.active);
    const value = subName.trim();
    if (!cat || !value) {
      setError('Choisissez une catégorie et saisissez une sous-catégorie.');
      return;
    }
    setSaving(true);
    setError('');
    try {
      const { data, error: err } = await supabase
        .from('subcategories')
        .insert({ category_id: cat.id, household_id: home.id, kind, name: value })
        .select('id,name,category_id,active')
        .single();
      if (err) throw err;
      setSubcategories((x) => [...x, data]);
      setSubId(data.id);
      setSubName('');
    } catch (err) {
      setError((err as Error).message || 'Impossible d’ajouter cette sous-catégorie.');
    } finally {
      setSaving(false);
    }
  }
  async function saveProfile(e: React.FormEvent) {
    e.preventDefault();
    setProfileBusy(true);
    setError('');
    try {
      const first = profileFirst.trim(),
        last = profileLast.trim();
      if (!first || first.length > 60 || last.length > 60) throw Error('Renseignez un prénom valide.');
      if (profileBirth && profileBirth > now())
        throw Error('La date de naissance ne peut pas être dans le futur.');
      const { error: err } = await supabase.auth.updateUser({
        data: {
          first_name: first,
          last_name: last,
          full_name: [first, last].filter(Boolean).join(' '),
          date_of_birth: profileBirth || null,
        },
      });
      if (err) throw err;
      setNotice('Profil mis à jour.');
      setModal('');
    } catch (err) {
      setError((err as Error).message || 'Impossible de modifier le profil.');
    } finally {
      setProfileBusy(false);
    }
  }
  const householdSaveLock = useRef(false);
  async function saveHome(e: React.FormEvent) {
    e.preventDefault();
    if (householdSaveLock.current) return;
    if (home && !createNewHousehold && home.role !== 'owner') {
      setError('Seul le propriétaire peut modifier les paramètres du foyer.');
      return;
    }
    householdSaveLock.current = true;
    setSaving(true);
    try {
      if (
        await post({
          action: 'household',
          name,
          incomeTypes: inc,
          expenseTypes: exp,
          people: peopleDraft,
          createNew: createNewHousehold,
        })
      ) {
        setCreateNewHousehold(false);
        setModal('');
      }
    } finally {
      householdSaveLock.current = false;
      setSaving(false);
    }
  }
  function openHouseholdSettings() {
    setHouseholdOpen(false);
    setProfileOpen(false);
    setError('');
    setCreateNewHousehold(false);
    if (home) {
      setName(home.name);
      setInc(JSON.parse(home.incomeTypes));
      setExp(JSON.parse(home.expenseTypes));
      setPeopleDraft(
        home.people
          .filter((person) => person.active)
          .map((person) => ({
            id: person.id,
            name: person.name,
            relationship: person.relationship,
            isPrimary: person.isPrimary,
          })),
      );
    }
    setModal('setup');
  }
  function openHouseholdCreate() {
    setSetupIncome('');
    setSetupExpense('');
    setStartingAccounts([]);
    setHouseholdOpen(false);
    setProfileOpen(false);
    setError('');
    setCreateNewHousehold(true);
    setName('Notre nouveau foyer');
    setInc(incomeDefaults);
    setExp(expenseDefaults);
    setPeopleDraft([{ name: 'Moi', relationship: 'self', isPrimary: true }]);
    setModal('setup');
  }
  function openHouseholdJoin() {
    setHouseholdOpen(false);
    setProfileOpen(false);
    setError('');
    setModal('join');
  }
  function openHouseholdInvite() {
    setHouseholdOpen(false);
    setProfileOpen(false);
    setError('');
    setModal('sharing');
  }
  async function add(e: React.FormEvent) {
    e.preventDefault();
    if (!category) {
      setError('Choisissez une catégorie.');
      return;
    }
    const cents = parseEuroCents(amount);
    if (cents === null || cents <= 0 || cents > 100000000000) {
      setError('Saisissez un montant valide supérieur à zéro.');
      return;
    }
    setSaving(true);
    const ok = await post({
      action: 'entry',
      kind,
      label,
      category,
      amount: cents,
      date,
      frequency,
      allocation,
      expenseType,
      flowType,
      subId,
      personId,
      accountId: entryAccountId,
      loanId: entryLoanId,
      paymentMethod,
      id: editingId,
    });
    setSaving(false);
    if (ok) {
      const selected = budgetMonth({
        date,
        kind,
        amount: cents,
        frequency,
        incomeAllocation: allocation,
        flowType,
      });
      setMonth(selected);
      setNotice(
        editingId
          ? 'Opération modifiée et affectée à la période sélectionnée.'
          : 'Opération enregistrée et affectée à la période sélectionnée.',
      );
      setModal('');
      setLabel('');
      setAmount('');
      setCategory('');
      setFrequency('monthly');
      setAllocation('calendar');
      setExpenseType('');
      setFlowType('standard');
      setSubId('');
      setSubName('');
      setPersonId('');
      setEditingId(null);
    }
  }
  // Category proposed from the label: household dictionary and keywords, never forced.
  function suggestCategoryName(value: string, entryKind: 'income' | 'expense') {
    if (!home) return null;
    const id = keywordCategory(value, entryKind, home.categories);
    return home.categories.find((c) => c.id === id)?.name ?? null;
  }
  async function saveQuickEntry(entry: QuickEntry) {
    const ok = await post({
      action: 'entry',
      kind: entry.kind,
      label: entry.label,
      category: entry.category,
      amount: entry.amountCents,
      date: entry.date,
      frequency: 'monthly',
      allocation: 'calendar',
      expenseType: '',
      flowType: 'standard',
      subId: '',
      personId: '',
      accountId: '',
      loanId: '',
      paymentMethod: '',
      id: null,
    });
    if (ok) setNotice(`Opération ajoutée : ${entry.label}.`);
    return ok;
  }
  function openNewEntry(nextKind: 'income' | 'expense' = 'expense') {
    setEntryAccountId('');
    setEntryLoanId('');
    setPaymentMethod('');
    setEditingId(null);
    setKind(nextKind);
    setLabel('');
    setCategory('');
    setSubId('');
    setSubName('');
    setAmount('');
    setDate(now());
    setFrequency('monthly');
    setAllocation('calendar');
    setExpenseType('');
    setFlowType('standard');
    setPersonId('');
    setError('');
    setModal('entry');
  }
  function editEntry(x: Entry) {
    setEntryAccountId(x.accountId || '');
    setEntryLoanId(x.loanId || '');
    setPaymentMethod(x.paymentMethod || '');
    setEditingId(x.id);
    setKind(x.kind);
    setLabel(x.label);
    setCategory(x.category);
    setSubId(x.subcategoryId || '');
    setSubName('');
    setAmount(String(x.amount / 100));
    setDate(x.date);
    setFrequency(x.frequency);
    setAllocation(x.incomeAllocation);
    setExpenseType(x.expenseType || '');
    setFlowType(x.flowType || 'standard');
    setPersonId(x.personId || '');
    setError('');
    setModal('entry');
  }
  function addLoanEntry(nextKind: 'income' | 'expense', loan: Loan) {
    openNewEntry(nextKind);
    setEntryLoanId(loan.id);
    setFlowType('loan');
    setCategory(nextKind === 'income' ? 'Remboursement de prêt' : 'Prêt à un ami');
    setLabel((nextKind === 'income' ? 'Remboursement · ' : 'Prêt · ') + loan.borrower);
  }
  async function saveBudget(e: React.FormEvent) {
    e.preventDefault();
    if (!home) return;
    const i = planIncome.trim() === '' ? 0 : parseEuroCents(planIncome),
      x = planExpense.trim() === '' ? 0 : parseEuroCents(planExpense);
    if (i === null || x === null || i > 100000000000 || x > 100000000000) {
      setError('Saisissez des montants prévisionnels valides.');
      return;
    }
    setSaving(true);
    setError('');
    const { error: err } = await supabase
      .from('monthly_budgets')
      .upsert(
        { household_id: home.id, month: month + '-01', income_cents: i, expense_cents: x },
        { onConflict: 'household_id,month' },
      );
    if (err) setError(err.message);
    else {
      planDirty.current = false;
      if (!(await load()))
        setError('Budget enregistré, mais actualisation impossible. Rechargez les données.');
      setNotice('Budget prévisionnel enregistré pour la période sélectionnée.');
    }
    setSaving(false);
  }
  function suggestBudget() {
    planDirty.current = true;
    const prev = suggestMonthlyBudget(entries, plans, month);
    setPlanIncome(String(prev.income / 100));
    setPlanExpense(String(prev.expense / 100));
    setNotice(
      'Proposition issue du budget précédent, ou des opérations du mois précédent et des provisions de la période choisie. Vérifiez-la avant de l’enregistrer.',
    );
  }

  const baseCats: string[] =
    kind === 'income'
      ? home
        ? JSON.parse(home.incomeTypes)
        : inc
      : home
        ? JSON.parse(home.expenseTypes)
        : exp;
  const originalEntry = entries.find((x) => x.id === editingId);
  const cats =
    originalEntry && originalEntry.kind === kind && !baseCats.includes(originalEntry.category)
      ? [...baseCats, originalEntry.category]
      : baseCats;
  const activeCategory = home?.categories.find(
    (x) =>
      x.kind === kind && (x.active || x.id === originalEntry?.categoryId) && x.name === (category || cats[0]),
  );
  const activeSubs = subcategories.filter(
    (x) => x.category_id === activeCategory?.id && (x.active || x.id === originalEntry?.subcategoryId),
  );
  const periodControl = <PeriodControl month={month} setMonth={setMonth} />;

  const current = useMemo(() => entries.filter((x) => budgetMonth(x) === month), [entries, month]);
  const period = financialPeriod(entries, month),
    actual = period.rows,
    income = period.income,
    expense = period.expense,
    flows = period.flows,
    balance = period.balance;
  const provision = entries.reduce(
    (sum, x) => sum + ((x.flowType || 'standard') === 'standard' ? annualProvision(x, month) : 0),
    0,
  );
  const expenseSplit = expenseTotals(actual);
  const currentPlan = plans.find((p) => p.month === month + '-01') || null;
  const periodEnvelopes = categoryBudgets.rows.filter((b) => b.month === month + '-01'),
    overall = overallBudget(currentPlan?.expense_cents, periodEnvelopes),
    effectiveOverallBudget = overall.cents;
  const monthlyStatus = monthlyBudgetStatus(expense, effectiveOverallBudget, 90);
  const showsBudgetAlert = false;
  const activeCategoryFilter =
    tab === 'Vue d’ensemble' || tab === 'Sorties d’argent' ? selectedCategory : null;
  const shown = filterEntriesByCategory(
    current.filter((x) =>
      tab === 'Entrées d’argent'
        ? x.kind === 'income' && ['standard', 'review'].includes(x.flowType || 'standard')
        : tab === 'Sorties d’argent'
          ? x.kind === 'expense' && ['standard', 'review'].includes(x.flowType || 'standard')
          : true,
    ),
    activeCategoryFilter,
  ).sort((a, b) => b.date.localeCompare(a.date));
  const categories = Object.entries(
    current
      .filter((x) => x.kind === 'expense' && (x.flowType || 'standard') === 'standard')
      .reduce(
        (acc: Record<string, number>, x) => ({ ...acc, [x.category]: (acc[x.category] || 0) + x.amount }),
        {},
      ),
  )
    .sort((a, b) => b[1] - a[1])
    .slice(0, 4);
  const orderedNav = navOrder
    .map((n) => pageRegistry.find((page) => page.name === n))
    .filter((page): page is (typeof pageRegistry)[number] => Boolean(page));
  const navGroups = navigationSections
    .map((section) => {
      const pages: readonly string[] = section.pages;
      return { label: section.label, items: orderedNav.filter((page) => pages.includes(page.name)) };
    })
    .filter((group) => group.items.length > 0);
  const tips = generateTips(entries, month.slice(0, 4));
  const monthLabel = (value: string) =>
    new Date(Number(value.slice(0, 4)), Number(value.slice(5, 7)) - 1, 1).toLocaleDateString(appLocale(), {
      month: 'long',
      year: 'numeric',
    });
  const standalonePage = [
    'Mon mois',
    'Prévisions',
    'Budget',
    'Budget annuel',
    'Projet long terme',
    'Prêts et créances',
    'Vue d’ensemble',
    'Entrées d’argent',
    'Sorties d’argent',
    'Banque',
    'Échéances',
    'Objectifs',
    'Bilan',
    'Documents',
  ].includes(tab);
  return (
    <div
      className={
        'app ' +
        (resizingSidebar ? 'sidebar-resizing ' : '') +
        (navigationEditing ? 'navigation-editing' : '')
      }
      style={{ '--sidebar-width': `${sidebarWidth}px` } as CSSProperties}
    >
      <aside id="horizon-sidebar" className={menu ? 'sidebar open' : 'sidebar'}>
        <div className="brand">
          <div className="brandmark">
            h<span>.</span>
          </div>
          <div>
            <b>horizon</b>
            <small>Mon budget foyer</small>
          </div>
          <button className="closeMenu" onClick={() => setMenu(false)} aria-label="Fermer">
            <X />
          </button>
        </div>
        <nav aria-label="Pages">
          {navGroups
            .filter((group) => group.label !== 'OUTILS' || moreNavigation || navigationEditing)
            .map((group) => (
              <div className="nav-group" key={group.label}>
                <div className="navlabel">{translateUi(displayText(group.label))}</div>
                {group.items.map(({ name: n, icon: Icon }, index) => (
                  <div
                    key={n}
                    data-nav-name={n}
                    className={
                      'nav-item ' +
                      (dragName === n ? 'dragging ' : '') +
                      (dropName === n && dragName !== n ? 'drop-target' : '')
                    }
                  >
                    <button
                      type="button"
                      className="nav-grip"
                      aria-label={displayText('Déplacer ' + n + ' ; utilisez les flèches pour réorganiser')}
                      title="Maintenez et déplacez"
                      onPointerDown={(e) => {
                        e.preventDefault();
                        e.currentTarget.setPointerCapture(e.pointerId);
                        setDragName(n);
                        setDropName(n);
                      }}
                      onPointerMove={(e) => {
                        if (e.currentTarget.hasPointerCapture(e.pointerId)) {
                          setDropName(pointerTarget(e.clientX, e.clientY));
                        }
                      }}
                      onPointerUp={(e) => {
                        const target = pointerTarget(e.clientX, e.clientY);
                        setDragName(null);
                        setDropName(null);
                        if (target) reorderNav(n, target);
                      }}
                      onPointerCancel={() => {
                        setDragName(null);
                        setDropName(null);
                      }}
                    >
                      <GripVertical size={14} />
                    </button>
                    <button
                      type="button"
                      aria-current={tab === n ? 'page' : undefined}
                      className={'nav-page ' + (tab === n ? 'active' : '')}
                      onClick={() => {
                        setTab(n);
                        setMenu(false);
                      }}
                    >
                      <Icon size={18} />
                      <span>{translateUi(n === 'Banque' ? 'Comptes et avoirs' : n)}</span>
                    </button>
                    <div className="nav-moves">
                      <button
                        type="button"
                        disabled={index === 0}
                        aria-label={displayText('Monter ' + n)}
                        title="Monter"
                        onClick={() => reorderNav(n, group.items[index - 1].name)}
                      >
                        <ChevronUp size={13} />
                      </button>
                      <button
                        type="button"
                        disabled={index === group.items.length - 1}
                        aria-label={displayText('Descendre ' + n)}
                        title="Descendre"
                        onClick={() => reorderNav(n, group.items[index + 1].name)}
                      >
                        <DownIcon size={13} />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            ))}
          <button
            className="nav-more"
            onClick={() => setMoreNavigation((v) => !v)}
            aria-expanded={moreNavigation}
          >
            {moreNavigation ? 'Masquer les outils' : 'Outils et réglages'}
          </button>
          <button className="nav-customize" onClick={() => setNavigationEditing((v) => !v)}>
            {navigationEditing ? 'Terminer la personnalisation' : 'Personnaliser le menu'}
          </button>
        </nav>
        <div className="sidebottom">
          <div className="tipicon">
            <Sparkles size={17} />
          </div>
          <strong>Un peu plus de clarté, chaque jour.</strong>
          <p>Votre espace pour avancer sereinement, ensemble.</p>
        </div>
        <div className="account">
          <div className="avatar">H</div>
          <div>
            <b>Votre espace</b>
            <small>Compte personnel</small>
          </div>
          <button className="logout" onClick={onSignOut}>
            Déconnexion
          </button>
        </div>
        <div
          className="sidebar-resize-handle"
          role="separator"
          aria-label="Largeur du panneau de navigation"
          aria-orientation="vertical"
          aria-controls="horizon-sidebar"
          aria-valuemin={200}
          aria-valuemax={420}
          aria-valuenow={sidebarWidth}
          tabIndex={0}
          title="Faire glisser pour redimensionner ; double-cliquer pour réinitialiser"
          onPointerDown={(e) => {
            e.preventDefault();
            e.currentTarget.setPointerCapture(e.pointerId);
            setResizingSidebar(true);
          }}
          onPointerMove={(e) => {
            if (e.currentTarget.hasPointerCapture(e.pointerId)) changeSidebarWidth(e.clientX);
          }}
          onPointerUp={(e) => {
            if (e.currentTarget.hasPointerCapture(e.pointerId)) {
              changeSidebarWidth(e.clientX, true);
              e.currentTarget.releasePointerCapture(e.pointerId);
            }
            setResizingSidebar(false);
          }}
          onPointerCancel={() => setResizingSidebar(false)}
          onDoubleClick={() => changeSidebarWidth(224, true)}
          onKeyDown={(e) => {
            let next = sidebarWidthRef.current;
            if (e.key === 'ArrowLeft') next -= 16;
            else if (e.key === 'ArrowRight') next += 16;
            else if (e.key === 'Home') next = 200;
            else if (e.key === 'End') next = 420;
            else return;
            e.preventDefault();
            changeSidebarWidth(next, true);
          }}
        />
      </aside>
      <main>
        <header>
          <button className="mobileMenu" onClick={() => setMenu(true)} aria-label="Menu">
            <Menu />
          </button>
          <div className="crumb">
            Mon espace <span>/</span> <b>{translateUi(tab === 'Banque' ? 'Comptes et avoirs' : tab)}</b>
          </div>
          <div className="headright">
            <BudgetNotifications
              householdId={home?.id || ''}
              categories={home?.categories || []}
              entries={entries}
              budgets={categoryBudgets.rows}
              today={now()}
              error={categoryBudgets.error}
              loading={categoryBudgets.loading}
              onBudget={() => {
                setMonth(now().slice(0, 7));
                setTab('Budget');
              }}
            />
            <div className="household-menu-wrap" ref={householdMenuRef}>
              <button
                type="button"
                className="header-home household-trigger"
                aria-label="Ouvrir les options du foyer"
                aria-haspopup="menu"
                aria-expanded={householdOpen}
                onClick={() => {
                  setHouseholdOpen((open) => !open);
                  setProfileOpen(false);
                }}
              >
                <span aria-hidden="true">
                  <HomeIcon size={17} />
                </span>
                <div className="household-trigger-label">
                  <small>Foyer</small>
                  <strong>{displayText(home?.name || 'Mon foyer')}</strong>
                </div>
                <ChevronDown size={14} />
              </button>
              {householdOpen && (
                <div className="household-popover" role="menu">
                  <div className="household-popover-head">
                    <b>Mes foyers</b>
                    <small>Choisissez l’espace à consulter</small>
                  </div>
                  <div className="household-options">
                    {households.length ? (
                      households.map((h) => (
                        <button
                          type="button"
                          role="menuitemradio"
                          aria-checked={h.id === home?.id}
                          className={'household-option ' + (h.id === home?.id ? 'selected' : '')}
                          key={h.id}
                          onClick={() => {
                            selectHousehold(h.id);
                            setHouseholdOpen(false);
                          }}
                        >
                          <span className="household-option-copy">
                            <b>{displayText(h.name)}</b>
                            <small>{h.role === 'owner' ? 'Propriétaire' : 'Membre'}</small>
                          </span>
                          {h.id === home?.id && <Check size={16} />}
                        </button>
                      ))
                    ) : (
                      <p className="household-options-empty">
                        Créez un foyer ou rejoignez celui d’un proche.
                      </p>
                    )}
                  </div>
                  <div className="household-actions">
                    <button
                      type="button"
                      role="menuitem"
                      disabled={Boolean(home && home.role !== 'owner')}
                      title={displayText(
                        home?.role === 'member' ? 'Seul le propriétaire peut modifier ce foyer.' : undefined,
                      )}
                      onClick={openHouseholdSettings}
                    >
                      <Settings size={16} />
                      <span>{home ? 'Gérer le foyer' : 'Configurer mon foyer'}</span>
                    </button>
                    <button
                      type="button"
                      role="menuitem"
                      disabled={!home || home.role !== 'owner'}
                      onClick={openHouseholdInvite}
                    >
                      <UserPlus size={16} />
                      <span>Inviter un proche</span>
                    </button>
                    <button type="button" role="menuitem" onClick={openHouseholdCreate}>
                      <Plus size={16} />
                      <span>Créer un autre foyer</span>
                    </button>
                    <button type="button" role="menuitem" onClick={openHouseholdJoin}>
                      <UsersRound size={16} />
                      <span>Rejoindre un foyer</span>
                    </button>
                  </div>
                </div>
              )}
            </div>
            <div className="profile-wrap">
              <button
                type="button"
                className="avatar profile-button"
                aria-label="Ouvrir le menu du compte"
                aria-expanded={profileOpen}
                onClick={() => {
                  setProfileOpen((open) => !open);
                  setHouseholdOpen(false);
                }}
              >
                {(firstName || user.email || 'H').charAt(0).toUpperCase()}
              </button>
              <span className="greeting">Bienvenue{firstName ? ' ' + firstName : ''}</span>
              {profileOpen && (
                <div className="profile-menu" ref={profileMenuRef}>
                  <button
                    onClick={() => {
                      setProfileFirst(firstName);
                      setProfileLast(
                        String(user.user_metadata.last_name || user.user_metadata.family_name || ''),
                      );
                      setProfileBirth(String(user.user_metadata.date_of_birth || ''));
                      setProfileOpen(false);
                      setError('');
                      setModal('profile');
                    }}
                  >
                    Mon profil
                  </button>
                  <button
                    onClick={() => {
                      setProfileOpen(false);
                      setError('');
                      setModal('settings');
                    }}
                  >
                    <Settings size={15} /> Paramètres
                  </button>
                  <button
                    onClick={() => {
                      setProfileOpen(false);
                      setError('');
                      setModal('security');
                    }}
                  >
                    <ShieldCheck size={15} /> Sécurité
                  </button>
                  <button
                    onClick={() => {
                      setProfileOpen(false);
                      onSignOut();
                    }}
                  >
                    <LogOut size={15} /> Se déconnecter
                  </button>
                </div>
              )}
            </div>
          </div>
        </header>
        <div className="content" key={home?.id || 'no-household'}>
          <Suspense
            fallback={
              <div className="card" role="status">
                Chargement de la page…
              </div>
            }
          >
            <div className={tab === 'Vue d’ensemble' ? 'overview-toolbar' : 'welcome'}>
              {tab !== 'Vue d’ensemble' && !standalonePage && (
                <div>
                  <h1>{translateUi(tab)}</h1>
                  <p>{translateUi(pageDescriptions[tab] || 'Suivez votre foyer en un coup d’œil.')}</p>
                </div>
              )}
              {!standalonePage && (tab === 'Entrées d’argent' || tab === 'Sorties d’argent') && (
                <button
                  className="primary"
                  onClick={() => openNewEntry(tab === 'Entrées d’argent' ? 'income' : 'expense')}
                >
                  <Plus size={18} /> Ajouter une opération
                </button>
              )}
            </div>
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
            {learnedRule && home && (
              <div className="notice" role="status">
                Règle mémorisée : les libellés contenant « {learnedRule.key} » iront dans «{' '}
                {displayText(learnedRule.category)} ».{' '}
                <button
                  className="textbtn"
                  onClick={() => {
                    const rule = learnedRule;
                    setLearnedRule(null);
                    void supabase
                      .from('household_merchant_rules')
                      .delete()
                      .eq('household_id', home.id)
                      .eq('kind', rule.kind)
                      .eq('merchant_key', rule.key)
                      .then(({ error }) =>
                        setNotice(error ? 'La règle n’a pas pu être annulée.' : 'Règle annulée.'),
                      );
                  }}
                >
                  Annuler
                </button>
                <button onClick={() => setLearnedRule(null)} aria-label="Fermer">
                  ×
                </button>
              </div>
            )}
            {!standalonePage && showsBudgetAlert && monthlyStatus?.thresholdReached && (
              <div
                className={'budget-threshold-alert ' + (monthlyStatus.overBudget ? 'over-budget' : '')}
                role="alert"
              >
                <div>
                  <b>
                    {monthlyStatus.overBudget
                      ? 'Budget mensuel dépassé'
                      : monthlyStatus.percent !== null && monthlyStatus.percent >= 100
                        ? 'Budget mensuel atteint'
                        : 'Seuil de vigilance atteint : 90 % du budget'}
                  </b>
                  <span>
                    {fmt(expense)} dépensés sur {fmt(monthlyStatus.budgetCents)}
                    {monthlyStatus.percent !== null && <> · {Math.round(monthlyStatus.percent)} %</>} ·{' '}
                    {monthlyStatus.remainingCents < 0 ? (
                      <>dépassement de {fmt(-monthlyStatus.remainingCents)}</>
                    ) : (
                      <>reste {fmt(monthlyStatus.remainingCents)}</>
                    )}
                  </span>
                </div>
                <button type="button" onClick={() => setTab('Budget')}>
                  Voir le budget
                </button>
              </div>
            )}
            {!standalonePage &&
              tab === 'Vue d’ensemble' &&
              home &&
              month === now().slice(0, 7) &&
              !categoryBudgets.loading &&
              effectiveOverallBudget === null && (
                <div className="budget-threshold-alert budget-not-defined" role="status">
                  <div>
                    <b>Aucun budget mensuel défini</b>
                    <span>Définissez un plafond de dépenses pour recevoir une alerte à 90 %.</span>
                  </div>
                  <button type="button" onClick={() => setTab('Budget')}>
                    Définir le budget
                  </button>
                </div>
              )}
            {tab === 'Prêts et créances' && home ? (
              <LoansPage
                householdId={home.id}
                loans={loans}
                entries={entries}
                accounts={accountSnapshots}
                onChanged={() => load(home.id)}
                onAdd={addLoanEntry}
                onEdit={editEntry}
              />
            ) : tab === 'Banque' ? (
              home ? (
                <HouseholdBankingPage
                  multiCurrency={multiCurrency}
                  onEditEntry={editEntry}
                  householdId={home.id}
                  userId={userId}
                  categories={home.categories}
                  subcategories={subcategories}
                  people={home.people}
                  entries={entries}
                  refreshVersion={refreshVersion}
                  onImported={() => {
                    reconcileAfterImport.current = true;
                    return load(home.id);
                  }}
                />
              ) : (
                <div className="card taxonomy-empty">
                  Créez d’abord votre foyer pour relier une banque ou importer un relevé.
                </div>
              )
            ) : tab === 'Échéances' ? (
              home ? (
                <HouseholdObligationsPage
                  entries={entries}
                  householdId={home.id}
                  categories={home.categories.filter((c) => c.kind === 'expense' && c.active)}
                  month={month}
                  setMonth={setMonth}
                  refreshVersion={refreshVersion}
                />
              ) : (
                <div className="card taxonomy-empty">
                  Créez d’abord votre foyer pour planifier ses échéances.
                </div>
              )
            ) : tab === 'Mon mois' ? (
              <MonthPage
                householdId={home?.id || ''}
                people={activePeople}
                holders={holders}
                person={person}
                setPerson={choosePerson}
                accountOf={accountDirectory.account}
                onChanged={() => load(home?.id)}
                entries={entries}
                month={month}
                setMonth={setMonth}
                budgets={categoryBudgets.rows}
                onEdit={editEntry}
              />
            ) : tab === 'Prévisions' ? (
              home ? (
                <ForecastPage
                  householdId={home.id}
                  entries={entries}
                  categories={home.categories}
                  people={activePeople}
                  holders={holders}
                  person={person}
                  setPerson={choosePerson}
                  accountOf={accountDirectory.account}
                  refreshVersion={refreshVersion}
                />
              ) : (
                <div className="card taxonomy-empty">Créez un foyer pour définir des plafonds.</div>
              )
            ) : tab === 'Budget annuel' ? (
              home ? (
                <AnnualBudgetPage
                  householdId={home.id}
                  entries={entries}
                  categories={home.categories}
                  subcategories={subcategories}
                  refreshVersion={refreshVersion}
                  onChanged={() => load(home.id)}
                />
              ) : (
                <div className="card taxonomy-empty">Créez un foyer pour définir des plafonds.</div>
              )
            ) : tab === 'Projet long terme' ? (
              home ? (
                <ProjectionPage householdId={home.id} refreshVersion={refreshVersion} />
              ) : (
                <div className="card taxonomy-empty">Créez un foyer pour définir des plafonds.</div>
              )
            ) : tab === 'Objectifs' ? (
              home ? (
                <HouseholdGoalsPage householdId={home.id} refreshVersion={refreshVersion} />
              ) : (
                <div className="card taxonomy-empty">
                  Créez d’abord votre foyer pour définir ses objectifs.
                </div>
              )
            ) : tab === 'Bilan' ? (
              <MonthlyReportPage
                categoryBudgets={categoryBudgets.rows}
                entries={entries}
                plans={plans}
                month={month}
                setMonth={setMonth}
              />
            ) : tab === 'Documents' ? (
              home ? (
                <HouseholdDocumentsPage
                  householdId={home.id}
                  userId={userId}
                  refreshVersion={refreshVersion}
                />
              ) : (
                <div className="card taxonomy-empty">
                  Créez d’abord votre foyer pour partager ses documents.
                </div>
              )
            ) : tab === 'Catégories' ? (
              home ? (
                <>
                  <CategoryManager
                    householdId={home.id}
                    categories={home.categories}
                    subcategories={subcategories}
                    entries={entries}
                    onRefresh={async () => {
                      if (!(await load()))
                        throw new Error(
                          'Modification enregistrée, mais actualisation impossible. Réessayez de charger les données.',
                        );
                    }}
                  />
                  <AiCategorizationPanel
                    householdId={home.id}
                    categories={home.categories}
                    subcategories={subcategories}
                    entries={entries}
                    onChanged={async () => {
                      await load();
                    }}
                  />
                  <ClassificationReferenceManager
                    householdId={home.id}
                    userId={user.id}
                    categories={home.categories}
                    subcategories={subcategories}
                    entries={entries}
                    open
                    onChanged={async () => {
                      await load();
                    }}
                  />
                </>
              ) : (
                <div className="card taxonomy-empty">
                  Créez d’abord votre foyer pour gérer vos catégories.
                </div>
              )
            ) : tab === 'Vue d’ensemble' ? (
              <>
                <CompactOverview
                  accountOf={(e) => accountDirectory.account(e)?.id}
                  lateLoans={loans
                    .filter((l) => l.expected_repayment_on && l.expected_repayment_on < now())
                    .map((l) => ({ borrower: l.borrower, outstanding: loanPosition(l, entries).outstanding }))
                    .filter((l) => l.outstanding > 0)}
                  onLoans={() => setTab('Prêts et créances')}
                  householdId={home?.id}
                  onBudgetChanged={() => load(home?.id)}
                  accountLoading={
                    accountSnapshotVersion !== refreshVersion || accountSnapshotHousehold !== home?.id
                  }
                  receivablesCents={loans.reduce((n, l) => n + loanPosition(l, entries).outstanding, 0)}
                  duplicateCount={duplicateState.householdId === home?.id ? duplicateState.count : 0}
                  duplicateError={duplicateState.householdId === home?.id ? duplicateState.error : ''}
                  categories={home?.categories || []}
                  categoryBudgets={categoryBudgets.rows}
                  categoryBudgetError={categoryBudgets.error}
                  categoryBudgetsLoading={categoryBudgets.loading}
                  accounts={accountSnapshots}
                  accountError={accountSnapshotError}
                  entries={entries}
                  month={month}
                  setMonth={setMonth}
                  budgetCents={effectiveOverallBudget}
                  budgetLabel={overall.source === 'envelopes' ? 'Somme des enveloppes' : 'Plafond global'}
                  today={now()}
                  loading={loading}
                  onBank={() => setTab('Banque')}
                  onBudget={() => setTab('Budget')}
                  onIncome={() => setTab('Entrées d’argent')}
                  onExpenses={() => setTab('Sorties d’argent')}
                  onReport={() => setTab('Bilan')}
                />
                {home && (
                  <HouseholdPulse
                    householdId={home.id}
                    month={month}
                    refreshVersion={refreshVersion}
                    onOpenBills={() => setTab('Échéances')}
                  />
                )}
              </>
            ) : (tab === 'Entrées d’argent' || tab === 'Sorties d’argent') && home ? (
              <OperationsPage
                key={home.id + tab}
                householdId={home.id}
                entries={entries}
                categories={home.categories}
                subcategories={subcategories}
                people={home.people}
                month={month}
                setMonth={setMonth}
                kind={tab === 'Entrées d’argent' ? 'income' : 'expense'}
                onEdit={editEntry}
                onAdd={() => openNewEntry(tab === 'Entrées d’argent' ? 'income' : 'expense')}
                onChanged={() => load(home.id)}
              />
            ) : tab === 'Budget' ? (
              <BudgetWorkspace
                householdId={home?.id}
                onChanged={() => load(home?.id)}
                categories={home?.categories || []}
                entries={entries}
                budgets={categoryBudgets.rows}
                month={month}
                setMonth={setMonth}
                loading={categoryBudgets.loading}
                error={categoryBudgets.error}
                settings={
                  <div className="budget-page">
                    <div className="budget-period">{periodControl}</div>
                    {home && (
                      <RecurringBudgetPlanner
                        entries={entries}
                        householdId={home.id}
                        categories={home.categories}
                        rules={categoryBudgets.rules}
                        overrides={categoryBudgets.overrides}
                        month={month}
                        onChanged={() => load(home.id)}
                      />
                    )}
                    <div className="budget-page-grid">
                      <section className="card budget-plan">
                        <div>
                          <span className="overline">Préparer la suite</span>
                          <h2>Budget prévisionnel</h2>
                          <p>
                            Définissez vos objectifs pour la période sélectionnée. Les dépenses annuelles sont
                            présentées séparément.
                          </p>
                        </div>
                        <form onSubmit={saveBudget}>
                          <label>
                            Entrées courantes prévues (€)
                            <input
                              type="number"
                              min="0"
                              max="1000000000"
                              step="0.01"
                              required
                              value={planIncome}
                              onChange={(e) => {
                                planDirty.current = true;
                                setPlanIncome(e.target.value);
                              }}
                            />
                          </label>
                          {overall.source === 'envelopes' && (
                            <p className="field-help">
                              Ce mois a des enveloppes par catégorie : le budget de dépenses suivi est leur
                              somme, soit <b>{fmt(overall.cents || 0)}</b>. Le montant ci-dessous ne sert que
                              pour un mois sans enveloppe.
                            </p>
                          )}
                          <label>
                            Sorties de consommation prévues (€)
                            <input
                              type="number"
                              min="0"
                              max="1000000000"
                              step="0.01"
                              required
                              value={planExpense}
                              onChange={(e) => {
                                planDirty.current = true;
                                setPlanExpense(e.target.value);
                              }}
                            />
                          </label>
                          <div className="plan-actions">
                            <button type="button" className="secondary" onClick={suggestBudget}>
                              Reprendre le mois précédent
                            </button>
                            <button className="primary" disabled={!home || saving}>
                              {saving ? 'Enregistrement…' : 'Enregistrer'}
                            </button>
                          </div>
                        </form>
                        {plans.some((p) => p.month === month + '-01') && (
                          <p className="plan-summary">
                            Reste prévu :{' '}
                            <b>{fmt(Math.round((Number(planIncome) - Number(planExpense)) * 100))}</b> ·
                            Dépenses enregistrées : <b>{fmt(expense)}</b>
                          </p>
                        )}
                        <p className="annual-note">
                          Provision des dépenses annuelles pour ce mois : <b>{fmt(provision)}</b>. Montant
                          réparti de janvier à décembre de l’année indiquée, sans créer d’opérations
                          mensuelles.
                        </p>
                      </section>
                      <Consumption
                        income={income}
                        expense={expense}
                        rate={home?.savingsRate ?? null}
                        onEdit={() => {
                          if (home?.role !== 'owner') return;
                          setSavingsRate(home?.savingsRate == null ? '' : String(home.savingsRate / 100));
                          setError('');
                          setModal('savings');
                        }}
                      />
                    </div>
                    <details className="budget-tool">
                      <summary>Plafonds par catégorie</summary>
                      <CategoryEnvelopePlanner
                        effectiveBudgets={categoryBudgets.rows}
                        onChanged={() => load(home?.id)}
                        householdId={home?.id || ''}
                        categories={home?.categories.filter((c) => c.kind === 'expense' && c.active) || []}
                        month={month}
                        entries={actual}
                        refreshVersion={refreshVersion}
                      />
                    </details>
                    {home && (
                      <details className="budget-tool">
                        <summary>Mouvements d’épargne</summary>
                        <SavingsMovementTracker householdId={home.id} refreshVersion={refreshVersion} />
                      </details>
                    )}
                    <button
                      className="secondary"
                      disabled={home?.role !== 'owner'}
                      onClick={() => {
                        if (home) {
                          setName(home.name);
                          setInc(JSON.parse(home.incomeTypes));
                          setExp(JSON.parse(home.expenseTypes));
                          setPeopleDraft(
                            home.people
                              .filter((person) => person.active)
                              .map((person) => ({
                                id: person.id,
                                name: person.name,
                                relationship: person.relationship,
                                isPrimary: person.isPrimary,
                              })),
                          );
                          setCreateNewHousehold(false);
                        }
                        setModal('setup');
                      }}
                    >
                      Personnaliser mon foyer
                    </button>
                  </div>
                }
              />
            ) : tab === 'Astuces' ? (
              <div className="tips-page">
                <div className="period">
                  <div>
                    <span className="periodlabel">Conseils personnalisés</span>
                    <h2>Vos pistes pour {month.slice(0, 4)}</h2>
                  </div>
                  {periodControl}
                </div>
                <div className="tips-intro">
                  <Sparkles size={19} />
                  <div>
                    <b>Des idées à adapter à votre foyer</b>
                    <p>Basées sur vos opérations enregistrées cette année.</p>
                  </div>
                </div>
                {tips.length === 0 ? (
                  <div className="card tips-empty">
                    <h2>Vos astuces prendront forme ici</h2>
                    <p>
                      Ajoutez vos entrées d’argent et dépenses pour obtenir des pistes adaptées à votre
                      historique.
                    </p>
                  </div>
                ) : (
                  <div className="tips-grid">
                    {tips.map((t) => (
                      <article className="card tip-card" key={t.id}>
                        <div className="tip-badge">
                          <Sparkles size={15} /> {t.type === 'timing' ? 'Calendrier' : 'Vos habitudes'}
                        </div>
                        {t.type === 'timing' ? (
                          <>
                            <h2>Regarder la date de « {displayText(t.label)} »</h2>
                            <p>
                              Cette dépense annuelle de <b>{fmt(t.amount)}</b> est datée de{' '}
                              {monthLabel(t.currentMonth!)}. Les revenus enregistrés y sont de{' '}
                              <b>{fmt(t.currentIncome!)}</b>, contre <b>{fmt(t.betterIncome!)}</b> en{' '}
                              {monthLabel(t.betterMonth!)}.
                            </p>
                            <div className="tip-action">
                              Si votre fournisseur le permet, examinez la possibilité de déplacer une
                              prochaine échéance vers {monthLabel(t.betterMonth!)}. Vérifiez les autres
                              charges, le solde disponible et les éventuels frais avant de décider.
                            </div>
                            <small>
                              Comparaison fondée sur les revenus saisis, sans garantie qu’ils se reproduisent.
                            </small>
                          </>
                        ) : (
                          <>
                            <h2>Faire le point sur {displayText(t.label)}</h2>
                            <p>
                              Cette catégorie représente <b>{fmt(t.amount)}</b> de dépenses enregistrées en{' '}
                              {month.slice(0, 4)}. C’est la catégorie la plus importante dans les données
                              saisies.
                            </p>
                            <div className="tip-action">
                              Consultez son détail pour identifier les dépenses récurrentes ou ajustables
                              selon vos priorités.
                            </div>
                            <small>
                              Le total dépend de l’exhaustivité de vos saisies et ne suppose pas qu’une
                              dépense soit superflue.
                            </small>
                          </>
                        )}
                      </article>
                    ))}
                  </div>
                )}
                <p className="tips-foot">
                  Conseils fondés sur vos saisies; vérifiez les conditions avant d’agir.
                </p>
              </div>
            ) : (
              <>
                <details
                  className={
                    tab === 'Vue d’ensemble'
                      ? 'dashboard-month-details'
                      : 'dashboard-month-details dashboard-month-details-always-open'
                  }
                  open={!compactOverview || tab !== 'Vue d’ensemble' || overviewMonthOpen}
                  onToggle={(event) => {
                    if (compactOverview && tab === 'Vue d’ensemble')
                      setOverviewMonthOpen(event.currentTarget.open);
                  }}
                >
                  <summary>
                    <span>Détail du mois</span>
                    <small>
                      Revenus {fmt(income)} · dépenses {fmt(expense)}
                    </small>
                  </summary>
                  {(!compactOverview || tab !== 'Vue d’ensemble' || overviewMonthOpen) && (
                    <div className="dashboard-month-details-content">
                      <div className="dashboard-split">
                        <div className="month-column">
                          <div
                            className={
                              tab === 'Vue d’ensemble'
                                ? 'period period-compact overview-period-secondary'
                                : 'period period-compact'
                            }
                          >
                            {periodControl}
                          </div>
                          <div className="stats">
                            <div className="stat card">
                              <div className="stathead">
                                <span>Entrées courantes</span>
                                <div className="ico green">
                                  <ArrowDownLeft size={18} />
                                </div>
                              </div>
                              <strong>{fmt(income)}</strong>
                              <p>Revenus affectés à cette période</p>
                            </div>
                            <div className="stat card">
                              <div className="stathead">
                                <span>Sorties courantes</span>
                                <div className="ico peach">
                                  <ArrowUpRight size={18} />
                                </div>
                              </div>
                              <strong>{fmt(expense)}</strong>
                              <p>Dépenses datées de cette période</p>
                            </div>
                            <div className="stat card highlight">
                              <div className="stathead">
                                <span>Reste du mois</span>
                                <div className="ico cream">
                                  <Wallet size={18} />
                                </div>
                              </div>
                              <strong>{fmt(balance)}</strong>
                              <p>Revenus + remboursements − dépenses − épargne et placements nets</p>
                            </div>
                          </div>
                          {flows.savingsDeposits +
                            flows.savingsWithdrawals +
                            flows.transfersReceived +
                            flows.transfersSent +
                            flows.needsReviewReceived +
                            flows.needsReviewSent +
                            flows.refundsReceived +
                            flows.refundsReversed >
                            0 && (
                            <div
                              className="flow-summary"
                              aria-label="Mouvements exclus ou séparés du revenu et des dépenses"
                            >
                              <span>
                                Épargne : −{fmt(flows.savingsDeposits)} / +{fmt(flows.savingsWithdrawals)}
                              </span>
                              <span>
                                Transferts : +{fmt(flows.transfersReceived)} / −{fmt(flows.transfersSent)}
                              </span>
                              <span>
                                Remboursements : +{fmt(flows.refundsReceived)} / −{fmt(flows.refundsReversed)}
                              </span>
                              {flows.needsReviewReceived + flows.needsReviewSent > 0 && (
                                <span>
                                  À vérifier : {fmt(flows.needsReviewReceived + flows.needsReviewSent)}
                                </span>
                              )}
                              <small>
                                Les transferts internes et l’épargne ne gonflent ni les revenus ni les
                                dépenses.
                              </small>
                            </div>
                          )}
                          <section className="card expense-class">
                            <div>
                              <span className="overline">Vos dépenses</span>
                              <h2>Récurrentes et ponctuelles</h2>
                              <p>Montants enregistrés pour la période sélectionnée.</p>
                            </div>
                            <div className="expense-class-values">
                              <div>
                                <span>Récurrentes</span>
                                <b>{fmt(expenseSplit.recurring)}</b>
                              </div>
                              <div>
                                <span>Ponctuelles</span>
                                <b>{fmt(expenseSplit.oneOff)}</b>
                              </div>
                              {expenseSplit.unclassified > 0 && (
                                <div>
                                  <span>À classer</span>
                                  <b>{fmt(expenseSplit.unclassified)}</b>
                                </div>
                              )}
                            </div>
                          </section>
                        </div>
                      </div>
                    </div>
                  )}
                </details>
                <div className="grid">
                  <section className="card activity">
                    <div className="sectionhead">
                      <div>
                        <span className="overline">Votre activité</span>
                        <h2>
                          {activeCategoryFilter
                            ? `Activité · ${activeCategoryFilter}`
                            : 'Dernières opérations'}
                        </h2>
                      </div>
                      {activeCategoryFilter && (
                        <button className="textbtn" onClick={() => setSelectedCategory(null)}>
                          Tout afficher
                        </button>
                      )}
                      {tab !== 'Vue d’ensemble' && (
                        <button
                          className="textbtn"
                          onClick={() => openNewEntry(tab === 'Entrées d’argent' ? 'income' : 'expense')}
                        >
                          Ajouter <Plus size={16} />
                        </button>
                      )}
                    </div>
                    {loading ? (
                      <p>Chargement…</p>
                    ) : shown.length === 0 ? (
                      <div className="empty">
                        <div className="emptyicon">
                          <Wallet size={23} />
                        </div>
                        <h3>
                          {tab === 'Vue d’ensemble' ? 'Votre foyer est prêt à démarrer' : 'Tout commence ici'}
                        </h3>
                        <p>
                          {tab === 'Vue d’ensemble'
                            ? 'Ajoutez quelques opérations ou importez un relevé. Les exemples ci-dessous expliquent comment les mouvements seront comptés; ils ne sont pas enregistrés.'
                            : 'Ajoutez votre première opération pour voir votre budget prendre forme.'}
                        </p>
                        {tab === 'Vue d’ensemble' ? (
                          <>
                            <div className="flow-demo">
                              <span>
                                <b>+ 2 300 €</b> Salaire · revenu
                              </span>
                              <span>
                                <b>− 42,80 €</b> Supermarché · dépense
                              </span>
                              <span>
                                <b>+ 150 €</b> Livret A · épargne, hors revenus
                              </span>
                            </div>
                            <div className="empty-actions">
                              <button className="primary" onClick={() => openNewEntry('expense')}>
                                <Plus size={16} /> Saisir une opération
                              </button>
                              <button className="secondary" onClick={() => setTab('Banque')}>
                                <FileUp size={16} /> Importer un relevé
                              </button>
                            </div>
                            <small>
                              Après validation, les lignes du relevé sont ajoutées au bilan automatiquement.
                              Les virements incertains restent « à vérifier ».
                            </small>
                          </>
                        ) : (
                          <button
                            className="secondary"
                            onClick={() => openNewEntry(tab === 'Entrées d’argent' ? 'income' : 'expense')}
                          >
                            <Plus size={16} /> Ajouter une opération
                          </button>
                        )}
                      </div>
                    ) : (
                      <div className="rows">
                        {shown.map((x) => (
                          <div
                            className={'row ' + (tab === 'Vue d’ensemble' ? '' : 'row-editable')}
                            key={x.id}
                            title={displayText(
                              tab === 'Vue d’ensemble' ? undefined : 'Cliquez pour modifier',
                            )}
                            onClick={(e) => {
                              if (
                                tab === 'Vue d’ensemble' ||
                                (e.target as Element).closest('button,select,input,label,a')
                              )
                                return;
                              editEntry(x);
                            }}
                          >
                            <div className={'rowicon ' + (x.kind === 'income' ? 'green' : 'peach')}>
                              {x.kind === 'income' ? <ArrowDownLeft size={18} /> : <ArrowUpRight size={18} />}
                            </div>
                            <div className="rowdesc">
                              <b>{displayText(x.label)}</b>
                              <small>
                                {displayText(x.category)}
                                {x.subcategory ? ' / ' + x.subcategory : ''}
                                {(x.flowType || 'standard') !== 'standard' && (
                                  <small className="flow-badge">{flowTypeLabel(x.flowType, x.kind)}</small>
                                )}{' '}
                                ·{' '}
                                {home?.people.find((person) => person.id === x.personId)?.name || 'En commun'}{' '}
                                ·{' '}
                                {new Date(x.date + 'T12:00:00').toLocaleDateString(appLocale(), {
                                  day: 'numeric',
                                  month: 'short',
                                })}
                                {x.date > now() ? ' · Prévu, hors réalisé' : ''}
                                {x.frequency === 'annual' ? ' · Annuel' : ''}
                                {x.incomeAllocation === 'next_month' ? ' · Affecté au mois suivant' : ''}
                              </small>
                              {x.kind === 'expense' && tab === 'Vue d’ensemble' && (
                                <small>
                                  {x.expenseType === 'recurring'
                                    ? 'Récurrente'
                                    : x.expenseType === 'one_off'
                                      ? 'Ponctuelle'
                                      : 'À classer'}
                                </small>
                              )}
                              {x.kind === 'expense' && tab !== 'Vue d’ensemble' && (
                                <label className="classify-label">
                                  <span className="sr-only">Type de dépense pour {displayText(x.label)}</span>
                                  <select
                                    value={x.expenseType || ''}
                                    onChange={(e) => {
                                      if (e.target.value)
                                        post({ action: 'classify', id: x.id, expenseType: e.target.value });
                                    }}
                                  >
                                    <option value="" disabled>
                                      À classer
                                    </option>
                                    <option value="recurring">Récurrente</option>
                                    <option value="one_off">Ponctuelle</option>
                                  </select>
                                </label>
                              )}
                            </div>
                            <strong className={x.kind === 'income' ? 'positive' : ''}>
                              {x.kind === 'income' ? '+' : '−'} {fmt(x.amount)}
                            </strong>
                            {tab !== 'Vue d’ensemble' && (
                              <>
                                <button
                                  aria-label={displayText('Modifier ' + x.label)}
                                  title="Modifier"
                                  className="delete edit-entry"
                                  onClick={() => editEntry(x)}
                                >
                                  <Pencil size={16} />
                                </button>
                                <button
                                  aria-label={displayText('Supprimer ' + x.label)}
                                  className="delete"
                                  onClick={() => {
                                    if (confirm('Supprimer cette opération ?'))
                                      post({ action: 'delete', id: x.id });
                                  }}
                                >
                                  <Trash2 size={16} />
                                </button>
                              </>
                            )}
                          </div>
                        ))}
                      </div>
                    )}
                  </section>
                  <div className="rightcol">
                    {tab !== 'Vue d’ensemble' && (
                      <CategoryChart
                        entries={actual}
                        selectedCategory={tab === 'Sorties d’argent' ? activeCategoryFilter : undefined}
                        onSelectCategory={tab === 'Sorties d’argent' ? setSelectedCategory : undefined}
                      />
                    )}
                    <section className="insight">
                      <div className="insighttop">
                        <Sparkles size={18} />
                        <span>Le petit conseil</span>
                      </div>
                      <h3>
                        {income || expense
                          ? balance < 0
                            ? 'Gardez un œil sur votre équilibre.'
                            : 'Votre budget prend forme.'
                          : 'Chaque grand projet commence par un premier pas.'}
                      </h3>
                      <p>
                        {income || expense
                          ? balance < 0
                            ? 'Vos sorties d’argent dépassent vos entrées d’argent sur la période sélectionnée.'
                            : 'Continuez à renseigner vos opérations pour suivre votre reste du mois.'
                          : 'Renseignez vos entrées d’argent et vos sorties d’argent pour y voir plus clair.'}
                      </p>
                      <span className="insightfoot">
                        Un conseil basé sur vos saisies <ArrowRight size={15} />
                      </span>
                    </section>
                  </div>
                </div>
                <div className="bottomnote">
                  <Sparkles size={16} />
                  <span>Vos données sont enregistrées dans votre compte.</span>
                  {tab !== 'Vue d’ensemble' && (
                    <button
                      disabled={home?.role !== 'owner'}
                      onClick={() => {
                        if (home) {
                          setName(home.name);
                          setInc(JSON.parse(home.incomeTypes));
                          setExp(JSON.parse(home.expenseTypes));
                          setPeopleDraft(
                            home.people
                              .filter((person) => person.active)
                              .map((person) => ({
                                id: person.id,
                                name: person.name,
                                relationship: person.relationship,
                                isPrimary: person.isPrimary,
                              })),
                          );
                          setCreateNewHousehold(false);
                        }
                        setModal('setup');
                      }}
                    >
                      Personnaliser mon foyer <ArrowRight size={15} />
                    </button>
                  )}
                </div>
              </>
            )}
          </Suspense>
        </div>
        {home && (
          <button
            type="button"
            className="quick-add-fab"
            aria-label="Ajout rapide d’une opération"
            title="Ajout rapide"
            onClick={() => setQuickOpen(true)}
          >
            +
          </button>
        )}
        {home && quickOpen && (
          <QuickAdd
            categories={home.categories}
            suggest={suggestCategoryName}
            onClose={() => setQuickOpen(false)}
            onSave={saveQuickEntry}
            onMore={(draft) => {
              setQuickOpen(false);
              openNewEntry(draft.kind || 'expense');
              setLabel(draft.label || '');
              setAmount(draft.amount);
              setDate(draft.date || now());
              setCategory(draft.category || '');
            }}
          />
        )}
      </main>
      {modal && (
        <div
          className="overlay"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget && home) setModal('');
          }}
        >
          <div className="dialog">
            {error && (
              <div className="error" role="alert">
                {displayText(error)}
              </div>
            )}
            <button className="dialogclose" aria-label="Fermer" onClick={() => setModal('')}>
              <X />
            </button>
            {modal === 'savings' ? (
              <SavingsDialog
                saveSavings={saveSavings}
                savingsRate={savingsRate}
                setSavingsRate={setSavingsRate}
                saving={saving}
              />
            ) : modal === 'profile' ? (
              <ProfileDialog
                saveProfile={saveProfile}
                profileFirst={profileFirst}
                setProfileFirst={setProfileFirst}
                profileLast={profileLast}
                setProfileLast={setProfileLast}
                profileBirth={profileBirth}
                setProfileBirth={setProfileBirth}
                profileBusy={profileBusy}
                email={user.email || ''}
                today={now()}
              />
            ) : modal === 'sharing' && home ? (
              <HouseholdSharingDialog householdId={home.id} householdName={home.name} role={home.role} />
            ) : modal === 'setup' && home?.role === 'member' && !createNewHousehold ? (
              <div>
                <span className="overline">Paramètres du foyer</span>
                <h2>Accès propriétaire requis</h2>
                <p>Seul le propriétaire peut modifier les paramètres du foyer.</p>
              </div>
            ) : modal === 'join' ? (
              <HouseholdJoinDialog
                onJoined={async (householdId, householdName) => {
                  await load(householdId);
                  setModal('');
                  setNotice(`Vous avez rejoint « ${householdName} ».`);
                }}
              />
            ) : modal === 'security' ? (
              <Suspense fallback={<p role="status">Chargement…</p>}>
                <SecurityPanel email={user.email || ''} />
              </Suspense>
            ) : modal === 'settings' ? (
              <SettingsDialog
                initialTheme={theme}
                initialLanguage={language}
                initialMultiCurrency={multiCurrency}
                household={
                  home ? { id: home.id, currency: home.currency, owner: home.role === 'owner' } : null
                }
                onApply={(nextTheme, nextLanguage, nextMulti, currencyChanged) => {
                  setTheme(nextTheme);
                  setLanguage(nextLanguage);
                  setMultiCurrency(nextMulti);
                  setModal('');
                  setNotice('Préférences enregistrées.');
                  if (currencyChanged) void load(home?.id);
                }}
              />
            ) : modal === 'setup' ? (
              <HouseholdSetupDialog
                setupIncome={setupIncome}
                setSetupIncome={setSetupIncome}
                setupExpense={setupExpense}
                setSetupExpense={setSetupExpense}
                startingAccounts={startingAccounts}
                setStartingAccounts={setStartingAccounts}
                isCreating={!home || createNewHousehold}
                saving={saving}
                name={name}
                setName={setName}
                incomeTypes={inc}
                setIncomeTypes={setInc}
                expenseTypes={exp}
                setExpenseTypes={setExp}
                custom={custom}
                setCustom={setCustom}
                customKind={customKind}
                setCustomKind={setCustomKind}
                people={peopleDraft}
                setPeople={setPeopleDraft}
                onSubmit={saveHome}
                onJoin={() => setModal('join')}
              />
            ) : (
              <EntryDialog
                onLabelSettled={(value) => {
                  const name = suggestCategoryName(value, kind);
                  if (name) setCategory(name);
                }}
                accountId={entryAccountId}
                setAccountId={setEntryAccountId}
                accounts={accountSnapshots}
                loanId={entryLoanId}
                setLoanId={setEntryLoanId}
                loans={loans}
                paymentMethod={paymentMethod}
                setPaymentMethod={setPaymentMethod}
                imported={Boolean(originalEntry?.bankTransactionId)}
                kind={kind}
                setKind={setKind}
                label={label}
                setLabel={setLabel}
                amount={amount}
                setAmount={setAmount}
                date={date}
                setDate={setDate}
                category={category}
                setCategory={setCategory}
                categories={cats}
                subcategoryId={subId}
                setSubcategoryId={setSubId}
                subcategories={activeSubs}
                pickerCategories={cats
                  .map((name) => home?.categories.find((c) => c.kind === kind && c.name === name))
                  .filter((c): c is NonNullable<typeof c> => Boolean(c))}
                pickerSubcategories={subcategories.filter(
                  (x) => x.active || x.id === originalEntry?.subcategoryId,
                )}
                newSubcategory={subName}
                setNewSubcategory={setSubName}
                addSubcategory={addSubcategory}
                frequency={frequency}
                setFrequency={setFrequency}
                expenseType={expenseType}
                setExpenseType={setExpenseType}
                flowType={flowType}
                setFlowType={setFlowType}
                allocation={allocation}
                setAllocation={setAllocation}
                personId={personId}
                setPersonId={setPersonId}
                people={home?.people || []}
                editingId={editingId}
                saving={saving}
                onSubmit={add}
              />
            )}
          </div>
        </div>
      )}
    </div>
  );
}
