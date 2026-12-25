import type { HouseholdPerson } from '../../hooks/household-data';
import type { Tables } from '../../lib/database.types';
import type { FlowType } from '../../lib/flow';
import { keywordCategory } from '../classification/bank-classification';
import { readableBankLabel } from '../classification/bank-label';
import { referenceMatch } from '../classification/classification-reference';
import type { HouseholdClassifier } from '../classification/local-classifier';
import { isMemberTransfer } from '../classification/member-transfer';
import { matchMerchantRule, type MerchantKnowledgeRule } from '../classification/merchant-knowledge';
import { inferStatementFlowType, type StatementTransaction } from './bank-import';

// Propose un classement pour chaque ligne d'un relevé avant import. L'utilisateur garde toujours le dernier mot.

type Category = Pick<Tables<'categories'>, 'id' | 'name' | 'kind' | 'active'>;
type Subcategory = Pick<Tables<'subcategories'>, 'id' | 'name' | 'category_id' | 'active'>;
const normalize = (s: string) =>
  s
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
/** Catégorie par mots-clés, puis « Autres… » : dernier recours quand rien d'autre n'a reconnu l'opération. */
export function suggestedCategory(
  label: string,
  kind: 'income' | 'expense',
  categories: Category[],
  classifier: HouseholdClassifier,
  amountCents?: number,
) {
  const learned = classifier(label, kind, amountCents);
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
/** Libellé de la ligne avec le payeur que la banque range parfois dans le détail. */
export const rowLabel = (row: Pick<StatementTransaction, 'label' | 'suggestedLabel'>) =>
  readableBankLabel(row.label, row.suggestedLabel);
/** Texte où chercher un commerçant : le libellé lisible, sinon le libellé et le nom proposé par la banque. */
const searchText = (row: StatementTransaction) => {
  const readable = rowLabel(row);
  return readable === row.label ? `${row.label} ${row.suggestedLabel || ''}` : readable;
};

/** Règle du foyer pour une ligne de relevé. */
export const ruleForRow = (row: StatementTransaction, rules: MerchantKnowledgeRule[]) =>
  matchMerchantRule(
    searchText(row),
    row.amountCents > 0 ? 'income' : 'expense',
    rules,
    Math.abs(row.amountCents),
  );

/**
 * Nature d'une ligne de relevé. Ce que le foyer a déjà corrigé passe avant toute déduction :
 * règle du foyer, virement interne reconnu, membre du foyer nommé, dictionnaire, puis libellé de la banque.
 */
export function suggestedStatementFlowType(
  row: StatementTransaction,
  kind: 'income' | 'expense',
  rules: MerchantKnowledgeRule[],
  accountType: string | undefined,
  people: HouseholdPerson[],
): FlowType {
  const confirmed = ruleForRow(row, rules)?.flow_type;
  if (confirmed) return confirmed;
  const inferred = inferStatementFlowType(row, accountType);
  if (inferred === 'transfer') return inferred;
  if (isMemberTransfer(searchText(row), people)) return 'transfer';
  return referenceMatch(`${searchText(row)} ${row.categoryHint || ''}`, kind)?.flowType || inferred;
}

/**
 * Catégorie et sous-catégorie proposées pour une ligne de relevé : règle du foyer, dictionnaire, opérations
 * ressemblantes, catégorie donnée par la banque, puis mots-clés. Vide si le commerçant est ambigu.
 */
export function suggestClassification(
  row: StatementTransaction,
  kind: 'income' | 'expense',
  categories: Category[],
  subcategories: Subcategory[],
  classifier: HouseholdClassifier,
  merchantRules: MerchantKnowledgeRule[],
) {
  const fullLabel = searchText(row);
  const ambiguousMerchant = Boolean(classifier.isAmbiguous?.(fullLabel, kind));
  const active = categories.filter((category) => category.active && category.kind === kind);
  const parent = normalize(row.parentCategoryHint || '');
  const leaf = normalize(row.categoryHint || '');
  // Une règle confirmée par le foyer lève l'ambiguïté d'un commerçant classé de plusieurs façons par le passé.
  const merchantRule = ruleForRow(row, merchantRules);
  const learned =
    ambiguousMerchant && !merchantRule ? null : classifier(fullLabel, kind, Math.abs(row.amountCents));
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
    const id = suggestedCategory(
      `${fullLabel} ${row.categoryHint || ''}`,
      kind,
      categories,
      classifier,
      Math.abs(row.amountCents),
    );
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
