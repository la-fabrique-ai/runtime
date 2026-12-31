// Le brouillon d'un brief écrit avec le Pilote (T-262) : un objet de l'hôte, rangé sous
// `.forge/drafts/<identifiant>/`, hors de tout jeu. Un brouillon n'est pas un brief : aucune liste de briefs,
// aucun lien de ticket, aucune copie de mission ne le voit, et aucun agent d'exécution ne le lit. Il ne devient
// un brief que par `depositDraft`, le geste de l'humain, qui passe par la voie d'un envoi du poste
// (`pushEntries` : le même verrou, les mêmes numéros de version, les mêmes refus).
//
// Ce que l'agent ne donne jamais : l'identifiant (tiré ici), un nom de fichier (ils sont fixes : `draft.json`
// et le dossier `attachments/`, vide jusqu'à T-264), un chemin. Le texte est celui d'un agent : jamais
// interprété ni exécuté ici, refusé s'il porte un secret ou un caractère de contrôle (jamais masqué).
//
// États : `writing`, `asking`, `ready` ; `deposited` et `deleted` sont des fins : le brouillon n'existe plus.
// Aucune suppression automatique : la lecture rend la date de la dernière écriture.
import { randomUUID } from "node:crypto";
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ForgeError } from "../../../../shared/src/system/context.ts";
import { isBriefPath, isSetName, writeAtomic } from "../../../../shared/src/ticket/brief-links.ts";
import { prSecretProblems } from "../../../../shared/src/safe-text/pr-secrets.ts";
import { stripInvisible } from "../../../../shared/src/safe-text/pr-text.ts";
import { printableText } from "../../../../shared/src/safe-text/printable.ts";
import { writeArchive } from "../../../../shared/src/workstation-api/briefs-archive.ts";
import { pushEntries } from "./receive.ts";
import { withBriefsLock } from "./versions.ts";
import { BRIEF_TEXT_MAX, readable } from "./write.ts";

export const DRAFT_TITLE_MAX = 200;
export const DRAFTS_MAX = 50;
// Le nom du brief déposé (sans `.md`) : borné, pour rester un chemin de brief court.
export const DRAFT_NAME_MAX = 60;

export type DraftState = "writing" | "asking" | "ready";
export type Draft = {
  id: string; title: string; text: string; state: DraftState; revision: number;
  createdAt: string; updatedAt: string;
  // Les pièces jointes (T-264) : le dossier est réservé, il reste vide.
  attachments: string[];
};
export type DraftSummary = Omit<Draft, "text">;

const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
export const isDraftId = (s: unknown): s is string => typeof s === "string" && ID.test(s);

const draftsRoot = (store: string): string => join(store, ".forge", "drafts");
const draftDir = (store: string, id: string): string => join(draftsRoot(store), id);
const FILE = "draft.json";
const ATTACHMENTS = "attachments";

const refuse = (why: string) => new ForgeError(`draft: ${why}`);

// Les contrôles d'un texte d'agent : jamais de caractère de contrôle (hors saut de ligne et tabulation), jamais
// un secret ; le motif est dit, jamais la valeur.
function checkText(what: string, s: string, singleLine: boolean): void {
  if (printableText(s) !== s) throw refuse(`${what} holds control characters (escape sequences are refused)`);
  if (singleLine && (/[\n\t]/.test(s) || stripInvisible(s) !== s)) throw refuse(`${what} must be one line of plain characters`);
  const problems = prSecretProblems(s);
  if (problems.length > 0) throw refuse(`${what} is refused: ${problems.join("; ")}`);
}

function checked(title: unknown, text: unknown): { title: string; text: string } {
  if (typeof title !== "string" || title.trim() === "") throw refuse("title must be a non-empty text");
  if ([...title].length > DRAFT_TITLE_MAX) throw refuse(`title is longer than ${DRAFT_TITLE_MAX} characters`);
  if (typeof text !== "string" || text.trim() === "") throw refuse("text must be a non-empty text");
  if (Buffer.byteLength(text, "utf8") > BRIEF_TEXT_MAX) throw refuse(`text is longer than ${BRIEF_TEXT_MAX} bytes`);
  checkText("title", title, true);
  checkText("text", text, false);
  return { title: title.trim(), text };
}

