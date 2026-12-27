// Ce que l'hôte écrit dans le dossier des briefs à la demande de
// l'orchestrateur (relecture de la PR 215, point 1). Le contrôle monte ce
// dossier en lecture seule : l'hôte est le seul à y écrire. Il refait ici
// toutes les vérifications du canal, écrit, hache, tient les marques du Pilote
// et les liens, et rend ce que le canal doit répondre.
import { createHash } from "node:crypto";
import { lstatSync, mkdirSync, readFileSync, unlinkSync } from "node:fs";
import { dirname, join } from "node:path";
import { recordChange } from "./changes.ts";
import { followBriefOptions } from "./options.ts";
import { bumpVersions, entryOf, readVersions, withBriefsLock } from "./versions.ts";
import { ForgeError } from "../../../../shared/src/system/context.ts";
import { lineCount, linePath, lineSet } from "../sessions/pilot-lines.ts";
import {
  BRIEF_PATH_BYTES, briefFile, hashBrief, isBriefPath, isSetName, readLinks, readPilotMarks, setTotals, splitStorePath, ticketsOf, writeAtomic, writeLinks,
  writePilotMarks, type BriefLink,
} from "../../../../shared/src/ticket/brief-links.ts";
import { isTicketId } from "../../../../shared/src/ticket/model.ts";
import { entryHash } from "../../../../shared/src/ticket/brief-options.ts";
import { bodyOf, sameColumnsIn, studioHeaderOf } from "../../../../shared/src/ticket/envelope.ts";
import { sameButFileLinks } from "../../../../shared/src/ticket/file-links.ts";

export const BRIEF_TEXT_MAX = 1_048_576;
export const SET_FILES_MAX = 5000;
export const SET_BYTES_MAX = 209_715_200;
const LINKS_MAX = 50;

// Les fichiers et les dossiers de l'hôte s'écrivent lisibles par le groupe et
// les autres, quel que soit l'umask : le contrôle les lit par son groupe.
export function readable<T>(fn: () => T): T {
  const old = process.umask(0o022);
  try {
    return fn();
  } finally {
    process.umask(old);
  }
}

// `write-brief` : le texte, tel quel, dans le jeu (créé s'il manque), marqué
// comme écrit par le Pilote ; les liens des tickets qui le tiennent prennent le
// nouveau hash. Rend les tickets qui pointent vers le fichier.
export function writeBriefOnHost(store: string, set: unknown, path: unknown, text: unknown): { tickets: string[]; bytes: number } {
  if (!isSetName(set)) throw new ForgeError("brief-write: set must be a brief set name (lower-case words and dashes)");
  if (!isBriefPath(path) || !path.endsWith(".md")) {
    throw new ForgeError(`brief-write: path must be a path of a brief set ending in .md (at most ${BRIEF_PATH_BYTES} bytes, never under .forge)`);
  }
  if (typeof text !== "string" || text.trim() === "") throw new ForgeError("brief-write: text must be a non-empty text");
  const bytes = Buffer.byteLength(text, "utf8");
  if (bytes > BRIEF_TEXT_MAX) throw new ForgeError(`brief-write: text is longer than ${BRIEF_TEXT_MAX} bytes`);
  // Aucun lien sur le chemin : chaque dossier qui existe en est un vrai.
  const parts = [set, ...path.split("/")];
  let at = store;
  for (const [i, name] of parts.entries()) {
    at = join(at, name);
    const st = lstatSync(at, { throwIfNoEntry: false });
    if (st === undefined) break;
    if (i < parts.length - 1 ? !st.isDirectory() : !st.isFile()) throw new ForgeError(`brief-write: ${set}/${path} is not a file the Pilot can write`);
  }
  const target = join(store, set, path);
  const old = lstatSync(target, { throwIfNoEntry: false });
  const totals = setTotals(store, set);
  if (totals.files + (old ? 0 : 1) > SET_FILES_MAX || totals.bytes - (old?.size ?? 0) + bytes > SET_BYTES_MAX) {
    throw new ForgeError(`brief-write: the set ${set} would be over its bounds (${SET_FILES_MAX} files, ${SET_BYTES_MAX / 1_048_576} MiB)`);
  }
  const storePath = `${set}/${path}`;
  return withBriefsLock(store, () => readable(() => {
    const before = hashBrief(store, storePath);
    mkdirSync(dirname(target), { recursive: true, mode: 0o755 });
    writeAtomic(target, text);
    const hash = hashBrief(store, storePath)!;
    // Le numéro de version du brief monte quand le fichier change (T-41).
    const version = hash !== before ? bumpVersions(store, set, [entryOf(path)])[entryOf(path)]! : (readVersions(store, set)[entryOf(path)] ?? 0);
    writePilotMarks(store, set, { ...readPilotMarks(store, set), [path]: hash });
    const tickets = ticketsOf(store, storePath);
    for (const t of tickets) writeLinks(store, t, readLinks(store, t).map((l) => (l.path === storePath ? { path: l.path, hash, version } : l)));
    return { tickets, bytes };
  }));
}

