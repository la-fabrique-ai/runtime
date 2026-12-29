// Besoin, Spec and Plan as documents (data only). The text is the engine's (cleaned there); the screen shapes it into blocks and never lets it
// decide a label, a gesture or a colour. The version shown is the one the host numbers (`MissionDetail.versions`): without a number nothing is named,
// never « v1 » by default. An older version is read only (`tickets.revision`), and the gestures belong to the current one. No Herdr in it.
import type { IssueDetail, MissionDetail, Plan, Spec } from "../../engine/contract.ts";
import type { Loadable } from "../state/loadable.ts";
import { WORDS } from "../words.ts";
import { approvalWords } from "./approval.ts";
import { parseDocument, type Block } from "./document.ts";
import { approveOffer, type ApproveOffer } from "./main-gesture.ts";

export type DocTab = "need" | "spec" | "plan";
/** `chain`: an approval drawn as the button in two parts (T-216), the version not being launched yet. `start`: « Donner le départ », on the plan only, when the host offers it. */
export type DocGesture = { id: "approve" | "change" | "start" | "talk"; label: string; file?: "spec" | "split"; revision?: number; primary: boolean; chain?: boolean };
export type DocModel = {
  tab: DocTab;
  /** null: the text is being read (grey shapes). */
  blocks: Block[] | null;
  /** The versions the host numbers (1..last), empty when it does not number them. */
  versions: number[];
  shown: number | null;
  current: number | null;
  old: boolean;
  /** The version the screen must have read to draw the tab (the pending version of a launched plan, whose text is not the running plan); null: none. */
  wants: number | null;
  /** How the shown version was approved, in the screen's words; null: not approved or not said. */
  approval: string | null;
  /** The Pilot's note of the version, a quote. */
  note: string | null;
  /** The options that act on the next version (the screen's sentences). */
  options: string[];
  gestures: DocGesture[];
  /** The yellow band above the text: the host offers to approve the current version (the same gestures as the main button); null otherwise. */
  banner: { title: string; offer: ApproveOffer } | null;
  /** A sentence of the screen when there is no text to show. */
  empty: string | null;
  /** The date of an older version, as the host gives it. */
  at: string | null;
};

/** What the store knows of the older versions: which one is selected and what was read of it. */
export type DocReads = {
  selected(file: "spec" | "split"): number | null;
  revision(file: "spec" | "split", n: number): Loadable<{ text: string | null; note: string; at: string }> | undefined;
};

const clip = (text: string, max: number): string => (text.length > max ? `${text.slice(0, max)}…` : text);

/** A spec as a document: its sections and passages (what the host numbers as one version). */
export function specSource(spec: Spec): string {
  const parts: string[] = [];
  for (const section of spec.sections) {
    parts.push(`## ${section.title}`);
    for (const p of section.passages) parts.push(p.text);
  }
  return parts.join("\n\n");
}

/** A plan as a document: one section per sub-task, with what it changes, how, what it covers and what it follows. */
export function planSource(plan: Plan): string {
  const w = WORDS.docs.plan;
  const parts: string[] = [];
  for (const t of plan.tickets) {
    parts.push(`## ${t.id} · ${t.title}`);
    if (t.change.trim() !== "") parts.push(`**${w.change}** ${t.change}`);
    if (t.how.trim() !== "") parts.push(`**${w.how}** ${t.how}`);
    if (t.covers.length > 0) parts.push(`**${w.covers}**\n${t.covers.map((c) => `- ${c}`).join("\n")}`);
    if (t.after.length > 0) parts.push(`**${w.after}** ${t.after.join(", ")}`);
  }
  return parts.join("\n\n");
}

function options(mission: MissionDetail | undefined, file: "spec" | "split"): string[] {
  const set = (mission?.options ?? []).find((o) => o.option === (file === "spec" ? "approve-spec" : "approve-plan"));
  return set === undefined ? [] : [WORDS.docs.optionSet(WORDS.ticket.options[file]!, set.by), WORDS.follow.optionNote];
}

