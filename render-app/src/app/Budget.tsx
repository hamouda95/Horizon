import { confirmText } from '../lib/confirm';
import { errorMessage } from '../lib/errors';
import type { User } from '@supabase/supabase-js';
import type { CSSProperties } from 'react';
import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react';
import PersonSwitch from '../components/PersonSwitch';
import { ProfileDialog, SavingsDialog } from '../features/banking/AccountDialogs';
import {
  startingAccountsPayload,
  startingBudgetPayload,
  type StartingAccountDraft,
} from '../features/banking/StartingAccountsEditor';
import BudgetSettings from '../features/budget/BudgetSettings';
import BudgetWorkspace from '../features/budget/BudgetWorkspace';
import { overallBudget } from '../features/budget/overall-budget';
import CategoryManager from '../features/categories/CategoryManager';
import AiCategorizationPanel from '../features/classification/AiCategorizationPanel';
import ClassificationReferenceManager from '../features/classification/ClassificationReferenceManager';
import LessonToast from '../features/classification/LessonToast';
import HouseholdJoinDialog from '../features/household/HouseholdJoinDialog';
import HouseholdSetupDialog from '../features/household/HouseholdSetupDialog';
import HouseholdSharingDialog from '../features/household/HouseholdSharingDialog';
import LoansPage from '../features/loans/LoansPage';
import EntryDialog from '../features/operations/EntryDialog';
import OperationsPage from '../features/operations/OperationsPage';
import QuickAdd from '../features/operations/QuickAdd';
import { mergeManualIntoImported, reconcileCandidates } from '../features/operations/reconcile';
import { useEntryForm } from '../features/operations/useEntryForm';
import CompactOverview from '../features/overview/CompactOverview';
import HouseholdPulse from '../features/overview/HouseholdPulse';
import { useAccountDirectory } from '../hooks/useAccountDirectory';
import { useCategoryBudgets } from '../hooks/useCategoryBudgets';
import { useCorrections } from '../hooks/useCorrections';
import { useHouseholdData } from '../hooks/useHouseholdData';
import { supabase } from '../lib/client';
import { setAppCurrency } from '../lib/currency';
import type { Tables } from '../lib/database.types';
import { localToday } from '../lib/dates';
import { translateScreen } from '../lib/dom-translation';
import { loanPosition } from '../lib/finance-engine';
import { setUiLanguage, translateUi } from '../lib/i18n';
import { personalEntries } from '../lib/person-view';
import { forgetGesture, revealErrors } from '../lib/reveal-errors';
import { displayText, plural } from '../lib/text';
import BudgetNotifications from './BudgetNotifications';
import HouseholdGate from './HouseholdGate';
import ModalShell from './ModalShell';
import { hashForPage, isLandingVisit, pageDescriptions, pageFromHash } from './navigation';
import SettingsDialog, {
  isLanguagePreference,
  type LanguagePreference,
  type ThemePreference,
} from './SettingsDialog';
import Sidebar, { useSidebar } from './Sidebar';
import TipsPage from './TipsPage';
import TopBar, { type TopBarAction } from './TopBar';

// Coquille de l'app : charge le foyer, tient la page et le mois affichés, ouvre les dialogues, et donne à chaque page
// les mêmes données. Les calculs vivent dans lib/ et dans les pages, jamais ici.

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
  | 'owner_person_id'
>;
const modalLabels: Record<string, string> = {
  savings: 'Objectif d’épargne',
  profile: 'Mon profil',
  sharing: 'Partager mon foyer',
  join: 'Rejoindre un foyer',
  security: 'Sécurité',
  settings: 'Préférences',
  setup: 'Mon foyer',
};
/** Applique les ajouts et retraits du formulaire à la liste actuelle : une catégorie créée entre-temps est gardée. */
function mergeTypes(current: string, opened: string[], edited: string[]): string[] {
  const kept = (JSON.parse(current) as string[]).filter(
    (name) => !opened.includes(name) || edited.includes(name),
  );
  return [...kept, ...edited.filter((name) => !opened.includes(name) && !kept.includes(name))];
}

