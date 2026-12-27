// Écrire les valeurs de colonne d'un brief rangé dans une base du Studio (plan
// docs/superpowers/plans/2026-12-27-studio-base-columns.md) : le geste de l'humain
// (`forge briefs set-columns`), par le canal réservé. Rien n'est déduit de l'en-tête
// d'un fichier, et rien n'est mis en attente : un refus du Studio se dit une fois,
// à qui l'a demandé. Le relevé de la synchro est lu, jamais écrit : la passe
// suivante voit la nouvelle `propertiesRevision` et refait l'en-tête du fichier.
import { readFileSync } from "node:fs";
import timers from "node:timers/promises";
import { isBriefPath } from "../../../../shared/src/ticket/brief-links.ts";
import { stripHidden } from "../../../../shared/src/safe-text/title.ts";
import { object, readJson, readStudioCredential, StudioError, studioRequest, type Obj } from "../../../../shared/src/studio-http.ts";
import { columnValuesProblem, shownName } from "../../../../shared/src/ticket/studio-columns.ts";
import { parseStudioSettings, type BriefsStudio, type StudioSettings } from "../../../../shared/src/ticket/studio-source.ts";
import { loadState, scopeOf } from "./briefs.ts";
import { organisationGuard } from "./organisation.ts";

const ATTEMPTS = 3;
const ERRORS_SHOWN = 10;
const PROBLEM_BYTES = 1024 * 1024;
// Un texte du Studio fait 2 000 caractères au plus : la valeur remplacée se rend entière.
const REPLACED_MAX = 2_000;

export type ColumnsReply =
  | { ok: true; columns: string[]; ignored: string[]; reread: boolean; replaced: { column: string; value: string }[] }
  | { ok: false; code: "refused" | "not-found" | "connector"; error: string };

export type BriefColumnsDeps = {
  settings: StudioSettings & { briefs: BriefsStudio };
  stateFile: string;
  send?: typeof fetch;
  // L'attente avant de renvoyer une écriture que le Studio dit avoir croisée avec une autre.
  wait?: (ms: number) => Promise<unknown>;
};

// Un 400 ou un 409 du Studio, avec ce que son corps en dit.
class Refused extends StudioError {
  problem: Obj;
  constructor(status: number, problem: Obj) {
    super(`Studio returned HTTP ${status}.`, status);
    this.problem = problem;
  }
}

// Le texte du Studio, pour le terminal de l'humain : une ligne bornée, sans caractère caché.
const line = (v: unknown, max = 300): string => {
  const text = typeof v === "string" ? stripHidden(v) : "";
  return text.length > max ? `${text.slice(0, max)}…` : text;
};

function invalid(problem: Obj): string {
  const errors = Array.isArray(problem.errors) ? problem.errors.map(object) : [];
  const said = errors.slice(0, ERRORS_SHOWN).map((e) => {
    const column = Array.isArray(e.path) ? line(e.path.at(-1), 100) : "";
    return `${column}: ${line(e.message)} (${line(e.code, 40)})`;
  });
  const columns = Array.isArray(problem.columns) ? problem.columns.map((c) => line(object(c).name, 100)).filter((n) => n !== "").slice(0, 50) : [];
  return ["the Studio refused these values, nothing is written",
    ...said, ...(errors.length > ERRORS_SHOWN ? [`and ${errors.length - ERRORS_SHOWN} more`] : []),
    ...(columns.length > 0 ? [`columns of this database: ${columns.join(", ")}`] : [])].join("; ");
}

const nfc = (s: string): string => s.normalize("NFC");
const valuesByName = (properties: unknown): Map<string, unknown> => new Map(Object.entries(object(properties)).map(([n, v]) => [nfc(n), v]));
const empty = (v: unknown): boolean => v === undefined || v === null || v === "" || (Array.isArray(v) && v.length === 0);

// Le nom que le Studio connaît : l'en-tête et les messages montrent un nom sans ses caractères invisibles (un emoji et
// son sélecteur), et c'est lui que l'humain recopie. Un seul nom doit y répondre ; sinon le Studio juge celui qui est donné.
function realName(name: string, sent: string[], held: Map<string, unknown>): string {
  if (held.has(nfc(name))) return name;
  const same = [...held.keys()].filter((n) => shownName(n) === shownName(nfc(name)));
  return same.length === 1 && !sent.some((n) => nfc(n) === same[0]) ? same[0]! : name;
}

