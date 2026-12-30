// Les options d'un brief (T-133) : un paramètre de son envoi (`forge briefs push --approve-spec…`), jamais une ligne du
// fichier. L'hôte les écrit sous `<dossier des briefs>/.forge/options/<jeu>.json`, une entrée par brief du jeu, avec
// celui qui a envoyé et l'heure ; le canal du Pilote les lit quand `create-tickets` crée un ticket depuis ce brief.
// Le Pilote n'écrit jamais sous `.forge` (`write-brief` refuse ce chemin) : le texte d'un brief ne coche rien.
import { createHash } from "node:crypto";
import { existsSync, lstatSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { hashBrief } from "./brief-links.ts";
import { isChainStamp, isIsoDate, OPTION_NAMES, parseOptions, type ChainStamp, type OptionName, type TicketOptions } from "./model.ts";
import { entryName } from "./brief-entries.ts";

export const briefOptionsPath = (store: string, set: string): string => join(store, ".forge", "options", `${set}.json`);

// Les options d'un brief et, à côté, « enchaîner » (T-136, `forge briefs push --chain`) : une clé `chain` de la même
// entrée, qui n'est pas une des trois options (le champ `chain` du ticket du connecteur reste ce qu'il est).
// `hash` (T-139) : l'empreinte du brief tel que l'hôte l'a reçu à l'envoi (`entryHash`) ; les options ne valent que pour ce
// texte. Une entrée sans empreinte (écrite avant T-139) ne coche rien.
// `request` (T-251) : l'entrée vient d'un geste de la console (« Créer les tickets »), qui vaut pour la demande entière ; `spent` : l'heure
// (ISO) où le premier appel de la demande l'a dépensée, posée par l'hôte seul. Ni l'une ni l'autre n'est une option.
export type EntryOptions = TicketOptions & { chain?: ChainStamp; hash?: string; request?: true; spent?: string };
export type SetOptions = Record<string, EntryOptions>;

// Illisible ou absent : aucune option. Une option qu'on ne sait pas lire n'est jamais cochée par défaut ; un fichier qui
// existe sans pouvoir être lu (droits, JSON cassé) est dit à `onError`, jamais avalé.
export function readSetOptions(store: string, set: string, onError?: (message: string) => void): SetOptions {
  const path = briefOptionsPath(store, set);
  if (!existsSync(path)) return {};
  try {
    const raw: unknown = JSON.parse(readFileSync(path, "utf8"));
    if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
      onError?.(`the options file ${path} is not an object: no option is applied`);
      return {};
    }
    const out: SetOptions = {};
    for (const [entry, v] of Object.entries(raw)) {
      const { chain, hash, request, spent, ...rest } = (typeof v === "object" && v !== null && !Array.isArray(v) ? v : {}) as Record<string, unknown>;
      if (chain !== undefined && !isChainStamp(chain)) throw new Error(`the chain option of ${entry} is not a stamp`);
      if (hash !== undefined && (typeof hash !== "string" || !/^[0-9a-f]{64}$/.test(hash))) throw new Error(`the hash of ${entry} is not a SHA-256`);
      if (request !== undefined && request !== true) throw new Error(`the request mark of ${entry} is not true`);
      if (spent !== undefined && (typeof spent !== "string" || !isIsoDate(spent))) throw new Error(`the spent time of ${entry} is not a date`);
      out[entry] = { ...parseOptions(typeof v === "object" && v !== null && !Array.isArray(v) ? rest : v), ...(chain !== undefined && { chain }), ...(hash !== undefined && { hash }), ...(request === true && { request }), ...(spent !== undefined && { spent }) };
    }
    return out;
  } catch (e) {
    onError?.(`the options file ${path} cannot be read (${e instanceof Error ? e.message : String(e)}): no option is applied`);
    return {};
  }
}

// L'empreinte d'un brief (une entrée du jeu, T-36) tel qu'il est dans le dossier des briefs : celle de `hashBrief` pour un
// fichier de la racine ; pour un dossier, le SHA-256 des chemins et des empreintes de tous ses fichiers, dans l'ordre. Une
// seule fonction, appelée par l'hôte à l'envoi et par l'orchestrateur à la création d'un ticket : jamais une empreinte
// que le Pilote donne. null : l'entrée est absente, vide, ou un fichier qu'on ne lit pas (lien symbolique, illisible).
export function entryHash(store: string, set: string, name: string): string | null {
  try {
    const root = join(store, set, name);
    const st = lstatSync(root, { throwIfNoEntry: false });
    if (st === undefined) return null;
    if (st.isFile()) return hashBrief(store, `${set}/${name}`);
    if (!st.isDirectory()) return null;
    const lines: string[] = [];
    const walk = (rel: string): boolean => {
      for (const f of readdirSync(join(store, set, rel)).sort()) {
        const p = `${rel}/${f}`;
        const s = lstatSync(join(store, set, p));
        if (s.isDirectory()) {
          if (!walk(p)) return false;
        } else if (s.isFile()) {
          const h = hashBrief(store, `${set}/${p}`);
          if (h === null) return false;
          lines.push(`${p}\0${h}\n`);
        } else return false;
      }
      return true;
    };
    if (!walk(name) || lines.length === 0) return null;
    return createHash("sha256").update(`dir\0${lines.join("")}`).digest("hex");
  } catch {
    return null;
  }
}

