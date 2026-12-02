# Relevé PAC / Clim — dimensionnement

Application web (PWA) pour réaliser un relevé technique chez un client et obtenir **instantanément** le dimensionnement chauffage / climatisation, le radiateur préconisé par pièce, la vérification des radiateurs existants et la catégorie Anah / MaPrimeRénov'.

- Recalcul en direct à chaque saisie, sans bouton « calculer ».
- Fonctionne **hors ligne** une fois chargée (service worker) et s'installe sur l'écran d'accueil (« Ajouter à l'écran d'accueil »).
- Calcul et stockage sur l'appareil. **Synchronisation des chantiers entre appareils** facultative (Supabase, voir plus bas) : sans configuration, aucune donnée ne quitte l'appareil.
- Mobile-first, thèmes clair / sombre / automatique.
- **PDF** généré directement sur l'appareil (logo et coordonnées de l'entreprise, synthèse, détail par pièce).
- **Envoi par email** : partage du PDF via le menu du téléphone (Mail, Gmail, Outlook…), ou email pré-rempli dans la messagerie (destinataire, objet, synthèse).
- **Mon entreprise** (icône immeuble en haut) : logo, coordonnées, technicien — repris dans le PDF et l'email.
- **Vitrages** : saisie détaillée fenêtre par fenêtre, ou rapide (peu / moyennement / très vitré).
- **Deux modes de dimensionnement** : pièce par pièce (split et radiateur conseillés par pièce) ou global (volume total : surface, hauteur, niveaux, périmètre, vitrages du logement).

- **Envoi vers Interfast** (encart Client) : récapitulatif modifiable de la fiche client, recherche des clients Interfast ressemblants (pour éviter les doublons), puis création dans Interfast **seulement après « Valider l'envoi »**. Voir « Envoi vers Interfast » plus bas.

## Utilisation

Aucune dépendance ni compilation : ce sont des fichiers statiques.

```sh
npm start          # sert le dossier sur http://localhost:8080 (python3 -m http.server)
npm test           # tests unitaires du moteur de calcul (node --test)
```

