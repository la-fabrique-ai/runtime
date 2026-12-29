// The Hosts page as a model (T-210.3): one card per host of the rail (in its order), « Ce poste », and the page with no host. What the screen knows is the rail's list (`projects.list`: who
// answers, the connection, the version read) and this machine's side of each host (`hosts.state`). A reading that failed leaves the cards the rail's list gives, with what is not known left out.
import type { HostsState, Project } from "../../engine/contract.ts";
import { NO_GESTURES, type GestureStates } from "./gesture-types.ts";
import type { Loadable } from "../state/loadable.ts";
import { WORDS } from "../words.ts";
import { hostCardModel, stateOf } from "./card-model.ts";
import { stationModel } from "./station-model.ts";
import type { HostsPageModel } from "./types.ts";

export type HostsInput = {
  /** The hosts of the rail, in its order; null while the list is read. */
  projects: Project[] | null;
  state: Loadable<HostsState> | undefined;
  now: number;
  /** The hosts whose « Voir la sortie » is open. */
  outputOpen: ReadonlySet<string>;
  addOpen: boolean;
  /** What the human has open on the cards (the refusal of « Rouvrir », the question of « Détacher », the picker). */
  gestures?: GestureStates;
};

export function hostsPageModel(input: HostsInput): HostsPageModel {
  const { projects, state } = input;
  const read = state?.phase === "ready" ? state.value : undefined;
  const reading = state === undefined || state.phase === "loading";
  const failed = state?.phase === "failed";
  const add = { open: input.addOpen, attach: read?.commands.attach ?? null, install: read?.commands.install ?? null };
  const station = stationModel(read?.station, failed);
  const unreadable = failed ? state.error : null;
  const stale = state?.phase === "ready" && state.stale ? state.error ?? "" : null;
  if (projects === null) return { phase: "reading", none: false, summary: null, cards: [], station, unreadable, stale, add };
  const cards = projects.map((project) => hostCardModel({
    project, card: read?.hosts.find((c) => c.host === project.host), station: read?.station, reading, now: input.now, outputOpen: input.outputOpen.has(project.host), gestures: input.gestures ?? NO_GESTURES,
  }));
  const answering = projects.filter((p) => stateOf(p) === "answering").length;
  return { phase: "ready", none: projects.length === 0, summary: projects.length === 0 ? null : WORDS.hostsPage.summary(projects.length, answering), cards, station, unreadable, stale, add };
}
