// What the Project page shows, as data (T-205.3): sections made of rows, each row saying what is in place, in what tone, and the gestures at its right. No Herdr here, no words but
// the ones words.ts holds: a test drives the model with what the engine read, and the page only draws it.
import type { Results } from "../../engine/contract.ts";
import type { Loadable } from "../state/loadable.ts";

/** `missing`: what the project lacks (drawn orange). `quiet`: a value that is a default, or not known. */
export type RowTone = "normal" | "missing" | "quiet";
/** `terminal`: opens `forge project` in a terminal (the « › » of the mock-up). `here`: acts on the page (reads, folds). */
export type Gesture = { kind: "terminal" | "here"; id: string; label: string };

export type PrepareFacts = { version: string | null; played: number | null; present: number | null; local: "same" | "other" | "unknown" | "no-clone" | "no-folder" | "unreadable" | null };
export type Row = {
  id: string; label: string; value: string; mono: boolean; tone: RowTone;
  detail: string | null; detailTone: "quiet" | "missing";
  gestures: Gesture[];
  /** The row is being read: the page draws grey shapes in its place. */
  reading?: true;
  /** The preparation row only: its facts, as numbers and closed words. */
  prepare?: PrepareFacts;
  /** The CI row while it is being edited: the page draws a field in the place of the value (T-206.3). */
  editor?: { kind: "ci"; changed: boolean; saving: boolean; error: string | null };
};

/** The folder picker of a clone, open under the clone row. `body.list`: the folder shown, its parent, its folders with their state; only `choosable` ones are offered « Choisir ce dossier ». */
export type PickerModel = {
  repo: string; shown: string | null; hasParent: boolean; choosing: boolean; error: string | null;
  body: { kind: "reading" } | { kind: "failed"; error: string } | { kind: "list"; entries: { name: string; state: "clone" | "worktree" | "other" | "not-git"; choosable: boolean; selected: boolean }[]; truncated: boolean };
  canChoose: boolean;
};
/** « Envoyer une version »: asked, with what would go. */
export type SendModel = { repository: string; phase: "reading" | "asking" | "sending" | "done" | "failed"; folder: string | null; version: string | null; files: number | null; message: string | null };

export type PrepareOutput = Results["prepare.output"];
/** What the store keeps of « Voir la sortie »: whether it is open, the executor chosen, and the last reading of each executor's output. */
export type OutputState = { open: boolean; executor: string | null; reads: ReadonlyMap<string, Loadable<PrepareOutput>> };
export type OutputModel = {
  executors: { name: string; selected: boolean; state: string | null }[];
  selected: string | null;
  body: { kind: "none" } | { kind: "reading" } | { kind: "failed"; error: string } | { kind: "text"; head: string; lines: string[]; clipped: number; stale: boolean };
};

export type RepositoryCard = {
  id: string; name: string; repo: string; base: string | null;
  /** The pill of the host's access: `null` when the host does not say. */
  readable: { ok: boolean } | null;
  /** What is missing, as closed words (`unreadable`, `no-key`, `no-clone`, `no-ci`): a folded card shows them as pills. */
  missing: ("unreadable" | "no-key" | "no-clone" | "no-ci")[];
  folded: boolean;
  rows: Row[];
  gestures: Gesture[];
  picker: PickerModel | null;
  /** « Retirer » asks first: true while the question is open. */
  removing: boolean;
};

export type ProjectModel = {
  phase: "reading" | "failed" | "ready";
  error: string | null;
  /** The last reading failed and the page shows the one before. */
  stale: string | null;
  /** The host gives no settings (it does not announce `project.settings`): those lines are left out, and the page says it in one line. */
  omitted: boolean;
  /** The argv of « Ouvrir forge project dans un terminal », as the engine wrote it; null when the host size is not read. */
  command: string[] | null;
  summary: string | null;
  executors: { rows: Row[]; output: OutputModel | null; send: SendModel | null };
  tickets: { rows: Row[] };
  repositories: { count: number; folded: boolean; cards: RepositoryCard[] };
};
