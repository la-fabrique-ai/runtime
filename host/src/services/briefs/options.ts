// Les options des briefs d'un envoi (T-133) : approuver la spec, approuver le plan, lancer, pour les tickets qui viennent
// de ces briefs. Un paramètre de l'envoi (`forge briefs push --approve-spec`), jamais une ligne d'un fichier : l'hôte les garde
// sous `.forge/options/<jeu>.json`, que le Pilote n'écrit pas (`write-brief` refuse tout chemin sous `.forge`), avec celui
// qui a envoyé et l'heure. Un envoi donne exactement les options des briefs qu'il porte : sans option, il les décoche.
import { existsSync, mkdirSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { ForgeError } from "../../../../shared/src/system/context.ts";
import { AUTO_APPROVER } from "../../../../shared/src/ticket/approval.ts";
import { briefOptionsPath, entryHash, readSetOptions, type EntryOptions, type SetOptions } from "../../../../shared/src/ticket/brief-options.ts";
import { isSetName } from "../../../../shared/src/ticket/brief-links.ts";
import { isLabel, OPTION_NAMES, type OptionName } from "../../../../shared/src/ticket/model.ts";
import { readable } from "./write.ts";
import { withBriefsLock } from "./versions.ts";

// `request` (T-251) : posé par l'hôte seul, jamais lu d'un envoi (`parsePushOptions` le refuse) : les options viennent du geste de la console
// (`briefs.options-set`) et valent pour la demande de création entière, pas pour son premier appel.
export type PushOptions = { by: string; options: OptionName[]; chain?: true; request?: true };

// Combien de temps une option de la console, dépensée par le premier appel de la demande, reste due aux appels suivants de la même demande.
// L'heure de la première dépense la fixe : un appel de plus ne la prolonge pas, et passé ce délai l'entrée disparaît.
export const REQUEST_WINDOW_MS = 30 * 60_000;

// `options=<json>` : `{"by": "<qui envoie>", "options": ["approve-spec", "launch"]}`.
export function parsePushOptions(arg: string): PushOptions {
  const bad = () => new ForgeError("briefs-push takes options as options=<JSON>: update forge on your machine");
  let v: unknown;
  try {
    v = JSON.parse(arg);
  } catch {
    throw bad();
  }
  if (typeof v !== "object" || v === null || Array.isArray(v) || Object.keys(v).some((k) => k !== "by" && k !== "options" && k !== "chain")) throw bad();
  const { by, options, chain } = v as { by?: unknown; options?: unknown; chain?: unknown };
  if (chain !== undefined && chain !== true) throw bad();
  if (!isLabel(by)) throw bad();
  if (by === AUTO_APPROVER) throw new ForgeError(`${AUTO_APPROVER} is the name forge approves under: it is not a name for a push`);
  if (!Array.isArray(options) || options.some((o) => !(OPTION_NAMES as readonly unknown[]).includes(o)) || new Set(options).size !== options.length) {
    throw new ForgeError(`briefs-push options are some of ${OPTION_NAMES.join(", ")}, each once`);
  }
  return { by, options: options as OptionName[], ...(chain === true && { chain }) };
}

// Remplace les options des briefs `names` du jeu, une fois leur texte en place ; les autres briefs du jeu gardent les leurs.
export function writeBriefOptions(store: string, set: string, names: readonly string[], given: PushOptions | null, now: () => string = () => new Date().toISOString()): void {
  // Lisible par le groupe de l'orchestrateur, quel que soit l'umask (comme le reste du dépôt des briefs).
  withBriefsLock(store, () => readable(() => {
    const path = briefOptionsPath(store, set);
    const all = readSetOptions(store, set);
    if (given === null || given.options.length === 0 && given.chain !== true) {
      if (!existsSync(path) && Object.keys(all).length === 0) return;
      for (const n of names) delete all[n];
    } else {
      const at = now();
      const stamp: EntryOptions = {
        ...Object.fromEntries(given.options.map((o) => [o, { by: given.by, at }])), ...(given.chain === true && { chain: { by: given.by, at } }), ...(given.request === true && { request: true as const }),
      };
      // Avec l'empreinte du brief tel qu'il vient d'être reçu (T-139) : l'option ne vaut que pour ce texte. Un brief que
      // l'hôte ne tient pas (aucune empreinte) n'a aucune option.
      for (const n of names) {
        const hash = entryHash(store, set, n);
        if (hash === null) delete all[n];
        else all[n] = { ...stamp, hash };
      }
    }
    mkdirSync(dirname(path), { recursive: true, mode: 0o755 });
    const tmp = `${path}.tmp-${process.pid}`;
    writeFileSync(tmp, `${JSON.stringify(all)}\n`, { mode: 0o644 });
    renameSync(tmp, path);
  }));
}

// `brief-options-spent` (T-139) : une option vaut une fois. L'orchestrateur, qui ne peut pas écrire le dossier des briefs,
// demande à l'hôte de retirer les entrées dont il vient de passer les options aux tickets créés. Une entrée n'est retirée
// que si elle porte encore l'empreinte donnée : un nouvel envoi entre-temps garde ses options. Rien d'autre ne bouge.
// T-251 : l'entrée d'un geste de la console (`request`) vaut pour la demande de création, qui peut venir en plusieurs appels : le premier
// la marque dépensée à l'heure `now` (elle reste), les suivants la trouvent dépensée et comptent comme retirée tant que REQUEST_WINDOW_MS
// n'est pas passé ; ensuite elle est retirée sans compter, et un ticket créé plus tard n'en reçoit rien. Le délai part de la première dépense.
export function spendBriefOptions(store: string, entries: unknown, now: () => number = Date.now): number {
  const bad = () => new ForgeError("brief-options-spent: entries must be a list of at most 50 { set, name, hash }");
  if (!Array.isArray(entries) || entries.length > 50) throw bad();
  const list = entries.map((e) => {
    if (typeof e !== "object" || e === null || Array.isArray(e)) throw bad();
    const { set, name, hash, ...extra } = e as Record<string, unknown>;
    if (Object.keys(extra).length > 0 || typeof set !== "string" || typeof name !== "string" || typeof hash !== "string" || !isSetName(set) || !/^[0-9a-f]{64}$/.test(hash)) throw bad();
    return { set, name, hash };
  });
  let spent = 0;
  const at = now();
  withBriefsLock(store, () => readable(() => {
    for (const set of new Set(list.map((e) => e.set))) {
      const path = briefOptionsPath(store, set);
      if (!existsSync(path)) continue;
      const all = readSetOptions(store, set);
      let changed = dropElapsed(all, at);
      for (const e of list.filter((x) => x.set === set)) {
        const mine = all[e.name];
        if (mine?.hash !== e.hash) continue;
        if (mine.request === true) {
          if (mine.spent === undefined) {
            all[e.name] = { ...mine, spent: new Date(at).toISOString() };
            changed = true;
          }
          spent += 1;
          continue;
        }
        delete all[e.name];
        changed = true;
        spent += 1;
      }
      if (!changed) continue;
      const tmp = `${path}.tmp-${process.pid}`;
      writeFileSync(tmp, `${JSON.stringify(all)}\n`, { mode: 0o644 });
      renameSync(tmp, path);
    }
  }));
  return spent;
}

// Retire les entrées dont la demande est finie (dépensées depuis plus de REQUEST_WINDOW_MS) ; dit s'il en a retiré.
function dropElapsed(all: SetOptions, at: number): boolean {
  let dropped = false;
  for (const [name, o] of Object.entries(all)) {
    if (o.spent !== undefined && at - Date.parse(o.spent) >= REQUEST_WINDOW_MS) {
      delete all[name];
      dropped = true;
    }
  }
  return dropped;
}

// Une écriture qui ne change que l'en-tête `studio-` d'un brief (la synchro du Studio) n'en change pas le texte : les
// options envoyées avec lui le suivent. `before` : l'empreinte de l'entrée avant l'écriture ; les options ne suivent
// que si elles valaient pour elle. À appeler sous le verrou du dossier des briefs, une fois le fichier écrit.
export function followBriefOptions(store: string, set: string, name: string, before: string | null): void {
  if (before === null) return;
  const path = briefOptionsPath(store, set);
  if (!existsSync(path)) return;
  const all = readSetOptions(store, set);
  const now = entryHash(store, set, name);
  if (all[name]?.hash !== before || now === null || now === before) return;
  all[name] = { ...all[name], hash: now };
  const tmp = `${path}.tmp-${process.pid}`;
  writeFileSync(tmp, `${JSON.stringify(all)}\n`, { mode: 0o644 });
  renameSync(tmp, path);
}
