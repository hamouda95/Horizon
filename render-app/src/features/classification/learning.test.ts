import { expect, it } from 'vitest';
import {
  allocationFor,
  changedIds,
  classificationChanged,
  outdatedRules,
  planRuleApplication,
  ruleKey,
  rulesFromCorrections,
  type Classified,
} from './learning';
import { matchMerchantRule, transactionMerchantKey, type MerchantKnowledgeRule } from './merchant-knowledge';

let n = 0;
const op = (label: string, amount: number, x: Partial<Classified> = {}): Classified => ({
  id: 'o' + n++,
  kind: 'expense',
  label,
  amount,
  date: '2026-12-11',
  categoryId: 'divers',
  subcategoryId: null,
  flowType: 'standard',
  incomeAllocation: 'calendar',
  ...x,
});
const pay = (amount: number, x: Partial<Classified> = {}) =>
  op('VIR SEPA SOCIETE FICTIVE', amount, { kind: 'income', categoryId: 'salaire', date: '2026-11-27', ...x });
/** Règles du foyer après apprentissage, comme les remplace la base. */
const after = (rules: MerchantKnowledgeRule[], learned: MerchantKnowledgeRule[]) => [
  ...rules.filter((r) => !learned.some((l) => ruleKey(l) === ruleKey(r))),
  ...learned,
];

it('distingue le salaire et le petit remboursement d’un même payeur', () => {
  const history = [pay(332500), pay(331000), pay(340000)],
    known = rulesFromCorrections([history[0]], [], history);
  expect(known.map((r) => [r.category_id, r.amount_cents])).toEqual([['salaire', null]]);

  const refund = pay(10800, { categoryId: 'remboursements', flowType: 'refund' }),
    rules = after(known, rulesFromCorrections([refund], known, [...history, refund]));
  const guess = (cents: number) =>
    matchMerchantRule('VIR INST SOCIETE FICTIVE', 'income', rules, cents)?.category_id;
  expect([guess(335000), guess(10800), guess(11500)]).toEqual([
    'salaire',
    'remboursements',
    'remboursements',
  ]);
  // Appliquer les règles au passé ne casse aucune des deux corrections.
  expect(changedIds(planRuleApplication([...history, refund], rules))).toEqual([]);
});

it('laisse la dernière correction remplacer l’ancienne règle', () => {
  const rules = rulesFromCorrections([op('CARTE CANTINE', 1200, { categoryId: 'loisirs' })], [], []);
  const past = op('CARTE CANTINE', 1150, { categoryId: 'loisirs' }),
    fixed = op('CARTE CANTINE', 1250, { categoryId: 'courses' });
  const learned = rulesFromCorrections([fixed], rules, [past, fixed]),
    next = after(rules, learned);
  expect(next).toHaveLength(1);
  expect(next[0].category_id).toBe('courses');
  expect(planRuleApplication([past, fixed], next, learned).changes).toEqual([
    {
      patch: {
        category_id: 'courses',
        subcategory_id: null,
        flow_type: 'standard',
        income_allocation: 'calendar',
      },
      ids: [past.id],
    },
  ]);
});

it('respecte la portée choisie par l’utilisateur', () => {
  const e = op('CLUB FICTIF', 4000, { categoryId: 'sport' });
  expect(rulesFromCorrections([e], [], [], 'amount')[0].amount_cents).toBe(4000);
  const other = op('CLUB FICTIF', 90000, { categoryId: 'voyage' });
  // Un classement que le foyer a confirmé limite la nouvelle règle ; un classement automatique, non.
  const settled = rulesFromCorrections([other], [], [], 'amount');
  expect(rulesFromCorrections([e], settled, [other])[0].amount_cents).toBe(4000);
  expect(rulesFromCorrections([e], settled, [other], 'payee')[0].amount_cents).toBeNull();
  expect(rulesFromCorrections([e], [], [other])[0].amount_cents).toBeNull();
});

it('met à jour la règle d’un montant proche au lieu d’en créer une deuxième', () => {
  const first = rulesFromCorrections([op('CLUB FICTIF', 4000, { categoryId: 'sport' })], [], [], 'amount');
  expect(
    rulesFromCorrections([op('CLUB FICTIF', 4200, { categoryId: 'loisirs' })], first, [], 'amount')[0],
  ).toMatchObject({ amount_cents: 4000, category_id: 'loisirs' });
});

