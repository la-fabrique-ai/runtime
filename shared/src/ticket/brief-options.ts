// Les options d'un brief (T-133) : un paramètre de son envoi (`forge briefs push --approve-spec…`), jamais une ligne du
// fichier. L'hôte les écrit sous `<dossier des briefs>/.forge/options/<jeu>.json`, une entrée par brief du jeu, avec
// celui qui a envoyé et l'heure ; le canal du Pilote les lit quand `create-tickets` crée un ticket depuis ce brief.
// Le Pilote n'écrit jamais sous `.forge` (`write-brief` refuse ce chemin) : le texte d'un brief ne coche rien.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { isChainStamp, OPTION_NAMES, parseOptions, type ChainStamp, type TicketOptions } from "./model.ts";
import { entryName } from "./brief-entries.ts";

export const briefOptionsPath = (store: string, set: string): string => join(store, ".forge", "options", `${set}.json`);

// Les options d'un brief et, à côté, « enchaîner » (T-136, `forge briefs push --chain`) : une clé `chain` de la même
// entrée, qui n'est pas une des trois options (le champ `chain` du ticket du connecteur reste ce qu'il est).
export type EntryOptions = TicketOptions & { chain?: ChainStamp };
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
      const { chain, ...rest } = (typeof v === "object" && v !== null && !Array.isArray(v) ? v : {}) as Record<string, unknown>;
      if (chain !== undefined && !isChainStamp(chain)) throw new Error(`the chain option of ${entry} is not a stamp`);
      out[entry] = { ...parseOptions(typeof v === "object" && v !== null && !Array.isArray(v) ? rest : v), ...(chain !== undefined && { chain }) };
    }
    return out;
  } catch (e) {
    onError?.(`the options file ${path} cannot be read (${e instanceof Error ? e.message : String(e)}): no option is applied`);
    return {};
  }
}

// Les options d'un ticket créé depuis ces briefs (`<jeu>/<chemin>`) : une option vaut pour le ticket quand chaque brief
// qu'il cite l'a ; un ticket qui en cite deux dont un seul laisse passer ne laisse rien passer. Celui qui l'a posée est
// celui du premier brief.
export function optionsOfBriefs(store: string, paths: readonly string[], onError?: (message: string) => void): TicketOptions {
  const mine = paths.map((p) => {
    const cut = p.indexOf("/");
    return cut === -1 ? {} : (readSetOptions(store, p.slice(0, cut), onError)[entryName(p.slice(cut + 1))] ?? {});
  });
  const out: TicketOptions = {};
  if (mine.length === 0) return out;
  for (const name of OPTION_NAMES) if (mine.every((o) => o[name] !== undefined)) out[name] = mine[0]![name]!;
  return out;
}

// « Enchaîner » d'un ticket créé depuis ces briefs : posé quand chaque brief qu'il cite l'a (comme les options), par celui
// du premier brief. Illisible ou absent : rien n'est posé.
export function chainOfBriefs(store: string, paths: readonly string[], onError?: (message: string) => void): ChainStamp | undefined {
  const mine = paths.map((p) => {
    const cut = p.indexOf("/");
    return cut === -1 ? undefined : readSetOptions(store, p.slice(0, cut), onError)[entryName(p.slice(cut + 1))]?.chain;
  });
  return mine.length > 0 && mine.every((c) => c !== undefined) ? mine[0] : undefined;
}
