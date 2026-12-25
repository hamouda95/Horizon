import { errorMessage } from '../../lib/errors';
import { useState, type FormEvent } from 'react';
import type { Entry, Home } from '../../hooks/household-data';
import { supabase } from '../../lib/client';
import { localToday } from '../../lib/dates';
import type { Loan } from '../../lib/finance-engine';
import type { FlowType } from '../../lib/flow';
import { parseEuroCents } from '../../lib/money';
import { budgetMonth } from '../../lib/period';
import { keywordCategory } from '../classification/bank-classification';
import { classificationChanged, type Classified } from '../classification/learning';
import { matchMerchantRule, type MerchantKnowledgeRule } from '../classification/merchant-knowledge';
import type { QuickEntry } from './QuickAdd';

// Fiche d'une opération : valeurs saisies, ouverture en ajout ou en modification, enregistrement. L'affichage est
// dans EntryDialog. Le montant, la date et le sens d'une opération bancaire sont aussi verrouillés par la base.

type Kind = 'income' | 'expense';
type Subcategory = { id: string; name: string; category_id: string; active: boolean };
const MAX_CENTS = 100_000_000_000;

type Draft = {
  id: string | null;
  kind: Kind;
  label: string;
  category: string;
  subcategoryId: string;
  amount: number;
  date: string;
  frequency: 'monthly' | 'annual';
  allocation: 'calendar' | 'next_month';
  expenseType: '' | 'recurring' | 'one_off';
  flowType: FlowType;
  personId: string;
  accountId: string;
  loanId: string;
  paymentMethod: string;
  version?: number;
};

