// Long-term projection, year by year, in euros of each year. Buying with a loan, buying without one, or renting.
// Amounts are plain euros here, not cents: these are orders of magnitude, never accounting figures.
export const childStages = [
  { key: 'first_year', label: 'Première année', from: 0 },
  { key: 'nursery', label: 'Crèche', from: 1 },
  { key: 'preschool', label: 'École maternelle', from: 4 },
  { key: 'primary', label: 'École primaire', from: 6 },
  { key: 'secondary', label: 'Collège et lycée', from: 11 },
  { key: 'studies', label: 'Études', from: 18 },
] as const;
export const projectionFields = [
  { key: 'start_year', label: 'Première année', group: 'Foyer', unit: 'year', initial: 2027 },
  { key: 'years', label: 'Durée de la projection (années)', group: 'Foyer', unit: 'number', initial: 20 },
  { key: 'birth_year', label: 'Votre année de naissance', group: 'Foyer', unit: 'year', initial: 1990 },
  {
    key: 'partner_birth_year',
    label: 'Année de naissance du conjoint (0 si aucun)',
    group: 'Foyer',
    unit: 'year',
    initial: 0,
  },
  {
    key: 'child1_year',
    label: 'Année de naissance du premier enfant (0 si aucun)',
    group: 'Foyer',
    unit: 'year',
    initial: 0,
  },
  {
    key: 'child2_year',
    label: 'Année de naissance du deuxième enfant (0 si aucun)',
    group: 'Foyer',
    unit: 'year',
    initial: 0,
  },
  {
    key: 'monthly_income',
    label: 'Revenu net imposable par mois',
    group: 'Revenus',
    unit: 'money',
    initial: 0,
  },
  { key: 'yearly_bonus', label: 'Bonus net imposable par an', group: 'Revenus', unit: 'money', initial: 0 },
  {
    key: 'non_deductible',
    label: 'Écart entre net imposable et net versé',
    group: 'Revenus',
    unit: 'percent',
    initial: 0.03,
  },
  { key: 'income_tax', label: 'Impôt sur le revenu par an', group: 'Revenus', unit: 'money', initial: 0 },
  {
    key: 'second_child_tax',
    label: 'Baisse d’impôt au deuxième enfant, par an',
    group: 'Revenus',
    unit: 'money',
    initial: 0,
  },
  {
    key: 'leave_loss',
    label: 'Baisse de revenus pendant un congé de naissance',
    group: 'Revenus',
    unit: 'money',
    initial: 0,
  },
  {
    key: 'income_growth',
    label: 'Hausse des salaires par an',
    group: 'Revenus',
    unit: 'percent',
    initial: 0.02,
  },
  {
    key: 'inflation',
    label: 'Hausse des prix et du loyer par an',
    group: 'Revenus',
    unit: 'percent',
    initial: 0.02,
  },
  {
    key: 'living_costs',
    label: 'Dépenses courantes par an, hors loyer et enfants',
    group: 'Dépenses',
    unit: 'money',
    initial: 0,
  },
  {
    key: 'unplanned_monthly',
    label: 'Dépenses pas encore chiffrées, par mois',
    group: 'Dépenses',
    unit: 'money',
    initial: 0,
  },
  { key: 'rent', label: 'Loyer par an', group: 'Dépenses', unit: 'money', initial: 0 },
  {
    key: 'first_year_child_costs',
    label: 'Dépenses pour les enfants la première année',
    group: 'Dépenses',
    unit: 'money',
    initial: 0,
  },
  { key: 'car_year', label: 'Année d’achat de la voiture', group: 'Voiture', unit: 'year', initial: 0 },
  { key: 'car_price', label: 'Prix de la voiture', group: 'Voiture', unit: 'money', initial: 0 },
  { key: 'car_resale', label: 'Revente de l’ancienne voiture', group: 'Voiture', unit: 'money', initial: 0 },
  { key: 'car_every', label: 'Remplacement tous les … ans', group: 'Voiture', unit: 'number', initial: 12 },
  { key: 'savings', label: 'Épargne actuelle', group: 'Épargne', unit: 'money', initial: 0 },
  {
    key: 'reserve',
    label: 'Réserve de sécurité à ne pas toucher',
    group: 'Épargne',
    unit: 'money',
    initial: 0,
  },
  {
    key: 'savings_return',
    label: 'Rendement moyen de l’épargne, après impôt',
    group: 'Épargne',
    unit: 'percent',
    initial: 0.02,
  },
  { key: 'price_per_m2', label: 'Prix de la maison au m²', group: 'Maison', unit: 'money', initial: 0 },
  { key: 'surface', label: 'Surface en m²', group: 'Maison', unit: 'number', initial: 0 },
  { key: 'purchase_fees', label: 'Frais d’achat', group: 'Maison', unit: 'percent', initial: 0.08 },
  {
    key: 'house_growth',
    label: 'Hausse des prix immobiliers par an',
    group: 'Maison',
    unit: 'percent',
    initial: 0.02,
  },
  { key: 'owner_costs', label: 'Charges de propriétaire par an', group: 'Maison', unit: 'money', initial: 0 },
  {
    key: 'min_deposit',
    label: 'Apport minimum, en plus des frais',
    group: 'Maison',
    unit: 'percent',
    initial: 0.1,
  },
  {
    key: 'loan_rate',
    label: 'Taux du crédit, hors assurance',
    group: 'Maison',
    unit: 'percent',
    initial: 0.039,
  },
  {
    key: 'loan_insurance',
    label: 'Assurance emprunteur par an',
    group: 'Maison',
    unit: 'percent',
    initial: 0.002,
  },
  { key: 'loan_years', label: 'Durée du crédit en années', group: 'Maison', unit: 'number', initial: 25 },
  {
    key: 'debt_ratio',
    label: 'Part maximale des revenus pour le crédit',
    group: 'Maison',
    unit: 'percent',
    initial: 0.35,
  },
] as const;
type FieldKey = (typeof projectionFields)[number]['key'];
export type StageKey = (typeof childStages)[number]['key'];
export type ProjectionParameters = Record<FieldKey, number> & { child_costs: Record<StageKey, number> };
export const initialParameters = () =>
  ({
    ...Object.fromEntries(projectionFields.map((f) => [f.key, f.initial])),
    child_costs: Object.fromEntries(childStages.map((s) => [s.key, 0])),
  }) as ProjectionParameters;
