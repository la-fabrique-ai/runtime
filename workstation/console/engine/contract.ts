import type { BriefSummary } from "../../../shared/src/console-engine/brief-summary.ts";
import type { NextToPrepare, OptionsCard, PageTicket, VersionsCard } from "../../../shared/src/console-engine/brief-page.ts";
import type { FilterId } from "../../../shared/src/console-engine/ticket-category.ts";
import type { RunBlockCode, RunGesture, RunKind, RunState } from "../../../shared/src/console-engine/host-run.ts";
import type { NotebookSearchReply } from "./notebook-search.ts";
import type { SearchReply } from "./ticket-search.ts";
import type { PilotSendRefusal } from "../../../shared/src/workstation-api/pilot-diagnostics.ts";
import type { OptionName, SubtaskKind, SubtaskStatus } from "../../../shared/src/ticket/model.ts";
import type { NotAppliedReason } from "../../../shared/src/ticket/brief-options-note.ts";
import type { StackReplacement, Waits } from "../../../shared/src/ticket/replacement.ts";
import type { CodeFetchReply, CodeReadReply } from "../../../shared/src/console-engine/code-diff.ts";
import type { PilotConversation } from "../../../shared/src/workstation-api/pilot-conversation.ts";

export type Stage = "prepare" | "develop" | "test" | "validate";

export interface Project {
  host: string;
  name: string;
  /** Whether the screen may try ticket reads. A team summary failure leaves an installed host selectable. */
  reachable: boolean;
  /** The reason forge gave for failing to read the team during discovery. */
  error?: string;
  /** The commit and date of this machine's forge and of the host's, as `hello` says them; `host` is null when the host does not say. */
  forge?: { workstation: string; host: string | null; /** T-210.2: the host's commit as `hello` gave it (hexadecimal, checked), next to the short text; absent when it did not say. */ hostCommit?: string };
  /** The console's `autoPreview` setting (settings.json): start the preview of main when the console opens, Voir when a ticket in Validation opens. */
  autoPreview?: boolean;
  /** `forge preview --main --yes --host <host>`, when the project's first repository has a launch list; absent otherwise. */
  mainPreview?: string[];
  /** T-167: the host's commit is later than this machine's clone (both dates known, the commits differ): the host was updated, this clone was not. */
  hostNewer?: true;
  /**
   * What the connection to the host is (T-130): `connected` (it answered), `unreachable` (it does not answer: no signature was
   * asked), `awaiting-human` (a signature was asked and not given: forge asks no more until the human's gesture, the button
   * "Se reconnecter"). Optional: an engine of before does not say it, a screen of before ignores it; a word of a newer engine
   * is shown as no state.
   */
  connection?: "connected" | "unreachable" | "awaiting-human";
  /**
   * T-225.3: the host's alerts (memory, disk, a pause that lasts, « not read for N minutes »), one text per line, cleaned and bounded by the engine; read from the `status` the engine makes
   * for this list anyway. Absent when the host says none or does not announce `status.host-alerts`. Only the Hosts page of the new console draws it.
   */
  alerts?: string[];
}

/** T-206.2: what a folder is to the repository of the project: its clone (the main working tree), another working tree of it, another repository (or one with no GitHub origin), or no git working tree. */
export type FolderState = "clone" | "worktree" | "other" | "not-git";
export interface FolderEntry { name: string; state: FolderState; /** Only a `clone` can be chosen. */ choosable: boolean }

/** T-211.1: one sub-folder of the picker of a host's briefs folder: its name and what it holds (the entries that are a brief: a folder or a Markdown file; the Markdown files at its root). */
export interface BriefsFolderEntry { name: string; briefs: number; markdown: number }

interface OnHost {
  /** Installed forge host. May be omitted when exactly one host is installed. */
  host?: string;
}

export interface TicketProblem {
  text: string;
  /** ISO timestamp, or null when the orchestrator has no retry scheduled. */
  retryAt: string | null;
}

export interface IssueSummary extends OnHost {
  key: string;
  title: string;
  status: string;
  missionStage?: Stage;
  /**
   * The stage and the state the host gives (T-131, `ticketStage` and `ticketState`; `stage`: request, need, spec, plan, ready, development, qa, review, pull-request, done, cancelled;
   * `state`: paused, you, replacement, waiting, running), with the reason (a code, at most one id) and since when. A word of a newer host is given as it
   * is. Absent from an older host, or when its form is not the host's: `missionStage` and `waits` are then the console's own calculation.
   */
  ticketStage?: string;
  ticketState?: string;
  stateReason?: { code: string; id?: string };
  stateSince?: string;
  problems?: TicketProblem[];
  /**
   * What the ticket waits for from the human, as forge says it (docs/reading.md, "What waits for the human"):
   * "held", else forge's `awaits` ("answer", "review", "merge", "question", "spec-request", "spec-approval",
   * "split-approval"). A value of a newer host is given as it is. Absent: it waits for nothing.
   */
  waits?: string;
  /** Since when it waits (ISO 8601), when forge wrote that time. */
  waitingSince?: string;
  /** The sprint its tracker put it in (`state` "active", "planned", or a newer word): absent outside any sprint. */
  sprint?: { name: string; state: string };
  /** Its priority, from 0 (none) to 4 (1 the most urgent); absent when forge did not say. */
  priority?: number;
  /** The priority the hand-out gives it (T-79) when it differs from its own: that of a ticket that waits for it, `for` its key. Absent otherwise. */
  effectivePriority?: { priority: number; for: string };
  /** Its rank in its tracker's backlog order, compared byte by byte, only between tickets of one host. */
  rank?: string;
  /** The tickets it waits for, each with its status as the list words it, and whether it is satisfied (`done`, merged). */
  dependsOn?: { key: string; status: string; satisfied: boolean }[];
  /** Ready but held back by a ticket it waits for: no executor, and none awaited; forge launches it at the last one. */
  retained?: boolean;
  /** The ticket whose branch it starts from (T-23), once that ticket has passed its QA. */
  startsFrom?: string;
  /** Who works on it now, as forge says (`working`): executor null when forge does not know which one. */
  working?: Working[];
  /** Its sub-tasks, counted by state (`subtasks`). */
  subtasks?: SubtaskCounts;
  /** Its preparation on a screen: whether the Pilot works on it or waits, on what, and since when (`pilot`). */
  pilot?: { state: "working" | "waiting"; on: string | null; since: string; queued?: true; rank?: number };
  /** Its status as forge says it (`todo`, `spec`, `dev`, `qa`, `human-review`, `pr-review`…). */
  phase?: string;
  /** T-171: the brief files it comes from, `<set>/<file>` (the host's `briefs`, checked paths only); absent from an older host, which is not the same as no brief. */
  briefs?: string[];
  /** T-232 (capability `ticket.screens`): the ticket changes a screen and the QA did not look at it. Present only when the host says so; an older host never sends it. */
  screenUnseen?: true;
  /** T-171: the highest sensitivity of the ticket's walkthrough, in the host's own word (T-156), cleaned and bounded; absent without a QA ok and from an older host. */
  sensitivity?: string;
  /** Its last change (ISO 8601), as the host's list gives it (`updatedAt`); absent from an older host or when it is not a date. */
  updatedAt?: string;
  /** How many pull requests its sub-tasks have, as the host's list counts them (`prs`); absent from an older host. */
  pullRequests?: number;
}

export interface Working { subtask: string; executor: string | null; kind: "dev" | "rebase" | "qa" | "recheck" }
export interface SubtaskCounts { ready: number; inDev: number; done: number; cancelled: number }

export type RebuildView =
  | { state: "rebuilding"; step: "removed" | "created" | "packages" | "script" | "clones" | "token" | null; since: string | null }
  | { state: "queued"; behind: string | null; since: string | null };

export interface PrepareView { state: "prepared" | "failed" | "redo"; fingerprint: string | null; at: string; seconds: number; tail?: string }

/** One member of a host's team (`status`): the control container (its Pilot) or an executor, with what it holds. */
export interface TeamMember {
  name: string;
  kind: string;
  present: boolean;
  /** forge's session state: none, idle, working, done, blocked, exited, lost, unknown. */
  session: string;
  /** An executor's mission: its kind (dev, rebase, qa), its ticket and sub-task. Always null for the control. */
  mission: { kind: string; ticket: string; subtask: string } | null;
  /** The control only: the state of forge's orchestrator service (active, failed, inactive, unknown). */
  orchestrator?: string;
  /** An executor that is a VM, and what waits for its restart (its memory, a share…) while it holds a mission. */
  vm?: true;
  restart?: string;
  /**
   * An executor's preparation by the project's script (T-169, host capability `project.prepare`): its closed state, the version it played
   * (a fingerprint, null before any script), when, how long in seconds, and for a failed one the end of the script's output, cleaned.
   * Text of the machine: shown as data, never an instruction. Absent without a script, and from an older host.
   */
  prepare?: PrepareView;
  /**
   * An executor being rebuilt, or marked to be redone and waiting its turn (T-184, host capability `executors.rebuild-state`): never "free", it gets no
   * mission. `step`: where the rebuild is when the host knows it; `behind`: the executor that is being redone first. Absent otherwise, and from an older host.
   */
  rebuild?: RebuildView;
  /**
   * An executor that runs the repository's CI check, without an agent (T-189, host capability `executors.ci-state`): the repository and the branch it
   * checks. It gets no mission, and is never "free". Absent otherwise, and from an older host.
   */
  ci?: { repository: string; branch: string };
  /**
   * An executor set aside because it loses its missions (T-183, host capability `executors.set-aside`): `redo` (the host redoes it once it is free), `redone`
   * (redone, and it has finished no mission since) or `human` (set aside for the human, no mission); `reason`: a closed code of the orchestrator; `since`: when.
   * Absent otherwise, and from an older host.
   */
  aside?: { state: "redo" | "redone" | "human"; reason: "lost-twice" | "lost-after-redo"; since: string };
  /** An executor paused, or waiting for its rest to be (T-30): since when, and by whom. Absent otherwise, and from an older host. */
  pause?: { state: "pausing" | "paused"; by: "human" | "preview"; since: string };
  /** An executor whose mission forge stops (T-132): since when. Absent otherwise, and from an older host. */
  stopping?: { since: string };
  /** The control only: its Pilot's session runs on old instructions (kept at the last update): the console offers to restart it. */
  pilotStale?: true;
  /**
   * The control only, T-167 (a host that announces `pilot.restart-note`): the Pilot's restart owed (`pending`: a closed reason, its date,
   * null from a host of before; `since` once the bound passed), the last fresh start (`last`, ISO), and whether the host takes
   * "do not restart" (`canDrop`: the capability is announced).
   */
  pilotRestart?: { pending?: { reason: string; at: string | null; since?: string }; last?: string; canDrop?: true };
}

