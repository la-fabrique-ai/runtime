// Le dernier sommet signé que chaque branche livrée a eu sur GitHub, tel que le poste de l'humain l'a dit à l'hôte
// en livrant (T-182). Un second poste, sans la trace locale de `forge ship`, le demande avant de décider : si GitHub porte
// exactement ce sommet, la branche a été livrée par l'humain et le bail du push est cette valeur.
//
// Ce que l'hôte garde : par branche `agent/<sous-tâche>`, UN sommet (40 chiffres hexadécimaux) et le moment où il l'a reçu.
// Un seul suffit : le bail d'un push ne porte que sur la dernière valeur que le poste a poussée ; un historique serait
// une donnée de plus à protéger.
//
// Gardé que le geste « livré » soit accepté ou refusé (T-198) : le sommet dit ce que GitHub porte, pas ce que le ticket est.
//
// Qui écrit, qui lit : seul le canal de l'humain (`forge-host team shipped` et `shipped-tips`, lancés par SSH sur l'hôte).
// Le fichier est dans le dossier de données de l'hôte, hors de tout conteneur : aucun verbe de l'API des conteneurs, du
// canal du Pilote ni de celui de l'orchestrateur ne l'écrit, ne le change ni ne le lit. Ce que le poste envoie est une
// demande : forme vérifiée à la lettre, jamais un chemin, un nom de réf ni une commande.
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { dirname, join } from "node:path";
import { ForgeError } from "../../../../shared/src/system/context.ts";
import { apiDataDir } from "../config/paths.ts";

export type ShippedTip = { tip: string; at: string };
export type TipClaim = { branch: string; tip: string };

// Une branche du projet : `agent/<sous-tâche>`, et rien d'autre (jamais main, jamais un chemin).
export const TIP_BRANCH = /^agent\/[A-Z][A-Z0-9]*-[1-9][0-9]{0,8}\.[1-9][0-9]{0,8}$/;
export const TIP_SHA = /^[0-9a-f]{40}$/;
export const TIPS_MAX = 100;

export const shippedTipsPath = (): string => join(apiDataDir(), "shipped-tips.json");

// Les sommets qu'un poste dit avoir poussés : [{branch, tip}], exactement. Une autre forme est refusée en entier.
export function parseTipClaims(v: unknown): TipClaim[] | null {
  if (!Array.isArray(v) || v.length > TIPS_MAX) return null;
  const out: TipClaim[] = [];
  for (const x of v) {
    if (typeof x !== "object" || x === null || Array.isArray(x)) return null;
    const o = x as Record<string, unknown>;
    if (Object.keys(o).length !== 2 || typeof o.branch !== "string" || typeof o.tip !== "string") return null;
    if (!TIP_BRANCH.test(o.branch) || !TIP_SHA.test(o.tip)) return null;
    if (out.some((c) => c.branch === o.branch)) return null;
    out.push({ branch: o.branch, tip: o.tip });
  }
  return out;
}

// Les branches qu'un poste demande : une liste de noms de branches du projet, sans doublon.
export function parseBranchList(v: unknown): string[] | null {
  if (!Array.isArray(v) || v.length > TIPS_MAX) return null;
  if (!v.every((b) => typeof b === "string" && TIP_BRANCH.test(b)) || new Set(v).size !== v.length) return null;
  return v as string[];
}

function readAll(path: string): Record<string, ShippedTip> {
  if (!existsSync(path)) return {};
  const bad = (why: string): ForgeError => new ForgeError(`${path} is not a valid shipped tips file (${why}): fix or move it`);
  let data: unknown;
  try { data = JSON.parse(readFileSync(path, "utf8")); } catch { throw bad("not valid JSON"); }
  const o = data as { version?: unknown; tips?: unknown } | null;
  if (typeof o !== "object" || o === null || o.version !== 1 || typeof o.tips !== "object" || o.tips === null || Array.isArray(o.tips)) {
    throw bad("expected version 1 and a tips map");
  }
  const out: Record<string, ShippedTip> = {};
  for (const [branch, t] of Object.entries(o.tips as Record<string, unknown>)) {
    const e = t as Record<string, unknown> | null;
    if (!TIP_BRANCH.test(branch) || typeof e !== "object" || e === null || typeof e.tip !== "string" || !TIP_SHA.test(e.tip) ||
      typeof e.at !== "string" || Number.isNaN(Date.parse(e.at))) throw bad(`bad entry ${JSON.stringify(branch).slice(0, 40)}`);
    out[branch] = { tip: e.tip, at: e.at };
  }
  return out;
}

// Ce que l'hôte garde pour ces branches (seulement celles qu'il a).
export function readShippedTips(branches: string[], path: string = shippedTipsPath()): Record<string, ShippedTip> {
  const all = readAll(path);
  const out: Record<string, ShippedTip> = {};
  for (const b of branches) if (Object.hasOwn(all, b)) out[b] = all[b]!;
  return out;
}

// Écrit ce que la livraison vient de pousser : le dernier sommet de chaque branche remplace le précédent. Fichier
// temporaire du même dossier puis rename : un arrêt ne laisse jamais un fichier à moitié écrit.
export function recordShippedTips(claims: TipClaim[], at: Date, path: string = shippedTipsPath()): void {
  if (claims.length === 0) return;
  const all = readAll(path);
  for (const c of claims) all[c.branch] = { tip: c.tip, at: at.toISOString() };
  const dir = dirname(path);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  chmodSync(dir, 0o700);
  const tmp = join(dir, `.shipped-tips-${randomBytes(6).toString("hex")}.tmp`);
  try {
    writeFileSync(tmp, JSON.stringify({ version: 1, tips: all }, null, 2) + "\n", { mode: 0o600 });
    chmodSync(tmp, 0o600);
    renameSync(tmp, path);
  } catch (e) {
    rmSync(tmp, { force: true });
    throw e;
  }
}