// `same` : le brief n'a pas changé. Le fichier a déjà ce texte, ou seul son en-tête `studio-` a été réécrit
// (le corps est le même) ; `hash` est alors celui du fichier tel qu'il est maintenant, et `change` dit les tickets
// dont une colonne a bougé.
export type Synced = {
  outcome: "written" | "moved" | "same"; hash: string | null;
  change: { number: number; tickets: { ticket: string; paths: string[] }[] } | null;
};

// `brief-sync` (spec de la synchro des briefs avec le Studio, §5.4) : ce qu'un
// document du Studio met dans le jeu, ou retire (`text` null). L'hôte n'écrit
// que si le fichier a encore le hash `expect` (null : absent) ; sinon
// `moved`, rien n'est écrit, la passe suivante relit. Le changement est
// enregistré comme à un dépôt (les tickets qui tiennent le fichier gardent
// l'avant) ; prévenir l'orchestrateur est l'affaire de l'appelant. Le fichier
// écrit est marqué comme ceux du Pilote : `forge briefs pull` le rapporte, un
// dépôt ne l'écrase pas.
//
// Un texte qui ne change que l'en-tête du fichier (les lignes `studio-` que le
// Studio rend, spec 2026-12-25-studio-exchange-format-design.md), le corps restant
// le même (headerOnly), n'est pas un changement du brief : aucun changement n'est enregistré,
// aucun ticket ne s'arrête, le numéro de version ne monte pas ; les liens et les
// options du brief suivent le nouveau hash. La réponse est `same`.
// Le nouveau texte ne change-t-il que l'en-tête ? Oui seulement quand il porte un en-tête du Studio (des lignes
// `studio-` bornées, sans caractère caché : studioHeaderOf) sur le même corps, et que le fichier d'avant n'avait pas
// d'en-tête ou en avait un de cette sorte. Un en-tête d'une autre sorte, avant ou après, peut porter un texte que
// des agents liront : l'écriture est alors un changement comme un autre, enregistré.
// Le même corps, à l'écriture de ses liens de fichier près : le Studio rend `x.png` pour le `./x.png` d'un agent.
function headerOnly(before: string, after: string, path: string): boolean {
  const next = studioHeaderOf(after);
  if (next === null) return false;
  const old = studioHeaderOf(before);
  if (old === null && bodyOf(before) !== before) return false;
  return sameButFileLinks(old === null ? before : old.body, next.body, path);
}

// Les colonnes d'une base du Studio ont-elles changé ? Le brief est toute la base (son premier dossier) : une case
// changée ne monte pas son numéro, ne pose pas de marque et n'est pas dite au Pilote, sinon chaque ligne qui bouge
// refuserait les dépôts de toutes les autres. Mais ces lignes sont un texte que quelqu'un a écrit et que des agents
// lisent : les tickets qui viennent de ce fichier l'apprennent, et les options envoyées avec le brief ne valent plus.
// Un fichier sans en-tête retrouve le sien : aucun ticket n'est arrêté, mais les options tombent, si des colonnes viennent avec.

