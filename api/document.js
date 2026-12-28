// DUMETZ — api/document.js — socle 0.5 (28/12/2026) — documents personnels gardés dans la base
//
// Arbitrage du 28/12/2026 (JFD) : la CARTE DE MUTUELLE est rangée dans la base de l'appli, pour être disponible sur tous
// ses appareils sans la rajouter sur chacun. Ce n'est pas un document médical ; les documents médicaux, eux, restent
// HORS de cette base tant que l'hébergement n'a pas été vérifié : la liste CLES ci-dessous n'admet que la carte.
//
// Seconde protection, demandée le même jour : l'image est CHIFFRÉE DANS LE NAVIGATEUR par un code à 6 chiffres choisi par
// le propriétaire (AES-GCM, clé tirée du code par PBKDF2) AVANT d'être envoyée. Le serveur ne reçoit, ne garde et ne rend
// que ce contenu chiffré : il ne connaît ni le code ni l'image, et refuse tout dépôt qui ne se présente pas comme chiffré.
//
// Chaque appel repasse par le contrôle du propriétaire (api/_acces.js) : sans sa connexion, rien n'est lu ni écrit.
// Le dépôt étant public, ce fichier ne contient aucune donnée : l'image vit dans la base, et nulle part ailleurs.
//
//   GET    /api/document?cle=carte-mutuelle&info=1  → { present, maj, type, taille }          (sans l'image)
//   GET    /api/document?cle=carte-mutuelle         → { present, maj, type, donnees }         (contenu chiffré, en base64)
//   PUT    /api/document   { cle, type, donnees }    → { ok, maj }                             (dépose ou remplace)
//   DELETE /api/document?cle=carte-mutuelle         → { ok }                                  (retire)
import { verifierProprietaire, refuser } from "./_acces.js";

const CLES = new Set(["carte-mutuelle"]);
const TYPE_CHIFFRE = "application/x-dumetz-chiffre";
const ENTETE = "RE1aM";                        // début, en base64, des quatre octets « DMZ1 » qui ouvrent le contenu chiffré par la page
const TAILLE_MAX = 3 * 1024 * 1024 + 4096;     // 3 Mo d'image (la page réduit les photos plus lourdes) + l'enveloppe du chiffrement

export const _essai = { sql: null };           // pour les essais hors ligne : une fausse base
let pret = false;
async function base() {
  if (_essai.sql) return _essai.sql;
  if (!process.env.DATABASE_URL) return null;
  const { neon } = await import("@neondatabase/serverless");
  const sql = neon(process.env.DATABASE_URL);
  if (!pret) {
    await sql`CREATE TABLE IF NOT EXISTS documents (cle text PRIMARY KEY, type text NOT NULL, donnees text NOT NULL, taille integer NOT NULL, maj timestamptz NOT NULL DEFAULT now())`;
    pret = true;
  }
  return sql;
}
const horodatage = (l) => String(l.maj_ms);

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  const v = await verifierProprietaire(req);
  if (!v.ok) return refuser(res, v);

  const corps = req.body && typeof req.body === "object" ? req.body : {};
  const cle = String((req.method === "PUT" ? corps.cle : req.query && req.query.cle) || "");
  if (!CLES.has(cle)) return res.status(400).json({ erreur: "Document inconnu." });

  let sql;
  try { sql = await base(); } catch (e) { console.error("[dumetz] base", e && e.message); return res.status(503).json({ erreur: "La base de données ne répond pas." }); }
  if (!sql) return res.status(503).json({ erreur: "La base de données n'est pas branchée." });

  try {
    if (req.method === "GET") {
      const info = String((req.query && req.query.info) || "") === "1";
      const l = info
        ? await sql`SELECT type, taille, (extract(epoch from maj) * 1000)::bigint AS maj_ms FROM documents WHERE cle = ${cle}`
        : await sql`SELECT type, taille, donnees, (extract(epoch from maj) * 1000)::bigint AS maj_ms FROM documents WHERE cle = ${cle}`;
      if (!l.length) return res.status(200).json({ present: false });
      const r = { present: true, maj: horodatage(l[0]), type: l[0].type, taille: Number(l[0].taille) };
      if (!info) r.donnees = l[0].donnees;
      return res.status(200).json(r);
    }
    if (req.method === "PUT") {
      const type = String(corps.type || ""), donnees = String(corps.donnees || "");
      if (type !== TYPE_CHIFFRE || !donnees.startsWith(ENTETE)) return res.status(400).json({ erreur: "Seul un document chiffré par l'appli est accepté." });
      if (!/^[A-Za-z0-9+/]+={0,2}$/.test(donnees)) return res.status(400).json({ erreur: "Document illisible." });
      const taille = Math.floor(donnees.length * 3 / 4) - (donnees.endsWith("==") ? 2 : donnees.endsWith("=") ? 1 : 0);
      if (taille > TAILLE_MAX) return res.status(413).json({ erreur: "Document trop lourd (3 Mo au plus)." });
      const l = await sql`INSERT INTO documents (cle, type, donnees, taille, maj) VALUES (${cle}, ${type}, ${donnees}, ${taille}, now())
        ON CONFLICT (cle) DO UPDATE SET type = EXCLUDED.type, donnees = EXCLUDED.donnees, taille = EXCLUDED.taille, maj = now()
        RETURNING (extract(epoch from maj) * 1000)::bigint AS maj_ms`;
      return res.status(200).json({ ok: true, maj: horodatage(l[0]) });
    }
    if (req.method === "DELETE") {
      await sql`DELETE FROM documents WHERE cle = ${cle}`;
      return res.status(200).json({ ok: true });
    }
    return res.status(405).json({ erreur: "Méthode refusée." });
  } catch (e) {
    console.error("[dumetz] document", e && e.message);
    return res.status(503).json({ erreur: "La base de données ne répond pas." });
  }
}