/**
 * The size of a forge, as `forge project --json` says it: its executors (how many, the memory, CPUs and disk of each,
 * container or VM), the control's memory, and the machine under them. null: forge leaves it to its default.
 */
export interface HostSize {
  executors: { count: number | null; memory: string | null; cpu: number | null; kind: string | null; disk: string | null };
  control: { memory: string | null };
  /** The machine: its memory, its CPUs, and what forge keeps aside for the system. Absent when forge does not say. */
  machine?: { memoryBytes: number; cpus: number; reserveBytes?: number };
  /** Whether forge says the host is a VM. */
  vm: boolean;
  /** The project's repositories: its GitHub name, the base its tickets start from, whether the host can read it (null: not said), its deploy key. */
  repositories: {
    name: string; repo: string; base: string | null; readable: boolean | null; deployKey: boolean; contributor?: boolean;
    /** T-205.2, from a host that gives the CI (`project.ci`) or the settings (`project.settings`): each is absent from an older host and when its value is not of the shape the host documents. */
    ci?: { command: string; timeoutSeconds?: number }; lfs?: boolean; specDir?: string | null;
    /** T-205.3: the clone this machine registered for it (`hosts.json`), the home folder as `~`, cleaned and bounded; absent when none. Read, never written. */
    clone?: string;
  }[];
  /** The system packages added to the executors. */
  packages: string[];
  /** The Studio the tickets come from, when the project is connected to one. */
  studio?: { origin: string; backlog: string | null; epic: string | null; organisation?: string };
  /**
   * T-205.2, from a host that announces `project.settings`: what the Project page shows of the project's settings. Each field is optional and absent when the host does not give
   * it or gives a value out of its shape; never a token, a key or the egress list (the host gives their count at most). Absent as a whole from an older host.
   */
  settings?: {
    executors: { strict?: boolean; egressExceptions?: number };
    tickets: { connector?: "markdown" | "studio" | "adapter"; prefix?: string; gitIdentity?: { name: string; email: string } | null };
    briefs: { dir?: string; studio?: { folder: string; set: string } };
  };
  /** T-206.3: the host announces `project.ci-write`: the page may offer the field of the CI (else the terminal). */
  ciWrite?: true;
  /** T-205.2: the argv of « Ouvrir forge project dans un terminal », written here and nowhere else: exactly `[forge, "project", "--host", <alias>]`. */
  command: string[];
}

/**
 * T-205.2: the project's preparation script as the Project page reads it (action `prepare.state`; a reading, nothing is written). `executors` is absent when the team
 * could not be read; `local` says whether the `.runtime/prepare/` folder of a clone on this machine is the version the host keeps.
 */
export interface PrepareOverview {
  host: string;
  supported: boolean;
  script: { fingerprint: string; files: number } | null;
  executors?: {
    /** The executors present, and how many of them played the host's version (`played`), failed it (`failed`) or are marked to redo it (`redo`). */
    present: number; played: number; failed: number; redo: number;
    rebuilding: { executor: string; state: "rebuilding" | "queued"; step?: string | null; behind?: string | null; since: string | null }[];
  };
  local: {
    /** `no-clone`: no clone of the project registered for this host; `no-folder`: none holds a `.runtime/prepare/`; `unreadable`: it does but cannot be read as a script folder; `read`. */
    state: "no-clone" | "no-folder" | "unreadable" | "read";
    repository?: string;
    fingerprint?: string;
    /** Whether it is the host's version; absent when the host keeps no script. */
    same?: boolean;
  };
}

/**
 * T-210.2: what the Hosts page reads of this machine's side of each host (action `hosts.state`; reads only, no connection, no network). Every text that came from a host or a
 * file is cleaned and bounded by the engine; no path outside the home folder is given (`~/…`, or absent).
 */
export type HostLag = { state: "behind"; count: number } | { state: "unknown" } | { state: "different" };
/** What the engine kept of the last successful reading of a host (the console's own folder, never the machine's inventory). */
export interface HostLastRead {
  /** ISO 8601, when the reading succeeded. */
  at: string;
  /** The host's forge as the short text of `hello` (« 1a2b3c4 (2026-12-17) »), and its commit as given. */
  version: string | null; commit: string | null;
  /** The project as `project.read` summed it, when it was read: repositories by name, the number of executors, the mode. */
  project?: { repositories: string[]; executors: number | null; mode: "supervised" | "contributor" | null };
}
export interface HostUpdateView {
  /** ISO 8601, the end of the last `forge update` that went through. */
  at: string; from?: string; to?: string;
  redo: { todo: string; command: string; why: string[]; cost?: string; canWait?: boolean }[];
  left: { name: string; reason: string }[];
  /** The last lines of the command's output, each cleaned and bounded. */
  output: string[];
}
export interface HostCard {
  host: string;
  /** `lima`: a VM on this machine; `remote`: another machine reached by its SSH alias. */
  kind: "lima" | "remote";
  /** Installed from another machine and attached here: this machine can neither update nor install it. */
  attached: boolean;
  /** The commit this machine last deployed to it and the date of the last whole playbook (the inventory); absent when none. */
  deployed?: string; playbookAt?: string;
  /** The briefs folder this machine keeps for it (the home folder written `~`; null when it lies outside the home folder) and its set. */
  briefs?: { folder: string | null; set: string };
  /** The project's repositories as the inventory names them. */
  repositories: string[];
  lastRead: HostLastRead | null;
  /** The lag of the commit last read, against this machine's forge clone; null when no commit was ever read. Meaningful as the host's own only when it answers now. */
  lag: HostLag | null;
  /** What `forge update` kept here (`last-update.json`, read again and cleaned); `unknown`: no such file on this machine (never updated from here, or attached). */
  update: { state: "unknown" } | ({ state: "read" } & HostUpdateView);
  /** Only for a Lima host the screen said does not answer: Lima's one answer (`stopped`, `running`), or `unknown` (no Lima, no answer, no such VM). */
  vm?: "stopped" | "running" | "unknown";
  /** T-210.3: the name Lima gives the VM, only when `vm` is `stopped` (the card says `limactl start <name>`; no forge command starts it). */
  vmName?: string;
  /**
   * T-210.3: the argv of the gestures that open the terminal, written by the engine and nowhere else (exactly `[forge, update|install|remove, "--host", <alias>]`). An attached host has
   * no `update` and no `install` (this machine cannot do either) and no `remove` (it is detached, not removed).
   */
  commands: { update?: string[]; install?: string[]; remove?: string[] };
}
export interface StationState {
  /** The folder of this machine's forge (`~/…`); null when it lies outside the home folder. */
  folder: string | null;
  /** The commit and date of this machine's forge, as a short text. */
  version: string;
  /** Against `origin/main` as the last fetch left it (no network): `current`, `behind` (commits missing), `ahead`, `diverged`, or `unknown` (no such reference). */
  origin: { state: "current" | "unknown" } | { state: "behind" | "ahead"; count: number } | { state: "diverged"; behind: number; ahead: number };
  /** `installed`: node_modules is the one the lockfile asks for; `outdated`: it is not; `missing`: no node_modules; `unknown`: it cannot be told. */
  dependencies: "installed" | "outdated" | "missing" | "unknown";
  /** The version of the assembled screen; null (« inconnue ») while nothing stamps it, never guessed. */
  screen: string | null;
}
export interface HostsState {
  hosts: HostCard[]; station: StationState;
  /** T-210.3: the argv of « Ajouter un hôte »: `[forge, "attach"]` and `[forge, "install"]` (no host named). */
  commands: { attach: string[]; install: string[] };
}

/**
 * T-241.3: a long command the engine runs for a host and follows without the page (`hosts.run` starts `forge update`, `hosts.run-state` reads it). The state is kept on this machine, so any
 * engine, window or reopened console reads the same. Every text is cleaned and bounded by the engine; nothing here is a path or a secret.
 */
export interface HostRunStep {
  /** A step of the closed list of the kind (`shared/src/steps/steps-file.ts`). */
  id: string;
  status: "pending" | "running" | "done" | "failed";
}
export interface HostRun {
  kind: RunKind;
  state: RunState;
  /** ISO 8601. `endedAt` is absent while it runs and when the end was not seen (`interrupted`). */
  startedAt: string; endedAt?: string;
  /** The commits (short) the host ran before and after, when they are known. */
  from?: string; to?: string;
  /** The command's exit code, when this machine saw the command end; absent otherwise (it ended while no engine of this machine was watching). */
  exit?: number;
  steps: HostRunStep[];
  /** The step that runs; null when none does. */
  current: string | null;
  /** The step a `failed` run was in, when it is known. */
  failedStep?: string;
  /** False when the steps file could not be read or held a line that is no step of the list: the steps shown are only what could be read, and the page says « étape inconnue » for the rest. */
  stepsKnown: boolean;
  /** The end of the command's output, cleaned and bounded; `cut`: more came before. */
  output: string[]; cut: boolean;
}
export interface HostRunView {
  host: string;
  /** The last run of this host, or null when none was started from this machine. */
  run: HostRun | null;
  /** What stops a launch now, each with the gesture that settles it. Empty: a launch is possible. */
  blocks: { code: RunBlockCode; gesture: RunGesture }[];
  /** The host's lock, as this machine sees it: `free`, `held` (`heldBy` says by whom), `not-seen` (the host does not offer a lock: only a run from this machine is seen), `unread` (not asked: the connection is closed, or the host did not answer). */
  lock: "free" | "held" | "not-seen" | "unread";
  heldBy?: { station: string; kind: RunKind; since: string };
  /** This machine's clone against `origin/main`, said apart: it never stops a launch and the console never pulls. */
  origin: StationState["origin"];
}

export interface IssueDetail extends IssueSummary {
  description: string;
  /** The summary of the QA's dossier when it exists, an agent's text cleaned like the others (the description holds it too, when it stands in for it); absent without a dossier summary. */
  qaSummary?: string;
  url: string;
  /** The ticket's mission, built from the same reading when it has one: the screen then asks for no second `missions.show` to open it. */
  mission?: MissionDetail;
}

