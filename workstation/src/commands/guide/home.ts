// Ce qui attend l'humain, en tête de l'accueil de la boucle (design de la petite CLI, §5) : les tickets
// qui attendent quelque chose de lui, puis ceux qui sont bloqués ; dans chaque groupe le plus ancien
// d'abord, une date absente en dernier, puis par numéro de ticket. Un hôte plus ancien, sans `awaits`
// ni `problems`, n'a rien qui attende.
import { printableText } from "../../../../shared/src/safe-text/printable.ts";
import { waitsFor, type TicketLine } from "../../services/host/reading.ts";

export type Waiting = { id: string; title: string; why: string };

// How long ago, in the largest unit that fits.
function age(since: string | null | undefined, now: number): string | null {
  const at = since == null ? NaN : Date.parse(since);
  if (!Number.isFinite(at)) return null;
  const minutes = Math.max(0, Math.floor((now - at) / 60_000));
  if (minutes === 0) return "just now";
  const [n, unit] = minutes >= 1440 ? [Math.floor(minutes / 1440), "day"] : minutes >= 60 ? [Math.floor(minutes / 60), "hour"] : [minutes, "minute"];
  return `${n} ${unit}${n === 1 ? "" : "s"}`;
}

const number = (id: string) => Number(id.slice(id.lastIndexOf("-") + 1));

/** The tickets that wait for the human, in the home's order, each with what it waits for. */
export function waitingTickets(tickets: TicketLine[], now: number = Date.now()): Waiting[] {
  const awaiting = tickets.filter((t) => typeof t.awaits === "string" && t.awaits !== "");
  const stuck = tickets.filter((t) => !awaiting.includes(t) && (t.problems?.length ?? 0) > 0);
  const order = (a: TicketLine, b: TicketLine) => {
    const da = a.waitingSince == null ? NaN : Date.parse(a.waitingSince);
    const db = b.waitingSince == null ? NaN : Date.parse(b.waitingSince);
    if (Number.isFinite(da) && Number.isFinite(db) && da !== db) return da - db;
    if (Number.isFinite(da) !== Number.isFinite(db)) return Number.isFinite(da) ? -1 : 1;
    return number(a.id) - number(b.id);
  };
  const shown = (t: TicketLine, what: string): Waiting => {
    const since = age(t.waitingSince, now);
    return { id: t.id, title: printableText(t.title), why: since === null ? what : `${what}, ${since}` };
  };
  return [
    ...[...awaiting].sort(order).map((t) => shown(t, waitsFor(t) ?? `waits for you (${printableText(String(t.awaits))})`)),
    ...[...stuck].sort(order).map((t) => shown(t, `stuck: ${printableText(t.problems![0]!.text)}`)),
  ];
}