/** Saved assumptions completed with the defaults; anything that is not a finite number is ignored. */
export function readParameters(value: unknown): ProjectionParameters {
  const result = initialParameters(),
    source = value && typeof value === 'object' ? (value as Record<string, unknown>) : {},
    costs =
      source.child_costs && typeof source.child_costs === 'object'
        ? (source.child_costs as Record<string, unknown>)
        : {};
  for (const f of projectionFields)
    if (typeof source[f.key] === 'number' && Number.isFinite(source[f.key]))
      result[f.key] = source[f.key] as number;
  for (const s of childStages)
    if (typeof costs[s.key] === 'number' && Number.isFinite(costs[s.key]))
      result.child_costs[s.key] = costs[s.key] as number;
  result.years = Math.min(40, Math.max(1, Math.round(result.years)));
  result.loan_years = Math.min(40, Math.max(1, Math.round(result.loan_years)));
  return result;
}
/** Monthly payment for one euro borrowed, insurance included. */
export function paymentRate(p: ProjectionParameters) {
  const r = p.loan_rate / 12,
    n = p.loan_years * 12;
  return (r === 0 ? 1 / n : r / (1 - (1 + r) ** -n)) + p.loan_insurance / 12;
}
function remainingDebt(p: ProjectionParameters, borrowed: number, months: number) {
  const r = p.loan_rate / 12,
    n = p.loan_years * 12;
  if (months >= n) return 0;
  return r === 0
    ? borrowed * (1 - months / n)
    : (borrowed * ((1 + r) ** n - (1 + r) ** months)) / ((1 + r) ** n - 1);
}

