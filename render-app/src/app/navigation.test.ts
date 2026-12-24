import { test } from 'vitest';
import { strict as assert } from 'node:assert';
import { defaultNavigation, normalizeNavigation, moveNavigation } from './navigation.ts';
test('préférence invalide, doublons et nouvelles pages', () => {
  const x = normalizeNavigation(['Budget', 'Budget', 'Inconnue', 'Revenus']);
  assert.deepEqual(x.slice(0, 2), ['Budget', 'Entrées d’argent']);
  assert.equal(x.length, defaultNavigation.length);
  assert.equal(new Set(x).size, x.length);
});
test('déplacement avant ou après une page', () => {
  assert.deepEqual(moveNavigation(['a', 'b', 'c'], 'a', 'c'), ['b', 'c', 'a']);
  assert.deepEqual(moveNavigation(['a', 'b', 'c'], 'c', 'a'), ['c', 'a', 'b']);
  assert.deepEqual(moveNavigation(['a', 'b'], 'a', 'z'), ['a', 'b']);
});
import { pageFromHash, hashForPage, isLandingVisit } from './navigation';
test('liens de module stables et page de repli pour les anciens liens', () => {
  assert.equal(pageFromHash(hashForPage('Prêts et créances')), 'Prêts et créances');
  assert.equal(hashForPage('Banque'), '#/accounts');
  assert.equal(pageFromHash('#'), 'Sorties d’argent');
  assert.equal(pageFromHash('#/unknown'), 'Sorties d’argent');
});
test('une visite sans page ouvre la saisie d’une sortie', () => {
  assert.ok(isLandingVisit(''));
  assert.ok(isLandingVisit('#/'));
  assert.ok(!isLandingVisit('#/overview'));
});