export interface Mission extends OnHost {
  issueKey: string;
  title: string;
  stage: Stage;
  /** What it waits for from the human and since when, who works on it, its sub-tasks and problems: as its issue says. */
  waits?: string;
  waitingSince?: string;
  working?: Working[];
  subtasks?: SubtaskCounts;
  problems?: TicketProblem[];
  phase?: string;
}

export interface Question {
  id: string;
  text: string;
  context: string;
  /** The recommendation recorded on the runtime request, when present. */
  proposals: string[];
  /** Reserved for conversation history. The runtime exposes one answer. */
  replies: string[];
  /** The text recorded by request.answer, including a validated recommendation. */
  answer?: string;
  /** The question's revision as the host gave it: an answer goes with it, and the host refuses one that is no longer current. */
  revision?: number;
}

export interface SpecPassage {
  text: string;
  /** Author of the runtime spec. */
  source: string;
  /** Reserved for version history. */
  changed?: boolean;
}

export interface Spec {
  /** The runtime exposes the current document as version 1. */
  version: number;
  note: string;
  sections: { title: string; passages: SpecPassage[] }[];
  requests: string[];
  /** Set when there are live sub-tasks or the ticket has left preparation, or when the version shown is approved. */
  validated?: boolean;
  /** The change the human asked on the version shown, while the Pilot rewrites it (a ticket prepared on a screen). */
  changeAsked?: string;
  /** The Pilot deposited this version during the review (T-162): it is not an answer to a gesture, and nothing approved it. */
  depositedInReview?: boolean;
}

/** How a version was approved (the host's `approval`, T-133): by a gesture of a person, or by the option of the ticket (`by` is then the host's reserved name). `by` and `at` are the host's texts, cleaned. */
export interface VersionApproval { kind: "gesture" | "automatic"; by: string | null; at: string }
/** The last version of the spec or the plan as the host numbers it (T-171), with how it was approved; read for a ticket prepared on a screen, launched or not. */
export interface LastVersion { version: number; approval?: VersionApproval; /** When the host recorded this version (T-171.2: the journal dates it); absent when the host did not say. */ writtenAt?: string }

/** One sub-task of a ticket as its page draws it (T-171.2): what the host says of its runs and the report the forge filed under it. `seconds`: the runs the host ended; `since`: the start of the run still open. */
export interface SubtaskLine { id: string; title: string; repository: string; kind: string; status: string; executor?: string; seconds?: number; since?: string; report?: { at: string; text: string }; resolves?: string; /** T-221.3: its pull request has no object: `to-close` (forge closes it at the next synchronisation) or `closed`; absent: nothing to say (and from an older host). */ pr?: "to-close" | "closed" }
/** The dated marks the host gives on a ticket (T-171.2): its pause, the change asked, the « pass now ». */
export interface TicketMarks { parked?: { by: string; at: string }; changing?: { by: string; at: string; file: string; revision: number }; pass?: { by: string; at: string } }

export type Tool = "claude" | "codex" | "opencode";

/** The agents' settings of a host (`forge agents`): which tool, model and effort each role and ticket runs. */
export type AgentRole = "pilot" | "dev" | "qa";
export type AgentEffort = "low" | "medium" | "high" | "xhigh" | "max";
/** model and effort null: the tool's own default. */
export interface AgentProfile { agent: Tool; model: string | null; effort: AgentEffort | null; smallModel?: string | null }
export interface AgentsView {
  host: string;
  roles: Record<AgentRole, AgentProfile>;
  /** A ticket's own development or QA, over its role's. */
  tickets: Record<string, { dev?: AgentProfile; qa?: AgentProfile }>;
  /** The logins the host holds: a tool without its own cannot run. */
  credentials: Record<Tool, boolean>;
  /** What each container's session was started with. */
  running: Record<string, AgentProfile>;
  /** The models on offer, when read (agents.read): any name the tool accepts still works. */
  models?: Record<Tool, { name: string; efforts: AgentEffort[] }[]>;
}

/**
 * The project's launch list (launch.json on the host): what a preview runs in the host's preview container. `setup`:
 * steps run one after the other; `services`: run together, each with its page (`url`) or other forwarded `ports`.
 * The host's schema (shared/src/workstation-api/launch.ts) decides what is valid; this is its shape.
 */
export interface LaunchStep { name: string; dir?: string; run: string }
export interface LaunchService extends LaunchStep { url?: string; ports?: number[] }
export interface LaunchList { setup: LaunchStep[]; services: LaunchService[] }

/** A variable of a repository's preview: a name and its value, shown as typed (test values, kept on the host). */
export interface PreviewVar { name: string; value: string }
/** A repository's preview variables: files (a place in the repository, its variables) and the variables with no file, given to every step and service. */
export interface PreviewEnv { files: { path: string; vars: PreviewVar[] }[]; vars: PreviewVar[] }

export interface PlanTicket {
  /** Runtime sub-task ID. */
  id: string;
  status?: Exclude<SubtaskStatus, "cancelled">;
  kind?: SubtaskKind;
  /** ID of the implementation whose branch this fix uses. */
  fixes?: string;
  title: string;
  /** What it changes for the user. */
  change: string;
  how: string;
  covers: string[];
  /** Preceding implementation in this repository, or the target of a fix. */
  after: string[];
  /** Legacy planning fields. Forge supplies no estimate, risk assessment or executor schedule. */
  minutes: number;
  sensitive: boolean;
  parallel: { dev: 1 | 2; step: number };
  /** Same runtime ID as `id`. */
  key?: string;
  /** The repository the sub-task changes, as forge names it. */
  repository?: string;
  /** What it waits for while the ticket is replaced on its base (never started, to replace, replacing...); absent otherwise. */
  waits?: Waits;
  /** The pull request forge recorded for an implementation (a fix has none), from the plan itself: it outlives the run, so a `ready` sub-task handed back keeps it. */
  pr?: string;
  /** A fix placed for a merged sub-task (T-176), as the host reads it: that sub-task and the branch it sits on. Absent from the others and from an older host. */
  repairsMerged?: { repairs: string; branch: string };
}

export interface Plan {
  found: { id: string; title: string; change: string }[];
  /** Live sub-tasks ordered by position and rank. */
  tickets: PlanTicket[];
  /** Legacy planning fields kept for screen compatibility. */
  testMinutes: number;
  validationMinutes: number;
  advice: string;
  team: Tool[];
  /** Set when the runtime exposes live sub-tasks. */
  launched?: boolean;
  /** A split not launched yet (a ticket prepared on a screen): its version, whether it is approved, the change asked on it. */
  version?: number;
  validated?: boolean;
  changeAsked?: string;
  /** The Pilot deposited this version during the review (T-162), with this note: an agent's text, shown as data. */
  depositedInReview?: boolean;
  note?: string;
}

/** Locally observed work on one sub-task. Read PlanTicket.status for its runtime state. */
export interface TicketStep {
  /** The engine emits build or fix. The review shape is retained for older screens. */
  kind: "build" | "review" | "fix";
  tool: Tool;
  /** ISO timestamps when this machine first observed work and completion. */
  startedAt: string;
  endedAt?: string;
  summary?: string;
  commit?: string;
  /** Legacy review fields. The runtime records QA on the ticket in MissionDetail.qaRuns. */
  accepted?: boolean;
  remarks?: string[];
}

/** A sub-task observed in development or done. */
export interface TicketRun {
  /** The id of its `PlanTicket`. */
  id: string;
  branch: string;
  steps: TicketStep[];
  /** The executor currently holding this sub-task. */
  executor?: string;
  /** PR recorded by forge for an implementation. Fixes share their target's branch. */
  pr?: { number: number; url: string };
}

/** A runtime request answered from the screen through request.answer. */
export interface Request {
  id: string;
  from: "lead" | "dev" | "reviewer";
  /** ID of the sub-task that raised the request. */
  ticketId?: string;
  text: string;
  context: string;
  /** Proposed answers, the recommended one first. May be empty. */
  choices: string[];
  answer?: string;
}

export interface Development {
  /** Started sub-tasks in plan order. */
  tickets: TicketRun[];
  /** Oldest first. */
  requests: Request[];
  /** Legacy field. The engine exposes PRs on implementation runs. */
  pr?: { number: number; url: string };
}

/** A QA report can be visible before the orchestrator records its verdict. */
export interface QaRun {
  /** Time of the verdict note, or of the report while the note is absent. */
  at: string;
  verdict?: "ok" | "ko";
  /** The executor's qa-report and the orchestrator's verdict note, verbatim. */
  report?: string;
  note?: string;
}

/** A defect of a QA round (T-173): texts of agents, cleaned and bounded by the engine; `fixDelivered`: the fixes created for it that are done (the only fate the program knows). */
export type RoundDefectView = { subtask: string | null; text: string; security?: true; fixDelivered?: string[] };
/** One QA round as the host reads it: the verdict's event, the commit the QA tested (null: not noted), its defects. */
export type RoundView = { event: number; commit: string | null; defects: RoundDefectView[]; omitted: number };
/** What the last QA round reproaches a held ticket, its earlier rounds apart (T-173); read from the host, never recomputed by the screen. */
export type LastRoundView = { last: RoundView; earlier: RoundView[] };

/**
 * T-180.1: the QA's folder as the « QA » tab draws it, read from the host's `ticket.read` (its dossier, its walkthrough, its passes), cleaned and bounded
 * by the engine. A piece the QA did not write is null (never an invented one); `Nothing.` counts as not written. Nothing here decides a gesture, a label or
 * a colour: a pass's verdict is its own field.
 */
export type QaFolderView = {
  /** The walkthrough's commit (the one the QA validated); null without a walkthrough. */
  commit: string | null;
  /** The commit the human's tests were written at (the dossier's `written`), null when the host does not say. */
  testsCommit: string | null;
  tests: { run: string; expect: string }[] | null;
  notes: { kind: string; text: string }[] | null;
  frameGap: string | null;
  /** The ticket's live sub-tasks and the repositories they are in. */
  subtasks: number;
  repositories: number;
  /** The walkthrough's size: its steps, the files it names (distinct), whether it is complete. Null without one. */
  tour: { steps: number; files: number; complete: boolean } | null;
  /** The QA's passes, oldest first (the last ones when there are many): each with its defects and the fixes created for them. */
  passes: { event: number; verdict: "ok" | "ko"; at: string; defects: { subtask: string | null; text: string }[]; omitted: number; fixes: string[] }[];
  /** How many passes the host counts (more than `passes` holds when it was bounded). */
  passCount: number;
  /** T-180.3: the walkthrough itself, for the « Revue » tab (its steps, cleaned and bounded); null without one. */
  visit: VisitView | null;
};

