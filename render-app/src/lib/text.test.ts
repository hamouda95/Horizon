import { expect, it } from 'vitest';
import { displayText, plural } from './text';
it('présente les libellés sans mots tout en majuscules et préserve les noms', () => {
  expect(displayText('VIR Virement depuis BoursoBank')).toBe('Virement depuis BoursoBank');
  expect(displayText('VIR INST AMINA')).toBe('Virement instantané Amina');
  expect(displayText('VIR LOYER OCTOBRE')).toBe('Virement loyer octobre');
  expect(displayText('VOYAGE')).toBe('Voyage');
  expect(displayText('ÉPARGNE')).toBe('Épargne');
  expect(displayText('Livret A')).toBe('Livret A');
  expect(plural(1, 'opération')).toBe('1 opération');
  expect(plural(2, 'opération')).toBe('2 opérations');
});
it('affiche les vrais caractères des libellés de banque échappés en HTML', () => {
  expect(displayText('Intérêts nets versés pour Compte d&#39;épargne')).toBe(
    "Intérêts nets versés pour Compte d'épargne",
  );
  expect(displayText('Tom &amp; Co')).toBe('Tom & Co');
  expect(displayText('&#x41;bc &inconnu;')).toBe('Abc &inconnu;');
});
