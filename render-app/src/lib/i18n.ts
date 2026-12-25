import { uiMessages } from './ui-messages';
import { currencySymbol } from './currency';

// Langue de l'interface et traduction d'un texte par le dictionnaire ui-messages.ts.

export type UiLanguage = 'fr' | 'en' | 'ar';
let language: UiLanguage = 'fr';
export function setUiLanguage(value: string) {
  language = value === 'en' || value === 'ar' ? value : 'fr';
}
export function uiLanguage() {
  return language;
}
// Form labels are written with « (€) »: the symbol follows the household's main currency.
export const withCurrency = (value: string) =>
  value.includes('(€)') ? value.replace(/\(€\)/g, '(' + currencySymbol() + ')') : value;
export function translateUi(value: string | null | undefined): string {
  return withCurrency(translateText(value));
}
function translateText(value: string | null | undefined): string {
  if (!value) return '';
  if (language === 'fr') return value;
  const key = value.trim(),
    message = uiMessages[key]?.[language];
  if (message)
    return value.slice(0, value.indexOf(key)) + message + value.slice(value.indexOf(key) + key.length);
  // Only explicitly marked interface text reaches this function. Never translate bank data.
  const pieces = key.match(
    /^(Plafond|Solde|Valorisation|Année|Historique des modifications)\s*[·:]?\s+(.+)$/,
  );
  if (pieces && uiMessages[pieces[1]]) return translateText(pieces[1]) + ' · ' + pieces[2];
  return value;
}

