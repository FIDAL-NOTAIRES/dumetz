// DUMETZ — api/etat.js — version 0.8 (28/12/2026)
// GET /api/etat : dit à la page que le SERVEUR a bien reconnu le propriétaire, et si la base de données répond.
// Ne lit et n'écrit aucune donnée ; les documents gardés en base passent par api/document.js,
// les fiches de données des tuiles par api/fiche.js.
import { verifierProprietaire, refuser } from "./_acces.js";

const VERSION = "0.8";

async function etatBase() {
  if (!process.env.DATABASE_URL) return "absente";          // variable pas encore posée sur le projet
  try {
    const { neon } = await import("@neondatabase/serverless");
    const sql = neon(process.env.DATABASE_URL);
    await sql`SELECT 1`;
    return "ok";
  } catch (e) { console.error("[dumetz] base", e && e.message); return "muette"; }
}

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  if (req.method !== "GET") return res.status(405).json({ erreur: "Méthode refusée." });
  const v = await verifierProprietaire(req);
  if (!v.ok) return refuser(res, v);
  return res.status(200).json({ ok: true, version: VERSION, personne: v.personne, base: await etatBase() });
}
