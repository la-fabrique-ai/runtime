// Les enregistrements de branches de l'hôte (§6.7) : pour chaque branche d'un
// projet, son ticket, sa sous-tâche, sa base et son exécuteur. Ils remplacent
// les clés `user.forge.base.<tâche>` du modèle à un seul dépôt.
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { dirname, join } from "node:path";
import { ForgeError } from "../../../../shared/src/system/context.ts";
import { apiDataDir } from "../config/paths.ts";
import { validateGitRef } from "../../../../shared/src/safe-text/validate.ts";

// `builtOn` : le commit de sa base sur lequel la branche était posée à son
// dernier rendu (null : jamais enregistré).
// `clean` : la dernière paire (pointe de la base, pointe du haut de la pile)
// dont la fusion d'essai était propre : la même paire ne se fusionne pas deux fois.
// `replacing` (T-154) : ce que la branche était AVANT une mission de replacement qui l'a rendue en cours de route (une
// question, un arrêt avec publication) : sa pointe et sa base d'alors, et la pointe que cette publication a posée dans le
// miroir d'équipe (`published`). Le contrôle du rejeu de `done` compare le rendu à CETTE pointe, jamais à ce que l'agent a
// publié lui-même ; elle ne vaut que tant que la branche du miroir est encore `published`.
export type Replacing = { tip: string | null; builtOn: string | null; published: string };
export type BranchRecord = {
  branch: string; repository: string; ticket: string; subtask: string; base: string; executor: string | null;
  builtOn: string | null; clean?: { base: string; top: string } | null; replacing?: Replacing | null;
};

const KEYS = ["base", "branch", "executor", "repository", "subtask", "ticket"];
// Une fiche écrite par la partie 2 n'a pas `builtOn` : elle se lit avec null.
const OPTIONAL = ["builtOn", "clean", "replacing"];

export function branchRecordsPath(): string {
  return join(apiDataDir(), "branches.json");
}

// Validation à la main : un fichier édité ou abîmé doit être refusé en nommant son chemin.
function parse(path: string, text: string): BranchRecord[] {
  const bad = (why: string): ForgeError => new ForgeError(`${path} is not a valid branch records file (${why}): fix or move it`);
  let data: unknown;
  try { data = JSON.parse(text); } catch { throw bad("not valid JSON"); }
  const o = data as { version?: unknown; records?: unknown } | null;
  if (typeof o !== "object" || o === null || o.version !== 1 || !Array.isArray(o.records)) throw bad("expected version 1 and a records list");
  return o.records.map((r: unknown, i: number) => {
    if (typeof r !== "object" || r === null || Array.isArray(r)) throw bad(`record ${i} is not an object`);
    const rec = r as Record<string, unknown>;
    const extra = Object.keys(rec).filter((k) => !KEYS.includes(k));
    if (!KEYS.every((k) => Object.hasOwn(rec, k)) || extra.some((k) => !OPTIONAL.includes(k))) throw bad(`record ${i} has the wrong keys`);
    for (const k of KEYS) {
      if (k === "executor" ? rec[k] !== null && typeof rec[k] !== "string" : typeof rec[k] !== "string") throw bad(`record ${i}: bad ${k}`);
    }
    const builtOn = rec.builtOn ?? null;
    if (builtOn !== null && typeof builtOn !== "string") throw bad(`record ${i}: bad builtOn`);
    const clean = rec.clean ?? null;
    if (clean !== null && (typeof clean !== "object" || typeof (clean as Record<string, unknown>).base !== "string" ||
      typeof (clean as Record<string, unknown>).top !== "string")) throw bad(`record ${i}: bad clean`);
    const rp = rec.replacing ?? null;
    const sha = (v: unknown) => v === null || typeof v === "string";
    if (rp !== null && (typeof rp !== "object" || !sha((rp as Record<string, unknown>).tip) || !sha((rp as Record<string, unknown>).builtOn) ||
      typeof (rp as Record<string, unknown>).published !== "string")) throw bad(`record ${i}: bad replacing`);
    return { ...(rec as Omit<BranchRecord, "builtOn">), builtOn, ...(clean === null ? {} : { clean: clean as { base: string; top: string } }),
      ...(rp === null ? {} : { replacing: rp as Replacing }) };
  });
}