export function useEntryForm({
  home,
  entries,
  subcategories,
  setSubcategories,
  rules,
  reload,
  remember,
  setModal,
  setMonth,
  setError,
  setNotice,
}: {
  home: Home | null;
  entries: Entry[];
  subcategories: Subcategory[];
  setSubcategories: (update: (rows: Subcategory[]) => Subcategory[]) => void;
  rules: MerchantKnowledgeRule[];
  reload: () => Promise<boolean>;
  /** Retient une correction de classement (voir useCorrections). */
  remember: (corrected: Classified[]) => Promise<void>;
  setModal: (modal: string) => void;
  setMonth: (month: string) => void;
  setError: (message: string) => void;
  setNotice: (message: string) => void;
}) {
  const [saving, setSaving] = useState(false),
    [editingId, setEditingId] = useState<string | null>(null),
    [version, setVersion] = useState<number | undefined>(undefined);
  const [kind, setKind] = useState<Kind>('expense'),
    [label, setLabel] = useState(''),
    [category, setCategory] = useState(''),
    [subId, setSubId] = useState(''),
    [subName, setSubName] = useState(''),
    [amount, setAmount] = useState(''),
    [date, setDate] = useState(localToday()),
    [frequency, setFrequency] = useState<Draft['frequency']>('monthly'),
    [allocation, setAllocation] = useState<Draft['allocation']>('calendar'),
    [expenseType, setExpenseType] = useState<Draft['expenseType']>(''),
    [flowType, setFlowType] = useState<FlowType>('standard'),
    [personId, setPersonId] = useState(''),
    [accountId, setAccountId] = useState(''),
    [loanId, setLoanId] = useState(''),
    [paymentMethod, setPaymentMethod] = useState('');

  const original = entries.find((x) => x.id === editingId);
  // La catégorie actuelle reste proposée même si elle a été archivée depuis.
  const choices = (home?.categories || []).filter(
    (c) => c.kind === kind && (c.active || c.id === original?.categoryId),
  );
  const activeCategory = choices.find((c) => c.name === category);

  /** Remplit la fiche ; sans opération, elle s'ouvre vide pour un ajout. */
  function fill(x: Partial<Entry> & { kind: Kind }) {
    setEditingId(x.id || null);
    // Version à l'ouverture : l'actualisation en direct ne doit pas masquer la modification d'un autre membre.
    setVersion(x.version);
    setKind(x.kind);
    setLabel(x.label || '');
    setCategory(x.category || '');
    setSubId(x.subcategoryId || '');
    setSubName('');
    setAmount(x.amount ? String(x.amount / 100) : '');
    setDate(x.date || localToday());
    setFrequency(x.frequency || 'monthly');
    setAllocation(x.incomeAllocation || 'calendar');
    setExpenseType(x.expenseType || '');
    setFlowType(x.flowType || 'standard');
    setPersonId(x.personId || '');
    setAccountId(x.accountId || '');
    setLoanId(x.loanId || '');
    setPaymentMethod(x.paymentMethod || '');
    setError('');
    setModal('entry');
  }

  /** Enregistre une opération et, si son classement a été corrigé, retient la décision. */
  async function save(draft: Draft): Promise<boolean> {
    setError('');
    try {
      if (!home) throw Error('Créez d’abord votre foyer.');
      const before = entries.find((x) => x.id === draft.id);
      const chosen = home.categories.find(
        (c) =>
          c.kind === draft.kind && c.name === draft.category && (c.active || c.id === before?.categoryId),
      );
      if (!chosen) throw Error('Choisissez une catégorie valide.');
      const standard = draft.flowType === 'standard';
      const payload = {
        account_id: draft.accountId || null,
        loan_id: draft.flowType === 'loan' ? draft.loanId || null : null,
        payment_method: draft.paymentMethod || null,
        category_id: chosen.id,
        kind: draft.kind,
        label: draft.label.trim(),
        amount_cents: draft.amount,
        entry_date: draft.date,
        frequency: draft.frequency,
        income_allocation: draft.kind === 'income' && standard ? draft.allocation : 'calendar',
        // Un virement mensuel à un autre membre du foyer est aussi une dépense fixe pour celui qui l'envoie.
        expense_type:
          draft.kind === 'expense' && (standard || draft.flowType === 'transfer')
            ? draft.expenseType || null
            : null,
        flow_type: draft.flowType,
        subcategory_id: draft.subcategoryId || null,
        person_id: draft.personId || null,
      };
      if (draft.id) {
        let query = supabase.from('entries').update(payload).eq('id', draft.id).eq('household_id', home.id);
        if (draft.version !== undefined) query = query.eq('row_version', draft.version);
        const { data, error } = await query.select('id').maybeSingle();
        if (error) throw error;
        if (!data && draft.version !== undefined) {
          await reload();
          throw Error(
            'Cette opération a été modifiée ou supprimée entre-temps. Fermez la fiche et rouvrez-la pour partir de la dernière version.',
          );
        }
        if (!data) throw Error('Modification impossible : opération introuvable ou droits insuffisants.');
      } else {
        const { error } = await supabase.from('entries').insert({ ...payload, household_id: home.id });
        if (error) throw error;
      }
      if (before) {
        const after: Classified = {
          id: before.id,
          kind: before.kind,
          label: before.label,
          amount: draft.amount,
          date: draft.date,
          categoryId: payload.category_id,
          subcategoryId: payload.subcategory_id,
          flowType: draft.flowType,
          incomeAllocation: payload.income_allocation,
        };
        if (classificationChanged(before, after)) await remember([after]);
      }
      if (!(await reload()))
        setError(
          'La modification est enregistrée, mais l’actualisation a échoué. Actualisez les données avant de continuer.',
        );
      return true;
    } catch (e) {
      setError(errorMessage(e, 'Une erreur est survenue'));
      return false;
    }
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!category) {
      setError('Choisissez une catégorie.');
      return;
    }
    const cents = parseEuroCents(amount);
    if (cents === null || cents <= 0 || cents > MAX_CENTS) {
      setError('Saisissez un montant valide supérieur à zéro.');
      return;
    }
    setSaving(true);
    const saved = await save({
      id: editingId,
      kind,
      label,
      category,
      subcategoryId: subId,
      amount: cents,
      date,
      frequency,
      allocation,
      expenseType,
      flowType,
      personId,
      accountId,
      loanId,
      paymentMethod,
      version: editingId ? version : undefined,
    });
    setSaving(false);
    if (!saved) return;
    // Montre le mois où l'opération compte, sinon elle semblerait avoir disparu.
    setMonth(budgetMonth({ date, kind, amount: cents, frequency, incomeAllocation: allocation, flowType }));
    setNotice(
      editingId
        ? 'Opération modifiée et affectée à la période sélectionnée.'
        : 'Opération enregistrée et affectée à la période sélectionnée.',
    );
    setModal('');
    setEditingId(null);
  }

  /** Catégorie proposée d'après le libellé : règles du foyer, puis dictionnaire. Jamais imposée. */
  function suggestCategory(value: string, entryKind: Kind): string | null {
    if (!home) return null;
    const id =
      matchMerchantRule(value, entryKind, rules)?.category_id ||
      keywordCategory(value, entryKind, home.categories);
    return home.categories.find((c) => c.id === id && c.active)?.name ?? null;
  }

  async function addSubcategory() {
    const name = subName.trim();
    if (!home || !activeCategory?.active || !name) {
      setError('Choisissez une catégorie et saisissez une sous-catégorie.');
      return;
    }
    setSaving(true);
    setError('');
    try {
      const { data, error } = await supabase
        .from('subcategories')
        .insert({ category_id: activeCategory.id, household_id: home.id, kind, name })
        .select('id,name,category_id,active')
        .single();
      if (error) throw error;
      setSubcategories((rows) => [...rows, data]);
      setSubId(data.id);
      setSubName('');
    } catch (e) {
      setError(errorMessage(e, 'Impossible d’ajouter cette sous-catégorie.'));
    } finally {
      setSaving(false);
    }
  }

  return {
    openNew: (nextKind: Kind = 'expense') => fill({ kind: nextKind }),
    edit: (entry: Entry) => fill(entry),
    openLoan: (nextKind: Kind, loan: Loan) =>
      fill({
        kind: nextKind,
        loanId: loan.id,
        flowType: 'loan',
        category: nextKind === 'income' ? 'Remboursement de prêt' : 'Prêt à un ami',
        label: (nextKind === 'income' ? 'Remboursement · ' : 'Prêt · ') + loan.borrower,
      }),
    /** Reprend dans la fiche complète ce qui a été commencé dans l'ajout rapide. */
    continueQuickEntry: (draft: Partial<QuickEntry> & { amount: string }) => {
      fill({
        kind: draft.kind || 'expense',
        label: draft.label,
        category: draft.category,
        date: draft.date,
      });
      // Le champ de la fiche est numérique : « 12,50 » y serait refusé et perdu.
      const cents = parseEuroCents(draft.amount.replace(/\s/g, '').replace(',', '.'));
      setAmount(cents ? String(cents / 100) : '');
    },
    saveQuickEntry: async (entry: QuickEntry) => {
      const saved = await save({
        id: null,
        kind: entry.kind,
        label: entry.label,
        category: entry.category,
        subcategoryId: '',
        amount: entry.amountCents,
        date: entry.date,
        frequency: 'monthly',
        allocation: 'calendar',
        expenseType: '',
        flowType: 'standard',
        personId: '',
        accountId: '',
        loanId: '',
        paymentMethod: '',
      });
      if (saved) setNotice(`Opération ajoutée : ${entry.label}.`);
      return saved;
    },
    suggestCategory,
    /** Propriétés d'EntryDialog, hors listes fournies par la page. */
    dialogProps: {
      accountId,
      setAccountId,
      loanId,
      setLoanId,
      paymentMethod,
      setPaymentMethod,
      imported: Boolean(original?.bankTransactionId),
      kind,
      setKind,
      label,
      setLabel,
      amount,
      setAmount,
      date,
      setDate,
      category,
      setCategory,
      categories: choices.map((c) => c.name),
      subcategoryId: subId,
      setSubcategoryId: setSubId,
      subcategories: subcategories.filter(
        (s) => s.category_id === activeCategory?.id && (s.active || s.id === original?.subcategoryId),
      ),
      pickerCategories: choices,
      pickerSubcategories: subcategories.filter((s) => s.active || s.id === original?.subcategoryId),
      newSubcategory: subName,
      setNewSubcategory: setSubName,
      addSubcategory: () => void addSubcategory(),
      frequency,
      setFrequency,
      expenseType,
      setExpenseType,
      flowType,
      setFlowType,
      allocation,
      setAllocation,
      personId,
      setPersonId,
      editingId,
      saving,
      onSubmit: submit,
      onLabelSettled: (value: string) => {
        const name = suggestCategory(value, kind);
        if (name) setCategory(name);
      },
    },
  };
}