Pour un usage terrain, héberger le dossier sur n'importe quel hébergement statique en HTTPS (GitHub Pages, Netlify…) : le mode hors ligne nécessite HTTPS (ou localhost). L'ouverture directe de `index.html` (file://) fonctionne aussi, sans le mode hors ligne.

## Synchronisation entre appareils (facultative)

Pour retrouver les chantiers sur le téléphone, la tablette et l'ordinateur, l'application peut copier les chantiers sauvegardés dans une base [Supabase](https://supabase.com) (offre gratuite suffisante). Sans configuration (`js/config.js` vide), elle reste 100 % locale.

1. Créer un projet Supabase (région **Europe – Frankfurt**), avec l'API de données activée.
2. *SQL Editor* > *New query* : coller le contenu de `supabase/schema.sql`, puis *Run*.
3. *Authentication* > *Sign In / Providers* : désactiver **Allow new users to sign up** (seuls les comptes créés à la main pourront se connecter).
4. *Authentication* > *Users* > *Add user* > *Create new user* : un compte par personne (email + mot de passe, *Auto Confirm User* coché).
5. *Project Settings* > *API Keys* et *Data API* : reporter la clé **publique** (publishable / anon, jamais la clé secrète ou service_role) et l'URL du projet dans `js/config.js`.
6. Dans l'application : *Chantiers* > se connecter. Les chantiers déjà présents sur l'appareil sont envoyés à la première connexion.

Fonctionnement : la synchronisation a lieu à l'ouverture, au retour sur l'application, après chaque « Sauver » ou suppression, et toutes les minutes. Hors ligne, les chantiers restent sur l'appareil (« à envoyer ») et partent au retour du réseau. Si un même chantier est modifié sur deux appareils, la sauvegarde la plus récente l'emporte. Une suppression est transmise aux autres appareils. Les plans (photos, fichiers) sont envoyés dans l'espace de stockage privé « plans » de Supabase et téléchargés par les autres appareils (ils ne sont pas supprimés du serveur quand on les retire d'un chantier). Le profil « Mon entreprise » reste propre à chaque appareil.

## Structure

| Fichier | Rôle |
|---|---|
| `index.html` | Coquille de l'application, barre de totaux et d'actions |
| `js/data.js` | Tables de référence (parois, isolants, vitrages, paliers, radiateurs, plafonds Anah…) |
| `js/calc.js` | Moteur de calcul (fonctions pures, testées) |
| `js/format.js` | Mise en forme partagée (nombres, libellés, descriptions) |
| `js/entreprise.js` | « Mon entreprise » : logo, coordonnées |
| `js/rapport.js` | Génération du PDF |
| `js/envoi.js` | Envoi par email (partage / messagerie) |
| `js/interfast.js` | Envoi de la fiche client vers Interfast (récapitulatif, anti-doublon, validation) |
| `supabase/functions/interfast-client/` | Fonction serveur qui garde la clé API Interfast |
| `js/app.js` | Rendu, saisie, chantiers sauvegardés, barre d'actions, thème |
| `js/config.js` | Adresse et clé publique Supabase (vide = pas de synchronisation) |
| `js/sync.js` | Synchronisation des chantiers entre appareils |
| `supabase/schema.sql` | Table, espace de stockage des plans et règles de sécurité à créer dans Supabase |
| `supabase/plans.sql` | Ajout du stockage des plans pour une base créée avant cette fonction |
| `css/styles.css` | Styles (clair/sombre) |
| `vendor/` | jsPDF 4.2.1 et jspdf-autotable 5.0.8 (licence MIT, voir `vendor/LICENSES.txt`) |
| `logo.png`, `logo-embleme.png`, `icon-*.png` | Logo C&H Énergie (PDF, en-tête, icône) — source : `assets/logo-source.png` |
| `sw.js` | Cache hors ligne — **incrémenter `VERSION` à chaque mise à jour des fichiers** |
| `tests/calc.test.js` | Tests du moteur de calcul |
| `tests/sync.test.js` | Tests de la fusion des chantiers (synchronisation) |

## Méthode de calcul

**Mode global (volume total)** : le logement est saisi d'un bloc (surface habitable, hauteur, 1 à 3 niveaux, périmètre des murs extérieurs par niveau, vitrages, occupants). Il est découpé en niveaux virtuels calculés exactement comme des pièces : emprise = surface / niveaux, plancher bas au premier niveau, toiture au dernier, planchers d'étage entre les deux (ponts thermiques compris), baies réparties entre les niveaux (fenêtres de toit au dernier). Valeurs automatiques si le champ est vide : périmètre `4,1 × √emprise` (rectangle 1 × 1,5, maison isolée ; réduire si mitoyenne), occupants = personnes du foyer (encart Prime, sinon 4), éclairage et appareils 7 W/m², refends au prorata (0,25 × H par 14 m²). Sur une maison de 100 m² de plain-pied, le mode global donne le même résultat que le relevé pièce par pièce à moins de 3 % près (chauffage 9,23 kW contre 9,20 ; clim 5,57 contre 5,43). Pas de split ni de radiateur par pièce dans ce mode.

Par pièce :

- `S = L × l`, ou la surface au sol saisie directement en m² (bascule « Saisie de la surface » de chaque pièce ; le bouton du linéaire propose alors `4 × √S`, périmètre d'une pièce carrée) ; `Smur = max(linéaire ext. × H − Σ vitrages, 0)`
- `U paroi = 1 / (R base + épaisseur(m) / λ)` ; toiture : U = 0 si la pièce n'est pas sous toiture ou si « Aucune » ; plancher : U = 0 si la pièce n'est pas sur plancher bas (étage) ou si « Aucun »
- U vitrage = U du type − 0,2 si volet roulant, minimum 0,5 W/m².K
- `G = U mur·Smur + U toit·S + U plancher·S + Σ U vitrage·surface + ponts thermiques + 0,34·débit`
- Chauffage = `max(G × (T confort hiver − T base hiver), 0) × (1 + surpuissance de relance %)` (10 % par défaut, réglable dans « Climat »)
- Climatisation : voir « Climatisation » ci-dessous.

**Coefficient G estimé** (compte rendu, écran, email) : `G = GV / V` en W/m³.K, avec GV = somme des déperditions des pièces (W/K, renouvellement d'air et ponts thermiques compris) et V = volume chauffé ; la puissance de base vaut `G × V × ΔT` (avant surpuissance de relance).

Totaux : chauffage = somme des pièces ; climatisation = besoin simultané de la maison (ci-dessous) ; palier PAC/clim = plus petit palier ≥ total (au-delà de 28 kW : étude multi-splits).

**Climatisation** (révision octobre 2026 : l'ancien calcul ne comptait que la chaleur sensible « maison entière » et donnait environ 2 fois moins que les logiciels de bilan). Par pièce, à la pointe de la pièce (choix du split), avec ΔT = T base été − T confort été (6 K par défaut) et δ = ΔT − 6 :
- soleil par les baies : `Σ S × Sw × wPiece(orientation)` (baies sans protection ; wPiece = moyenne Manual J 8 pointe horaire à 49° N et calcul ciel clair pvlib × stockage ISO 13790 : N 100, NE 270, E 430, SE 440, S 380, SO 460, O 480, NO 300 W/m² ; fenêtre de toit 700, pan Nord 300) ; × 1,15 pour une pièce légère (rampants, ossature bois) ;
- conduction des baies : `Σ Uw × S × ΔT` (volets ouverts le jour) ;
- murs au soleil : `U × Smur × (ETD + δ)`, ETD à l'heure de pointe de la maison : lourd 6 K ; parpaing / mâchefer / brique creuse non isolé 12, ITI 9, ITE 7 ; ossature bois 12 ;
- toiture : `U × (S − fenêtres de toit) × (ETD + δ)` : combles perdus bois 16 K, rampants 25, combles sur dalle 12, terrasse isolée 8 (non isolée 13) ;
- ponts thermiques (hors plancher bas) et air : `× ΔT` ;
- occupants (sensible selon l'activité) et éclairage + appareils : saisis, ou automatiques selon le nom de la pièce (séjour : personnes du foyer, 150 W ; cuisine 1, 300 W ; chambre 2, 50 W ; bureau 1, 150 W ; pièces de service 0 ; autre 1, 7 W/m²) ;
- latent : occupants (45 à 80 W/pers.) + air `0,83 × débit × 2 g/kg` ;
- puissance nominale = `max(S + L ; min(S / 0,75 ; 1,3 × (S + L)))` (part sensible nominale 0,75 d'un appareil air/air EN 14511 ; plafond inverter 1,3) → split = plus petit palier 1,5 / 2 / 2,5 / 3,5 / 4,2 / 5 / 6 / 7,1 kW.
Total chantier (groupe extérieur) : maximum sur 5 créneaux horaires (10, 12, 15, 17 et 19 h, heure d'été) de `équipements + occupants simultanés + part d'écart du créneau × (baies, murs, toiture, ponts thermiques, air) + Σ S × Sw × cren(orientation, créneau)`, sans dépasser la somme des pièces. Table `cren` issue d'un calcul horaire ciel clair (Sarreguemines, 21/07 et 21/08) ; parts d'écart [0 ; 0,15 ; 0,85 ; 1 ; 0,8]. Une maison vitrée surtout au Sud ou à l'Ouest n'a ainsi pas de foisonnement solaire. Occupants plafonnés aux personnes du foyer (encart Prime, sinon chambres + 1). La somme des pièces est donnée à titre indicatif (unités intérieures) : c'est elle qu'il faut comparer aux calculettes qui additionnent pièce par pièce.
**Pointe solaire de la pièce (novembre 2026)** : le soleil d'une pièce est calculé aux créneaux horaires (10, 12, 15, 17, 19 h) ; chaque baie suit le profil horaire de son orientation (`cren`) ramené à sa pointe propre (`wPiece`), et la pointe de la pièce est le maximum des créneaux. Affiché en plus du résultat d'origine (pointes des baies additionnées, qui reste le résultat principal et choisit le split) : « Clim corrigée » dans le récapitulatif, avec l'heure du pic et le split correspondant. Une pièce d'une seule orientation donne le même résultat ; une pièce vitrée sur plusieurs façades n'additionne plus des pointes qui n'arrivent pas en même temps (ex. séjour 6 m² Ouest + 2 m² Sud : 3 015 W au lieu de 3 328, pic à 19 h). Le total maison (groupe extérieur) est inchangé.

**Majoration clim** (Climat, 0 % par défaut) : ajoutée à la puissance des pièces et du total ; +10 % conseillé pour une construction légère très vitrée à l'Ouest ou une véranda. Sensibilité : rapport sensible 0,70 → +7 %, 0,80 → −6 %. Contrôle : split identique à un calcul horaire indépendant dans 11 cas sur 11, total à ±5 % sur 5 maisons d'orientations différentes. Plancher rafraîchissant : retenir la part sensible.

**Ponts thermiques** (3CL-DPE 2021, annexe 1 § 3.4 ; valeurs ψ de la table `PONTS_THERMIQUES` de `js/data.js`) : `Σ ψ × longueur` par pièce, ψ selon l'isolation des murs (non isolés ; par l'intérieur ITI ; par l'extérieur ITE ; isolation répartie pour monomur, béton cellulaire et ossature bois) et selon que le plancher ou la toiture sont isolés. Longueurs déduites de la pièce :
- plancher bas / mur = linéaire L (plancher lourd seulement : pas pour plancher bois ni ossature bois) ;
- plancher haut / mur = L si la toiture est lourde (terrasse, combles sur dalle béton / hourdis) ; combles bois : 0 ;
- plancher intermédiaire / mur = 0,5 × L par face d'étage (sol d'une pièce d'étage, plafond d'une pièce sous un étage) ; 0 si les planchers d'étage sont en bois ;
- refend / mur = 0,25 × H par pièce ayant des murs extérieurs ;
- menuiserie / mur = Σ 4√S par baie (saisie rapide : max(4√S ; 3 × S)), pose au nu intérieur.
En ITI, les planchers d'étage et les refends dominent ; en ITE, ce sont le plancher bas et les tableaux de fenêtres.

**Radiateurs et régime d'eau** : les puissances catalogue (radiateurs neufs et tables des radiateurs existants) sont données à ΔT50, c'est-à-dire pour une eau à 75/65 °C et 20 °C ambiant. Le régime d'eau choisi dans « Installation » (55/45 °C par défaut) les corrige selon la loi EN 442 : `P = P50 × (ΔTlm / ΔTlm 75/65/20)^1,3`, soit environ ×0,87 en 70/60, ×0,51 en 55/45, ×0,40 en 50/40 et ×0,30 en 45/35. Radiateur existant « Suffisant » si sa puissance au régime choisi ≥ 95 % du besoin ; radiateur neuf = plus petit palier catalogue dont la puissance au régime choisi couvre le besoin (au-delà de 3 000 W catalogue : plusieurs émetteurs).

**Fenêtres (vitrage × menuiserie)** : vitrage, menuiserie et volets roulants du logement (Climat), repris par toutes les baies sauf celles où un autre choix est fait (« Comme le logement » par défaut). Six vitrages (simple ; double ancien 4/6/4 ; double standard 4/16/4 ; double faible émissivité air ; double faible émissivité argon ; triple) et cinq menuiseries (PVC Uf 1,7 ; bois 2,0 ; mixte bois-alu 1,8 ; alu ou acier à rupture de pont thermique 3,5 ; sans rupture 6,0). `Uw = 0,7 × Ug + 0,3 × Uf + 0,18` (intercalaire, 0 en simple vitrage) et `g = 0,7 × g du verre` (EN ISO 10077-1, châssis 30 %), ce qui retrouve le tableau Uw de Thermexcel à ±0,1. Menuiserie « non précisée » (relevés antérieurs) : Uw et g de fenêtre courante des tables 3CL, résultats inchangés. Volet roulant : −0,2 W/m².K en hiver.

**Réchauffage du ballon tampon / de découplage** (option, air/eau, Installation) : `1,163 Wh/L.K × volume × écart / durée` (défauts 10 K en 1 h) + pertes statiques maximales de la classe C ErP (`16,66 + 8,33 × V^0,4` W à 45 K, ramenées à l'écart entre l'eau de départ et 20 °C). Ajouté au besoin de chauffage de la PAC (barre du bas, récapitulatif, PDF, palier PAC), pas aux pièces.

**Baies** : fenêtre (ou porte-fenêtre), fenêtre de toit (pan ensoleillé ou Nord, prise sur la toiture) ou porte d'entrée (U de la table `PORTES` : 1,6 à 5,8 W/m².K, 2 m² par défaut, prise sur les murs, sans soleil sauf partie vitrée).

**Pièce mansardée** (sous rampant) : 1 ou 2 côtés en pente le long de la longueur, murets (jambettes) de hauteur hj, pente sur une profondeur d au sol, hauteur H en partie haute. Toiture = rampants `n × L × √(d² + (H − hj)²)` + plafond plat `S − n × L × d` + murets `n × L × hj` (comptés avec la toiture) ; volume `S × H − n × L × d × (H − hj) / 2`. Murs extérieurs : seulement les murs pleine hauteur (pignons).

**Émetteurs (air/eau)** : 1 à 3 zones de chauffage, chacune en radiateurs ou en plancher chauffant ; chaque pièce choisit sa zone. Plancher chauffant : pas de radiateur relevé ni préconisé ; puissance surfacique = besoin / surface au sol, comparée au maximum de l'EN 1264 (100 W/m², 150 en salle de bain). Besoin par zone dans le compte rendu.

**Saisie rapide des vitrages** : surface vitrée = pourcentage de la surface au sol de la pièce selon le niveau (table `NIVEAUX_VITRAGE` de `js/data.js`), avec une orientation principale, un type de vitrage et la présence de volets. L'orientation « Plusieurs orientations » utilise la moyenne des rayonnements de la table.

**NF EN 12831 (révision novembre 2026)** : déperditions pièce par pièce selon la méthode de la norme et de son annexe nationale NF P52-612/CN, d'après les tableaux de la page Thermexcel « Calcul des déperditions thermiques NF EN 12831 » :

- **Température extérieure de base** : valeur du département au niveau de la mer (table `DEPARTEMENTS`), corrigée selon l'altitude et la distance à la côte (< 25 km) (table `ALTITUDE_BASE`). Au-delà du tableau d'un département, dernière valeur connue, signalée « à vérifier ». La valeur reste modifiable à la main ; les relevés antérieurs sans département gardent leur température saisie.
- **Sol (plancher sur terre-plein)** : méthode simplifiée de l'EN ISO 13370, `H = fg1 × fg2 × Σ(A × Uequiv) × Gw`, fg1 = 1,45, Gw = 1, `fg2 = (θint − θm,e) / (θint − θe)` (θm,e selon la température de base, table `TEMPERATURE_MOYENNE`), Uequiv interpolé dans la table `SOL` selon le U du plancher et `B' = A / (0,5 × P)` : B' de la pièce, ou du bâtiment si le plancher est bien isolé (U < 0,5) ou si la pièce n'a pas de mur extérieur. Ponts thermiques du plancher bas non comptés sur terre-plein (méthode simplifiée). Cave, vide sanitaire, sous-sol : coefficient bu (inchangé, valeurs conformes à la table de la norme).
- **Murs sur local non chauffé** (par pièce) : `U mur × surface × bu`, bu de la table `LOCAUX_NON_CHAUFFES` (garage 0,6, sous-sol 0,5 ou 0,8, comble 0,7 à 1…) ; logement voisin chauffé : 0.
- **Ventilation** : infiltrations `Vinf = 2 × V × n50 × e × ε` (n50 selon la classe d'étanchéité : 3, 7 ou 12 vol/h, ou valeur mesurée ; e selon l'exposition du site et le nombre de façades de la pièce ; ε = 1) ; minimum hygiénique `Nmin × V` (0,5 vol/h, 1,5 en cuisine et salle de bain) ; VMC : débit extrait moyen de l'arrêté du 24/03/1982 (table `DEBITS_VMC`, selon le nombre de pièces principales, salles d'eau et WC déduit des noms des pièces, ou saisi), réparti au prorata du volume ; double flux : air soufflé compté × (1 − rendement). Débit retenu `Vinf + Vmech × fv`, complété jusqu'au minimum hygiénique. Le champ « Débit VMC de la pièce » remplace la part de VMC calculée. Été : renouvellement sans infiltrations (VMC, au moins le minimum hygiénique).
- **Total du bâtiment** : somme des pièces (`ΦHL = ΣΦT + ΣΦV + ΣΦRH`), comme présenté par Thermexcel.
- **Restent simplifiés** : surpuissance de relance en % (la norme donne fRH en W/m² selon l'inertie et le temps de relance ; le tableau publié par Thermexcel est celui des bâtiments non résidentiels) ; pas d'échanges entre pièces chauffées à des températures différentes ; U et ponts thermiques des tables 3CL-DPE.

Effet sur une maison type de 8 pièces en Moselle (VMC autoréglable, étanchéité moyenne) : chauffage 7,72 → 8,14 kW (+5 %), plus de ventilation (infiltrations, cuisine et salle de bain), moins de pertes par le sol.

## Révision des tables (octobre 2026)

Les tables de `js/data.js` ont été contrôlées et corrigées à partir des tables réglementaires 3CL-DPE 2021 (arrêté du 31/03/2021, transcription Open3CL), de la NF EN 12831 (températures de base, coefficients de réduction), de la méthode résidentielle ASHRAE (apports solaires de pointe) recoupée par un calcul d'ensoleillement par ciel clair, et de catalogues de radiateurs. Chaque correction a été contre-vérifiée ; en cas de doute, la valeur d'origine a été conservée.

| Table | Entrée | Avant | Après | Raison |
|---|---|---|---|---|
| Zones | H1 | -7 °C | **-10 °C** | Températures de base de la zone H1 en plaine (Lille -9, Lyon -10 ; 3CL -9,5) |
| Zones | H3 | 0 °C | **-5 °C** | Aucune base à 0 °C en métropole (Marseille, Montpellier -5 ; Corse -2) |
| Murs | Parpaing / béton banché | R 0,30 | **0,40** | R doit inclure Rsi + Rse ; U0 3CL plafonné à 2,5 |
| Murs | Mâchefer | R 0,65 | **0,42** | Table 3CL béton de mâchefer, 25 cm |
| Murs | Brique monomur (nouvelle entrée) | — | **2,1** | Brique alvéolaire 30 cm (3CL) ; séparée de la brique creuse (0,55) |
| Murs | Béton cellulaire | R 0,70 | **1,43** | 0,70 était un U saisi à la place d'un R (3CL : U 0,70 pour 20 cm) |
| Toiture | Combles / rampants | R 0,20 | **0,40** | U0 plafond 3CL = 2,5 |
| Toiture | Terrasse béton | R 0,17 | **0,35** | Dalle + étanchéité + Rsi/Rse |
| Plancher | Dalle sur terre-plein | R 0,35 | **2,0** | R équivalent sol (Ue 3CL / ISO 13370) : le calcul applique le ΔT extérieur complet |
| Plancher | Dalle mâchefer sur terre-plein | R 0,55 | **2,1** | Idem |
| Plancher | Bois / vide sanitaire | R 0,50 | **0,8** | R0 / b, b ≈ 0,8 (vide sanitaire ventilé, EN 12831) |
| Plancher | Sur cave non chauffée | R 0,45 | **0,8** | R0 / b, b ≈ 0,6 (cave avec soupiraux, EN 12831) |
| Ventilation | Pas de VMC | 0,3 vol/h | **0,5 vol/h** | Maisons sans VMC (fenêtres, infiltrations) |
| Vitrages | Simple / double / argon / triple | g 0,85 / 0,60 / 0,55 / 0,50 | **0,60 / 0,52 / 0,45 / 0,40** | g de la fenêtre entière (Sw 3CL), la surface saisie étant la baie |
| Vitrages | Argon / triple | U 1,3 / 0,8 | **1,4 / 1,0** | Uw 3CL d'une fenêtre (menuiserie comprise), pas Ug du verre |
| Orientations | S / SE / SO / E / O / NE / NO / N | 150 / 180 / 180 / 130 / 130 / 70 / 70 / 60 | **250 / 240 / 370 / 220 / 390 / 110 / 240 / 70** | Pointe d'été (ASHRAE) : l'Ouest et le Sud-Ouest sont les façades les plus chargées |
| Radiateurs acier | Type 20 | 1550 W/m² | **1700** | Catalogues Kermi / Purmo (ΔT50) |
| Toiture | Combles perdus sur dalle béton / hourdis (nouvelle entrée) | — | **R 0,40** + pont thermique plancher haut | Fréquent dans les pavillons 1950-1980 (Uph0 3CL 2,5) |

Inchangés après contrôle : Sarreguemines -15 °C, H2 -5 °C, températures de confort et base été, pierre, brique creuse, ossature bois, isolants, VMC, apports internes, radiateurs acier (autres types), fonte, aluminium, plafonds Anah 2026 (36 valeurs confirmées).

Impact sur une maison de 100 m² à Sarreguemines (parpaing + PSE 4 cm, combles 10 cm, dalle sur terre-plein, double vitrage ancien) : chauffage 16,7 → 8,2 kW, climatisation 3,5 → 4,5 kW.

## Points d'attention

- Les puissances de radiateurs existants (acier, fonte, aluminium) sont des **ordres de grandeur ΔT50**, pas des données constructeur certifiées.
- Les plafonds Anah sont ceux de **2026** (`js/data.js`, objet `ANAH`) : à recontrôler et mettre à jour en début d'année civile.
- « Nouveau relevé » réinitialise client, installation, prime et pièces, mais conserve les réglages climat / enveloppe.
- **Email** : sans serveur, l'application ne peut pas expédier le message elle-même. « Partager le PDF » (téléphones) joint le PDF dans la messagerie choisie ; l'adresse du client est copiée pour être collée dans « À ». « Ouvrir ma messagerie » prépare l'email ; sur ordinateur, le PDF est téléchargé pour être joint.
- **Changer le logo** : remplacer `logo.png` / `logo-embleme.png` (ou choisir une image dans « Mon entreprise », stockée sur l'appareil).
- Le relevé en cours est conservé automatiquement (brouillon) même sans sauvegarde explicite ; « Sauver » l'ajoute à « Mes chantiers ».

## Envoi vers Interfast

Bouton « Envoyer vers Interfast » en bas de l'encart **Client** (visible quand la synchronisation est configurée ; il faut être connecté).

1. La fenêtre reprend la fiche : prénom, nom, adresse (n° et rue), code postal, ville, téléphone (mis au format +33), email, catégorie **Prospect** (par défaut) ou **Client**, et un commentaire (date du relevé, système, puissances). Les anciens relevés, où nom et adresse étaient saisis d'un bloc, sont découpés automatiquement : à vérifier.
2. Les clients Interfast ressemblants (même nom ou même téléphone) sont affichés : « C'est lui : relier » rattache le chantier à ce client sans en créer un nouveau.
3. **Rien n'est envoyé avant « Valider l'envoi vers Interfast ».** Le client est alors créé comme particulier ; sa référence Interfast est gardée dans le chantier (« ✓ Client créé dans Interfast · C0xxx ») et synchronisée sur tous les appareils. Les corrections faites dans la fenêtre sont reportées dans la fiche du relevé.

L'application n'appelle pas Interfast elle-même : la clé API Interfast ne doit jamais être dans ce dépôt (public). Elle est gardée par la fonction serveur `supabase/functions/interfast-client`, que seuls les comptes connectés de l'équipe peuvent appeler.

### Installation (une seule fois)

1. **Clé API Interfast** : dans Interfast, page de profil, générer une clé API (l'accès API dépend de l'abonnement Interfast).
2. **Fonction** : Supabase > Edge Functions > *Deploy a new function* > *Via Editor*, nom `interfast-client`, coller le contenu de `supabase/functions/interfast-client/index.ts`, puis *Deploy*.
   En ligne de commande : `supabase functions deploy interfast-client --project-ref taxmynmugovbfyopnare`.
3. **Secret** : Supabase > Edge Functions > *Secrets* : ajouter `INTERFAST_API_KEY` = la clé. Facultatif : `INTERFAST_API_URL` (par défaut `https://app.inter-fast.fr`), `ORIGINES_AUTORISEES` (par défaut `https://dimensionnement.chfee.fr` et `http://localhost:8080`).
4. Si l'envoi répond « Invalid JWT » : dans les réglages de la fonction, désactiver *Verify JWT* ; la fonction vérifie elle-même la session auprès de Supabase.