// Un fichier absent est une liste vide.
export function readBranchRecords(path: string = branchRecordsPath()): BranchRecord[] {
  if (!existsSync(path)) return [];
  return parse(path, readFileSync(path, "utf8"));
}

export function branchRecord(repository: string, branch: string, path: string = branchRecordsPath()): BranchRecord | null {
  return readBranchRecords(path).find((r) => r.repository === repository && r.branch === branch) ?? null;
}

// Une seule fiche par `repository` + `branch`. Pas de verrou de fichier :
// assign, release et done (plan 1c Task 5) sont sérialisés par `exclusive()`.
// L'écriture passe par un fichier temporaire du même dossier puis un rename,
// pour qu'un lecteur ne voie jamais un fichier à moitié écrit.
// Une fiche déjà là garde son `builtOn` : seul un rendu le change (setBuiltOn).
export function recordBranch(r: Omit<BranchRecord, "builtOn">, path: string = branchRecordsPath()): void {
  const all = readBranchRecords(path);
  const old = all.find((x) => x.repository === r.repository && x.branch === r.branch);
  const builtOn = old?.builtOn ?? null;
  const records = all.filter((x) => !(x.repository === r.repository && x.branch === r.branch));
  const { branch, repository, ticket, subtask, base, executor } = r;
  records.push({ branch, repository, ticket, subtask, base, executor, builtOn, ...(old?.clean ? { clean: old.clean } : {}), ...(old?.replacing ? { replacing: old.replacing } : {}) });
  write(records, path);
}

// Ne change que le `builtOn` de la fiche ; une branche sans fiche n'en reçoit pas.
export function setBuiltOn(repository: string, branch: string, sha: string, path: string = branchRecordsPath()): void {
  const records = readBranchRecords(path);
  const r = records.find((x) => x.repository === repository && x.branch === branch);
  if (!r) return;
  r.builtOn = sha;
  write(records, path);
}

// Ne change que `replacing` (null l'efface) ; une branche sans fiche n'en reçoit pas.
export function setReplacing(repository: string, branch: string, value: Replacing | null, path: string = branchRecordsPath()): void {
  const records = readBranchRecords(path);
  const r = records.find((x) => x.repository === repository && x.branch === branch);
  if (!r) return;
  if (value === null) delete r.replacing; else r.replacing = value;
  write(records, path);
}

// Ne change que la base de la fiche (la pile a posé la branche sur la branche par défaut après la fusion de celle d'en dessous).
export function setBase(repository: string, branch: string, base: string, path: string = branchRecordsPath()): void {
  const records = readBranchRecords(path);
  const r = records.find((x) => x.repository === repository && x.branch === branch);
  if (!r) return;
  r.base = base;
  write(records, path);
}

// La paire dont la fusion d'essai était propre ; une branche sans fiche n'en reçoit pas.
export function setClean(repository: string, branch: string, clean: { base: string; top: string }, path: string = branchRecordsPath()): void {
  const records = readBranchRecords(path);
  const r = records.find((x) => x.repository === repository && x.branch === branch);
  if (!r) return;
  r.clean = clean;
  write(records, path);
}

function write(records: BranchRecord[], path: string): void {
  const dir = dirname(path);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  chmodSync(dir, 0o700); // un dossier déjà là est resserré aussi
  const tmp = join(dir, `.branches-${randomBytes(6).toString("hex")}.tmp`);
  try {
    writeFileSync(tmp, JSON.stringify({ version: 1, records }, null, 2) + "\n", { mode: 0o600 });
    chmodSync(tmp, 0o600);
    renameSync(tmp, path);
  } catch (e) {
    // Un échec ne laisse pas de fichier temporaire (il contient les fiches).
    rmSync(tmp, { force: true });
    throw e;
  }
}

// Une ligne `<sous-tâche>\t<base>` par branche `agent/<sous-tâche>` du dépôt,
// triées, depuis les enregistrements de branches : la forme que lisent fetch et
// ship (la tâche sans `agent/`, la base `origin/<b>` ou `agent/<x>`). Une base
// qui n'est pas une ref sûre est écartée (safeRef).
// Une valeur qui n'est pas une ref sûre se lit comme « inconnue » : le
// consommateur ne doit jamais recevoir de quoi injecter une option ou un
// séparateur de commande.
export function safeRef(value: unknown): string {
  if (typeof value !== "string") return "";
  try {
    validateGitRef(value);
    return value;
  } catch {
    return "";
  }
}