export function syncBriefOnHost(store: string, set: unknown, path: unknown, text: unknown, expect: unknown): Synced {
  if (!isSetName(set)) throw new ForgeError("brief-sync: set must be a brief set name (lower-case words and dashes)");
  if (!isBriefPath(path) || !path.endsWith(".md")) {
    throw new ForgeError(`brief-sync: path must be a path of a brief set ending in .md (at most ${BRIEF_PATH_BYTES} bytes, never under .forge)`);
  }
  if (text !== null && (typeof text !== "string" || text.trim() === "")) throw new ForgeError("brief-sync: text must be a non-empty text or null");
  if (!(expect === null || (typeof expect === "string" && /^[0-9a-f]{64}$/.test(expect)))) throw new ForgeError("brief-sync: expect must be a hash or null");
  const bytes = text === null ? 0 : Buffer.byteLength(text, "utf8");
  if (bytes > BRIEF_TEXT_MAX) throw new ForgeError(`brief-sync: text is longer than ${BRIEF_TEXT_MAX} bytes`);
  const parts = [set, ...path.split("/")];
  let at = store;
  for (const [i, name] of parts.entries()) {
    at = join(at, name);
    const st = lstatSync(at, { throwIfNoEntry: false });
    if (st === undefined) break;
    if (i < parts.length - 1 ? !st.isDirectory() : !st.isFile()) throw new ForgeError(`brief-sync: ${set}/${path} is not a file of the set`);
  }
  const storePath = `${set}/${path}`;
  const current = hashBrief(store, storePath);
  if (current !== expect) return { outcome: "moved", hash: current, change: null };
  const next = text === null ? null : createHash("sha256").update(text as string, "utf8").digest("hex");
  if (next === current) return { outcome: "same", hash: current, change: null };
  const target = join(store, set, path);
  const old = lstatSync(target, { throwIfNoEntry: false });
  if (text !== null) {
    const totals = setTotals(store, set);
    if (totals.files + (old ? 0 : 1) > SET_FILES_MAX || totals.bytes - (old?.size ?? 0) + bytes > SET_BYTES_MAX) {
      throw new ForgeError(`brief-sync: the set ${set} would be over its bounds (${SET_FILES_MAX} files, ${SET_BYTES_MAX / 1_048_576} MiB)`);
    }
  }
  return withBriefsLock(store, () => readable(() => {
    // Le fichier a pu changer entre la lecture et le verrou : le hash attendu se relit ici.
    if (hashBrief(store, storePath) !== current) return { outcome: "moved" as const, hash: hashBrief(store, storePath), change: null };
    const held = briefFile(store, storePath);
    const before = held === null ? null : readFileSync(held.file, "utf8");
    if (before !== null && text !== null && headerOnly(before, text as string, path)) {
      const seen = sameColumnsIn(before, text as string);
      const moved = !seen && studioHeaderOf(before) !== null;
      const options = !seen ? null : entryHash(store, set, entryOf(path));
      // L'avant est gardé avant d'écrire ; les liens gardent le numéro du brief, qui ne bouge pas.
      const record = moved ? recordChange(store, set, join(store, set), { changed: [path], removed: [] }, new Map([[path, next!]]), readVersions(store, set)) : null;
      writeAtomic(target, text as string);
      // Un en-tête n'est pas un texte du Pilote : il ne pose pas de marque (un dépôt n'est pas refusé pour lui, et
      // `forge briefs pull` le rapporte par le hash du fichier). Une marque déjà là, celle d'un texte du Pilote que
      // personne n'a rapporté, suit le fichier : ce texte reste à rapporter.
      const marks = readPilotMarks(store, set);
      if (Object.hasOwn(marks, path)) writePilotMarks(store, set, { ...marks, [path]: next! });
      // Un lien qui tenait ce fichier tel qu'il était le tient toujours ; un lien resté sur un texte d'avant ne bouge pas.
      for (const t of ticketsOf(store, storePath)) {
        writeLinks(store, t, readLinks(store, t).map((l) => (l.path === storePath && l.hash === current ? { ...l, hash: next! } : l)));
      }
      followBriefOptions(store, set, entryOf(path), options);
      return { outcome: "same" as const, hash: next, change: record === null ? null : { number: record.change, tickets: record.tickets } };
    }
    // L'avant est gardé avant d'écrire : le dossier du jeu tel qu'il est encore.
    // Le numéro monte avant : les liens des tickets le prennent avec leur nouveau hash (T-41).
    const bumped = bumpVersions(store, set, [entryOf(path)]);
    const record = recordChange(store, set, join(store, set), {
      changed: current !== null && next !== null ? [path] : [],
      removed: current !== null && next === null ? [path] : [],
      added: current === null && next !== null ? [path] : [],
    }, new Map(next === null ? [] : [[path, next]]), bumped);
    const marks = readPilotMarks(store, set);
    if (text === null) {
      unlinkSync(target);
      delete marks[path];
    } else {
      mkdirSync(dirname(target), { recursive: true, mode: 0o755 });
      writeAtomic(target, text as string);
      marks[path] = next!;
    }
    writePilotMarks(store, set, marks);
    return { outcome: "written" as const, hash: next, change: record === null ? null : { number: record.change, tickets: record.tickets } };
  }));
}