const countMessages: Record<string, { en: string[]; ar: string[] }> = {
  compte: { en: ['account', 'accounts'], ar: ['حساب', 'حسابات'] },
  opération: { en: ['transaction', 'transactions'], ar: ['معاملة', 'معاملات'] },
  résultat: { en: ['result', 'results'], ar: ['نتيجة', 'نتائج'] },
  catégorie: { en: ['category', 'categories'], ar: ['فئة', 'فئات'] },
  'catégorie sans plafond complet': {
    en: ['category without a complete limit', 'categories without a complete limit'],
    ar: ['فئة دون حد كامل', 'فئات دون حد كامل'],
  },
  'catégorie non associée': {
    en: ['unassigned category', 'unassigned categories'],
    ar: ['فئة غير مرتبطة', 'فئات غير مرتبطة'],
  },
  ligne: { en: ['row', 'rows'], ar: ['سطر', 'أسطر'] },
  groupe: { en: ['group', 'groups'], ar: ['مجموعة', 'مجموعات'] },
  suggestion: { en: ['suggestion', 'suggestions'], ar: ['اقتراح', 'اقتراحات'] },
  correction: { en: ['correction', 'corrections'], ar: ['تصحيح', 'تصحيحات'] },
  'notification non lue': {
    en: ['unread notification', 'unread notifications'],
    ar: ['إشعار غير مقروء', 'إشعارات غير مقروءة'],
  },
  'opération sélectionnée': {
    en: ['selected transaction', 'selected transactions'],
    ar: ['معاملة محددة', 'معاملات محددة'],
  },
  'opération répétée': {
    en: ['repeated transaction', 'repeated transactions'],
    ar: ['معاملة مكررة', 'معاملات مكررة'],
  },
  'opération ajoutée': {
    en: ['added transaction', 'added transactions'],
    ar: ['معاملة مضافة', 'معاملات مضافة'],
  },
  'opération corrigée': {
    en: ['corrected transaction', 'corrected transactions'],
    ar: ['معاملة مصححة', 'معاملات مصححة'],
  },
  'opération supprimée': {
    en: ['deleted transaction', 'deleted transactions'],
    ar: ['معاملة محذوفة', 'معاملات محذوفة'],
  },
  'opération modifiée': {
    en: ['updated transaction', 'updated transactions'],
    ar: ['معاملة معدلة', 'معاملات معدلة'],
  },
  'compte supprimé': { en: ['deleted account', 'deleted accounts'], ar: ['حساب محذوف', 'حسابات محذوفة'] },
  'doublon ignoré': {
    en: ['ignored duplicate', 'ignored duplicates'],
    ar: ['تكرار متجاهل', 'تكرارات متجاهلة'],
  },
  'copie potentielle': {
    en: ['potential duplicate', 'potential duplicates'],
    ar: ['نسخة مكررة محتملة', 'نسخ مكررة محتملة'],
  },
  'copie supprimée': {
    en: ['removed duplicate', 'removed duplicates'],
    ar: ['نسخة مكررة محذوفة', 'نسخ مكررة محذوفة'],
  },
  'entrée à vérifier': {
    en: ['income item to review', 'income items to review'],
    ar: ['دخل للمراجعة', 'مداخيل للمراجعة'],
  },
  'solde à renseigner': {
    en: ['balance to enter', 'balances to enter'],
    ar: ['رصيد للإدخال', 'أرصدة للإدخال'],
  },
  'solde à compléter': {
    en: ['balance to complete', 'balances to complete'],
    ar: ['رصيد للاستكمال', 'أرصدة للاستكمال'],
  },
  'solde inconnu': { en: ['unknown balance', 'unknown balances'], ar: ['رصيد مجهول', 'أرصدة مجهولة'] },
  'solde d’épargne non renseigné': {
    en: ['missing savings balance', 'missing savings balances'],
    ar: ['رصيد ادخار مفقود', 'أرصدة ادخار مفقودة'],
  },
  'prêt en cours': { en: ['active loan', 'active loans'], ar: ['قرض جارٍ', 'قروض جارية'] },
  'règle mémorisée': { en: ['saved rule', 'saved rules'], ar: ['قاعدة محفوظة', 'قواعد محفوظة'] },
  'règle contradictoire non remplacée': {
    en: ['conflicting rule kept', 'conflicting rules kept'],
    ar: ['قاعدة متعارضة محفوظة', 'قواعد متعارضة محفوظة'],
  },
  'règle ambiguë retirée': {
    en: ['ambiguous rule removed', 'ambiguous rules removed'],
    ar: ['قاعدة ملتبسة محذوفة', 'قواعد ملتبسة محذوفة'],
  },
  'marque ajoutée': { en: ['merchant added', 'merchants added'], ar: ['متجر مضاف', 'متاجر مضافة'] },
  'marque ambiguë': { en: ['ambiguous merchant', 'ambiguous merchants'], ar: ['متجر ملتبس', 'متاجر ملتبسة'] },
  'correction enregistrée': {
    en: ['saved correction', 'saved corrections'],
    ar: ['تصحيح محفوظ', 'تصحيحات محفوظة'],
  },
  ambiguïté: { en: ['ambiguity', 'ambiguities'], ar: ['حالة التباس', 'حالات التباس'] },
  'conflit détecté': {
    en: ['detected conflict', 'detected conflicts'],
    ar: ['تعارض مكتشف', 'تعارضات مكتشفة'],
  },
  'conflit avec la mémoire actuelle': {
    en: ['conflict with saved rules', 'conflicts with saved rules'],
    ar: ['تعارض مع القواعد المحفوظة', 'تعارضات مع القواعد المحفوظة'],
  },
  'opération déjà synchronisée': {
    en: ['transaction already synced', 'transactions already synced'],
    ar: ['معاملة مزامنة بالفعل', 'معاملات مزامنة بالفعل'],
  },
  'opération existante examinée': {
    en: ['existing transaction reviewed', 'existing transactions reviewed'],
    ar: ['معاملة موجودة تمت مراجعتها', 'معاملات موجودة تمت مراجعتها'],
  },
  'opération existante à vérifier pour complément': {
    en: ['existing transaction to enrich', 'existing transactions to enrich'],
    ar: ['معاملة موجودة للاستكمال', 'معاملات موجودة للاستكمال'],
  },
  'écart à vérifier': {
    en: ['difference to review', 'differences to review'],
    ar: ['فرق للمراجعة', 'فروق للمراجعة'],
  },
  'échéance à rapprocher': {
    en: ['payment to reconcile', 'payments to reconcile'],
    ar: ['دفعة للمطابقة', 'دفعات للمطابقة'],
  },
};
export function translatePlural(count: number, singular: string, pluralForm: string) {
  if (language === 'fr') return count + ' ' + (Math.abs(count) > 1 ? pluralForm : singular);
  const forms = countMessages[singular]?.[language];
  const n = new Intl.NumberFormat(language === 'ar' ? 'ar' : 'en-GB').format(count);
  if (!forms) return n + ' ' + translateUi(Math.abs(count) === 1 ? singular : pluralForm);
  return (
    n +
    ' ' +
    forms[
      language === 'ar'
        ? Math.abs(count) >= 3 && Math.abs(count) <= 10
          ? 1
          : 0
        : Math.abs(count) === 1
          ? 0
          : 1
    ]
  );
}
