// Fonction Supabase « interfast-client » : relais entre l'application de relevé et Interfast.
//
// La clé API Interfast reste ici, côté serveur (secret INTERFAST_API_KEY) : elle n'apparaît
// jamais dans le code de l'application, qui est public. Seuls les comptes connectés de l'équipe
// (les mêmes que pour la synchronisation des chantiers) peuvent appeler cette fonction.
//
// Actions (corps JSON) :
//   { action: "rechercher", nom, telephone }  → clients Interfast ressemblants (anti-doublon)
//   { action: "creer", client: { categorie, prenom, nom, adresse, codePostal, ville,
//                                telephone, email, commentaire } }  → crée un particulier
//
// Secrets à définir (Supabase > Edge Functions > Secrets) :
//   INTERFAST_API_KEY   clé API générée dans Interfast (page de profil)
//   INTERFAST_API_URL   facultatif, https://app.inter-fast.fr par défaut
//   ORIGINES_AUTORISEES facultatif, liste séparée par des virgules
//                       (par défaut https://dimensionnement.chfee.fr et localhost:8080)

const INTERFAST_URL = (Deno.env.get("INTERFAST_API_URL") || "https://app.inter-fast.fr").replace(/\/+$/, "");
const ORIGINES = (Deno.env.get("ORIGINES_AUTORISEES") ||
  "https://dimensionnement.chfee.fr,http://localhost:8080,http://127.0.0.1:8080")
  .split(",").map((s) => s.trim()).filter(Boolean);

function entetesCors(origine: string | null): Record<string, string> {
  return {
    "Access-Control-Allow-Origin": origine && ORIGINES.includes(origine) ? origine : ORIGINES[0],
    "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Vary": "Origin",
  };
}

function reponse(corps: unknown, statut: number, origine: string | null): Response {
  return new Response(JSON.stringify(corps), {
    status: statut,
    headers: { ...entetesCors(origine), "Content-Type": "application/json; charset=utf-8" },
  });
}

class ErreurMetier extends Error {
  constructor(message: string, public statut = 400) { super(message); }
}

// Vérifie la session de l'utilisateur auprès de Supabase Auth (fonctionne avec les anciennes
// et les nouvelles clés du projet, que « Verify JWT » soit activé ou non).
async function verifierSession(req: Request): Promise<void> {
  const auth = req.headers.get("Authorization") || "";
  const apikey = req.headers.get("apikey") || Deno.env.get("SUPABASE_ANON_KEY") || "";
  const base = (Deno.env.get("SUPABASE_URL") || "").replace(/\/+$/, "");
  if (!/^Bearer\s+\S+/.test(auth) || !base) throw new ErreurMetier("Connexion requise", 401);
  const r = await fetch(base + "/auth/v1/user", { headers: { Authorization: auth, apikey } });
  if (!r.ok) throw new ErreurMetier("Session expirée : reconnecte-toi dans « Chantiers »", 401);
}

async function interfast(methode: string, chemin: string, params?: Record<string, string>, corps?: unknown) {
  const cle = Deno.env.get("INTERFAST_API_KEY");
  if (!cle) throw new ErreurMetier("Clé API Interfast non configurée sur le serveur (secret INTERFAST_API_KEY)", 500);
  const url = new URL(INTERFAST_URL + chemin);
  Object.entries(params || {}).forEach(([k, v]) => url.searchParams.set(k, v));
  let r: Response;
  try {
    r = await fetch(url, {
      method: methode,
      headers: { "X-API-KEY": cle, "Accept": "application/json", ...(corps ? { "Content-Type": "application/json" } : {}) },
      body: corps ? JSON.stringify(corps) : undefined,
    });
  } catch (_e) {
    throw new ErreurMetier("Interfast injoignable pour le moment", 502);
  }
  const texte = await r.text();
  let json: any = null;
  try { json = texte ? JSON.parse(texte) : null; } catch (_e) { json = null; }
  if (r.status === 401 || r.status === 403) throw new ErreurMetier("Interfast refuse la clé API (clé invalide ou API non incluse dans l'abonnement)", 502);
  if (!r.ok) {
    const detail = json && (json.message || json.error) ? String(Array.isArray(json.message) ? json.message.join(", ") : (json.message || json.error)) : texte.slice(0, 200);
    throw new ErreurMetier("Interfast a refusé la demande (" + r.status + ") : " + detail, 502);
  }
  return json;
}

