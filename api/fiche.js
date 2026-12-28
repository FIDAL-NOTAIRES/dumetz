// DUMETZ — api/fiche.js — version 0.6 (28/12/2026) — fiches de données des tuiles, gardées dans la base
//
// Le dépôt est public : aucune donnée personnelle n'est écrite dans le code. Les données d'une tuile (pour le VIAGER :
// la désignation du bien, la rente et ses indices, le prêt) vivent dans la base, sous la forme d'une « fiche » que le
// propriétaire dépose ou met à jour depuis la page. Le code ne contient que la mise en forme et les calculs.
//
// Chaque appel repasse par le contrôle du propriétaire (api/_acces.js) : sans sa connexion, rien n'est lu ni écrit.
//
//   GET /api/fiche?cle=viager          → { present, maj, donnees }
//   PUT /api/fiche   { cle, donnees }   → { ok, maj }                  (dépose ou remplace ; « donnees » est un objet)
import { verifierProprietaire, refuser } from "./_acces.js";

const CLES = new Set(["viager"]);
const TAILLE_MAX = 60 * 1024;                  // une fiche est un texte court ; au-delà, c'est une erreur de collage

export const _essai = { sql: null };           // pour les essais hors ligne : une fausse base
let pret = false;
async function base() {
  if (_essai.sql) return _essai.sql;
  if (!process.env.DATABASE_URL) return null;
  const { neon } = await import("@neondatabase/serverless");
  const sql = neon(process.env.DATABASE_URL);
  if (!pret) {
    await sql`CREATE TABLE IF NOT EXISTS fiches (cle text PRIMARY KEY, donnees text NOT NULL, maj timestamptz NOT NULL DEFAULT now())`;
    pret = true;
  }
  return sql;
}

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  const v = await verifierProprietaire(req);
  if (!v.ok) return refuser(res, v);

  const corps = req.body && typeof req.body === "object" ? req.body : {};
  const cle = String((req.method === "PUT" ? corps.cle : req.query && req.query.cle) || "");
  if (!CLES.has(cle)) return res.status(400).json({ erreur: "Fiche inconnue." });

  let sql;
  try { sql = await base(); } catch (e) { console.error("[dumetz] base", e && e.message); return res.status(503).json({ erreur: "La base de données ne répond pas." }); }
  if (!sql) return res.status(503).json({ erreur: "La base de données n'est pas branchée." });

  try {
    if (req.method === "GET") {
      const l = await sql`SELECT donnees, (extract(epoch from maj) * 1000)::bigint AS maj_ms FROM fiches WHERE cle = ${cle}`;
      if (!l.length) return res.status(200).json({ present: false });
      let donnees = null;
      try { donnees = JSON.parse(l[0].donnees); } catch (e) { donnees = null; }
      return res.status(200).json({ present: true, maj: String(l[0].maj_ms), donnees });
    }
    if (req.method === "PUT") {
      const d = corps.donnees;
      if (!d || typeof d !== "object" || Array.isArray(d)) return res.status(400).json({ erreur: "Fiche illisible." });
      const texte = JSON.stringify(d);
      if (Buffer.byteLength(texte, "utf8") > TAILLE_MAX) return res.status(413).json({ erreur: "Fiche trop longue." });
      const l = await sql`INSERT INTO fiches (cle, donnees, maj) VALUES (${cle}, ${texte}, now())
        ON CONFLICT (cle) DO UPDATE SET donnees = EXCLUDED.donnees, maj = now()
        RETURNING (extract(epoch from maj) * 1000)::bigint AS maj_ms`;
      return res.status(200).json({ ok: true, maj: String(l[0].maj_ms) });
    }
    return res.status(405).json({ erreur: "Méthode refusée." });
  } catch (e) {
    console.error("[dumetz] fiche", e && e.message);
    return res.status(503).json({ erreur: "La base de données ne répond pas." });
  }
}
