'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const I = require('../js/interfast.js');

test('nom : civilité retirée, nom en majuscules reconnu', () => {
  assert.deepEqual(I.decouperNom('Mme Claire DUPONT'), { prenom: 'Claire', nom: 'DUPONT' });
  assert.deepEqual(I.decouperNom('DUPONT Jean-Marc'), { prenom: 'Jean-Marc', nom: 'DUPONT' });
  assert.deepEqual(I.decouperNom('M. et Mme Schmitt'), { prenom: '', nom: 'Schmitt' });
});

test('nom : sans majuscules, le premier mot est le prénom', () => {
  assert.deepEqual(I.decouperNom('Jean de la Fontaine'), { prenom: 'Jean', nom: 'de la Fontaine' });
  assert.deepEqual(I.decouperNom('Jest'), { prenom: '', nom: 'Jest' });
  assert.deepEqual(I.decouperNom('  '), { prenom: '', nom: '' });
});

test('adresse : rue, code postal et ville séparés', () => {
  assert.deepEqual(I.decouperAdresse('12 rue des Lilas, 57200 Sarreguemines'), { rue: '12 rue des Lilas', codePostal: '57200', ville: 'Sarreguemines' });
  assert.deepEqual(I.decouperAdresse('31 rue Bellevue 57915 Woustviller'), { rue: '31 rue Bellevue', codePostal: '57915', ville: 'Woustviller' });
  assert.deepEqual(I.decouperAdresse('5 impasse du Moulin'), { rue: '5 impasse du Moulin', codePostal: '', ville: '' });
});

test('téléphone au format international', () => {
  assert.equal(I.telephoneInternational('06 12 34 56 78'), '+33612345678');
  assert.equal(I.telephoneInternational('+33 6 12 34 56 78'), '+33612345678');
  assert.equal(I.telephoneInternational('0033612345678'), '+33612345678');
  assert.equal(I.telephoneInternational('+49 681 123456'), '+49681123456');
  assert.equal(I.telephoneInternational(''), '');
});

test('fiche : nouveau relevé (champs séparés) repris tel quel', () => {
  const f = I.fiche({ prenom: 'Claire', nom: 'Dupont', adresse: '12 rue des Lilas', codePostal: '57200', ville: 'Sarreguemines', telephone: '0612345678', email: ' c@d.fr ' });
  assert.deepEqual(f, { prenom: 'Claire', nom: 'Dupont', adresse: '12 rue des Lilas', codePostal: '57200', ville: 'Sarreguemines', telephone: '+33612345678', email: 'c@d.fr' });
});

test('fiche : ancien relevé (nom et adresse complets) découpé', () => {
  const f = I.fiche({ nom: 'Mme Claire DUPONT', adresse: '12 rue des Lilas 57200 Sarreguemines' });
  assert.equal(f.prenom, 'Claire');
  assert.equal(f.nom, 'DUPONT');
  assert.equal(f.codePostal, '57200');
  assert.equal(f.ville, 'Sarreguemines');
});

test('champs obligatoires manquants', () => {
  assert.deepEqual(I.manquants({ nom: 'A', adresse: 'B', codePostal: '57200', ville: 'C' }), []);
  assert.deepEqual(I.manquants({ nom: '', adresse: 'B', codePostal: '572', ville: '', email: 'x' }), ['Nom', 'Code postal (5 chiffres)', 'Ville', 'Email valide']);
});