type Stored = { version: 1 } & Omit<Draft, "attachments">;

function load(store: string, id: string): Draft | null {
  if (!isDraftId(id)) throw refuse("the identifier is not a draft identifier");
  const dir = draftDir(store, id);
  // Un vrai dossier, jamais un lien.
  if (lstatSync(dir, { throwIfNoEntry: false })?.isDirectory() !== true) return null;
  let v: Partial<Stored>;
  try {
    v = JSON.parse(readFileSync(join(dir, FILE), "utf8")) as Partial<Stored>;
  } catch {
    throw refuse(`draft ${id} is damaged (${FILE} cannot be read)`);
  }
  if (v.version !== 1 || v.id !== id || typeof v.title !== "string" || typeof v.text !== "string" ||
    !(v.state === "writing" || v.state === "asking" || v.state === "ready") || !Number.isSafeInteger(v.revision) ||
    typeof v.createdAt !== "string" || typeof v.updatedAt !== "string") {
    throw refuse(`draft ${id} is damaged (${FILE} is not a draft)`);
  }
  const attachments = existsSync(join(dir, ATTACHMENTS)) ? readdirSync(join(dir, ATTACHMENTS)).sort() : [];
  return { id, title: v.title, text: v.text, state: v.state, revision: v.revision!, createdAt: v.createdAt, updatedAt: v.updatedAt, attachments };
}

function save(store: string, d: Draft): void {
  const dir = draftDir(store, d.id);
  mkdirSync(join(dir, ATTACHMENTS), { recursive: true, mode: 0o755 });
  const { attachments: _a, ...rest } = d;
  writeAtomic(join(dir, FILE), `${JSON.stringify({ version: 1, ...rest } satisfies Stored, null, 2)}\n`);
}

const idsOf = (store: string): string[] =>
  existsSync(draftsRoot(store)) ? readdirSync(draftsRoot(store)).filter((n) => isDraftId(n) && lstatSync(draftDir(store, n)).isDirectory()).sort() : [];

const summary = ({ text: _t, ...rest }: Draft): DraftSummary => rest;

/** `drafts.list` : chaque brouillon sans son texte, le plus récemment écrit en premier. */
export function listDrafts(store: string): DraftSummary[] {
  return idsOf(store).map((id) => load(store, id)).filter((d): d is Draft => d !== null).map(summary)
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt) || a.id.localeCompare(b.id));
}

/** `drafts.read` : le brouillon entier, ou null s'il n'existe pas (ou plus). */
export function readDraft(store: string, id: string): Draft | null {
  return load(store, id);
}

/** Crée un brouillon (`writing`, révision 1) : l'identifiant est tiré ici. Refusé au-delà de 50 brouillons. */
export function createDraft(store: string, input: { title: unknown; text: unknown }, now: Date): Draft {
  const { title, text } = checked(input.title, input.text);
  return withBriefsLock(store, () => readable(() => {
    if (idsOf(store).length >= DRAFTS_MAX) {
      throw refuse(`there are already ${DRAFTS_MAX} drafts: deposit or delete a draft before writing a new one`);
    }
    mkdirSync(draftsRoot(store), { recursive: true, mode: 0o755 });
    const at = now.toISOString();
    const d: Draft = { id: randomUUID(), title, text, state: "writing", revision: 1, createdAt: at, updatedAt: at, attachments: [] };
    save(store, d);
    return d;
  }));
}

/** Remplace le titre et le texte. Le brouillon repasse à `writing` ; la révision monte si le titre ou le texte change. */
export function writeDraft(store: string, id: string, input: { title: unknown; text: unknown }, now: Date): Draft {
  const { title, text } = checked(input.title, input.text);
  return withBriefsLock(store, () => readable(() => {
    const old = load(store, id);
    if (old === null) throw refuse(`no draft ${id}`);
    const changed = old.title !== title || old.text !== text;
    const d: Draft = { ...old, title, text, state: "writing", revision: old.revision + (changed ? 1 : 0), updatedAt: now.toISOString() };
    save(store, d);
    return d;
  }));
}