it('n’apprend ni une opération à vérifier, ni un prêt, ni un virement anonyme, ni une contradiction', () => {
  const learn = (...rows: Classified[]) => rulesFromCorrections(rows, [], []);
  expect(learn(op('CLUB FICTIF', 4000, { flowType: 'review' }))).toEqual([]);
  expect(learn(op('VIR CLUB FICTIF', 4000, { flowType: 'loan' }))).toEqual([]);
  expect(learn(op('VIR SEPA INST EMIS', 4000))).toEqual([]);
  expect(
    learn(op('CLUB FICTIF', 4000, { categoryId: 'a' }), op('CLUB FICTIF', 4100, { categoryId: 'b' })),
  ).toEqual([]);
});

it('retient le salaire de fin de mois, sans déplacer celui reçu en début de mois', () => {
  const [rule] = rulesFromCorrections([pay(332500, { incomeAllocation: 'next_month' })], [], []);
  expect(rule.income_allocation).toBe('next_month');
  expect(allocationFor(rule, '2026-12-31', 'standard')).toBe('next_month');
  expect(allocationFor(rule, '2027-01-02', 'standard')).toBe('calendar');
  expect(allocationFor(rule, '2026-12-31', 'refund')).toBe('calendar');
  expect(allocationFor(null, '2026-12-31', 'standard')).toBe('calendar');
});

it('garde le mois choisi quand la règle n’en parle pas, et la sous-catégorie quand la catégorie ne change pas', () => {
  const [rule] = rulesFromCorrections([pay(332500)], [], []);
  expect(
    changedIds(
      planRuleApplication([pay(332500, { incomeAllocation: 'next_month', subcategoryId: 'prime' })], [rule]),
    ),
  ).toEqual([]);
});

it('ne voit une correction que si le classement change', () => {
  const e = op('CLUB FICTIF', 4000);
  expect(classificationChanged(e, { ...e, label: 'Autre nom', date: '2026-12-12' })).toBe(false);
  expect(classificationChanged(e, { ...e, subcategoryId: 's' })).toBe(true);
});

it('identifie le payeur sans le mois écrit dans le libellé', () => {
  expect(transactionMerchantKey('Loyer Novembre')).toBe('loyer');
  expect(transactionMerchantKey('VIR SALAIRE NOVEMBRE 2026 SOCIETE')).toBe('salaire');
  expect(transactionMerchantKey('VIR SEPA EMIS')).toBeNull();
});

it('retire l’ancienne règle qui referait l’erreur corrigée', () => {
  const rule = (merchant_key: string, amount_cents: number | null = null): MerchantKnowledgeRule => ({
    merchant_key,
    merchant_label: merchant_key,
    kind: 'expense',
    category_id: 'loisirs',
    subcategory_id: null,
    sample_count: 1,
    flow_type: 'standard',
    amount_cents,
  });
  const fixed = op('CARTE CANTINE CENTRALE PARIS NORD', 1200, { categoryId: 'courses' }),
    known = [rule('cantine centrale paris nord'), rule('cantine centrale paris', 1100), rule('autre club')];
  const learned = rulesFromCorrections([fixed], known, []),
    outdated = outdatedRules([fixed], learned, known);
  expect(outdated).toEqual(known.slice(0, 2));
  const next = [...known.filter((r) => !outdated.includes(r)), ...learned];
  expect(matchMerchantRule(fixed.label, 'expense', next, fixed.amount)?.category_id).toBe('courses');
  expect(outdatedRules([op('CLUB SANS LEÇON', 500)], learned, known)).toEqual([]);
});

it('retient un nom qui ne vaut que pour ce commerçant', () => {
  const learn = (label: string) =>
    rulesFromCorrections([op(label, 2000, { categoryId: 'resto' })], [], [])[0]?.merchant_key;
  expect(learn('VIR SEPA M ET MME DUPONT')).toBe('dupont');
  expect(learn('PAIEMENT PAR CARTE X1234 LE PETIT BISTROT')).toBe('petit bistrot');
  expect(learn('FACTURE CARTE LE PAIN DORE')).toBe('pain dore');
  expect(learn('REMBOURSEMENT NOVEMBRE PAUL')).toBe('paul');
  expect(learn('PAYPAL EUROPE SARL SPOTIFY')).toBe('spotify');
  expect(['CB KFC', 'CB H&M', 'CB BP', 'CB FREE'].map(learn)).toEqual(['kfc', 'h m', 'bp', 'free']);
  expect(learn('PAYPAL (EUROPE) S.A R.L. ET CIE')).toBeUndefined();
  const free = rulesFromCorrections([op('CB FREE', 2000, { categoryId: 'tel' })], [], []);
  expect(matchMerchantRule('CB DUTY FREE PARIS', 'expense', free, 2000)).toBeNull();
  expect(matchMerchantRule('PRLV SEPA FREE MOBILE', 'expense', free, 2000)).not.toBeNull();
});