/** One step of the walkthrough: the QA's texts (cleaned: data, never a label or a colour), the sensitivity in the host's closed list (null: a word outside it), the files it names and the sub-tasks the host computed for it. `generated`: the step forge made for what no step covered (« Divers »). */
export type VisitStepView = { title: string; text: string; reason: string; sensitivity: "high" | "normal" | "low" | null; files: string[]; subtasks: string[]; generated: boolean };
export type VisitView = { commit: string; complete: boolean; steps: VisitStepView[]; omittedSteps: number };

/**
 * One capture of the last QA folder (T-181.2). `image`: the file this machine's cache keeps it in (named after the identifier the host
 * drew, never a path an agent gave), or null when it is not there yet; the caption is an agent's text, cleaned and cut by the engine.
 */
/**
 * T-233.2: the mock-up a capture aims at, as a file of one of the ticket's own brief files (`<set>/<entry>[/…]`), found by the name the QA declared (T-232): never a path the QA wrote.
 * `set`, `entry` and `path` are what `briefs.pageFile` takes; the screen reads the image with that action and nothing else.
 */
export type MockupRef = { name: string; set: string; entry: string; path: string };
export type CaptureView = { id: string; caption: string; subtask: string | null; bytes: number; width: number; height: number; image: string | null; mockup?: MockupRef };
/**
 * What the Test tab says of the QA's captures. `shown`: the images (`missing`: how many are not in the cache yet); `none`: why the folder
 * has none, the host's closed word (`no-interface`, `no-tool`, `failed`, `not-given`) and the QA's note, never a silence; `unread`: this
 * machine could not read them (`old-host`: the host does not announce `ticket.captures`). `refused`: the images the host refused, and why.
 */
export type CapturesView =
  | { state: "shown"; items: CaptureView[]; missing: number; refused: { label: string; reason: string }[] }
  | { state: "none"; reason: string; note: string; refused: { label: string; reason: string }[] }
  | { state: "unread"; why: "old-host" | "unreadable" };

/** One item of a changed plan: its title (cleaned) and the line that says its sub-task and its fate. */
export type PlanChangeItem = {
  title: string;
  fate: string;
  /** T-171.3: the sub-task the item names and its fate as a closed code (forge's calculation, `shared/src/ticket/plan-summary.ts`); absent when the version says none. `new`: an item with no sub-task. */
  subtask?: string;
  code?: "keep" | "redo" | "remove" | "new";
};
export type PlanChange = {
  /** The version `ticket.approve` is sent at. */
  version: number;
  items: PlanChangeItem[];
  /** The sentences of the summary, one per line. */
  summary: string[];
  /** Approving stops a mission or removes a sub-task: the screen asks « Oui / Non » first. */
  confirm: boolean;
  /** T-171.3: the sub-tasks whose mission under way approving stops (forge's calculation). */
  stopped?: string[];
};

export interface MissionDetail extends Mission {
  /** The answer was recorded, but the rest of the mission is the snapshot from before the answer. */
  stale?: true;
  /** Reserved for additional operator context. */
  details: string[];
  /** Activity inferred from the control session and the available mission files. */
  pilotBusy?: "questions" | "proposal" | "spec" | "split";
  /** Absent until Pilot has sent its first spec. */
  spec?: Spec;
  /** Available when the ticket has live sub-tasks. */
  plan?: Plan;
  /** Live sub-tasks once work starts or preparation ends. */
  development?: Development;
  /** Where the ticket's replacement on its base stands; absent when none is under way. */
  replacement?: StackReplacement;
  /** Oldest first, as recorded on the ticket. */
  qaRuns?: QaRun[];
  /** A held ticket (T-173): what the last QA round reproaches it, the earlier rounds apart. `"unread"`: the host does not send the field (an older host). Absent when the ticket is not held, or the host says there is nothing to show. */
  lastRound?: LastRoundView | "unread";
  /** T-180.1: the QA's folder (dossier, walkthrough size, passes). Absent when the host gives none. */
  qaFolder?: QaFolderView;
  /** The captures of the last QA folder (T-181.2). Absent: nothing to say (no QA yet, or the ticket is finished). */
  captures?: CapturesView;
  /** How the stack was put back on its base (T-42), oldest first: by the host's program, or by an agent, and the ticket's own line saying why. Absent from an older host. */
  replacements?: import("../../../shared/src/ticket/replacement.ts").Replacement[];
  delivery?: "human-review" | "held" | "pr-review";
  /** The review report of the last entry in human-review (what needs the human first, then what was done and verified), verbatim. Absent from an older host. */
  reviewReport?: string;
  /** The proposed title of each sub-task's pull request, as the host reads them. */
  prProposals?: { subtask: string; title: string; body: string }[];
  /** Full argv for separate operator actions in a visible terminal, available during delivery.
   * Run fetch for inspection. Run ship only on a subsequent operator action. `preview` (fetch, then the web project
   * run on this machine) only when the ticket's repository has a launch list; `previewRepository` names that repository (absent: the ticket has none to run). */
  deliveryCommands?: { fetch: string[]; ship: string[]; preview?: string[]; previewRepository?: string; /** T-180.4: only when the host offers the gesture (`offered` of ticket.read): `forge ticket <id> accept` and `relaunch`, in a terminal. */ accept?: string[]; relaunch?: string[] };
  /** T-180.4: the gestures of the human the host offers on a held ticket (`offered` of ticket.read, closed list): "relaunch" after three refusals, "accept" despite the last refusal. Absent: none. */
  heldOffers?: { accept?: true; relaunch?: true };
  /** T-237.2: the human accepted the last refusal of the QA despite it (the ticket is then to review, and ships): who, when, how many defects; never a defect's text. Absent: not accepted, or an older host. */
  acceptedRefusal?: { by: string; at: string; defects: number };
  problems?: TicketProblem[];
  /** forge sync's reading of each sub-task's pull request on GitHub, while the ticket waits for the merge (pr-review). */
  pullRequests?: PullRequestState[];
  /** The team status could not be read. Pilot's session and current executors are unknown. */
  team?: "unavailable";
  /** The team read with the ticket (the same `status`): the page shows it without a second reading. */
  crew?: TeamMember[];
  /** Find this named terminal on this machine in Herdr's terminals() and show its address. */
  pilotTerminal?: { machine: string; name: "agent" };
  /** The Pilot's questions of a ticket prepared on a screen (`preparation.questions`). */
  questions: Question[];
  /** A ticket prepared on a screen, before its launch: the step its preparation is at, from its phase. */
  preparing?: "questions" | "spec" | "plan";
  /**
   * The gestures the host offers on the preparation now (`actions` of ticket.read), each at the version it names:
   * approve or ask a change of the spec or the split.
   */
  offers?: { approve: Partial<Record<PreparedFile, number>>; change: Partial<Record<PreparedFile, number>>; launch?: true };
  /**
   * The version of the plan of a launched ticket that changes, waiting for the human's approval (T-164.2): each item with its
   * sub-task and its fate, and what approving does, said by forge's own table (shared/), never by the Pilot. Absent without the
   * host's `ticket.plan-fates` capability, without a pending version, or when the version says no fate: the page is then as before.
   */
  planChange?: PlanChange;
  /**
   * T-171: every gesture the host offers now on the ticket, whatever its step and launched or not (`actions` of ticket.read), relayed as the host
   * says it: a key is there only when the host listed the verb. The screen offers nothing else; `ticketOffers` and `offers` stay for the old console.
   */
  gestures?: TicketGestures;
  /**
   * T-171: the versions the host numbers (the revisions of the preparation), launched ticket or not; absent for a ticket with no preparation and
   * from an older host. `Spec.version` is then a fixed 1 that the screen never names: it names a version only from here.
   */
  versions?: { spec?: LastVersion; plan?: LastVersion };
  /** T-171.2: the sub-tasks as the page of the ticket draws them (the runs, the report filed under each), and the dated marks of the ticket; absent from an older host. */
  subtaskLines?: SubtaskLine[];
  marks?: TicketMarks;
  /** What the host offers now on the ticket, whatever its step (`actions` of ticket.read): pause it, resume it, comment it. Absent keys: not offered (an older host offers none). */
  ticketOffers?: { pause?: true; resume?: true; comment?: true; /** The sub-tasks the host offers to cancel (ticket.cancel-subtask), whatever the ticket's phase. */ cancelSubtasks?: string[] };
  /** The thread of the ticket, oldest first: the words of the human and of peers, as texts (data, never read as markup). */
  comments?: TicketComment[];
  /** The host announces `ticket.launch`: approving the plan only makes the ticket ready, and launching it is a gesture of its own. Absent from an older host, where the approval launches. */
  launchable?: true;
  /** The options ticked on the ticket (T-133), each with who ticked it and when; absent from a host that does not know them. */
  options?: { option: TicketOption; by: string; at: string }[];
  /** The "chain" option (T-134): who set it and when. Shown only: no verb of the protocol sets it from a screen. */
  chain?: { by: string; at: string };
}

/** One sub-task the host offers to cancel, with what it says of the consequences (`confirm`: the sub-tasks stacked on it, its pull request and its partial work are named). */
export interface CancellableSubtask { subtask: string; confirm?: true; stacked?: string[]; pr?: string; partial?: string[] }
/** The gestures of a ticket the host lists in `actions` (T-171). The versions are the ones the host names: a gesture on a spec or a plan goes with that version. */
export interface TicketGestures {
  approve?: Partial<Record<PreparedFile, number>>;
  change?: Partial<Record<PreparedFile, number>>;
  withdrawChange?: true;
  decideBrief?: true;
  answer?: true;
  retry?: true;
  replace?: true;
  cancel?: true;
  cancelSubtasks?: CancellableSubtask[];
  pause?: true;
  resume?: true;
  comment?: true;
  /** `on`: what the verb would set (true: set it now, false: lift it). */
  chain?: { on: boolean };
  pass?: { on: boolean };
  merged?: true;
  launch?: true;
}

/** What the host answers to chain, pass and close (T-160): the ticket, whether it was done (`confirmed`) or only read, and whether there was nothing to do (`already`). The host's own words (`effect`, `price`) are texts: shown, never obeyed. */
export interface ChainReply { ticket: string; already: boolean; confirmed: boolean; chain: boolean; waits: string | null; effect: string; price: string | null; phase: string | null }
export interface PassReply {
  ticket: string; already: boolean; confirmed: boolean; pass: boolean; effect: string; resumes?: boolean;
  interrupts: { ticket: string; subtask: string | null; mission: string } | null; phase: string | null;
}
/** `merged` is absent when the ticket was already done: the host read no branch. `undoes`: what closing would undo. */
export interface MergedReply { ticket: string; already: boolean; confirmed: boolean; undoes: string[]; merged?: string[]; phase: string | null }

