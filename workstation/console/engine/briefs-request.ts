// « Créer les tickets » d'un brief déposé (T-214.3) : ce que le moteur envoie à l'hôte et ce qu'il en lit.
//
// Trois règles. (1) Le moteur n'appelle un verbe que si l'hôte annonce la capacité `briefs.requests` (`plainVerb` demande `hello` d'abord) : un hôte
// plus ancien n'en reçoit rien, et la page le dit (`supported: false`). (2) Ce qui part est le jeu, l'entrée et le mot de l'humain, rien d'autre : aucun
// texte de brief, de ticket ou d'hôte. Le nom est revérifié contre la forme d'un nom de brief avant tout envoi ; le mot est nettoyé comme l'hôte le nettoie
// (`cleanRequestNote`, une ligne, sans contrôle ni balisage) et refusé au-delà de 300 caractères, jamais coupé. (3) Rien ne part sans un geste : une lecture
// (`readRequest`) ne fait qu'un `briefs.requests`, un verbe de lecture. Les options cochées s'écrivent d'abord ; un échec d'écriture arrête le geste.
import { PAGE_OPTIONS } from "../../../shared/src/console-engine/brief-page.ts";
import { isBriefName } from "../../../shared/src/workstation-api/briefs-archive.ts";
import { BRIEF_REQUEST_NOTE_MAX, BRIEF_REQUEST_NOTE_RAW_MAX, cleanRequestNote } from "../../../shared/src/workstation-api/brief-request.ts";
import { CommandError, type BriefPageRequest, type BriefRequestView, type Results } from "./contract.ts";
import { cleanLine } from "./brief-text.ts";
import { entryOf } from "./briefs-page.ts";
import { plainVerb, type Forge } from "./forge.ts";

const TICKET = /^[A-Z][A-Z0-9]*-[1-9][0-9]{0,8}$/;

/** The brief a gesture names, checked as a name of the root of a set and as a name the host accepts (`<set>/<name>`). */
function named(set: unknown, entry: unknown): { set: string; entry: string } {
  const one = entryOf(set, entry);
  if (!isBriefName(`${one.set}/${one.entry}`)) throw new CommandError("Nom de brief invalide.");
  return one;
}

/** The human's note as the host will type it: one clean line, at most 300 characters. Absent or empty: no note (the line is the same, with nothing more). */
export function noteOf(note: unknown): string | null {
  if (note === undefined || note === null) return null;
  if (typeof note !== "string" || note.length > BRIEF_REQUEST_NOTE_RAW_MAX) throw new CommandError(`Le mot pour le Pilote tient sur une ligne de ${BRIEF_REQUEST_NOTE_MAX} caractères au plus.`);
  const clean = cleanRequestNote(note);
  if ([...clean].length > BRIEF_REQUEST_NOTE_MAX) throw new CommandError(`Le mot pour le Pilote tient sur une ligne de ${BRIEF_REQUEST_NOTE_MAX} caractères au plus.`);
  return clean === "" ? null : clean;
}

/** The options of the closed list, each once; anything else is refused before the host is asked. */
function optionsOf(options: unknown): string[] {
  if (!Array.isArray(options) || options.length > PAGE_OPTIONS.length || !options.every((o) => typeof o === "string" && (PAGE_OPTIONS as readonly string[]).includes(o)) || new Set(options).size !== options.length) {
    throw new CommandError("Options invalides.");
  }
  return [...options];
}

/** `briefs.options-set`: the options ticked on a brief without ticket, tied to its text by the host. */
export async function setOptions(forge: Forge, params: { set: unknown; entry: unknown; options: unknown }): Promise<Results["briefs.optionsSet"]> {
  const one = named(params.set, params.entry);
  const options = optionsOf(params.options);
  const { data } = await plainVerb(forge, "briefs.options-set", { ...one, options: options as never });
  return { host: forge.host, ...one, options: (data.options ?? []).filter((o: unknown): o is string => typeof o === "string" && (PAGE_OPTIONS as readonly string[]).includes(o)) };
}

/**
 * « Créer les tickets »: the ticked options are written first (a failure stops the gesture, nothing is requested), then the request goes, with the human's note
 * and nothing else. The host refuses a brief that already has tickets, or a request queued or running.
 */
export async function requestTickets(forge: Forge, params: { set: unknown; entry: unknown; note?: unknown; options?: unknown }): Promise<Results["briefs.requestTickets"]> {
  const one = named(params.set, params.entry);
  const note = noteOf(params.note);
  const options = params.options === undefined ? undefined : optionsOf(params.options);
  if (options !== undefined) await setOptions(forge, { ...one, options });
  const { data } = await plainVerb(forge, "briefs.request-tickets", { ...one, ...(note === null ? {} : { note }) });
  return { host: forge.host, ...one, state: "queued", rank: Number.isSafeInteger(data.rank) && data.rank >= 1 ? data.rank : 1 };
}

/** « Retirer la demande »: only while her line is not typed; the host answers `stale` (already begun) otherwise. */
export async function withdrawRequest(forge: Forge, params: { set: unknown; entry: unknown }): Promise<Results["briefs.requestWithdraw"]> {
  const one = named(params.set, params.entry);
  await plainVerb(forge, "briefs.request-withdraw", one);
  return { host: forge.host, ...one, withdrawn: true };
}

const WAITS = ["ticket", "notices", "pilot"] as const;
const when = (at: unknown): string | null => (typeof at === "string" && Number.isFinite(Date.parse(at)) ? new Date(at).toISOString() : null);

/**
 * What the host says of the request of one brief, every text cleaned. `supported: false` for a host without the capability (nothing is asked of it);
 * a host that cannot answer now is `unread`, never read as « none ».
 */
export async function readRequest(forge: Forge, set: string, entry: string, capabilities: readonly string[], verbs: readonly string[]): Promise<BriefPageRequest> {
  if (!capabilities.includes("briefs.requests") || !verbs.includes("briefs.requests")) return { supported: false, view: { state: "none" } };
  let requests: unknown;
  try {
    requests = (await plainVerb(forge, "briefs.requests", {})).data.requests;
  } catch { return { supported: true, view: { state: "unread" } }; }
  const mine = (Array.isArray(requests) ? requests : []).find((r: { set?: unknown; entry?: unknown }) => r?.set === set && r?.entry === entry) as Record<string, unknown> | undefined;
  if (mine === undefined) return { supported: true, view: { state: "none" } };
  const at = when(mine.at);
  const note = cleanLine(typeof mine.note === "string" ? mine.note : "", BRIEF_REQUEST_NOTE_MAX);
  let view: BriefRequestView;
  switch (mine.state) {
    case "queued": {
      const waits = (WAITS as readonly unknown[]).includes(mine.waits) ? (mine.waits as (typeof WAITS)[number]) : null;
      view = { state: "queued", at, note, rank: Number.isSafeInteger(mine.rank) && (mine.rank as number) >= 1 ? (mine.rank as number) : 1, waits, ticket: typeof mine.ticket === "string" && TICKET.test(mine.ticket) ? mine.ticket : null };
      break;
    }
    case "running": view = { state: "running", at, told: when(mine.told), note }; break;
    case "done": view = { state: "done", at, note }; break;
    default: return { supported: true, view: { state: "unread" } };
  }
  return { supported: true, view };
}
