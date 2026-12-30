// The page of a deposited brief (T-197): its files, its tickets, the cards the screen draws of them (options, the next preparation, the versions) and one file read.
//
// What goes through here is hostile text: a file's name, a brief's title and text, a ticket's title come from a human's folder, from the host and, through them, from agents. Each leaves cleaned
// (`cleanLine`, `cleanText`: control, invisible and bidirectional characters out), and the text is never cut (a read past 1 MiB, the host's own bound, is not given by the host at all).
// A name from the screen is a name of the root of a set, or a path inside that entry: `isBriefPath` (no `..`, no `.forge`) and no `/` for the entry. An image comes as bytes in a base64 field: the engine
// checks its signature, its announced weight and its dimensions again, keeps it under a name taken from its own content, and gives the screen a path under the app's folder, or null.
import { join } from "node:path";
import { summaryOf } from "../../../shared/src/console-engine/brief-summary.ts";
import { entryVersion, nextToPrepare, optionsCard, PAGE_OPTIONS, versionsCard, waitingForSpec, type PageTicket } from "../../../shared/src/console-engine/brief-page.ts";
import { CAPTURE_BYTES_MAX } from "../../../shared/src/container-api/qa-captures.ts";
import { isBriefPath, isSetName } from "../../../shared/src/ticket/brief-links.ts";
import { briefEntries, ticketsOfEntry } from "../../../shared/src/ticket/brief-entries.ts";
import { TICKET_STATUSES } from "../../../shared/src/ticket/model.ts";
import { BriefImageCache, checkImage } from "../../src/services/briefs/image-cache.ts";
import { parseEntries } from "../../src/services/briefs/state.ts";
import { parseNotApplied } from "../../../shared/src/ticket/brief-options-note.ts";
import { CommandError, type BriefPage, type BriefPageFileInfo, type BriefPageFileRead, type BriefPageTicket } from "./contract.ts";
import { cleanLine, cleanText, titleOf } from "./brief-text.ts";
import { compare } from "./briefs-local.ts";
import { under } from "./captures-view.ts";
import { briefFile, briefSets, briefTicketsOf, listBriefs, plainVerb, ticket, tickets, type Forge } from "./forge.ts";
import { call } from "./rpc.ts";
import { readRequest } from "./briefs-request.ts";

/** The notes of options not applied one ticket shows: a ticket has one per reason at most. */
const NOT_APPLIED_MAX = 4;
/** At most this many tickets of a brief are read one by one (their offers and the version of their links); the others are listed, with what the list gives. */
const TICKET_READS = 40;
const PARALLEL = 4;
const IMAGE_NAME = /\.(?:png|jpe?g)$/i;
/** The host's own bound for the text of a file. */
const TEXT_BYTES = 1_048_576;

/** An entry: a name of the root of a set, never a path, never under `.forge` (the rule of `briefs.remove`). */
export function entryOf(set: unknown, entry: unknown): { set: string; entry: string } {
  if (typeof set !== "string" || !isSetName(set)) throw new CommandError("Indiquez un nom de jeu de briefs comme « notes-v2 ».", "invalid_brief_set_name");
  if (typeof entry !== "string" || !isBriefPath(entry) || entry.includes("/")) throw new CommandError("Nom de brief invalide.");
  return { set, entry };
}

/** A path of a file of the entry: the entry itself (a file at the root) or a path inside it. */
function fileOf(set: unknown, entry: unknown, path: unknown): { set: string; entry: string; path: string } {
  const named = entryOf(set, entry);
  if (typeof path !== "string" || !isBriefPath(path) || (path !== named.entry && !path.startsWith(`${named.entry}/`))) throw new CommandError("Ce fichier n’est pas un fichier de ce brief.");
  return { ...named, path };
}

const announced = (capabilities: readonly string[], verbs: readonly string[] | undefined, capability: string, verb?: string): boolean =>
  capabilities.includes(capability) && (verb === undefined || (verbs ?? []).includes(verb));

async function hello(forge: Forge): Promise<{ capabilities: readonly string[]; verbs: readonly string[] }> {
  const data = (await call(forge.host, "hello", {})).data;
  return { capabilities: data.capabilities ?? [], verbs: data.verbs ?? [] };
}