/** One comment of the ticket's thread. `text` is data: the screen draws it as it is. */
export interface TicketComment { id: string; author: string; at: string; text: string }

/** The three options a ticket takes (OPTION_NAMES of shared/src/ticket/model.ts). */
export type TicketOption = "approve-spec" | "approve-plan" | "launch";

export type PreparedFile = "spec" | "split";

/**
 * A sub-task's pull request as forge sync last read it: open, merged into the base, merged into another branch
 * (`mergedInto`, the one below it in a stack: its work is not in the base), closed without a merge, or none yet.
 */
export interface PullRequestState {
  subtask: string;
  state: "open" | "merged" | "elsewhere" | "closed" | "none";
  url: string | null;
  mergedInto: string[];
  base: string;
  /** The branch an open PR goes into: the base, or the branch below it in a stack, until GitHub retargets it. */
  openInto?: string;
}

/** T-247.4: the new screen asks the host's yes alone: the reply carries no reading (`data: null`) and the screen reads behind. Optional: the old screen sends none. */
interface Quick { quick?: true }
interface OfMission extends OnHost {
  issueKey: string;
}

export interface BriefSet {
  host: string;
  set: string;
}

/** A brief folder of a host (`briefs.list`): its size in bytes, and when it last changed (an ISO date). */
export interface BriefFolder {
  set: string;
  files: number;
  bytes: number;
  modified: string;
  /** Files the Pilot wrote there that were not pulled to this machine. */
  pilot: number;
  /** T-197: whether the host offers « retirer » on this set (its `actions` of `briefs.list`); absent from an older host. */
  removable?: boolean;
}

/** A ticket that comes from brief files (`tickets.list`, its `briefs`): each path is `<set>/<file>`. */
export interface BriefTicket {
  key: string;
  title: string;
  status: string;
  paths: string[];
  /** What the rule of « À vous » reads of the ticket (T-196), cleaned: the host's stage and state, what it waits for, how many problems keep it, and the status as its phase. Absent from an older host. */
  ticketStage?: string;
  ticketState?: string;
  stateReason?: { code: string; id?: string };
  waits?: string;
  problems?: number;
  phase?: string;
  missionStage?: string;
}

/** A ticket of a brief, as a line says it (T-196). */
export interface BriefTicketRef { key: string; title: string; status: string }

/** An entry of the folder of this machine, and where it stands against the host (`briefs.local`, T-196). `current` entries are only counted. */
export interface LocalBrief {
  /** The name of the file or folder at the root of the folder, cleaned: a name that is not a path a set takes (`problem: "name"`) is shown, never sent. */
  name: string;
  kind: "file" | "folder";
  /** Its regular files (a folder: how many it holds). */
  files: number;
  title: string;
  /** new: the host has no such brief. modified: changed here, the host is at the version this machine saw. behind: the host holds a version this machine has not seen (or both sides changed, or no record of a push here): a push would be refused. */
  state: "new" | "modified" | "behind";
  /** Why it is behind. */
  why?: "host-newer" | "both" | "no-record";
  seen: number | null;
  host: number | null;
  /** A link or something that is not a regular file inside, or a name a set does not take: the brief cannot be sent. */
  problem?: "name" | "not-a-file";
  /** Of a modified entry: the tickets not finished that cite it, which a push would retain (null: the host's tickets could not be read). */
  retains?: BriefTicketRef[] | null;
}

export type BriefsLocal =
  | { host: string; status: "no-folder"; how: string }
  | { host: string; status: "folder-missing"; folder: string; why: "absent" | "link" | "not-a-folder" }
  | { host: string; status: "host-outdated"; folder: string; set: string }
  | { host: string; status: "too-big"; folder: string; set: string; bound: "files" | "file" | "set"; limit: number; path?: string }
  | { host: string; status: "ok"; folder: string; set: string; entries: LocalBrief[]; current: number };

/** A brief the host holds (`briefs.deposited`). */
export interface DepositedBrief {
  /** `<set>/<name>`. */
  key: string;
  set: string;
  name: string;
  kind: "file" | "folder";
  files: number;
  title: string;
  /** The brief's version on the host; null when the host does not give versions. */
  version: number | null;
  /** The most recent `modified` of its files (ms), when the host gives it (capability `briefs.dates`); absent otherwise. */
  modified?: number;
  tickets: BriefTicketRef[];
  summary: BriefSummary;
  /** T-215.2: the request « Créer les tickets » of the brief while it is queued (`rank` 1 is next) or running; absent when none (or when the host does not say). Read from `briefs.requests`, never recomputed. */
  request?: { state: "queued"; rank: number } | { state: "running" };
  /** T-215.2: the other briefs of the same set that cite this one by its file name (`briefs.citations`): `by` holds their keys `<set>/<name>` (at most the host's bound), `count` how many. Absent: nobody cites it, or the host did not say (see `citations` of the reading). */
  citedBy?: { count: number; by: string[] };
}

/** One file of a deposited brief, as the page lists it. `path` is relative to the set (the entry's name or a path inside it); `shown` is the same, cleaned for the screen. */
export interface BriefPageFileInfo {
  path: string;
  shown: string;
  bytes: number;
  /** `text`: the host reads it as text. `image`: a file with an image name, which the host may give as an image (only when it announces `briefs.images`); the read says whether it is one. `other`: anything else. */
  kind: "text" | "image" | "other";
}

/** A ticket of a deposited brief, with what the page's cards read of it (T-197). Every text is cleaned. */
export type BriefPageTicket = PageTicket & {
  title: string;
  /** The links of the ticket to the files of this entry, with the version the host gave each (absent: null, never guessed). */
  links: { path: string; version: number | null; present: boolean }[];
  /** T-251.2: the options ticked for this ticket's brief that the orchestrator could not put on it, with the reason from its closed list: read from the notes of the ticket's journal (`ticket.read`), absent when there are none or the host wrote none. */
  notApplied?: { options: OptionName[]; reason: NotAppliedReason }[];
};

/** The page of one deposited brief (`briefs.page`, T-197). */
export interface BriefPage {
  host: string;
  set: string;
  entry: string;
  kind: "file" | "folder";
  title: string;
  files: BriefPageFileInfo[];
  /** The main text, a path of the set; null for a folder where none is recognised. */
  main: string | null;
  /** The brief's current version on the host; null when the host does not give versions. */
  version: number | null;
  /** The most recent `modified` of its files (ms), when the host gives it (capability `briefs.dates`). */
  modified?: number;
  summary: BriefSummary;
  tickets: BriefPageTicket[];
  /** Tickets the host could not say the briefs of (an older host), and tickets whose own read failed (their version and offers are not known). */
  unread: number;
  unreadTickets: number;
  /** The cards, from the tickets by the shared rules (shared/src/console-engine/brief-page.ts). */
  options: OptionsCard;
  next: NextToPrepare;
  /** The tickets of the brief whose preparation has not given its spec. */
  waiting: string[];
  versions: VersionsCard;
  /** Where this machine's folder stands against the host for this brief; absent when no folder is set or it cannot be compared. */
  local?: "modified" | "behind" | "current" | "absent";
  /** Whether the host offers the removal of the brief's set; null when it does not say (an older host). */
  removable: boolean | null;
  /** What the host announces: a page of a host without one says so instead of breaking. */
  support: { images: boolean; options: boolean; protocol: boolean };
  /** T-214: the request « Créer les tickets » of this brief (read with the page; the read sends nothing). */
  request: BriefPageRequest;
}

/**
 * Where the request « Créer les tickets » of a brief stands, as the host says it (T-214; every text cleaned). `queued`: her line waits (`rank` 1 is next; `waits`: what she
 * waits for, `ticket` naming the preparation in front of her); `running`: the line is typed (`told`: when); `done`: the Pilot is back at rest, whatever he answered (the host does
 * not know it). `none`: no request. `unread`: the host could not say now (never read as none).
 */
export type BriefRequestView =
  | { state: "none" }
  | { state: "unread" }
  | { state: "queued"; at: string | null; note: string; rank: number; waits: "ticket" | "notices" | "pilot" | null; ticket: string | null }
  | { state: "running"; at: string | null; told: string | null; note: string }
  | { state: "done"; at: string | null; note: string };
/** `supported`: the host announces the verbs (capability `briefs.requests`); without it nothing is asked of it and the card says the host is too old. */
export type BriefPageRequest = { supported: boolean; view: BriefRequestView };

/** One file of a deposited brief, read (`briefs.pageFile`, T-197). The text is cleaned and whole; an image is a path under the app's folder, or null. */
export type BriefPageFileRead = { host: string; set: string; path: string; shown: string; bytes: number } & (
  | { kind: "text"; text: string }
  | { kind: "image"; image: string | null; format: "png" | "jpeg"; width: number; height: number }
  | { kind: "other"; why: "not-text" | "too-big" | "image-refused" }
);

/** What the host answered to `ticket.prepare`, as it says it (T-197). `readBack`: the answer was lost and the preparation was found by reading the ticket. */
export interface PrepareResult { host: string; ticket: string; already: boolean; phase: string | null; pilot: "told" | "started" | "not told" | "pending" | null; readBack?: true }

/** One file of « Voir ce qui change »: the host's text against this machine's. */
export interface BriefFileChange {
  path: string;
  side: "both" | "here" | "host";
  /** text: lines compared; binary: not a UTF-8 text, named only; too-big: over 1 MiB; too-many-lines: not compared; unreadable: could not be read. */
  kind: "text" | "binary" | "too-big" | "too-many-lines" | "unreadable";
  hunks?: { oldStart: number; newStart: number; lines: { op: " " | "+" | "-"; text: string }[] }[];
  added?: number;
  removed?: number;
}

/** One entry of a brief set (T-36): a file of the set's root, or a sub-folder with its main text and annexes. */
export interface BriefEntryView {
  name: string;
  kind: "file" | "folder";
  files: { path: string; bytes: number; text: boolean }[];
  /** Its main text (a path in the set); null for a folder where none is recognised. */
  main: string | null;
  /** Its other files, to read and never to split into tickets. */
  annexes: string[];
  /** Where it stands from its tickets; null when the host cannot say (an older host: its tickets do not name their briefs). */
  state: "none" | "open" | "done" | null;
  /** The tickets that cite it (a path in a sub-folder counts for the folder). */
  tickets: BriefTicket[];
}