// `expect` : la révision des valeurs que l'humain a lue ; une autre refuse, au lieu d'écrire par-dessus.
export async function writeBriefColumns(d: BriefColumnsDeps, set: unknown, path: unknown, values: unknown, expect?: unknown, signal?: AbortSignal): Promise<ColumnsReply> {
  const refuse = (error: string, code: "refused" | "not-found" = "refused"): ColumnsReply => ({ ok: false, code, error });
  const { origin, credential, briefs } = d.settings;
  if (set !== briefs.set) return refuse(`only the set kept in step with the Studio has columns: ${briefs.set}`);
  if (!isBriefPath(path)) return refuse("not a path of a brief set");
  const wrong = columnValuesProblem(values);
  if (wrong !== null) return refuse(wrong);
  const pair = loadState(d.stateFile, scopeOf(d.settings)).pairs.find((p) => p.path === path);
  if (pair === undefined) return refuse(`${path} is not a document the sync holds yet: forge briefs show ${briefs.set} lists the files, a new one waits for the next pass`, "not-found");
  let token: string;
  try {
    token = readStudioCredential(credential);
  } catch {
    return refuse("cannot read the private token file. Check its ownership and run forge team up.");
  }
  const send = d.send ?? fetch;
  // studioRequest jette le corps d'un refus ; ici il dit lequel, et quoi.
  const telling = (async (input, init) => {
    const response = await send(input, init);
    if (response.status === 400 || response.status === 409) throw new Refused(response.status, await readJson(response, PROBLEM_BYTES).catch((): Obj => ({})));
    return response;
  }) as typeof fetch;
  const url = new URL(`/api/v1/specs/${pair.id}`, origin);
  const api = (write?: Parameters<typeof studioRequest>[4]) => studioRequest(url, token, telling, signal, write, "Column write");
  const names = Object.keys(values as Obj);
  let sending = false;
  try {
    // Les valeurs se lisent d'abord : c'est leur révision qui part, donc ce que l'écriture remplace est ce qu'on a lu.
    for (let attempt = 1, conflict = false; ; attempt++) {
      const before = object((await api()).node);
      const revision = before.propertiesRevision;
      if (typeof revision !== "string") return refuse(`${path} is not filed in a database of the Studio, or the Studio is too old to say so`);
      if (expect !== undefined && expect !== revision) return refuse(`the values changed since the revision you gave, nothing is written: they are now at ${line(revision, 40)}`);
      const held = valuesByName(before.properties);
      const properties = Object.fromEntries(names.map((n) => [realName(n, names, held), (values as Obj)[n]]));
      try {
        sending = true;
        const after = valuesByName(object((await api({ method: "PATCH", data: { properties, propertiesRevision: revision } })).node).properties);
        // Une colonne automatique est ignorée par le Studio sans refus : elle n'est pas dans ses valeurs.
        const sent = Object.keys(properties);
        const replaced = sent.flatMap((n) => {
          const [old, now] = [held.get(nfc(n)), after.get(nfc(n))];
          return empty(old) || JSON.stringify(old) === JSON.stringify(now) ? [] : [{ column: line(n, 100), value: line(typeof old === "string" ? old : JSON.stringify(old), REPLACED_MAX) }];
        });
        return { ok: true, columns: sent.filter((n) => after.has(nfc(n))), ignored: sent.filter((n) => !after.has(nfc(n))),
          reread: conflict || (pair.propertiesRevision !== undefined && pair.propertiesRevision !== revision), replaced };
      } catch (e) {
        if (!(e instanceof Refused)) throw e;
        sending = false;
        const code = e.problem.code;
        if (e.status === 400) return refuse(code === "invalid_properties" ? invalid(e.problem) : "the Studio refused the request, nothing is written");
        if (code !== "properties_conflict" && code !== "concurrent_write") return refuse(`the Studio refused the write, nothing is written: ${line(e.problem.detail) || "HTTP 409"}`);
        if (attempt === ATTEMPTS) return refuse("the values keep changing in the Studio, nothing is written: run the command again");
        if (code === "concurrent_write") await (d.wait ?? timers.setTimeout)(1_000);
        else conflict = true;
      }
    }
  } catch (e) {
    const issue = e instanceof StudioError ? e : new StudioError("unexpected error.");
    if (issue.status === 404) return refuse(`the Studio has no such document any more, or the token cannot write it: ${path}`, "not-found");
    if (issue.status === 429) return refuse(`the Studio's rate limit is reached, nothing is written: run the command again in ${Math.ceil(issue.retryAfterMs / 1000)} seconds`);
    if (issue.status === 401 || issue.status === 403) return refuse(issue.message);
    // Une écriture partie dont la réponse manque a peut-être eu lieu ; la renvoyer écrit les mêmes valeurs. Le message
    // commun d'un 5xx annonce un nouvel essai, que ce geste ne fait pas.
    const what = issue.status >= 500 ? `Studio returned HTTP ${issue.status}.` : issue.message;
    return { ok: false, code: sending ? "connector" : "refused", error: `${what}${sending ? " The values may be written: check the Studio, or run the command again." : " Nothing is written."}` };
  }
}

// Le geste tel que l'orchestrateur le sert : la config du pont relue à chaque fois, le jeton gardé à son organisation, `ms` au plus.
export function briefColumnsOf(file: string, stateFile: string, ms: number, sendRaw: typeof fetch = fetch): (set: unknown, path: unknown, values: unknown, expect?: unknown) => Promise<ColumnsReply> {
  return async (set, path, values, expect) => {
    let settings: StudioSettings;
    try {
      settings = parseStudioSettings(JSON.parse(readFileSync(file, "utf8")), "Studio");
    } catch {
      return { ok: false, code: "refused", error: "cannot read the Studio's configuration in the orchestrator. Run forge team up." };
    }
    if (settings.briefs === undefined) return { ok: false, code: "refused", error: "no brief set is kept in step with the Studio (project.briefs.studio)" };
    return writeBriefColumns({ settings: { ...settings, briefs: settings.briefs }, stateFile, send: organisationGuard(settings, sendRaw) },
      set, path, values, expect, AbortSignal.timeout(ms));
  };
}