const txt = (v: unknown) => (v == null ? "" : String(v)).trim();

function resumeClient(c: any) {
  const a = c.address || {};
  return {
    id: txt(c.id),
    reference: txt(c.reference),
    nom: txt(c.name),
    categorie: txt(c.category),
    type: txt(c.type),
    adresse: [txt(a.address), [txt(a.zipCode), txt(a.city)].filter(Boolean).join(" ")].filter(Boolean).join(", "),
    telephone: txt(c.phoneNumber),
    email: txt(c.email),
  };
}

async function rechercher(nom: string, telephone: string) {
  const vus = new Map<string, ReturnType<typeof resumeClient>>();
  const base = { page: "0", size: "5", archived: "false" };
  const demandes: Promise<any>[] = [];
  if (nom.length >= 2) demandes.push(interfast("GET", "/v1/crm/search", { ...base, name: nom }));
  if (telephone.replace(/\D/g, "").length >= 9) demandes.push(interfast("GET", "/v1/crm/search", { ...base, name: "", phoneNumber: telephone }));
  // Chaque recherche peut échouer seule (ex. recherche par téléphone refusée) : on garde les autres.
  const resultats = await Promise.allSettled(demandes);
  if (resultats.length && resultats.every((r) => r.status === "rejected")) throw (resultats[0] as PromiseRejectedResult).reason;
  for (const r of resultats) {
    if (r.status !== "fulfilled") continue;
    ((r.value && r.value.items) || []).forEach((c: any) => { if (c && c.id != null && !vus.has(String(c.id))) vus.set(String(c.id), resumeClient(c)); });
  }
  return [...vus.values()].slice(0, 8);
}

async function creer(c: any) {
  const client = {
    categorie: txt(c.categorie) === "client" ? "client" : "prospect",
    prenom: txt(c.prenom), nom: txt(c.nom), adresse: txt(c.adresse), codePostal: txt(c.codePostal),
    ville: txt(c.ville), telephone: txt(c.telephone), email: txt(c.email), commentaire: txt(c.commentaire),
  };
  const manquants = [["nom", "Nom"], ["adresse", "Adresse"], ["codePostal", "Code postal"], ["ville", "Ville"]]
    .filter(([k]) => !(client as any)[k]).map(([, l]) => l);
  if (manquants.length) throw new ErreurMetier("À compléter : " + manquants.join(", "));
  if (client.email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(client.email)) throw new ErreurMetier("Adresse email invalide");

  const j = await interfast("POST", "/v1/client/particular", undefined, {
    category: client.categorie,
    lastName: client.nom,
    firstName: client.prenom || undefined,
    email: client.email,
    phoneNumber: client.telephone,
    address: client.adresse,
    zipCode: client.codePostal,
    city: client.ville,
    addressCountry: "FR",
    commentary: client.commentaire,
  });
  const o = (j && (j.client || j.data)) || j || {};
  return { id: txt(o.id ?? o.clientId), reference: txt(o.reference) };
}

Deno.serve(async (req) => {
  const origine = req.headers.get("Origin");
  if (req.method === "OPTIONS") return new Response("ok", { headers: entetesCors(origine) });
  if (req.method !== "POST") return reponse({ erreur: "Méthode non autorisée" }, 405, origine);
  try {
    await verifierSession(req);
    const corps = await req.json().catch(() => ({}));
    if (corps.action === "rechercher") {
      return reponse({ clients: await rechercher(txt(corps.nom), txt(corps.telephone)) }, 200, origine);
    }
    if (corps.action === "creer") {
      return reponse({ client: await creer(corps.client || {}) }, 200, origine);
    }
    throw new ErreurMetier("Action inconnue");
  } catch (e) {
    const statut = e instanceof ErreurMetier ? e.statut : 500;
    const message = e instanceof ErreurMetier ? e.message : "Erreur inattendue du serveur";
    if (!(e instanceof ErreurMetier)) console.error(e);
    return reponse({ erreur: message }, statut, origine);
  }
});
