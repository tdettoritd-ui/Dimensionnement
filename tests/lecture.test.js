const test = require('node:test');
const assert = require('node:assert');
const L = require('../js/lecture-plans.js');
const C = require('../js/calc.js');

const piece = () => ({ nom: 'Pièce 1', saisieSurface: 'dimensions', longueur: '', largeur: '', surface: '', hauteur: '2,5',
  mursExposes: '', lineaire: '', sousToiture: 'oui', surPlancherBas: 'oui', vitrageMode: 'detail', vitrages: [] });
const baie = () => ({ orientation: 'S', type: '', menuiserie: '', surface: '', volet: '' });
const lue = (o) => Object.assign({ nom: 'Séjour', niveau: 'RDC', chauffee: true, longueur: null, largeur: null, surface: null, hauteur: null,
  mursExterieurs: null, lineaireExterieur: null, sousToiture: null, baies: [], confiance: 'bonne' }, o);

test('lecture des plans : pièce rectangulaire, murs, baies et orientation', () => {
  const p = L.versPiece(lue({ longueur: 6.2, largeur: 4.5, hauteur: 2.6, mursExterieurs: 2, sousToiture: false, baies: [
    { type: 'porte_fenetre', orientation: 'S', largeur: 2.4, hauteur: 2.15, surface: null, estimee: false },
    { type: 'fenetre', orientation: 'inconnue', largeur: 1.2, hauteur: 1.35, surface: null, estimee: true },
    { type: 'porte_entree', orientation: 'N', largeur: null, hauteur: null, surface: null, estimee: false },
    { type: 'fenetre_toit', orientation: 'N', largeur: 0.78, hauteur: 0.98, surface: null, estimee: false }] }), piece(), baie);
  assert.deepEqual([p.nom, p.saisieSurface, p.longueur, p.largeur, p.hauteur, p.mursExposes, p.sousToiture, p.surPlancherBas],
    ['Séjour', 'dimensions', '6,2', '4,5', '2,6', '2', 'non', 'oui']);
  assert.equal(C.surfacePiece(p), 6.2 * 4.5);
  assert.deepEqual(p.vitrages.map(v => [v.baie, v.orientation, v.surface]),
    [['fenetre', 'S', '5,16'], ['fenetre', 'S', '1,62'], ['porte', 'N', '2'], ['toit', 'toit_n', '0,76']]);
  // Baie sans valeurs du logement : vitrage, menuiserie et volet du logement.
  assert.equal(p.vitrages[0].type, '');
  // La pièce se calcule.
  assert.ok(C.calculPiece(p, { tBaseHiver: '-10', tConfortHiver: '20', tBaseEte: '32', tConfortEte: '26', murType: 'parpaing' }).chauffage > 0);
});

test('lecture des plans : surface seule, linéaire, étage, valeurs absentes', () => {
  const p = L.versPiece(lue({ nom: 'Chambre 2', niveau: 'Étage', surface: 11.4, lineaireExterieur: 7.3, sousToiture: true }), piece(), baie);
  assert.deepEqual([p.saisieSurface, p.surface, p.lineaire, p.mursExposes, p.sousToiture, p.surPlancherBas],
    ['surface', '11,4', '7,3', '', 'oui', 'non']);
  // Rien de lisible : la pièce garde ses valeurs par défaut.
  const vide = L.versPiece(lue({ nom: 'Dégagement', niveau: '' }), piece(), baie);
  assert.deepEqual([vide.longueur, vide.surface, vide.hauteur, vide.mursExposes], ['', '', '2,5', '']);
});

test('lecture des plans : schéma de réponse (sortie structurée)', () => {
  const objets = [];
  (function parcourir(s) {
    if (s && typeof s === 'object') {
      if (s.type === 'object') objets.push(s);
      Object.values(s).forEach(parcourir);
    }
  })(L.SCHEMA);
  // Toute propriété est requise et aucun champ libre n'est permis (contraintes des sorties structurées).
  objets.forEach(o => {
    assert.equal(o.additionalProperties, false);
    assert.deepEqual(Object.keys(o.properties).sort(), o.required.slice().sort());
  });
  assert.equal(L.MODELE, 'claude-opus-5-5');
});