// La ligne que l'hôte tape au Pilote quand le Studio a écrit dans un jeu : une
// forme fixe, le jeu et le chemin (déjà vérifiés : lettres, chiffres, espace,
// `.`, `_`, `-`), jamais le texte du Studio. Les tickets arrêtés se lisent dans
// le dossier du changement, comme après un dépôt.
export function studioNotice(set: string, path: string, what: "arrived" | "changed" | "removed", change: Synced["change"]): string {
  lineSet(set); linePath(path);
  const where = what === "removed" ? "" : ` (/workspace/briefs/${set}/${path})`;
  const verb = what === "arrived" ? "arrived from the Studio" : what === "changed" ? "changed in the Studio" : "removed in the Studio";
  const touched = change === null ? "" : `; ${lineCount(change.tickets.length)} tickets touched (/workspace/briefs/.forge/changes/${lineCount(change.number)}/)`;
  return `[forge] briefs ${set}: ${path} ${verb}${where}${touched}`;
}

// `link-briefs` et les liens d'une importation : les liens d'un ticket, 0 à 50
// fichiers du dossier des briefs, avec leurs hashes de maintenant. Un chemin
// qui n'en est pas un refuse toute la liste.
export function setLinksOnHost(store: string, ticket: unknown, briefs: unknown): BriefLink[] {
  if (!isTicketId(ticket)) throw new ForgeError("brief-links: ticket must be a ticket id");
  if (!Array.isArray(briefs) || briefs.length > LINKS_MAX) {
    throw new ForgeError(`brief-links: briefs must be a list of at most ${LINKS_MAX} paths of the brief store`);
  }
  const seen = new Set<string>();
  const links = briefs.map((p) => {
    const hash = hashBrief(store, p);
    if (hash === null) throw new ForgeError(`brief-links: ${typeof p === "string" && p.length <= 400 ? p : "a path"} is not a file of the brief store`);
    if (seen.has(p as string)) throw new ForgeError(`brief-links: ${p} is listed twice`);
    seen.add(p as string);
    const split = splitStorePath(p)!;
    return { path: p as string, hash, version: readVersions(store, split.set)[entryOf(split.path)] ?? 0 };
  });
  readable(() => writeLinks(store, ticket, links));
  // La réponse garde sa forme d'avant (chemin, hash) : un contrôle plus ancien la lit comme avant ; le numéro est dans le fichier.
  return links.map(({ path, hash }) => ({ path, hash }));
}
