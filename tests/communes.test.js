const test = require('node:test');
const assert = require('node:assert');
const K = require('../js/communes.js');

test('communes : département d\'après le code postal, sans connexion', () => {
  assert.equal(K.departementDuCodePostal('57200'), '57');
  assert.equal(K.departementDuCodePostal('01000'), '01');
  assert.equal(K.departementDuCodePostal('20000'), '20'); // Corse
  assert.equal(K.departementDuCodePostal('97400'), null); // outre-mer : hors table
  assert.equal(K.departementDuCodePostal('5720'), null);
  assert.equal(K.cleNom('Saint-Avold'), K.cleNom('saint avold'));
  assert.equal(K.cleNom('Sarrebourg'), 'sarrebourg');
  assert.equal(K.cleNom('Épinal'), 'epinal');
});

test('communes : recherche par code postal et par nom (geo.api.gouv.fr)', async () => {
  const appels = [];
  global.fetch = async (url) => {
    appels.push(url);
    const corps = /codePostal=57200/.test(url)
      ? [{ nom: 'Sarreguemines', codesPostaux: ['57200'], codeDepartement: '57', population: 20000 },
        { nom: 'Grosbliederstroff', codesPostaux: ['57520'], codeDepartement: '57', population: 3000 },
        { nom: 'Bliesbruck', codesPostaux: ['57200'], codeDepartement: '57', population: 1000 }]
      : [{ nom: 'Ajaccio', codesPostaux: ['20167', '20000', '20090'], codeDepartement: '2A', population: 70000 }];
    return { ok: true, json: async () => corps };
  };
  const l = await K.parCodePostal('57200');
  assert.deepEqual(l.map(c => c.nom), ['Sarreguemines', 'Grosbliederstroff', 'Bliesbruck']);
  const a = await K.parNom('Ajaccio');
  assert.deepEqual([a[0].departement, a[0].codesPostaux], ['20', ['20000', '20090', '20167']]);
  assert.ok(appels.every(u => u.startsWith('https://geo.api.gouv.fr/communes?')));
  // Réponse gardée en mémoire : pas de second appel.
  await K.parCodePostal('57200');
  assert.equal(appels.length, 2);
  // Saisie incomplète : pas d'appel.
  assert.deepEqual(await K.parCodePostal('572'), []);
  assert.deepEqual(await K.parNom('S'), []);
  assert.equal(appels.length, 2);
  delete global.fetch;
});
