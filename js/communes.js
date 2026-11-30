/*
 * Communes : ville d'après le code postal, code postal d'après la ville (API publique et gratuite
 * geo.api.gouv.fr, sans clé). Hors connexion, la saisie reste manuelle ; les réponses déjà obtenues
 * sont gardées en mémoire. Le département se déduit du code postal sans connexion.
 */
(function (root) {
  'use strict';

  var API = 'https://geo.api.gouv.fr/communes';
  var DELAI = 6000; // ms
  var cache = {};

  function obtenir(url) {
    if (cache[url]) return Promise.resolve(cache[url]);
    var ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    var minuterie = ctrl ? setTimeout(function () { ctrl.abort(); }, DELAI) : null;
    return fetch(url, ctrl ? { signal: ctrl.signal } : {}).then(function (r) {
      if (!r.ok) throw new Error('service indisponible (' + r.status + ')');
      return r.json();
    }).then(function (j) {
      cache[url] = Array.isArray(j) ? j : [];
      return cache[url];
    }).finally(function () {
      if (minuterie) clearTimeout(minuterie);
    });
  }

  // Code département de la commune → identifiant de la table des départements (Corse : 20).
  function departement(code) {
    var c = String(code || '');
    return c === '2A' || c === '2B' ? '20' : c;
  }

  // Communes d'un code postal : [{ nom, codesPostaux, departement }], la plus peuplée d'abord.
  function parCodePostal(cp) {
    var c = String(cp || '').trim();
    if (!/^\d{5}$/.test(c)) return Promise.resolve([]);
    return obtenir(API + '?codePostal=' + c + '&fields=nom,codesPostaux,codeDepartement,population&format=json').then(function (l) {
      return l.slice().sort(function (a, b) { return (b.population || 0) - (a.population || 0); }).map(normaliser);
    });
  }

  // Communes dont le nom commence par (ou ressemble à) la saisie, les plus peuplées d'abord.
  function parNom(nom) {
    var n = String(nom || '').trim();
    if (n.length < 2) return Promise.resolve([]);
    return obtenir(API + '?nom=' + encodeURIComponent(n) + '&fields=nom,codesPostaux,codeDepartement,population&boost=population&limit=8&format=json')
      .then(function (l) { return l.map(normaliser); });
  }

  function normaliser(c) {
    return { nom: c.nom, codesPostaux: (c.codesPostaux || []).slice().sort(), departement: departement(c.codeDepartement) };
  }

  // Département d'un code postal, sans connexion : 2 premiers chiffres ; Corse (20xxx) : 20 ;
  // outre-mer (97x, 98x) : null.
  function departementDuCodePostal(cp) {
    var c = String(cp || '').trim();
    if (!/^\d{5}$/.test(c) || /^9[78]/.test(c)) return null;
    return c.slice(0, 2);
  }

  // Nom comparable : sans accents, tirets ni majuscules (« saint-avold » = « Saint Avold »).
  function cleNom(s) {
    return String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  }

  var api = {
    parCodePostal: parCodePostal,
    parNom: parNom,
    departementDuCodePostal: departementDuCodePostal,
    cleNom: cleNom
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.Communes = api;
})(this);