/** An entry of the notebook, as the screen shows it: an agent's text, cleaned of control and invisible characters by the engine, shown and never obeyed. */
export interface NotebookEntryView {
  id: string;
  ticket: string;
  /** The QA event the entry comes from; null for an entry without a mission. */
  event: string | null;
  /** ISO 8601. */
  at: string;
  /** old-defect, vulnerability, improvement, idea; a kind of a newer host is given as it is. */
  kind: string;
  files: string[];
  title: string;
  text: string;
  urgent: boolean;
  /** qa, pilot (the Pilot, from the human's review; `human-review` in an older notebook), or follow-up (a proposal converted at the update that introduced the notebook). */
  author: string;
}

/** A subject of the notebook (T-128): what a consolidation drew from the observations, an agent's text cleaned by the engine, shown and never obeyed. */
export interface NotebookSubjectView {
  id: string;
  title: string;
  /** old-defect, vulnerability, improvement, idea; a kind of a newer host is given as it is. */
  kind: string;
  files: string[];
  text: string;
  /** Three levels, from the agent; it only orders the list. Anything else the host says is read as `low`. */
  importance: "low" | "medium" | "high";
  urgent: boolean;
  /** open, or retained or dismissed by the human (a state of a newer host is shown as open). */
  state: "open" | "retained" | "dismissed";
  /** The ids of the observations it groups: how many times the thing was seen is their number. */
  observations: string[];
  /** ISO 8601: when it was written or changed last. */
  at: string;
}

/** An observation a consolidation set aside, with its closed reason; `ref` names the ticket or brief a `covered` one is covered by. */
export interface NotebookSetAsideView {
  observation: string;
  reason: "fixed" | "covered" | "vague";
  ref: string | null;
  at: string;
}

/** Where the consolidation stands: asked and waiting for an executor, running, how many times in a row it failed, and whether it stopped starting alone. */
export interface NotebookConsolidationView {
  requested: boolean;
  running: boolean;
  failures: number;
  stopped: boolean;
  /** Why a due consolidation cannot start (T-137), a closed code; null when nothing blocks it. Optional: an older host does not give it. */
  blocked?: "instruction-too-large" | "notebook-too-large" | "no-repository" | null;
}

/** The search of the page « Briefs »: the best first. `local` holds the names of the entries of the folder, `deposited` the keys `<set>/<name>`; `counts` are the tabs, over what was found. */
export interface BriefSearchReply {
  text: string;
  local: string[];
  deposited: string[];
  counts: { all: number; toSend: number; awaits: number; running: number; done: number; none: number };
}