/** Le Pilote dit qu'il attend une réponse (`asking`) ou qu'il a fini (`ready`) ; ni le texte ni la révision ne bougent. */
export function markDraft(store: string, id: string, state: "asking" | "ready", now: Date): Draft {
  if (state !== "asking" && state !== "ready") throw refuse("a draft is marked asking or ready");
  return withBriefsLock(store, () => readable(() => {
    const old = load(store, id);
    if (old === null) throw refuse(`no draft ${id}`);
    const d: Draft = { ...old, state, updatedAt: now.toISOString() };
    save(store, d);
    return d;
  }));
}

/** La suppression (fin `deleted`). Le geste est confirmé en deux temps par l'appelant : ici, il écrit. Rend faux si le brouillon n'existait pas. */
export function deleteDraft(store: string, id: string): boolean {
  if (!isDraftId(id)) throw refuse("the identifier is not a draft identifier");
  return withBriefsLock(store, () => {
    // Sans lire le fichier : un brouillon abîmé se supprime aussi.
    const gone = lstatSync(draftDir(store, id), { throwIfNoEntry: false }) !== undefined;
    rmSync(draftDir(store, id), { recursive: true, force: true });
    return gone;
  });
}

/** Le nom du brief d'un titre : minuscules, tirets, `.md`, borné ; refusé sans lettre ni chiffre. Jamais un nom donné par un agent. */
export function briefNameOf(title: string): string {
  const slug = title.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase()
    .replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, DRAFT_NAME_MAX).replace(/-+$/g, "");
  const name = `${slug}.md`;
  if (slug === "" || !isBriefPath(name)) throw refuse("the title holds no letter or digit to name the brief after: rename the draft");
  return name;
}

export type Deposited =
  | { outcome: "deposited"; set: string; brief: string; version: number; replayed: boolean; draftKept: boolean }
  | { outcome: "stale"; draft: Draft };

/**
 * Déposer : le geste de l'humain. `revision` est celle qu'il a lue ; si elle a monté, rien n'est écrit et la
 * nouvelle version est rendue. Le brouillon devient un fichier `.md` à la racine du jeu `set`, par `pushEntries`
 * (la voie d'un envoi du poste) : non marqué du Pilote, sans option. Une entrée du même nom, d'un autre texte,
 * refuse (jamais d'écrasement). Rejoué après une coupure, il reconnaît le brief écrit à la même empreinte et
 * ne fait que retirer le brouillon.
 */
export function depositDraft(store: string, id: string, revision: number, set: string): Deposited {
  if (!isSetName(set)) throw refuse(`${JSON.stringify(set)} is not a brief set name (lower-case words and dashes)`);
  const d = load(store, id);
  if (d === null) throw refuse(`no draft ${id}`);
  if (d.revision !== revision) return { outcome: "stale", draft: d };
  // Les contrôles s'appliquent aussi au dépôt : un brouillon d'un hôte plus ancien ou abîmé ne passe pas.
  checked(d.title, d.text);
  const brief = briefNameOf(d.title);
  const target = join(store, set, brief);
  const existing = lstatSync(target, { throwIfNoEntry: false });
  const same = existing?.isFile() === true && readFileSync(target, "utf8") === d.text;
  if (existing !== undefined && !same) throw refuse(`the set ${set} already holds a brief named ${brief}: rename the draft (the Pilot changes its title) or deposit it in another set`);
  let version = 0;
  if (!same) {
    const tmp = mkdtempSync(join(tmpdir(), "forge-draft-"));
    try {
      writeFileSync(join(tmp, brief), d.text, { flag: "wx", mode: 0o644 });
      writeArchive(join(tmp, "brief.tar"), tmp, [brief]);
      const pushed = pushEntries(store, set, join(tmp, "brief.tar"), { [brief]: null });
      version = pushed.entries[brief]!.version;
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  }
  // Le brouillon part, sauf si le Pilote l'a réécrit depuis la lecture : ce texte-là n'a pas été lu, il reste.
  const draftKept = withBriefsLock(store, () => {
    const now = load(store, id);
    if (now === null || now.revision !== revision) return now !== null;
    rmSync(draftDir(store, id), { recursive: true, force: true });
    return false;
  });
  return { outcome: "deposited", set, brief, version, replayed: same, draftKept };
}