it('corriger un petit remboursement ne déclasse pas le salaire du même employeur', () => {
  const refund = op('VIR SEPA EMPLOYEUR FICTIF', 10800, {
      kind: 'income',
      flowType: 'refund',
      categoryId: 'remb',
    }),
    salary = op('VIR SEPA EMPLOYEUR FICTIF', 241000, { kind: 'income', categoryId: 'salaire' });
  // Salaire présent seulement dans le même fichier.
  expect(rulesFromCorrections([refund], [], [salary])[0].amount_cents).toBe(10800);
  // Aucun salaire passé, mais une règle générale « salaire, mois suivant » existe déjà.
  const [general] = rulesFromCorrections(
    [{ ...salary, date: '2026-11-28', incomeAllocation: 'next_month' }],
    [],
    [],
  );
  expect(rulesFromCorrections([refund], [general], [])[0].amount_cents).toBe(10800);
  // Reclasser un salaire versé en début de mois garde « mois suivant » pour les autres.
  expect(
    rulesFromCorrections([{ ...salary, date: '2026-12-04', subcategoryId: 'net' }], [general], [])[0],
  ).toMatchObject({ subcategory_id: 'net', income_allocation: 'next_month' });
});
it('garde les anciennes règles et n’apprend pas les mots de la banque', () => {
  const old = (merchant_key: string) => ({
    merchant_key,
    merchant_label: merchant_key,
    kind: 'expense' as const,
    category_id: 'c',
    subcategory_id: null,
    sample_count: 1,
  });
  const hit = (key: string, label: string) => Boolean(matchMerchantRule(label, 'expense', [old(key)], 100));
  expect(hit('par x1234 supermarche', 'PAIEMENT PAR CARTE X1234 SUPERMARCHE LYON')).toBe(true);
  expect(hit('sfr', 'PRELEVEMENT EUROPEEN 1234567890 DE: SFR ID: FR00')).toBe(true);
  expect(hit('sfr', 'ABONNEMENT SFR')).toBe(true);
  expect(hit('facture bouygues fibre', 'FACTURE BOUYGUES FIBRE')).toBe(true);
  const learn = (label: string) =>
    rulesFromCorrections([op(label, 2000, { categoryId: 'x' })], [], [])[0]?.merchant_key;
  expect(learn('CHEQUE 1234567')).toBeUndefined();
  expect(learn('VIREMENT EN VOTRE FAVEUR DE SOCIETE EXEMPLE')).toBe('societe exemple');
  expect(learn('VIR EUROPEEN EMIS LOGITEL POUR: M DUPONT')).toBe('dupont');
  expect(learn('VIR RECU 9900000000000S DE: SOCIETE EXEMPLE')).toBe('societe exemple');
});

it('un salaire encore à vérifier limite aussi la règle d’un petit remboursement', () => {
  const refund = op('VIR SEPA RECU SOCIETE EXEMPLE', 8430, {
      kind: 'income',
      flowType: 'refund',
      categoryId: 'remb',
    }),
    salary = op('VIR SEPA RECU SOCIETE EXEMPLE', 250000, {
      kind: 'income',
      flowType: 'review',
      categoryId: 'autre',
    });
  expect(rulesFromCorrections([refund], [], [salary])[0].amount_cents).toBe(8430);
  // Même si le salaire a reçu sa catégorie dans le même lot, sans que sa nature soit confirmée.
  expect(
    rulesFromCorrections(
      [refund, { ...salary, categoryId: 'salaire' }],
      [],
      [{ ...salary, categoryId: 'salaire' }],
    ).map((r) => r.amount_cents),
  ).toEqual([8430]);
});

it('corriger un salaire n’emporte pas un petit versement « à vérifier » du même employeur', () => {
  const salaries = [pay(250000), pay(251500), pay(253000)],
    refund = pay(10800, { categoryId: 'autres', flowType: 'review' }),
    fixed = { ...salaries[2], incomeAllocation: 'next_month' as const },
    rules = rulesFromCorrections([fixed], [], [...salaries, refund]);
  expect(rules.map((r) => r.amount_cents)).toEqual([253000]);
  expect(changedIds(planRuleApplication([...salaries, refund], rules))).not.toContain(refund.id);
  // Un salaire « à vérifier » d'un montant voisin, lui, suit la correction.
  expect(rulesFromCorrections([fixed], [], [pay(240000, { flowType: 'review' })])[0].amount_cents).toBeNull();
});
