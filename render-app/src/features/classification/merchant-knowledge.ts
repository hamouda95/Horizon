import type { FlowType } from '../../lib/flow';

// Des libellés bancaires aux règles : nettoyage du libellé, expression retenue, et règle qui s'y applique.

export type MerchantKnowledgeRule = {
  merchant_key: string;
  merchant_label: string;
  kind: 'income' | 'expense';
  category_id: string;
  subcategory_id: string | null;
  sample_count: number;
  flow_type?: FlowType | null;
  /** Montant de référence : la règle ne vaut qu'autour de lui. Vide : tous les montants. */
  amount_cents?: number | null;
  /** Mois du budget d'un revenu versé en fin de mois. Vide : non précisé. */
  income_allocation?: 'calendar' | 'next_month' | null;
};

/** Écart toléré autour du montant de référence : un salaire varie d'un mois à l'autre, un remboursement aussi. */
const AMOUNT_TOLERANCE = 0.25;
export const closeAmounts = (a: number, b: number) => Math.abs(a - b) <= Math.max(a, b) * AMOUNT_TOLERANCE;

const ignored = new Set([
  'achat',
  'carte',
  'cb',
  'debit',
  'paiement',
  'payment',
  'visa',
  'mastercard',
  'operation',
  'transaction',
  'contactless',
  'sans',
  'contact',
  'euros',
  'eur',
  'vir',
  'virs',
  'virement',
  'virements',
  'sepa',
  'inst',
  'instantane',
  'prlv',
  'prelevement',
  'prelevements',
  'recu',
  'recus',
  'emis',
  'vers',
  'de',
  'du',
  'compte',
  'comptes',
]);

/** Sépare le payeur du motif dans un libellé rendu lisible (voir bank-label.ts). */
export const labelSeparator = ' · ';
/** Partie du libellé qui identifie le payeur : le motif change d'un virement à l'autre et ne doit pas servir de règle. */
export const counterpartyPart = (label: string) => label.split(labelSeparator)[0];

export function normalizeMerchant(value: string): string {
  return (
    value
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, ' ')
      .trim()
      .split(/\s+/)
      // Numbers, references and masked card numbers (X1234, 4974XXXX0000) change from one operation to the next.
      .filter(
        (token) => token && !ignored.has(token) && !/^(?:x+\d{2,}|\d+x+\d*|\d+)$|(?:\D*\d){6}/.test(token),
      )
      .join(' ')
  );
}

// Bank wording and payment intermediaries say how money moved, not who received it. A key made only of
// these words ("facture", "paypal", "inst emis") would match unrelated operations, so it is never learned or applied.
const genericTokens = new Set([
  'facture',
  'remboursement',
  'paiemen',
  'cheque',
  'cheques',
  'chq',
  'en',
  'votre',
  'faveur',
  'europeen',
  'logitel',
  'pour',
  'psc',
  'permanent',
  'web',
  'ech',
  'echeance',
  'numero',
  'id',
  'motif',
  'ref',
  'cpte',
  'cpt',
  'inst',
  'emis',
  'emise',
  'recu',
  'recue',
  'envoye',
  'envoyee',
  'par',
  'to',
  'from',
  'a',
  'avec',
  'depuis',
  'creation',
  'versement',
  'initial',
  'paypal',
  'sumup',
  'zettle',
  'izettle',
  'stripe',
  'lydia',
  'wero',
  'paylib',
  'europe',
  'sarl',
  'cie',
  'et',
]);
/** Articles et civilités : utiles dans un nom, mais jamais suffisants pour le reconnaître. */
const fillers = new Set(
  'le la les l un une au aux chez m mr mme mlle monsieur madame mademoiselle abonnement'.split(' '),
);
export function isGenericMerchantKey(key: string): boolean {
  const tokens = key.split(' ').filter(Boolean);
  // « H&M » : une enseigne écrite en deux lettres.
  if (tokens.length === 2 && tokens.every((token) => /^[b-z]$/.test(token))) return false;
  return tokens.every((token) => genericTokens.has(token) || token.length < 2);
}
/** True when a bank label names no counterparty: "Facture Carte", "Virement sepa inst Emis", "Prélèvement sepa". */
export function hasNoCounterparty(label: string): boolean {
  return isGenericMerchantKey(normalizeMerchant(counterpartyPart(label)));
}