export type Scenario = {
  buyYear: number | null;
  price: number;
  borrowed: number;
  payment: number;
  interest: number;
  rentPaid: number;
};
export type ProjectionYear = {
  year: number;
  age: number;
  partnerAge: number | null;
  income: number;
  living: number;
  children: number;
  car: number;
  rent: number;
  loan: { savings: number; debt: number; wealth: number; owner: boolean };
  cash: { savings: number; wealth: number; owner: boolean };
  renting: number;
  events: string[];
};
export function project(p: ProjectionParameters): {
  years: ProjectionYear[];
  loan: Scenario;
  cash: Scenario;
  rentPaid: number;
  monthlySaving: number;
} {
  const rows: ProjectionYear[] = [],
    rate = paymentRate(p),
    grow = (value: number, by: number, n: number) => value * (1 + by) ** n;
  const loan: Scenario = { buyYear: null, price: 0, borrowed: 0, payment: 0, interest: 0, rentPaid: 0 },
    cash: Scenario = { buyYear: null, price: 0, borrowed: 0, payment: 0, interest: 0, rentPaid: 0 };
  let withLoan = p.savings,
    withCash = p.savings,
    renting = p.savings,
    rentPaid = 0,
    monthlySaving = 0;
  const childCost = (age: number) => {
    let cost = 0;
    for (const s of childStages) if (age >= s.from) cost = p.child_costs[s.key];
    return cost * 12;
  };
  for (let n = 0; n < p.years; n++) {
    const year = p.start_year + n,
      events: string[] = [];
    const child1 = p.child1_year ? year - p.child1_year : -1,
      child2 = p.child2_year ? year - p.child2_year : -1;
    const leave =
      (p.child1_year > 0 && (child1 === 0 || (n === 0 && child1 === 1))) ||
      (p.child2_year > 0 && child2 === 0);
    const income =
      grow(
        (p.monthly_income * 12 + p.yearly_bonus) * (1 - p.non_deductible) -
          p.income_tax -
          (leave ? p.leave_loss : 0),
        p.income_growth,
        n,
      ) + (child2 >= 0 ? p.second_child_tax : 0);
    const living = grow(p.living_costs + p.unplanned_monthly * 12, p.inflation, n);
    // The first year follows the detailed annual budget; the next ones the cost of each stage.
    const children =
      (n === 0 ? p.first_year_child_costs : child1 < 0 ? 0 : grow(childCost(child1), p.inflation, n)) +
      (child2 < 0 || n === 0 ? 0 : grow(childCost(child2), p.inflation, n));
    const carDue =
      p.car_year > 0 &&
      year >= p.car_year &&
      (year - p.car_year) % Math.max(1, Math.round(p.car_every)) === 0;
    const car = carDue ? grow(p.car_price, p.inflation, n) - (year === p.car_year ? p.car_resale : 0) : 0;
    const rent = grow(p.rent, p.inflation, n),
      owner = grow(p.owner_costs, p.inflation, n);
    const price = grow(p.price_per_m2 * p.surface, p.house_growth, n),
      total = price * (1 + p.purchase_fees);
    const base = income - living - children - car;
    if (n === 0) monthlySaving = (base - rent) / 12;
    if (carDue && p.car_price > 0) events.push('Voiture');
    if (child2 === 0) events.push('Deuxième enfant');
    for (const [age, prefix] of [
      [child1, 'Aîné'],
      [child2, 'Deuxième'],
    ] as const)
      for (const s of childStages) if (s.from > 0 && age === s.from) events.push(`${prefix} : ${s.label}`);
    // With a loan: enough savings beyond the reserve for the fees and deposit, and a payment within the debt ratio.
    if (loan.buyYear === null && total > 0) {
      const available = withLoan - p.reserve,
        needed = total - available,
        capacity = (grow(p.monthly_income, p.income_growth, n) * p.debt_ratio) / rate;
      if (available >= price * (p.purchase_fees + p.min_deposit) && needed <= capacity) {
        const borrowed = Math.max(0, needed);
        Object.assign(loan, {
          buyYear: year,
          price: total,
          borrowed,
          payment: borrowed * rate,
          interest: borrowed * rate * 12 * p.loan_years - borrowed,
        });
        withLoan -= total - borrowed;
        events.push('Achat avec crédit');
      }
    }
    if (cash.buyYear === null && total > 0 && withCash - p.reserve >= total) {
      Object.assign(cash, { buyYear: year, price: total });
      withCash -= total;
      events.push('Achat sans crédit');
    }
    const loanAge = loan.buyYear === null ? -1 : year - loan.buyYear,
      repaid = loanAge >= 0 && loanAge < p.loan_years ? loan.payment * 12 : 0;
    withLoan = withLoan * (1 + p.savings_return) + base - (loan.buyYear !== null ? owner : rent) - repaid;
    withCash = withCash * (1 + p.savings_return) + base - (cash.buyYear !== null ? owner : rent);
    renting = renting * (1 + p.savings_return) + base - rent;
    if (loan.buyYear === null) loan.rentPaid += rent;
    if (cash.buyYear === null) cash.rentPaid += rent;
    rentPaid += rent;
    const debt = loan.buyYear === null ? 0 : remainingDebt(p, loan.borrowed, 12 * (loanAge + 1));
    rows.push({
      year,
      age: year - p.birth_year,
      partnerAge: p.partner_birth_year ? year - p.partner_birth_year : null,
      income,
      living,
      children,
      car,
      rent,
      loan: {
        savings: withLoan,
        debt,
        wealth: withLoan + (loan.buyYear === null ? 0 : price) - debt,
        owner: loan.buyYear !== null,
      },
      cash: {
        savings: withCash,
        wealth: withCash + (cash.buyYear === null ? 0 : price),
        owner: cash.buyYear !== null,
      },
      renting,
      events,
    });
  }
  return { years: rows, loan, cash, rentPaid, monthlySaving };
}
