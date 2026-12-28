// The page « Équipe » as data, with no Herdr: a card per executor from the team the frame already reads and the titles of the tickets it already lists.
// A read that is not there yet is « reading »; a later failure keeps the cards and marks them old. The cards keep their places (`TeamPageStore.order`).
import type { ShellStore } from "../store/shell-store.ts";
import type { TeamPageStore } from "../store/team-page-store.ts";
import type { YouStore } from "../store/you-store.ts";
import { valueOf } from "../state/loadable.ts";
import { cardsOf, titlesOf, type ExecutorCard } from "./executor-card.ts";

export type TeamPageModel =
  | { phase: "reading" }
  | { phase: "failed"; error: string }
  | { phase: "ready"; stale: string | null; cards: ExecutorCard[] };

export function teamPageModel(store: ShellStore, you: YouStore, team: TeamPageStore): TeamPageModel {
  const host = store.host;
  const read = host === null ? undefined : you.team.get(host);
  if (host === null || read === undefined || read.phase === "loading") return { phase: "reading" };
  if (read.phase === "failed") return { phase: "failed", error: read.error };
  const titles = titlesOf(valueOf(store.issues.get(host)) ?? []);
  const cards = cardsOf(read.value, titles);
  const byName = new Map(cards.map((c) => [c.name, c]));
  const cardsInOrder = team.order(host, cards.map((c) => c.name)).map((name) => byName.get(name)!);
  return { phase: "ready", stale: read.stale ? read.error ?? "" : null, cards: cardsInOrder };
}