// Un libellé change de mois en mois (« Salaire novembre ») : le nom du mois ne fait pas partie du payeur.
const monthWords = new Set(
  'janvier fevrier mars avril mai juin juillet aout septembre octobre novembre decembre'.split(' '),
);

/** Le libellé sans les mots de banque, articles et civilités qui précèdent le nom. */
const withoutLead = (tokens: string[]) => {
  const start = tokens.findIndex(
    (token) => !genericTokens.has(token) && !fillers.has(token) && !monthWords.has(token),
  );
  return start < 0 ? [] : tokens.slice(start);
};
/** Expression présente mot pour mot. Un nom très court (« free », « bp ») doit ouvrir le libellé : « duty free » est autre chose. */
function exactTokenPhrase(label: string, phrase: string): boolean {
  const text = normalizeMerchant(counterpartyPart(label));
  // Une règle apprise autrefois peut encore contenir un numéro de carte, que le libellé nettoyé n'a plus.
  phrase = normalizeMerchant(phrase);
  if (!phrase) return false;
  if (phrase.length <= 4) return `${withoutLead(text.split(' ')).join(' ')} `.startsWith(`${phrase} `);
  return ` ${text} `.includes(` ${phrase} `);
}

/**
 * Règle du foyer qui s'applique à un libellé, ou null.
 * L'expression la plus longue l'emporte ; à expression égale, une règle par montant passe avant la règle générale.
 * Une règle par montant est ignorée quand le montant n'est pas connu.
 */
export function matchMerchantRule<T extends MerchantKnowledgeRule>(
  label: string,
  kind: 'income' | 'expense',
  rules: T[],
  amountCents?: number,
): T | null {
  const matches = rules.filter(
    (rule) =>
      rule.kind === kind &&
      rule.category_id &&
      (!rule.amount_cents || (amountCents !== undefined && closeAmounts(rule.amount_cents, amountCents))) &&
      !isGenericMerchantKey(rule.merchant_key) &&
      exactTokenPhrase(label, rule.merchant_key),
  );
  if (!matches.length) return null;
  const longest = Math.max(...matches.map((rule) => rule.merchant_key.length));
  const precise = matches.filter((rule) => rule.merchant_key.length === longest);
  const scoped = precise
    .filter((rule) => rule.amount_cents)
    .sort((a, b) => Math.abs(a.amount_cents! - amountCents!) - Math.abs(b.amount_cents! - amountCents!));
  if (scoped.length) return scoped[0];
  // Deux expressions différentes de même longueur qui se contredisent : ne rien décider.
  if (new Set(precise.map((rule) => `${rule.category_id}:${rule.subcategory_id || ''}`)).size > 1)
    return null;
  return precise[0];
}

/** Learn from a card transaction only after the user changed its suggested category. */
export function cardMerchantKey(label: string): string | null {
  const normalized = label
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
  if (!/(^| )(carte|cb|card|visa|mastercard)( |$)/.test(normalized)) return null;
  const merchantTokens = normalized.split(' ').filter((token) => !/^\d+$/.test(token) && !ignored.has(token));
  if (!merchantTokens.length || isGenericMerchantKey(merchantTokens.join(' '))) return null;
  return merchantTokens.slice(0, Math.min(3, merchantTokens.length)).join(' ');
}

/** Expression stable qui identifie un payeur ou un commerçant, ou null quand la banque ne nomme personne. */
export function transactionMerchantKey(label: string): string | null {
  const runs: string[][] = [[]];
  for (const token of normalizeMerchant(counterpartyPart(label)).split(' ').filter(Boolean)) {
    if (monthWords.has(token)) runs.push([]);
    else runs[runs.length - 1].push(token);
  }
  for (const run of runs) {
    if (isGenericMerchantKey(run.join(' '))) continue;
    const name = withoutLead(run),
      key: string[] = [];
    // Trois mots significatifs ; les articles au milieu du nom sont gardés sans être comptés.
    for (const token of name) {
      key.push(token);
      if (key.filter((word) => !fillers.has(word)).length === 3) break;
    }
    if (key.join('').length >= 2 && !isGenericMerchantKey(key.join(' '))) return key.join(' ');
  }
  return null;
}