/** Le titulaire, sous le nom de son compte : c'est lui que les virements reçus désignent. */
const ownerDraft = (user: User) => {
  const { first_name, last_name, full_name } = user.user_metadata;
  const name = String([first_name, last_name].filter(Boolean).join(' ') || full_name || '')
    .trim()
    .slice(0, 60);
  return { name: name || 'Moi', relationship: 'self' as const, isPrimary: true };
};

export default function Budget({ user, onSignOut }: { user: User; onSignOut: () => void }) {
  const userId = user.id;
  const firstName = String(
    user.user_metadata.first_name ||
      user.user_metadata.given_name ||
      user.user_metadata.full_name?.split(' ')[0] ||
      '',
  ).trim();
  const [profileFirst, setProfileFirst] = useState(firstName),
    [profileLast, setProfileLast] = useState(
      String(user.user_metadata.last_name || user.user_metadata.family_name || ''),
    ),
    [profileBirth, setProfileBirth] = useState(String(user.user_metadata.date_of_birth || '')),
    [profileBusy, setProfileBusy] = useState(false);
  /** Listes de catégories à l'ouverture des réglages, pour n'envoyer que ce qui a changé. */
  const openedTypes = useRef<{ income: string[]; expense: string[] }>({ income: [], expense: [] });
  const inviteHandled = useRef(false);
  const bankCallbackHandled = useRef(false);
  const [tab, setTab] = useState(() => pageFromHash(window.location.hash)),
    [modal, setModal] = useState(''),
    [menu, setMenu] = useState(false),
    [month, setMonth] = useState(now().slice(0, 7));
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
  const sidebar = useSidebar(user, setError);
  const corrections = useCorrections({
    householdId: home?.id || '',
    userId,
    entries,
    refreshVersion,
    reload: () => load(home?.id),
  });
  const accountDirectory = useAccountDirectory(home?.id || '', entries.length + refreshVersion);
  // Household or one member: the choice is remembered on this device and shared by the pages that show totals.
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
  // Opérations de la vue choisie : la vue d'ensemble et le bilan font leurs totaux dessus.
  const viewEntries = useMemo(
    () => (person ? personalEntries(entries, accountDirectory.account, activePeople, person) : entries),
    [entries, accountDirectory, activePeople, person],
  );
  const viewSwitch = <PersonSwitch people={holders} value={person} onChange={choosePerson} />;
  // After a statement import, a manual entry is confirmed by itself only when one operation of that very import has
  // the same amount to the cent; the others stay in the register's list to be chosen by hand.
  const reconcileAfterImport = useRef<Set<string> | null>(null);
  useEffect(() => {
    const before = reconcileAfterImport.current;
    if (!before || !home) return;
    reconcileAfterImport.current = null;
    const pairs = reconcileCandidates(entries, accountDirectory.account, localToday()).certain.filter(
      (pair) => !before.has(pair.imported.id) && pair.manual.amount === pair.imported.amount,
    );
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
          ) +
            ' : ' +
            pairs
              .slice(0, Math.min(done, 5))
              .map(
                (pair) => `« ${displayText(pair.manual.label)} » → « ${displayText(pair.imported.label)} »`,
              )
              .join(', ') +
            (done > 5 ? '…' : ''),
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
  useEffect(() => setNotice(''), [tab]);
  useEffect(() => revealErrors(), []);
  useEffect(() => {
    if (!menu) return;
    const close = (e: KeyboardEvent) => e.key === 'Escape' && setMenu(false);
    document.addEventListener('keydown', close);
    return () => document.removeEventListener('keydown', close);
  }, [menu]);
  useEffect(() => {
    const hash = hashForPage(tab);
    if (window.location.hash !== hash) {
      if (routeStarted.current) window.history.pushState(null, '', hash);
      else window.history.replaceState(null, '', hash);
    }
    routeStarted.current = true;
    window.scrollTo({ top: 0, behavior: 'auto' });
    forgetGesture();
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
  const [quickOpen, setQuickOpen] = useState(false),
    [statementOpen, setStatementOpen] = useState(false);
  useEffect(() => setStatementOpen(false), [home?.id]);
  // Fermer l'onglet perdrait les corrections d'un relevé en cours : le navigateur demande confirmation.
  useEffect(() => {
    if (!statementOpen) return;
    const ask = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener('beforeunload', ask);
    return () => window.removeEventListener('beforeunload', ask);
  }, [statementOpen]);
  const [savingsRate, setSavingsRate] = useState('');
  const [notice, setNotice] = useState(''),
    [saving, setSaving] = useState(false);
  const entryForm = useEntryForm({
    home,
    entries,
    subcategories,
    setSubcategories,
    rules: corrections.rules,
    reload: () => load(home?.id),
    remember: corrections.remember,
    setModal,
    setMonth,
    setError,
    setNotice,
  });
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
  >([ownerDraft(user)]);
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
  /** Message d'arrivée, affiché une fois le nouveau foyer chargé. */
  const joined = useRef('');
  useEffect(() => {
    setModal('');
    setNotice(joined.current);
    joined.current = '';
    corrections.dismiss();
    setAccountSnapshots([]);
  }, [home?.id]);
  // A plain visit lands on a new expense once the household is loaded and nothing else (setup, MFA…) is open.
  // Declared after the reset above: effects run in order, so the reset on household load does not close it.
  useEffect(() => {
    if (!landingEntry.current || loading || !home || modal) return;
    landingEntry.current = false;
    entryForm.openNew('expense');
  }, [loading, home, modal]);
  // Set before rendering the pages, so every label and amount below uses them.
  setUiLanguage(language);
  setAppCurrency(home?.currency);
  useEffect(() => {
    // « Système » suit l'appareil, même s'il change pendant la visite : la feuille de style ne connaît que clair et sombre.
    const device = window.matchMedia('(prefers-color-scheme: dark)'),
      paint = () =>
        (document.documentElement.dataset.theme =
          theme === 'dark' || (theme === 'system' && device.matches) ? 'dark' : 'light');
    paint();
    device.addEventListener('change', paint);
    document.documentElement.lang = language;
    document.documentElement.dir = 'ltr';
    return () => device.removeEventListener('change', paint);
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
        'id,valuation_details,name,source_name,account_type,currency,balance_cents,balance_as_of,effective_balance_cents,owner_person_id',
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
        // Opening a link is not an agreement: what is typed next would go to someone else's household.
        if (
          !confirmText(
            'Rejoindre le foyer de cette invitation ? Il s’ajoute aux vôtres et devient le foyer affiché. Vous pourrez le quitter depuis le menu du foyer.',
          )
        )
          return;
        const { data, error: inviteError } = await supabase.rpc('accept_household_invite', {
          p_token: token,
        });
        if (inviteError) throw inviteError;
        const accepted = Array.isArray(data) ? data[0] : data;
        if (!accepted?.household_id) throw Error('L’invitation n’a pas pu être acceptée.');
        // Un lien déjà utilisé, puis un départ : le serveur répond encore, mais ce compte n'est plus membre.
        const { data: member } = await supabase
          .from('household_members')
          .select('household_id')
          .eq('household_id', accepted.household_id)
          .eq('user_id', userId)
          .maybeSingle();
        if (!member) throw Error('Cette invitation a déjà servi. Demandez un nouveau lien.');
        joined.current = `Vous avez rejoint « ${accepted.household_name} ».`;
        await load(accepted.household_id);
      } catch (e) {
        setError(errorMessage(e, 'Invitation impossible à accepter.'));
      } finally {
        const url = new URL(window.location.href);
        url.searchParams.delete('invite');
        window.history.replaceState({}, '', url.toString());
      }
    })();
  }, [userId]);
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
      setError(errorMessage(err, 'Impossible d’enregistrer cet objectif.'));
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
      setError(errorMessage(err, 'Impossible de modifier le profil.'));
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
      const creating = createNewHousehold || !home;
      // La liste relue à l'instant : une catégorie ajoutée ailleurs entre-temps ne doit pas être archivée.
      const latest = { income: home?.incomeTypes || '[]', expense: home?.expenseTypes || '[]' };
      if (!creating) {
        const { data, error: readError } = await supabase
          .from('categories')
          .select('name,kind')
          .eq('household_id', home!.id)
          .eq('active', true);
        if (readError) throw readError;
        for (const kind of ['income', 'expense'] as const)
          latest[kind] = JSON.stringify((data || []).filter((c) => c.kind === kind).map((c) => c.name));
      }
      const { data: householdId, error: failure } = await supabase.rpc('configure_household_with_accounts', {
        p_household_id: createNewHousehold ? null : home?.id || null,
        p_name: name,
        p_income_types: creating ? inc : mergeTypes(latest.income, openedTypes.current.income, inc),
        p_expense_types: creating ? exp : mergeTypes(latest.expense, openedTypes.current.expense, exp),
        p_people: peopleDraft,
        p_accounts: startingAccountsPayload(creating ? startingAccounts : []),
        p_budget: creating ? startingBudgetPayload(setupIncome, setupExpense) : null,
      });
      if (failure) throw failure;
      if (!householdId) throw Error('Foyer introuvable.');
      if (!(await load(householdId)))
        setError(
          'La modification est enregistrée, mais l’actualisation a échoué. Actualisez les données avant de continuer.',
        );
      setCreateNewHousehold(false);
      setModal('');
    } catch (caught) {
      if (!home) await load();
      setError(errorMessage(caught, 'Une erreur est survenue'));
    } finally {
      householdSaveLock.current = false;
      setSaving(false);
    }
  }
  function openHouseholdSettings() {
    setError('');
    setCreateNewHousehold(false);
    if (home) {
      setName(home.name);
      setInc(JSON.parse(home.incomeTypes));
      setExp(JSON.parse(home.expenseTypes));
      openedTypes.current = { income: JSON.parse(home.incomeTypes), expense: JSON.parse(home.expenseTypes) };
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
    setError('');
    setCreateNewHousehold(true);
    setName('Notre nouveau foyer');
    setInc(incomeDefaults);
    setExp(expenseDefaults);
    setPeopleDraft([ownerDraft(user)]);
    setModal('setup');
  }
  /** Ouvre un panneau depuis la barre du haut, avec ses champs remis à jour. */
  function openPanel(action: TopBarAction) {
    setError('');
    if (action === 'household') openHouseholdSettings();
    else if (action === 'create') openHouseholdCreate();
    else {
      if (action === 'profile') {
        setProfileFirst(firstName);
        setProfileLast(String(user.user_metadata.last_name || user.user_metadata.family_name || ''));
        setProfileBirth(String(user.user_metadata.date_of_birth || ''));
      }
      setModal(action);
    }
  }
  const overall = overallBudget(
      plans.find((p) => p.month === month + '-01')?.expense_cents,
      categoryBudgets.rows.filter((b) => b.month === month + '-01'),
    ),
    effectiveOverallBudget = overall.cents;
  // Ces deux pages n'ont pas leur propre en-tête.
  const plainPage = tab === 'Catégories' || tab === 'Astuces';
  return (
    <div
      className={
        'app ' +
        (sidebar.resizingSidebar ? 'sidebar-resizing ' : '') +
        (sidebar.navigationEditing ? 'navigation-editing' : '')
      }
      style={{ '--sidebar-width': `${sidebar.sidebarWidth}px` } as CSSProperties}
    >
      <Sidebar
        state={sidebar}
        tab={tab}
        setTab={setTab}
        menu={menu}
        setMenu={setMenu}
        onSignOut={onSignOut}
      />
      <main>
        <TopBar
          tab={tab}
          setMenu={setMenu}
          notifications={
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
          }
          home={home}
          households={households}
          selectHousehold={selectHousehold}
          firstName={firstName}
          email={user.email || ''}
          onOpen={openPanel}
          onSignOut={onSignOut}
        />
        <div className="content" key={home?.id || 'no-household'}>
          <Suspense
            fallback={
              <div className="card" role="status">
                Chargement de la page…
              </div>
            }
          >
            {plainPage && (
              <div className="welcome">
                <div>
                  <h1>{translateUi(tab)}</h1>
                  <p>{translateUi(pageDescriptions[tab])}</p>
                </div>
              </div>
            )}
            {error && (
              <div className="error" role="alert">
                {displayText(error)}{' '}
                {home && (
                  <button type="button" className="textbtn" onClick={() => void load(home.id)}>
                    Actualiser
                  </button>
                )}
              </div>
            )}
            {home && accountDirectory.failed && (
              <div className="error" role="alert">
                Vos comptes n’ont pas pu être lus : le choix du membre et les filtres par banque manquent pour
                le moment.{' '}
                <button type="button" className="textbtn" onClick={() => void load(home.id)}>
                  Réessayer
                </button>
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
            {/* Un relevé en cours de vérification reste en place, caché, pendant que l'on consulte une autre page. */}
            {home && (tab === 'Banque' || statementOpen) && (
              <div key={home.id} hidden={tab !== 'Banque'}>
                <HouseholdBankingPage
                  multiCurrency={multiCurrency}
                  onEditEntry={entryForm.edit}
                  onLearn={corrections.remember}
                  onDraft={setStatementOpen}
                  householdId={home.id}
                  userId={userId}
                  categories={home.categories}
                  subcategories={subcategories}
                  people={home.people}
                  entries={entries}
                  refreshVersion={refreshVersion}
                  onImported={() => {
                    reconcileAfterImport.current = new Set(entries.map((entry) => entry.id));
                    return load(home.id);
                  }}
                />
              </div>
            )}
            {!home ? (
              <HouseholdGate
                loading={loading}
                failed={Boolean(error)}
                onRetry={() => void load()}
                onCreate={() => setModal('setup')}
              />
            ) : tab === 'Prêts et créances' ? (
              <LoansPage
                householdId={home.id}
                loans={loans}
                entries={entries}
                accounts={accountSnapshots}
                onChanged={() => load(home.id)}
                onAdd={entryForm.openLoan}
                onEdit={entryForm.edit}
              />
            ) : tab === 'Banque' ? null : tab === 'Échéances' ? (
              <HouseholdObligationsPage
                entries={entries}
                householdId={home.id}
                categories={home.categories.filter((c) => c.kind === 'expense' && c.active)}
                month={month}
                setMonth={setMonth}
                refreshVersion={refreshVersion}
              />
            ) : tab === 'Mon mois' ? (
              <MonthPage
                householdId={home?.id || ''}
                people={activePeople}
                holders={holders}
                person={person}
                setPerson={choosePerson}
                accountOf={accountDirectory.account}
                onChanged={() => load(home?.id)}
                onOpenRegister={(kind) => setTab(kind === 'income' ? 'Entrées d’argent' : 'Sorties d’argent')}
                onCorrect={corrections.correct}
                categories={home?.categories || []}
                entries={entries}
                month={month}
                setMonth={setMonth}
                budgets={categoryBudgets.rows}
                onEdit={entryForm.edit}
              />
            ) : tab === 'Prévisions' ? (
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
            ) : tab === 'Budget annuel' ? (
              <AnnualBudgetPage
                householdId={home.id}
                entries={entries}
                categories={home.categories}
                subcategories={subcategories}
                refreshVersion={refreshVersion}
                onChanged={() => load(home.id)}
              />
            ) : tab === 'Projet long terme' ? (
              <ProjectionPage householdId={home.id} refreshVersion={refreshVersion} />
            ) : tab === 'Objectifs' ? (
              <HouseholdGoalsPage householdId={home.id} refreshVersion={refreshVersion} />
            ) : tab === 'Bilan' ? (
              <MonthlyReportPage
                viewSwitch={viewSwitch}
                categoryBudgets={person ? [] : categoryBudgets.rows}
                entries={viewEntries}
                plans={person ? [] : plans}
                month={month}
                setMonth={setMonth}
              />
            ) : tab === 'Documents' ? (
              <HouseholdDocumentsPage householdId={home.id} userId={userId} refreshVersion={refreshVersion} />
            ) : tab === 'Catégories' ? (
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
                  userId={userId}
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
            ) : tab === 'Vue d’ensemble' ? (
              <>
                <CompactOverview
                  viewSwitch={viewSwitch}
                  personal={Boolean(person)}
                  accountOf={(e) => accountDirectory.account(e)?.id}
                  lateLoans={(person ? [] : loans)
                    .filter((l) => l.expected_repayment_on && l.expected_repayment_on < now())
                    .map((l) => ({ borrower: l.borrower, outstanding: loanPosition(l, entries).outstanding }))
                    .filter((l) => l.outstanding > 0)}
                  onLoans={() => setTab('Prêts et créances')}
                  householdId={home?.id}
                  onBudgetChanged={() => load(home?.id)}
                  accountLoading={
                    accountSnapshotVersion !== refreshVersion || accountSnapshotHousehold !== home?.id
                  }
                  receivablesCents={
                    person ? 0 : loans.reduce((n, l) => n + loanPosition(l, entries).outstanding, 0)
                  }
                  duplicateCount={duplicateState.householdId === home?.id ? duplicateState.count : 0}
                  duplicateError={duplicateState.householdId === home?.id ? duplicateState.error : ''}
                  categories={home?.categories || []}
                  categoryBudgets={categoryBudgets.rows}
                  categoryBudgetError={categoryBudgets.error}
                  categoryBudgetsLoading={categoryBudgets.loading}
                  accounts={accountSnapshots.filter((a) => !person || a.owner_person_id === person)}
                  accountError={accountSnapshotError}
                  entries={viewEntries}
                  month={month}
                  setMonth={setMonth}
                  budgetCents={person ? null : effectiveOverallBudget}
                  budgetScope={overall.source === 'envelopes' ? 'capped' : 'all'}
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
            ) : tab === 'Entrées d’argent' || tab === 'Sorties d’argent' ? (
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
                onEdit={entryForm.edit}
                onAdd={() => entryForm.openNew(tab === 'Entrées d’argent' ? 'income' : 'expense')}
                onChanged={() => load(home.id)}
                onLearn={corrections.remember}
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
                  <BudgetSettings
                    home={home}
                    entries={entries}
                    plans={plans}
                    month={month}
                    setMonth={setMonth}
                    categoryBudgets={categoryBudgets}
                    refreshVersion={refreshVersion}
                    reload={() => load(home?.id)}
                    setError={setError}
                    setNotice={setNotice}
                    onSavingsRate={() => {
                      if (home?.role !== 'owner') return;
                      setSavingsRate(home.savingsRate == null ? '' : String(home.savingsRate / 100));
                      setError('');
                      setModal('savings');
                    }}
                    onCustomize={() => (home ? openHouseholdSettings() : setModal('setup'))}
                  />
                }
              />
            ) : tab === 'Astuces' ? (
              <TipsPage entries={entries} month={month} setMonth={setMonth} />
            ) : null}
          </Suspense>
        </div>
        {home && !modal && (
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
        {home && <LessonToast corrections={corrections} categories={home.categories} />}
        {home && quickOpen && (
          <QuickAdd
            categories={home.categories}
            suggest={entryForm.suggestCategory}
            onClose={() => setQuickOpen(false)}
            onSave={entryForm.saveQuickEntry}
            onMore={(draft) => {
              setQuickOpen(false);
              entryForm.continueQuickEntry(draft);
            }}
          />
        )}
      </main>
      {modal && (
        <ModalShell
          key={modal}
          label={modalLabels[modal] || 'Opération'}
          locked={!home}
          error={error}
          onClose={() => setModal('')}
        >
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
            <HouseholdSharingDialog
              householdId={home.id}
              householdName={home.name}
              role={home.role}
              onLeft={async () => {
                setModal('');
                await load();
              }}
            />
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
              household={home ? { id: home.id, currency: home.currency, owner: home.role === 'owner' } : null}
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
              {...entryForm.dialogProps}
              accounts={accountSnapshots}
              loans={loans}
              people={home?.people || []}
            />
          )}
        </ModalShell>
      )}
    </div>
  );
}
