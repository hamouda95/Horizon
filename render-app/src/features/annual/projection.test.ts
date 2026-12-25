import { expect, it } from 'vitest';
import {
  initialParameters,
  paymentRate,
  project,
  readParameters,
  type ProjectionParameters,
} from './projection';
const base = (x: Partial<ProjectionParameters> = {}): ProjectionParameters => ({
  ...initialParameters(),
  years: 10,
  monthly_income: 4000,
  non_deductible: 0,
  income_growth: 0,
  inflation: 0,
  savings_return: 0,
  house_growth: 0,
  living_costs: 12000,
  rent: 12000,
  ...x,
});

it('cumule l’épargne d’un foyer locataire', () => {
  const r = project(base());
  expect(r.monthlySaving).toBe(2000);
  expect(r.years[9].renting).toBe(240000);
  expect(r.loan.buyYear).toBeNull();
  expect(r.rentPaid).toBe(120000);
});
it('achète avec crédit dès que l’apport et la mensualité le permettent', () => {
  const r = project(base({ price_per_m2: 2000, surface: 100, purchase_fees: 0.1, min_deposit: 0.1 }));
  expect(r.loan.buyYear).toBe(2029);
  expect(r.loan.borrowed).toBeCloseTo(220000 - 48000);
  expect(r.loan.payment).toBeCloseTo(172000 * paymentRate(base()));
  expect(r.years[2].loan.debt).toBeLessThan(172000);
  expect(r.cash.buyYear).toBeNull();
  expect(r.years[2].events).toContain('Achat avec crédit');
});
it('n’achète jamais au-delà de la part de revenus autorisée', () => {
  expect(project(base({ price_per_m2: 20000, surface: 100 })).loan.buyYear).toBeNull();
});
it('ajoute la voiture, son remplacement et les étapes des enfants', () => {
  const r = project(
    base({
      car_year: 2028,
      car_price: 10000,
      car_resale: 3000,
      car_every: 4,
      child1_year: 2027,
      child_costs: { ...initialParameters().child_costs, first_year: 100, nursery: 500 },
    }),
  );
  expect(r.years.map((y) => y.car)).toEqual([0, 7000, 0, 0, 0, 10000, 0, 0, 0, 10000]);
  expect(r.years[1].children).toBe(6000);
  expect(r.years[1].events).toContain('Aîné : Crèche');
});
it('ignore les paramètres enregistrés invalides', () => {
  const p = readParameters({ rent: '1200', years: 900, surface: 80, child_costs: { nursery: NaN } });
  expect(p.rent).toBe(0);
  expect(p.years).toBe(40);
  expect(p.surface).toBe(80);
  expect(p.child_costs.nursery).toBe(0);
});
