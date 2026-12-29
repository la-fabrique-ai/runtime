// What the Hosts page shows, as data (T-210.3): a card per host made of rows, each row saying what is known, in what tone, and the gestures at its right; the section « Ce poste »; the page
// with no host. No Herdr here, no words but the ones words.ts holds: a test drives the model with what the engine read, and the page only draws it.
import type { HostsState } from "../../engine/contract.ts";

export type HostTone = "normal" | "warning" | "ok" | "alert" | "quiet";
/**
 * `terminal`: opens `forge` in a terminal on the engine's argv (`kind` says which one, `argv` is what the engine wrote; the store checks it again). `here`: acts on the page.
 * `page`: shows this host, then its Project page.
 */
export type HostGesture =
  | { kind: "terminal"; id: "update" | "install" | "remove" | "attach" | "install-new"; label: string; argv: string[] }
  | { kind: "here"; id: "output"; label: string }
  /** The gestures of T-211 that act on the page: « Rouvrir » (`look: primary` when the connection is closed; `busy` while its one request is out), « Détacher », « Choisir un dossier » / « Fermer ». */
  | { kind: "here"; id: "reopen" | "detach" | "briefs-pick"; label: string; look?: "primary"; busy?: true }
  | { kind: "page"; id: "project"; label: string };

export type HostRow = {
  id: string; label: string; value: string; mono: boolean; tone: HostTone;
  /** The end of the value, in its own tone (« 3 commits de retard »). */
  mark: { text: string; tone: HostTone } | null;
  /** A small round dot before the value (the connection, the state). */
  dot: HostTone | null;
  detail: string | null; detailTone: "quiet" | "warning";
  /** A third line in the font of code: a command to read or copy, never one the page runs. */
  command: string | null;
  gestures: HostGesture[];
  /** The row says what the console had read: it is drawn quiet. */
  old: boolean;
  /** The row is being read: the page draws grey shapes in its place. */
  reading?: true;
};

/** What the human has open on a card, as the page draws it (T-211.2). */
export type HostAsk = { title: string; text: string; busy: boolean; error: string | null };
export type PickerEntry = { name: string; detail: string; selected: boolean };
export type PickerModel = {
  shown: string; hasParent: boolean; truncated: boolean;
  body: { kind: "reading" } | { kind: "failed"; error: string } | { kind: "list"; entries: PickerEntry[] };
  canChoose: boolean; choosing: boolean; error: string | null;
};

export type HostCardState = "answering" | "silent" | "closed";
export type HostOutput = { head: string; lines: string[] };
export type HostCardModel = {
  host: string; name: string;
  /** `VM distante · alias SSH x` / `VM Lima, sur ce poste`. */
  kindText: string; alias: string | null;
  state: HostCardState; pill: string;
  /** The card of a host that does not answer has an orange frame. */
  frame: "normal" | "warning";
  gestures: HostGesture[];
  rows: HostRow[];
  /** The output of the last update, when « Voir la sortie » is open. */
  output: HostOutput | null;
  /** The note under the connection row when the connection is closed: what to do, and the refusal of the last « Rouvrir » when there was one. */
  note: { title: string; text: string; refused: string | null } | null;
  /** The question of « Détacher », in the card, under its head. */
  ask: HostAsk | null;
  /** The folder picker of the briefs row, open under it. */
  picker: PickerModel | null;
};

export type StationModel = { phase: "reading" | "ready" | "failed"; rows: HostRow[] };

export type HostsPageModel = {
  phase: "reading" | "ready";
  /** No host on this machine: the page with a sentence and two gestures. */
  none: boolean;
  summary: string | null;
  cards: HostCardModel[];
  station: StationModel;
  /** The reading of this machine's side failed (the cards keep what the rail knows) / is the one before. */
  unreadable: string | null;
  stale: string | null;
  /** « Ajouter un hôte »: whether its menu is open, and the argv of its two entries (null while not read). */
  add: { open: boolean; attach: string[] | null; install: string[] | null };
};

export type StateView = HostsState;