/** The page of one deposited brief. Each part a host does not give is said (`support`, a null, an `unread`), never filled in. */
export async function readBriefPage(forge: Forge, params: { set: unknown; entry: unknown }): Promise<BriefPage> {
  const { set, entry } = entryOf(params.set, params.entry);
  const said = await hello(forge);
  const support = { images: announced(said.capabilities, said.verbs, "briefs.images"), options: announced(said.capabilities, said.verbs, "ticket.options"), protocol: announced(said.capabilities, said.verbs, "briefs.protocol") };
  const listed = await listBriefs(forge, set);
  const found = briefEntries(listed.files).find((e) => e.name === entry);
  if (found === undefined) throw new CommandError("Ce brief n’est plus sur l’hôte : relisez la liste des briefs.");

  const lines = (await tickets(forge, [...TICKET_STATUSES])).tickets;
  const cited = briefTicketsOf(lines);
  const mine = ticketsOfEntry(set, entry, cited.tickets);
  const rawOf = new Map(lines.map((l) => [l.id, l]));

  // The version and the date: the host's own (`briefs.versions`, capability `briefs.protocol`); an older host gives none.
  let version: number | null = null;
  if (support.protocol) {
    try { version = parseEntries((await plainVerb(forge, "briefs.versions", { set })).data.entries)?.[entry]?.version ?? null; } catch (error) {
      if (!(error instanceof CommandError) || error.code !== "host_outdated") throw error;
    }
  }
  const stamps = found.files.map((f) => listed.files.find((l) => l.path === f.path)?.modified).filter((m): m is number => typeof m === "number");

  // Each ticket is read once: what the host offers on it and the version of its links. One that fails is counted, not guessed.
  const read = new Map<string, { canPrepare: boolean; links: BriefPageTicket["links"]; version: number | null; options: string[] | null; notApplied: NonNullable<BriefPageTicket["notApplied"]> }>();
  let unreadTickets = Math.max(0, mine.length - TICKET_READS);
  const jobs = mine.slice(0, TICKET_READS).map((t) => async () => {
    try {
      const whole = await ticket(forge, t.key);
      // The links of this entry only (a link is `<set>/<path>`): the entry's own file, or a path inside it.
      const links = (Array.isArray(whole.briefs) ? whole.briefs : []).filter((l) => l && typeof l.path === "string" && (l.path === `${set}/${entry}` || l.path.startsWith(`${set}/${entry}/`)) && isBriefPath(l.path.slice(set.length + 1)));
      read.set(t.key, {
        canPrepare: (whole.actions ?? []).some((a) => a.verb === "ticket.prepare"),
        // The options the human ticked (`ticket.options`): absent from an older host, then not known (never read as none ticked).
        options: support.options && Array.isArray(whole.ticket.options) ? whole.ticket.options.map((o) => o?.option).filter((o): o is string => typeof o === "string" && (PAGE_OPTIONS as readonly string[]).includes(o)) : null,
        // T-251.2: the orchestrator's notes of the journal that say an option could not be put on this ticket (closed words only; any other note is not read).
        notApplied: (Array.isArray(whole.comments) ? whole.comments : []).flatMap((c) => (c && c.author === "orchestrator" && c.kind === "note" && typeof c.text === "string" ? [parseNotApplied(c.text)] : [])).filter((n) => n !== null).slice(0, NOT_APPLIED_MAX),
        links: links.map((l) => ({ path: cleanLine(l.path.slice(set.length + 1), 400), version: Number.isSafeInteger(l.version) && l.version! >= 0 ? l.version! : null, present: l.present === true })),
        version: entryVersion(set, entry, links.map((l) => ({ path: l.path, ...(typeof l.version === "number" ? { version: l.version } : {}) }))),
      });
    } catch { unreadTickets += 1; }
  });
  for (let i = 0; i < jobs.length; i += PARALLEL) await Promise.all(jobs.slice(i, i + PARALLEL).map((job) => job()));

  // By number, the order every card reads them in.
  const byNumber = [...mine].sort((a, b) => (Number(/(\d+)$/.exec(a.key)?.[1]) || 0) - (Number(/(\d+)$/.exec(b.key)?.[1]) || 0) || (a.key < b.key ? -1 : 1));
  const pageTickets: BriefPageTicket[] = byNumber.map((t) => {
    const raw = rawOf.get(t.key);
    const got = read.get(t.key);
    return {
      key: t.key, title: t.title, status: t.status,
      ...(t.ticketStage === undefined ? {} : { ticketStage: t.ticketStage }), ...(t.ticketState === undefined ? {} : { ticketState: t.ticketState }),
      ...(t.stateReason === undefined ? {} : { stateReason: t.stateReason }), ...(t.waits === undefined ? {} : { waits: t.waits }),
      problems: Array.from({ length: t.problems ?? 0 }), phase: t.phase ?? t.status, ...(t.missionStage === undefined ? {} : { missionStage: t.missionStage }),
      options: got?.options ?? null, preparing: typeof raw?.preparing === "string" ? cleanLine(raw.preparing, 24) : null,
      canPrepare: got === undefined ? null : got.canPrepare, version: got === undefined ? null : got.version,
      changingBrief: raw?.changing?.file === "brief", links: got?.links ?? [],
      ...(got !== undefined && got.notApplied.length > 0 ? { notApplied: got.notApplied } : {}),
    };
  });

  const files: BriefPageFileInfo[] = found.files.map((f) => ({
    path: f.path, shown: cleanLine(f.path, 400), bytes: f.bytes,
    kind: f.text ? "text" : support.images && IMAGE_NAME.test(f.path) ? "image" : "other",
  }));
  let title = cleanLine(entry);
  if (found.main !== null && found.files.find((f) => f.path === found.main)?.text) {
    try { title = titleOf((await briefFile(forge, `${set}/${found.main}`)).text, entry); } catch { /* the title stays the entry's name */ }
  }

  // This machine's folder against the host, only for the set the folder is set for; a folder that cannot be compared says nothing.
  let local: BriefPage["local"];
  try {
    const compared = await compare(forge);
    if (compared.status === "ok" && compared.compared.set === set) {
      const stand = compared.compared.stands.find((s) => s.name === entry);
      if (stand !== undefined) local = stand.state === "changed-here" && stand.host !== null ? "modified" : stand.state === "changed-on-host" || stand.state === "changed-both" ? "behind" : stand.state === "up-to-date" ? "current" : "absent";
    }
  } catch { /* nothing is said of this machine */ }

  return {
    host: forge.host, set, entry, kind: found.kind, title, files, main: found.main, version, ...(stamps.length > 0 ? { modified: Math.max(...stamps) } : {}),
    summary: summaryOf(mine), tickets: pageTickets, unread: cited.unread, unreadTickets,
    options: optionsCard(pageTickets), next: nextToPrepare(pageTickets), waiting: waitingForSpec(pageTickets), versions: versionsCard(version, pageTickets),
    ...(local === undefined ? {} : { local }), removable: await removable(forge, set, support.protocol), support,
    // T-214: where the request « Créer les tickets » stands (a read of the host; nothing is sent).
    request: await readRequest(forge, set, entry, said.capabilities, said.verbs),
  };
}

