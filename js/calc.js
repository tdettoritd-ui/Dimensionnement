/*
 * Moteur de calcul : fonctions pures, sans accès au DOM.
 * Les champs saisis sont stockés tels que tapés (chaînes) ; num() les convertit.
 */
(function (root) {
  'use strict';

  var D = typeof module !== 'undefined' && module.exports ? require('./data.js') : root.Data;

  var COEF_AIR = 0.34; // W/(m³/h).K
  var REDUCTION_VOLET = 0.2; // W/m².K
  var U_VITRAGE_MIN = 0.5; // W/m².K
  var SEUIL_RADIATEUR_SUFFISANT = 0.95;

  // Convertit une saisie (« 2,5 », « 2.5 », « 1 200 ») en nombre ; 0 si vide ou invalide.
  function num(v) {
    if (v === null || v === undefined || v === '') return 0;
    if (typeof v === 'number') return isFinite(v) ? v : 0;
    var n = parseFloat(String(v).replace(/[\s\u00a0\u202f]/g, '').replace(',', '.'));
    return isFinite(n) ? n : 0;
  }

  function estVide(v) {
    return v === null || v === undefined || String(v).trim() === '';
  }

  // R de l'isolant rapporté = épaisseur (m) / λ ; 0 si « Aucun isolant »
  function rIsolant(isolant) {
    if (!isolant) return 0;
    var m = D.find(D.ISOLANTS, isolant.materiau);
    if (!m || !m.lambda) return 0;
    return Math.max(num(isolant.epaisseur), 0) / 100 / m.lambda;
  }

  // U = 1 / (R base + R isolant) ; rBase null (« Aucun ») → U = 0
  function uParoi(rBase, isolant) {
    if (rBase === null || rBase === undefined) return 0;
    var r = rBase + rIsolant(isolant);
    return r > 0 ? 1 / r : 0;
  }

  // Plancher bas : { dalle, local } d'après la saisie, ou l'ancien choix unique (plancherType).
  function plancherBas(climat) {
    var ancien = D.PLANCHERS_ANCIENS[climat.plancherType] || D.PLANCHERS_ANCIENS.dalle;
    return {
      dalle: D.find(D.PLANCHERS_DALLE, climat.plancherDalle) || D.find(D.PLANCHERS_DALLE, ancien[0]),
      local: D.find(D.PLANCHERS_LOCAL, climat.plancherLocal) || D.find(D.PLANCHERS_LOCAL, ancien[1])
    };
  }

  // Coefficient appliqué aux déperditions du plancher bas : b du local dessous (1 sur terre-plein).
  function bPlancher(climat) {
    var local = plancherBas(climat).local;
    return local.rSol != null ? 1 : local.b;
  }

  function uPlancher(climat) {
    var p = plancherBas(climat);
    var r = p.dalle.r + rIsolant(climat.isolantPlancher);
    if (p.local.rSol != null) return 1 / (r + p.local.rSol);
    return p.local.b / (r + D.R_SE_LOCAL);
  }

  /* ---------- NF EN 12831 : température de base, sol, ventilation ---------- */

  // Température extérieure de base d'après le département, l'altitude et la côte (annexe nationale).
  // null si aucun département ; horsTable : altitude au-delà du tableau (dernière valeur connue).
  function temperatureBase(climat) {
    var dep = D.find(D.DEPARTEMENTS, climat.departement);
    if (!dep) return null;
    var col = D.ALTITUDE_BASE.colonnes[String(dep.t)];
    var alt = Math.max(num(climat.altitude), 0);
    if (climat.cote === 'oui' && alt <= 200 && col[0] !== null) return { t: col[0], horsTable: false, departement: dep };
    var k = 0;
    while (alt > D.ALTITUDE_BASE.bornes[k]) k++;
    var i = k + 1;
    var horsTable = col[i] === null;
    while (col[i] === null && i > 1) i--;
    return { t: col[i], horsTable: horsTable, departement: dep };
  }

  // Moyenne annuelle de la température extérieure selon la température de base.
  function temperatureMoyenne(tBase) {
    var t = Math.round(num(tBase));
    for (var k = 0; k < D.TEMPERATURE_MOYENNE.length; k++) if (t >= D.TEMPERATURE_MOYENNE[k][0]) return D.TEMPERATURE_MOYENNE[k][1];
    return 5;
  }

  // Interpolation linéaire dans une suite croissante ou décroissante (bornée aux extrémités).
  function interpoler(axe, x) {
    var asc = axe[axe.length - 1] > axe[0];
    var n = axe.length;
    if (asc ? x <= axe[0] : x >= axe[0]) return [0, 0, 0];
    if (asc ? x >= axe[n - 1] : x <= axe[n - 1]) return [n - 1, n - 1, 0];
    for (var k = 1; k < n; k++) {
      if (asc ? x <= axe[k] : x >= axe[k]) return [k - 1, k, (x - axe[k - 1]) / (axe[k] - axe[k - 1])];
    }
    return [n - 1, n - 1, 0];
  }

  // U équivalent d'un plancher sur terre-plein (tableau EN ISO 13370) selon son U et B'.
  function uEquivalentSol(uPlancher, bPrime) {
    var T = D.SOL;
    var iu = interpoler(T.u, uPlancher);
    var ib = interpoler(T.b, bPrime);
    var v = function (r, c) { return T.uEquiv[r][c]; };
    var haut = v(ib[0], iu[0]) + (v(ib[0], iu[1]) - v(ib[0], iu[0])) * iu[2];
    var bas = v(ib[1], iu[0]) + (v(ib[1], iu[1]) - v(ib[1], iu[0])) * iu[2];
    return haut + (bas - haut) * ib[2];
  }

  // Plancher sur terre-plein d'une pièce : coefficient (W/m².K, rapporté à θint − θe) = fg1 × fg2 × Uequiv × Gw.
  // B' de la pièce, ou du bâtiment si le plancher est bien isolé (U < 0,5) ou la pièce sans mur extérieur.
  function solPiece(climat, surface, lineaire, tConfort, sol) {
    var p = plancherBas(climat);
    var uDalle = 1 / (p.dalle.r + rIsolant(climat.isolantPlancher));
    var parBatiment = (uDalle < 0.5 || !(lineaire > 0)) && sol && sol.perimetre > 0;
    var bPrime = parBatiment ? sol.aire / (0.5 * sol.perimetre) : (lineaire > 0 ? surface / (0.5 * lineaire) : D.SOL.b[D.SOL.b.length - 1]);
    var ti = num(tConfort);
    var te = num(climat.tBaseHiver);
    var fg2 = ti > te ? Math.max((ti - temperatureMoyenne(te)) / (ti - te), 0) : 0;
    var uEquiv = uEquivalentSol(uDalle, bPrime);
    return { uDalle: uDalle, bPrime: bPrime, parBatiment: parBatiment, fg2: fg2, uEquiv: uEquiv, u: D.SOL.fg1 * fg2 * uEquiv * D.SOL.gw };
  }

  function surTerrePlein(climat) {
    return plancherBas(climat).local.id === 'terre_plein';
  }

  // Pièces principales, salles d'eau et WC (débit de la VMC).
  function compterPieces(sources) {
    var principales = 0, sdb = 0, wc = 0;
    sources.forEach(function (p) {
      var nom = String(p.nom || '');
      if (typesPiece(nom).some(function (t) { return t.id === 'sejour' || t.id === 'chambre' || t.id === 'bureau'; })) principales++;
      if (/bain|salle d.eau|douche/i.test(nom)) sdb++;
      if (/\bwc\b|toilette/i.test(nom)) wc++;
    });
    return { principales: principales, sdb: sdb, wc: wc };
  }

  // Données communes du chantier pour la ventilation et le sol : volume total, débit extrait de la VMC,
  // aire et périmètre du plancher bas (B' du bâtiment).
  // isolee : pièce calculée seule (sans chantier) : débit de VMC au taux forfaitaire du type de ventilation.
  function contexteChantier(climat, sources, surfaceGlobale, isolee) {
    var volumes = 0, aire = 0, perimetre = 0;
    sources.forEach(function (p) {
      var s = surfacePiece(p);
      volumes += volumePiece(p);
      if (p.surPlancherBas !== 'non') { aire += s; perimetre += lineairePiece(p); }
    });
    var type = D.find(D.VENTILATIONS, climat.ventilation) || D.VENTILATIONS[0];
    var c = compterPieces(sources);
    // Mode global : pièces principales estimées d'après la surface (≈ 25 m² chacune).
    var f = surfaceGlobale ? Math.round(surfaceGlobale / 25) : c.principales;
    f = Math.min(Math.max(f || 1, 1), 6);
    var colonne = (c.sdb >= 2 ? 2 : 0) + (c.wc >= 2 ? 1 : 0);
    var vexTable = type.id === 'aucune' ? 0 : D.DEBITS_VMC[type.doubleFlux ? 'double' : 'simple'][f][colonne];
    var vexSaisi = !estVide(climat.debitExtrait) && num(climat.debitExtrait) >= 0;
    return {
      sommeVolumes: volumes,
      piecesPrincipales: f,
      vex: type.id === 'aucune' ? 0 : isolee ? type.taux * volumes : (vexSaisi ? num(climat.debitExtrait) : vexTable),
      vexAuto: !vexSaisi,
      vexTable: vexTable,
      sol: { aire: aire, perimetre: perimetre }
    };
  }

  // Débits d'air d'une pièce (m³/h) selon la NF EN 12831 :
  // infiltrations Vinf = 2 × V × n50 × e × ε (ε = 1, maison < 10 m) ; minimum hygiénique Vmin = Nmin × V ;
  // VMC : débit extrait réparti au prorata du volume ; double flux : air soufflé compté × (1 − rendement).
  // debit : débit pour les déperditions d'hiver ; debitEte : renouvellement d'été (sans infiltrations).
  function ventilationPiece(piece, climat, ctx) {
    var type = D.find(D.VENTILATIONS, climat.ventilation) || D.VENTILATIONS[0];
    var volume = volumePiece(piece);
    var etancheite = D.find(D.ETANCHEITES, climat.etancheite) || D.find(D.ETANCHEITES, 'moyenne');
    var n50 = num(climat.n50) > 0 ? num(climat.n50) : etancheite.n50;
    var facades = piece.facades !== undefined ? num(piece.facades)
      : !estVide(piece.mursExposes) ? num(piece.mursExposes) : (lineairePiece(piece) > 0 ? 1 : 0);
    var expo = D.find(D.EXPOSITIONS, climat.exposition) || D.find(D.EXPOSITIONS, 'modere');
    var e = expo.e[Math.min(Math.max(Math.round(facades), 0), 2)];
    var vinf = 2 * volume * n50 * e;
    var nmin = D.MOTIF_PIECE_HUMIDE.test(String(piece.nom || '')) ? D.NMIN.humide : D.NMIN.defaut;
    var vmin = nmin * volume;
    var vmechAuto = type.id === 'aucune' || !(ctx.sommeVolumes > 0) ? 0 : ctx.vex * volume / ctx.sommeVolumes;
    var vmech = estVide(piece.debit) ? vmechAuto : Math.max(num(piece.debit), 0);
    var rendement = type.doubleFlux ? Math.min(Math.max(estVide(climat.rendementDF) ? 80 : num(climat.rendementDF), 0), 95) / 100 : 0;
    var fv = 1 - rendement;
    // Air renouvelé au moins égal au minimum hygiénique ; le complément entre à la température extérieure.
    var complement = Math.max(vmin - (vinf + vmech), 0);
    return {
      volume: volume, n50: n50, e: e, nmin: nmin,
      vinf: vinf, vmin: vmin, vmech: vmech, vmechAuto: vmechAuto, fv: fv, complement: complement,
      debit: vinf + vmech * fv + complement,
      debitEte: Math.max(vmech, vmin)
    };
  }

  // Épaisseur du mur retenue (cm) : la saisie, sinon l'épaisseur courante du type de paroi.
  function epaisseurMur(climat) {
    var mur = D.find(D.MURS, climat.murType);
    if (!mur || !mur.e) return null;
    return estVide(climat.epaisseurMur) || !(num(climat.epaisseurMur) > 0) ? mur.e : num(climat.epaisseurMur);
  }

  // Résistance du mur hors isolant : maçonnerie à l'épaisseur retenue + revêtement intérieur.
  function rMur(climat) {
    var mur = D.find(D.MURS, climat.murType);
    if (!mur) return null;
    var r = mur.r;
    if (mur.e) {
      var lambda = mur.e / 100 / (mur.r - D.R_SURFACE_MUR);
      r = D.R_SURFACE_MUR + epaisseurMur(climat) / 100 / lambda;
    }
    return r + rRevetement(climat);
  }

  // Résistance d'une lame d'air verticale non ventilée (cm), interpolée.
  function rLameAir(cm) {
    var e = Math.max(num(cm), 0);
    var T = D.LAMES_AIR;
    for (var k = 1; k < T.length; k++) {
      if (e <= T[k][0]) return T[k - 1][1] + (T[k][1] - T[k - 1][1]) * (e - T[k - 1][0]) / (T[k][0] - T[k - 1][0]);
    }
    return T[T.length - 1][1];
  }

  // Contre-cloison agglo : réglages saisis, complétés par défaut (5 cm, lame d'air de 3 cm).
  function contreCloison(climat) {
    var a = climat.agglo || {};
    return {
      epaisseur: D.AGGLO_CONTRE_CLOISON[num(a.epaisseur)] !== undefined ? num(a.epaisseur) : 5,
      entre: a.entre === 'isolant' || a.entre === 'colle' ? a.entre : 'air',
      lame: estVide(a.lame) ? 3 : Math.max(num(a.lame), 0),
      isolant: a.isolant || { materiau: 'aucun', epaisseur: '' }
    };
  }

  // Résistance ajoutée par le revêtement intérieur (contre-cloison agglo : agglo + lame d'air ou isolant).
  function rRevetement(climat) {
    var rev = D.find(D.REVETEMENTS_MUR, climat.revetementMur);
    if (!rev) return 0;
    if (rev.id !== 'agglo') return rev.r;
    var c = contreCloison(climat);
    var r = D.AGGLO_CONTRE_CLOISON[c.epaisseur];
    if (c.entre === 'air') r += rLameAir(c.lame);
    else if (c.entre === 'isolant') r += rIsolant(c.isolant);
    return r;
  }

  // Isolant placé derrière une contre-cloison agglo (isolation par l'intérieur).
  function isolantContreCloison(climat) {
    if (climat.revetementMur !== 'agglo') return 0;
    var c = contreCloison(climat);
    return c.entre === 'isolant' ? rIsolant(c.isolant) : 0;
  }

  function uEnveloppe(climat) {
    var toit = D.find(D.TOITURES, climat.toitureType);
    return {
      mur: uParoi(rMur(climat), climat.isolantMur),
      toiture: toit ? uParoi(toit.r, climat.isolantToiture) : 0,
      plancher: uPlancher(climat)
    };
  }

  // Fenêtre effective : vitrage, menuiserie et volet de la baie, sinon ceux du logement (Climat).
  // Menuiserie connue : Uw et g calculés (EN ISO 10077-1) ; sinon valeurs courantes 3CL du vitrage.
  function fenetre(vitrage, climat) {
    var c = climat || {};
    if (typeBaie(vitrage) === 'porte') {
      var porte = D.find(D.PORTES, vitrage.porte) || D.PORTES[0];
      return { type: porte, porte: porte, menuiserie: null, volet: 'non', uw: porte.u, g: porte.g };
    }
    var type = D.find(D.VITRAGES, vitrage.type) || D.find(D.VITRAGES, c.vitrageType) || D.find(D.VITRAGES, 'double');
    var menuiserie = D.find(D.MENUISERIES, estVide(vitrage.menuiserie) ? c.menuiserie : vitrage.menuiserie);
    var volet = vitrage.volet === 'oui' || vitrage.volet === 'non' ? vitrage.volet : (c.volets === 'oui' ? 'oui' : 'non');
    var F = D.FENETRE;
    var uw = menuiserie
      ? F.partVitrage * type.ug + (1 - F.partVitrage) * menuiserie.uf + (type.id === 'simple' ? 0 : F.psiIntercalaire)
      : type.u;
    return { type: type, menuiserie: menuiserie, volet: volet, uw: uw, g: menuiserie ? F.partVitrage * type.gv : type.g };
  }

  // U de la baie en hiver (volet roulant fermé la nuit : −0,2).
  function uVitrage(vitrage, climat) {
    var f = fenetre(vitrage, climat);
    return Math.max(f.uw - (f.volet === 'oui' ? REDUCTION_VOLET : 0), U_VITRAGE_MIN);
  }

  // Rayonnement d'été (W/m²) d'une orientation ; « mixte » = moyenne des orientations.
  // Moyenne d'une colonne de rayonnement sur les orientations verticales (hors fenêtres de toit).
  function moyenneVerticales(cle) {
    var somme = 0;
    var n = 0;
    D.ORIENTATIONS.forEach(function (o) {
      if (!o.toit) { somme += o[cle]; n++; }
    });
    return n ? somme / n : 0;
  }

  // Rayonnement de pointe simultané (maison entière, total chantier) ; « mixte » = moyenne.
  function rayonnement(orientationId) {
    if (orientationId === D.ORIENTATION_MIXTE.id) return moyenneVerticales('w');
    var o = D.find(D.ORIENTATIONS, orientationId);
    return o ? o.w : 0;
  }

  // Rayonnement de pointe propre à la pièce (choix du split).
  function rayonnementPiece(orientationId) {
    if (orientationId === D.ORIENTATION_MIXTE.id) return moyenneVerticales('wPiece');
    var o = D.find(D.ORIENTATIONS, orientationId);
    return o ? o.wPiece : 0;
  }

  // Charge solaire simultanée de la maison aux créneaux horaires (W/m² de baie × g) ; « mixte » = moyenne.
  function rayonnementCreneaux(orientationId) {
    var n = D.CLIM.heuresCreneaux.length;
    var valeurs = [];
    for (var j = 0; j < n; j++) valeurs.push(0);
    if (orientationId === D.ORIENTATION_MIXTE.id) {
      var verticales = D.ORIENTATIONS.filter(function (o) { return !o.toit; });
      verticales.forEach(function (o) { for (var k = 0; k < n; k++) valeurs[k] += o.cren[k] / verticales.length; });
      return valeurs;
    }
    var o = D.find(D.ORIENTATIONS, orientationId);
    return o && o.cren ? o.cren.slice() : valeurs;
  }

  // Nombre de baies identiques (même taille, même orientation) : 1 par défaut.
  function nombreBaies(vitrage) {
    var n = Math.round(num(vitrage.nombre));
    return n >= 1 ? n : 1;
  }

  // Surface totale d'une ligne de baies (surface d'une baie × nombre).
  function surfaceBaies(vitrage) {
    return Math.max(num(vitrage.surface), 0) * nombreBaies(vitrage);
  }

  // Baie : 'fenetre' (fenêtre ou porte-fenêtre), 'toit' (fenêtre de toit) ou 'porte' (porte d'entrée) ;
  // relevés antérieurs : fenêtre de toit reconnue à son orientation.
  function typeBaie(vitrage) {
    if (vitrage.baie === 'porte' || vitrage.baie === 'toit') return vitrage.baie;
    var o = D.find(D.ORIENTATIONS, vitrage.orientation);
    return o && o.toit ? 'toit' : 'fenetre';
  }

  // Orientation utilisée pour le soleil : une fenêtre de toit sans pan précisé est sur un pan ensoleillé.
  function orientationBaie(vitrage) {
    var o = D.find(D.ORIENTATIONS, vitrage.orientation);
    if (typeBaie(vitrage) === 'toit' && !(o && o.toit)) return 'toit';
    return vitrage.orientation;
  }

  // Fenêtre protégée du soleil direct par un débord de toit ou une terrasse couverte : elle ne reçoit
  // que le rayonnement diffus, compté comme une baie au Nord (pratique Manual J / ASHRAE pour le vitrage ombragé).
  function baieOmbragee(vitrage) {
    return typeBaie(vitrage) === 'fenetre' && vitrage.debord === 'oui';
  }

  function fenetreDeToit(vitrage) {
    return typeBaie(vitrage) === 'toit';
  }

  // Surface au sol de la pièce : saisie directe en m², ou longueur × largeur.
  function surfacePiece(piece) {
    if (piece.saisieSurface === 'surface') return Math.max(num(piece.surface), 0);
    return num(piece.longueur) * num(piece.largeur);
  }

  // Pièce mansardée (sous rampant) : 1 ou 2 côtés en pente le long de la longueur (√S en saisie par
  // surface), murets (jambettes) de hauteur hj, pente sur une profondeur d au sol, hauteur H en partie haute.
  // Toiture = rampants + plafond plat + murets ; volume réduit des parties sous la pente. null sinon.
  function mansarde(piece) {
    if (piece.sousToiture === 'non' || piece.mansarde !== 'oui') return null;
    var s = surfacePiece(piece);
    var long = piece.saisieSurface === 'surface' ? Math.sqrt(s) : num(piece.longueur);
    var n = piece.cotesPente === '1' ? 1 : 2;
    var H = Math.max(num(piece.hauteur), 0);
    var hj = Math.min(Math.max(num(piece.hauteurMurets), 0), H);
    var d = long > 0 ? Math.min(Math.max(num(piece.profondeurPente), 0), s / (n * long)) : 0;
    var dz = H - hj;
    return {
      cotes: n, longueur: long, hauteurMurets: hj, profondeur: d,
      rampants: n * long * Math.sqrt(d * d + dz * dz),
      plafond: Math.max(s - n * long * d, 0),
      murets: n * long * hj,
      volume: Math.max(s * H - n * long * d * dz / 2, 0)
    };
  }

  function volumePiece(piece) {
    var m = mansarde(piece);
    return m ? m.volume : surfacePiece(piece) * num(piece.hauteur);
  }

  // Linéaire de murs extérieurs d'après le nombre de murs exposés (0 à 4), côtés a ≥ b :
  // 1 mur = a, 2 murs (angle) = a + b, 3 murs = 2a + b, 4 murs = 2(a + b).
  // En saisie par surface, pièce carrée de même surface (côté √S).
  function lineaireMurs(piece, n) {
    var a, b;
    if (piece.saisieSurface === 'surface') {
      a = b = Math.sqrt(surfacePiece(piece));
    } else {
      a = Math.max(num(piece.longueur), num(piece.largeur), 0);
      b = Math.max(Math.min(num(piece.longueur), num(piece.largeur)), 0);
    }
    return [0, a, a + b, 2 * a + b, 2 * (a + b)][Math.min(Math.max(Math.round(n), 0), 4)];
  }

  // Linéaire retenu : la saisie en ml, sinon le calcul d'après le nombre de murs exposés,
  // sinon la somme des longueurs des murs à isolation propre.
  function lineairePiece(piece) {
    if (!estVide(piece.lineaire)) return Math.max(num(piece.lineaire), 0);
    if (!estVide(piece.mursExposes)) return lineaireMurs(piece, num(piece.mursExposes));
    var somme = 0;
    mursIsolationPiece(piece).forEach(function (m) { somme += Math.max(num(m.longueur), 0); });
    return somme;
  }

  // Murs à isolation propre de la pièce (isolationMurs « perso ») ; relevés antérieurs : une seule
  // isolation pour tous les murs (isolantMur de la pièce), soit un mur sans longueur.
  function mursIsolationPiece(piece) {
    if (piece.isolationMurs !== 'perso') return [];
    if (Array.isArray(piece.mursIsolation)) return piece.mursIsolation;
    var iso = piece.isolantMur || {};
    return [{ longueur: '', materiau: iso.materiau, epaisseur: iso.epaisseur, position: piece.positionIsolantMur }];
  }

  // Répartition du linéaire de murs extérieurs entre isolations : chaque mur saisi compte sa longueur,
  // le premier mur sans longueur prend le reste ; le linéaire restant garde l'isolation du chantier.
  // Les baies sont réparties au prorata des longueurs. Retourne [{ climat, f, longueur, chantier }].
  function segmentsMurs(piece, climat) {
    var murs = mursIsolationPiece(piece);
    if (!murs.length) return [{ climat: climat, f: 1, longueur: lineairePiece(piece), chantier: true }];
    var L = lineairePiece(piece);
    var saisi = 0;
    murs.forEach(function (m) { saisi += Math.max(num(m.longueur), 0); });
    // Longueurs saisies plus grandes que le linéaire : ramenées au linéaire.
    var echelle = saisi > L && saisi > 0 ? L / saisi : 1;
    var reste = Math.max(L - saisi * echelle, 0);
    var segments = murs.map(function (m) {
      var longueur = Math.max(num(m.longueur), 0) * echelle;
      if (estVide(m.longueur) && reste > 0) { longueur = reste; reste = 0; }
      return {
        climat: Object.assign({}, climat, {
          isolantMur: { materiau: m.materiau || 'aucun', epaisseur: m.epaisseur || '' },
          positionIsolantMur: m.position === 'exterieur' ? 'exterieur' : 'interieur'
        }),
        longueur: longueur,
        chantier: false
      };
    });
    if (reste > 0) segments.push({ climat: climat, longueur: reste, chantier: true });
    // Linéaire nul : une seule isolation retenue (la première), sans effet sur les murs.
    segments.forEach(function (sg, k) { sg.f = L > 0 ? sg.longueur / L : (k === 0 ? 1 : 0); });
    return segments;
  }

  // Vitrages pris en compte : la liste détaillée, ou en saisie rapide un vitrage
  // équivalent dont la surface vaut ratio du niveau × surface au sol.
  function vitragesPiece(piece) {
    if (piece.vitrageMode !== 'rapide') return piece.vitrages || [];
    var g = piece.vitrageRapide || {};
    var niveau = D.find(D.NIVEAUX_VITRAGE, g.niveau);
    var surfaceSol = surfacePiece(piece);
    return [{
      orientation: g.orientation,
      type: g.type,
      menuiserie: g.menuiserie,
      volet: g.volet,
      surface: niveau ? surfaceSol * niveau.ratio : 0
    }];
  }

  // Plus petit palier ≥ valeur ; null si valeur nulle ; depasse si au-delà du dernier palier.
  function palier(valeur, paliers) {
    if (!(valeur > 0)) return { valeur: null, depasse: false };
    for (var i = 0; i < paliers.length; i++) {
      if (paliers[i] >= valeur - 1e-9) return { valeur: paliers[i], depasse: false };
    }
    return { valeur: null, depasse: true };
  }

  // Puissance ΔT50 par mètre de largeur d'un type du catalogue, pour une hauteur (mm) :
  // moyenne des modèles de cette hauteur, interpolée (ou prolongée) entre les hauteurs voisines.
  function wParMetreCatalogue(type, hauteur) {
    var parHauteur = {};
    D.CATALOGUE_RADIATEURS.modeles.forEach(function (m) {
      if (m.type !== type) return;
      (parHauteur[m.hauteur] = parHauteur[m.hauteur] || []).push(m.p50 / (m.largeur / 1000));
    });
    var hs = Object.keys(parHauteur).map(Number).sort(function (a, b) { return a - b; });
    if (!hs.length) return null;
    var w = function (h) { var v = parHauteur[h]; return v.reduce(function (s, x) { return s + x; }, 0) / v.length; };
    if (hs.length === 1) return w(hs[0]) * hauteur / hs[0];
    var k = 1;
    while (k < hs.length - 1 && hauteur > hs[k]) k++;
    var h0 = hs[k - 1], h1 = hs[k];
    return Math.max(w(h0) + (w(h1) - w(h0)) * (hauteur - h0) / (h1 - h0), 0);
  }

  // Radiateur neuf du catalogue : le moins puissant couvrant le besoin ΔT50, à la hauteur souhaitée
  // (toutes sinon) ; au-delà du plus puissant, plusieurs radiateurs identiques.
  function radiateurNeuf(besoin50, hauteur) {
    if (!(besoin50 > 0)) return { valeur: null, depasse: false };
    var modeles = D.CATALOGUE_RADIATEURS.modeles;
    var choix = modeles.filter(function (m) { return m.hauteur === num(hauteur); });
    if (!choix.length) choix = modeles;
    var plusPuissant = Math.max.apply(null, choix.map(function (m) { return m.p50; }));
    var nombre = Math.ceil(besoin50 / plusPuissant - 1e-9);
    var unitaire = besoin50 / nombre;
    var retenu = null;
    choix.forEach(function (m) {
      if (m.p50 < unitaire - 1e-9) return;
      if (!retenu || m.p50 < retenu.p50 || (m.p50 === retenu.p50 && m.largeur < retenu.largeur)) retenu = m;
    });
    return { valeur: retenu.p50 * nombre, depasse: false, nombre: nombre, modele: retenu };
  }

  function radiateurExistant(radiateur) {
    if (!radiateur || !radiateur.materiau) return null;
    var puissance = 0;
    if (radiateur.materiau === 'acier') {
      var t = D.find(D.RADIATEURS_ACIER, radiateur.typeAcier);
      var wm = wParMetreCatalogue(radiateur.typeAcier, num(radiateur.hauteur) * 10);
      if (wm !== null) puissance = wm * num(radiateur.longueur) / 100;
      else if (t) puissance = t.wm2 * (num(radiateur.hauteur) / 100) * (num(radiateur.longueur) / 100);
    } else {
      var table = D.RADIATEURS_ELEMENTS[radiateur.materiau];
      var parElement = table ? table[radiateur.hauteurElement] : 0;
      if (parElement) puissance = parElement * Math.max(Math.floor(num(radiateur.elements)), 0);
    }
    return Math.max(puissance, 0);
  }

  // Radiateurs relevés d'une pièce : la liste, sinon l'unique radiateur des relevés antérieurs.
  function radiateursPiece(piece) {
    if (Array.isArray(piece.radiateurs)) return piece.radiateurs;
    return piece.radiateur ? [piece.radiateur] : [];
  }

  // Écart de température logarithmique moyen entre l'eau du radiateur et la pièce.
  function ecartLogarithmique(depart, retour, ambiance) {
    var a = depart - ambiance;
    var b = retour - ambiance;
    if (a <= 0 || b <= 0) return 0;
    return Math.abs(a - b) < 1e-9 ? a : (a - b) / Math.log(a / b);
  }

  // Coefficient appliqué à une puissance catalogue (ΔT50) pour un régime d'eau donné :
  // (ΔTlm régime / ΔTlm 75/65/20)^1,3. Régime inconnu ou absent : 1 (référence catalogue).
  function facteurRegime(regimeId, tAmbiance) {
    var regime = D.find(D.REGIMES_EAU, regimeId);
    if (!regime) return 1;
    var ambiance = estVide(tAmbiance) ? 20 : num(tAmbiance);
    var reference = ecartLogarithmique(75, 65, 20);
    return Math.pow(ecartLogarithmique(regime.depart, regime.retour, ambiance) / reference, D.EXPOSANT_RADIATEUR);
  }

  // Type d'isolation du mur pour les ponts thermiques : non_isole, iti, ite, itr, iti_itr, ite_itr.
  // Position non renseignée : par l'intérieur (cas le plus courant, défaut 3CL).
  function isolationMur(climat) {
    var mur = D.find(D.MURS, climat.murType) || {};
    var iso = rIsolant(climat.isolantMur) > 0;
    // Isolant derrière une contre-cloison agglo : isolation par l'intérieur.
    if (!iso && !(isolantContreCloison(climat) > 0)) return mur.itr ? 'itr' : 'non_isole';
    var position = iso && climat.positionIsolantMur === 'exterieur' ? 'ite' : 'iti';
    return mur.itr ? position + '_itr' : position;
  }

  // Ponts thermiques de la pièce (W/K) = Σ ψ × longueur, d'après la 3CL-DPE 2021 (§ 3.4).
  // Les longueurs sont déduites de la pièce : linéaire de murs extérieurs L, hauteur H, baies.
  function pontsThermiques(piece, climat) {
    var T = D.PONTS_THERMIQUES;
    var iso = isolationMur(climat);
    var mur = D.find(D.MURS, climat.murType) || {};
    var plancher = plancherBas(climat);
    var b = bPlancher(climat);
    var toit = D.find(D.TOITURES, climat.toitureType);
    var L = lineairePiece(piece);
    var H = Math.max(num(piece.hauteur), 0);
    var l = { plancherBas: 0, plancherHaut: 0, plancherIntermediaire: 0, refend: 0, menuiserie: 0 };
    var d = { plancherBas: 0, plancherHaut: 0, plancherIntermediaire: 0, refend: 0, menuiserie: 0 };
    if (L > 0) {
      // Sol : plancher bas lourd, sinon plancher d'étage (moitié comptée de chaque côté).
      // Sur cave chauffée, le plancher bas se comporte comme un plancher d'étage.
      if (piece.surPlancherBas !== 'non' && b > 0) {
        // Terre-plein : méthode simplifiée de la NF EN 12831, ponts thermiques du sol non comptés.
        if (!mur.bois && !plancher.dalle.leger && plancher.local.id !== 'terre_plein') {
          l.plancherBas = L;
          d.plancherBas = T.plancherBas[iso][rIsolant(climat.isolantPlancher) > 0 ? 1 : 0] * L * b;
        }
      } else {
        l.plancherIntermediaire += 0.5 * L;
      }
      // Plafond : toiture lourde (terrasse, dalle sous combles), sinon plancher d'étage.
      if (piece.sousToiture !== 'non' && toit && toit.r !== null) {
        if (!mur.bois && toit.lourd) {
          l.plancherHaut = L;
          d.plancherHaut = T.plancherHaut[iso][rIsolant(climat.isolantToiture) > 0 ? 1 : 0] * L;
        }
      } else {
        l.plancherIntermediaire += 0.5 * L;
      }
      if (climat.plancherEtage === 'leger') l.plancherIntermediaire = 0;
      d.plancherIntermediaire = T.plancherIntermediaire[iso] * l.plancherIntermediaire;
      // Pièce virtuelle du mode global : longueur de refends fournie (au prorata de la surface).
      l.refend = typeof piece.longueurRefend === 'number' ? piece.longueurRefend : T.refendParPiece * H;
      d.refend = T.refend[iso] * l.refend;
      if (!mur.bois) {
        if (piece.vitrageMode === 'rapide') {
          var S = 0;
          vitragesPiece(piece).forEach(function (v) { S += surfaceBaies(v); });
          l.menuiserie = S > 0 ? Math.max(4 * Math.sqrt(S), T.perimetreRapide * S) : 0;
        } else {
          (piece.vitrages || []).forEach(function (v) {
            // Pourtour de chaque baie : n baies identiques = n fois le pourtour d'une baie.
            if (!fenetreDeToit(v)) l.menuiserie += nombreBaies(v) * 4 * Math.sqrt(Math.max(num(v.surface), 0));
          });
        }
        d.menuiserie = T.menuiserie[iso] * l.menuiserie;
      }
    }
    var total = d.plancherBas + d.plancherHaut + d.plancherIntermediaire + d.refend + d.menuiserie;
    return { isolation: iso, longueurs: l, detail: d, total: total };
  }

  /* ---------- Été : bilan de climatisation ---------- */

  // Écart équivalent (K) des murs au soleil, selon l'inertie et l'isolation, recalé sur l'écart été.
  function etdMur(climat, supplement) {
    var mur = D.find(D.MURS, climat.murType);
    if (!mur || !mur.inertie) return Math.max(D.CLIM.ecartReferenceEtd + supplement, 0);
    var cle = mur.inertie;
    if (cle === 'moyen') {
      var iso = isolationMur(climat);
      cle = 'moyen_' + (iso === 'iti' || iso === 'ite' ? iso : 'non_isole');
    }
    return Math.max(D.ETD_MURS[cle] + supplement, 0);
  }

  // Écart équivalent (K) de la toiture : combles chauds, rampants ou terrasse au soleil.
  function etdToiture(climat, supplement) {
    var toit = D.find(D.TOITURES, climat.toitureType);
    if (!toit || toit.r === null || toit.r === undefined) return 0;
    var etd = toit.etdNonIsole && !(rIsolant(climat.isolantToiture) > 0) ? toit.etdNonIsole : toit.etd;
    return Math.max((etd || D.CLIM.ecartReferenceEtd) + supplement, 0);
  }

  // Types reconnus dans le nom de la pièce (« Séjour-cuisine » = séjour + cuisine).
  function typesPiece(nom) {
    return D.TYPES_PIECE.filter(function (t) { return new RegExp(t.motif, 'i').test(nom || ''); });
  }

  // Occupants et équipements par défaut, utilisés quand le champ est vide.
  function defautsPiece(piece, surface, foyer) {
    var types = typesPiece(piece.nom);
    if (!types.length) return { occupants: D.CLIM.occupantsInconnu, equipements: D.CLIM.equipementsParM2 * surface };
    var occupants = 0;
    var equipements = 0;
    types.forEach(function (t) {
      occupants = Math.max(occupants, t.occupants === 'foyer' ? foyer : t.occupants);
      equipements += t.equipements;
    });
    return { occupants: occupants, equipements: equipements };
  }

  // Personnes du foyer saisies dans l'encart Prime, si plausibles (1 à foyerMax) ; sinon null.
  // Un revenu fiscal tapé dans ce champ donnait des dizaines de milliers d'occupants.
  function personnesFoyer(prime) {
    var n = prime ? Math.floor(num(prime.personnes)) : 0;
    return n >= 1 && n <= D.CLIM.foyerMax ? n : null;
  }

  // Personnes du foyer : occupants saisis en mode global ; encart Prime ; sinon nombre de
  // chambres + 1 (mode pièce par pièce) ; sinon valeur par défaut.
  function foyerChantier(chantier) {
    if (chantier.mode === 'global') {
      var occ = chantier.global ? num(chantier.global.occupants) : 0;
      if (occ > 0) return { n: occ, source: 'global' };
    }
    var n = personnesFoyer(chantier.prime);
    if (n) return { n: n, source: 'prime' };
    if (chantier.mode === 'global') return { n: D.CLIM.foyerDefaut, source: 'defaut' };
    var chambres = 0;
    (chantier.pieces || []).forEach(function (p) {
      if (typesPiece(p.nom).some(function (t) { return t.id === 'chambre'; })) chambres++;
    });
    return chambres ? { n: chambres + 1, source: 'chambres' } : { n: D.CLIM.foyerDefaut, source: 'defaut' };
  }

  /* ---------- Mode global (volume total) ---------- */

  function niveauxGlobal(g) {
    var n = Math.floor(num(g.niveaux)) || 1;
    return Math.max(1, Math.min(n, D.GLOBAL.niveauxMax));
  }

  // Périmètre des murs extérieurs d'un niveau : la saisie, sinon l'estimation 4,1 × √emprise.
  function perimetreGlobal(g) {
    if (!estVide(g.perimetre)) return Math.max(num(g.perimetre), 0);
    return D.GLOBAL.facteurPerimetre * Math.sqrt(Math.max(num(g.surface), 0) / niveauxGlobal(g));
  }

  // Le logement saisi d'un bloc est découpé en niveaux virtuels, calculés comme des pièces :
  // plancher bas au premier niveau, toiture au dernier, planchers d'étage entre les deux.
  // Les baies sont réparties entre les niveaux (fenêtres de toit au dernier niveau).
  function piecesGlobales(g, foyer) {
    g = g || {};
    var n = niveauxGlobal(g);
    var surface = Math.max(num(g.surface), 0);
    var emprise = surface / n;
    var hauteur = estVide(g.hauteur) ? 2.5 : Math.max(num(g.hauteur), 0);
    var perimetre = perimetreGlobal(g);
    var occupants = estVide(g.occupants) ? foyer : Math.max(num(g.occupants), 0);
    var niveaux = [];
    for (var k = 0; k < n; k++) {
      niveaux.push({
        uid: 'global-' + k,
        virtuel: true,
        nom: n > 1 ? 'Niveau ' + (k + 1) : 'Logement',
        longueur: String(emprise),
        largeur: '1',
        hauteur: String(hauteur),
        lineaire: String(perimetre),
        sousToiture: k === n - 1 && g.sousToiture !== 'non' ? 'oui' : 'non',
        surPlancherBas: k === 0 && g.surPlancherBas !== 'non' ? 'oui' : 'non',
        vitrageMode: g.vitrageMode === 'rapide' ? 'rapide' : 'detail',
        vitrageRapide: g.vitrageRapide,
        vitrages: [],
        occupants: String(occupants / n),
        activite: 'sedentaire',
        equipements: estVide(g.equipements) ? '' : String(Math.max(num(g.equipements), 0) / n),
        debit: '',
        facades: 2, // niveau entier : façades sur plusieurs côtés
        longueurRefend: D.PONTS_THERMIQUES.refendParM2 * emprise * hauteur,
        radiateurs: []
      });
    }
    // Baies : la plus grande d'abord, sur le niveau le moins vitré ; fenêtres de toit en haut.
    var vitrees = niveaux.map(function () { return 0; });
    (g.vitrages || []).slice().sort(function (a, b) { return surfaceBaies(b) - surfaceBaies(a); }).forEach(function (v) {
      var cible = 0;
      if (fenetreDeToit(v)) {
        cible = n - 1;
      } else {
        for (var j = 1; j < n; j++) if (vitrees[j] < vitrees[cible]) cible = j;
      }
      niveaux[cible].vitrages.push(v);
      vitrees[cible] += surfaceBaies(v);
    });
    return niveaux;
  }

  // Puissance nominale (totale, conditions EN 14511) couvrant le total ET la part sensible,
  // sans dépasser 1,3 × le besoin total (compresseur inverter).
  function puissanceNominale(sensible, latent) {
    var K = D.CLIM;
    return Math.max(sensible + latent, Math.min(sensible / K.rapportSensible, K.surdimMax * (sensible + latent)));
  }

  // Majoration réglable de la puissance nominale d'été (%, champ « Majoration clim » ; vide = défaut).
  function majorationClim(climat) {
    var m = estVide(climat.majorationClim) ? D.CLIM.majorationDefaut : num(climat.majorationClim);
    return 1 + Math.max(m, 0) / 100;
  }

  // Bilan d'été de la pièce (pointe de la pièce), et termes simultanés pour le total chantier.
  // r : déperditions déjà calculées (u, smur, surface, débit, ponts thermiques).
  function climatisationPiece(piece, climat, foyer, r) {
    var K = D.CLIM;
    var ecart = Math.max(num(climat.tBaseEte) - num(climat.tConfortEte), 0);
    var supplement = ecart - K.ecartReferenceEtd;
    var mur = D.find(D.MURS, climat.murType) || {};
    var toit = D.find(D.TOITURES, climat.toitureType);
    var legere = !!mur.bois || (piece.sousToiture !== 'non' && !!(toit && toit.leger));

    // Baies : soleil (pointe de la pièce / simultané maison) et conduction (volets ouverts le jour).
    var solairesSimultanes = 0;
    var solairesCreneaux = rayonnementCreneaux(null);
    // Soleil de la pièce heure par heure : chaque baie suit le profil horaire de son orientation,
    // ramené à sa pointe propre (wPiece). Les baies d'orientations différentes ne culminent pas
    // ensemble (Est le matin, Ouest le soir) : la pointe de la pièce est le maximum des créneaux.
    var solairesPiece = rayonnementCreneaux(null);
    var solaires = 0; // pointe de chaque baie additionnée (calcul d'origine)
    var vitrages = 0;
    vitragesPiece(piece).forEach(function (v) {
      var s = surfaceBaies(v);
      if (!(s > 0)) return;
      var f = fenetre(v, climat);
      var verticale = !fenetreDeToit(v);
      var or = baieOmbragee(v) ? 'N' : orientationBaie(v);
      var facteur = legere && verticale ? K.solaireLeger : 1;
      solaires += s * f.g * rayonnementPiece(or) * facteur;
      var profil = rayonnementCreneaux(or);
      var pic = Math.max.apply(null, profil);
      profil.forEach(function (w, j) { solairesPiece[j] += pic > 0 ? s * f.g * facteur * w * rayonnementPiece(or) / pic : 0; });
      solairesSimultanes += s * f.g * rayonnement(or);
      rayonnementCreneaux(or).forEach(function (w, j) { solairesCreneaux[j] += s * f.g * w * facteur; });
      vitrages += Math.max(f.uw, U_VITRAGE_MIN) * s * ecart;
    });

    var solairesHoraire = Math.max.apply(null, solairesPiece);
    var creneauPiece = solairesHoraire > 0 ? K.heuresCreneaux[solairesPiece.indexOf(solairesHoraire)] : null;

    // Murs au soleil : chaque isolation avec son écart équivalent, au prorata du linéaire.
    var murs = 0;
    (r.segments || [{ climat: climat, f: 1, uMur: r.u.mur }]).forEach(function (sg) {
      murs += sg.f * sg.uMur * r.smur * etdMur(sg.climat, supplement);
    });
    var toiture = r.surfaceToiture * r.u.toiture * etdToiture(climat, supplement);
    // Le plancher bas (sur sol ou local non chauffé) n'apporte pas de chaleur l'été.
    var ponts = (r.pontsThermiques.total - r.pontsThermiques.detail.plancherBas) * ecart;
    var ventilation = COEF_AIR * r.debit * ecart;

    var activite = D.find(D.ACTIVITES, piece.activite) || D.ACTIVITES[0];
    var defauts = defautsPiece(piece, r.surface, foyer);
    var occupantsAuto = estVide(piece.occupants);
    var equipementsAuto = estVide(piece.equipements);
    var occupants = occupantsAuto ? defauts.occupants : Math.max(num(piece.occupants), 0);
    var equipements = equipementsAuto ? defauts.equipements : Math.max(num(piece.equipements), 0);

    var apports = {
      solaires: solaires,
      vitrages: vitrages,
      murs: murs,
      toiture: toiture,
      pontsThermiques: ponts,
      ventilation: ventilation,
      occupants: occupants * activite.w,
      equipements: equipements,
      latentOccupants: occupants * activite.lat,
      latentAir: K.latentAir * r.debit * K.dwEte
    };
    var sensible = solaires + vitrages + murs + toiture + ponts + ventilation + apports.occupants + equipements;
    var latent = apports.latentOccupants + apports.latentAir;
    // Résultat corrigé : même bilan avec la pointe solaire horaire de la pièce (≤ la somme des pointes).
    var sensibleHoraire = sensible - solaires + solairesHoraire;
    return {
      apports: apports,
      sensible: sensible,
      latent: latent,
      nominale: puissanceNominale(sensible, latent) * majorationClim(climat),
      solairesHoraire: solairesHoraire,
      sensibleHoraire: sensibleHoraire,
      nominaleHoraire: puissanceNominale(sensibleHoraire, latent) * majorationClim(climat),
      occupants: occupants,
      occupantsAuto: occupantsAuto,
      equipements: equipements,
      equipementsAuto: equipementsAuto,
      pieceLegere: legere,
      solairesSimultanes: solairesSimultanes,
      // Pointe solaire horaire de la pièce : heure du maximum et soleil de la pièce à chaque créneau.
      creneauPiece: creneauPiece,
      solairesPieceCreneaux: solairesPiece,
      solairesCreneaux: solairesCreneaux,
      // Termes proportionnels à l'écart été (T ext - T int), pondérés à chaque créneau.
      transmission: vitrages + murs + toiture + ponts + ventilation
    };
  }

  // regimeEau (facultatif) : régime d'eau des radiateurs, id de D.REGIMES_EAU.
  // foyer (facultatif) : personnes du foyer, pour les occupants par défaut des pièces de vie.
  // Ponts thermiques pondérés par la part de linéaire de chaque isolation de murs.
  function pontsThermiquesMurs(piece, segments) {
    var res = null;
    segments.forEach(function (sg) {
      var pt = pontsThermiques(piece, sg.climat);
      if (!res) {
        res = { isolation: pt.isolation, longueurs: pt.longueurs, detail: {}, total: 0 };
        Object.keys(pt.detail).forEach(function (k) { res.detail[k] = 0; });
      } else if (pt.isolation !== res.isolation && sg.f > 0) {
        res.isolation = 'mixte';
      }
      Object.keys(pt.detail).forEach(function (k) { res.detail[k] += sg.f * pt.detail[k]; });
      res.total += sg.f * pt.total;
    });
    return res;
  }

  // hauteurRadiateur (facultatif) : hauteur souhaitée des radiateurs neufs (mm), vide = toutes.
  // ctx (facultatif) : données communes du chantier (contexteChantier) ; sinon, la pièce seule.
  function calculPiece(piece, climat, regimeEau, foyer, hauteurRadiateur, ctx) {
    ctx = ctx || contexteChantier(climat, [piece], 0, true);
    // Isolation des murs : celle du chantier, ou propre à la pièce (un ou plusieurs murs).
    var segments = segmentsMurs(piece, climat);
    segments.forEach(function (sg) { sg.uMur = uEnveloppe(sg.climat).mur; });
    var u = uEnveloppe(climat);
    u.mur = 0;
    segments.forEach(function (sg) { u.mur += sg.f * sg.uMur; });
    var s = surfacePiece(piece);
    var volume = volumePiece(piece);
    var mans = mansarde(piece);
    var sousToiture = piece.sousToiture !== 'non';
    var uToiture = sousToiture ? u.toiture : 0;
    var surPlancherBas = piece.surPlancherBas !== 'non';
    // Confort hiver de la pièce : sa saisie, sinon celle du chantier.
    var confortAuto = estVide(piece.tConfortHiver);
    var tConfort = confortAuto ? climat.tConfortHiver : piece.tConfortHiver;
    var sol = null;
    var uPlancher = 0;
    if (surPlancherBas) {
      sol = surTerrePlein(climat) ? solPiece(climat, surfacePiece(piece), lineairePiece(piece), tConfort, ctx.sol) : null;
      uPlancher = sol ? sol.u : u.plancher;
    }

    var surfaceVitree = 0;
    var surfacePortes = 0;
    var surfaceFenetresToit = 0;
    var deperditionsVitrages = 0;
    vitragesPiece(piece).forEach(function (v) {
      var surface = surfaceBaies(v);
      if (typeBaie(v) === 'porte') surfacePortes += surface; else surfaceVitree += surface;
      if (fenetreDeToit(v)) surfaceFenetresToit += surface;
      deperditionsVitrages += uVitrage(v, climat) * surface;
    });

    // Les baies verticales sont prises sur les murs, les fenêtres de toit sur la toiture.
    var lineaire = lineairePiece(piece);
    // Les portes d'entrée sont prises sur les murs comme les fenêtres.
    var smur = Math.max(lineaire * num(piece.hauteur) - (surfaceVitree + surfacePortes - surfaceFenetresToit), 0);
    // Mansarde : rampants, plafond plat et murets (jambettes) comptés avec la toiture.
    var surfaceToiture = Math.max((mans ? mans.rampants + mans.plafond + mans.murets : s) - surfaceFenetresToit, 0);
    var vent = ventilationPiece(piece, climat, ctx);
    var debit = vent.debit;
    var pt = pontsThermiquesMurs(piece, segments);
    // Murs sur local non chauffé (garage, cellier, comble…) : U du mur × surface × bu.
    var lnc = 0;
    var detailLnc = (piece.paroisLnc || []).map(function (pl) {
      var local = D.find(D.LOCAUX_NON_CHAUFFES, pl.local) || D.LOCAUX_NON_CHAUFFES[0];
      var surface = Math.max(num(pl.longueur), 0) * num(piece.hauteur);
      var h = u.mur * surface * local.b;
      lnc += h;
      return { local: local, surface: surface, h: h };
    });

    var deperditions = {
      murs: u.mur * smur,
      toiture: uToiture * surfaceToiture,
      plancher: uPlancher * s,
      vitrages: deperditionsVitrages,
      pontsThermiques: pt.total,
      localNonChauffe: lnc,
      air: COEF_AIR * debit
    };
    var G = deperditions.murs + deperditions.toiture + deperditions.plancher +
      deperditions.vitrages + deperditions.pontsThermiques + deperditions.localNonChauffe + deperditions.air;
    var deltaHiver = num(tConfort) - num(climat.tBaseHiver);
    var chauffageBase = Math.max(G * deltaHiver, 0);
    // Surpuissance de relance (% de la puissance de base), après abaissement de nuit ou absence.
    var surpuissance = Math.max(num(climat.surpuissance), 0);
    var chauffage = chauffageBase * (1 + surpuissance / 100);

    var clim = climatisationPiece(piece, climat, foyer || D.CLIM.foyerDefaut, {
      u: { mur: u.mur, toiture: uToiture }, smur: smur, surface: s, surfaceToiture: surfaceToiture,
      debit: vent.debitEte, pontsThermiques: pt, segments: segments
    });

    var plancherCh = null;
    if (piece.emetteur === 'plancher') {
      var limite = D.MOTIF_PIECE_HUMIDE.test(String(piece.nom || '')) && !/cuisine/i.test(String(piece.nom || ''))
        ? D.PLANCHER_CHAUFFANT.limiteHumide : D.PLANCHER_CHAUFFANT.limite;
      var wm2 = s > 0 ? chauffage / s : 0;
      plancherCh = { wm2: wm2, limite: limite, suffisant: wm2 <= limite };
    }
    // Radiateurs : puissances catalogue (ΔT50) ramenées au régime d'eau de l'installation.
    var facteur = facteurRegime(regimeEau, tConfort);
    // Plusieurs radiateurs dans la pièce : leurs puissances s'additionnent.
    var detailRadiateurs = [];
    var existant = null;
    radiateursPiece(piece).forEach(function (rad, k) {
      var p = radiateurExistant(rad);
      if (p === null) return;
      existant = (existant || 0) + p;
      detailRadiateurs.push({ index: k, puissanceCatalogue: p, puissance: p * facteur });
    });
    var radiateur = null;
    if (existant !== null) {
      var puissance = existant * facteur;
      var suffisant = chauffage > 0 ? puissance >= SEUIL_RADIATEUR_SUFFISANT * chauffage : true;
      radiateur = {
        puissance: puissance,
        puissanceCatalogue: existant,
        detail: detailRadiateurs,
        suffisant: suffisant,
        manque: suffisant ? 0 : chauffage - puissance
      };
    }

    return {
      surface: s,
      volume: volume,
      surfaceVitree: surfaceVitree,
      surfacePortes: surfacePortes,
      surfaceToiture: surfaceToiture,
      mansarde: mans,
      surfaceFenetresToit: surfaceFenetresToit,
      smur: smur,
      lineaire: lineaire,
      lineaireAuto: estVide(piece.lineaire) && !estVide(piece.mursExposes),
      u: { mur: u.mur, toiture: uToiture, plancher: uPlancher },
      debit: debit,
      debitAuto: estVide(piece.debit),
      debitEstime: vent.vmechAuto,
      ventilation: vent,
      sol: sol,
      paroisLnc: detailLnc,
      deperditions: deperditions,
      pontsThermiques: pt,
      G: G,
      tConfortHiver: num(tConfort),
      tConfortAuto: confortAuto,
      isolationMursPerso: !segments[0].chantier || segments.length > 1,
      mursIsolation: segments.map(function (sg) {
        return { longueur: sg.longueur, f: sg.f, u: sg.uMur, chantier: sg.chantier, isolantMur: sg.climat.isolantMur, position: sg.climat.positionIsolantMur };
      }),
      chauffageBase: chauffageBase,
      surpuissance: surpuissance,
      chauffage: chauffage,
      apports: clim.apports,
      clim: clim,
      // Puissance frigorifique nominale de la pièce (choix du split).
      climatisation: clim.nominale,
      palierSplit: palier(clim.nominale / 1000, D.PALIERS_SPLIT),
      // Corrigé : pointe solaire horaire de la pièce (orientations multiples non simultanées).
      climatisationHoraire: clim.nominaleHoraire,
      palierSplitHoraire: palier(clim.nominaleHoraire / 1000, D.PALIERS_SPLIT),
      facteurRegime: facteur,
      // Palier catalogue (ΔT50) dont la puissance au régime d'eau couvre le besoin.
      // Zone en plancher chauffant : pas de radiateur ; puissance surfacique à comparer au maximum.
      plancherChauffant: plancherCh,
      radiateurNeuf: plancherCh ? { valeur: null, depasse: false, plancher: true }
        : facteur > 0 ? radiateurNeuf(chauffage / facteur, hauteurRadiateur) : { valeur: null, depasse: chauffage > 0 },
      radiateurExistant: radiateur
    };
  }

  // Type d'installation : 'air_eau' (défaut, relevés antérieurs) ou 'air_air'.
  function systemeChantier(chantier) {
    return chantier && chantier.systeme === 'air_air' ? 'air_air' : 'air_eau';
  }

  // Maintien en température du ballon tampon / de découplage (option, air/eau) : la PAC compense
  // ses pertes statiques (classe C ErP, ramenées à l'écart entre l'eau de départ et une ambiance
  // à 20 °C) ; pas de réchauffage complet du volume. null si l'option est inactive.
  function besoinBallon(chantier) {
    var ins = chantier.installation || {};
    if (systemeChantier(chantier) === 'air_air' || ins.ballonTampon !== 'oui' || ins.rechauffageBallon !== 'oui') return null;
    var volume = Math.max(num(ins.volumeTampon), 0);
    if (!(volume > 0)) return null;
    var B = D.BALLON;
    var regime = D.find(D.REGIMES_EAU, ins.regimeEau);
    var depart = regime ? regime.depart : 55;
    var pertes = (16.66 + 8.33 * Math.pow(volume, 0.4)) * Math.max(depart - B.ambiance, 0) / B.ecartErp;
    return { volume: volume, depart: depart, pertes: pertes, total: pertes };
  }

  // Méthode rapide de climatisation, pour comparaison avec le bilan détaillé : volume × coefficient
  // (W/m³), coefficient choisi d'après G (ou saisi dans « Coefficient méthode rapide »).
  function climRapide(climat, volume, coefficientG, surface) {
    var classe = D.CLIM_RAPIDE.filter(function (c) { return coefficientG <= c.gMax; })[0] || D.CLIM_RAPIDE[D.CLIM_RAPIDE.length - 1];
    var auto = estVide(climat.coefClimRapide) || !(num(climat.coefClimRapide) > 0);
    var coef = auto ? classe.coef : num(climat.coefClimRapide);
    var puissance = Math.max(volume, 0) * coef;
    return {
      coef: coef, auto: auto, classe: classe, volume: volume, puissance: puissance,
      wm2: surface > 0 ? puissance / surface : 0, palier: palier(puissance / 1000, D.PALIERS_PAC)
    };
  }

  // Zones de chauffage (air/eau) : au moins une, en radiateurs par défaut.
  function zonesChantier(chantier) {
    var z = chantier.installation && Array.isArray(chantier.installation.zones) ? chantier.installation.zones : [];
    return z.length ? z : [{ uid: '', nom: '', emetteur: 'radiateurs' }];
  }

  // Zone d'une pièce : celle choisie si elle existe, sinon la première.
  function zoneDePiece(piece, zones) {
    for (var k = 0; k < zones.length; k++) if (zones[k].uid && zones[k].uid === piece.zone) return zones[k];
    return zones[0];
  }

  // Unités extérieures déclarées dans l'installation, prises en compte à partir de deux.
  function unitesChantier(chantier) {
    var u = chantier.installation && Array.isArray(chantier.installation.unites) ? chantier.installation.unites : [];
    return u.length >= 2 ? u : [];
  }

  // Unité d'une pièce : celle choisie si elle existe, sinon la première.
  function uniteDePiece(piece, unites) {
    for (var k = 0; k < unites.length; k++) if (unites[k].uid === piece.unite) return piece.unite;
    return unites.length ? unites[0].uid : null;
  }

  // Climatisation simultanée d'un ensemble de pièces (groupe extérieur) : maximum sur les créneaux
  // horaires (soleil des pièces + écart extérieur de l'heure), sans dépasser la somme des pointes,
  // au moins la plus grosse pièce (pièce par pièce : les niveaux du mode global ne sont pas des unités).
  function bilanClim(pieces, foyerN, climat, global) {
    var K = D.CLIM;
    var sommePieces = 0;
    var sommeSensible = 0;
    var piecesMax = 0;
    var equipements = 0;
    var transmission = 0;
    var latentAir = 0;
    var occupants = 0;
    var occupantsMax = 0;
    var occupantsSensible = 0;
    var occupantsLatent = 0;
    var solaires = rayonnementCreneaux(null);
    pieces.forEach(function (r) {
      var c = r.clim;
      sommePieces += c.nominale;
      sommeSensible += c.sensible;
      piecesMax = Math.max(piecesMax, c.nominale);
      equipements += c.apports.equipements;
      transmission += c.transmission;
      latentAir += c.apports.latentAir;
      occupants += c.occupants;
      occupantsMax = Math.max(occupantsMax, c.occupants);
      occupantsSensible += c.apports.occupants;
      occupantsLatent += c.apports.latentOccupants;
      c.solairesCreneaux.forEach(function (q, j) { solaires[j] += q; });
    });
    // Occupants simultanés plafonnés au foyer (ou à la pièce la plus occupée).
    var plafond = Math.max(foyerN, occupantsMax);
    var part = occupants > plafond ? plafond / occupants : 1;
    var sensible = 0;
    var creneau = 0;
    var parCreneau = solaires.map(function (q, j) {
      var sj = equipements + part * occupantsSensible + K.partEcartCreneaux[j] * transmission + q;
      if (sj > sensible) { sensible = sj; creneau = j; }
      return sj;
    });
    sensible = Math.min(sensible, sommeSensible);
    var latent = latentAir + part * occupantsLatent;
    var climatisation = pieces.length
      ? Math.max(puissanceNominale(sensible, latent) * majorationClim(climat), global ? 0 : piecesMax)
      : 0;
    return {
      climatisation: climatisation, sensible: sensible, latent: latent, sommePieces: sommePieces,
      creneau: K.heuresCreneaux[creneau], parCreneau: parCreneau
    };
  }

  function calculChantier(chantier) {
    var airAir = systemeChantier(chantier) === 'air_air';
    // Air/air : pas de circuit d'eau, les radiateurs relevés sont ignorés.
    var regimeEau = !airAir && chantier.installation ? chantier.installation.regimeEau : undefined;
    var foyer = foyerChantier(chantier);
    var global = chantier.mode === 'global';
    // Pièces calculées : celles du relevé, ou les niveaux virtuels du mode global.
    var sources = global ? piecesGlobales(chantier.global, foyer.n) : (chantier.pieces || []);
    if (airAir) sources = sources.map(function (p) { return Object.assign({}, p, { radiateur: null, radiateurs: [] }); });
    // Air/eau : émetteur de la zone de chaque pièce ; plancher chauffant : radiateurs relevés ignorés.
    var zones = airAir || global ? [] : zonesChantier(chantier);
    if (zones.length) {
      sources = sources.map(function (p) {
        var z = zoneDePiece(p, zones);
        return z.emetteur === 'plancher' ? Object.assign({}, p, { radiateur: null, radiateurs: [], emetteur: 'plancher' }) : p;
      });
    }
    var hauteurRadiateur = chantier.installation ? chantier.installation.hauteurRadiateur : '';
    var ctx = contexteChantier(chantier.climat || {}, sources, global ? Math.max(num((chantier.global || {}).surface), 0) : 0);
    var pieces = sources.map(function (p) { return calculPiece(p, chantier.climat, regimeEau, foyer.n, hauteurRadiateur, ctx); });
    var chauffage = 0;
    var deperditionsTotales = 0;
    var volume = 0;
    pieces.forEach(function (r) {
      chauffage += r.chauffage;
      deperditionsTotales += r.G;
      volume += r.volume;
    });
    var bilan = bilanClim(pieces, foyer.n, chantier.climat || {}, global);
    var ballon = besoinBallon(chantier);
    // Plusieurs unités extérieures : chaque pièce est raccordée à l'une d'elles (la première par défaut).
    var unites = global ? [] : unitesChantier(chantier).map(function (u, k, liste) {
      var indices = [];
      sources.forEach(function (p, i) { if (uniteDePiece(p, liste) === u.uid) indices.push(i); });
      var sel = indices.map(function (i) { return pieces[i]; });
      var ch = sel.reduce(function (t, r) { return t + r.chauffage; }, 0);
      var b = bilanClim(sel, foyer.n, chantier.climat || {}, false);
      return {
        uid: u.uid, nom: u.nom || 'Unité ' + (k + 1), indices: indices,
        chauffage: ch, climatisation: b.climatisation, climSommePieces: b.sommePieces, climCreneau: b.creneau,
        palierChauffage: palier(ch / 1000, D.PALIERS_PAC), palierClimatisation: palier(b.climatisation / 1000, D.PALIERS_PAC)
      };
    });
    return {
      mode: global ? 'global' : 'pieces',
      ventilation: ctx,
      systeme: airAir ? 'air_air' : 'air_eau',
      sources: sources,
      pieces: pieces,
      chauffage: chauffage,
      // Bilan global : déperditions GV (W/K, air compris), volume chauffé (m³) et coefficient
      // volumique G = GV / V (W/m³.K), tel que P = G × V × ΔT (avant surpuissance de relance).
      deperditionsTotales: deperditionsTotales,
      volume: volume,
      coefficientG: volume > 0 ? deperditionsTotales / volume : 0,
      // Puissance frigorifique nominale simultanée (groupe extérieur, PAC air/air, gainable).
      climatisation: bilan.climatisation,
      climSensible: bilan.sensible,
      climLatent: bilan.latent,
      climCreneau: bilan.creneau,
      climParCreneau: bilan.parCreneau,
      climMajoration: majorationClim(chantier.climat || {}),
      // Méthode rapide (volume × W/m³), affichée pour comparaison seulement.
      climRapide: climRapide(chantier.climat || {}, volume, volume > 0 ? deperditionsTotales / volume : 0,
        pieces.reduce(function (t, r) { return t + r.surface; }, 0)),
      // Somme des puissances des pièces (unités intérieures) : non simultanée, indicative.
      climSommePieces: bilan.sommePieces,
      // Unités extérieures (au moins deux déclarées) : bilan de chacune ; vide sinon.
      unites: unites,
      // Zones de chauffage (air/eau) : émetteur, pièces et besoin de chacune.
      zones: zones.map(function (z, k) {
        var indices = [];
        sources.forEach(function (p, i) { if (zoneDePiece(p, zones) === z) indices.push(i); });
        return { uid: z.uid, nom: z.nom || 'Zone ' + (k + 1), emetteur: z.emetteur === 'plancher' ? 'plancher' : 'radiateurs', indices: indices,
          chauffage: indices.reduce(function (t, i) { return t + pieces[i].chauffage; }, 0),
          surface: indices.reduce(function (t, i) { return t + pieces[i].surface; }, 0) };
      }),
      foyer: foyer,
      // Option : maintien en température du ballon de découplage, ajouté au besoin de la PAC (pas aux pièces).
      ballon: ballon,
      chauffagePac: chauffage + (ballon ? ballon.total : 0),
      palierChauffage: palier((chauffage + (ballon ? ballon.total : 0)) / 1000, D.PALIERS_PAC),
      palierClimatisation: palier(bilan.climatisation / 1000, D.PALIERS_PAC),
      anah: categorieAnah(chantier.prime)
    };
  }

  // Seuils [bleu, jaune, violet] pour n personnes, avec extrapolation au-delà de 5.
  function seuilsAnah(personnes, zone) {
    var table = D.ANAH[zone] || D.ANAH.hors_idf;
    var n = Math.floor(personnes);
    if (n < 1) return null;
    if (n <= 5) return table.seuils[n - 1].slice();
    return table.seuils[4].map(function (s, i) { return s + (n - 5) * table.parPersonne[i]; });
  }

  function categorieAnah(prime) {
    if (!prime || estVide(prime.personnes) || estVide(prime.rfr) || !personnesFoyer(prime)) return null;
    var seuils = seuilsAnah(num(prime.personnes), prime.zone);
    if (!seuils) return null;
    var rfr = num(prime.rfr);
    var index = 3;
    for (var i = 0; i < 3; i++) {
      if (rfr <= seuils[i]) { index = i; break; }
    }
    return { categorie: D.CATEGORIES_ANAH[index], seuils: seuils, rfr: rfr };
  }

  var api = {
    num: num,
    estVide: estVide,
    rIsolant: rIsolant,
    uParoi: uParoi,
    uEnveloppe: uEnveloppe,
    temperatureBase: temperatureBase,
    temperatureMoyenne: temperatureMoyenne,
    uEquivalentSol: uEquivalentSol,
    contexteChantier: contexteChantier,
    ventilationPiece: ventilationPiece,
    personnesFoyer: personnesFoyer,
    segmentsMurs: segmentsMurs,
    mursIsolationPiece: mursIsolationPiece,
    epaisseurMur: epaisseurMur,
    rMur: rMur,
    rRevetement: rRevetement,
    rLameAir: rLameAir,
    contreCloison: contreCloison,
    plancherBas: plancherBas,
    uVitrage: uVitrage,
    typeBaie: typeBaie,
    nombreBaies: nombreBaies,
    surfaceBaies: surfaceBaies,
    fenetre: fenetre,
    palier: palier,
    radiateurExistant: radiateurExistant,
    radiateurNeuf: radiateurNeuf,
    wParMetreCatalogue: wParMetreCatalogue,
    radiateursPiece: radiateursPiece,
    facteurRegime: facteurRegime,
    isolationMur: isolationMur,
    pontsThermiques: pontsThermiques,
    rayonnement: rayonnement,
    rayonnementPiece: rayonnementPiece,
    rayonnementCreneaux: rayonnementCreneaux,
    majorationClim: majorationClim,
    etdMur: etdMur,
    etdToiture: etdToiture,
    typesPiece: typesPiece,
    defautsPiece: defautsPiece,
    foyerChantier: foyerChantier,
    niveauxGlobal: niveauxGlobal,
    perimetreGlobal: perimetreGlobal,
    piecesGlobales: piecesGlobales,
    puissanceNominale: puissanceNominale,
    surfacePiece: surfacePiece,
    mansarde: mansarde,
    volumePiece: volumePiece,
    lineaireMurs: lineaireMurs,
    lineairePiece: lineairePiece,
    vitragesPiece: vitragesPiece,
    calculPiece: calculPiece,
    calculChantier: calculChantier,
    uniteDePiece: uniteDePiece,
    besoinBallon: besoinBallon,
    baieOmbragee: baieOmbragee,
    climRapide: climRapide,
    zoneDePiece: zoneDePiece,
    systemeChantier: systemeChantier,
    seuilsAnah: seuilsAnah,
    categorieAnah: categorieAnah
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.Calc = api;
})(this);