/** Actions understood by the screen and their payloads. */
export interface Payloads {
  "projects.list": Record<string, never>;
  /** Read the selected host's current Pilot conversation, even without an open ticket. */
  "pilot.messages": OnHost;
  "pilot.send": OnHost & { text: string; conversation?: string };
  /** Deposit an existing local directory. The default name is its lower-case basename. */
  "briefs.push": OnHost & { folder?: string; name?: string; /** T-196: one entry of the root of the host's briefs folder (hosts.json), sent alone; then neither `folder` nor `name` is given. */ brief?: string };
  /** T-196: the briefs folder of this machine (the one of `briefs.folder` in hosts.json, never a path given), each entry against the host. */
  "briefs.local": OnHost;
  /** T-196: every brief the host holds, with its title, version, date and what it became. */
  "briefs.deposited": OnHost;
  /** T-196: the fuzzy search of the page « Briefs », over the briefs last read (name, title, number and title of the tickets). */
  "briefs.search": OnHost & { text: string };
  /** T-196: « Voir ce qui change » of a modified entry of the local folder. */
  "briefs.diff": OnHost & { brief: string };
  /** T-197: the page of one deposited brief: its files, tickets, options, versions. `entry` is a name of the root of the set (never a path, never `.forge`). */
  "briefs.page": OnHost & { set: string; entry: string };
  /** T-214 (capability `briefs.requests`): « Créer les tickets » of a brief without ticket. The options ticked (`options`, a list of the closed set) are written first; a failed write stops the gesture. `note`: the human's word, cleaned and refused above 300 characters. */
  "briefs.requestTickets": OnHost & { set: string; entry: string; note?: string; options?: string[] };
  /** T-214: « Retirer la demande », while her line is not typed (the host says `stale` otherwise). */
  "briefs.requestWithdraw": OnHost & { set: string; entry: string };
  /** T-214: the options ticked on a brief without ticket, tied to its text. */
  "briefs.optionsSet": OnHost & { set: string; entry: string; options: string[] };
  /** T-197: one file of that brief, its text cleaned and whole, or its image kept in this machine's cache. `path` is the entry or a path inside it. */
  "briefs.pageFile": OnHost & { set: string; entry: string; path: string };
  /** List a named set's files. Omitting set requests the host inventory, currently brief_inventory_unavailable. */
  "briefs.list": OnHost & { set?: string };
  "briefs.sets": OnHost;
  "briefs.file": OnHost & { path: string };
  "briefs.tickets": OnHost;
  /** Remove a set, or one brief at its root (`brief`) (briefs.remove, T-160; capability `briefs.protocol`): the host refuses the Studio's set and a set a ticket under way comes from. The screen asked first. */
  "briefs.remove": OnHost & { set: string; brief?: string };
  /** Tell the host which files the Pilot wrote were pulled to this machine (briefs.sent, T-160): at most 5000, each a path and its sha256. */
  "briefs.sent": OnHost & { set: string; files: { path: string; hash: string }[] };
  /** The number and the hashes of each brief of a set, as the host last sent them (briefs.versions, T-160). */
  "briefs.versions": OnHost & { set: string };
  /** A set's entries and where each stands (optional: an engine or host without it shows the sets whole). `files`, `tickets`
   *  and `unread`: what the screen already read (`briefs.list`, `briefs.tickets`); given together, the engine reads nothing on the host. */
  "briefs.entries": OnHost & { set: string; files?: { path: string; bytes: number; text: boolean }[]; tickets?: BriefTicket[]; unread?: number };
  /** `all`: every status the host keeps, the done and the cancelled included (the new console's « Tickets » page); without it, the tickets that are neither done nor cancelled. */
  "issues.list": OnHost & { all?: boolean };
  /** T-178: the fuzzy search of the page « Tickets », over the number, the title and the brief's name of every ticket (never another field). `text` is the human's data: bounded (80 characters), never interpreted. `filter` and `brief` narrow the tickets found; the counts ignore the filter. */
  "issues.search": OnHost & { text: string; filter?: FilterId; brief?: string | null };
  /** `fresh`: the ticket is read for a gesture (before it, or to see what it did): the engine starts its own read, joined to no other. */
  "issues.show": OnHost & { key: string; fresh?: boolean };
  /** The host's notebook (T-113): what the QAs and the human's review deposited, read as it is, never acted on. */
  /** T-212.2: `offset` and `limit` ask the next page of observations; they are sent to a host that announces `notebook.read-page` and to no other (the answer then says `canPage: false`). */
  "notebook.read": OnHost & { offset?: number; limit?: number };
  /** "Consolider maintenant" (T-128): the host's consolidation takes the first free executor, ahead of every rank. Refused when no observation waits; an older host (no `notebook.consolidate` capability) answers `host_outdated`. */
  "notebook.consolidate": OnHost;
  /** T-213: the fuzzy search over the whole notebook, run in the engine on what it read (the next pages of `notebook.read`, bounded, kept for a minute); `kind` and `importance` filter the lines, never the counts. No verb of the host. */
  "notebook.search": OnHost & { text: string; kind?: string | null; importance?: string | null };
  /** The agents' settings, what runs, and the models on offer. `models: false`: the settings alone, at once (the
   * models take seconds: Codex and OpenCode are asked for theirs). */
  "agents.read": OnHost & { models?: boolean };
  /** target: pilot, dev, qa, a ticket (T-3: both its roles) or T-3/dev, T-3/qa. profile null: back to the role's
   * (a ticket) or to Claude Code with its defaults (a role). */
  "agents.set": OnHost & { target: string; profile: AgentProfile | null };
  /** Start the Pilot's session anew (a "clear"): it takes its setting and its current instructions, its conversation
   * starts over. When it works the host cuts nothing and answers `working: true`; `cut: true` is the operator's yes. */
  "agents.restartPilot": OnHost & { cut?: boolean };
  /** T-167: "do not restart": the human drops the Pilot's restart note (`pilot.restart-drop`); the session and its instructions stay. */
  "agents.dropRestart": OnHost;
  /** A repository's launch list (launch.read; the project's first without `repository`): null when it has none, and Voir is then greyed. */
  "launch.read": OnHost & { repository?: string };
  /** Write a repository's launch list (launch.write), checked by the host's schema first; null removes it. */
  "launch.write": OnHost & { repository?: string; launch: LaunchList | null };
  /** A repository's preview variables (preview-env.read): null when it has none; `ignored`, by file place, what git said at the last launch. */
  "preview-env.read": OnHost & { repository: string };
  /** Write a repository's preview variables (preview-env.write), checked by the host's schema first; null removes them. */
  "preview-env.write": OnHost & { repository: string; env: PreviewEnv | null };
  /** The repositories of the host without a deploy key, which no background pass refreshes (the last list a `forge sync` read). */
  "sync.mirrors": OnHost;
  /** A `forge sync` the human asks for: the host's repositories without a deploy key are fetched through the SSH agent, forwarded in a connection of its own. */
  "sync.run": OnHost;
  /** The human's button "Se reconnecter" (T-130): lifts the wait of the host and makes one request for the connection. */
  "host.reconnect": OnHost;
  "tickets.retry": OfMission;
  /** Close the ticket: ticket.cancel, confirmed on the screen. The ticket becomes cancelled; its branches stay. */
  "tickets.cancel": OfMission;
  /** Put a ticket in review back on the QA path (ticket.replace): its stack is replaced on its base, then the QA runs again. */
  "tickets.replace": OfMission;
  /** Withdraw the change asked on a launched ticket (ticket.withdraw-change); only on the host's offer. */
  "tickets.withdrawChange": OfMission;
  /** Decide a changed brief (ticket.decide-brief): `continue` only, the one decision the host lists; only on the host's offer. */
  "tickets.decideBrief": OfMission & { decision: "continue" };
  /** An earlier version of the spec or the plan, read only (ticket.revision): its text, cleaned by the engine. */
  "tickets.revision": OfMission & { file: PreparedFile; revision: number };
  /** Put a ticket on hold (ticket.pause), confirmed on the screen: its missions are stopped with their delay, their work kept. Only on the host's offer. */
  "tickets.pause": OfMission & Quick;
  /** Lift the pause of a ticket (ticket.resume): it starts nothing. Only on the host's offer. */
  "tickets.resume": OfMission & Quick;
  /** Comment a ticket at any step (ticket.comment): a free text, once per `gesture` (an id the screen made for this send). Only on the host's offer. */
  "tickets.comment": OfMission & Quick & { text: string; gesture: string };
  /** T-178: « Nouveau ticket » of the new console: the host's `ticket.new` (a title and a need, no brief), once per `gesture` (an id the screen made for this send: sent again, the host answers `already`). The host's refusal keeps its own sentence. */
  "tickets.new": OnHost & { title: string; text: string; gesture: string };
  /**
   * Chain, pass and close a merged ticket (T-160), the human's gestures, each in two steps the screen asks for: without `confirm` the host only
   * reads and says what the gesture would do (nothing is written); with `confirm: true` it is done. Only on a host that announces the
   * capability (`ticket.chain`, `ticket.pass`, `ticket.merged`) and lists the verb: else `host_outdated`, nothing sent. None of them wakes the Pilot.
   * Closing re-reads the ticket's branches on the host, never on this machine's word.
   */
  "tickets.chain": OfMission & { on: boolean; confirm?: true };
  "tickets.pass": OfMission & { on: boolean; confirm?: true };
  "tickets.merged": OfMission & { confirm?: true };
  /** T-180.2: fetch the branches of the ticket's stack into this machine's clone as review references (nothing else is written there), and say which are there. `repository`: needed when the ticket has several. */
  "code.fetch": OfMission & { repository?: string };
  /** T-180.2: one step of the stack read from the clone: the sub-task's branch against the one below (or the base). `files`: the paths of one step of the tour. */
  "code.read": OfMission & { repository?: string; subtask: string; files?: string[] };
  /** Cancel one sub-task of a ticket in development (ticket.cancel-subtask), with the reason; `confirm`: the sub-tasks stacked on it were shown. Its executor is released and the ticket goes on. */
  "tickets.cancelSubtask": OfMission & { subtask: string; reason: string; confirm?: true };
  /** Make the ticket wait for the ticket `on` (ticket.depends-add), until it is launched. */
  "tickets.depend": OfMission & { on: string };
  /** T-197: open the preparation of a todo ticket (ticket.prepare), only when the host still offers it (its `actions`); nothing is sent otherwise. */
  "tickets.prepare": OfMission;
  /** Stop waiting for the ticket `on` (ticket.depends-remove); removing the last wait not satisfied launches the ticket. */
  "tickets.undepend": OfMission & { on: string };
  /** Change the ticket's priority (ticket.priority), from 0 (none) to 4; it counts at the next hand-out. Refused when the ticket manager's adapter does not take it. */
  "tickets.priority": OfMission & { priority: number };
  /** T-247.1: the time the button of a write stayed grey, taken by the screen and kept for the measure tool: the gesture's action name and a number of milliseconds. Sends nothing to a host. */
  "gesture.released": OnHost & { gesture: string; ms: number };
  /** Hand the ticket to Pilot. fresh: true stops its current session and opens this ticket in a new conversation
   * without the previous context. Omit fresh or pass false to keep a running session. */
  "missions.create": OfMission & { details?: string[]; fresh?: boolean };
  "missions.list": OnHost;
  "missions.show": OfMission;
  /** The host's team: its control (Pilot) and its executors, each with its session and mission (forge status). */
  "team.list": OnHost;
  /** Whether the host knows the preparation script (capability `project.prepare`), and the script it keeps (its version, its number of files). Reads only. */
  "prepare.read": OnHost;
  /** The whole output of the script on one executor (executor.prepare-output): cleaned, bounded, a text of the machine. */
  "prepare.output": OnHost & { executor: string };
  /** Remove the project's script (`forge project prepare remove --yes`): the screen asked first. The executors that played it are redone, which can take minutes. */
  "prepare.remove": OnHost;
  /** The forge's size: its executors, its control and its machine (forge project --json). Reads only. */
  "host.size": OnHost;
  "prepare.state": OnHost;
  /** T-210.2: the Hosts page: this machine's side of every host and of itself. `unreachable`: the hosts the screen found not answering; only a Lima one among them is asked of Lima (once, bounded). Reads only. */
  "hosts.state": OnHost & { unreachable?: string[] };
  /** T-206.2: one folder of this machine for the clone picker, from the home folder (`path`, absolute, omitted: the home folder): its sub-folders' names and what each is to `repository`. Reads names and origins only. */
  "folders.list": OnHost & { repository: string; path?: string };
  /** T-211.1: one folder of this machine for the picker of the briefs folder of the host `host` (required, known to the inventory): from the home folder, names and counts only. */
  "briefs-folder.list": { host: string; path?: string };
  /** T-211.1: record the folder as the briefs folder of `host` in the inventory (`briefs.folder` only; the set stays). Checked again: a real folder under the home folder, never the home folder. */
  "briefs-folder.choose": { host: string; path: string };
  /** T-211.1: the Hosts page's « Détacher » (the page asked first): forgets an ATTACHED host on this machine, what `forge detach` does. Refuses a host that is not attached and a Lima VM. */
  "hosts.detach": { host: string };
  /** T-241.3: the last run of `host` (a command the engine started and follows), what stops a new one, and the host's lock. Reads; asks the host only when the connection is open (never opens it). */
  "hosts.run-state": { host: string };
  /** T-241.3: start `forge update` for `host`, detached, after the screen's yes. `answers`: the closed answers (`deploy-without-version`, `go-back-or-diverge`) the screen covered, each an agreement to one question; never `--force`. Refuses with the code of what stops it. */
  "hosts.run": { host: string; answers?: string[] };
  /** T-246.1: a new launch of a terminal gesture (`slot`: `<kind>|<key>`, only a key): the engine draws the token and gives the path the fixed script writes its marker to. Writes this machine's own folder only. */
  "marker.begin": { slot: string; host?: undefined };
  /** T-246.1: the address Herdr gave the terminal of the launch, kept so a restarted console can ask whether it is alive. */
  "marker.address": { slot: string; address: string; host?: undefined };
  /** T-246.1: what the marker of the slot says: none, running, finished (with the exit code) or unknown; the address kept, if any. Reads one small file of this machine. */
  "marker.read": { slot: string; host?: undefined };
  /** T-206.2: record the folder as this machine's clone of `repository` (`hosts.json`). The engine checks it again: only a clone of the project's repository (its main working tree) under the home folder is taken. */
  "clone.choose": OnHost & { repository: string; path: string };
  /**
   * T-206.2: send the `.runtime/prepare/` folder of this machine's clone of `repository` as the project's preparation script (`forge project prepare send`). Without `confirm` it only says what would go (nothing is
   * sent). With `confirm`, `fingerprint` is the version the maintainer was shown: the folder is read again and nothing is sent if it is no longer that one (`stale`). The executors are then redone, one by one, when free.
   */
  "prepare.send": OnHost & { repository: string; confirm?: true; fingerprint?: string };
  /**
   * T-206.3: set (`ci`) or remove (`null`) the CI command of one repository (verb `project.ci-write`, capability of the same name). `from` is the CI the screen read (`null`: none): the host refuses, `stale`, if it
   * changed since. The host checks the bounds. Nothing else is written.
   */
  "ci.write": OnHost & { repository: string; ci: { command: string; timeoutSeconds?: number } | null; from: { command: string; timeoutSeconds?: number } | null };
  /** Validate the current proposal of a question. */
  "questions.validate": OfMission & Quick & { questionId: string; revision: number };
  /** Record a free-text answer through request.answer. `revision`: the question's, as the screen showed it. */
  "questions.reply": OfMission & Quick & { questionId: string; text: string; revision: number };
  "requests.answer": OfMission & Quick & { requestId: string; text: string };
  /** Refresh development. The orchestrator starts executors. */
  "develop.start": OfMission;

  /**
   * A ticket prepared on a screen: approve the spec or the split, or ask a change of it, at the `revision` the screen
   * showed (`Spec.version`, `Plan.version`). The host refuses a version that is no longer the last one (`stale`).
   * Approving the split creates nothing: the ticket is then ready, and launching it is a gesture of its own (`plan.start`).
   */
  "spec.validate": OfMission & { revision: number };
  "spec.change": OfMission & { text: string; revision: number };
  "plan.launch": OfMission & { revision: number };
  /** Launch a ticket whose spec and plan are approved (ticket.launch, T-133): its sub-tasks are created and the development starts. Approving the plan (plan.launch above) creates nothing. */
  "plan.start": OfMission;
  /** Tick (`on`) or untick an option of a ticket still in preparation (ticket.option, T-133): the human's gesture, never Pilot's. */
  "plan.option": OfMission & { option: TicketOption; on: boolean };
  "plan.change": OfMission & { text: string; revision: number };

  /** These gestures are handled in Pilot's terminal. The engine returns an explanatory error. */
  "pilot.tell": OfMission & { text: string };
  "spec.write": OfMission;
  "plan.team": OfMission & { team: Tool[] };

  /** Legacy agent callbacks. This engine rejects all of them. */
  "pilot.spec": OfMission & { note: string; sections: Spec["sections"] };
  "pilot.ticket": OfMission & { ticket: Plan["found"][number] };
  "pilot.plan": OfMission & { tickets: Omit<PlanTicket, "key">[]; testMinutes: number; validationMinutes: number; advice: string; summary: string };
  "lead.build": OfMission & { ticketId: string };
  "dev.done": OfMission & { ticketId: string; summary: string };
  "review.verdict": OfMission & { ticketId: string; accepted: boolean; remarks: string[] };
  "request.ask": OfMission & { ticketId?: string; text: string; context: string; choices: string[] };
  "pilot.questions": OfMission & { questions: { id: string; text: string; context: string; proposal: string }[] };
  "pilot.propose": OfMission & { questionId: string; proposal: string };
}