// Les options (et « enchaîner ») de l'entrée d'un lien `<jeu>/<chemin>` : seulement si l'empreinte rangée à l'envoi est celle
// que l'orchestrateur calcule lui-même sur le dossier des briefs. Un brief réécrit depuis l'envoi, une entrée sans
// empreinte, un brief introuvable : aucune option, et `onError` en dit la raison (le journal de l'orchestrateur).
function entryOfLink(store: string, p: string, onError?: (message: string) => void): EntryOptions {
  const cut = p.indexOf("/");
  if (cut === -1) return {};
  const set = p.slice(0, cut);
  const name = entryName(p.slice(cut + 1));
  const mine = readSetOptions(store, set, onError)[name];
  if (mine === undefined) return {};
  const { hash, request: _request, spent: _spent, ...rest } = mine;
  if (Object.keys(rest).length === 0) return {};
  if (hash === undefined) {
    onError?.(`the options of ${set}/${name} carry no hash of the text that was sent: no option is applied`);
    return {};
  }
  const now = entryHash(store, set, name);
  if (now === null || now !== hash) {
    onError?.(`${set}/${name} is not the text that was sent with its options (rewritten or gone since): no option is applied`);
    return {};
  }
  return rest;
}

// Les options d'un ticket créé depuis ces briefs (`<jeu>/<chemin>`) : une option vaut pour le ticket quand chaque brief
// qu'il cite l'a, pour le texte envoyé ; un ticket qui en cite deux dont un seul laisse passer ne laisse rien passer. Celui
// qui l'a posée est celui du premier brief.
export function optionsOfBriefs(store: string, paths: readonly string[], onError?: (message: string) => void): TicketOptions {
  const mine = paths.map((p) => entryOfLink(store, p, onError));
  const out: TicketOptions = {};
  if (mine.length === 0) return out;
  for (const name of OPTION_NAMES) if (mine.every((o) => o[name] !== undefined)) out[name] = mine[0]![name]!;
  return out;
}

// « Enchaîner » d'un ticket créé depuis ces briefs : posé quand chaque brief qu'il cite l'a (comme les options, pour le
// texte envoyé), par celui du premier brief. Illisible ou absent : rien n'est posé.
export function chainOfBriefs(store: string, paths: readonly string[], onError?: (message: string) => void): ChainStamp | undefined {
  const mine = paths.map((p) => entryOfLink(store, p, onError).chain);
  return mine.length > 0 && mine.every((c) => c !== undefined) ? mine[0] : undefined;
}

// Les options que l'humain a cochées pour un ticket créé depuis ces briefs, sans regarder si le texte est resté celui qu'il a vu : ce
// que la note d'une option non posée nomme (T-251.2). Même règle que `optionsOfBriefs` : chaque brief cité l'a.
export function tickedOfBriefs(store: string, paths: readonly string[]): OptionName[] {
  const mine = paths.map((p) => {
    const cut = p.indexOf("/");
    if (cut === -1) return {} as EntryOptions;
    return readSetOptions(store, p.slice(0, cut))[entryName(p.slice(cut + 1))] ?? {};
  });
  return mine.length === 0 ? [] : OPTION_NAMES.filter((name) => mine.every((o) => o[name] !== undefined));
}

// Les entrées d'options que ces liens (`<jeu>/<chemin>`) citent, avec l'empreinte rangée à l'envoi : celles que la création
// d'un ticket dépense (T-139, une option vaut une fois). Une entrée sans option ni empreinte n'y est pas.
export type SpentEntry = { set: string; name: string; hash: string };
export function optionEntriesOf(store: string, paths: readonly string[]): SpentEntry[] {
  const out: SpentEntry[] = [];
  for (const p of paths) {
    const cut = p.indexOf("/");
    if (cut === -1) continue;
    const set = p.slice(0, cut);
    const name = entryName(p.slice(cut + 1));
    const { hash, request: _request, spent: _spent, ...rest } = readSetOptions(store, set)[name] ?? {};
    if (hash !== undefined && Object.keys(rest).length > 0 && !out.some((e) => e.set === set && e.name === name)) out.push({ set, name, hash });
  }
  return out;
}
