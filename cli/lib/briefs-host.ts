// Ce que l'hôte écrit dans le dossier des briefs à la demande de
// l'orchestrateur (relecture de la PR 215, point 1). Le contrôle monte ce
// dossier en lecture seule : l'hôte est le seul à y écrire. Il refait ici
// toutes les vérifications du canal, écrit, hache, tient les marques du Pilote
// et les liens, et rend ce que le canal doit répondre.
import { lstatSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { ForgeError } from "./context.ts";
import {
  BRIEF_PATH_BYTES, hashBrief, isBriefPath, isSetName, readLinks, readPilotMarks, setTotals, ticketsOf, writeAtomic, writeLinks,
  writePilotMarks, type BriefLink,
} from "./orchestrator/links.ts";
import { isTicketId } from "./tickets/model.ts";

export const BRIEF_TEXT_MAX = 1_048_576;
const SET_FILES_MAX = 5000;
const SET_BYTES_MAX = 209_715_200;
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
  return readable(() => {
    mkdirSync(dirname(target), { recursive: true, mode: 0o755 });
    writeAtomic(target, text);
    const hash = hashBrief(store, storePath)!;
    writePilotMarks(store, set, { ...readPilotMarks(store, set), [path]: hash });
    const tickets = ticketsOf(store, storePath);
    for (const t of tickets) writeLinks(store, t, readLinks(store, t).map((l) => (l.path === storePath ? { path: l.path, hash } : l)));
    return { tickets, bytes };
  });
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
    return { path: p as string, hash };
  });
  readable(() => writeLinks(store, ticket, links));
  return links;
}