export interface Results {
  "projects.list": Project[];
  /** The sole success envelope is { data: null }. */
  "pilot.send": null;
  /** `messages[].text` is what the host stored, untouched (the read-back of a send compares it with the typed text); `shown` is the same text cleaned, the only one a screen draws. */
  "pilot.messages": Omit<PilotConversation, "version" | "messages"> & { host: string; messages: (PilotConversation["messages"][number] & { shown: string })[] };
  "briefs.push": BriefSet & { pilotNotified?: false; brief?: string };
  "briefs.local": BriefsLocal;
  /** `unread`: tickets the host could not say the briefs of (a brief's summary may then be short); `failed`: sets that could not be read; `versions`: whether the host gave versions. */
  "briefs.deposited": {
    host: string; entries: DepositedBrief[]; sets: string[]; failed: string[]; unread: number; versions: boolean;
    /** T-215.2: `computed`: the host said which briefs are cited (every set); `not-computed`: a set went past a bound of the host or could not be read: its briefs are never references; `unsupported`: the host lacks the capability `briefs.citations`. */
    citations: "computed" | "not-computed" | "unsupported";
  };
  "briefs.search": BriefSearchReply;
  "briefs.diff": { host: string; set: string; brief: string; files: BriefFileChange[]; more: number };
  "briefs.page": BriefPage;
  "briefs.pageFile": BriefPageFileRead;
  "briefs.requestTickets": { host: string; set: string; entry: string; state: "queued"; rank: number };
  "briefs.requestWithdraw": { host: string; set: string; entry: string; withdrawn: true };
  "briefs.optionsSet": { host: string; set: string; entry: string; options: string[] };
  /** text indicates a text file. Only metadata is returned. */
  "briefs.list": BriefSet & { files: { path: string; bytes: number; text: boolean; modified?: number }[] };
  "briefs.sets": { host: string; sets: BriefFolder[] };
  /** `text`: the file's content, or `null` for what forge does not give (an image, a PDF, a file over 1 MiB). */
  "briefs.file": { host: string; path: string; bytes: number; text: string | null };
  /** `unread`: how many tickets could not be read, so that a list that may be short says so. */
  "briefs.tickets": { host: string; tickets: BriefTicket[]; unread: number };
  /** `brief` absent: the whole set; `tickets`: the finished or cancelled ones a link led there. */
  "briefs.remove": { host: string; set: string; brief?: string; removed: true; tickets: string[] };
  /** How many files the host took as received. */
  "briefs.sent": { host: string; set: string; files: number };
  /** For each brief of the set: its number and the hash of each of its files. */
  "briefs.versions": { host: string; entries: Record<string, { version: number; files: Record<string, string> }> };
  /** `gone`: tickets that cite an entry the set no longer holds (renamed or removed), with that entry's name. */
  "briefs.entries": BriefSet & { entries: BriefEntryView[]; gone: { key: string; entry: string }[] };
  /** Urgent entries first, then the most recent; `truncated`: the host holds more than it sent. An older host (no `notebook.read` capability) answers `host_outdated`. */
  "notebook.read": {
    host: string; entries: NotebookEntryView[]; truncated: boolean;
    /** T-212.2: whether the host takes a page (`notebook.read-page`); without it the screen shows the first 100 and offers no next page. */
    canPage: boolean;
    /** How many observations the read did not give (never an urgent one); absent from an older host. */
    notReturned?: number;
    /** The second floor (T-128), absent from a host that does not know it: the subjects, the ids of the observations still waiting, what was set aside. */
    subjects?: NotebookSubjectView[]; subjectsNotReturned?: number;
    pending?: string[];
    setAside?: NotebookSetAsideView[]; setAsideNotReturned?: number;
    consolidation?: NotebookConsolidationView;
  };
  /** `pending`: the observations waiting; `running`: a consolidation is under way; `already`: the same request was already waiting for an executor. */
  "notebook.search": NotebookSearchReply & { host: string };
  "notebook.consolidate": { host: string; pending: number; running: boolean; already: boolean };
  "issues.list": IssueSummary[];
  "issues.search": SearchReply;
  "issues.show": IssueDetail;
  "agents.read": AgentsView;
  /** The settings after the change, without the models. */
  "agents.set": AgentsView;
  "agents.restartPilot": { working: boolean };
  "agents.dropRestart": { dropped: boolean };
  /** The list of a repository as the host keeps it after the read or the write (`repository`: whose it is). */
  "launch.read": { repository: string; launch: LaunchList | null };
  "launch.write": { repository: string; launch: LaunchList | null };
  /** The variables as the host keeps them after the read or the write; `ignored[place]`: true git ignores it, false it does not (a warning), absent never checked. */
  "preview-env.read": { repository: string; env: PreviewEnv | null; ignored: Record<string, boolean> };
  "preview-env.write": { repository: string; env: PreviewEnv | null; ignored: Record<string, boolean> };
  "sync.mirrors": { manual: string[] };
  /** `refreshed`: the repositories fetched; `failed`: those that were not, with why; `manual`: those without a deploy key. */
  "sync.run": { manual: string[]; refreshed: string[]; failed: { name: string; error: string }[] };
  /** What the connection is after the one request: `connected`, or `awaiting-human` again (the signature was not given), or `unreachable`. */
  "host.reconnect": { connection: NonNullable<Project["connection"]> };
  /** forge accepted the retry. Problems are read again on the next poll. */
  "tickets.retry": null;
  /** forge put the ticket back on the QA path (replacement, then QA). Its new status is read again. */
  "tickets.replace": null;
  /** forge cancelled the ticket. Its new status is read again. */
  "tickets.cancel": null;
  /** The ticket as the host has it after the pause, the resume or the comment (a refusal of the host carries its own sentence). */
  "tickets.pause": MissionDetail | null;
  "tickets.resume": MissionDetail | null;
  "tickets.comment": MissionDetail | null;
  /** The ticket the host created (`already`: this gesture had created it before). */
  "tickets.new": { issueKey: string; already: boolean };
  /** What the host answers (`ticket` names the ticket): `confirmed` false is the read, which wrote nothing; `already`: nothing to set or close. Never read from an exit code. */
  "tickets.chain": ChainReply;
  "tickets.pass": PassReply;
  "tickets.merged": MergedReply;
  "tickets.withdrawChange": null;
  "tickets.decideBrief": null;
  "tickets.prepare": PrepareResult;
  /** `file` as the host names it (`spec` or `split`); `text` is null when the host keeps none for that version. */
  "tickets.revision": { issueKey: string; file: PreparedFile; revision: number; text: string | null; note: string; at: string };
  "code.fetch": CodeFetchReply;
  "code.read": CodeReadReply;
  /** forge cancelled the sub-task. The ticket is read again. */
  "tickets.cancelSubtask": null;
  /** forge changed what the ticket waits for. It is read again. */
  "tickets.depend": null;
  "tickets.undepend": null;
  "tickets.priority": null;
  "gesture.released": null;
  "missions.create": Mission;
  "missions.list": Mission[];
  "missions.show": MissionDetail;
  "team.list": TeamMember[];
  "host.size": HostSize;
  "prepare.state": PrepareOverview;
  "hosts.state": HostsState;
  "briefs-folder.list": { host: string; path: string; shown: string; parent: string | null; entries: BriefsFolderEntry[]; truncated: boolean };
  "briefs-folder.choose": { host: string; path: string; shown: string; set: string };
  "hosts.detach": { host: string; hosts: HostsState };
  "hosts.run-state": HostRunView;
  "hosts.run": HostRunView;
  "marker.begin": { path: string };
  "marker.address": { ok: true };
  "marker.read": { state: "none" | "running" | "finished" | "unknown"; exit?: number; address?: string };
  "folders.list": { host: string; repository: string; repo: string; path: string; shown: string; parent: string | null; entries: FolderEntry[]; truncated: boolean };
  "clone.choose": { host: string; repository: string; path: string; shown: string };
  "ci.write": { host: string; repository: string; ci: { command: string; timeoutSeconds: number } | null };
  "prepare.send": { host: string; repository: string; sent: boolean; folder: string; fingerprint: string; files: number; executors?: { executor: string; effect: string }[] };
  "prepare.read": { host: string; supported: boolean; script: { fingerprint: string; files: number } | null };
  "prepare.output": { host: string; executor: string; state: PrepareView["state"] | null; fingerprint: string | null; at: string | null; seconds: number | null; text: string; bytes: number };
  "prepare.remove": { host: string; removed: true; executors: { executor: string; effect: string }[] };
  "questions.validate": MissionDetail | null;
  "questions.reply": MissionDetail | null;
  "spec.write": MissionDetail;
  "spec.change": MissionDetail;
  "spec.validate": MissionDetail;
  "pilot.spec": MissionDetail;
  "plan.team": MissionDetail;
  "plan.launch": MissionDetail;
  "plan.start": MissionDetail;
  "plan.option": MissionDetail;
  "plan.change": MissionDetail;
  "develop.start": MissionDetail;
  "requests.answer": MissionDetail | null;
  "lead.build": MissionDetail;
  "dev.done": MissionDetail;
  "review.verdict": MissionDetail;
  "request.ask": MissionDetail;
  "pilot.ticket": MissionDetail;
  "pilot.plan": MissionDetail;
  "pilot.tell": MissionDetail;
  "pilot.questions": MissionDetail;
  "pilot.propose": MissionDetail;
}

export type Action = keyof Payloads;
/** outcome_unknown: the write was not acknowledged and its result could not be established. Refresh before offering another attempt. */
/** dependencies: the checkout that runs the engine lacks node_modules (pnpm install). */
export type ErrorCode = "issue_not_allowed" | "failed" | "stale" | "host_outdated" | "awaiting_human" | "outcome_unknown" | "dependencies" | "brief_inventory_unavailable" | "invalid_brief_set_name" | "brief_stale" | "pilot_messages_unavailable" | "pilot_session_unverified" | "ticket_not_found" | RunBlockCode | PilotSendRefusal;
/** On issues.list and missions.list, each global diagnostic starts with its host alias. */
export type Reply<A extends Action> = {
  data: Results[A];
  problems?: A extends "pilot.send" ? never : string[];
  /** On projects.list, the last saved aliases are being returned because discovery failed. */
  stale?: A extends "pilot.send" ? never : true;
  /** What the runtime said besides the data (a Pilot not told, a clone left behind…): the screen ignores it for now. */
  warnings?: { code: string; message: string }[];
  /** T-247.2: after a write that reads the ticket back, the ticket as `issues.show` gives it: the screen takes it and does not read again. */
  read?: A extends "pilot.send" ? never : IssueDetail;
} | { error: { code: ErrorCode; message: string } };

/** Only fixed operator-facing messages cross the CLI boundary. */
export class CommandError extends Error {
  readonly code: ErrorCode;
  constructor(message: string, code: ErrorCode = "failed") {
    super(message);
    this.code = code;
  }
}