function fileModel(file: "spec" | "split", detail: IssueDetail | undefined, reads: DocReads): DocModel {
  const tab = file === "spec" ? "spec" : "plan";
  const mission = detail?.mission;
  const last = mission?.versions?.[tab];
  const current = last?.version ?? null;
  const versions = current === null ? [] : Array.from({ length: Math.min(current, 50) }, (_, i) => i + 1);
  const picked = reads.selected(file);
  const old = picked !== null && current !== null && picked < current;
  const shown = old ? picked : current;
  const g = mission?.gestures;
  const gestures: DocGesture[] = [];
  const empty = file === "spec" ? WORDS.docs.noSpec : WORDS.docs.noPlan;
  const addGestures = (): void => {
    const approve = g?.approve?.[file];
    if (approve !== undefined) gestures.push({ id: "approve", label: WORDS.follow.gestures.approve(WORDS.ticket.options[file]!, approve), file, revision: approve, primary: true, chain: mission?.plan?.launched !== true });
    if (g?.change?.[file] !== undefined) gestures.push({ id: "change", label: WORDS.follow.gestures.change, file, revision: g.change[file], primary: false });
  };
  let blocks: Block[] | null = null;
  let note: string | null = null;
  let at: string | null = null;
  let message: string | null = null;
  // A launched ticket's plan is the plan as it runs; a version the host holds for approval is another text: it is read, never labelled with the running one.
  const pending = !old && file === "split" && mission?.plan?.launched === true && current !== null && g?.approve?.split !== undefined;
  const wants = pending ? current : null;
  const readOf = pending ? current : old ? picked : null;
  if (detail === undefined) blocks = null;
  else if (readOf !== null) {
    const read = reads.revision(file, readOf);
    if (read === undefined || read.phase === "loading") blocks = null;
    else if (read.phase === "failed") { blocks = []; message = WORDS.docs.versionUnreadable; }
    else if (read.value.text === null) { blocks = []; message = WORDS.docs.versionUnreadable; }
    else { blocks = parseDocument(read.value.text); note = read.value.note.trim() === "" ? null : clip(read.value.note, 600); at = read.value.at === "" ? null : read.value.at; }
    // The pending version is approved only once its text is drawn.
    if (pending && blocks !== null && message === null) addGestures();
  } else {
    const source = file === "spec" ? (mission?.spec === undefined ? null : specSource(mission.spec)) : (mission?.plan === undefined ? null : planSource(mission.plan));
    blocks = source === null || source.trim() === "" ? [] : parseDocument(source);
    const n = file === "spec" ? mission?.spec?.note : mission?.plan?.note;
    note = typeof n === "string" && n.trim() !== "" ? clip(n.trim(), 600) : null;
    addGestures();
  }
  // The plan carries the start, as « Suivi » does, only when the host offers it (it never offers it with the plan's approval); the spec has none.
  if (!old && file === "split" && g?.launch === true) gestures.push({ id: "start", label: WORDS.follow.gestures.start, primary: true });
  if (!old && detail !== undefined) gestures.push({ id: "talk", label: WORDS.follow.gestures.talk, primary: false });
  return {
    tab, blocks, versions, shown, current, old, wants, note, at, gestures,
    banner: banner(mission, file, gestures),
    approval: old || last === undefined ? null : approvalWords(last.approval),
    options: old ? [] : options(mission, file),
    empty: message ?? (blocks !== null && blocks.length === 0 ? empty : null),
  };
}

/** The band says what waits, from the gesture the host offers on the version the text shows; a text never makes it appear. */
function banner(mission: MissionDetail | undefined, file: "spec" | "split", gestures: DocGesture[]): DocModel["banner"] {
  const shown = gestures.find((g) => g.id === "approve");
  const offer = shown === undefined ? null : approveOffer(mission, file);
  if (offer === null || offer.revision !== shown?.revision) return null;
  const h = WORDS.follow.head;
  return { offer, title: file === "spec" ? h.specApproval(offer.revision) : h.splitApproval(offer.revision) };
}

const bare = (tab: DocTab, blocks: Block[] | null, empty: string | null): DocModel =>
  ({ tab, blocks, banner: null, versions: [], shown: null, current: null, old: false, wants: null, approval: null, note: null, options: [], gestures: [], empty, at: null });

/** « Besoin »: the ticket's text as the host gave it. Its reprise of the old « Demande » is here; the local clarifications are not (said on the page). */
export function needModel(detail: IssueDetail | undefined): DocModel {
  if (detail === undefined) return bare("need", null, null);
  const text = detail.description.trim();
  return bare("need", text === "" ? [] : parseDocument(text), text === "" ? WORDS.docs.noNeed : null);
}

export const docModel = (tab: "need" | "spec" | "plan", detail: IssueDetail | undefined, reads: DocReads): DocModel =>
  tab === "need" ? needModel(detail) : fileModel(tab === "spec" ? "spec" : "split", detail, reads);
