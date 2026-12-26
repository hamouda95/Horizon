import { expect, it } from 'vitest';
import { errorMessage } from './errors';

it('traduit les refus connus, garde nos phrases et cache les messages techniques', () => {
  const pg = (message: string, code = 'P0001') => ({ message, code, details: '', hint: '' });
  expect(errorMessage(pg('Internal server error: relation timeout'), 'x')).toMatch('trop de temps');
  expect(errorMessage(pg('null value in column "a" violates'), 'Enregistrement impossible.')).toBe(
    'Enregistrement impossible.',
  );
  expect(errorMessage(new TypeError('Failed to fetch'))).toMatch('réseau');
  expect(errorMessage(pg('Invitation has already been used'))).toMatch('déjà servi');
  expect(errorMessage(pg('Repayments cannot exceed the amount lent at that date'))).toMatch('remboursements');
  expect(errorMessage(pg('Saisie manuelle introuvable.'), 'x')).toBe('Saisie manuelle introuvable.');
  expect(errorMessage(Error('Montant illisible'))).toBe('Montant illisible');
  expect(errorMessage(null, 'x')).toBe('x');
});