/** Whether the host offers the removal of the set (`actions` of `briefs.list`); null when it does not say. */
async function removable(forge: Forge, set: string, protocol: boolean): Promise<boolean | null> {
  if (!protocol) return null;
  try {
    return (await briefSets(forge)).sets.find((s) => s.set === set)?.removable ?? null;
  } catch { return null; }
}

/** One file of a deposited brief: its whole text cleaned, or its image kept in the cache of this machine, or its name and weight with the reason it is not shown. */
export async function readBriefPageFile(forge: Forge, params: { set: unknown; entry: unknown; path: unknown }, appRoot: string | null, home: string): Promise<BriefPageFileRead> {
  const { set, path } = fileOf(params.set, params.entry, params.path);
  const { data } = await call(forge.host, "brief.read", { path: `${set}/${path}` });
  const reply = data as { path?: unknown; bytes?: unknown; text?: unknown; image?: unknown };
  if (reply.path !== `${set}/${path}` || !Number.isSafeInteger(reply.bytes) || (reply.bytes as number) < 0 || (reply.text !== null && typeof reply.text !== "string")) {
    throw new CommandError("Cet hôte ne répond pas comme ce poste l’attend : lancez forge update --host depuis cette machine.", "host_outdated");
  }
  const bytes = reply.bytes as number;
  const base = { host: forge.host, set, path, shown: cleanLine(path, 400), bytes };
  // The host's own bound for a text is 1 MiB; a longer one is not given as a text (a host that sent it anyway is not obeyed).
  if (typeof reply.text === "string") return Buffer.byteLength(reply.text, "utf8") > TEXT_BYTES ? { ...base, kind: "other", why: "too-big" } : { ...base, kind: "text", text: cleanText(reply.text) };
  if (reply.image !== undefined) {
    const checked = checkImage(reply.image, bytes);
    if (checked === null || bytes > CAPTURE_BYTES_MAX) return { ...base, kind: "other", why: "image-refused" };
    // The cache is a folder of its own under the app's, one per host; the screen gets the path under the app's folder, or null.
    const root = join(appRoot ?? home, "briefs", forge.host);
    // Without the app's folder the screen could not draw the image: nothing is written.
    const kept = appRoot === null ? null : new BriefImageCache(root).put(checked);
    return { ...base, kind: "image", image: kept === null || appRoot === null ? null : under(appRoot, kept), format: checked.format, width: checked.width, height: checked.height };
  }
  return { ...base, kind: "other", why: bytes > TEXT_BYTES ? "too-big" : "not-text" };
}
