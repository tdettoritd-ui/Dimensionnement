/*
 * Envoi de la fiche client vers Interfast, avec validation avant envoi.
 *
 * L'application n'appelle jamais Interfast directement : elle passe par la fonction serveur
 * « interfast-client » (supabase/functions/interfast-client), qui détient la clé API Interfast.
 * Il faut donc être connecté (synchronisation des chantiers).
 *
 * Déroulé : récapitulatif modifiable (prénom, nom, adresse, CP, ville, téléphone, email,
 * prospect / client, commentaire) + recherche des clients Interfast ressemblants (anti-doublon)
 * → « Valider l'envoi » → création dans Interfast → identifiant gardé dans le chantier.
 */
(function (root) {
  'use strict';

  /* ---------- Fonctions pures (testées) ---------- */

  var CIVILITES = /^(m\.?\s*et\s*mme\.?|mr\.?\s*et\s*mme\.?|monsieur\s+et\s+madame|monsieur|madame|mademoiselle|mlle\.?|mme\.?|mr\.?|m\.?)\s+/i;

  // « Mme Claire DUPONT » → { prenom: 'Claire', nom: 'DUPONT' } ; « Dupont » → { nom: 'Dupont' }.
  // Un mot tout en majuscules est pris pour le nom ; sinon le premier mot est le prénom.
  function decouperNom(complet) {
    var s = String(complet || '').trim().replace(/\s+/g, ' ');
    var avant;
    do { avant = s; s = s.replace(CIVILITES, ''); } while (s !== avant);
    var mots = s ? s.split(' ') : [];
    if (mots.length < 2) return { prenom: '', nom: mots[0] || '' };
    var maj = function (m) { return /[A-ZÀ-Þ]/.test(m) && m === m.toUpperCase() && m.replace(/[^A-Za-zÀ-ÿ]/g, '').length > 1; };
    var nomMaj = mots.filter(maj);
    if (nomMaj.length && nomMaj.length < mots.length) {
      return { prenom: mots.filter(function (m) { return !maj(m); }).join(' '), nom: nomMaj.join(' ') };
    }
    return { prenom: mots[0], nom: mots.slice(1).join(' ') };
  }

  // « 12 rue des Lilas, 57200 Sarreguemines » → { rue, codePostal, ville }.
  function decouperAdresse(complete) {
    var s = String(complete || '').trim().replace(/\s+/g, ' ');
    var m = /^(.*?)[,\s-]*\b(\d{5})\b[,\s-]*(.*)$/.exec(s);
    if (!m) return { rue: s, codePostal: '', ville: '' };
    return { rue: m[1].replace(/[,\s-]+$/, ''), codePostal: m[2], ville: m[3].replace(/^[,\s-]+/, '') };
  }

  // Numéro français au format international : « 06 12 34 56 78 » → « +33612345678 ».
  function telephoneInternational(t) {
    var s = String(t || '').trim();
    if (!s) return '';
    var plus = s.charAt(0) === '+';
    var ch = s.replace(/\D/g, '');
    if (!plus && /^00\d{6,}$/.test(ch)) return '+' + ch.slice(2);
    if (plus) return '+' + ch;
    if (/^0\d{9}$/.test(ch)) return '+33' + ch.slice(1);
    if (/^33\d{9}$/.test(ch)) return '+' + ch;
    return s;
  }

  // Champs de la fiche Interfast tirés de la fiche client du relevé (anciens relevés compris :
  // nom complet dans « nom », adresse complète dans « adresse »).
  function fiche(client) {
    var c = client || {};
    var n = c.prenom ? { prenom: c.prenom, nom: c.nom || '' } : decouperNom(c.nom);
    var a = (c.codePostal || c.ville) ? { rue: c.adresse || '', codePostal: c.codePostal || '', ville: c.ville || '' } : decouperAdresse(c.adresse);
    return {
      prenom: n.prenom, nom: n.nom,
      adresse: a.rue, codePostal: a.codePostal, ville: a.ville,
      telephone: telephoneInternational(c.telephone), email: String(c.email || '').trim()
    };
  }

  // Liste des champs obligatoires manquants (libellés), vide si la fiche peut partir.
  function manquants(f) {
    var l = [];
    if (!String(f.nom || '').trim()) l.push('Nom');
    if (!String(f.adresse || '').trim()) l.push('Adresse');
    if (!/^\d{5}$/.test(String(f.codePostal || '').trim())) l.push('Code postal (5 chiffres)');
    if (!String(f.ville || '').trim()) l.push('Ville');
    var e = String(f.email || '').trim();
    if (e && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e)) l.push('Email valide');
    return l;
  }

  var api = {
    decouperNom: decouperNom,
    decouperAdresse: decouperAdresse,
    telephoneInternational: telephoneInternational,
    fiche: fiche,
    manquants: manquants
  };
  if (typeof module !== 'undefined' && module.exports) { module.exports = api; return; }

  /* ---------- Fenêtre d'envoi ---------- */

  var F = root.Fmt;
  var C = root.Calc;
  var D = root.Data;
  var esc = F.esc;

  var etat = null; // { state, rappel, categorie, envoi }

  function el(id) { return document.getElementById(id); }

  function commentaireDefaut(state) {
    var res = C.calculChantier(state);
    return ['Relevé dimensionnement' + (state.client.date ? ' du ' + F.dateFr(state.client.date) : ''),
      F.libelle(D.SYSTEMES, res.systeme),
      'chauffage ' + F.kW(res.chauffagePac) + ', clim ' + F.kW(res.climatisation)].join(' – ');
  }

  function champ(id, label, valeur, o) {
    o = o || {};
    return '<div class="field ' + (o.cls || '') + '"><label class="lbl" for="' + id + '">' + esc(label) + (o.requis ? ' *' : '') + '</label>' +
      '<div class="ctrl"><span class="inp"><input id="' + id + '" type="' + (o.type || 'text') + '" autocomplete="off"' +
      (o.mode ? ' inputmode="' + o.mode + '"' : '') + ' value="' + esc(valeur) + '"></span></div></div>';
  }

  function lireFormulaire() {
    return {
      categorie: etat.categorie,
      prenom: el('if-prenom').value.trim(),
      nom: el('if-nom').value.trim(),
      adresse: el('if-adresse').value.trim(),
      codePostal: el('if-cp').value.trim(),
      ville: el('if-ville').value.trim(),
      telephone: telephoneInternational(el('if-tel').value),
      email: el('if-email').value.trim(),
      commentaire: el('if-commentaire').value.trim()
    };
  }

  function statut(texte, cls) {
    var s = el('if-statut');
    s.textContent = texte || '';
    s.className = 'hint' + (cls ? ' ' + cls : '');
  }

  function ouvrir(state, rappel) {
    var dlg = el('dlg-interfast');
    var es = root.Sync.etat();
    etat = { state: state, rappel: rappel, categorie: 'prospect', envoi: false, trouves: [] };
    var deja = state.client.interfast;

    if (!es.configure || !es.connecte) {
      el('form-interfast').innerHTML =
        '<p>Pour envoyer un client vers Interfast, connecte-toi d\'abord : bouton <strong>Chantiers</strong>, puis <strong>Synchronisation</strong>.</p>' +
        '<div class="envoi-actions"><button type="button" class="btn" data-close>Fermer</button></div>';
      dlg.showModal();
      return;
    }

    var f = fiche(state.client);
    el('form-interfast').innerHTML =
      (deja ? '<p class="interfast-deja">Ce chantier est déjà relié au client Interfast' + (deja.reference ? ' <strong>' + esc(deja.reference) + '</strong>' : '') +
        (deja.date ? ' (' + esc(F.dateFr(deja.date.slice(0, 10))) + ')' : '') + '. Un nouvel envoi créerait un second client.</p>' : '') +
      '<p class="hint">Vérifie et corrige la fiche : rien n\'est envoyé avant « Valider l\'envoi ».</p>' +
      '<div class="field"><span class="lbl">Catégorie</span><div class="seg" role="group" aria-label="Catégorie">' +
      [['prospect', 'Prospect'], ['client', 'Client']].map(function (o) {
        var on = o[0] === etat.categorie;
        return '<button type="button" data-categorie="' + o[0] + '" aria-pressed="' + on + '" class="' + (on ? 'on' : '') + '">' + o[1] + '</button>';
      }).join('') + '</div></div>' +
      '<div class="grid">' +
      champ('if-prenom', 'Prénom', f.prenom) +
      champ('if-nom', 'Nom', f.nom, { requis: true }) +
      champ('if-adresse', 'Adresse (n° et rue)', f.adresse, { requis: true, cls: 'span-2' }) +
      champ('if-cp', 'Code postal', f.codePostal, { requis: true, mode: 'numeric' }) +
      champ('if-ville', 'Ville', f.ville, { requis: true }) +
      champ('if-tel', 'Téléphone', f.telephone, { type: 'tel' }) +
      champ('if-email', 'Email', f.email, { type: 'email' }) +
      '<div class="field span-2"><label class="lbl" for="if-commentaire">Commentaire</label>' +
      '<textarea id="if-commentaire" rows="3">' + esc(commentaireDefaut(state)) + '</textarea></div>' +
      '</div>' +
      '<div class="interfast-doublons"><p class="lbl">Déjà dans Interfast ?</p><div id="if-trouves"><p class="hint">Recherche…</p></div>' +
      '<button type="button" class="btn small" id="if-rechercher">Rechercher à nouveau</button></div>' +
      '<p class="hint" id="if-statut" role="status"></p>' +
      '<div class="envoi-actions">' +
      '<button type="button" class="btn primary" id="if-valider">Valider l\'envoi vers Interfast</button>' +
      '<button type="button" class="btn" data-close>Annuler</button>' +
      '</div>';
    dlg.showModal();
    rechercher();
  }

  function afficherTrouves(l) {
    etat.trouves = l;
    el('if-trouves').innerHTML = l.length
      ? '<ul class="interfast-liste">' + l.map(function (c, k) {
        return '<li><div><strong>' + esc(c.nom || 'Sans nom') + '</strong>' + (c.reference ? ' <span class="muted small">' + esc(c.reference) + '</span>' : '') +
          '<br><span class="muted small">' + esc([c.adresse, c.telephone, c.email, c.categorie].filter(Boolean).join(' · ')) + '</span></div>' +
          '<button type="button" class="btn small" data-lier="' + k + '">C\'est lui : relier</button></li>';
      }).join('') + '</ul><p class="hint">Si le client est dans la liste, « relier » évite de le créer en double.</p>'
      : '<p class="hint">Aucun client ressemblant trouvé.</p>';
  }

  function rechercher() {
    if (!etat) return;
    var f = lireFormulaire();
    var nom = f.nom;
    el('if-trouves').innerHTML = '<p class="hint">Recherche…</p>';
    root.Sync.fonction('interfast-client', { action: 'rechercher', nom: nom, telephone: f.telephone })
      .then(function (j) { if (etat) afficherTrouves((j && j.clients) || []); })
      .catch(function (e) { if (etat) el('if-trouves').innerHTML = '<p class="hint warn">Recherche impossible : ' + esc(e.message) + '</p>'; });
  }

  // Rend la fiche (corrigée) et le lien Interfast au relevé, même si la fenêtre a été fermée entre-temps.
  function terminer(courant, f, interfast) {
    var champs = { prenom: f.prenom, nom: f.nom, adresse: f.adresse, codePostal: f.codePostal, ville: f.ville, telephone: f.telephone, email: f.email };
    if (etat === courant) { etat = null; el('dlg-interfast').close(); }
    courant.rappel({ champs: champs, interfast: interfast });
  }

  function valider() {
    if (!etat || etat.envoi) return;
    var courant = etat;
    var f = lireFormulaire();
    var m = manquants(f);
    if (m.length) { statut('À compléter : ' + m.join(', '), 'warn'); return; }
    etat.envoi = true;
    el('if-valider').disabled = true;
    statut('Envoi vers Interfast…');
    root.Sync.fonction('interfast-client', { action: 'creer', client: f })
      .then(function (j) {
        var c = (j && j.client) || {};
        terminer(courant, f, { id: c.id || '', reference: c.reference || '', date: new Date().toISOString(), categorie: f.categorie });
      })
      .catch(function (e) {
        courant.envoi = false;
        if (etat !== courant) return;
        el('if-valider').disabled = false;
        statut('Envoi impossible : ' + e.message, 'warn');
      });
  }

  function lier(k) {
    var c = etat && etat.trouves[k];
    if (!c) return;
    if (!confirm('Relier ce chantier au client Interfast « ' + c.nom + ' »' + (c.reference ? ' (' + c.reference + ')' : '') + ' sans en créer un nouveau ?')) return;
    terminer(etat, lireFormulaire(), { id: c.id, reference: c.reference, date: new Date().toISOString(), lie: true });
  }

  function initialiser() {
    var dlg = el('dlg-interfast');
    // Pas de fermeture pendant l'envoi : le résultat doit revenir au relevé.
    dlg.addEventListener('cancel', function (e) { if (etat && etat.envoi) e.preventDefault(); });
    dlg.addEventListener('click', function (e) {
      if (etat && etat.envoi) return;
      if (e.target === dlg || e.target.closest('[data-close]')) { dlg.close(); return; }
      var bt = e.target.closest('button');
      if (!bt || !etat) return;
      if (bt.dataset.categorie) {
        etat.categorie = bt.dataset.categorie;
        dlg.querySelectorAll('[data-categorie]').forEach(function (b) {
          var on = b.dataset.categorie === etat.categorie;
          b.classList.toggle('on', on);
          b.setAttribute('aria-pressed', on);
        });
      } else if (bt.id === 'if-valider') valider();
      else if (bt.id === 'if-rechercher') rechercher();
      else if (bt.dataset.lier) lier(+bt.dataset.lier);
    });
    dlg.addEventListener('close', function () { etat = null; });
  }

  root.Interfast = Object.assign({ ouvrir: ouvrir, initialiser: initialiser }, api);
})(this);
