// DUMETZ — api/_acces.js — socle 0.1 (27/12/2026) — vérification du PROPRIÉTAIRE côté serveur
//
// DUMETZ est l'appli personnelle de Jean-François Dumetz. Arbitrage du 27/12/2026 : on y entre par la connexion de la
// PLATEFORME (CARNET : initiales, mot de passe, code du téléphone), et l'accès est RÉSERVÉ À LUI SEUL.
//
// Le voile de la page ne protège que l'écran. Ici, chaque fonction du serveur redemande à CARNET, de serveur à serveur,
// qui présente la connexion (action « p_moi », la même que dans les autres outils), et n'ouvre que si DEUX conditions
// sont réunies :
//   1) CARNET reconnaît l'ADMINISTRATEUR GÉNÉRAL (profil « Admin général » allumé) ;
//   2) le NOM de la personne est celui du propriétaire (« DUMETZ » ; variable PROPRIETAIRE_NOM pour le changer).
// La seconde condition tient même si un autre administrateur général était créé un jour dans CARNET.
//
// Aucun secret partagé, aucune variable obligatoire : seul CARNET sait lire une connexion.
//   CARNET_URL (facultatif) — adresse de CARNET ; à défaut https://carnet-ivory.vercel.app
//
// Réponse de CARNET gardée DEUX minutes en mémoire. Si CARNET ne répond pas, l'appel est REFUSÉ : ici, pas de repli sur
// d'anciens droits ; dans le doute, on n'ouvre pas.
//
// Le fichier commence par un tiret bas : Vercel n'en fait pas une adresse publique.

const CARNET = String(process.env.CARNET_URL || "https://carnet-ivory.vercel.app").replace(/\/+$/, "").replace(/\/api\/carnet$/, "") + "/api/carnet";
const FRAIS_MS = 2 * 60 * 1000;
const DELAI_MS = 8000;
const MEMOIRE_MAX = 20;
const memoire = new Map();          // connexion → { le, admin, provisoire, personne }

const sansAccents = (t) => String(t || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim().toLowerCase();
const NOM_PROPRIETAIRE = () => sansAccents(process.env.PROPRIETAIRE_NOM || "dumetz");

const refus = (code, message, expire) => ({ ok: false, code, message, expire: !!expire });

async function interrogerCarnet(jeton) {
  let r;
  try {
    r = await fetch(CARNET, { method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "p_moi", jeton }), signal: AbortSignal.timeout(DELAI_MS) });
  } catch { return { muet: true }; }
  if (r.status >= 500) return { muet: true };
  const d = await r.json().catch(() => null);
  if (r.status === 423) return { ferme: true, message: (d && d.erreur) || "L'étude est fermée." };
  if (!r.ok) return { refuse: true };
  if (!d || typeof d !== "object") return { muet: true };
  return { le: Date.now(), admin: d.admin_general === true, provisoire: !!d.provisoire, personne: d.personne || null };
}

// Rend { ok: true, personne } ou { ok: false, code, message, expire }.
export async function verifierProprietaire(req) {
  const jeton = String((req.headers && req.headers["x-carnet-jeton"]) || "");
  const m = /^p\.(\d+)\.(\d+)\.[A-Za-z0-9_-]+$/.exec(jeton);
  if (!m) return refus(401, "Connexion absente : connectez-vous.", true);
  if (Number(m[2]) < Date.now()) return refus(401, "Connexion expirée, reconnectez-vous.", true);

  let v = memoire.get(jeton);
  if (!v || Date.now() - v.le > FRAIS_MS) {
    memoire.delete(jeton);
    const n = await interrogerCarnet(jeton);
    if (n.refuse) return refus(401, "Connexion expirée, reconnectez-vous.", true);
    if (n.ferme) return refus(423, n.message);
    if (n.muet) return refus(503, "Le service de connexion ne répond pas : l'accès ne peut pas être vérifié. Réessayez dans un moment.");
    v = n;
    if (memoire.size >= MEMOIRE_MAX) memoire.delete(memoire.keys().next().value);
    memoire.set(jeton, v);
  }
  if (v.provisoire) return refus(403, "Mot de passe encore provisoire : choisissez d'abord votre mot de passe dans PLATEFORME.");
  const nom = sansAccents(v.personne && v.personne.nom);
  if (!v.admin || !nom || nom !== NOM_PROPRIETAIRE()) return refus(403, "Cette appli est privée.");
  return { ok: true, personne: v.personne };
}

// Réponse de refus commune aux fonctions : l'en-tête X-Acces dit à la page de redemander la connexion.
export function refuser(res, v) {
  res.setHeader("X-Acces", "carnet");
  res.setHeader("Cache-Control", "no-store");
  return res.status(v.code).json({ erreur: v.message, expire: !!v.expire });
}

// pour les essais hors ligne
export function _viderMemoire() { memoire.clear(); }
