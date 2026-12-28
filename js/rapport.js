/*
 * Génération du rapport PDF (jsPDF + autotable, intégrés dans vendor/ pour fonctionner hors ligne).
 */
(function (root) {
  'use strict';

  var D = root.Data;
  var C = root.Calc;
  var F = root.Fmt;

  var MARGE = 14; // mm
  var BAS = 16; // réserve pour le pied de page (mm)
  var BLEU = [15, 95, 140];
  var TEXTE = [23, 32, 42];
  var GRIS = [93, 107, 122];
  var FILET = [221, 226, 232];
  var CHAUD = [194, 65, 12];
  var FROID = [3, 105, 161];
  var COULEURS_ANAH = { bleu: [29, 78, 216], jaune: [161, 98, 7], violet: [126, 34, 206], rose: [190, 24, 93] };

  // Caractères de Windows-1252 au-delà de Latin-1, acceptés par les polices standard du PDF.
  var CP1252 = '\u20ac\u201a\u0192\u201e\u2026\u2020\u2021\u02c6\u2030\u0160\u2039\u0152\u017d' +
    '\u2018\u2019\u201c\u201d\u2022\u2013\u2014\u02dc\u2122\u0161\u203a\u0153\u017e\u0178';

  // Symboles du logiciel sans équivalent Windows-1252.
  var SYMBOLES = {
    '\u2194': '<->', '\u2192': '->', '\u2264': '<=', '\u2265': '>=', '\u2248': 'env.',
    '\u0394': 'Delta ', '\u03bb': 'lambda', '\u2212': '-'
  };

  // Lettres hors Windows-1252 courantes dans les noms propres.
  var TRANSLITTERATION = {
    '\u0142': 'l', '\u0141': 'L', '\u0131': 'i', '\u0111': 'd', '\u0110': 'D', '\u00df': 'ss'
  };

  // Remplace un caractère hors Windows-1252 : symbole, translittération, lettre sans accent, sinon « ? ».
  function remplacer(ch) {
    if (CP1252.indexOf(ch) >= 0) return ch;
    if (SYMBOLES[ch]) return SYMBOLES[ch];
    if (TRANSLITTERATION[ch]) return TRANSLITTERATION[ch];
    var base = ch.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
    return /^[ -\u00ff]+$/.test(base) ? base : '?';
  }

  // Les polices standard du PDF ne couvrent que Windows-1252 : on adapte le texte.
  function t(s) {
    return String(s == null ? '' : s).normalize('NFC')
      .replace(/[\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufe00-\ufe0f\ufeff]/g, '') // caractères invisibles (copier-coller)
      .replace(/[\u00a0\u2009\u202f]/g, ' ')
      .replace(/[\ud800-\udbff][\udc00-\udfff]/g, '') // emoji : sans équivalent dans les polices du PDF
      .replace(/[^\u0000-\u00ff]/g, remplacer);
  }

  function nomFichier(state) {
    var LIGATURES = { '\u0153': 'oe', '\u0152': 'OE', '\u00e6': 'ae', '\u00c6': 'AE' };
    var client = (F.nomClient(state.client) || '')
      .replace(/[\u0153\u0152\u00e6\u00c6\u0142\u0141\u0131\u0111\u0110\u00df]/g, function (ch) {
        return LIGATURES[ch] || TRANSLITTERATION[ch];
      })
      .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
      .replace(/[^A-Za-z0-9]+/g, '_').replace(/^_+|_+$/g, '');
    return ['Releve', client || 'client', state.client.date].filter(Boolean).join('_');
  }

  // Versions du compte rendu : « client » (résultats, sans le détail des calculs) ou « interne » (complet).
  var VERSIONS = {
    client: { suffixe: 'client', libelle: 'PDF client' },
    interne: { suffixe: 'detail', libelle: 'PDF détaillé (interne)' }
  };

  function sommeListe(liste, f) {
    var t = 0;
    liste.forEach(function (x) { t += f(x); });
    return t;
  }

  function couleurTexte(doc, rgb) { doc.setTextColor(rgb[0], rgb[1], rgb[2]); }
  function couleurTrait(doc, rgb) { doc.setDrawColor(rgb[0], rgb[1], rgb[2]); }

  function police(doc, taille, gras, rgb) {
    doc.setFont('helvetica', gras ? 'bold' : 'normal');
    doc.setFontSize(taille);
    couleurTexte(doc, rgb || TEXTE);
  }

  function valeur(v) {
    return v === '' || v == null ? '—' : v;
  }

  function construire(state, ent, logo, version, images) {
    var interne = version !== 'client';
    var doc = new root.jspdf.jsPDF({ unit: 'mm', format: 'a4' });
    var LARG = doc.internal.pageSize.getWidth();
    var HAUT = doc.internal.pageSize.getHeight();
    var UTILE = LARG - 2 * MARGE;
    var res = C.calculChantier(state);
    var c = state.client;
    var k = state.climat;
    var ins = state.installation;
    var airAir = res.systeme === 'air_air';
    // Zones de chauffage : émetteur de chacune (et son besoin s'il y en a plusieurs).
    var texteEmetteurs = res.zones.map(function (z) {
      return (res.zones.length > 1 ? z.nom + ' : ' : '') + (z.emetteur === 'plancher' ? 'plancher chauffant' : 'radiateurs') +
        ' – ' + F.nf(z.surface, 1) + ' m²' + (res.zones.length > 1 ? ', ' + F.kW(z.chauffage) : '');
    }).join('\n');
    var y = MARGE;

    function page() { return doc.getCurrentPageInfo().pageNumber; }

    function sautSiBesoin(hauteur) {
      if (y + hauteur > HAUT - BAS) {
        doc.addPage();
        y = MARGE;
      }
    }

    function stylesTableau(largeurLibelle) {
      return {
        theme: 'plain',
        margin: { left: MARGE, right: MARGE, top: MARGE, bottom: BAS },
        styles: {
          font: 'helvetica', fontSize: 8.5, textColor: TEXTE, overflow: 'linebreak',
          cellPadding: { top: 1.1, bottom: 1.1, left: 1.5, right: 1.5 },
          lineColor: FILET, lineWidth: { bottom: 0.2 }
        },
        columnStyles: { 0: { fontStyle: 'bold', textColor: [60, 70, 80], cellWidth: largeurLibelle } }
      };
    }

    // Tableau libellé / valeur, avec un titre au-dessus. Retourne { fin, page }.
    function tableauKV(titre, lignes, x, debut, largeur) {
      police(doc, 10.5, true, BLEU);
      doc.text(t(titre), x, debut + 4);
      var opts = stylesTableau(largeur * 0.4);
      opts.startY = debut + 6;
      opts.tableWidth = largeur;
      opts.margin.left = x;
      opts.margin.right = LARG - x - largeur;
      opts.body = lignes.map(function (l) { return [t(l[0]), t(valeur(l[1]))]; });
      doc.autoTable(opts);
      return { fin: doc.lastAutoTable.finalY, page: page() };
    }

    // Deux tableaux côte à côte, démarrant à la même hauteur.
    function paire(gauche, droite) {
      sautSiBesoin(75);
      var demi = (UTILE - 6) / 2;
      var depart = page();
      var a = tableauKV(gauche[0], gauche[1], MARGE, y, demi);
      doc.setPage(depart);
      var b = tableauKV(droite[0], droite[1], MARGE + demi + 6, y, demi);
      var fin = a.page > b.page ? a : b.page > a.page ? b : { fin: Math.max(a.fin, b.fin), page: a.page };
      doc.setPage(fin.page);
      y = fin.fin + 6;
    }

    /* --- En-tête entreprise --- */
    var hauteurEntete = 0;
    var largeurGauche = UTILE * 0.55;
    if (logo) {
      var lh = 28;
      var lw = lh * logo.w / logo.h;
      if (lw > 110) { lw = 110; lh = lw * logo.h / logo.w; }
      doc.addImage(logo.dataUrl, /^data:image\/png/.test(logo.dataUrl) ? 'PNG' : 'JPEG', MARGE, y, lw, lh);
      hauteurEntete = lh;
      largeurGauche = lw;
    } else {
      police(doc, 16, true, BLEU);
      doc.text(t(ent.nom), MARGE, y + 6);
      police(doc, 8.5, false, GRIS);
      var activite = doc.splitTextToSize(t(ent.activite), UTILE * 0.55);
      doc.text(activite, MARGE, y + 11);
      hauteurEntete = 9 + activite.length * 3.8;
    }
    // Coordonnées alignées à droite, coupées pour ne jamais chevaucher le logo.
    police(doc, 8.5, false, GRIS);
    var largeurDroite = Math.max(UTILE - largeurGauche - 6, 40);
    var coordonnees = [];
    [ent.adresse, ent.telephone, ent.email, ent.siret ? 'SIRET ' + ent.siret : ''].filter(Boolean).forEach(function (l) {
      coordonnees = coordonnees.concat(doc.splitTextToSize(t(l), largeurDroite));
    });
    coordonnees.forEach(function (l, i) {
      doc.text(l, LARG - MARGE, y + 4 + i * 4, { align: 'right' });
    });
    y += Math.max(hauteurEntete, coordonnees.length * 4 + 2) + 4;

    /* --- Titre --- */
    couleurTrait(doc, BLEU);
    doc.setLineWidth(0.6);
    doc.line(MARGE, y, LARG - MARGE, y);
    y += 7;
    police(doc, 15, true, BLEU);
    doc.text(t((interne ? 'Relevé technique' : 'Étude de dimensionnement') + (airAir ? ' – PAC air/air / Climatisation' : ' – PAC air/eau')), MARGE, y);
    y += 6;
    police(doc, 9.5, false, TEXTE);
    var sousTitre = [
      F.nomClient(c) || 'Client non renseigné',
      c.date ? 'relevé du ' + F.dateFr(c.date) : '',
      ent.technicien ? 'technicien : ' + ent.technicien : ''
    ].filter(Boolean).join(' · ');
    doc.text(doc.splitTextToSize(t(sousTitre), UTILE), MARGE, y);
    y += 7;

    /* --- Synthèse --- */
    var cartes = [
      { titre: res.ballon ? 'Chauffage (pièces + ballon)' : 'Besoin de chauffage', valeur: F.kW(res.chauffagePac),
        detail: 'Palier PAC : ' + F.textePalierPac(res.palierChauffage) + (res.ballon ? ' · dont ballon ' + F.kW(res.ballon.total) : ''), rgb: CHAUD },
      { titre: 'Coefficient G estimé', valeur: F.nf(res.coefficientG, 2) + ' W/m³.K',
        detail: 'GV ' + F.nf(res.deperditionsTotales) + ' W/K · ' + F.nf(res.volume) + ' m³', rgb: BLEU },
      { titre: 'Besoin de climatisation', valeur: F.kW(res.climatisation),
        detail: res.unites.length ? res.unites.length + ' unités extérieures (voir tableau)' : 'Palier clim : ' + F.textePalierPac(res.palierClimatisation), rgb: FROID }
    ].filter(function (ca) { return interne || ca.rgb !== BLEU; });
    if (res.anah) {
      cartes.push({ titre: 'Catégorie Anah', valeur: res.anah.categorie.label, detail: res.anah.categorie.detail, rgb: COULEURS_ANAH[res.anah.categorie.id] });
    }
    var ecart = 4;
    var lc = (UTILE - ecart * (cartes.length - 1)) / cartes.length;
    cartes.forEach(function (ca, i) {
      var x = MARGE + i * (lc + ecart);
      couleurTrait(doc, ca.rgb);
      doc.setLineWidth(0.5);
      doc.roundedRect(x, y, lc, 20, 2, 2, 'S');
      police(doc, 8, false, GRIS);
      doc.text(t(ca.titre), x + 3, y + 5);
      police(doc, cartes.length > 3 ? 13 : 15, true, ca.rgb);
      doc.text(t(ca.valeur), x + 3, y + 12);
      police(doc, 8.5, false, TEXTE);
      doc.text(t(ca.detail), x + 3, y + 17);
    });
    y += 26;

    /* --- Informations générales --- */
    var u = C.uEnveloppe(k);
    paire(
      ['Client', [
        ['Nom', F.nomClient(c)], ['Adresse', F.adresseClient(c)], ['Téléphone', c.telephone], ['Email', c.email],
        ['Année de construction', c.annee], ['Chauffage actuel', c.generation ? F.libelle(D.GENERATIONS, c.generation) : '']
      ]],
      ['Prime Anah / MaPrimeRénov\'', [
        ['Personnes au foyer', state.prime.personnes],
        ['Revenu fiscal de réf.', C.estVide(state.prime.rfr) ? '' : F.euros(C.num(state.prime.rfr))],
        ['Zone', state.prime.zone === 'idf' ? 'Île-de-France' : 'Hors Île-de-France'],
        ['Catégorie', res.anah ? res.anah.categorie.label + ' – ' + res.anah.categorie.detail : '']
      ]]
    );
    if (!interne) {
      // Version client : logement et installation prévue, sans l'enveloppe ni les cotes de chantier.
      paire(
        ['Votre logement', [
          ['Localisation', F.texteLocalisation(k)],
          ['Température extérieure de base', k.tBaseHiver + ' °C'],
          ['Confort hiver / été', k.tConfortHiver + ' °C / ' + k.tConfortEte + ' °C'],
          ['Surface chauffée', F.nf(sommeListe(res.pieces, function (r) { return r.surface; }), 1) + ' m²'],
          ['Volume chauffé', F.nf(res.volume) + ' m³']
        ]],
        ['Installation prévue', [
          ['Type d\'installation', F.libelle(D.SYSTEMES, res.systeme)],
          ['Sortie d\'eau PAC', ins.regimeEau ? F.libelle(D.REGIMES_EAU, ins.regimeEau) : ''],
          ['Émetteurs', texteEmetteurs],
          ['ECS', F.texteEcs(ins)],
          ['Ballon tampon', F.texteOuiNon(ins.ballonTampon) + (ins.ballonTampon === 'oui' && ins.volumeTampon ? ' – ' + ins.volumeTampon + ' L' : '') +
          (res.ballon ? ' – maintien en température ' + F.kW(res.ballon.total) + ' (pertes, eau à ' + res.ballon.depart + ' °C)' : '')],
          ['Électricité', ins.electrique === 'mono' ? 'Monophasé' : ins.electrique === 'tri' ? 'Triphasé' : ''],
          ['Régulation connectée', F.texteOuiNon(ins.regulation)]
        ].filter(function (l) { return !(airAir && /^(Ballon tampon|ECS|Sortie d|Émetteurs)/.test(l[0])) && !(l[0] === 'Émetteurs' && !l[1]); })]
      );
    } else paire(
      ['Climat / enveloppe', [
        ['Localisation', F.texteLocalisation(k)],
        ['Base hiver / été', k.tBaseHiver + ' °C / ' + k.tBaseEte + ' °C'],
        ['Confort hiver / été', k.tConfortHiver + ' °C / ' + k.tConfortEte + ' °C'],
        ['Surpuissance de relance', (C.estVide(k.surpuissance) ? '0' : k.surpuissance) + ' %'],
        ['Majoration clim', (C.estVide(k.majorationClim) ? '0' : k.majorationClim) + ' %'],
        ['Clim méthode rapide (comparaison)', res.climRapide && res.climRapide.puissance > 0
          ? F.kW(res.climRapide.puissance) + ' (' + F.nf(res.climRapide.coef) + ' W/m³ × ' + F.nf(res.climRapide.volume) + ' m³' +
            (res.climRapide.auto ? ', ' + res.climRapide.classe.label : '') + ') – bilan détaillé : ' + F.kW(res.climatisation) : ''],
        ['Murs', F.libelle(D.MURS, k.murType) + (C.epaisseurMur(k) !== null ? ' ' + F.nf(C.epaisseurMur(k), 1) + ' cm' : '') +
          (k.revetementMur && k.revetementMur !== 'aucun' ? ', ' + F.texteRevetement(k) : '') +
          ' + ' + F.isolantTexte(k.isolantMur) + ' (U ' + F.nf(u.mur, 2) + ')' +
          ' – ponts thermiques : ' + F.LIBELLES_ISOLATION[C.isolationMur(k)]],
        ['Plancher bas', (function () {
          var pb = C.plancherBas(k);
          return 'Dalle ' + pb.dalle.label.toLowerCase() + ' – ' + pb.local.label +
            (pb.local.id !== 'cave_chauffee' ? ' + ' + F.isolantTexte(k.isolantPlancher) : '') + ' (U ' + F.nf(u.plancher, 2) + ')';
        })()],
        ['Planchers entre étages', F.libelle(D.PLANCHERS_ETAGE, k.plancherEtage || 'lourd')],
        ['Fenêtres du logement', F.texteFenetre({}, k)],
        ['Toiture', F.libelle(D.TOITURES, k.toitureType) + (k.toitureType !== 'aucune' ? ' + ' + F.isolantTexte(k.isolantToiture) : '') + ' (U ' + F.nf(u.toiture, 2) + ')'],
        ['Ventilation', F.libelle(D.VENTILATIONS, k.ventilation) +
          (k.ventilation === 'double_flux' ? ' (rendement ' + (C.estVide(k.rendementDF) ? '80' : k.rendementDF) + ' %)' : '') +
          (res.ventilation.vex > 0 ? ' – débit extrait ' + F.nf(res.ventilation.vex) + ' m³/h' + (res.ventilation.vexAuto ? ' (F' + res.ventilation.piecesPrincipales + ', arrêté 1982)' : '') : '')],
        ['Étanchéité / exposition', (C.num(k.n50) > 0 ? 'n50 mesuré ' + k.n50 + ' vol/h' : F.libelle(D.ETANCHEITES, k.etancheite || 'moyenne')) +
          ' – ' + F.libelle(D.EXPOSITIONS, k.exposition || 'modere')]
      ]],
      ['Installation', [
        ['Type d\'installation', F.libelle(D.SYSTEMES, res.systeme)],
        ['Ballon tampon', F.texteOuiNon(ins.ballonTampon) + (ins.ballonTampon === 'oui' && ins.volumeTampon ? ' – ' + ins.volumeTampon + ' L' : '') +
          (res.ballon ? ' – maintien en température ' + F.kW(res.ballon.total) + ' (pertes, eau à ' + res.ballon.depart + ' °C)' : '')],
        ['ECS', F.texteEcs(ins)],
        ['Électricité', ins.electrique === 'mono' ? 'Monophasé' : ins.electrique === 'tri' ? 'Triphasé' : ''],
        ['Régulation connectée', F.texteOuiNon(ins.regulation)],
        ['Mini tableau dédié', F.texteOuiNon(ins.miniTableau)],
        ['Distance UI ↔ UE', F.avecUnite(ins.distUiUe, 'm')],
        ['Distance UE ↔ tableau', F.avecUnite(ins.distUeTableau, 'm')],
        ['Distance UI ↔ tableau', F.avecUnite(ins.distUiTableau, 'm')],
        ['Tableau principal ↔ sous-tableau', F.avecUnite(ins.distTableauSousTableau, 'm')],
        ['Condensats à proximité', F.texteOuiNon(ins.condensats)],
        ['Sortie d\'eau PAC', ins.regimeEau ? F.libelle(D.REGIMES_EAU, ins.regimeEau) : ''],
        ['Émetteurs', texteEmetteurs],
        ['Hauteur radiateurs neufs', C.estVide(ins.hauteurRadiateur) ? 'Toutes' : ins.hauteurRadiateur + ' mm']
      ].filter(function (l) { return !(airAir && /^(Ballon tampon|ECS|Sortie d|Hauteur rad|Émetteurs)/.test(l[0])) && !(l[0] === 'Émetteurs' && !l[1]); })]
    );

    // Pièces calculées : celles du relevé, ou les niveaux du mode global (logement saisi d'un bloc).
    var global = res.mode === 'global';
    var sources = res.sources;
    if (global && interne) {
      var g = state.global;
      paire(
        ['Logement (dimensionnement global)', [
          ['Surface habitable', F.avecUnite(g.surface, 'm²')],
          ['Hauteur sous plafond', F.avecUnite(g.hauteur, 'm')],
          ['Niveaux', String(C.niveauxGlobal(g))],
          ['Périmètre des murs ext.', F.nf(C.perimetreGlobal(g), 1) + ' ml par niveau' + (C.estVide(g.perimetre) ? ' (estimé)' : '')],
          ['Sous toiture / sur plancher bas', F.texteOuiNon(g.sousToiture) + ' / ' + F.texteOuiNon(g.surPlancherBas)]
        ]],
        ['Occupation', [
          ['Occupants', F.nf(res.foyer.n) + (C.estVide(g.occupants) ? ' (auto)' : '')],
          ['Éclairage et appareils', F.W(sommeListe(res.pieces, function (r) { return r.clim.equipements; })) + (C.estVide(g.equipements) ? ' (auto)' : '')],
          ['Surface vitrée', F.nf(sommeListe(res.pieces, function (r) { return r.surfaceVitree; }), 1) + ' m²'],
          ['Volume', F.nf(sommeListe(res.pieces, function (r) { return r.volume; }), 0) + ' m³']
        ]]
      );
    }

    /* --- Synthèse par pièce (ou par niveau) --- */
    sautSiBesoin(30);
    police(doc, 10.5, true, BLEU);
    doc.text(t(global ? 'Synthèse par niveau' : 'Synthèse par pièce'), MARGE, y + 4);
    var surfaceTotale = 0;
    // Air/air : pas de colonnes radiateur.
    var colonnes = airAir ? 5 : 7;
    var lignesPieces = sources.map(function (p, i) {
      var r = res.pieces[i];
      surfaceTotale += r.surface;
      var ex = r.radiateurExistant;
      var unite = res.unites.filter(function (u) { return u.indices.indexOf(i) >= 0; })[0];
      return [
        t(p.nom + (unite ? '\n' + unite.nom : '')), t(F.nf(r.surface, 1) + ' m²'), t(F.W(r.chauffage)), t(F.W(r.climatisation)),
        t(global ? '—' : F.textePalierSplit(r.palierSplit)),
        t(global ? '—' : r.plancherChauffant ? 'Plancher ch. ' + F.nf(r.plancherChauffant.wm2) + ' W/m²' : F.textePalierRadiateur(r.radiateurNeuf, true)),
        t(ex ? F.W(ex.puissance) + (ex.suffisant ? ' – suffisant' : ' – insuffisant') : '—')
      ].slice(0, colonnes);
    });
    doc.autoTable({
      startY: y + 6,
      margin: { left: MARGE, right: MARGE, top: MARGE, bottom: BAS },
      theme: 'grid',
      head: [[global ? 'Niveau' : 'Pièce', 'Surface', 'Chauffage', 'Climatisation', 'Split', 'Radiateur neuf', 'Radiateurs existants'].slice(0, colonnes).map(t)],
      body: lignesPieces,
      showFoot: 'lastPage',
      foot: [
        [t('Total (somme)'), t(F.nf(surfaceTotale, 1) + ' m²'), t(F.kW(res.chauffage)), t(F.kW(res.climSommePieces)), '', '', ''].slice(0, colonnes),
        [t(res.unites.length ? 'Climatisation simultanée (maison entière)' : 'Climatisation simultanée (groupe extérieur)'), '', '', t(F.kW(res.climatisation) + ' *'), '', '', ''].slice(0, colonnes)
      ].concat(res.ballon ? [
        [t('Maintien en température du ballon de découplage'), t(F.nf(res.ballon.volume) + ' L'), t(F.kW(res.ballon.total)), '', '', '', ''].slice(0, colonnes),
        [t('Besoin de chauffage de la PAC'), '', t(F.kW(res.chauffagePac)), '', '', '', ''].slice(0, colonnes)
      ] : []),
      styles: { font: 'helvetica', fontSize: 8.5, textColor: TEXTE, lineColor: FILET, lineWidth: 0.2, cellPadding: 1.5 },
      headStyles: { fillColor: BLEU, textColor: 255, fontStyle: 'bold' },
      footStyles: { fillColor: [238, 243, 247], textColor: TEXTE, fontStyle: 'bold' },
      columnStyles: { 1: { halign: 'right' }, 2: { halign: 'right' }, 3: { halign: 'right' } }
    });
    y = doc.lastAutoTable.finalY + 4;
    police(doc, 7.5, false, GRIS);
    var noteClim = doc.splitTextToSize(t(interne
      ? '* Climatisation : besoin simultané de la maison (pic à ' + res.climCreneau + ', heure d\'été ; ' +
        'soleil et occupants non simultanés dans toutes les pièces), pour le groupe extérieur, au moins égal à la plus grosse pièce. La somme des pièces (' + F.kW(res.climSommePieces) + ') sert au choix des unités intérieures. ' +
        'Puissances frigorifiques nominales air/air, humidité (latent) comprise.'
      : '* Climatisation : puissance du groupe extérieur ; toutes les pièces ne sont pas au soleil en même temps, elle est donc inférieure à la somme des pièces.'), UTILE);
    doc.text(noteClim, MARGE, y + 2);
    y += noteClim.length * 3.4 + 5;

    /* --- Unités extérieures (à partir de deux) --- */
    if (res.unites.length) {
      sautSiBesoin(30);
      police(doc, 10.5, true, BLEU);
      doc.text(t('Unités extérieures'), MARGE, y + 4);
      doc.autoTable({
        startY: y + 6,
        margin: { left: MARGE, right: MARGE, top: MARGE, bottom: BAS },
        theme: 'grid',
        head: [['Unité', 'Pièces raccordées', 'Chauffage', 'Palier PAC', 'Clim simultanée', 'Palier clim'].map(t)],
        body: res.unites.map(function (u) {
          return [t(u.nom), t(u.indices.map(function (i) { return sources[i].nom; }).join(', ') || '—'),
            t(F.kW(u.chauffage)), t(F.textePalierPac(u.palierChauffage)), t(F.kW(u.climatisation)), t(F.textePalierPac(u.palierClimatisation))];
        }),
        styles: { font: 'helvetica', fontSize: 8.5, textColor: TEXTE, lineColor: FILET, lineWidth: 0.2, cellPadding: 1.5 },
        headStyles: { fillColor: BLEU, textColor: 255, fontStyle: 'bold' },
        columnStyles: { 2: { halign: 'right' }, 3: { halign: 'right' }, 4: { halign: 'right' }, 5: { halign: 'right' } }
      });
      y = doc.lastAutoTable.finalY + 6;
    }

    /* --- Détail des pièces --- */
    var LARGEUR_LIBELLE = 48;

    // Hauteur estimée d'un bloc pièce (titre + lignes), pour ne pas le couper en bas de page.
    function hauteurBloc(nom, lignes) {
      police(doc, 8.5, false, TEXTE);
      var h = 0;
      lignes.forEach(function (l) {
        var n = 0;
        l[1].split('\n').forEach(function (seg) { n += doc.splitTextToSize(seg, UTILE - LARGEUR_LIBELLE - 3).length; });
        n = Math.max(n, doc.splitTextToSize(l[0], LARGEUR_LIBELLE - 3).length);
        h += n * 3.6 + 2.4;
      });
      police(doc, 10, true, TEXTE);
      return h + doc.splitTextToSize(nom, LARGEUR_LIBELLE - 3).length * 4.3 + 3;
    }

    // Version client : pas de détail des calculs pièce par pièce.
    (interne ? sources : []).forEach(function (p, i) {
      var r = res.pieces[i];
      var vitrages = F.lignesVitrages(p, r, k);
      var lignes = [
        ['Dimensions', p.virtuel || p.saisieSurface === 'surface'
          ? F.nf(r.surface, 1) + ' m² × ' + (p.virtuel ? F.nf(C.num(p.hauteur), 2) : p.hauteur || '?') + ' m · ' + F.nf(r.volume, 1) + ' m³'
          : (p.longueur || '?') + ' × ' + (p.largeur || '?') + ' × ' + (p.hauteur || '?') + ' m · ' + F.nf(r.surface, 1) + ' m² · ' + F.nf(r.volume, 1) + ' m³'],
        ['Mansarde', r.mansarde ? r.mansarde.cotes + ' côté' + (r.mansarde.cotes > 1 ? 's' : '') + ' en pente, murets ' + F.nf(r.mansarde.hauteurMurets, 2) +
          ' m, pente ' + F.nf(r.mansarde.profondeur, 2) + ' m au sol : rampants ' + F.nf(r.mansarde.rampants, 1) + ' m², plafond ' + F.nf(r.mansarde.plafond, 1) +
          ' m², murets ' + F.nf(r.mansarde.murets, 1) + ' m²' : ''],
        ['Murs ext. exposés', (p.virtuel || r.lineaire > 0 || !C.estVide(p.lineaire) || !C.estVide(p.mursExposes)
          ? F.nf(r.lineaire, 1) + ' ml' + (!p.virtuel && !C.estVide(p.mursExposes) ? ' (' + p.mursExposes + ' mur' + (C.num(p.mursExposes) > 1 ? 's' : '') + (r.lineaireAuto ? ', calculé' : '') + ')' : '')
          : '—') + ' · sous toiture : ' + F.texteOuiNon(p.sousToiture) +
          ' · sur plancher bas : ' + F.texteOuiNon(p.surPlancherBas)],
        ['Isolation des murs', r.isolationMursPerso
          ? r.mursIsolation.filter(function (m) { return m.longueur > 0 || r.mursIsolation.length === 1; }).map(function (m) {
            return F.nf(m.longueur, 2) + ' ml : ' + (m.chantier ? 'isolation du chantier' : F.isolantTexte(m.isolantMur) +
              (C.rIsolant(m.isolantMur) > 0 ? (m.position === 'exterieur' ? ' (ITE)' : ' (ITI)') : '')) + ' (U ' + F.nf(m.u, 2) + ')';
          }).join('\n') + '\nU mur moyen de la pièce : ' + F.nf(r.u.mur, 2)
          : ''],
        ['Vitrages', vitrages.length ? vitrages.join('\n') : '—'],
        ['Occupants / équipements', F.nf(r.clim.occupants, 1) + ' (' + F.libelle(D.ACTIVITES, p.activite) + ') · ' + F.W(r.clim.equipements)],
        ['Ventilation', F.nf(r.debit, 1) + ' m³/h retenus (infiltrations ' + F.nf(r.ventilation.vinf, 1) + ' + VMC ' + F.nf(r.ventilation.vmech, 1) +
          (r.ventilation.fv < 1 ? ' × ' + F.nf(r.ventilation.fv, 2) : '') +
          (r.ventilation.complement > 0 ? ' + minimum hygiénique ' + F.nf(r.ventilation.complement, 1) : '') + ')'],
        ['Murs sur local non chauffé', (r.paroisLnc || []).map(function (pl) {
          return F.nf(pl.surface, 1) + ' m² sur ' + pl.local.label.toLowerCase() + ' (b ' + F.nf(pl.local.b, 1) + ')';
        }).join('\n')],
        ['Sol (terre-plein)', r.sol ? 'U équivalent ' + F.nf(r.sol.uEquiv, 2) + ' (B\' ' + F.nf(r.sol.bPrime, 1) + (r.sol.parBatiment ? ', bâtiment' : '') +
          ') × fg1 ' + F.nf(D.SOL.fg1, 2) + ' × fg2 ' + F.nf(r.sol.fg2, 2) + ' = ' + F.nf(r.sol.u, 2) + ' W/m².K' : ''],
        ['Climatisation', F.W(r.clim.sensible) + ' sensible + ' + F.W(r.clim.latent) + ' latent -> ' + F.W(r.climatisation) +
          (Math.round(r.climatisationHoraire) < Math.round(r.climatisation)
            ? ' ; corrigé (pointe horaire, ' + r.clim.creneauPiece + ') ' + F.W(r.climatisationHoraire) + ', split ' + F.textePalierSplit(r.palierSplitHoraire) : '') +
          ' nominal' + (p.virtuel ? '' : ' · split ' + F.textePalierSplit(r.palierSplit)) +
          ' (' + F.nf(r.clim.occupants) + ' occupant' + (r.clim.occupants > 1 ? 's' : '') + ', équipements ' + F.W(r.clim.equipements) + ')'],
        ['Déperditions G', F.nf(r.G, 2) + ' W/K (dont ponts thermiques ' + F.nf(r.deperditions.pontsThermiques, 2) + ') · base ' +
          F.W(r.chauffageBase) + ' + relance ' + F.nf(r.surpuissance) + ' %' +
          (r.tConfortAuto ? '' : ' · confort ' + F.nf(r.tConfortHiver, 1) + ' °C (propre à la pièce)')],
        ['Plancher chauffant', r.plancherChauffant ? F.nf(r.plancherChauffant.wm2) + ' W/m² (maximum ' + r.plancherChauffant.limite + ' W/m²' +
          (r.plancherChauffant.suffisant ? ')' : ' : dépassé, prévoir un appoint ou renforcer l\'isolation)') : ''],
        ['Radiateur neuf préconisé', r.plancherChauffant ? '' : F.textePalierRadiateur(r.radiateurNeuf) +
          (r.facteurRegime !== 1 && r.radiateurNeuf.valeur ? ', soit ' + F.W(r.radiateurNeuf.valeur * r.facteurRegime) + ' en ' + ins.regimeEau + ' °C' : '')],
        ['Radiateurs existants', F.texteRadiateurExistant(p, r, ins.regimeEau)]
      ].filter(function (l) { return !((p.virtuel || airAir || r.plancherChauffant) && /^Radiateur/.test(l[0])) && !(/^(Isolation des murs|Murs sur local|Sol|Mansarde|Plancher chauffant|Radiateur neuf)/.test(l[0]) && !l[1]); })
        .map(function (l) { return [t(l[0]), t(l[1])]; });
      var nom = t(p.nom);
      sautSiBesoin(Math.min(hauteurBloc(nom, lignes) * 1.1, HAUT - BAS - MARGE - 2));

      // Le titre de la pièce est l'en-tête du tableau : répété si le bloc déborde sur la page suivante,
      // et contenu dans sa colonne (un nom long passe à la ligne au lieu de chevaucher les puissances).
      var opts = stylesTableau(LARGEUR_LIBELLE);
      opts.startY = y;
      opts.head = [[nom, {
        content: t(F.kW(r.chauffage) + ' chauffage · ' + F.kW(r.climatisation) + ' clim'),
        styles: { halign: 'right', fontStyle: 'normal', fontSize: 8.5 }
      }]];
      opts.headStyles = { fillColor: [238, 243, 247], textColor: TEXTE, fontStyle: 'bold', fontSize: 10, lineWidth: 0 };
      opts.showHead = 'everyPage';
      opts.rowPageBreak = 'avoid';
      opts.body = lignes;
      doc.autoTable(opts);
      y = doc.lastAutoTable.finalY + 6;
    });

    /* --- Mentions --- */
    var mentions = 'Dimensionnement indicatif. Déperditions calculées pièce par pièce selon la méthode de la NF EN 12831 et de son annexe nationale NF P52-612/CN ' +
      '(température de base par département et altitude, sol selon l\'EN ISO 13370 simplifiée, locaux non chauffés, ventilation : infiltrations n50, ' +
      'VMC, minimum hygiénique), avec des coefficients U et ponts thermiques issus des tables 3CL-DPE et une surpuissance de relance forfaitaire ; ' +
      'dimensionnement établi à partir des relevés effectués sur place. ' +
      (airAir || !interne ? '' : 'Radiateurs neufs et radiateurs acier types 11, 21, 22, 33 : puissances ΔT50 du catalogue ' + D.CATALOGUE_RADIATEURS.source + ' (EN 442) ; ' +
        'autres radiateurs existants : valeurs indicatives, à recouper avec la documentation du fabricant. ') +
      'Plafonds Anah ' + D.ANAH.annee + ' : à vérifier lors du dépôt du dossier. Document établi le ' + new Date().toLocaleDateString('fr-FR') + '.';
    police(doc, 7.5, false, GRIS);
    var lignesMentions = doc.splitTextToSize(t(mentions), UTILE);
    sautSiBesoin(lignesMentions.length * 3.4 + 2);
    doc.text(lignesMentions, MARGE, y + 2);

    y += lignesMentions.length * 3.4 + 2;

    /* --- Plans : PDF cités (joints à l'envoi), images en fin de document, page à l'orientation du plan --- */
    var plansPdf = (state.plans || []).filter(function (pl) { return !root.Plans.estImage(pl); });
    if (plansPdf.length) {
      police(doc, 7.5, false, GRIS);
      var joints = doc.splitTextToSize(t('Plans fournis séparément (PDF) : ' + plansPdf.map(function (pl) { return pl.nom; }).join(', ') + '.'), UTILE);
      sautSiBesoin(joints.length * 3.4 + 2);
      doc.text(joints, MARGE, y + 2);
    }
    (images || []).forEach(function (im, k) {
      var paysage = im.w > im.h;
      doc.addPage('a4', paysage ? 'landscape' : 'portrait');
      var L = doc.internal.pageSize.getWidth();
      var H = doc.internal.pageSize.getHeight();
      police(doc, 11, true, BLEU);
      doc.text(t('Plan ' + (k + 1) + (im.nom ? ' – ' + im.nom : '')), MARGE, MARGE + 4);
      var largeur = L - 2 * MARGE;
      var hauteur = H - MARGE - 10 - BAS - 2;
      var echelle = Math.min(largeur / im.w, hauteur / im.h);
      var w = im.w * echelle;
      var h = im.h * echelle;
      doc.addImage(im.dataUrl, /^data:image\/png/.test(im.dataUrl) ? 'PNG' : 'JPEG', MARGE + (largeur - w) / 2, MARGE + 10, w, h);
    });

    /* --- Pied de page --- */
    var n = doc.getNumberOfPages();
    for (var pg = 1; pg <= n; pg++) {
      doc.setPage(pg);
      // Pages de plans en paysage : dimensions de la page en cours.
      LARG = doc.internal.pageSize.getWidth();
      HAUT = doc.internal.pageSize.getHeight();
      couleurTrait(doc, FILET);
      doc.setLineWidth(0.3);
      doc.line(MARGE, HAUT - 11, LARG - MARGE, HAUT - 11);
      police(doc, 7.5, false, GRIS);
      doc.text(t([ent.nom, 'Relevé ' + F.nomClient(c)].filter(Boolean).join(' – ')), MARGE, HAUT - 7);
      doc.text('Page ' + pg + ' / ' + n, LARG - MARGE, HAUT - 7, { align: 'right' });
    }

    return { blob: doc.output('blob'), nom: nomFichier(state) + '_' + VERSIONS[interne ? 'interne' : 'client'].suffixe + '.pdf', version: interne ? 'interne' : 'client' };
  }

  function disponible() {
    return !!(root.jspdf && root.jspdf.jsPDF && root.jspdf.jsPDF.API && root.jspdf.jsPDF.API.autoTable);
  }

  // Résout { blob, nom } : le PDF du relevé, avec le logo et les coordonnées de l'entreprise.
  // version : 'client' ou 'interne' (défaut, compte rendu complet).
  function generer(state, version) {
    if (!disponible()) return Promise.reject(new Error('Bibliothèque PDF non chargée'));
    var plans = (state.plans || []).filter(function (pl) { return root.Plans && root.Plans.estImage(pl); });
    return Promise.all([
      root.Entreprise.logo(),
      Promise.all(plans.map(function (pl) { return root.Plans.imagePourPdf(pl); }))
    ]).then(function (r) {
      return construire(state, root.Entreprise.get(), r[0], version, r[1].filter(Boolean));
    });
  }

  function telecharger(fichier) {
    var url = URL.createObjectURL(fichier.blob);
    var a = document.createElement('a');
    a.href = url;
    a.download = fichier.nom;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 60000);
  }

  root.Rapport = {
    generer: generer,
    VERSIONS: VERSIONS,
    telecharger: telecharger,
    disponible: disponible
  };
})(this);
