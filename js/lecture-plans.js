/*
 * Lecture des plans par Claude (Anthropic) : à partir des plans du dossier (images, PDF), propose les
 * pièces du relevé (dimensions, murs extérieurs, fenêtres et portes, orientation si le Nord est indiqué).
 * Appel direct depuis l'appareil avec la clé API saisie dans « Mon entreprise » (SDK officiel, vendor/).
 * Les propositions sont à vérifier avant d'être ajoutées au relevé.
 */
(function (root) {
  'use strict';

  var MODELE = 'claude-opus-5-5';
  var D = typeof module !== 'undefined' && module.exports ? require('./data.js') : root.Data;

  var NOMBRE = { anyOf: [{ type: 'number' }, { type: 'null' }] };
  var ENTIER = { anyOf: [{ type: 'integer' }, { type: 'null' }] };
  var BOOLEEN = { anyOf: [{ type: 'boolean' }, { type: 'null' }] };

  // Réponse attendue (sortie structurée : JSON conforme garanti).
  var SCHEMA = {
    type: 'object',
    additionalProperties: false,
    required: ['nordTrouve', 'remarques', 'pieces'],
    properties: {
      nordTrouve: { type: 'boolean', description: 'Une flèche ou une indication du Nord figure sur le plan.' },
      remarques: { type: 'string', description: 'Ce qui est incertain ou manque (cotes illisibles, échelle absente…), en français, en quelques phrases.' },
      pieces: {
        type: 'array',
        items: {
          type: 'object',
          additionalProperties: false,
          required: ['nom', 'niveau', 'chauffee', 'longueur', 'largeur', 'surface', 'hauteur',
            'mursExterieurs', 'lineaireExterieur', 'sousToiture', 'baies', 'confiance'],
          properties: {
            nom: { type: 'string' },
            niveau: { type: 'string', description: 'RDC, Étage, Combles… ; vide si un seul niveau.' },
            chauffee: { type: 'boolean', description: 'Pièce chauffée (faux : garage, cellier, combles perdus, local technique non chauffé).' },
            longueur: NOMBRE,
            largeur: NOMBRE,
            surface: NOMBRE,
            hauteur: NOMBRE,
            mursExterieurs: ENTIER,
            lineaireExterieur: NOMBRE,
            sousToiture: BOOLEEN,
            baies: {
              type: 'array',
              items: {
                type: 'object',
                additionalProperties: false,
                required: ['type', 'orientation', 'largeur', 'hauteur', 'surface', 'estimee'],
                properties: {
                  type: { type: 'string', enum: ['fenetre', 'porte_fenetre', 'fenetre_toit', 'porte_entree'] },
                  orientation: { type: 'string', enum: ['N', 'NE', 'E', 'SE', 'S', 'SO', 'O', 'NO', 'inconnue'] },
                  largeur: NOMBRE,
                  hauteur: NOMBRE,
                  surface: NOMBRE,
                  estimee: { type: 'boolean', description: 'Dimensions estimées (pas de cote lisible sur le plan).' }
                }
              }
            },
            confiance: { type: 'string', enum: ['bonne', 'moyenne', 'faible'] }
          }
        }
      }
    }
  };

  var CONSIGNES = [
    'Tu lis des plans d\'habitation pour préremplir un relevé de dimensionnement de chauffage et de climatisation (pompe à chaleur).',
    'Pour chaque pièce du logement, donne :',
    '- nom (Séjour, Cuisine, Chambre 1, Salle de bain, WC, Entrée…) et niveau ;',
    '- longueur et largeur en mètres si la pièce est à peu près rectangulaire, sinon la surface en m² (une surface écrite sur le plan prime) ;',
    '- hauteur sous plafond en mètres seulement si elle est écrite ;',
    '- mursExterieurs : nombre de murs de la pièce donnant sur l\'extérieur (0 à 4), et lineaireExterieur : leur longueur totale en mètres si tu peux la déduire des cotes ;',
    '- sousToiture : vrai si la pièce est au dernier niveau sous la toiture (combles, rampants), faux si un autre niveau chauffé est au-dessus, null si on ne peut pas le savoir ;',
    '- baies : chaque fenêtre, porte-fenêtre, fenêtre de toit et porte d\'entrée, avec largeur × hauteur en mètres (cotes du type 120 × 135 en cm à convertir), et l\'orientation de la façade où elle se trouve, déduite de la flèche du Nord ; sans flèche du Nord, orientation « inconnue ».',
    'Règles : n\'invente rien ; une valeur absente ou illisible vaut null. Si tu estimes une dimension d\'après l\'échelle ou les proportions, indique estimee = vrai. Garde les pièces non chauffées (garage, cellier) avec chauffee = faux. Si plusieurs plans sont fournis (un par niveau), traite-les tous. Les pièces d\'un même niveau portent le même nom de niveau.',
    'Indique dans « remarques » ce qui est incertain, en français.'
  ].join('\n');

  function cle() {
    var e = root.Entreprise && root.Entreprise.get();
    return e && e.cleClaude ? String(e.cleClaude).trim() : '';
  }

  function disponible() {
    return !!(root.Anthropic && cle());
  }

  function enBase64(blob) {
    return new Promise(function (ok, ko) {
      var lecteur = new FileReader();
      lecteur.onload = function () { ok(String(lecteur.result).replace(/^data:[^,]*,/, '')); };
      lecteur.onerror = function () { ko(new Error('lecture du fichier impossible')); };
      lecteur.readAsDataURL(blob);
    });
  }

  var TYPES_IMAGE = ['image/jpeg', 'image/png', 'image/gif', 'image/webp'];

  // Plans du dossier → blocs de contenu (images et PDF), dans l'ordre du dossier.
  function blocsPlans(plans) {
    return Promise.all(plans.map(function (pl) {
      return root.Plans.lire(pl.id).then(function (blob) {
        if (!blob) return null;
        var type = blob.type || pl.type || '';
        return enBase64(blob).then(function (data) {
          if (type === 'application/pdf') {
            return [{ type: 'text', text: 'Plan « ' + pl.nom + ' » :' },
              { type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: data } }];
          }
          if (TYPES_IMAGE.indexOf(type) < 0) return null;
          return [{ type: 'text', text: 'Plan « ' + pl.nom + ' » :' },
            { type: 'image', source: { type: 'base64', media_type: type, data: data } }];
        });
      });
    })).then(function (l) {
      return l.filter(Boolean).reduce(function (a, b) { return a.concat(b); }, []);
    });
  }

  // Envoie les plans à Claude ; résout la lecture { nordTrouve, remarques, pieces }.
  function lire(plans) {
    if (!root.Anthropic) return Promise.reject(new Error('module de lecture non chargé'));
    if (!cle()) return Promise.reject(new Error('clé API Claude à saisir dans « Mon entreprise »'));
    if (!plans.length) return Promise.reject(new Error('aucun plan dans le dossier'));
    var client = new root.Anthropic({ apiKey: cle(), dangerouslyAllowBrowser: true });
    return blocsPlans(plans).then(function (blocs) {
      if (!blocs.length) throw new Error('aucun plan lisible (images JPG, PNG ou PDF)');
      return client.beta.messages.create({
        model: MODELE,
        max_tokens: 16000,
        betas: ['server-side-fallback-2026-07-01'],
        fallbacks: 'default',
        output_config: { effort: 'medium', format: { type: 'json_schema', schema: SCHEMA } },
        system: CONSIGNES,
        messages: [{ role: 'user', content: blocs.concat([{ type: 'text', text: 'Lis ces plans et donne les pièces.' }]) }]
      });
    }).then(function (reponse) {
      if (reponse.stop_reason === 'refusal') throw new Error('lecture refusée par le modèle');
      if (reponse.stop_reason === 'max_tokens') throw new Error('réponse trop longue (plans trop nombreux) : lire les plans un niveau à la fois');
      var texte = reponse.content.filter(function (b) { return b.type === 'text'; }).map(function (b) { return b.text; }).join('');
      try {
        return JSON.parse(texte);
      } catch (e) {
        throw new Error('réponse illisible');
      }
    }, function (err) {
      throw new Error(messageErreur(err));
    });
  }

  function messageErreur(err) {
    var A = root.Anthropic;
    if (A && err instanceof A.AuthenticationError) return 'clé API refusée (vérifier la clé dans « Mon entreprise »)';
    if (A && err instanceof A.PermissionDeniedError) return 'clé API sans accès à ce modèle';
    if (A && err instanceof A.RateLimitError) return 'trop de demandes, réessayer dans une minute';
    if (A && err instanceof A.BadRequestError) return 'demande refusée (' + (err.message || 'fichier trop lourd ?') + ')';
    if (A && err instanceof A.APIConnectionError) return 'pas de connexion internet';
    if (A && err instanceof A.APIError) return 'service indisponible (' + (err.status || '?') + '), réessayer plus tard';
    return err && err.message ? err.message : 'erreur inconnue';
  }

  /* ---------- Lecture → pièces du relevé ---------- */

  function texteNombre(n) {
    return typeof n === 'number' && isFinite(n) && n > 0 ? String(Math.round(n * 100) / 100).replace('.', ',') : '';
  }

  function surfaceBaie(b) {
    if (typeof b.surface === 'number' && b.surface > 0) return b.surface;
    if (typeof b.largeur === 'number' && typeof b.hauteur === 'number' && b.largeur > 0 && b.hauteur > 0) return b.largeur * b.hauteur;
    return null;
  }

  // Une pièce lue → pièce du relevé, à partir d'une pièce neuve (nouvellePiece) et des fabriques de l'app.
  function versPiece(lue, piece, nouvelleBaie) {
    piece.nom = lue.nom || piece.nom;
    if (texteNombre(lue.longueur) && texteNombre(lue.largeur)) {
      piece.saisieSurface = 'dimensions';
      piece.longueur = texteNombre(lue.longueur);
      piece.largeur = texteNombre(lue.largeur);
    } else if (texteNombre(lue.surface)) {
      piece.saisieSurface = 'surface';
      piece.surface = texteNombre(lue.surface);
    }
    if (texteNombre(lue.hauteur)) piece.hauteur = texteNombre(lue.hauteur);
    if (typeof lue.mursExterieurs === 'number' && lue.mursExterieurs >= 0 && lue.mursExterieurs <= 4) {
      piece.mursExposes = String(Math.round(lue.mursExterieurs));
    }
    if (texteNombre(lue.lineaireExterieur) && piece.mursExposes === '') piece.lineaire = texteNombre(lue.lineaireExterieur);
    if (lue.sousToiture === true) piece.sousToiture = 'oui';
    if (lue.sousToiture === false) piece.sousToiture = 'non';
    var niveau = String(lue.niveau || '').toLowerCase();
    if (/r\.?d\.?c|rez|sous-sol|plain/.test(niveau)) piece.surPlancherBas = 'oui';
    else if (/[ée]tage|combles|niveau [1-9]|r\+/.test(niveau)) piece.surPlancherBas = 'non';
    piece.vitrageMode = 'detail';
    piece.vitrages = (lue.baies || []).map(function (b) {
      var v = nouvelleBaie();
      var s = surfaceBaie(b);
      v.surface = s ? texteNombre(s) : '';
      if (b.type === 'porte_entree') {
        v.baie = 'porte';
        v.porte = 'bois';
        v.orientation = b.orientation !== 'inconnue' ? b.orientation : 'N';
        if (!v.surface) v.surface = String(D.SURFACE_PORTE);
      } else if (b.type === 'fenetre_toit') {
        v.baie = 'toit';
        v.orientation = b.orientation === 'N' || b.orientation === 'NE' || b.orientation === 'NO' ? 'toit_n' : 'toit';
      } else {
        v.baie = 'fenetre';
        v.orientation = b.orientation !== 'inconnue' ? b.orientation : 'S';
      }
      return v;
    });
    return piece;
  }

  var api = {
    disponible: disponible,
    cle: cle,
    lire: lire,
    versPiece: versPiece,
    SCHEMA: SCHEMA,
    MODELE: MODELE
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.LecturePlans = api;
})(this);
