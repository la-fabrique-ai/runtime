// The words of a row of the page « Briefs », put together from the model's data (no Herdr): the second line of a local row, its pill, and the line and the pill of a deposited
// brief. Only numbers, the engine's closed words and the shared summary choose a word or a tone; a title and a file name are drawn as given, a ticket's title is read as plain words by the card.
import type { Tone } from "../theme.ts";
import { WORDS } from "../words.ts";
import type { DepositedRow, LocalRow } from "./page-model.ts";

const W = WORDS.briefs;
export type Pill = { text: string; tone: Tone };

/** « 4 tickets » on the pill of a modified brief that tickets cite; the pill alone says « modifié » otherwise. */
export function localPill(row: LocalRow): Pill {
  if (row.state === "modified") return { text: row.retains !== null && row.retains.length > 0 ? `${W.local.state.modified} · ${W.deposited.tickets(row.retains.length)}` : W.local.state.modified!, tone: row.retains !== null && row.retains.length > 0 ? "held" : "validate" };
  if (row.state === "behind") return { text: W.local.state.behind!, tone: "alert" };
  return { text: W.local.state.new!, tone: "validate" };
}

/** A modified brief that tickets cite is drawn warm: sending it holds those tickets back. */
export const holdsTickets = (row: LocalRow): boolean => row.state === "modified" && (row.retains === null || row.retains.length > 0);

/** What the line under a local row's name says: the nature of the entry, then what the state needs (the tickets it would retain, what to do when it is behind). */
export function localLine(row: LocalRow): string {
  if (row.problem !== null) return W.local.problem[row.problem]!;
  if (row.state === "behind") return W.local.behind[row.why ?? "host-newer"]!;
  const nature = row.kind === "folder" ? W.local.folderOf(row.files) : W.local.fileOf;
  if (row.state === "modified") {
    const tail = row.retains === null ? W.local.retainsUnknown : row.retains.length > 0 ? W.local.retains(row.retains.map((t) => t.key)) : null;
    return [W.local.modifiedHere(row.seen), tail].filter((x) => x !== null).join(" · ");
  }
  return row.title === row.name ? nature : `${nature} · ${row.title}`;
}

/** The pill of a deposited brief: what it became (the shared summary's category), « n attendent votre geste » in the warm tone. */
export function categoryPill(row: DepositedRow): Pill {
  const s = row.summary;
  // A brief with no ticket says what became of it otherwise: a request under way, or the briefs that cite it.
  if (s.category === "none" && row.request !== null) return { text: W.deposited.category.running as string, tone: "neutral" };
  if (row.bucket === "refs" && row.citedBy !== null) return { text: W.deposited.reference, tone: "neutral" };
  const word = W.deposited.category[s.category]!;
  if (s.category === "awaits") return { text: (word as (n: number) => string)(s.awaiting), tone: "held" };
  return { text: word as string, tone: s.category === "done" ? "review" : "neutral" };
}

/** « 1 en cours, 3 à préparer »: the open tickets by stage (the stage's own name), the ones whose state is unknown said apart; « terminé » for a finished brief. */
export function ticketsLine(row: DepositedRow): string {
  const s = row.summary;
  // Under « En cours » the line says where the request stands; a reference says how many briefs cite it.
  if (s.tickets === 0) {
    if (row.request !== null) return W.deposited.requested(row.request.state === "queued" ? row.request.rank : null);
    if (row.bucket === "refs" && row.citedBy !== null) return `${W.deposited.noTicketRef} · ${W.deposited.citedBy(row.citedBy.count)}`;
    return W.deposited.noTicket;
  }
  const stages = s.byStage.map(({ stage, count }) => `${count} ${stage === null ? W.deposited.noStage : (WORDS.stage[stage] ?? stage).toLowerCase()}`);
  const parts = [...(s.finished > 0 && s.open > 0 ? [`${s.finished} ${W.deposited.category.done as string}`] : []), ...stages, ...(s.unknown > 0 ? [W.deposited.unknown(s.unknown)] : [])];
  return `${W.deposited.tickets(s.tickets)} · ${s.open === 0 && s.unknown === 0 ? W.deposited.category.done as string : parts.join(", ")}`;
}

/** The line under a deposited brief's title: the file or folder, the set when the host holds several, the version, the files of a folder, what became of it. */
export function depositedLine(row: DepositedRow, multiSets: boolean): string {
  return [row.kind === "folder" ? `${row.name}/` : row.name, multiSets ? W.setOf(row.set) : null, W.deposited.version(row.version), row.kind === "folder" ? W.deposited.files(row.files) : null, ticketsLine(row)]
    .filter((x) => x !== null).join(" · ");
}
