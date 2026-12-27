// The Console window: issues, the page of one mission (the request,
// then Pilot's questions) and the list of missions. Drawn after
// docs/mockups/prepare-flow (states 01, 02, 08 to 13, 23 and 24), then after the
// runtime's mockups (etats/04 to 08): Pilot talks with the operator in its own
// terminal, and the orchestrator hands each sub-task to an executor.
import { View, div, svg, type Context, type NativeElement } from "gpui-kit";
// T-181.2: `image` by the namespace, so that a test double of "gpui-kit" without it still loads this file (it is called only when a capture is drawn).
import * as kit from "gpui-kit";
import { v_flex, h_flex, TextView, InputState, Input, TextareaState, Textarea, ScrollHandle, Popover, Scrollbar } from "gpui-base";
import { appHome, closeOverlay, exec, checking, hc, home, layout, pickFolder, nextCommand, notify, openOverlay, props, readTextFile, run, setShared, settings, shared, terminals, window as appWindow, writeTextFile } from "herdr";
import type { StackReplacement, Waits } from "../../../shared/src/ticket/replacement.ts";
import type { Action, TicketOption, BriefEntryView, BriefFolder, BriefTicket, AgentEffort, AgentProfile, AgentRole, AgentsView, HostSize, IssueDetail, LaunchList, PreviewEnv, Project, IssueSummary, LastRoundView, Mission, MissionDetail, NotebookConsolidationView, NotebookEntryView, NotebookSetAsideView, NotebookSubjectView, Payloads, Plan, PlanTicket, PreparedFile, PullRequestState, QaRun, Question, Reply, Request, Results, Stage, SubtaskCounts, TeamMember, TicketRun, TicketStep, Working } from "../engine/contract.ts";

type Page = "inbox" | "issues" | "request" | "development" | "briefs" | "notebook" | "settings";
/** The tabs of the Paramètres page: the preview's launch list, then the agents' models. */
type SettingsTab = "preview" | "models";
type Spawner = Pick<Context, "spawn">;
type Field = "request" | "answer" | "again" | "reply" | "pilot";
/** The steps of the preparation and the development, then the Test and Validation pages the header's stages open. */
type Tab = "request" | "questions" | "spec" | "plan" | "develop" | "test" | "validate";
const TABS: Tab[] = ["request", "questions", "spec", "plan", "develop"];

/** "45 min", "3 h", "3 h 10". */
function duration(minutes: number): string {
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return hours === 0 ? `${rest} min` : rest === 0 ? `${hours} h` : `${hours} h ${String(rest).padStart(2, "0")}`;
}

/**
 * The address of Pilot's terminal in Herdr's `terminals()`: the one with that name on that machine.
 * Remote addresses are "machine/terminal". None while the engine or Herdr does not know it yet.
 */
export function pilotAddress(list: readonly Record<string, unknown>[], where: MissionDetail["pilotTerminal"]): string | undefined {
  if (!where) return undefined;
  const found = list.filter((terminal) => typeof terminal.address === "string" && terminal.address.startsWith(`${where.machine}/`) && terminal.name === where.name);
  // A restarted session leaves several (t1, t2, t3): the live one, else the last.
  return (found.findLast((terminal) => terminal.state === "live") ?? found.at(-1))?.address as string | undefined;
}

/**
 * Where Pilot's terminal of a host is, with no mission needed: the control container `agent-control` of host `h` is the
 * machine `h-control` (machine names are `<host>-<container without "agent-">`), and the terminal is named `agent`.
 */
export function pilotOfHost(host: string | undefined): MissionDetail["pilotTerminal"] {
  return host ? { machine: `${host}-control`, name: "agent" } : undefined;
}

/** The executors holding a running sub-task, each once, in the order of the sub-tasks. */
export function executorsAtWork(runs: readonly TicketRun[]): { executor: string; ticketId: string }[] {
  const seen = new Set<string>();
  const out: { executor: string; ticketId: string }[] = [];
  for (const run of runs) {
    if (!run.executor || run.steps.at(-1)?.endedAt || seen.has(run.executor)) continue;
    seen.add(run.executor);
    out.push({ executor: run.executor, ticketId: run.id });
  }
  return out;
}

/** Where the runtime's QA stands: `pass` counts the passes, the one running included. */
export interface QaStatus {
  state: "none" | "running" | "waiting" | "ok" | "ko";
  pass: number;
}

/**
 * Each QA pass is one `QaRun`. While the ticket is in test, a pass is running: the last one when its verdict is not
 * recorded yet, else a new one; `waiting` while a request waits for the operator (the QA asked and stopped).
 * Out of test, the last verdict says where the QA stands.
 */
export function qaStatus(stage: Stage, runs: readonly QaRun[], waiting = false): QaStatus {
  const last = runs.at(-1);
  if (stage === "test") return { state: waiting ? "waiting" : "running", pass: last && last.verdict === undefined ? runs.length : runs.length + 1 };
  if (!last) return { state: "none", pass: 0 };
  return { state: last.verdict ?? "running", pass: runs.length };
}

/** One line of the last-round block (T-173): the view model the Test tab draws as it is. It reads the engine's field and recomputes nothing. */
export type RoundRow = { kind: "title" | "defect" | "note"; text: string; small?: string; security?: boolean };
export type LastRoundBlock = { state: "unread" } | { state: "shown"; last: RoundRow[]; earlier: RoundRow[] };

/** The block at the head of the Test tab of a held ticket: the last round first, the earlier rounds apart with the one fate the program knows. Null: nothing to show. */
export function lastRoundBlock(detail: Pick<MissionDetail, "delivery" | "lastRound">): LastRoundBlock | null {
  if (detail.delivery !== "held" || detail.lastRound === undefined) return null;
  if (detail.lastRound === "unread") return { state: "unread" };
  const commit = (c: string | null) => (c === null ? "commit non noté" : `commit ${c.slice(0, 12)}`);
  const defects = (r: LastRoundView["last"], none: string): RoundRow[] => [
    ...(r.defects.length === 0 ? [{ kind: "note" as const, text: none }] : []),
    ...r.defects.map((d): RoundRow => ({ kind: "defect", text: d.text, security: d.security === true,
      small: [d.subtask ?? "transverse", d.fixDelivered?.length ? `un correctif a été livré : ${d.fixDelivered.join(", ")}` : ""].filter(Boolean).join(" · ") })),
    ...(r.omitted > 0 ? [{ kind: "note" as const, text: `… ${r.omitted} de plus, non montrés` }] : []),
  ];
  const { last, earlier } = detail.lastRound;
  return { state: "shown",
    last: [{ kind: "title", text: `DERNIER TOUR · ${commit(last.commit)}` }, ...defects(last, "Aucun défaut n’est nommé dans ce tour.")],
    earlier: earlier.flatMap((e) => [{ kind: "title" as const, text: `TOURS D’AVANT · ${commit(e.commit)}` }, ...defects(e, "Rien qui ne soit répété au dernier tour.")]) };
}

/**
 * T-181.2: the QA's captures as the Test tab draws them. The engine gives the cache's files and the cleaned texts; this reads its
 * field and recomputes nothing. `image` is a file this machine's cache wrote under the name of the host's identifier, never a path
 * an agent gave; a capture whose file is not there yet is a placeholder, not a hole. Without images the page says why, in the host's
 * closed words: never a silence.
 */
export type CaptureThumb = { id: string; caption: string; small: string; image: string | null; width: number; height: number };
export type CapturesBlock = { state: "shown"; thumbs: CaptureThumb[]; notes: string[] } | { state: "none"; text: string; notes: string[] };
const NO_CAPTURE: Record<string, string> = {
  "no-interface": "Le changement ne touche pas d’interface : la QA n’a pas pris de capture.",
  "no-tool": "L’exécuteur de la QA n’a pas de quoi prendre une capture.",
  "failed": "La QA a essayé d’en prendre : la prise a échoué.",
  "not-given": "La QA n’a rien dit des captures : aucune n’est jointe à son dossier.",
};
const kilo = (bytes: number): string => (bytes < 1_048_576 ? `${Math.max(1, Math.round(bytes / 1024))} Ko` : `${(bytes / 1_048_576).toFixed(1).replace(".", ",")} Mo`);

export function capturesBlock(detail: Pick<MissionDetail, "captures">): CapturesBlock | null {
  const c = detail.captures;
  if (c === undefined) return null;
  if (c.state === "unread") {
    return { state: "none", notes: [], text: c.why === "old-host" ? "L’hôte ne sait pas encore donner les captures de la QA : lancez forge update --host." : "Les captures de la QA n’ont pas pu être lues sur l’hôte." };
  }
  const notes = c.refused.map((r) => `Image refusée : ${r.label} — ${r.reason}`);
  if (c.state === "none") return { state: "none", text: NO_CAPTURE[c.reason] ?? NO_CAPTURE["not-given"]!, notes: [...(c.note ? [`Note de la QA : ${c.note}`] : []), ...notes] };
  return {
    state: "shown", notes: [...(c.missing > 0 ? [`${c.missing} image${c.missing > 1 ? "s" : ""} pas encore reçue${c.missing > 1 ? "s" : ""} de l’hôte : elles viennent à la prochaine lecture.`] : []), ...notes],
    thumbs: c.items.map((i) => ({ id: i.id, caption: i.caption || "(sans légende)", image: i.image, width: i.width, height: i.height,
      small: [i.subtask ?? "transversale", `${i.width}×${i.height}`, kilo(i.bytes)].join(" · ") })),
  };
}

/** "1er", "2e". */
function ordinal(n: number): string {
  return n === 1 ? "1er" : `${n}e`;
}

/** The fixed script of a delivery terminal: it runs the argv it is given, then leaves a login shell open on what forge said. */
const DELIVERY_SCRIPT = '"$@"; exec "${SHELL:-/bin/sh}" -l';

/**
 * The `hc` arguments that start one delivery command (an argv the engine gives, with its forge and `--host`) in a
 * terminal of this machine, from `cwd`. The argv is passed as arguments, never joined into a shell line.
 */
export function deliveryStart(argv: readonly string[], cwd: string): string[] {
  return ["run", "--json", "--bg", "--no-parent", "--cwd", cwd, "--", "/bin/sh", "-c", DELIVERY_SCRIPT, "sh", ...argv];
}

/**
 * Livrer is offered only for a ticket waiting for the operator's review (`human-review`), when the freshest stage
 * known (the list's when it is newer than the detail) is still Valider and the page is current: `forge ship` asks for
 * confirmation in its terminal before signing. Not on a held ticket (Pilot decides), nor once delivered.
 */
export function canShip(detail: Pick<MissionDetail, "delivery" | "deliveryCommands" | "stale">, refreshFailed: boolean, stage: Stage | undefined): boolean {
  return detail.delivery === "human-review" && detail.deliveryCommands !== undefined && !detail.stale && !refreshFailed && stage === "validate";
}

/** The launch list as the Paramètres page edits it: every field a text, the ports a list such as "4000, 8025". */
export interface LaunchForm {
  setup: { name: string; dir: string; run: string }[];
  services: { name: string; dir: string; run: string; url: string; ports: string }[];
}

/** Said beside the offer to restart Pilot, in Suivi and in Paramètres, when neither has a later note of its own. */
const PILOT_RESTART_NOTE = "Le Pilote garde sa session et son outil jusqu’à sa relance : « Relancer le Pilote » le fait repartir sur une conversation neuve.";
/** Said instead when the host says the Pilot was kept on old instructions: the update did not cut its conversation, this gesture does. */
const PILOT_STALE_NOTE = "Le Pilote garde d’anciennes consignes : la mise à jour ne l’a pas relancé, il travaillait ou vous lui parliez. « Relancer le Pilote » le fait repartir sur une conversation neuve, qui coupe celle en cours.";
/** What a restart cuts, said when the Pilot works (T-31): nothing was cut yet, a no does nothing. */
const PILOT_CUT_QUESTION = "Le Pilote travaille. Une conversation neuve coupe celle en cours, même un échange ou une préparation à moitié faite. Ce qu’il sait d’un ticket est dans le ticket ; un message en attente est gardé pour la session neuve. Couper ?";

/** The fields of a list (a list without one: one service to fill in). */
export function formOfLaunch(list: LaunchList | null): LaunchForm {
  if (list === null) return { setup: [], services: [{ name: "", dir: "", run: "", url: "", ports: "" }] };
  return {
    setup: list.setup.map((step) => ({ name: step.name, dir: step.dir ?? "", run: step.run })),
    services: list.services.map((service) => ({ name: service.name, dir: service.dir ?? "", run: service.run, url: service.url ?? "", ports: (service.ports ?? []).join(", ") })),
  };
}

/**
 * The list the fields say, or what is missing, with where. A line left empty is dropped; an empty folder, address or
 * ports is left out. The host's schema (checked by the engine, then by the host) decides the rest: a folder in the
 * project, a local address, no port twice, eight at most.
 */
export function launchOfForm(form: LaunchForm): { launch: LaunchList } | { error: string } {
  const trimmed = <T extends Record<string, string>>(row: T): T => Object.fromEntries(Object.entries(row).map(([k, v]) => [k, v.trim()])) as T;
  const filled = (row: Record<string, string>) => Object.values(row).some((v) => v !== "");
  const setup: LaunchList["setup"] = [];
  for (const [index, row] of form.setup.map(trimmed).filter(filled).entries()) {
    const where = `Étape ${index + 1}`;
    if (!row.name) return { error: `${where} : il lui faut un nom.` };
    if (!row.run) return { error: `${where} (${row.name}) : il lui faut une commande.` };
    setup.push({ name: row.name, ...(row.dir ? { dir: row.dir } : {}), run: row.run });
  }
  const services: LaunchList["services"] = [];
  for (const [index, row] of form.services.map(trimmed).filter(filled).entries()) {
    const where = row.name ? `Service ${row.name}` : `Service ${index + 1}`;
    if (!row.name) return { error: `${where} : il lui faut un nom.` };
    if (!row.run) return { error: `${where} : il lui faut une commande.` };
    const ports: number[] = [];
    for (const word of row.ports.split(/[\s,]+/).filter(Boolean)) {
      const port = /^[0-9]{1,5}$/.test(word) ? Number(word) : NaN;
      if (!(port >= 1024 && port <= 65535)) return { error: `${where} : « ${word} » n’est pas un port (de 1024 à 65535).` };
      ports.push(port);
    }
    services.push({ name: row.name, ...(row.dir ? { dir: row.dir } : {}), run: row.run, ...(row.url ? { url: row.url } : {}), ...(ports.length ? { ports } : {}) });
  }
  if (services.length === 0) return { error: "Il faut au moins un service : ce que l’aperçu montre." };
  return { launch: { setup, services } };
}

/** A variable as the Paramètres page edits it: both fields a text, as typed. */
export interface EnvRow { name: string; value: string }
/** A repository's preview variables as the page edits them: files (a place in the repository), and the variables with no file. */
export interface EnvForm { files: { path: string; vars: EnvRow[] }[]; vars: EnvRow[] }

export function formOfEnv(env: PreviewEnv | null): EnvForm {
  return { files: (env?.files ?? []).map((file) => ({ path: file.path, vars: file.vars.map((v) => ({ ...v })) })), vars: (env?.vars ?? []).map((v) => ({ ...v })) };
}

/**
 * The lines of a pasted `.env`: `NAME=value`, a leading `export` dropped, a pair of quotes around a value dropped, a
 * comment after a space and `#` on an unquoted value dropped. Nothing else is read into a value: a `$(…)` or a `$NAME` stays
 * text. A line that is no variable (a name that is not one, several lines in one value) is counted, not guessed at.
 */
export function parseDotenv(text: string): { vars: EnvRow[]; skipped: number } {
  const vars: EnvRow[] = [];
  let skipped = 0;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim().replace(/^export\s+/, "");
    if (line === "" || line.startsWith("#")) continue;
    const at = line.indexOf("=");
    const name = at < 0 ? "" : line.slice(0, at).trim();
    let value = at < 0 ? "" : line.slice(at + 1).trim();
    const quoted = /^(["'])(.*?)\1(?:\s+#.*)?$/.exec(value);
    if (quoted) value = quoted[2]!;
    else value = value.replace(/\s+#.*$/, "");
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(name) || /[\u0000-\u001f\u007f-\u009f]/.test(value)) { skipped++; continue; }
    vars.push({ name, value });
  }
  return { vars, skipped };
}

/** The rows with pasted ones added: a name already there takes the pasted value in its place, a new one goes last; lines left empty are dropped. */
export function mergeVars(rows: EnvRow[], pasted: EnvRow[]): EnvRow[] {
  const out = rows.filter((row) => row.name.trim() !== "" || row.value !== "").map((row) => ({ ...row }));
  for (const one of pasted) {
    const at = out.findIndex((row) => row.name.trim() === one.name);
    if (at >= 0) out[at] = { ...one }; else out.push({ ...one });
  }
  return out;
}

/**
 * The variables the fields say, or what is missing, with where. A line left empty is dropped; nothing at all is no
 * variables (null, which removes them). The host's schema (checked by the engine, then by the host) decides the rest:
 * a place inside the repository, a name that is not forge's own, one line a value.
 */
export function envOfForm(form: EnvForm): { env: PreviewEnv | null } | { error: string } {
  const lines = (rows: EnvRow[], where: string): { vars: EnvRow[] } | { error: string } => {
    const vars: EnvRow[] = [];
    for (const row of rows) {
      const name = row.name.trim();
      if (name === "" && row.value === "") continue;
      if (name === "") return { error: `${where} : une valeur sans nom.` };
      if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(name)) return { error: `${where} : « ${name} » n’est pas un nom de variable (lettres, chiffres et _, sans commencer par un chiffre).` };
      if (vars.some((v) => v.name === name)) return { error: `${where} : « ${name} » est donnée deux fois.` };
      vars.push({ name, value: row.value });
    }
    return { vars };
  };
  const files: NonNullable<PreviewEnv>["files"] = [];
  for (const [index, file] of form.files.entries()) {
    const path = file.path.trim();
    const where = path ? `Fichier ${path}` : `Fichier ${index + 1}`;
    const read = lines(file.vars, where);
    if ("error" in read) return read;
    if (path === "" && read.vars.length === 0) continue;
    if (path === "") return { error: `${where} : il lui faut un emplacement dans le dépôt (apps/api/.env).` };
    if (files.some((f) => f.path === path)) return { error: `${where} : cet emplacement est donné deux fois.` };
    files.push({ path, vars: read.vars });
  }
  const free = lines(form.vars, "Variables sans fichier");
  if ("error" in free) return free;
  if (files.length === 0 && free.vars.length === 0) return { env: null };
  return { env: { files, vars: free.vars } };
}

/** The places of files that git does not ignore, as the host saw them at the last launch: each is a warning (never a refusal). */
export function unignoredPlaces(env: PreviewEnv | null, ignored: Record<string, boolean>): string[] {
  return (env?.files ?? []).map((file) => file.path).filter((path) => ignored[path] === false);
}

/**
 * What Voir says of a ticket's preview: `ready` (its repository has a list), `no-list` (it has a repository, and the
 * host has no list for it, or none it could read: the settings say which), `none` (no repository to run).
 */
export function previewState(detail: Pick<MissionDetail, "deliveryCommands">): "ready" | "no-list" | "none" {
  const commands = detail.deliveryCommands;
  if (commands?.preview !== undefined) return "ready";
  return commands?.previewRepository !== undefined ? "no-list" : "none";
}

/** A project's launch list on the Paramètres page, and the list being edited. */
interface LaunchState { list: LaunchList | null; read: boolean; error: string; loading: boolean; busy: boolean; note: string; warn: boolean; removing: boolean }
/** A repository's preview variables on the Paramètres page: as the host keeps them, what git said of each place, and the write under way. */
interface EnvState { env: PreviewEnv | null; ignored: Record<string, boolean>; read: boolean; error: string; loading: boolean; busy: boolean; note: string; warn: boolean; removing: boolean }
interface EnvRowInputs { name: InputState; value: InputState }
interface EnvFileInputs { path: InputState; vars: EnvRowInputs[]; paste: TextareaState }
/** The variables being edited: a block per file and one for the variables with no file, each with the box where a `.env` is pasted. */
interface EnvEdit { host: string; repository: string; files: EnvFileInputs[]; vars: EnvRowInputs[]; paste: TextareaState; error: string }

interface LaunchEdit {
  host: string;
  repository: string;
  setup: Record<"name" | "dir" | "run", InputState>[];
  services: Record<"name" | "dir" | "run" | "url" | "ports", InputState>[];
  error: string;
}

/** Relire: for a ticket waiting for review or already delivered, while the freshest stage known is still Valider. */
/** Voir: Relire, then the ticket's web project run on this machine; only when the engine found a web project in its clone. */
export function canPreview(detail: Pick<MissionDetail, "delivery" | "deliveryCommands">, stage: Stage | undefined): boolean {
  return canRead(detail, stage) && detail.deliveryCommands?.preview !== undefined;
}


/**
 * What a ticket in pr-review still waits for, in one line, from forge sync's reading: the pull requests not merged
 * into the base yet, by number. None read: the general sentence.
 */
export function awaitingMerge(prs: readonly PullRequestState[] | undefined): string {
  const left = (prs ?? []).filter((pr) => pr.state !== "merged");
  if (!prs?.length || !left.length) return "Sur GitHub · le ticket passe à « terminé » quand toutes les PR sont fusionnées";
  const number = (pr: PullRequestState) => /\/pull\/([1-9][0-9]*)$/.exec(pr.url ?? "")?.[1];
  const named = left.map((pr) => number(pr) ? `PR #${number(pr)}` : pr.subtask);
  return `Reste à fusionner dans ${left[0]!.base} : ${named.join(", ")} · ${prs.length - left.length} sur ${prs.length} fusionnée${prs.length - left.length > 1 ? "s" : ""}`;
}

/**
 * A row of cards that scrolls sideways, with its bar always shown under it: a wheel over a card scrolls the card's
 * text, so the bar is the way to the cards past the edge.
 */
export function scrolledRow(id: string, row: NativeElement): NativeElement {
  return v_flex().relative().flex_1().min_h_0().min_w_0()
    .child(row.id(id).size_full().min_w_0().overflow_x_scroll().pb(16))
    .child(Scrollbar.horizontal(id).mode("always").absolute().left(0).right(0).bottom(0).h(12));
}

/** The colour of a pull request's state: done green, to do grey, a problem amber. */
export const toneColor = (tone: "done" | "todo" | "problem"): `#${string}` => tone === "done" ? "#4DD4AE" : tone === "problem" ? "#F1C25B" : "#9AA2AD";

/**
 * What the PR list says of a sub-task's pull request: forge sync's reading when there is one (its state on GitHub),
 * else the pull request the runtime recorded, else none yet. The tone colours it: done, to do, or a problem.
 */
export function pullRequestSaid(pr: PullRequestState | undefined, recorded?: { number: number }): { text: string; tone: "done" | "todo" | "problem" } {
  const number = Number(/\/pull\/([1-9][0-9]*)$/.exec(pr?.url ?? "")?.[1]) || recorded?.number;
  const name = number ? `PR #${number}` : "La PR";
  if (!pr) return { text: recorded ? `PR #${recorded.number}` : "à livrer", tone: "todo" };
  switch (pr.state) {
    // Still stacked on the branch below it: merged now, it would land there, not in the base.
    case "open": return pr.openInto && pr.openInto !== pr.base
      ? { text: `${name} · ouverte vers ${pr.openInto} : attendez qu’elle vise ${pr.base} avant de la fusionner`, tone: "problem" }
      : { text: `${name} · ouverte, à fusionner`, tone: "todo" };
    case "merged": return { text: `${name} · fusionnée dans ${pr.base}`, tone: "done" };
    case "elsewhere": return { text: `${name} · fusionnée dans ${pr.mergedInto.join(", ") || "une autre branche"}, pas dans ${pr.base}`, tone: "problem" };
    case "closed": return { text: `${name} · fermée sans fusion`, tone: "problem" };
    case "none": return { text: "à livrer", tone: "todo" };
  }
}
/** The delivery gestures, each run in a terminal the operator sees. */
type Gesture = "fetch" | "preview" | "ship";

export function canRead(detail: Pick<MissionDetail, "delivery" | "deliveryCommands">, stage: Stage | undefined): boolean {
  return (detail.delivery === "human-review" || detail.delivery === "pr-review") && detail.deliveryCommands !== undefined && stage === "validate";
}

/** A delivery terminal opens its window only over the ticket that launched it; otherwise its button does the gesture again there. */
export function windowOpens(page: string, here: string, launched: string): boolean {
  return page === "request" && here === launched;
}

/** An argv shown to copy, each argument quoted for a POSIX shell. Shown only, never run. */
export function shownCommand(argv: readonly string[]): string {
  return argv.map((arg) => (/^[A-Za-z0-9_./:=@%+-]+$/.test(arg) ? arg : `'${arg.replace(/'/g, "'\\''")}'`)).join(" ");
}

/** The mission the engine answered is the ticket on screen: same key, same host. */
export function isOnScreen(detail: Pick<MissionDetail, "issueKey" | "host">, key: string, host: string | undefined): boolean {
  return detail.issueKey === key && (detail.host ?? "") === (host ?? "");
}

/**
 * The window that shows a live terminal over the console: the bar mod (its title, "Revenir à la console") above a
 * terminal block. The layout of Console has no place for a terminal, and a window keeps the console behind it.
 */
export function terminalWindow(address: string, title: string) {
  return {
    kind: "window" as const, key: "console-terminal", width: 0.8, height: 0.8,
    layout: { id: "mc-terminal", type: "column", children: [
      { id: "mc-terminal-bar", type: "block", size: { px: 44 }, content: { mod: "console-bar", props: { title } } },
      { id: "mc-terminal-body", type: "block", content: { terminal: address } },
    ] },
  };
}

/**
 * What a mission without sub-tasks shows (no `plan`: none yet, or all cancelled): its problems when the runtime gives
 * some, Pilot splitting while the ticket is in preparation, else only that there is no sub-task.
 */
export function withoutPlan(detail: Pick<MissionDetail, "stage" | "problems">): "blocked" | "splitting" | "none" {
  if (detail.problems?.length) return "blocked";
  return detail.stage === "prepare" ? "splitting" : "none";
}

/**
 * Whether a stage of the header opens its page: a stage the mission has reached (the development once the plan is
 * launched), and the Test page as soon as a QA pass exists, even when a failed pass sent the ticket back to `dev`.
 */
export function stageOpens(stage: Stage, current: Stage, detail: Pick<MissionDetail, "qaRuns" | "plan"> | null): boolean {
  const order: Stage[] = ["prepare", "develop", "test", "validate"];
  if (stage === "test" && (detail?.qaRuns?.length ?? 0) > 0) return true;
  if (order.indexOf(stage) > order.indexOf(current)) return false;
  return stage !== "develop" || detail?.plan?.launched === true;
}

/** The sub-tasks that each get a branch and a PR: every one but the fixes, which live on their target's branch. */
export function implementationsOf<T extends Pick<PlanTicket, "kind">>(tickets: readonly T[]): T[] {
  return tickets.filter((ticket) => ticket.kind !== "fix");
}

/** The sub-tasks that are fixes, as the runtime says (`kind`), started or not. */
export function fixesOf<T extends Pick<PlanTicket, "kind">>(tickets: readonly T[]): T[] {
  return tickets.filter((ticket) => ticket.kind === "fix");
}

/** The problems forge gave with its lists, each once. */
export function listProblems(problems: readonly string[]): string[] {
  return [...new Set(problems.map((problem) => problem.trim()).filter(Boolean))];
}

/** A ticket everywhere the screen keeps state: its host and its key (the same key can exist on two hosts). */
export function ticketId(host: string | undefined, key: string): string {
  return `${host ?? ""}/${key}`;
}

/** The small line under a project in the side menu (mockups: "3 missions · ai-dev"). */
export function projectLine(project: Pick<Project, "host" | "reachable" | "forge"> & { outdated?: boolean; connection?: Project["connection"] }, missions: number | null): string {
  // The commit and date of both sides, so that two machines at different versions are seen at a glance.
  const versions = project.forge ? ` · forge hôte ${project.forge.host ?? "inconnu"}, poste ${project.forge.workstation}` : "";
  if (project.outdated) return `forge à mettre à jour · ${project.host}${versions}`;
  // A signature asked of the SSH agent and not given: not a host that does not answer (T-130), so it is said before "injoignable".
  if (project.connection === "awaiting-human") return `attend votre geste · ${project.host}`;
  if (!project.reachable) return `injoignable · ${project.host}`;
  if (missions === null) return `missions illisibles · ${project.host}`; // never "Aucune mission" for a list that failed
  return `${missions === 0 ? "Aucune mission en cours" : missions === 1 ? "1 mission" : `${missions} missions`} · ${project.host}${versions}`;
}

/** What a reading says of its host: a host that runs another forge answered, so it is up, and outdated. */
export function hostAnswer(reply: object): { up: boolean; outdated: boolean; waiting?: true } {
  const code = "error" in reply && isRecord(reply.error) ? reply.error.code : undefined;
  return { up: !("error" in reply) || code === "host_outdated", outdated: code === "host_outdated", ...(code === "awaiting_human" ? { waiting: true as const } : {}) };
}

/**
 * The hosts whose lists are read: every project's, reachable or not, so a host that comes back appears by itself;
 * none while the projects are not known; the only host of an older engine when `projects.list` failed.
 */
export function hostsToRead(projects: readonly Project[] | null, failed: boolean): (string | undefined)[] {
  if (projects === null) return failed ? [undefined] : [];
  return projects.length ? projects.map((project) => project.host) : [undefined];
}

/** What a sub-task that waits for its replacement on its base says, in the screen's words. */
export function waitsText(waits: Waits, executor?: string): string {
  switch (waits) {
    case "never-started": return "jamais commencée";
    case "to-replace": return "à replacer : son tour viendra";
    case "replace-waiting": return "à replacer : attend un exécuteur";
    case "replacing": return `replacement en cours${executor ? ` · ${executor}` : ""}`;
    case "recheck": return "replacée : à revérifier par la QA";
  }
}

/** The ticket's own line: where its replacement stands, which branch is done and which comes, and whether it waits for an executor. */
export function replacementText(r: StackReplacement): string {
  if (r.state === "recheck") return `Replacé sur sa base (${r.done.join(", ")}) : la QA le revérifie`;
  const parts = [`Replacement de ${r.current}`, r.done.length ? `fait : ${r.done.join(", ")}` : "", r.next.length ? `à venir : ${r.next.join(", ")}` : ""].filter(Boolean);
  return `${parts.join(" · ")}${r.waitsForExecutor ? " · attend un exécuteur" : ""}`;
}

/** A list older than this (ms) says so on its lines: the missions are read every 3 s, so a minute is a missed run. */
export const LIST_OLD_AFTER = 60_000;

/**
 * Whether the rows of a host's list are to be shown as old, and since when: its last reading failed (the rows are the
 * last ones read), or it dates from more than `maxAge` ago. Nothing for a list never read (it has no rows to mislabel).
 */
export function listAge(lists: Pick<HostLists, "missions" | "missionsError" | "missionsAt"> | undefined, now: number, maxAge = LIST_OLD_AFTER): { since: number; failed: boolean } | null {
  if (!lists || lists.missions === null || lists.missionsAt === undefined) return null;
  const failed = lists.missionsError !== "";
  return failed || now - lists.missionsAt > maxAge ? { since: lists.missionsAt, failed } : null;
}

/** The line an old list puts on its rows: that it is old (or could not be read again), and since when. */
export function oldLine(old: { since: number; failed: boolean }, now: number): string {
  const since = shortSince(new Date(old.since).toISOString(), now);
  return `${old.failed ? "non relu" : "ancien"} · lu il y a ${since === "à l’instant" ? "moins d’1 min" : since}`;
}

/**
 * Which ticks read a host again. A host that answers is read at each tick; one that does not (a dead connection, a
 * host down) every `RETRY_TICKS`: nothing is relaunched at each turn into the void.
 */
export const RETRY_TICKS = 5;
/** The turns (3 s) between two readings of what the page in front shows, and of the lists, in front or hidden behind Pilot. */
export const MISSION_TICKS = 2;
export const LIST_TICKS = 2;
export const LIST_HIDDEN_TICKS = 5;
export function readsThisTick(ticks: number, up: boolean | undefined): boolean {
  return up !== false || ticks % RETRY_TICKS === 0;
}

/** What the page says when no executor is seen at work: nobody, or that the team could not be read at all. */
export function nobodyAtWork(team: MissionDetail["team"]): string {
  return team === "unavailable" ? "L’équipe n’a pas pu être lue" : "Aucun exécuteur au travail";
}

/** How often (ms) a host's notebook is read again by the lists' ticks, and how many urgent entries the banner names. */
export const NOTEBOOK_EVERY = 30_000;
const BANNER_NAMED = 3;

/** The urgent entries, in the order they came (the host sends urgent first, then the most recent). */
export function urgentEntries(entries: readonly NotebookEntryView[] | undefined): NotebookEntryView[] {
  return (entries ?? []).filter((entry) => entry.urgent);
}

/** The banner's first line: how many urgent entries wait in the notebook. */
export function bannerHeading(count: number): string {
  return count === 1 ? "1 entrée urgente au carnet" : `${count} entrées urgentes au carnet`;
}

/** The Carnet page's second floor (T-128): how the subjects are filtered, searched and ordered. All of it is done here, on what `notebook.read` gave. */
export type NotebookSort = "importance" | "seen" | "date";
export type NotebookStateFilter = "all" | "open" | "retained" | "dismissed" | "aside";
export interface NotebookFilter { kind: string; state: NotebookStateFilter; search: string; sort: NotebookSort }
export const NOTEBOOK_FILTER: NotebookFilter = { kind: "all", state: "all", search: "", sort: "importance" };
const IMPORTANCE_ORDER: Record<string, number> = { high: 0, medium: 1, low: 2 };
const norm = (text: string): string => text.toLowerCase();
/** A text matches a search when it holds every word of it, in any case; an empty search matches all. */
export function notebookMatches(search: string, ...texts: string[]): boolean {
  const words = norm(search).split(/\s+/).filter((word) => word !== "");
  const hay = norm(texts.join("\n"));
  return words.every((word) => hay.includes(word));
}

/**
 * The subjects shown: filtered by kind and state, searched in their titles, texts and files, and ordered. Urgent subjects come
 * first whatever the order asked (importance, number of times seen, date, the latest first); the importance never hides one.
 * The state `aside` is no subject's: it shows what was set aside instead (`setAsideShown`).
 */
export function subjectsShown(subjects: readonly NotebookSubjectView[], by: NotebookFilter): NotebookSubjectView[] {
  if (by.state === "aside") return [];
  const rank = (a: NotebookSubjectView, b: NotebookSubjectView) => (IMPORTANCE_ORDER[a.importance] ?? 3) - (IMPORTANCE_ORDER[b.importance] ?? 3);
  const seen = (a: NotebookSubjectView, b: NotebookSubjectView) => b.observations.length - a.observations.length;
  const date = (a: NotebookSubjectView, b: NotebookSubjectView) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0);
  const order = by.sort === "seen" ? [seen, rank, date] : by.sort === "date" ? [date, rank, seen] : [rank, seen, date];
  return subjects
    .filter((one) => (by.kind === "all" || one.kind === by.kind) && (by.state === "all" || one.state === by.state)
      && notebookMatches(by.search, one.title, one.text, ...one.files))
    .sort((a, b) => Number(b.urgent) - Number(a.urgent) || order.reduce((n, cmp) => n || cmp(a, b), 0) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

/** What was set aside, with the observation it was (its kind, title and text, when the read still holds it), for the same kind and search. */
export function setAsideShown(aside: readonly NotebookSetAsideView[], entries: readonly NotebookEntryView[], by: NotebookFilter): { aside: NotebookSetAsideView; entry: NotebookEntryView | undefined }[] {
  if (by.state !== "all" && by.state !== "aside") return [];
  return aside.map((one) => ({ aside: one, entry: entries.find((e) => e.id === one.observation) }))
    .filter(({ aside: one, entry }) => (by.kind === "all" || entry?.kind === by.kind) && notebookMatches(by.search, entry?.title ?? "", entry?.text ?? "", one.ref ?? "", one.observation))
    .sort((a, b) => (a.aside.at < b.aside.at ? 1 : a.aside.at > b.aside.at ? -1 : 0));
}

const IMPORTANCE_LABEL: Record<string, string> = { high: "importance haute", medium: "importance moyenne", low: "importance basse" };
const SUBJECT_STATE_LABEL: Record<string, string> = { open: "ouvert", retained: "retenu", dismissed: "écarté" };
const ASIDE_LABEL: Record<string, string> = { fixed: "déjà réglé dans le code", covered: "déjà couvert", vague: "pas assez précis pour agir" };
/** A line saying where the consolidation stands, or nothing when there is nothing to say. */
export function consolidationLine(state: NotebookConsolidationView | undefined): string {
  if (state === undefined) return "";
  if (state.running) return "Une consolidation est en cours sur un exécuteur.";
  if (state.blocked === "instruction-too-large") return "La consolidation ne peut pas partir : même réduite, sa consigne ne tient pas.";
  if (state.blocked === "notebook-too-large") return "La consolidation ne peut pas partir : le carnet dépasse les bornes de l’hôte (200 sujets, 2 000 observations).";
  if (state.blocked === "no-repository") return "La consolidation ne peut pas partir : aucun dépôt n’est connu par les tickets.";
  if (state.requested) return "Consolidation demandée : elle attend le premier exécuteur libre.";
  if (state.stopped) return `La consolidation ne repart plus seule après ${state.failures} échecs de suite : « Consolider maintenant » la relance.`;
  return "";
}

const KIND_LABEL: Record<string, string> = { "old-defect": "Défaut ancien", vulnerability: "Faille", improvement: "Amélioration", idea: "Idée" };
const AUTHOR_LABEL: Record<string, string> = { qa: "QA", pilot: "Pilote, d’après votre revue", "human-review": "Pilote, d’après votre revue", "follow-up": "proposition de suite convertie" };
/** A kind or an author this console does not know (a newer host) is shown as the host said it. */
export const kindLabel = (kind: string): string => KIND_LABEL[kind] ?? kind;
export const authorLabel = (author: string): string => AUTHOR_LABEL[author] ?? author;

/** What one host's lists said: its rows, or why they could not be read, and forge's problems with them. */
export interface HostLists {
  /** The host's brief folders (`forge briefs`), and the tickets that come from them. */
  briefSets?: BriefFolder[];
  briefSetsError?: string;
  briefTickets?: BriefTicket[];
  briefTicketsError?: string;
  /** Tickets that did not read: the list of a brief's tickets may be short. */
  briefUnread?: number;
  /** The host's notebook (T-113) as last read: absent until read; `notebookError` says why it could not be (an older host included). */
  notebook?: NotebookEntryView[];
  notebookTruncated?: boolean;
  /** The second floor (T-128), as last read; absent from a host that does not give it. */
  notebookMore?: Omit<Results["notebook.read"], "host" | "entries" | "truncated">;
  notebookError?: string;
  /** When (ms) it was last read, answered or not. */
  notebookAt?: number;
  issues: IssueSummary[] | null;
  issuesError: string;
  issuesProblems: string[];
  missions: Mission[] | null;
  missionsError: string;
  missionsProblems: string[];
  /** When (ms) the missions list was last read, and when it last failed (absent when the last reading answered). */
  missionsAt?: number;
  /** Its last reading answered; absent before the first one. */
  up?: boolean;
  /** Its last reading said the host runs another forge. */
  outdated?: boolean;
  /** Its last reading found the connection waiting for the human's gesture (a signature asked and not given, T-130). */
  waiting?: boolean;
  /** Its team (forge status): null until read; the reason it could not be read. */
  team?: TeamMember[] | null;
  teamError?: string;
  /** Its size (forge project --json) and its agents' settings (forge agents), for Suivi: absent until read. */
  size?: HostSize;
  sizeError?: string;
  agents?: AgentsView;
  /** The project's preparation script as the host keeps it (T-169): whether the host knows it, and the script. Absent until read. */
  prepare?: { supported: boolean; script: { fingerprint: string; files: number } | null };
  /** What the last removal of the script said, and whether it is under way. */
  prepareNote?: string;
  prepareRemoving?: boolean;
  /** A tool being given to a role from Suivi (the role), and what forge answered to the last one. */
  assigning?: AgentRole;
  assignNote?: string;
  assignFailed?: boolean;
}

/**
 * The tools a role can be given, in forge's order: the one it has, those the host can run (it holds their login;
 * OpenCode runs without one, on its free models), and those it cannot. Changing the tool keeps the effort when the new tool has it and leaves the model to its default.
 */
export function toolChoices(view: AgentsView, role: AgentRole): { tool: AgentProfile["agent"]; name: string; on: boolean; held: boolean; next: AgentProfile }[] {
  const now = view.roles[role];
  return (Object.keys(TOOL_NAMES) as AgentProfile["agent"][]).map((tool) => ({ tool, name: TOOL_NAMES[tool], on: now.agent === tool, held: tool === "opencode" || view.credentials[tool] === true, next: nextProfile(view, now, { agent: tool }) }));
}

/** "20GiB" as forge writes a memory or a disk, in the console's words: "20 Go". Another unit is shown as it is. */
/** A file's size from its bytes: "4,8 Kio", "233 Kio", "1,2 Mio". */
export function fileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} o`;
  const kio = bytes / 1024;
  if (kio < 1024) return `${kio < 10 ? kio.toFixed(1).replace(".", ",") : Math.round(kio)} Kio`;
  return `${(kio / 1024).toFixed(1).replace(".", ",")} Mio`;
}

// MONTHS: the short month names, declared further down with the dates.

/** The day of an ISO date, in this computer's time: "14 déc. 2026"; anything else as it came. */
export function briefDay(day: string): string {
  const at = new Date(day);
  return Number.isNaN(at.getTime()) ? day : `${at.getDate()} ${MONTHS[at.getMonth()]} ${at.getFullYear()}`;
}

export type BriefFile = { path: string; bytes: number; text: boolean };

const IMAGE = /\.(png|jpe?g|gif|webp|svg|avif|bmp)$/i;

/** What a brief folder holds, counted from its files: "2 documents · 3 images" (a file that is neither: "autre fichier"). */
export function briefContents(files: readonly BriefFile[]): string {
  const images = files.filter((file) => !file.text && IMAGE.test(file.path)).length;
  const documents = files.filter((file) => file.text).length;
  const others = files.length - images - documents;
  const said = (count: number, one: string, many: string) => (count ? [`${count} ${count > 1 ? many : one}`] : []);
  return [...said(documents, "document", "documents"), ...said(images, "image", "images"), ...said(others, "autre fichier", "autres fichiers")].join(" · ");
}

/** The document a folder opens on: its first Markdown file, else its first text file (forge names no main document). */
export function mainDocument(files: readonly BriefFile[]): string | undefined {
  const texts = files.filter((file) => file.text);
  return (texts.find((file) => /\.(md|markdown)$/i.test(file.path)) ?? texts[0])?.path;
}

/** A document's title: its first Markdown heading of level one, if it has one. */
export function briefTitle(text: string): string | undefined {
  const found = /^# +(.+?)\s*$/m.exec(text);
  return found ? found[1] : undefined;
}

/** The tickets that come from a folder: those naming one of its files. */
export function ticketsOfBrief(set: string, tickets: readonly BriefTicket[]): BriefTicket[] {
  return tickets.filter((ticket) => ticket.paths.some((path) => path.startsWith(`${set}/`)));
}

export type BriefState = "none" | "open" | "done";
const BRIEF_STATE: Record<BriefState, string> = { none: "Sans ticket", open: "Tickets en cours", done: "Tout est terminé" };

/** Where a folder stands, from its tickets alone: none yet, some under way, or all done (or cancelled). */
export function briefState(set: string, tickets: readonly BriefTicket[]): BriefState {
  const mine = ticketsOfBrief(set, tickets);
  if (!mine.length) return "none";
  return mine.every((ticket) => ticket.status === "done" || ticket.status === "cancelled") ? "done" : "open";
}

/** What the engine said of one set's entries (`briefs.entries`), or why it could not. */
export type EntriesRead = { entries?: BriefEntryView[]; gone?: { key: string; entry: string }[]; error?: string };

/** One line of the list: an entry of a set, or the set as a whole (`entry` null: as before the entries, one card per set). */
export type BriefRow = { set: BriefFolder; entry: BriefEntryView | null; state: BriefState; alone?: boolean };

/** The name a card falls back on and shows under its title: the set's when it has one entry only (as a set whole), else the entry's. */
export function briefCardName(row: BriefRow): string {
  const { set, entry } = row;
  if (!entry || row.alone) return set.set;
  return entry.kind === "folder" ? `${entry.name}/` : entry.name;
}

/**
 * The rows of one set. Its entries when they were read and the host could say each one's state; otherwise the set whole,
 * its state from its tickets as before (a host older than the entries, a set whose files did not read, or an empty one).
 */
export function briefRows(set: BriefFolder, read: EntriesRead | undefined, tickets: readonly BriefTicket[]): BriefRow[] {
  const entries = read?.entries;
  if (entries && entries.length > 0 && entries.every((entry) => entry.state !== null)) return entries.map((entry) => ({ set, entry, state: entry.state!, alone: entries.length === 1 }));
  return [{ set, entry: null, state: briefState(set.set, tickets) }];
}

/** The count of a filter over the rows: the entries; "À rapatrier" is read by set (forge counts the Pilot's files per set). */
export function briefCount(rows: readonly BriefRow[], filter: BriefState | "pull" | "all"): number {
  if (filter === "all") return rows.length;
  if (filter === "pull") return new Set(rows.filter((row) => row.set.pilot > 0).map((row) => row.set.set)).size;
  return rows.filter((row) => row.state === filter).length;
}

export function briefFits(row: BriefRow, filter: BriefState | "pull" | "all"): boolean {
  return filter === "all" || (filter === "pull" ? row.set.pilot > 0 : row.state === filter);
}

export function sizeText(size: string): string {
  const found = /^(\d+(?:\.\d+)?)\s*(GiB|MiB|G|M)$/.exec(size);
  return found ? `${found[1]!.replace(".", ",")} ${found[2]!.startsWith("G") ? "Go" : "Mo"}` : size;
}

/** A count of bytes in Go, one decimal: 25187364864 is "23,5 Go". */
export function bytesText(bytes: number): string {
  const go = bytes / 2 ** 30;
  return go >= 1 ? `${(Math.round(go * 10) / 10).toString().replace(".", ",")} Go` : `${Math.round(bytes / 2 ** 20)} Mo`;
}

/** What forge says of the machine under a forge, each a figure then its name: its CPUs, its memory, what is kept for the system, its executors, and whether forge says it is a VM. */
export function machineFacts(size: HostSize): [string, string][] {
  return [
    ...(size.machine ? [[String(size.machine.cpus), "CPU"], [bytesText(size.machine.memoryBytes), "de mémoire"]] as [string, string][] : []),
    ...(size.machine?.reserveBytes ? [[bytesText(size.machine.reserveBytes), "gardés pour le système"] as [string, string]] : []),
    ...(size.executors.count !== null ? [[String(size.executors.count), `exécuteur${size.executors.count > 1 ? "s" : ""}`] as [string, string]] : []),
    ...(size.vm ? [["VM", "machine virtuelle"] as [string, string]] : []),
  ];
}

/**
 * What forge says of the project on a forge, label then value: its repositories (GitHub name, base, whether the host
 * reads it, its deploy key), the logins the host holds, the tickets set apart from their role, the packages added to
 * the executors and its Studio. Only what was read.
 */
export function forgeFacts(size: HostSize | undefined, agents: AgentsView | undefined): [string, string][] {
  const own = agents ? Object.entries(agents.tickets).flatMap(([ticket, set]) => [
    ...(set.dev ? [`${ticket} développement : ${profileLine(set.dev)}`] : []), ...(set.qa ? [`${ticket} QA : ${profileLine(set.qa)}`] : [])]) : [];
  return [
    ...(size?.repositories ?? []).map((one) => ["Dépôt", [one.repo, ...(one.base ? [`base ${one.base}`] : []),
      ...(one.readable === null ? [] : [one.readable ? "lisible par la forge" : "illisible par la forge"]), one.deployKey ? "clé de déploiement" : "sans clé de déploiement", ...(one.contributor ? ["mode contributeur"] : [])].join(" · ")] as [string, string]),
    ...(agents ? [["Connexions", (Object.keys(TOOL_NAMES) as (keyof typeof TOOL_NAMES)[]).map((tool) => `${TOOL_NAMES[tool]} : ${agents.credentials[tool] ? "oui" : "non"}`).join(" · ")] as [string, string]] : []),
    ...own.map((line) => ["Réglage d’un ticket", line] as [string, string]),
    ...(size?.packages.length ? [["Paquets ajoutés", size.packages.join(", ")] as [string, string]] : []),
    ...(size?.studio ? [["Studio", [size.studio.origin, ...(size.studio.organisation ? [`organisation ${size.studio.organisation}`] : []), ...(size.studio.backlog ? [`backlog ${size.studio.backlog}`] : []), ...(size.studio.epic ? [`epic ${size.studio.epic}`] : [])].join(" · ")] as [string, string]] : []),
  ];
}

/**
 * What forge says of one member of a team, label then value: the tool, model and effort of its role (the Pilot's, or
 * development and QA for an executor), what its session was started with when it runs, then its memory, CPUs, disk
 * and kind. A limit forge has none for says so (no CPU limit: every CPU of the machine); nothing is shown that forge did not read.
 */
export function memberFacts(member: Pick<TeamMember, "name" | "kind" | "orchestrator" | "vm" | "restart"> & { prepare?: TeamMember["prepare"]; rebuild?: TeamMember["rebuild"]; ci?: TeamMember["ci"] }, size: HostSize | undefined, agents: AgentsView | undefined): [string, string][] {
  const control = member.kind === "control";
  const running = agents?.running[member.name];
  const part = control ? size?.control : size?.executors;
  return [
    ...(agents ? (control ? [["Outil", profileLine(agents.roles.pilot)]] : [["Développement", profileLine(agents.roles.dev)], ["QA", profileLine(agents.roles.qa)]]) as [string, string][] : []),
    ...(running ? [["Session lancée avec", profileLine(running)] as [string, string]] : []),
    ...(size ? [["Mémoire", part?.memory ? sizeText(part.memory) : "aucune limite réglée"] as [string, string]] : []),
    ...(size && !control ? [["CPU", size.executors.cpu !== null ? String(size.executors.cpu) : size.machine ? `sans limite : les ${size.machine.cpus} CPU de la machine` : "sans limite"],
      ["Disque", size.executors.disk ? sizeText(size.executors.disk) : "aucune limite réglée"],
      ["Type", member.vm ? "VM" : size.executors.kind === "container" ? "conteneur" : size.executors.kind ?? "non précisé"]] as [string, string][] : []),
    ...(control && member.orchestrator ? [["Orchestrateur", ORCHESTRATOR[member.orchestrator] ?? member.orchestrator] as [string, string]] : []),
    ...(member.restart ? [["Attend son redémarrage", member.restart] as [string, string]] : []),
    ...(member.prepare ? [["Préparation", prepareText(member.prepare)] as [string, string]] : []),
    ...(member.rebuild ? [["Reconstruction", rebuildText(member.rebuild)] as [string, string]] : []),
    ...(member.ci ? [["Passage de CI", `${member.ci.repository} : ${member.ci.branch}`] as [string, string]] : []),
  ];
}

/**
 * An executor's preparation by the project's script (T-169), in a line: its state and the version it played (12 characters of the
 * fingerprint). Absent from an older host and from an executor that has none: memberFacts then says nothing of it, as before.
 */
export function prepareText(p: NonNullable<TeamMember["prepare"]>): string {
  const version = p.fingerprint === null ? "sans version" : `version ${p.fingerprint.slice(0, 12)}`;
  return p.state === "failed" ? `en échec : hors service, sans mission (${version})` : p.state === "redo" ? `à refaire (${version})` : `préparé, ${version}, en ${p.seconds} s`;
}

/** An executor being rebuilt (T-184), in a line: since when and the step, or the executor it waits behind. Read from the host, never guessed. */
export function rebuildText(r: NonNullable<TeamMember["rebuild"]>): string {
  if (r.state === "queued") return r.behind === null ? "à refaire, c'est son tour" : `attend son tour derrière ${r.behind}`;
  const steps = { removed: "retiré", created: "créé", packages: "paquets", script: "script", clones: "clones", token: "jeton" } as const;
  return `en reconstruction${r.since === null ? "" : ` depuis ${shortSince(r.since, Date.now())}`}${r.step === null ? "" : ` : ${steps[r.step]}`}`;
}

/**
 * What Suivi offers of the script, from what the host said (`prepare.read`) and its team: nothing when the host does not announce the
 * capability (the screen stays as before); the output only of an executor whose preparation failed; removal only while a script exists.
 */
export function prepareOffers(read: { supported: boolean; script: { fingerprint: string; files: number } | null } | undefined, team: readonly Pick<TeamMember, "name" | "prepare">[] | null | undefined): { remove: boolean; output: string[] } {
  if (read?.supported !== true) return { remove: false, output: [] };
  return { remove: read.script !== null, output: (team ?? []).filter((one) => one.prepare?.state === "failed").map((one) => one.name) };
}
const ORCHESTRATOR: Record<string, string> = { active: "actif", failed: "en échec", inactive: "arrêté", unknown: "inconnu" };

/**
 * The request on screen, on every page: the one the operator chose, while it is open or was chosen on purpose
 * (`explicit`: a click, or the answer just sent), else the first still open. A stale choice never hides the next one.
 */
export function requestOnScreen(requests: readonly Request[], asked: string, explicit: boolean): Request | undefined {
  const chosen = requests.find((request) => request.id === asked);
  if (chosen && (explicit || chosen.answer === undefined)) return chosen;
  return requests.find((request) => request.answer === undefined);
}

/** The banner's buttons: a blocking problem and an open request each keep theirs ("Réessayer", "Répondre"). */
export function bannerActions(input: { problem: boolean; open: boolean; conversation: boolean; retrying: boolean }): ("retry" | "see-request")[] {
  return [...(input.problem && !input.retrying ? ["retry" as const] : []), ...(input.open && !input.conversation ? ["see-request" as const] : [])];
}

/** What a draft was typed for: one request or one question of one ticket (host and key). Its addressee never changes. */
export interface DraftTarget {
  ticket: string;
  kind: "request" | "question";
  id: string;
}

export function draftOwner(target: DraftTarget): string {
  return `${target.ticket}#${target.kind}:${target.id}`;
}

/**
 * Where a draft goes: to the request or question it was typed for, while that one is still open on its ticket;
 * otherwise nowhere (it was answered elsewhere). Never to the request now on screen in its place.
 */
export function draftDestination(draft: DraftTarget | undefined, detail: Pick<MissionDetail, "issueKey" | "host" | "development" | "questions">): DraftTarget | null {
  if (!draft || draft.ticket !== ticketId(detail.host, detail.issueKey)) return null;
  const open = draft.kind === "request"
    ? detail.development?.requests.some((request) => request.id === draft.id && request.answer === undefined)
    : detail.questions.some((question) => question.id === draft.id && question.answer === undefined);
  return open ? draft : null;
}

/** After an answer: the next open request comes next; with none left, the answered one stays readable. */
export function askedAfterAnswer(requests: readonly Request[], answered: string): string {
  return requests.some((request) => request.id !== answered && request.answer === undefined) ? "" : answered;
}

/**
 * What the development, test and validation pages show: a picked card's detail first, then the conversation of a
 * request unless the operator stepped away from it to see the board (and the report), else the board.
 */
export function pageView(input: { chosen: boolean; request: boolean; away: boolean }): "card" | "conversation" | "board" {
  if (input.chosen) return "card";
  return input.request && !input.away ? "conversation" : "board";
}

/**
 * The page a mission opens on: Test or Validation once there; in development, the board once the plan is launched,
 * the problems when there is neither plan nor sub-task and the runtime says why (never Pilot's questions then);
 * else the step the preparation has reached.
 */
export function defaultTab(stage: Stage | undefined, reached: number, detail: Pick<MissionDetail, "stage" | "problems" | "plan"> | null): Tab {
  if (stage === "test" || stage === "validate") return stage;
  if (stage === "develop" && detail && !detail.plan?.tickets.length && withoutPlan(detail) === "blocked") return "plan";
  return TABS[reached]!;
}

/** What the launch says of branches: one per implementation, a fix on its target's. */
export function branchesLine(tickets: readonly Pick<PlanTicket, "kind">[]): string {
  const implementations = implementationsOf(tickets).length;
  const fixes = tickets.length - implementations;
  const branches = implementations === 1 ? "une branche" : `${implementations} branches, une par implémentation`;
  return fixes === 0 ? branches : `${branches} · ${fixes === 1 ? "le correctif part" : "les correctifs partent"} sur la branche de sa cible`;
}

/**
 * One project's list as a page shows it: its rows, why it could not be read, and forge's problems with it, all of
 * that project only. An unreachable host or a failed reading never reads as an empty list.
 */
export function projectList<K extends "issues" | "missions">(lists: HostLists | undefined, kind: K, reachable: boolean):
  { rows: HostLists[K] | undefined; error: string; problems: string[] } {
  const error = lists ? lists[kind === "issues" ? "issuesError" : "missionsError"] : "";
  const problems = lists ? [...(kind === "issues" ? lists.issuesProblems : []), ...lists.missionsProblems] : [];
  if (error) return { rows: undefined, error, problems };
  if (!lists?.[kind] && !reachable) return { rows: undefined, error: "Hôte injoignable : nouvel essai à chaque tour.", problems };
  return { rows: lists?.[kind] ?? undefined, error: "", problems };
}

/**
 * Whether the open ticket's mission is read: listed, read once already, or known from its issue's stage (a mission
 * can leave the list, a done ticket for one, before its first reading).
 */
export function followsMission(input: { listed: boolean; read: boolean; issue: Pick<IssueSummary, "missionStage"> | null }): boolean {
  return input.listed || input.read || input.issue?.missionStage !== undefined;
}

/** The projects after a new inventory: what it says, plus every project known before that it left out. */
export function mergeProjects(known: readonly Project[] | null, fresh: readonly Project[]): Project[] {
  return [...fresh, ...(known ?? []).filter((project) => !fresh.some((one) => one.host === project.host))];
}

/**
 * The Issues page's sections: the sprints under way first, then those to come, each in its backlog's order (the rank,
 * compared byte by byte, between tickets of one host), then the tickets outside any sprint, in forge's order. Without
 * any sprint, a single section without a title: the list as forge gives it.
 */
export function issueSections<T extends Pick<IssueSummary, "host" | "sprint" | "rank">>(issues: readonly T[]): { title: string | null; issues: T[] }[] {
  if (!issues.some((issue) => issue.sprint)) return [{ title: null, issues: [...issues] }];
  const hosts = new Set(issues.map((issue) => issue.host ?? "")).size > 1;
  const groups = new Map<string, { state: string; title: string; issues: T[] }>();
  const outside: T[] = [];
  for (const issue of issues) {
    if (!issue.sprint) { outside.push(issue); continue; }
    const key = `${issue.host ?? ""}\u0000${issue.sprint.name}`;
    let group = groups.get(key);
    if (!group) {
      const { name, state } = issue.sprint;
      const label = state === "active" ? "Sprint en cours" : state === "planned" ? "Sprint à venir" : "Sprint";
      group = { state, title: `${label} · ${name}${hosts && issue.host ? ` · ${issue.host}` : ""}`, issues: [] };
      groups.set(key, group);
    }
    group.issues.push(issue);
  }
  // Byte order, not the locale's: the tracker's own order (an unranked ticket last, in forge's order).
  const byRank = (a: T, b: T) => a.rank === undefined ? (b.rank === undefined ? 0 : 1) : b.rank === undefined ? -1 : a.rank < b.rank ? -1 : a.rank > b.rank ? 1 : 0;
  const order = (state: string) => state === "active" ? 0 : state === "planned" ? 1 : 2;
  const sprints = [...groups.values()].sort((a, b) => order(a.state) - order(b.state))
    .map((group) => ({ title: group.title, issues: [...group.issues].sort(byRank) }));
  return [...sprints, ...(outside.length ? [{ title: "Hors sprint", issues: outside }] : [])];
}

/** A header's count; never "0" for a list that could not be read, nor while it is being read. */
export function countLine(rows: readonly unknown[] | null | undefined, error: string, one: string, many: string): string {
  if (error) return `${many} illisibles`;
  if (!rows) return `${many} : lecture en cours`;
  return `${rows.length} ${rows.length === 1 ? one : many}`;
}

/**
 * Whether `projects.list` failed because the engine has no such action (an older engine with a single host): only
 * then is the list read without a host. A timeout or an unreachable host is a failed inventory, tried again later.
 */
export function withoutInventory(error: string): boolean {
  return error === "Action inconnue.";
}

/**
 * What the side menu shows under PROJETS: the projects known, the inventory being read, its failure (never drawn as
 * a project without missions), or the single host read without an alias (an older engine, or a fresh empty inventory).
 */
export function projectsState(projects: readonly Pick<Project, "host">[] | null, error: string): "list" | "loading" | "error" | "single" {
  if (projects?.length) return "list";
  if (error && !withoutInventory(error)) return "error";
  return projects === null && !error ? "loading" : "single";
}

/** Which part of the window a copy of the console draws: the side menu, the tab strip, or the page (all three, alone). */
export type Part = "rail" | "nav" | "tabs" | "page" | "pilot-head" | "pilot-composer" | "pilot-menu" | "pilot-chat" | undefined;

/** How many times a tab was chosen (`console.nav`): with the side menu's last gesture, what the operator did last. */
function navCount(): number {
  const count = shared("console.nav");
  return typeof count === "number" ? count : 0;
}

/** What the page area shows: the console's page, Pilot's, or the browser's. */
export type ConsoleTab = "console" | "pilot" | "browser";

/** The console page's tab: the open ticket's key, else the list shown. */
export function consoleTabLabel(page: string, requested: string): string {
  return page === "request" && requested ? requested : page === "development" ? "DEVELOPMENT" : page === "inbox" ? "INBOX" : page === "settings" ? "PARAMÈTRES" : page === "briefs" ? "BRIEFS" : page === "notebook" ? "CARNET" : "ISSUES";
}

/** The tab the shared state names (`console.tab`); anything else is the console's page. */
export function tabOf(value: unknown): ConsoleTab {
  return value === "pilot" || value === "browser" ? value : "console";
}

// terminal-browser is looked for where Homebrew and its own installer put it too: a program started by the app does not
// always carry the login shell's PATH. Its last line is the path found.
export const BROWSER_FIND = 'PATH="$PATH:/opt/homebrew/bin:/usr/local/bin:$HOME/.local/bin"; command -v terminal-browser';

/** The folder of the app home in which `browse.sh` leaves each page it asks for, a file a request, before it sends `console.browser`. */
export const BROWSER_PAGES_DIR = "console-browser-pages";

// Prints the requests waiting in that folder, oldest first, and removes each one it printed. A request is a whole file
// from its first moment (browse.sh moves it there), so none is read half-written and none is lost to a late write.
const BROWSER_TAKE = 'for f in "$1"/*; do [ -f "$f" ] && cat "$f" && rm -f "$f"; done; exit 0';

/** What the strip is asked to do with a browser: each is carried out whole, in the order asked, never two at once. */
export type BrowserJob = { kind: "new"; mark: string } | { kind: "pages"; pages: string[]; mark: string } | { kind: "close"; address: string };

/** The browser that takes a page asked from a shell: the one shown last when it still runs, else the newest, else none (one is started). */
export function browserTarget(usable: readonly string[], current: string | undefined): string | undefined {
  return current !== undefined && usable.includes(current) ? current : usable.at(-1);
}

/** The ticks (2 s each) a browser's terminal may stay out of Herdr's list (just started, or a late inventory) before it counts as gone. */
export const BROWSER_MISSED_TICKS = 5;

/** What a browser asked without a page opens on: an empty page, never terminal-browser's own site. */
export const BROWSER_BLANK = "about:blank";

/** A page as one argument of terminal-browser: one that starts with a dash is made a path, never an option. */
export function pageArg(page: string): string {
  return page.startsWith("-") ? `./${page}` : page;
}

/**
 * The `hc` arguments that start the browser (terminal-browser at `bin`, a real browser drawn in a terminal) in a
 * terminal of this machine, from `cwd`, on `page` (an address, a localhost port or the path of an HTML file), else on
 * an empty page. No shell: the page is one argument.
 */
export function browserStart(bin: string, cwd: string, page?: string): string[] {
  return ["run", "--json", "--bg", "--no-parent", "--cwd", cwd, "--", bin, "open", page ? pageArg(page) : BROWSER_BLANK];
}

/**
 * What Herdr says of the browser's terminal kept in `console.browser`: none kept, live, ended (listed, its program
 * finished), or not listed (a terminal just started, or an inventory that came late: never taken for an end at once).
 */
export type BrowserState = "none" | "live" | "ended" | "unlisted";
export function browserState(list: readonly Record<string, unknown>[], kept: unknown): BrowserState {
  if (typeof kept !== "string" || kept === "") return "none";
  const one = list.find((terminal) => terminal.address === kept);
  return !one ? "unlisted" : one.state === "live" ? "live" : "ended";
}

/** One tick of the watch: an ended browser is forgotten at once, an unlisted one after BROWSER_MISSED_TICKS in a row. */
export function browserWatch(state: BrowserState, missed: number): { missed: number; drop: boolean } {
  if (state === "live" || state === "none") return { missed: 0, drop: false };
  if (state === "ended") return { missed: 0, drop: true };
  return missed + 1 >= BROWSER_MISSED_TICKS ? { missed: 0, drop: true } : { missed: missed + 1, drop: false };
}

/** The key of the browser drawn on that tty, in the output of `terminal-browser ls --all --json`: the console's own, never another terminal's. */
export function browserKey(listing: string, tty: string): string | undefined {
  if (!tty || tty === "??") return undefined;
  try {
    const browsers = (JSON.parse(listing) as { browsers?: unknown }).browsers;
    const found = (Array.isArray(browsers) ? browsers : []).find((one) => isRecord(one) && one.tty === `/dev/${tty}`) as { key?: unknown } | undefined;
    return typeof found?.key === "string" ? found.key : undefined;
  } catch {
    return undefined;
  }
}

/** The pages `browse.sh` asked for, one a line, oldest first. */
export function pagesAsked(text: string | null): string[] {
  return (text ?? "").split("\n").map((line) => line.trim()).filter(Boolean);
}

/** The browsers' terminals the shown layout holds, in its order. */
export function browsersInLayout(tree: unknown): string[] {
  const node = tree as { id?: unknown; content?: { terminal?: unknown }; children?: unknown[] } | null;
  if (!node || typeof node !== "object") return [];
  if (typeof node.id === "string" && node.id.startsWith("console-browser-term") && typeof node.content?.terminal === "string") return [node.content.terminal];
  return (node.children ?? []).flatMap((child) => browsersInLayout(child));
}

/** The browsers' terminals the console keeps (`console.browsers`), oldest first. */
function keptBrowsers(): string[] {
  const kept = shared("console.browsers");
  if (Array.isArray(kept)) return kept.filter((one): one is string => typeof one === "string" && one !== "");
  const only = shared("console.browser"); // a console that kept a single browser before it kept several
  return typeof only === "string" && only !== "" ? [only] : [];
}

/** The browser whose page was shown last (`console.browser`), if any. */
function currentBrowser(): string | undefined {
  const current = shared("console.browser");
  return typeof current === "string" && current !== "" ? current : undefined;
}

/** The gestures the side menu and the rail sent, the oldest first (a single one, from a copy of an older build). */
function commandsSent(): NavCommand[] {
  const sent = shared("console.command") as NavCommand[] | NavCommand | undefined;
  return Array.isArray(sent) ? sent : sent ? [sent] : [];
}
const lastCommand = (): number => commandsSent().at(-1)?.seq ?? 0;

/** The width of the servers' rail, as V4's. */
export const RAIL_WIDTH = 64;

/** One ticket that waits for the operator: forge says it waits for the human, or something keeps it from moving. */
export interface InboxItem {
  id: string;
  host: string | undefined;
  issueKey: string;
  title: string;
  /** What it waits for (`IssueSummary.waits`); none: it only has problems. */
  waits?: string;
  since?: string;
  problems: string[];
  /** Its status as forge says it, its sub-tasks counted, who works on it, and its sprint: each only when forge gives it. */
  phase?: string;
  subtasks?: SubtaskCounts;
  working?: Working[];
  sprint?: string;
}

/** "1/3 sous-tâches faites": the sub-tasks done over those not cancelled; nothing while forge counts none. */
export function subtasksDone(counts: SubtaskCounts | undefined): string {
  const total = counts ? counts.ready + counts.inDev + counts.done : 0;
  const done = counts ? counts.done : 0;
  return total > 0 ? `${done}/${total} sous-tâche${total > 1 ? "s" : ""} faite${done > 1 ? "s" : ""}` : "";
}

/** The order of the Inbox: what stops a ticket first, then what stops an agent, then what closes a ticket. */
/** The words of the priorities (T-134), 1 to 4; the numbers stay underneath, in the data and the protocol. 0 is "none". */
const PRIORITY_WORDS = ["aucune", "urgente", "haute", "normale", "basse"];
const priorityWord = (priority: number): string => PRIORITY_WORDS[priority] ?? String(priority);
const WAITS_ORDER = ["held", "answer", "question", "spec-approval", "split-approval", "launch", "review", "merge"];

/**
 * The Inbox, from the lists forge gives (one reading per server, nothing read ticket by ticket): the tickets that wait
 * for the human by forge's own rule (`waits`) and those a problem keeps from moving. The most blocking first, then
 * the order of the lists.
 */
export function inboxItems(issues: readonly IssueSummary[]): InboxItem[] {
  const rank = (item: InboxItem) => item.problems.length ? 0 : 1 + (WAITS_ORDER.includes(item.waits ?? "") ? WAITS_ORDER.indexOf(item.waits!) : WAITS_ORDER.length);
  return issues.filter((issue) => issue.waits || issue.problems?.length)
    .map((issue, index) => ({ index, item: { id: ticketId(issue.host, issue.key), host: issue.host, issueKey: issue.key, title: issue.title,
      ...(issue.waits ? { waits: issue.waits } : {}), ...(issue.waitingSince ? { since: issue.waitingSince } : {}), problems: (issue.problems ?? []).map((problem) => problem.text),
      ...(issue.phase ? { phase: issue.phase } : {}), ...(issue.subtasks ? { subtasks: issue.subtasks } : {}), ...(issue.working?.length ? { working: issue.working } : {}),
      ...(issue.sprint ? { sprint: issue.sprint.name } : {}) } as InboxItem }))
    .sort((a, b) => rank(a.item) - rank(b.item) || a.index - b.index).map(({ item }) => item);
}

/** What a ticket waits for, in the Inbox's words; a value of a newer forge is shown as it is. */
export function waitLabel(waits: string): { text: string; tone: "inc" | "dec" | "ok" } {
  const known: Record<string, { text: string; tone: "inc" | "dec" | "ok" }> = {
    held: { text: "Retenu : le test a échoué", tone: "inc" }, answer: { text: "Attend votre réponse", tone: "dec" },
    question: { text: "Questions de Pilot", tone: "dec" },
    "spec-approval": { text: "Spec à valider", tone: "dec" }, "split-approval": { text: "Découpage à valider", tone: "dec" }, launch: { text: "Prêt à lancer", tone: "dec" },
    review: { text: "À relire", tone: "ok" }, merge: { text: "PR à fusionner", tone: "ok" }, paused: { text: "En pause", tone: "dec" },
  };
  return Object.hasOwn(known, waits) ? known[waits]! : { text: waits, tone: "dec" };
}

/** Since when a ticket waits: minutes, hours, then days. */
export function sinceLine(at: string, now: number): string {
  const minutes = Math.floor((now - Date.parse(at)) / 60_000);
  if (!Number.isFinite(minutes)) return "";
  if (minutes < 1) return "à l’instant";
  if (minutes < 60) return `il y a ${minutes} min`;
  return minutes < 24 * 60 ? `il y a ${Math.floor(minutes / 60)} h` : `il y a ${Math.floor(minutes / (24 * 60))} j`;
}

/** Since when, short, as a line of the side menu says it: minutes, hours, then days. */
/** How long ago a reading was made, in words ("12 s", "3 min"). */
export function ageText(at: number, now: number): string {
  const seconds = Math.max(0, Math.floor((now - at) / 1000));
  if (seconds < 60) return `${seconds} s`;
  return seconds < 3600 ? `${Math.floor(seconds / 60)} min` : `${Math.floor(seconds / 3600)} h`;
}

export function shortSince(at: string, now: number): string {
  const minutes = Math.floor((now - Date.parse(at)) / 60_000);
  if (!Number.isFinite(minutes)) return "";
  if (minutes < 1) return "à l’instant";
  if (minutes < 60) return `${minutes} min`;
  return minutes < 24 * 60 ? `${Math.floor(minutes / 60)} h` : `${Math.floor(minutes / (24 * 60))} j`;
}

/**
 * Who has a ticket in hand, said first on its line: the human (red), an agent at work (yellow), a problem forge reports
 * while the work goes on (orange), or nobody yet (grey). Always words with the colour; read from what forge says
 * (awaits, problems, working, the Pilot's preparation, the status), never guessed.
 */
export type Situation = { tone: "human" | "working" | "problem" | "queued"; text: string; since?: string;
  /** A ticket held back: the tickets that hold it, each with its subject (its number alone when the list lacks it); the gesture goes to the first. */
  blockedBy?: { key: string; title?: string }[] };

const ASKED: Record<string, string> = {
  held: "test retenu", answer: "répondre", question: "questions du Pilote",
  "spec-approval": "valider la spec", "split-approval": "valider le découpage", launch: "lancer le ticket", review: "relire", merge: "fusionner la PR",
  paused: "en pause",
};
const PHASE: Record<string, string> = {
  todo: "À préparer", spec: "En préparation", dev: "Développement en file", qa: "Test en file",
  "human-review": "À relire", "pr-review": "PR à fusionner", done: "Terminé", cancelled: "Annulé",
};

/** An executor in the Plan's header (V4's `.dchip`): its badge, its name, what it holds and the colour of its dot. */
export interface PlanExecutor { badge: string; name: string; doing: string; tone: "working" | "human" | "problem" | "free" | "elsewhere" }

/**
 * The executors of the ticket's forge, each with what it holds now: a sub-task of this ticket, another ticket, or
 * nothing. From forge's team (its missions), never guessed: empty while the team is not read.
 */
export function planExecutors(team: readonly TeamMember[] | null | undefined, ticket: string): PlanExecutor[] {
  return (team ?? []).filter((member) => member.kind !== "control").map((member) => {
    const number = /^agent-executor-(\d+)$/.exec(member.name)?.[1];
    const mission = member.mission;
    const here = mission?.ticket === ticket;
    return { badge: number ? `E${number}` : "E", name: agentName(member.name),
      doing: !member.present ? "absent" : !mission ? "libre" : here ? mission.subtask || mission.kind : mission.ticket,
      tone: !member.present || (mission && (member.session === "lost" || member.session === "exited")) ? "problem" : !mission ? "free" : !here ? "elsewhere" : member.session === "blocked" ? "human" : "working" };
  });
}

/** A card of the Plan's line: the same small rectangle for a sub-task and for a step of "Valider" (V4's `.cd`). */
export const CARD_W = 241;
export const CARD_H = 290;
/** The width of a line's label, at the left of its cards (V4's `.lab`). */
export const LANE_W = 150;

/**
 * The line each sub-task is drawn on (V4's lanes): the one of the executor holding it now, in the order the executors
 * are met; forge names no executor for a sub-task not started or finished, which stays on the first line.
 */
export function laneOf(ticket: string, atWork: readonly { executor: string; ticketId: string }[]): number {
  const index = atWork.findIndex((one) => one.ticketId === ticket);
  return index < 0 ? 0 : index;
}

/** A group of the Plan's macro line (V4's `.mac`): the sub-tasks of one repository, in the plan's order. */
export interface MacroGroup { key: string; name: string; ids: string[] }

/**
 * The macro line's groups: one per repository, in the order they first appear. Forge names no phase; the repository is
 * what it gives to group sub-tasks, and those of one repository follow each other. Without any repository, one group.
 */
export function macroGroups(tickets: readonly PlanTicket[]): MacroGroup[] {
  const groups: MacroGroup[] = [];
  for (const ticket of tickets) {
    const key = ticket.repository ?? "";
    let group = groups.find((one) => one.key === key);
    if (!group) groups.push((group = { key, name: key.split("/").at(-1) || "Sous-tâches", ids: [] }));
    group.ids.push(ticket.id);
  }
  return groups;
}

/** The cards of the "Valider" column. Picked, one is kept in the page's `ticket` as `@rebase`, `@qa` or `@review`. */
export type ValidateCard = "rebase" | "qa" | "review";

/** The executor rebasing this ticket now, by its short name: forge's team says it, and nothing else about a rebase. */
export function rebaseHolder(team: readonly TeamMember[] | null | undefined, ticket: string): string | undefined {
  const member = (team ?? []).find((one) => one.kind !== "control" && one.present && one.mission?.kind === "rebase" && one.mission.ticket === ticket);
  return member ? agentName(member.name) : undefined;
}

/** The badge of an executor from its name, short or whole: E1 for exec-1 or agent-executor-1, E when it has no number. */
export function executorBadge(name: string | undefined): string {
  const number = /(\d+)$/.exec(name ?? "")?.[1];
  return number ? `E${number}` : "E";
}

/** An agent's short name: Pilote, exec-1… */
export function agentName(container: string): string {
  if (container === "agent-control") return "Pilote";
  const executor = /^agent-executor-(\d+)$/.exec(container);
  return executor ? `exec-${executor[1]}` : container;
}

/**
 * What holds a ticket back (T-76), from what the list already says (`dependsOn`, `retained`): the tickets it waits for that
 * are not satisfied, each with its subject taken from the tickets of the list (already cleaned by the engine: another ticket wrote it), or by its
 * number when the list lacks it (finished, cancelled). Empty when nothing holds it: it only waits for an executor.
 */
export function blockersOf(t: { host?: string; phase?: string; retained?: boolean; dependsOn?: readonly { key: string; satisfied: boolean }[] }, issues: readonly { key: string; host?: string; title: string }[] = []): { key: string; title?: string }[] {
  if (t.phase !== undefined && t.phase !== "dev") return [];
  const open = (t.dependsOn ?? []).filter((wait) => !wait.satisfied);
  if (t.retained !== true && open.length === 0) return [];
  return open.map((wait) => {
    const title = (issues.find((one) => one.key === wait.key && one.host === t.host)?.title ?? "").trim();
    return title ? { key: wait.key, title } : { key: wait.key };
  });
}

export function situationOf(t: { host?: string; waits?: string; waitingSince?: string; working?: readonly Working[]; problems?: readonly { text: string }[]; phase?: string; pilot?: { state: string; since: string; queued?: true; rank?: number }; retained?: boolean; dependsOn?: readonly { key: string; satisfied: boolean }[] }, issues?: readonly { key: string; host?: string; title: string }[]): Situation {
  if (t.waits === "paused") return { tone: "human", text: "En pause", ...(t.waitingSince ? { since: t.waitingSince } : {}) };
  if (t.waits) return { tone: "human", text: `À toi · ${ASKED[t.waits] ?? t.waits}`, ...(t.waitingSince ? { since: t.waitingSince } : {}) };
  if (t.problems?.length) return { tone: "problem", text: "Problème signalé" };
  const work = t.working?.[0];
  if (work) {
    const verb = work.kind === "qa" ? "teste" : work.kind === "recheck" ? "examine" : work.kind === "rebase" ? "rebase" : "développe";
    const more = (t.working?.length ?? 0) > 1 ? ` +${t.working!.length - 1}` : "";
    return { tone: "working", text: `${work.executor ? agentName(work.executor) : "Un exécuteur"} ${verb} ${work.subtask}${more}` };
  }
  if (t.pilot?.queued && t.pilot.rank !== undefined) return { tone: "queued", text: `Attend le Pilote · rang ${t.pilot.rank}`, since: t.pilot.since };
  if (t.pilot) return { tone: "working", text: t.pilot.state === "working" ? "Le Pilote prépare" : "Le Pilote attend", since: t.pilot.since };
  const blockedBy = blockersOf(t, issues);
  if (blockedBy.length) return { tone: "queued", blockedBy, text: `Bloqué par ${blockedBy.map((one) => one.title ? `${one.key} · ${one.title.length > 40 ? `${one.title.slice(0, 39)}…` : one.title}` : one.key).join(", ")}` };
  return { tone: "queued", text: (t.phase && PHASE[t.phase]) || "En attente" };
}

/** A ticket already started: in development, in test, or waiting for its review or its merge. */
export function started(t: { phase?: string; missionStage?: Stage; stage?: Stage }): boolean {
  const stage = t.missionStage ?? t.stage;
  return t.phase ? ["dev", "qa", "human-review", "pr-review"].includes(t.phase) : stage !== undefined && stage !== "prepare";
}

/** The line under the Inbox's name. */
export function inboxLine(count: number): string {
  return count === 0 ? "Rien à traiter" : count === 1 ? "1 élément à traiter" : `${count} éléments à traiter`;
}

/** The day a notification arrived, as the Inbox groups them: today, yesterday, the last seven days, then older; none when forge gave no time. */
export function dayGroup(at: string | undefined, now: number): string {
  const then = at ? new Date(at) : null;
  if (!then || !Number.isFinite(then.getTime())) return "Sans date";
  const midnight = (date: Date) => new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
  const days = Math.round((midnight(new Date(now)) - midnight(then)) / 86_400_000);
  return days <= 0 ? "Aujourd’hui" : days === 1 ? "Hier" : days < 7 ? "Cette semaine" : "Plus ancien";
}

/** When a notification arrived, in this computer's time: "14:32" today, else "mer. 9 déc. · 09:41" (the year when it is another one). */
export function receivedText(at: string, now: number): string {
  const then = new Date(at), today = new Date(now);
  if (!Number.isFinite(then.getTime())) return "";
  const hour = `${String(then.getHours()).padStart(2, "0")}:${String(then.getMinutes()).padStart(2, "0")}`;
  if (then.toDateString() === today.toDateString()) return hour;
  const DAYS = ["dim.", "lun.", "mar.", "mer.", "jeu.", "ven.", "sam."], MONTHS = ["janv.", "févr.", "mars", "avr.", "mai", "juin", "juil.", "août", "sept.", "oct.", "nov.", "déc."];
  return `${DAYS[then.getDay()]} ${then.getDate()} ${MONTHS[then.getMonth()]}${then.getFullYear() === today.getFullYear() ? "" : ` ${then.getFullYear()}`} · ${hour}`;
}

/** A wait is long from three days on: its time is then said in red. */
export function waitsLong(at: string, now: number): boolean {
  return now - Date.parse(at) >= 3 * 86_400_000;
}

/** The Inbox's notifications by the day they arrived, in the Inbox's own order inside each day; those without a time first. */
export function inboxDays<T extends { since?: string }>(items: readonly T[], now: number): { day: string; items: T[] }[] {
  const ORDER = ["Sans date", "Aujourd’hui", "Hier", "Cette semaine", "Plus ancien"];
  return ORDER.map((day) => ({ day, items: items.filter((item) => dayGroup(item.since, now) === day) })).filter((group) => group.items.length > 0);
}

/** Whether a server chosen on the rail (null: all of them) shows what belongs to this host. */
export function onServer(server: string | null | undefined, host: string | undefined): boolean {
  return server === null || server === undefined || (host ?? "") === server;
}

/** What tells a server from the others: forge's aliases all start with "forge-". */
export function serverName(host: string): string {
  return host.replace(/^forge-(?=.)/, "");
}

/** A circle of the rail: one per server. */
export interface RailEntry { key: string; label: string; glyph: string; on: boolean; state?: "ok" | "off"; badge: number }

/**
 * The servers, as V4's rail shows its machines: one per forge host, each with its state (it answered its last reading
 * or not) and how many tickets wait for the operator there. No entry for all of them: one server is always the one
 * shown, the first when none was chosen or when the one chosen is no longer offered.
 */
export function railModel(projects: readonly Pick<Project, "host">[] | null, chosen: string | null | undefined, up: (host: string) => boolean, waiting: readonly Pick<InboxItem, "host">[]): RailEntry[] {
  const hosts = [...new Set((projects ?? []).map((project) => project.host).filter(Boolean))];
  const shown = chosen !== null && chosen !== undefined && hosts.includes(chosen) ? chosen : hosts[0];
  return hosts.map((host) => ({ key: host, label: serverName(host), glyph: serverName(host).slice(0, 2).toLowerCase(), on: shown === host, state: up(host) ? "ok" as const : "off" as const,
    badge: waiting.filter((item) => (item.host ?? "") === host).length }));
}

/** The colours of the projects, as V4's: neon, to be told apart at a glance; one per project, in the order of the list. */
const PROJECT_COLORS = ["#39FF14", "#FF2E97", "#B14CFF", "#FFE600", "#00E5FF"] as const;
export function projectColor(index: number): `#${string}` {
  return PROJECT_COLORS[((index % PROJECT_COLORS.length) + PROJECT_COLORS.length) % PROJECT_COLORS.length]!;
}

/** A colour with its pale inside, as V4's tiles: the colour over the dark of the cards. */
export function tintOf(color: string): `#${string}` {
  const n = parseInt(color.slice(1), 16);
  const mix = (c: number, dark: number) => Math.round(c * 0.24 + dark * 0.76).toString(16).padStart(2, "0");
  return `#${mix((n >> 16) & 255, 0x1C)}${mix((n >> 8) & 255, 0x20)}${mix(n & 255, 0x29)}`;
}

/** A picto of the side menu (V4's, drawn in strokes), in the colour given. */
type Picto = "pilot" | "inbox" | "issues" | "devs" | "projects" | "settings" | "models" | "follow" | "brief" | "notebook" | "pin";
function icon(name: Picto, color: `#${string}`, size = 17): NativeElement {
  return svg(`mods/console/icons/${name}.svg`).w(size).h(size).flex_none().text_color(color);
}

/**
 * The console's layout: the side menu, then the tab strip above the page area. The page area is a stack: the console's
 * page, and Pilot's live terminal once known (a layout terminal block: a mod cannot draw a terminal in its own view).
 * Each copy keeps its mod and props across a change of the tree, so the page keeps its state (same ticket, same drafts).
 */
export function consoleLayout(engine: string, pilot: string | undefined, active: ConsoleTab, mode: PilotMode = "terminal", fallback = false, host?: string, browsers: readonly string[] = [], current?: string, noteRow: boolean = pilotNoteRow(host)): Record<string, unknown> {
  const block = (id: string, part: Exclude<Part, undefined>, size?: number, more: Record<string, unknown> = {}) =>
    ({ id, type: "block", ...(size ? { size: { px: size } } : {}), content: { mod: "console", props: { engine, part, ...more } } });
  // Chat is a conversation drawn by the console, without the terminal; when the conversation cannot be read
  // (`fallback`), the terminal comes back with the prompt under it. Terminal: the terminal alone.
  const drawing = chatDrawing(mode, !fallback);
  const chat = drawing === "conversation";
  // The console is drawn dark: its theme is set here, never left to settings.json (a light system gives paper,
  // whose dark text a Markdown view would draw on the console's dark cards).
  return {
    id: "root", type: "row", theme: CONSOLE_THEME, background: "#0F1115", resizable: false, terminal_padding: [8, 8], children: [
      block("console-rail", "rail", RAIL_WIDTH),
      block("console-nav", "nav", 248),
      { id: "console-main", type: "column", resizable: false, children: [
        block("console-tabs", "tabs", 44),
        { id: "console-page", type: "stack", active: active === "browser" && current && browsers.includes(current) ? `console-browser-${current}` : pilot && active === "pilot" ? "console-pilot" : "console-content", children: [
          block("console-content", "page"),
          // Pilot's page, drawn like the others (as V4's Pilot page): a head block (the page header, "Pilote"), then the
          // terminal in a card. A terminal block has no pane frame (that is for tab blocks): the layout's own paint
          // (background, border, radius, padding) draws the card around it, at the page's margins.
          ...(pilot ? [{ id: "console-pilot", type: "column", background: "#0F1115", resizable: false, children: [
            // One more row under the header while the page says something of the Pilot's restart (T-167: `console.pilotNote`).
            block("console-pilot-head", "pilot-head", 72 + (noteRow ? PILOT_NOTE_ROW : 0)),
            { id: "console-pilot-frame", type: "column", padding: [10, 24], resizable: false, children: [
              { id: "console-pilot-card", type: "column", background: "#1C2029", border: { width: 1, color: "#262A33" }, radius: 12, padding: 8, resizable: false, children: [
                // One copy per host (`host` in its props): a draft, its sending and its error never cross projects.
                chat ? block("console-pilot-chat", "pilot-chat", undefined, { terminal: pilot, host: host ?? "" }) : { id: "console-pilot-term", type: "block", min: 180, content: { terminal: pilot } },
              ] },
            ] },
            // Chat without its conversation: the console's prompt under the terminal; what is sent is typed into Pilot's terminal.
            ...(drawing === "terminal-and-prompt" ? [block("console-pilot-composer", "pilot-composer", 150, { host: host ?? "" })] : []),
          ] }] : []),
          // A page per browser: a terminal of this machine that runs terminal-browser (it draws its own tabs and address
          // bar), framed as Pilot's terminal. All kept in the tree across Pilot's changes: each browser keeps its pages.
          ...browsers.map((browser) => ({ id: `console-browser-${browser}`, type: "column", background: "#0F1115", padding: [10, 24], resizable: false, children: [
            { id: `console-browser-card-${browser}`, type: "column", background: "#1C2029", border: { width: 1, color: "#262A33" }, radius: 12, padding: 8, resizable: false, children: [
              { id: `console-browser-term-${browser}`, type: "block", min: 180, content: { terminal: browser } },
            ] },
          ] })),
        ] },
      ] },
    ],
  };
}

function holds(tree: unknown, id: string): boolean {
  const one = tree as { id?: unknown; children?: unknown[] } | null;
  return !!one && typeof one === "object" && (one.id === id || (one.children ?? []).some((child) => holds(child, id)));
}

/** The mode the shown layout's Pilot page is drawn for: Chat when it holds the conversation or the composer. */
export function modeInLayout(tree: unknown): PilotMode {
  return holds(tree, "console-pilot-chat") || holds(tree, "console-pilot-composer") ? "chat" : "terminal";
}

/** The host the shown layout's Chat copy belongs to ("" for none). */
export function hostInLayout(tree: unknown): string {
  const find = (node: unknown): string | undefined => {
    const one = node as { id?: unknown; content?: { props?: { host?: unknown } }; children?: unknown[] } | null;
    if (!one || typeof one !== "object") return undefined;
    if ((one.id === "console-pilot-chat" || one.id === "console-pilot-composer") && typeof one.content?.props?.host === "string") return one.content.props.host;
    for (const child of one.children ?? []) {
      const found = find(child);
      if (found !== undefined) return found;
    }
    return undefined;
  };
  return find(tree) ?? "";
}

/** The shown layout's Chat is the fallback (terminal and prompt) because the conversation cannot be read. */
export function fallbackInLayout(tree: unknown): boolean {
  return holds(tree, "console-pilot-composer");
}

/**
 * How many 3 s ticks until the next reading of Pilot's conversation: at once while it changes or Pilot works, then
 * twice as long each quiet reading, up to 24 s.
 */
export function nextPollTicks(current: number, changed: boolean, session: string): number {
  return changed || session === "working" ? 1 : Math.min(8, current * 2);
}

/** The state of Pilot's session in words, above the prompt; `terminal`: a link to Terminal mode goes with it. */
export function sessionLine(session: string | undefined): { text: string; terminal: boolean } {
  if (session === "working") return { text: "Pilote réfléchit…", terminal: false };
  if (session === "blocked") return { text: "Le Pilote attend une réponse dans son terminal. Répondez-y avant d’envoyer le message.", terminal: true };
  if (session === "none" || session === "exited" || session === "lost") {
    return { text: "Pilote n’est pas démarré : ouvrez un ticket avec lui (« + », Un ticket à ouvrir).", terminal: false };
  }
  return { text: "", terminal: false };
}

/**
 * How Pilot's page draws a mode: Chat is the conversation while it can be read (any failed reading, the host's forge
 * without the command included, brings back the terminal with the prompt under it); Terminal is the terminal alone.
 */
export function chatDrawing(mode: PilotMode, readable: boolean): "conversation" | "terminal-and-prompt" | "terminal" {
  return mode === "terminal" ? "terminal" : readable ? "conversation" : "terminal-and-prompt";
}

/** The line above the messages when forge left older history out of its reading (`truncated`). */
export function historyNote(truncated: boolean | undefined): string {
  return truncated ? "L’historique plus ancien n’est pas affiché." : "";
}

/**
 * What the chat's card shows: the messages (with the history note: a cut reading may hold none), a quiet empty state
 * once read and empty, the wait for an answer in Pilot's terminal (`blocked` without a verified history: no invitation
 * to write), or the reading under way.
 */
export function chatState(read: boolean, count: number, truncated = false, session?: string): "messages" | "empty" | "blocked" | "loading" {
  if (count > 0 || (read && truncated)) return "messages";
  return !read ? "loading" : session === "blocked" ? "blocked" : "empty";
}

/**
 * The refusals of `pilot.send` that speak of the session, not of the text: the conversation is read again after them
 * (another conversation verified by forge, or a condition forge could not take: the reading names the current one).
 */
export function isSessionRefusal(code: string): boolean {
  return code === "pilot_session_absent" || code === "pilot_session_blocked" || code === "pilot_session_unavailable"
    || code === "pilot_conversation_changed" || code === "pilot_conversation_invalid";
}

/** The line over the terminal when Chat falls back to it: a session forge cannot verify, else a conversation that does not read. */
export function fallbackLine(code: string | undefined): string {
  return code === "pilot_session_unverified"
    ? "La session du Pilote ne peut pas être vérifiée : rien n’est envoyé d’ici. Voici son terminal."
    : "La conversation de Pilote ne se lit pas encore sur cet hôte : voici son terminal.";
}

/** One message of Pilot's conversation, as the engine gives it; `pending`: sent from here, not read back yet. */
export interface ChatMessage {
  who: "human" | "pilot" | "forge";
  at: string;
  text: string;
  pending?: true;
}

/**
 * A message sent from here, not read back yet: its text, and the conversation's last message when it was sent (the
 * tail marker; null for an empty conversation). No clock and no count: the reading holds at most 100 messages, so the
 * count stops growing; the host's clock and this machine's differ.
 */
export interface PendingSend {
  text: string;
  marker: { who: string; at: string; text: string } | null;
  /** When it was sent, by this machine's clock: only to give up after a generous delay. */
  sentAt: number;
  /** The host and the conversation it was sent to: shown pending only in that conversation. */
  host?: string;
  conversation?: string | null;
  /** `pilot.send` was called for it. Before that, a reading says nothing of it: never « unconfirmed » yet. */
  onWay?: true;
}

/**
 * Whether a text read back is the text the screen sent: exactly, `print("a b")` and `print("a  b")` are two texts.
 * The screen sends a field without its leading and trailing blanks (`sentText`), and nothing on the way changes it:
 * forge refuses a Pilot message with a control character such as \r (workstation/src/commands/pilot/open.ts, `printableText`),
 * hands it to hc as one argument (host/src/services/sessions/hc-session.ts, `typeNotice`), and reads the transcript's text as written
 * (containers/control/src/pilot-transcript.ts, `visible`, cut only past 4096 characters, which forge refuses to send); an answer loses
 * only its final line endings (host/src/commands/team/, `answer`), which a trimmed text does not have.
 */
export function sameText(sent: string, read: string): boolean {
  return sent === read;
}

/** What a field sends: its value without leading and trailing blanks, as every prompt of the screen sends it. */
/** `after` is `before` with one new line put in somewhere: what a multi-line field does on Enter. */
export function newLineAdded(before: string, after: string): boolean {
  if (after.length !== before.length + 1) return false;
  let i = 0;
  while (i < before.length && before[i] === after[i]) i++;
  return after[i] === "\n" && after.slice(i + 1) === before.slice(i);
}

export function sentText(value: string): string {
  return value.trim();
}

/** A text shown verbatim in a markdown view, to read and select (copy): a code block whose fence the text cannot close. */
export function fenced(text: string): string {
  const longest = Math.max(2, ...[...text.matchAll(/`+/g)].map((run) => run[0].length));
  const fence = "`".repeat(longest + 1);
  return `${fence}\n${text}\n${fence}`;
}

// The reading of a reply as blocks and the sizes of a table's columns are adapted from Flockbook's Herdr App mod
// (github.com/minchenlee/flockbook: herdr-app/mods/flockbook/blocks.js, mdblocks.js and estimate.js), under its
// licence, kept here as it asks:
//
// MIT License
//
// Copyright (c) 2026 Minchen Lee
//
// Permission is hereby granted, free of charge, to any person obtaining a copy
// of this software and associated documentation files (the "Software"), to deal
// in the Software without restriction, including without limitation the rights
// to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
// copies of the Software, and to permit persons to whom the Software is
// furnished to do so, subject to the following conditions:
//
// The above copyright notice and this permission notice shall be included in all
// copies or substantial portions of the Software.
//
// THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
// IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
// FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
// AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
// LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
// OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
// SOFTWARE.
//
// Why: the markdown view draws code and tables square and takes no style, so the chat draws those two itself and
// leaves the rest to the markdown view.

/** One block of a reply: prose for the markdown view, a code fence, or a table. */
export type ReplyBlock =
  | { kind: "prose"; text: string }
  | { kind: "code"; lang: string; text: string }
  | { kind: "table"; head: string[]; align: ("left" | "center" | "right")[]; rows: string[][] };

// A fence is indented three spaces at most: deeper, the line is text (of a code block, or indented code).
const FENCE_OPEN = /^ {0,3}(`{3,}|~{3,})\s*([^`\s]*)[^`]*$/;
const TILDE_OPEN = /^ {0,3}(~{3,})\s*(\S*).*$/;
const FENCE_CLOSE = /^ {0,3}(`{3,}|~{3,})\s*$/;
const TABLE_RULE = /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/;
/** A link reference definition, "[doc]: https://…": kept with every prose block of a reply cut in blocks. */
const DEFINITION = /^ {0,3}\[[^\]]+\]:\s*\S/;

/**
 * A table row as its cells, the outer pipes optional. A pipe stays in its cell when escaped, and inside a code span
 * (a run of backticks closed by a run as long); an escaped backtick opens no span.
 */
export function tableCells(line: string): string[] {
  let text = line.trim();
  if (text.startsWith("|")) text = text.slice(1);
  if (text.endsWith("|") && !text.endsWith("\\|")) text = text.slice(0, -1);
  const cells: string[] = [];
  let cell = "";
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!;
    if (c === "\\" && text[i + 1] === "|") { cell += "|"; i++; continue; }
    if (c === "\\" && text[i + 1] === "`") { cell += "\\`"; i++; continue; }
    if (c === "`") {
      let run = 1;
      while (text[i + run] === "`") run++;
      // The span's end: the next run of exactly as many backticks; none: the run is text.
      let end = -1;
      for (let j = i + run; j < text.length; j++) {
        if (text[j] !== "`") continue;
        let other = 1;
        while (text[j + other] === "`") other++;
        if (other === run) { end = j + other; break; }
        j += other - 1;
      }
      const upTo = end < 0 ? i + run : end;
      // In a table a pipe is escaped even in code: the cell's own view gets it bare, as a table's markdown shows it.
      cell += text.slice(i, upTo).replaceAll("\\|", "|");
      i = upTo - 1;
      continue;
    }
    if (c === "|") { cells.push(cell.trim()); cell = ""; continue; }
    cell += c;
  }
  cells.push(cell.trim());
  return cells;
}

/**
 * Whether a line can be a table's: it holds a pipe, is indented three spaces at most (deeper is indented code), and
 * starts no other block (a quote, a heading, a list item, a fence).
 */
function tableLine(line: string): boolean {
  return line.includes("|") && !/^( {4}|\t)/.test(line) && !/^ {0,3}(>|#{1,6}(\s|$)|[-*+]\s|\d{1,9}[.)]\s)/.test(line) && !FENCE_OPEN.test(line) && !TILDE_OPEN.test(line);
}

/**
 * Whether a table starts at a line: it holds a pipe, and the line under it is a rule with as many cells (a rule of
 * one cell needs its pipe: "---" alone under a line underlines a heading).
 */
function tableStarts(lines: readonly string[], i: number): boolean {
  const head = lines[i]!;
  const rule = lines[i + 1];
  if (!tableLine(head) || rule === undefined || !tableLine(rule)) return false;
  if (!head.includes("|") || rule === undefined || !TABLE_RULE.test(rule) || !rule.includes("|")) return false;
  return tableCells(head).length === tableCells(rule).length;
}

/**
 * A reply split into the blocks the chat draws, in order. A fence is closed by the same character, at least as long,
 * alone on its line; one left open runs to the end (Pilot is still writing it). A table (`tableStarts`) runs to the
 * first line that is not a table's (`tableLine`: a blank line, a quote, a fence, prose without a pipe). Prose of blank lines only is left out. In a reply of several blocks
 * each prose block gets the link definitions of the others, which its own markdown view could not see (those written
 * on one line at the start of a paragraph: a definition spread over two lines stays where it is, and its link plain).
 */
export function splitBlocks(text: string): ReplyBlock[] {
  const lines = text.split("\n");
  const blocks: ReplyBlock[] = [];
  let prose: string[] = [];
  const flush = () => { if (prose.join("\n").trim()) blocks.push({ kind: "prose", text: prose.join("\n") }); prose = []; };
  for (let i = 0; i < lines.length; i++) {
    const open = FENCE_OPEN.exec(lines[i]!) ?? TILDE_OPEN.exec(lines[i]!);
    if (open) {
      flush();
      const fence = open[1]!;
      const closes = (line: string) => { const m = FENCE_CLOSE.exec(line); return !!m && m[1]![0] === fence[0] && m[1]!.length >= fence.length; };
      const body: string[] = [];
      for (i++; i < lines.length && !closes(lines[i]!); i++) body.push(lines[i]!);
      blocks.push({ kind: "code", lang: open[2] ?? "", text: body.join("\n") });
      continue;
    }
    if (tableStarts(lines, i)) {
      flush();
      const head = tableCells(lines[i]!);
      const align = tableCells(lines[i + 1]!).map((rule) => rule.startsWith(":") && rule.endsWith(":") ? "center" as const : rule.endsWith(":") ? "right" as const : "left" as const);
      const rows: string[][] = [];
      for (i += 2; i < lines.length && tableLine(lines[i]!); i++) rows.push(tableCells(lines[i]!));
      i--;
      blocks.push({ kind: "table", head, align, rows });
      continue;
    }
    prose.push(lines[i]!);
  }
  flush();
  const proses = blocks.filter((block) => block.kind === "prose");
  if (blocks.length > 1 && proses.length > 1) {
    // A definition opens a paragraph (a line after a blank one, or after another definition): elsewhere the same
    // words are text. The first definition of a name wins in markdown: those of the blocks before go above the
    // block's text, those of the blocks after under it, as the whole reply reads them.
    // A name goes to the other blocks only when one line of the whole reply may define it (the label alone counts:
    // its address can be on the next line). With more, which one markdown keeps is not settled here: the link stays
    // plain rather than wrong, and when those lines are in two blocks they are made plain text in their own too.
    // A name as markdown compares them (case, runs of blanks), wherever a line may define it: in a quote or a list too.
    const label = (line: string) => /^[\s>*+\-\d.)]*\[([^\]]+)\]:/.exec(line)?.[1]?.trim().replace(/\s+/g, " ").toLowerCase();
    const lines = new Map<string, number>();
    const spread = new Map<string, number>();
    for (const block of proses) {
      const names = block.text.split("\n").map(label).filter((name) => name !== undefined);
      for (const name of names) lines.set(name, (lines.get(name) ?? 0) + 1);
      for (const name of new Set(names)) spread.set(name, (spread.get(name) ?? 0) + 1);
    }
    const definitions = proses.map((block) => block.text.split("\n").filter((line, at, all) => {
      if (!DEFINITION.test(line) || lines.get(label(line)!) !== 1) return false;
      let above = at - 1;
      while (above >= 0 && DEFINITION.test(all[above]!)) above--;
      return above < 0 || all[above]!.trim() === "";
    }));
    // A definition stops being one when its opening bracket, the first of the line, is escaped: the others are its text.
    const undefine = (line: string) => { const at = line.indexOf("["); return at < 0 ? line : `${line.slice(0, at)}\\${line.slice(at)}`; };
    for (const block of proses) {
      block.text = block.text.split("\n").map((line) => { const name = label(line); return name !== undefined && (spread.get(name) ?? 0) > 1 ? undefine(line) : line; }).join("\n");
    }
    const texts = proses.map((block) => block.text);
    proses.forEach((block, at) => {
      const before = definitions.slice(0, at).flat();
      const after = definitions.slice(at + 1).flat();
      block.text = [before.join("\n"), texts[at]!, after.join("\n")].filter((part) => part !== "").join("\n\n");
    });
  }
  return blocks;
}

/**
 * A code block as one markdown paragraph, so that a drag selects across its lines: every ASCII punctuation escaped
 * (text, never markup), leading blanks as no-break spaces (markdown drops them), a tab as four, an empty line as one
 * no-break space (else the paragraph ends), the lines joined by hard breaks.
 */
export function codeMarkdown(text: string): string {
  return text.split("\n").map((raw) => {
    const line = raw.replace(/\r$/, "");
    if (line === "") return " ";
    let out = "";
    let lead = true;
    for (const c of line) {
      if (c === " " || c === "\t") { out += (lead ? " " : " ").repeat(c === "\t" ? 4 : 1); continue; }
      lead = false;
      out += /[!-/:-@[-`{-~]/.test(c) ? `\\${c}` : c;
    }
    return out;
  }).join("\\\n");
}

/** A guess of one line's width in px at a font size, markdown marks left out: a wide (CJK) character counts a full size. */
export function textWidth(text: string, size: number): number {
  let width = 0;
  for (const char of text.replace(/\*\*|__|`/g, "")) {
    const c = char.codePointAt(0)!;
    const wide = c >= 0x1100 && (c <= 0x115f || (c >= 0x2e80 && c <= 0xa4cf) || (c >= 0xac00 && c <= 0xd7a3) || (c >= 0xf900 && c <= 0xfaff)
      || (c >= 0xfe30 && c <= 0xfe4f) || (c >= 0xff00 && c <= 0xff60) || (c >= 0xffe0 && c <= 0xffe6));
    width += wide ? size : size * 0.58;
  }
  return Math.ceil(width);
}

/** The text size of a table drawn in the chat, and the narrowest a column gets. */
const TABLE_TEXT = 13.5;
const MIN_COLUMN = 64;

/**
 * The widths of a table's columns for a frame `width` px wide (1 px of border each side), as an HTML table sizes
 * them: each column wants its longest cell on one line. When all fit, the room left is shared in proportion. When
 * not, the columns that fit an equal share keep their width, and the others get MIN_COLUMN each and split the rest in
 * proportion to what they want beyond it. The widths add up to the frame's inside, except for a table with more
 * columns than the frame holds at MIN_COLUMN each: every column gets MIN_COLUMN then, and the table is wider than its
 * frame (the chat scrolls it sideways). A markdown view in a flexible cell keeps its one-line width and spills out of
 * the table: hence fixed widths.
 */
export function columnWidths(width: number, rows: readonly (readonly string[])[], count: number): number[] {
  if (count <= 0) return [];
  const inner = width - 2;
  if (inner <= count * MIN_COLUMN) return Array.from({ length: count }, () => MIN_COLUMN);
  const want = Array.from({ length: count }, (_unused, c) => Math.max(MIN_COLUMN, ...rows.map((row) => textWidth(row[c] ?? "", TABLE_TEXT) + 28)));
  const total = want.reduce((a, b) => a + b, 0);
  let widths: number[];
  if (total <= inner) widths = want.map((w) => w + (inner - total) * w / total);
  else {
    // Each column kept takes its equal share at most, so the share of those left never shrinks: it stays over MIN_COLUMN.
    const kept = new Set<number>();
    for (;;) {
      const room = inner - [...kept].reduce((a, c) => a + want[c]!, 0);
      const open = want.map((_w, c) => c).filter((c) => !kept.has(c));
      const fits = open.filter((c) => want[c]! <= room / open.length);
      if (!fits.length) {
        const beyond = open.reduce((a, c) => a + want[c]! - MIN_COLUMN, 0);
        const spare = room - open.length * MIN_COLUMN;
        widths = want.map((w, c) => kept.has(c) ? w : MIN_COLUMN + spare * (w - MIN_COLUMN) / beyond);
        break;
      }
      fits.forEach((c) => kept.add(c));
    }
  }
  const out = widths.map(Math.floor);
  out[count - 1]! += Math.max(0, inner - out.reduce((a, b) => a + b, 0));
  return out;
}

/**
 * The room a reply's text has in Pilot's bubble, for a thread `thread` px wide: the thread's padding (20 each side),
 * the avatar and its gap (46), 70 % of the rest for the bubble, less its padding and border (32). Before the first
 * layout the thread's width is unknown (0): a usual window's. Never wider than the bubble, whatever the window.
 */
export function replyWidth(thread: number): number {
  return Math.max(1, Math.floor(((thread > 0 ? thread : 900) - 86) * 0.7) - 32);
}

/** One message's own mark: its time and a digest of its text (a message of the journal is written once, and never changes). */
export function messageKey(message: { at: string; text: string }): string {
  let digest = 5381;
  let other = 2166136261;
  for (let i = 0; i < message.text.length; i++) {
    digest = (digest * 33 + message.text.charCodeAt(i)) >>> 0;
    other = Math.imul(other ^ message.text.charCodeAt(i), 16777619) >>> 0;
  }
  return `${message.at || "pending"}#${digest.toString(36)}${other.toString(36)}`;
}

/**
 * A key for each message that stays the same while the message is in the reading: its time and a digest of its text,
 * then its rank among the messages alike. The place in the reading moves when the window of 100 messages drops its
 * oldest, and so would a rank among the messages of one time.
 */
export function messageKeys(messages: readonly { at: string; text: string }[]): string[] {
  const seen = new Map<string, number>();
  return messages.map((message) => {
    const key = messageKey(message);
    const rank = seen.get(key) ?? 0;
    seen.set(key, rank + 1);
    return rank ? `${key}#${rank}` : key;
  });
}

/** How long a sent message may stay pending before the screen says it could not be confirmed. */
const PENDING_LIMIT = 3 * 60_000;

/**
 * The conversation with what the operator sent from here. A pending message is resolved by an operator message with
 * its text after the tail marker it was sent behind (anywhere once that marker has left the window); it is dropped,
 * said unconfirmed, once Pilot has answered after the marker without the text coming back, or after a generous delay.
 * Never shown twice.
 */
export function resolvePending(messages: readonly ChatMessage[], pending: readonly PendingSend[], now: number):
  { shown: ChatMessage[]; pending: PendingSend[]; unconfirmed: string[] } {
  const used = new Set<number>();
  const left: PendingSend[] = [];
  const unconfirmed: string[] = [];
  for (const one of pending) {
    // Shown at once, at the gesture, before forge was asked: the reading cannot say anything of it yet.
    if (!one.onWay) { left.push(one); continue; }
    const at = one.marker ? messages.findLastIndex((message) => message.who === one.marker!.who && message.at === one.marker!.at && message.text === one.marker!.text) : -1;
    const from = at; // -1: an empty conversation at the send, or the marker has left the window: any message counts
    const found = messages.findIndex((message, index) => index > from && !used.has(index) && message.who === "human" && sameText(message.text, one.text));
    if (found >= 0) used.add(found);
    else if ((at >= 0 || !one.marker) && messages.some((message, index) => index > from && message.who === "pilot")) unconfirmed.push(one.text);
    else if (now - one.sentAt > PENDING_LIMIT) unconfirmed.push(one.text);
    else left.push(one);
  }
  return { shown: [...messages, ...left.map((one) => ({ who: "human" as const, at: "", text: one.text, pending: true as const }))], pending: left, unconfirmed };
}

/** A silence this long between two messages gets a time separator, as a change of day does. */
const SEPARATOR_GAP = 30 * 60_000;
const MONTHS = ["janv.", "févr.", "mars", "avr.", "mai", "juin", "juil.", "août", "sept.", "oct.", "nov.", "déc."];

/**
 * The time separator above a message of the chat, "" for none: before the first message, at a change of day, and after
 * a silence of SEPARATOR_GAP. Today: "15:05"; yesterday: "Hier · 09:12"; before: "2 nov. · 18:30" (the year added when
 * it is another one). By this machine's clock, as the hours of the chat. A message without a readable time gets none.
 */
export function timeSeparator(previous: string | undefined, at: string, now: number): string {
  const time = Date.parse(at);
  if (!Number.isFinite(time)) return "";
  const day = (ms: number) => { const d = new Date(ms); return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime(); };
  const before = previous === undefined ? NaN : Date.parse(previous);
  if (Number.isFinite(before) && day(before) === day(time) && time - before < SEPARATOR_GAP) return "";
  const date = new Date(time);
  const days = Math.round((day(now) - day(time)) / 86_400_000);
  if (days === 0) return hour(at);
  if (days === 1) return `Hier · ${hour(at)}`;
  const year = date.getFullYear() === new Date(now).getFullYear() ? "" : ` ${date.getFullYear()}`;
  return `${date.getDate()} ${MONTHS[date.getMonth()]}${year} · ${hour(at)}`;
}

/** An absence this long, with messages of Pilot at the return, gets the line that says what is new. */
export const AWAY_MS = 5 * 60_000;

/**
 * What the operator last saw of a conversation: its last message then (`key`, and its time by the host's clock; both
 * "" for a conversation seen empty), and when they were last there (this machine's clock).
 */
export interface Seen { at: string; key: string; when: number }

/**
 * A return to the chat, settled once: the first message that came while the operator was away (`first`, its
 * `messageKey`), how many of Pilot's came, and how long the absence was. `thread` names the conversation it is about.
 * Kept as it was at the return: a message that comes later, or one that leaves the reading, changes neither.
 */
export interface Back { thread: string; first: string; count: number; away: number }

/**
 * What a return to the chat shows, null for nothing: the operator was away AWAY_MS at least (by this machine's clock)
 * and Pilot wrote after the last message they saw. That message is found by its mark; once it has left the reading,
 * by the messages' own times (never against this machine's clock: the host's is another one), and only in a reading
 * that holds the whole journal: none is shown when what came may have been cut.
 */
export function backFrom(seen: Seen | undefined, messages: readonly ChatMessage[], now: number, truncated = false): Omit<Back, "thread"> | null {
  if (!seen || now - seen.when < AWAY_MS) return null;
  const read = messages.filter((message) => !message.pending);
  const last = seen.key ? read.findLastIndex((message) => messageKey(message) === seen.key) : -1;
  // The message seen is not in a reading that was cut: what came before the cut is unknown, and no count would be true.
  if (last < 0 && truncated) return null;
  const came = last >= 0 ? read.slice(last + 1) : seen.at ? read.filter((message) => Date.parse(message.at) > Date.parse(seen.at)) : read;
  const count = came.filter((message) => message.who === "pilot").length;
  return count > 0 ? { first: messageKey(came[0]!), count, away: now - seen.when } : null;
}

/** The line of a return: how many messages of Pilot came, and how long the operator was away ("47 min", "2 h", "3 jours"). */
export function backText(back: Pick<Back, "count" | "away">): string {
  const minutes = Math.max(1, Math.round(back.away / 60_000));
  const hours = Math.round(minutes / 60);
  const days = Math.round(hours / 24);
  const away = minutes < 60 ? `${minutes}\u00a0min` : hours < 24 ? `${hours}\u00a0h` : `${days}\u00a0jour${days > 1 ? "s" : ""}`;
  return `${back.count} ${back.count > 1 ? "nouveaux messages" : "nouveau message"} de Pilote · ${away} d’absence`;
}

/** What Pilot did with a tool, as forge gives it: a kind, and the project file's path for a read or a write. */
export interface PilotAction { kind: "read" | "write" | "command" | "search" | "agent" | "web" | "other"; path?: string }

/** One action in words. The path, when there is one, is shown after them, as code. */
export function actionLabel(action: PilotAction): string {
  const path = action.path !== undefined;
  return { read: path ? "Lecture de" : "Lecture d’un fichier", write: path ? "Écriture dans" : "Écriture dans un fichier", command: "Commande", search: "Recherche",
    agent: "Appel à un sous-agent", web: "Consultation du Web", other: "Autre outil" }[action.kind] ?? "Autre outil";
}

/** An action's words after "Dernier appel —": its first letter alone goes to lower case ("consultation du Web"). */
export function lastCall(action: PilotAction): string {
  const label = actionLabel(action);
  return label.charAt(0).toLowerCase() + label.slice(1);
}

/** A number of actions of one kind: "2 lectures", "1 commande"; "3 actions" for the tools without a name. */
function counted(kind: PilotAction["kind"] | "any", count: number): string {
  const [one, many] = ({ read: ["lecture", "lectures"], write: ["écriture", "écritures"], command: ["commande", "commandes"], search: ["recherche", "recherches"],
    agent: ["appel à un sous-agent", "appels à un sous-agent"], web: ["consultation du Web", "consultations du Web"] } as Record<string, [string, string]>)[kind] ?? ["action", "actions"];
  return `${count}\u00A0${count > 1 ? many : one}`;
}

/**
 * The folded line of a group of actions: its kind when it has one only ("2 lectures"), else how many, with the reads
 * and the writes among them ("5 actions · 2 lectures · 1 écriture").
 */
export function actionsSummary(actions: readonly PilotAction[]): string {
  const first = actions[0]?.kind ?? "other";
  if (actions.every((action) => action.kind === first)) return counted(first, actions.length);
  const parts = [counted("any", actions.length)];
  for (const kind of ["read", "write"] as const) {
    const count = actions.filter((action) => action.kind === kind).length;
    if (count > 0) parts.push(counted(kind, count));
  }
  return parts.join(" · ");
}

/**
 * What Pilot is doing while its session works, from the actions after the last message: the last one known and how
 * many so far. Null when it is not working, or has called no tool since (the session's own line says it thinks).
 */
export function activity(session: string | undefined, messages: number, actions: readonly (readonly PilotAction[])[] | undefined): { last: PilotAction; count: number } | null {
  const group = session === "working" && messages > 0 ? actions?.[messages - 1] : undefined;
  return group && group.length > 0 ? { last: group.at(-1)!, count: group.length } : null;
}

/**
 * The groups of a reading, one per message, as the reading gives them; only a group it gives empty is taken from
 * those already shown (`before`, by message mark): forge keeps the most recent actions, and a line of the thread does
 * not go while the operator reads near it. Only for a message alone of its time and text in the reading: the mark of
 * one among several alike passes to another when the window of messages moves. A reading without actions (an older
 * host, a list forge refused) shows none and forgets those shown.
 */
export function mergeActions(before: ReadonlyMap<string, PilotAction[]>, messages: readonly { at: string; text: string }[], actions: PilotAction[][] | undefined): { groups: PilotAction[][] | undefined; kept: Map<string, PilotAction[]> } {
  const kept = new Map<string, PilotAction[]>();
  if (!actions) return { groups: undefined, kept };
  const alike = new Map<string, number>();
  for (const message of messages) alike.set(messageKey(message), (alike.get(messageKey(message)) ?? 0) + 1);
  const groups = messages.map((message, at) => {
    const key = messageKey(message);
    const now = actions[at] ?? [];
    if (alike.get(key) !== 1) return now;
    const group = now.length > 0 ? now : before.get(key) ?? [];
    if (group.length > 0) kept.set(key, group);
    return group;
  });
  return { groups, kept };
}

type ThreadEntry = { kind: "note" | "separator" | "new"; text: string } | { kind: "message"; message: ChatMessage; index: number }
  | { kind: "actions"; actions: readonly PilotAction[]; after: number };

/**
 * What the chat's thread holds, in order: the history note when the reading was cut, then each message, a time
 * separator before those that get one, and the line of a return before the first message that came while the operator
 * was away (none once that message has left the reading), and under a message what Pilot did with its tools after it.
 * One entry is one child of the thread: the thread scrolls to an entry by its place.
 */
export function threadEntries(messages: readonly ChatMessage[], truncated: boolean | undefined, now: number, back?: Pick<Back, "first" | "count" | "away"> | null,
  did?: { actions?: readonly (readonly PilotAction[])[]; session?: string; read: number }): ThreadEntry[] {
  // The actions that follow a message of the reading (`did.read` of them: the bubbles in wait after have none) are one
  // entry under it. Those after the last message while Pilot works are its activity, said near the prompt, not here.
  const live = did && activity(did.session, did.read, did.actions) ? did.read - 1 : -1;
  const entries: ThreadEntry[] = [];
  if (historyNote(truncated)) entries.push({ kind: "note", text: historyNote(truncated) });
  let previous: string | undefined;
  let placed = !back;
  messages.forEach((message, index) => {
    if (!message.pending) {
      if (!placed && messageKey(message) === back!.first) {
        entries.push({ kind: "new", text: backText(back!) });
        placed = true;
      }
      const text = timeSeparator(previous, message.at, now);
      if (text) entries.push({ kind: "separator", text });
      if (Number.isFinite(Date.parse(message.at))) previous = message.at;
    }
    entries.push({ kind: "message", message, index });
    const actions = did && index < did.read && index !== live ? did.actions?.[index] : undefined;
    if (actions && actions.length > 0) entries.push({ kind: "actions", actions, after: index });
  });
  return entries;
}

/** How far up from its end (px) the operator must be for the button to the end to show (and, by the wheel's estimate, for the chat to stop following). */
const AWAY_PX = 60;
/** By the handle's own position: the thread is at its end within this (its bottom margin and a rounding). */
const AT_END_PX = 20;

/**
 * How far a scroll area is from its end, from what its handle says (px as written in the screen), 0 at the end;
 * undefined when the handle says nothing: before the first frame (all zero), or a Herdr App whose handle has no position.
 */
export function distanceFromEnd(handle: object | null | undefined): number | undefined {
  // The position is in the handle of a recent Herdr App only, and not in the types this screen is checked against.
  const position = handle as { offset?: () => { y: number }; viewport_size?: () => { height: number }; content_size?: () => { height: number } } | null | undefined;
  if (typeof position?.offset !== "function" || typeof position.viewport_size !== "function" || typeof position.content_size !== "function") return undefined;
  const content = position.content_size().height;
  const viewport = position.viewport_size().height;
  if (!(content > 0) || !(viewport > 0)) return undefined;
  return Math.max(0, content - viewport - position.offset().y);
}

/** What says a conversation's end changed, whatever its length (a reading holds 100 messages at most): its last message. */
export function endMark(messages: readonly ChatMessage[]): string {
  const last = messages.at(-1);
  return last ? `${last.who}|${last.at}|${last.pending ? "pending" : ""}|${last.text.length}|${last.text.slice(-40)}` : "";
}

/** How far a thread can be scrolled at all: its content beyond what shows. Undefined as `distanceFromEnd` is. */
function travel(handle: object | null | undefined): number | undefined {
  const position = handle as { viewport_size?: () => { height: number }; content_size?: () => { height: number } } | null | undefined;
  if (typeof position?.viewport_size !== "function" || typeof position.content_size !== "function") return undefined;
  const content = position.content_size().height, viewport = position.viewport_size().height;
  return content > 0 && viewport > 0 ? Math.max(0, content - viewport) : undefined;
}

/**
 * How far the operator is from the chat's end after a wheel event: a wheel up adds, a wheel down takes away, never
 * under 0. Counted from where the handle says the thread was (`distanceFromEnd`); without it, from the last count,
 * a guess that runs ahead past the top of the thread, which the button to the last message sets right.
 */
export function scrolledAway(away: number, deltaY: number): number {
  return Math.max(0, away + deltaY);
}

/**
 * Whether a thread that loses height (the field under it grew by a line) is brought back to its end: only when it
 * was there at the last drawing, before this layout. `away` is how far it then was from its end, so a change of the
 * content's own height in the same layout does not count, and an operator gone up in the history is left there.
 */
export function wasAtEnd(away: number, before: number, after: number): boolean {
  return after < before && away <= AT_END_PX;
}

/** "à l’instant", "il y a 2 min", else the hour. */
export function relativeTime(at: string, now: number): string {
  const minutes = Math.floor((now - Date.parse(at)) / 60_000);
  if (!Number.isFinite(minutes)) return "";
  if (minutes < 1) return "à l’instant";
  if (minutes < 60) return `il y a ${minutes} min`;
  return hour(at);
}

/**
 * What the "+" menu of Pilot's composer offers today: the tickets to hand to Pilot (those not handed yet), each one
 * through the engine's `missions.create`. A brief and a new conversation have no engine action yet: not offered.
 */
export function pilotMenu(issues: readonly Pick<IssueSummary, "key" | "title" | "missionStage">[], opened: ReadonlySet<string> = new Set()): { key: string; title: string }[] {
  // `opened`: keys a reading showed handed to Pilot since the list was read.
  return issues.filter((issue) => issue.missionStage === undefined && !opened.has(issue.key)).map(({ key, title }) => ({ key, title }));
}

/** The tickets a new conversation can start on: every ticket of the project, handed to Pilot already or not. */
export function freshTickets(issues: readonly Pick<IssueSummary, "key" | "title">[]): { key: string; title: string }[] {
  return issues.map(({ key, title }) => ({ key, title }));
}

/** Whether the mission an answer action returned holds that answer: the request or question is no longer open. */
export function answerRecorded(detail: Pick<MissionDetail, "development" | "questions">, action: string, payload: unknown): boolean {
  const asked = payload as { requestId?: string; questionId?: string };
  if (action === "requests.answer") return detail.development?.requests.find((request) => request.id === asked.requestId)?.answer !== undefined;
  if (action === "questions.reply" || action === "questions.validate") return detail.questions.find((question) => question.id === asked.questionId)?.answer !== undefined;
  return true;
}

/** A brief set name, as forge documents it: lower-case words and dashes, such as checkout-v2. */
export function isSetName(name: string): boolean {
  return /^[a-z][a-z0-9]*(-[a-z0-9]+)*$/.test(name);
}

/** A valid set name derived from a folder's name: lower case, other characters to dashes ("Design notes" → "design-notes"). */
export function setNameFrom(folder: string): string {
  const name = folder.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
  return isSetName(name) ? name : `brief-${name}`.replace(/-+$/, "") || "brief";
}

/**
 * What the screen says after a write forge did not confirm (`outcome_unknown`, or the screen stopped waiting): never a
 * refusal. The state is read again before another attempt is offered.
 */
export function unconfirmedLine(subject: "answer" | "opening" | "brief" | "message" | "retry"): string {
  if (subject === "message") return "Forge n’a pas confirmé l’envoi : la console relit la conversation avant tout nouvel envoi. Votre texte reste dans le champ.";
  if (subject === "retry") return "Forge n’a pas confirmé le nouvel essai : relisez le ticket avant d’en demander un autre.";
  if (subject === "brief") return "Forge n’a pas confirmé le dépôt. Vérifiez le jeu de briefs avant de réessayer.";
  if (subject === "opening") return "Forge n’a pas confirmé l’ouverture du ticket avec Pilote. Regardez sa conversation avant de le lui proposer de nouveau.";
  return "Forge n’a pas confirmé votre réponse : la console relit le ticket avant tout nouvel envoi. Votre texte reste dans le champ.";
}

/**
 * What a brief deposit's reply means: the set, not confirmed (`outcome_unknown`), a set name to give (the engine's
 * `invalid_brief_set_name`), or a refusal. A deposit whose notice to Pilot forge could not confirm (`pilotNotified:
 * false`) is still a deposit, with a line asking the operator to tell Pilot.
 */
export function briefOutcome(reply: Reply<"briefs.push">): { kind: "done" | "unknown" | "naming" | "refused"; text: string; notice?: string } {
  if ("data" in reply) {
    const text = `Jeu de briefs « ${reply.data.set} » déposé sur ${reply.data.host}.`;
    return reply.data.pilotNotified === false ? { kind: "done", text, notice: "Prévenez le Pilote du changement dans son terminal." } : { kind: "done", text };
  }
  if (gestureOutcome(reply) === "unknown") return { kind: "unknown", text: unconfirmedLine("brief") };
  if (reply.error.code === "invalid_brief_set_name") return { kind: "naming", text: reply.error.message };
  return { kind: "refused", text: `Refusé : ${reply.error.message}` };
}

/**
 * Whether a message may go to the engine's `pilot.send`, from a reading of `pilot.messages` of the selected host made
 * right before: only on forge's fresh `accepts: true`. Forge decides from the session's status (Pilot at rest after a
 * turn, `done`, takes one too); a plain shell after a restart (`lost`) or a dialog (`blocked`) has `accepts: false`.
 */
export function sendDecision(reply: Reply<"pilot.messages">, host?: string): { send: boolean; why: string } {
  if ("error" in reply && reply.error.code === "pilot_session_unverified") return { send: false, why: "La session du Pilote ne peut pas être vérifiée : rien n’est envoyé. Regardez son terminal en mode Terminal." };
  if ("error" in reply) return { send: false, why: "La conversation de Pilote ne se lit pas : rien n’est envoyé. Écrivez-lui en mode Terminal, où vous voyez ce que vous tapez." };
  const session = reply.data.session;
  const fresh = host === undefined || reply.data.host === host;
  if (fresh && reply.data.accepts === true) return { send: true, why: "" };
  if (session === "blocked") return { send: false, why: "Pilote attend une réponse dans son terminal (une question ou une confirmation) : répondez-y en mode Terminal, puis renvoyez." };
  if (!fresh || session === "idle" || session === "working" || session === "done") return { send: false, why: "Forge ne confirme pas que Pilote peut recevoir ce message : rien n’est envoyé. Réessayez, ou écrivez-lui en mode Terminal." };
  return { send: false, why: `Pilote n’est pas en ligne dans son terminal (session ${session}) : rien n’est envoyé. Ouvrez un ticket avec lui pour le démarrer.` };
}

/**
 * What a `pilot.send` reply means: sent; refused, in the engine's words (the text stays in the field); or not known
 * (`outcome_unknown`, or the screen stopped waiting): neither sent nor refused, the conversation is read again.
 */
export function pilotSendOutcome(reply: Reply<"pilot.send">): { kind: "sent" | "refused" | "unknown"; text: string; session?: true } {
  const outcome = gestureOutcome(reply);
  if (outcome === "done") return { kind: "sent", text: "" };
  if (outcome === "unknown") return { kind: "unknown", text: unconfirmedLine("message") };
  if (!("error" in reply)) return { kind: "refused", text: "" };
  return isSessionRefusal(reply.error.code) ? { kind: "refused", text: reply.error.message, session: true } : { kind: "refused", text: reply.error.message };
}

/** Whether a conversation read after an unconfirmed send holds the operator's text after the tail marker it was sent behind. */
export function deliveredIn(messages: readonly ChatMessage[], text: string, marker: PendingSend["marker"]): boolean {
  const resolved = resolvePending(messages, [{ text, marker, sentAt: Number.MAX_SAFE_INTEGER, onWay: true }], Number.MAX_SAFE_INTEGER);
  return resolved.pending.length === 0 && resolved.unconfirmed.length === 0;
}

// ---- the ledger of the screen's writes ---------------------------------------------------------------------------
//
// One mechanism for every write of the screen (`pilot.send`, `requests.answer` and the questions' answers,
// `missions.create`, `briefs.push`), kept in the shared store (`console.writes`): every copy of the view reads it, a
// menu closed and opened again, a copy created again, the app started again while the store survives.
// - A write targets (resolved host, kind, object): there is no key without a host. An answer's object is its request
//   or question (`answerObject`), a message's the conversation, an opening's the ticket, a deposit's the set.
// - While an entry exists for a target (on its way, or its result unknown), no copy writes to that target.
// - Each entry belongs to one attempt: only that attempt's conclusion lifts it; a late answer of an older one is ignored,
//   and every continuation of an attempt (a reading it starts, a button drawn for it) carries its id.
// - The text lives in the entry: a copy that takes it up finds the draft and its reason; a text that arrived empties
//   the field bound to that same addressee in every copy.
// - A reading concludes alone only "arrived", on positive proof. It never concludes "not arrived": the way out of an
//   unknown result is the operator's own distinct gesture (`abandonWrite`), beside a reading they ask for.
// - Readings are ordered per channel (one per resolved host): one older than the last applied is ignored.

/** What the screen writes: a message to Pilot, an answer to a request or question, a ticket opened with Pilot, a brief set, a ticket retried. */
export type WriteKind = "message" | "answer" | "opening" | "brief" | "retry";
export interface WriteTarget { host: string; kind: WriteKind; object: string }
/** The conversation's last message in the reading right before a send: the text counts only after it. */
export type Marker = { who: string; at: string; text: string };
/** A message an earlier attempt may have delivered: its text, behind the marker it was sent after, and that attempt (absent in earlier versions). */
export interface Earlier { text: string; marker: Marker | null; attempt?: string }
/** What an attempt needs to be concluded by any copy: the gesture and payload of an answer, its field and addressee. */
export interface WriteDetail {
  action?: "questions.validate" | "questions.reply" | "requests.answer";
  payload?: unknown;
  field?: Field;
  draft?: DraftTarget;
  /** A validation: the proposal validated, the only answer that says it succeeded. */
  expect?: string;
  fresh?: boolean;
}
/** A write on its way (`sending`) or whose result is unknown. `since`: a reading must start then or later to conclude it. */
export interface WriteEntry extends WriteTarget {
  attempt: string;
  phase: "sending" | "unknown";
  text: string;
  why: string;
  started: number;
  since: number;
  /** A message: the marker the reading before the send gave (null: an empty, whole conversation); absent before it. */
  marker?: Marker | null;
  /** A message an earlier attempt on this target may have delivered (it was given up without proof). */
  earlier?: Earlier;
  /** The text was typed again after the earlier one came back: a new text, never that delivery's, whatever its words. */
  retyped?: true;
  detail?: WriteDetail;
}
/** A text back from an attempt (refused, given up), with the reason. */
export interface DraftEntry extends WriteTarget { attempt: string; text: string; why: string; earlier?: Earlier; retyped?: true; detail?: WriteDetail }
/** An attempt that arrived: every copy whose field, bound to that addressee, still holds its text empties it. */
export interface ArrivedEntry extends WriteTarget { attempt: string; text: string; why: string; detail?: WriteDetail }
/** `unplaced`: texts of a form this version does not know, whose target cannot be told: shown until the operator drops them. */
export interface Ledger { seq: number; writes: Record<string, WriteEntry>; drafts: Record<string, DraftEntry>; arrived: Record<string, ArrivedEntry>; reads: Record<string, number>; unplaced?: Record<string, { text: string }> }
export const NO_WRITES: Ledger = { seq: 0, writes: {}, drafts: {}, arrived: {}, reads: {} };

/** The ledger's key of a target; none without a host: nothing is written without an explicit host. */
export function writeKey(target: WriteTarget): string | null {
  return target.host ? JSON.stringify([target.host, target.kind, target.object]) : null;
}

/** The object of an answer: one request or one question of one ticket, never the ticket as a whole. */
export function answerObject(issueKey: string, to: Pick<DraftTarget, "kind" | "id">): string {
  return `${issueKey}#${to.kind}:${to.id}`;
}

/** The ledger's key of the addressee a draft was typed for (`DraftTarget.ticket` is "host/key"). */
export function draftKey(draft: DraftTarget): string | null {
  const at = draft.ticket.indexOf("/");
  return writeKey({ host: draft.ticket.slice(0, at), kind: "answer", object: answerObject(draft.ticket.slice(at + 1), draft) });
}

/** Whether a ledger item is an answer to a request or question of that ticket on that host. */
export function answersTicket(one: WriteTarget, host: string, issueKey: string): boolean {
  return one.kind === "answer" && one.host === host && one.object.startsWith(`${issueKey}#`);
}

/** The addressee of an answer item, back from its object. */
export function answerAddressee(one: WriteTarget): DraftTarget | null {
  const match = /^(.*)#(request|question):(.*)$/.exec(one.object);
  return one.kind === "answer" && match ? { ticket: ticketId(one.host, match[1]!), kind: match[2] as DraftTarget["kind"], id: match[3]! } : null;
}

/** The longest an attempt can legitimately take from the click (a reading first, for a message), with its alias. */
export function writeSpan(kind: WriteKind): number {
  if (kind === "message") return engineTimeout("pilot.messages") + engineTimeout("pilot.send");
  if (kind === "answer") return engineTimeout("requests.answer");
  if (kind === "opening") return engineTimeout("missions.create") + engineTimeout("issues.show");
  if (kind === "retry") return engineTimeout("tickets.retry");
  return engineTimeout("briefs.push") + engineTimeout("briefs.list");
}

/** An entry as it stands now: an attempt whose copy never answered within its span is unknown from the span's end. */
function standing(entry: WriteEntry, now: number): { phase: "sending" | "unknown"; since: number } {
  const end = entry.started + writeSpan(entry.kind);
  return entry.phase === "sending" && now > end ? { phase: "unknown", since: end } : { phase: entry.phase, since: entry.since };
}

export function writeState(ledger: Ledger, key: string | null, now: number): "free" | "sending" | "unsettled" {
  const entry = key ? ledger.writes[key] : undefined;
  if (!entry) return "free";
  return standing(entry, now).phase === "sending" ? "sending" : "unsettled";
}

/** A new attempt on a free target; none while an entry holds it, or without a host. */
export function claimWrite(ledger: Ledger, target: WriteTarget, init: { text: string; why?: string; detail?: WriteDetail; retyped?: boolean }, now: number): { ledger: Ledger; attempt: string | null } {
  const key = writeKey(target);
  if (!key || ledger.writes[key]) return { ledger, attempt: null };
  const seq = ledger.seq + 1;
  const attempt = `w${seq}.${now.toString(36)}`;
  // A new attempt takes the place of the text that came back, and keeps what an earlier one may have delivered.
  // A deposit's notice to tell Pilot stays until the operator says it is done, whatever a new attempt does.
  const { [key]: draft, ...drafts } = ledger.drafts;
  const arrived = ledger.arrived[key] && target.kind !== "brief" ? { ...ledger.arrived, [key]: { ...ledger.arrived[key]!, why: "" } } : ledger.arrived;
  const entry: WriteEntry = { ...target, attempt, phase: "sending", text: init.text, why: init.why ?? "", started: now, since: now,
    ...(draft?.earlier ? { earlier: draft.earlier, ...(init.retyped || draft.retyped ? { retyped: true as const } : {}) } : {}), ...(init.detail ? { detail: init.detail } : {}) };
  return { ledger: { ...ledger, seq, drafts, arrived, writes: { ...ledger.writes, [key]: entry } }, attempt };
}

/** Changes an entry, only for the attempt that holds it. */
export function patchWrite(ledger: Ledger, key: string | null, attempt: string, patch: Partial<Pick<WriteEntry, "phase" | "why" | "since" | "marker">>): Ledger {
  const entry = key ? ledger.writes[key] : undefined;
  if (!key || !entry || entry.attempt !== attempt) return ledger;
  return { ...ledger, writes: { ...ledger.writes, [key]: { ...entry, ...patch } } };
}

/** `uncertain`: the operator gives up an unknown result: what the attempt may have delivered is kept to recognise it. */
export type Conclusion = { kind: "arrived"; why?: string } | { kind: "returned"; why: string; uncertain?: true } | { kind: "released" };

/** Lifts an entry, only for the attempt that holds it: arrived, its text back with a reason, or simply released. */
export function concludeWrite(ledger: Ledger, key: string | null, attempt: string, conclusion: Conclusion): Ledger {
  const entry = key ? ledger.writes[key] : undefined;
  if (!key || !entry || entry.attempt !== attempt) return ledger;
  const { [key]: _done, ...writes } = ledger.writes;
  const { host, kind, object, text, detail } = entry;
  const kept = { host, kind, object, attempt, text, ...(detail ? { detail } : {}) };
  // A deposit without notice never erases the notice of an earlier one the operator has not marked done.
  const why = conclusion.kind === "arrived" ? (conclusion.why || (kind === "brief" ? ledger.arrived[key]?.why : "") || "") : "";
  if (conclusion.kind === "arrived") return { ...ledger, writes, arrived: { ...ledger.arrived, [key]: { ...kept, why } } };
  if (conclusion.kind === "released") return { ...ledger, writes };
  // Past the reading before it, a message given up without proof may have left: kept to recognise it if it shows.
  // The attempt's own text then: no longer one typed after an earlier one.
  const own = conclusion.uncertain && entry.marker !== undefined;
  const earlier = own ? { text: entry.text, marker: entry.marker!, attempt: entry.attempt } : entry.earlier;
  const retyped = !own && earlier && entry.retyped ? { retyped: true as const } : {};
  return { ...ledger, writes, drafts: { ...ledger.drafts, [key]: { ...kept, why: conclusion.why, ...(earlier ? { earlier } : {}), ...retyped } } };
}

/**
 * A text given up that a later reading shows arrived after all: every copy whose field still holds that text empties it.
 * Only that text: a newer text kept for the same addressee (typed after it, refused or not sent) stays, without the
 * earlier one it no longer needs to recognise.
 */
export function draftArrived(ledger: Ledger, key: string, attempt: string, why: string): Ledger {
  const draft = ledger.drafts[key];
  if (!draft || draft.attempt !== attempt) return ledger;
  const { host, kind, object, detail } = draft;
  const text = draft.earlier?.text ?? draft.text;
  const { [key]: _back, ...others } = ledger.drafts;
  const { earlier: _known, retyped: _again, ...newer } = draft;
  const drafts = holdsEarlier(draft) ? others : { ...others, [key]: newer };
  return { ...ledger, drafts, arrived: { ...ledger.arrived, [key]: { host, kind, object, attempt: earlierSender(draft), text, why, ...(detail ? { detail } : {}) } } };
}

/** A draft that still holds its earlier text untouched (never typed again since): that delivery takes it too. */
export function holdsEarlier(draft: Pick<DraftEntry, "text" | "earlier" | "retyped">): boolean {
  return !draft.earlier || (!draft.retyped && sameText(draft.text, draft.earlier.text));
}

/**
 * The attempt a delivery of a draft's earlier text is attributed to: the one that called pilot.send, never a newer one
 * (refused before any send, or not sent because the text had arrived). An earlier version's entry, which does not name
 * it, gives the draft's own attempt only when the draft holds that text untouched.
 */
export function earlierSender(draft: Pick<DraftEntry, "attempt" | "text" | "earlier" | "retyped">): string {
  if (draft.earlier?.attempt) return draft.earlier.attempt;
  return holdsEarlier(draft) ? draft.attempt : `${draft.attempt}.avant`;
}

/** The operator throws away a text that came back (only that one: a newer attempt's is never touched). */
export function dropDraft(ledger: Ledger, key: string, attempt: string): Ledger {
  if (ledger.drafts[key]?.attempt !== attempt) return ledger;
  const { [key]: _gone, ...drafts } = ledger.drafts;
  return { ...ledger, drafts };
}

/** The operator told Pilot about a deposit: its notice leaves every copy. */
export function noticeDone(ledger: Ledger, key: string, attempt: string): Ledger {
  const one = ledger.arrived[key];
  if (!one || one.attempt !== attempt) return ledger;
  return { ...ledger, arrived: { ...ledger.arrived, [key]: { ...one, why: "" } } };
}

/** The operator read a text the ledger could not place (`Ledger.unplaced`) and throws it away. */
export function dropUnplaced(ledger: Ledger, id: string): Ledger {
  if (!ledger.unplaced?.[id]) return ledger;
  const { [id]: _gone, ...unplaced } = ledger.unplaced;
  return { ...ledger, unplaced };
}

const KINDS: readonly WriteKind[] = ["message", "answer", "opening", "brief", "retry"];
const isRecord = (value: unknown): value is Record<string, unknown> => !!value && typeof value === "object" && !Array.isArray(value);

/** Each string a value holds, whatever its name, in the order written; never fails, a value that refers to itself included. */
function stringsIn(value: unknown): string[] {
  const found: string[] = [];
  const seen = new Set<unknown>();
  const walk = (one: unknown) => {
    if (typeof one === "string") return void (one.trim() && found.push(one));
    if (!one || typeof one !== "object" || seen.has(one)) return;
    seen.add(one);
    for (const inner of Array.isArray(one) ? one : Object.values(one)) walk(inner);
  };
  walk(value);
  return found;
}

/** Every text a value holds, for a form the screen does not know: each string in it, none left out; else the value as written. */
export function textsOf(value: unknown): string {
  const found = stringsIn(value);
  if (found.length) return found.join("\n");
  try {
    return JSON.stringify(value) ?? Object.prototype.toString.call(value);
  } catch {
    return Object.prototype.toString.call(value);
  }
}

/** The fields of a ledger item this version reads; any other string in an item is a text it would otherwise lose. */
const ITEM_FIELDS = new Set(["host", "kind", "object", "text", "attempt", "phase", "why", "started", "since"]);
const ANSWER_ACTIONS = ["questions.validate", "questions.reply", "requests.answer"];

/**
 * The ledger as the shared store holds it, read the most prudent way. A form this version wrote passes as it is: every
 * item well formed, under the key of its own target. Anything else is never ignored nor read as something it may not be:
 * an item that still names a target this version can place (host, kind, object) and a text becomes a write whose result
 * is unknown on that target, its text kept (never a text back in a field with the arrow on); any other content, and any
 * text of an item beyond what the screen reads, is kept, its texts visible, as unplaced (`unplaced`) until the operator
 * throws it away. No form makes it fail.
 */
export function readLedger(raw: unknown, now: number): Ledger {
  if (raw === undefined || raw === null) return NO_WRITES;
  try {
    return ledgerOf(raw, now);
  } catch {
    return { ...NO_WRITES, unplaced: { u1: { text: textsOf(raw) } } };
  }
}

function ledgerOf(raw: unknown, now: number): Ledger {
  // Its three parts of writes are enough to read it: a counter or readings of another form never hide an attempt.
  // A part of another form (`drafts: []`) is kept as texts; the other parts are read as usual.
  const known = isRecord(raw) && ["writes", "drafts", "arrived"].some((part) => isRecord(raw[part]));
  const whole = known && ["writes", "drafts", "arrived"].every((part) => isRecord(raw[part]));
  const strings = (one: Record<string, unknown>, names: string[]) => names.every((name) => typeof one[name] === "string");
  const marker = (one: unknown) => one === null || (isRecord(one) && strings(one, ["who", "at", "text"]));
  const draft = (one: unknown) => isRecord(one) && strings(one, ["ticket", "id"]) && (one.kind === "request" || one.kind === "question");
  const detail = (one: unknown) => one === undefined || (isRecord(one)
    && (one.action === undefined || (ANSWER_ACTIONS.includes(one.action as string) && isRecord(one.payload)))
    && (one.payload === undefined || isRecord(one.payload))
    && (one.field === undefined || (typeof one.field === "string" && one.field in FIELDS))
    && (one.draft === undefined || draft(one.draft))
    && (one.expect === undefined || typeof one.expect === "string")
    && (one.fresh === undefined || typeof one.fresh === "boolean"));
  const earlier = (one: unknown) => one === undefined || (isRecord(one) && typeof one.text === "string" && marker(one.marker) && (one.attempt === undefined || typeof one.attempt === "string"));
  // An object this version places: a conversation of Pilot (`isPilotObject`), a request or question of a ticket.
  const placed = (one: Record<string, unknown>) => one.kind === "message" ? isPilotObject(one.object as string)
    : one.kind === "answer" ? answerAddressee(one as unknown as WriteTarget) !== null : (one.object as string) !== "";
  const target = (one: unknown): one is Record<string, unknown> & WriteTarget & { text: string } =>
    isRecord(one) && strings(one, ["host", "object", "text"]) && KINDS.includes(one.kind as WriteKind) && one.host !== "" && placed(one);
  const common = (one: unknown): one is Record<string, unknown> => target(one) && strings(one, ["attempt", "why"]) && detail(one.detail) && earlier(one.earlier) && (one.retyped === undefined || one.retyped === true);
  const wellFormed = {
    writes: (one: unknown) => common(one) && (one.phase === "sending" || one.phase === "unknown") && typeof one.started === "number"
      && typeof one.since === "number" && (one.marker === undefined || marker(one.marker)),
    drafts: common,
    arrived: common,
  };
  const textOnly = (one: unknown) => isRecord(one) && Object.keys(one).every((name) => name === "text") && typeof one.text === "string";
  if (whole && typeof raw.seq === "number" && isRecord(raw.reads) && (raw.unplaced === undefined || isRecord(raw.unplaced))
    && Object.values(raw.reads as object).every((seq) => typeof seq === "number")
    && (["writes", "drafts", "arrived"] as const).every((part) => Object.entries(raw[part] as object).every(([key, one]) => wellFormed[part](one) && writeKey(one as WriteTarget) === key))
    && Object.values((raw.unplaced ?? {}) as object).every(textOnly)) return raw as unknown as Ledger;
  let ledger: Ledger = known ? { seq: typeof raw.seq === "number" ? raw.seq : 0, writes: {}, drafts: {}, arrived: {}, reads: {}, unplaced: {} } : { ...NO_WRITES, unplaced: {} };
  if (known && isRecord(raw.reads)) for (const [channel, seq] of Object.entries(raw.reads)) if (typeof seq === "number") ledger.reads[channel] = seq;
  const odd: unknown[] = [];
  // Kept texts first, under their own ids; any other form of them is a text to keep too.
  if (known && isRecord(raw.unplaced)) for (const [id, one] of Object.entries(raw.unplaced)) (textOnly(one) ? (ledger.unplaced![id] = one as { text: string }) : odd.push(one));
  else if (known && raw.unplaced !== undefined) odd.push(raw.unplaced);
  const unknownEntry = (one: Record<string, unknown> & WriteTarget & { text: string }) => {
    const key = writeKey(one)!;
    if (ledger.writes[key]) return odd.push(one);
    const seq = ledger.seq + 1;
    ledger = { ...ledger, seq, writes: { ...ledger.writes, [key]: { host: one.host, kind: one.kind, object: one.object, attempt: `w${seq}.kept`, phase: "unknown",
      text: one.text, why: UNREAD_FORM, started: now, since: now } } };
    // A text of the item this version does not keep in the entry (another name than `text`, its detail): kept visible.
    if (Object.entries(one).some(([name, inner]) => !ITEM_FIELDS.has(name) && name !== "marker" && stringsIn(inner).length)) odd.push(one);
  };
  if (known) {
    for (const part of ["writes", "drafts", "arrived"] as const) {
      if (!isRecord(raw[part])) {
        if (raw[part] !== undefined && raw[part] !== null && stringsIn(raw[part]).length) odd.push(raw[part]);
        continue;
      }
      for (const [key, one] of Object.entries(raw[part] as object)) {
        if (wellFormed[part](one) && writeKey(one as WriteTarget) === key) (ledger[part] as Record<string, unknown>)[key] = one;
        else if (target(one) && part !== "arrived") unknownEntry(one); // its result is not known: unknown, never arrived nor refused
        else odd.push(one);
      }
    }
  } else odd.push(raw);
  for (const one of odd) {
    let seq = ledger.seq + 1;
    while (ledger.unplaced?.[`u${seq}`]) seq++; // an id already taken keeps its own text
    ledger = { ...ledger, seq, unplaced: { ...ledger.unplaced, [`u${seq}`]: { text: textsOf(one) } } };
  }
  return ledger;
}

/** A reading's place in its channel, taken when it starts. */
export function startRead(ledger: Ledger, _channel: string): { ledger: Ledger; seq: number } {
  const seq = ledger.seq + 1;
  return { ledger: { ...ledger, seq }, seq };
}

/** Whether a reading that answers is the latest of its channel; an older one than the last applied is ignored. */
export function takeRead(ledger: Ledger, channel: string, seq: number): { ledger: Ledger; fresh: boolean } {
  if (seq <= (ledger.reads[channel] ?? 0)) return { ledger, fresh: false };
  return { ledger: { ...ledger, reads: { ...ledger.reads, [channel]: seq } }, fresh: true };
}

/** What the screen shows for a target: why its result is unknown, else why its text came back, else what arrived. */
export function writeNotice(ledger: Ledger, key: string | null, now: number): string {
  if (!key) return "";
  const entry = ledger.writes[key];
  const subject = { message: "message", answer: "answer", opening: "opening", brief: "brief", retry: "retry" } as const;
  if (entry) return standing(entry, now).phase === "unknown" ? entry.why || unconfirmedLine(subject[entry.kind]) : "";
  return ledger.drafts[key]?.why || ledger.arrived[key]?.why || "";
}

/**
 * What a successful reading of the conversation proves of a message: arrived (its own text after the marker it was
 * sent behind, anywhere for a conversation that was empty), or nothing. Never "not arrived": another host, a reading
 * cut before the marker, a conversation read again without the text, `session: "none"`, all leave the result unknown.
 */
export function messageVerdict(entry: { host: string; text?: string; marker?: Marker | null }, reading: { host: string; messages: readonly { who: string; at: string; text: string }[] }): "arrived" | "none" {
  if (reading.host !== entry.host || entry.marker === undefined || entry.text === undefined) return "none";
  const messages = reading.messages;
  let from = -1;
  if (entry.marker !== null) {
    const marker = entry.marker;
    from = messages.findLastIndex((message) => message.who === marker.who && message.at === marker.at && message.text === marker.text);
    if (from < 0) return "none";
  }
  return messages.some((message, index) => index > from && message.who === "human" && sameText(message.text, entry.text!)) ? "arrived" : "none";
}

/**
 * What a reading of the ticket says after an opening forge did not confirm: opened when it shows a mission stage (never
 * for a new conversation, whose ticket had one before); otherwise the result stays unknown: Pilot may have the ticket
 * before the engine wrote its own marker.
 */
export function openingVerdict(reply: Reply<"issues.show">, fresh: boolean): "opened" | "unknown" | "unreadable" {
  if ("error" in reply) return "unreadable";
  return !fresh && reply.data.missionStage !== undefined ? "opened" : "unknown";
}

/** What an opening forge did not confirm says until it is settled: never that the ticket was not handed to Pilot. */
export function openingUnknownLine(key: string): string {
  return `Forge n’a pas confirmé l’ouverture de ${key} : Pilote a pu le recevoir. Regardez sa conversation avant de le lui proposer de nouveau.`;
}

/** Under an answered request: the closed footer, or the draft still in its field, shown so it is never lost. */
export function replyBottom(answered: boolean, draft: string): "prompt" | "draft" | "closed" {
  return !answered ? "prompt" : draft.trim() ? "draft" : "closed";
}

/** The operator's own way out of an unknown result: the reason that comes with it. */
const ABANDONED: Record<WriteKind, string> = {
  message: "Vous reprenez la main : vérifiez dans le terminal du Pilote que ce message n’y est pas avant de le renvoyer.",
  answer: "Vous reprenez la main : vérifiez le ticket avant de renvoyer votre réponse.",
  opening: "Vous reprenez la main : regardez la conversation du Pilote avant de lui proposer de nouveau ce ticket.",
  brief: "Vous reprenez la main : vérifiez le jeu de briefs avant de le déposer de nouveau.",
  retry: "Vous reprenez la main : relisez le ticket avant de demander un nouvel essai.",
};

/** The labels of the operator's distinct gesture, apart from the write's own button. */
const ABANDON_LABEL: Record<WriteKind, string> = {
  message: "J’ai vérifié le terminal : reprendre la main",
  answer: "J’ai vérifié le ticket : reprendre la main",
  opening: "Rien chez le Pilote : reprendre la main",
  brief: "J’ai vérifié le jeu : reprendre la main",
  retry: "J’ai vérifié le ticket : reprendre la main",
};

const ARRIVED_LATE = "Votre message est finalement arrivé.";
const ALREADY_ARRIVED = "Ce message était déjà arrivé : il n’est pas renvoyé.";
const ARRIVED_BEFORE = "Ce message est déjà arrivé une fois : cliquez de nouveau sur la flèche pour l’envoyer une seconde fois.";
const STALE_READING = "Une lecture plus récente de la conversation est arrivée entre-temps : rien n’est envoyé. Renvoyez.";
const UNREAD_FORM = "La console ne sait pas lire ce qu’une autre version a gardé de cet envoi : son sort est inconnu. Vérifiez avant de renvoyer.";
const TARGET_MOVED = "Le projet affiché a changé depuis votre choix : rien n’est envoyé. Choisissez de nouveau.";
const CONVERSATION_CHANGED = "Une nouvelle conversation du Pilote a démarré : ce texte, écrit pour la précédente, n’est pas envoyé.";
const NO_IDENTITY = "Forge ne nomme pas cette conversation du Pilote : rien n’est envoyé d’ici. Écrivez-lui en mode Terminal.";
const ANSWER_OTHER = "Une autre réponse a été enregistrée entre-temps. Votre texte reste dans le champ.";
const ANSWER_PENDING = "Le ticket relu ne montre pas encore votre réponse : son sort reste inconnu. Votre texte reste dans le champ.";
const ANSWER_GONE = "La demande n’est plus dans le ticket : le sort de votre réponse reste inconnu. Votre texte reste dans le champ.";
const ANSWER_UNCHECKED = "Une réponse est enregistrée, mais la console ne peut pas dire si c’est la vôtre : vérifiez le ticket.";

/** The shared ledger, and its changes: read and written in one go, never across an await. */
function writes(): Ledger {
  const raw = shared("console.writes");
  const ledger = readLedger(raw, Date.now());
  // A form this version did not write is stored back as read: once, the most prudent way (`readLedger`).
  if (ledger !== raw && raw !== undefined && raw !== null) setShared("console.writes", ledger);
  return ledger;
}

function editWrites(change: (ledger: Ledger) => Ledger) {
  const before = writes();
  const after = change(before);
  if (after !== before) setShared("console.writes", after);
}

function claim(target: WriteTarget, init: { text: string; why?: string; detail?: WriteDetail; retyped?: boolean }): string | null {
  const claimed = claimWrite(writes(), target, init, Date.now());
  if (claimed.attempt) setShared("console.writes", claimed.ledger);
  return claimed.attempt;
}

/** The channel of a reading of Pilot's conversation: one per resolved host, whichever copy asked, with or without alias. */
function pilotChannel(host: string | undefined): string {
  return `pilot|${host ?? ""}`;
}

// ---- which conversation of Pilot ------------------------------------------------------------------------------------
//
// Forge names the conversation it reads: `pilot.messages.data.conversation`, the UUID of the Claude session. A message,
// its draft and its marker belong to the conversation whose messages were shown when the text was typed: its ledger
// object (`conversationObject`), never only its host; `pilot.send` carries that UUID, and forge refuses it for another
// session (`pilot_conversation_changed`). A reading without a well-formed UUID (an older forge, a session forge cannot
// verify) names no conversation: nothing goes through the chat then, the operator writes in the terminal.

// A conversation of Claude Code or Codex (a UUID) or of OpenCode (ses_ and 26 letters and digits).
const CONVERSATION_ID = /^(?:[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}|ses_[\da-z]{26})$/i;

/** The conversation a reading names: its UUID (lower case, as forge compares it), or null without a well-formed one. */
export function readConversation(data: { conversation?: unknown }): string | null {
  return typeof data.conversation === "string" && CONVERSATION_ID.test(data.conversation) ? data.conversation.toLowerCase() : null;
}

/** The ledger's object of one conversation of Pilot: "pilot:<uuid>", or "pilot:none" for a reading that names none. */
export function conversationObject(conversation: string | null): string {
  return `pilot:${conversation ?? "none"}`;
}

/** The conversation a message's object names; null for none, and for the objects of earlier versions ("pilot", "pilot#<n>"). */
export function conversationOf(object: string): string | null {
  const match = /^pilot:(.*)$/.exec(object);
  return match && CONVERSATION_ID.test(match[1]!) ? match[1]! : null;
}

/** An object of a conversation of Pilot: this version's ("pilot:<uuid>", "pilot:none"), or an earlier one's ("pilot", "pilot#<n>"). */
export function isPilotObject(object: string): boolean {
  return /^pilot(#\d+)?$/.test(object) || object === "pilot:none" || conversationOf(object) !== null;
}

/** The conversation the last reading applied on a host named, whichever copy made it; undefined before any reading. */
function lastConversation(host: string): string | null | undefined {
  const all = shared("console.pilotConversations");
  if (!isRecord(all) || !Object.hasOwn(all, host)) return undefined;
  return typeof all[host] === "string" ? all[host] : null;
}

function noteConversation(host: string, conversation: string | null) {
  const all = shared("console.pilotConversations");
  if (isRecord(all) && Object.hasOwn(all, host) && all[host] === conversation) return;
  setShared("console.pilotConversations", { ...(isRecord(all) ? all : {}), [host]: conversation });
}

// ---- what the operator typed and has not sent -----------------------------------------------------------------------
//
// Every text typed in a field is kept, at each keystroke, in the shared store (`console.typed`), by target (`owner`):
// a request or question (`draftOwner`), a ticket's précision (`precisionOwner`), a conversation of Pilot
// (`pilotOwner`). It leaves only when it arrived (the attempt that sent it, `from`, concluded so) or when the operator
// erases it (empties the field, or throws the draft away). Changing ticket, request, mode, view or app never takes it.

/** A kept text, and the attempt that sent it as it stands (none once the operator typed after it). */
export interface Typed { text: string; from?: string }

/** The kept texts by owner, read the prudent way: a value of another form keeps its texts, never fails. */
function typedDrafts(): Record<string, Typed> {
  const raw = shared("console.typed");
  if (!isRecord(raw)) return {};
  const kept: Record<string, Typed> = {};
  for (const [owner, value] of Object.entries(raw)) {
    if (typeof value === "string") kept[owner] = { text: value };
    else if (isRecord(value) && typeof value.text === "string") kept[owner] = { text: value.text, ...(typeof value.from === "string" ? { from: value.from } : {}) };
    else if (value !== undefined && value !== null) kept[owner] = { text: textsOf(value) };
  }
  return kept;
}

/** Keeps the text typed for an owner (an empty text: the operator erased it); `from`: the attempt sending it now. */
function keepTyped(owner: string, text: string, from?: string) {
  const { [owner]: _old, ...others } = typedDrafts();
  setShared("console.typed", text.trim() ? { ...others, [owner]: { text, ...(from ? { from } : {}) } } : others);
}

/** Keeps a text the screen moves out of a field, unless the store holds that very text already (and what sent it). */
function holdTyped(owner: string, text: string) {
  if (typedDrafts()[owner]?.text !== text) keepTyped(owner, text);
}

/** The text kept for an owner; reading it never takes it out of the store. */
function typedText(owner: string): string | undefined {
  return typedDrafts()[owner]?.text;
}

/** The text an attempt sent arrived: it leaves the store, unless the operator typed after that attempt. */
function forgetTyped(owner: string, from: string) {
  if (typedDrafts()[owner]?.from === from) keepTyped(owner, "");
}

/** The operator throws away the text drawn for an owner: only that text, never one typed since. */
function dropTyped(owner: string, text: string) {
  const kept = typedDrafts()[owner]?.text;
  if (kept !== undefined && sentText(kept) === sentText(text)) keepTyped(owner, "");
}

/**
 * Retries acknowledged and not read back yet, shared by every copy: `acks[ticket]` is the turn of the acknowledgement,
 * `turn` the shared clock; a reading of the ticket started at a later turn lifts it.
 */
interface Retried { turn: number; acks: Record<string, number> }
function retriedNow(): Retried {
  const raw = shared("console.retried");
  const acks: Record<string, number> = {};
  if (isRecord(raw) && isRecord(raw.acks)) for (const [id, turn] of Object.entries(raw.acks)) if (typeof turn === "number") acks[id] = turn;
  return { turn: isRecord(raw) && typeof raw.turn === "number" ? raw.turn : 0, acks };
}
/** A new turn of the shared clock: taken at each reading of a ticket, and at each acknowledged retry. */
function retryTurn(ack?: string): number {
  const now = retriedNow();
  const turn = now.turn + 1;
  setShared("console.retried", { turn, acks: ack ? { ...now.acks, [ack]: turn } : now.acks });
  return turn;
}
/**
 * A reading of the ticket, started at `asked`, came back. Still blocked: the acknowledged retry before it is read back,
 * another may go. Unblocked: the acknowledgement stays, so that no copy still drawing the old problem retries; the
 * next reading that shows a problem again lifts it.
 */
function retryReadBack(id: string, asked: number, blocked: boolean) {
  const now = retriedNow();
  if (!blocked || (now.acks[id] ?? Infinity) >= asked) return;
  const { [id]: _done, ...acks } = now.acks;
  setShared("console.retried", { turn: now.turn, acks });
}

/** The tickets of a host as the page last published them (for the "+" menu). */
function issuesOf(host: string): Pick<IssueSummary, "key" | "title" | "missionStage">[] {
  const state = shared("console.state") as ConsoleState | undefined;
  return state?.issuesByHost?.[host] ?? (state?.pilotHost === host ? state.pilotIssues : undefined) ?? [];
}

/** The owner of the set name typed for a folder deposited on a host. */
export function briefOwner(host: string, folder: string): string {
  return `brief:${host}#${folder}`;
}

/** Two texts for one conversation of Pilot: one typed before the reading, one kept for it since. */
const TWO_DRAFTS = "Un autre texte attend déjà pour cette conversation : effacez l’un des deux avant d’envoyer.";

/** The object of a Pilot text typed before any reading named a conversation. */
export const PILOT_PENDING = "pending";

/** The owner of the précision typed on a ticket's Demande page. */
export function precisionOwner(ticket: string): string {
  return `${ticket}#precision`;
}

/** The owner of a text typed for one conversation of Pilot on a host. */
export function pilotOwner(host: string, object: string): string {
  return `pilot:${host}#${object}`;
}

/** The précisions added to a ticket's request and not handed to Pilot yet, by ticket (`console.details`). */
function detailsOf(ticket: string): string[] {
  const all = shared("console.details");
  const list = isRecord(all) ? all[ticket] : undefined;
  return Array.isArray(list) ? list.map((one) => (typeof one === "string" ? one : textsOf(one))) : [];
}

function setDetails(ticket: string, list: string[]) {
  const all = shared("console.details");
  const { [ticket]: _old, ...others } = isRecord(all) ? all : {};
  setShared("console.details", list.length ? { ...others, [ticket]: list } : others);
}

/** The channel of a reading of one ticket (`issues.show`): a reading older than the last applied never shows. */
function issueChannel(host: string | undefined, key: string): string {
  return `issue|${host ?? ""}|${key}`;
}

function readTicket(channel: string): number {
  const started = startRead(writes(), channel);
  setShared("console.writes", started.ledger);
  return started.seq;
}

function readIsFresh(channel: string, seq: number): boolean {
  const taken = takeRead(writes(), channel, seq);
  if (taken.fresh) setShared("console.writes", taken.ledger);
  return taken.fresh;
}

/** The entries on their way or unknown of one kind on a host. */
function writesOn(host: string | undefined, kind: WriteKind): [string, WriteEntry][] {
  return Object.entries(writes().writes).filter(([, entry]) => entry.kind === kind && entry.host === (host ?? ""));
}

/**
 * The prompt's button: the arrow while a text can go (only once the last reading applied says `accepts: true`), a
 * wait while a send is on its way, Relire while an unconfirmed send is unsettled (never the arrow again until a
 * reading settles it).
 */
export function promptAction(input: { text: string; phase: "free" | "sending" | "unsettled"; accepts: boolean | undefined; rechecking: boolean }): "send" | "off" | "wait" | "recheck" {
  if (input.phase === "sending" || input.rechecking) return "wait";
  if (input.phase === "unsettled") return "recheck";
  return input.text && input.accepts === true ? "send" : "off"; // never before a reading says forge accepts a message
}

/**
 * What a reading says of an answer forge did not confirm: the answer recorded is this one (`mine`), someone else's
 * (`other`), none yet (`open`: its result stays unknown, it may still be recorded), an answer recorded that cannot be
 * compared (`unchecked`: a validation without the proposal it validated), or the request or question is no longer in
 * the ticket (`unknown`). `expect`: what a validation sent, the proposal on screen at the click.
 */
export function settleAnswer(detail: Pick<MissionDetail, "development" | "questions">, action: string, payload: unknown, expect?: string): "mine" | "other" | "open" | "unchecked" | "unknown" {
  const asked = payload as { requestId?: string; questionId?: string; text?: string };
  const wanted = asked.text ?? expect;
  const compared = (answer: string) => wanted === undefined ? "unchecked" as const : sameText(answer, wanted) ? "mine" as const : "other" as const;
  if (action === "requests.answer") {
    const request = detail.development?.requests.find((one) => one.id === asked.requestId);
    if (!request) return "unknown";
    return request.answer === undefined ? "open" : compared(request.answer);
  }
  const question = detail.questions.find((one) => one.id === asked.questionId);
  if (!question) return "unknown";
  if (question.answer !== undefined) return compared(question.answer);
  return action === "questions.reply" && asked.text !== undefined && question.replies.some((reply) => sameText(reply, asked.text!)) ? "mine" : "open";
}

/** The "+" menu offers a brief deposit except while one is under way or its unconfirmed result is not read yet. */
export function briefDepositOffered(state: string): boolean {
  return !["picking", "naming", "sending", "checking", "unsettled"].includes(state);
}

/** "Le jeu est vide." only for a set whose files were read and are none. */
export function briefEmptyShown(brief: { state: string; files: readonly unknown[]; listed?: boolean }): boolean {
  return brief.state === "done" && brief.listed === true && brief.files.length === 0;
}

/** The terminal the shown layout's Pilot tab holds, if any. */
export function pilotInLayout(tree: unknown): string | undefined {
  const node = tree as { id?: unknown; content?: { terminal?: unknown }; children?: unknown[] } | null;
  if (!node || typeof node !== "object") return undefined;
  if (node.id === "console-pilot-term" && typeof node.content?.terminal === "string") return node.content.terminal;
  const chat = (node.content as { props?: { terminal?: unknown } } | undefined)?.props?.terminal;
  if (node.id === "console-pilot-chat" && typeof chat === "string") return chat; // Chat: the terminal its prompt types into
  for (const child of node.children ?? []) {
    const found = pilotInLayout(child);
    if (found) return found;
  }
  return undefined;
}

/** The console's theme, on its layout (consoleLayout, install.ts). */
export const CONSOLE_THEME = "graphite";

/**
 * The page the console opens on: install.ts leaves `console.start: "pilot"` at each launch (launch.sh sends the
 * command `console.pilot` to a console already open), and Pilot's page opens once its terminal is known; the
 * request is then cleared, so the operator's own tab clicks are never undone.
 */
export function openPilotAtStart(start: unknown, address: string | undefined): boolean {
  return start === "pilot" && address !== undefined;
}

/** The ticks (3 s each) the console waits for Pilot's terminal at a launch before it gives the Issues page back. */
export const PILOT_START_WAITS = 10;

/** A click on PILOT: back to the console's page when it is selected, else Pilot's page when its terminal is known. */
export function pilotTabClick(tab: "console" | "pilot", known: boolean): "console" | "pilot" | "none" {
  return tab === "pilot" ? "console" : known ? "pilot" : "none";
}

/** Pilot's page in Chat (the terminal, then a composer) or Terminal (the terminal alone), remembered per project. */
export type PilotMode = "chat" | "terminal";
export type PilotModes = Record<string, PilotMode>;

export function pilotMode(modes: PilotModes | undefined, host: string | undefined): PilotMode {
  return modes?.[host ?? ""] === "terminal" ? "terminal" : "chat";
}

export function withPilotMode(modes: PilotModes | undefined, host: string | undefined, mode: PilotMode): PilotModes {
  return { ...(modes ?? {}), [host ?? ""]: mode };
}

/** The small line under "Pilote": the project, then its control machine. */
export function pilotLine(name: string, host: string | undefined): string {
  return [name && name !== host ? name : "", host ? `machine de contrôle · ${host}` : "machine de contrôle"].filter(Boolean).join(" · ");
}

/** What the page copy tells the side menu and the tab strip (`shared`): enough to draw them, nothing to compute. */
export interface ConsoleState {
  projects: Project[] | null;
  projectsStale: boolean;
  /** Why the last inventory failed: the side menu says it (an error, or the last projects known). */
  projectsError: string;
  project: string | undefined;
  page: string;
  requested: string;
  requestedHost: string | undefined;
  missions: Mission[] | null;
  hosts: [string, { up?: boolean; outdated?: boolean; missionsError: string; read?: boolean; old?: { since: number; failed: boolean } }][];
  pilotHost: string | undefined;
  pilotName: string;
  /** The tickets of the project on screen, for the "+" menu of Pilot's composer. */
  pilotIssues: Pick<IssueSummary, "key" | "title" | "missionStage">[];
  /** The tickets of every host read, for a "+" menu opened from a conversation of another host than the page's. */
  issuesByHost?: Record<string, Pick<IssueSummary, "key" | "title" | "missionStage">[]>;
  /** The server chosen on the rail (a host), null for all of them. */
  server?: string | null;
  opened?: string[] | null;
  scope?: "all" | "project";
  /** The hosts of the last fresh inventory: the servers the rail offers. */
  servers?: string[];
  /** The tickets that wait for the operator on every server: the rail and the side menu count them. */
  inbox?: Pick<InboxItem, "id" | "host">[];
}

/** A gesture of the side menu, carried out by the page copy. */
export type NavGesture = { kind: "server"; host: string } | { kind: "show"; page: "inbox" | "issues" | "development" | "settings" | "briefs" | "notebook" } | { kind: "pilot" } | { kind: "project"; host: string; page?: "issues" | "development" | "settings"; fold?: true } | { kind: "open"; key: string; host: string | undefined };
export type NavCommand = NavGesture & { seq: number };

/** The copy that draws the console's page, and so holds the Plan's scroll: the whole view, or the layout's "page" block. */
export function drawsPage(part: string | undefined): boolean {
  return part === undefined || part === "page";
}

/** The Plan's scroll position, for the copy that draws the page (null elsewhere, and where Herdr has no such handle). */
export function planScrollFor(part: string | undefined): ScrollHandle | null {
  return drawsPage(part) && typeof ScrollHandle.new === "function" ? ScrollHandle.new() : null;
}

/**
 * T-170, T-193.1: what the new console asked for before it switched to this one (`next.openOld`): a closed list, a page or a ticket, each with the host
 * alias the new console showed. Anything else (a stale value, the old form without a host, a text) comes to nothing.
 */
export function nextTargetGesture(value: unknown): { host: string; go: NavGesture } | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
  const v = value as Record<string, unknown>;
  if (typeof v.host !== "string" || !/^[A-Za-z0-9._-]{1,64}$/.test(v.host) || Object.keys(v).length !== 2) return null;
  const pages: Record<string, NavGesture> = { pilot: { kind: "pilot" }, issues: { kind: "show", page: "issues" }, team: { kind: "show", page: "development" }, notebook: { kind: "show", page: "notebook" }, briefs: { kind: "show", page: "briefs" }, project: { kind: "show", page: "settings" } };
  if (typeof v.page === "string") return Object.hasOwn(pages, v.page) ? { host: v.host, go: pages[v.page]! } : null;
  if (typeof v.ticket === "string" && /^T-\d{1,6}$/.test(v.ticket)) return { host: v.host, go: { kind: "open", key: v.ticket, host: v.host } };
  return null;
}

/** How long a target waits for a fresh inventory before its host counts as not offered. */
export const TARGET_WAIT_MS = 30_000;

/** A page pinned as a tab of the strip: its label there, and the menu's gesture that shows it. */
export type Pin = { label: string; go: NavGesture };

const samePin = (a: Pin, b: Pin) => JSON.stringify(a.go) === JSON.stringify(b.go);

/** The pins with one more, or without it when it was there: a second click on a title's pin takes its tab away. */
export function togglePin(pins: readonly Pin[], pin: Pin): Pin[] {
  return pins.some((one) => samePin(one, pin)) ? pins.filter((one) => !samePin(one, pin)) : [...pins, pin];
}

/** The pins kept in the console's shared state; anything of another shape is left out. */
export function pinsOf(kept: unknown): Pin[] {
  if (!Array.isArray(kept)) return [];
  return kept.filter((one): one is Pin => !!one && typeof one === "object" && typeof (one as Pin).label === "string"
    && !!(one as Pin).go && typeof (one as Pin).go === "object" && ["show", "project", "open"].includes((one as Pin).go.kind));
}

/** Whether a pin's page is the one the console shows, from what the page copy publishes. */
export function pinShown(pin: Pin, state: Pick<ConsoleState, "page" | "requested" | "requestedHost" | "project"> | undefined): boolean {
  if (!state) return false;
  if (pin.go.kind === "open") return state.page === "request" && state.requested === pin.go.key && (state.requestedHost ?? "") === (pin.go.host ?? "");
  if (pin.go.kind === "project") return state.page === "issues" && state.project === pin.go.host;
  return pin.go.kind === "show" && state.page === pin.go.page && (pin.go.page !== "issues" || state.project === undefined);
}

/** The small line under a page's name: the project first (even when it is the only one), then what the page counts. */
export function pageLine(project: string, counts: readonly string[]): string {
  return [project, ...counts].filter(Boolean).join(" · ");
}

/** The height of the row of Pilot's page that says the restart owed or done (T-167). */
const PILOT_NOTE_ROW = 44;
/** Whether Pilot's page of a host draws that row now (`console.pilotNote`, told by the head's copy): the layout leaves it room. */
function pilotNoteRow(host: string | undefined): boolean {
  try { return (shared("console.pilotNote") as Record<string, boolean> | undefined)?.[host ?? ""] === true; } catch { return false; }
}
/** Whether a project's Chat shows the terminal and the prompt because its conversation cannot be read (shared). */
function pilotFallback(host: string | undefined): boolean {
  return (shared("console.pilotFallback") as Record<string, boolean> | undefined)?.[host ?? ""] === true;
}

/** Why a project's conversation last failed to read (the engine's code, `shared`): the fallback's line depends on it. */
function unreadCode(host: string | undefined): string | undefined {
  return (shared("console.pilotUnread") as Record<string, string> | undefined)?.[host ?? ""];
}

function setUnreadCode(host: string | undefined, code: string | undefined) {
  const { [host ?? ""]: _old, ...others } = (shared("console.pilotUnread") as Record<string, string> | undefined) ?? {};
  if (_old === code) return;
  setShared("console.pilotUnread", code ? { ...others, [host ?? ""]: code } : others);
}

/** "1 sous-tâche", "3 sous-tâches". */
function subtasks(count: number): string {
  return count === 1 ? "1 sous-tâche" : `${count} sous-tâches`;
}
type Tone = "todo" | "done" | "fixed" | "pending";

/** Where a sub-task stands: the runtime's own status, and whether a request of it waits for the operator. */
export type SubtaskState = "todo" | "running" | "waiting" | "done";

export function subtaskState(ticket: Pick<PlanTicket, "id" | "status">, run: TicketRun | undefined, requests: readonly Request[]): SubtaskState {
  if (ticket.status === "done") return "done";
  if (requests.some((request) => request.ticketId === ticket.id && request.answer === undefined)) return "waiting";
  if (ticket.status === "in-dev") return "running";
  if (ticket.status === "ready") return "todo";
  // No status (an older engine): what this machine observed.
  return !run ? "todo" : run.steps.at(-1)?.endedAt ? "done" : "running";
}

/** What a fix fixes: its target's key, or none for an implementation. */
export function fixTarget(ticket: Pick<PlanTicket, "kind" | "fixes">, tickets: readonly Pick<PlanTicket, "id" | "key">[]): string | undefined {
  if (ticket.kind !== "fix" || !ticket.fixes) return undefined;
  return tickets.find((candidate) => candidate.id === ticket.fixes)?.key ?? ticket.fixes;
}

/** "0 sous-tâche terminée sur 3", "3 sous-tâches terminées sur 3". */
export function doneCount(states: readonly SubtaskState[]): string {
  const done = states.filter((state) => state === "done").length;
  return `${done} ${done > 1 ? "sous-tâches terminées" : "sous-tâche terminée"} sur ${states.length}`;
}

/** Whole minutes a step has taken; up to now while it runs. */
function spent(step: TicketStep): number {
  return Math.max(0, Math.round(((step.endedAt ? Date.parse(step.endedAt) : Date.now()) - Date.parse(step.startedAt)) / 60000));
}

/** "14:05". */
function hour(date: string): string {
  const at = new Date(date);
  return `${String(at.getHours()).padStart(2, "0")}:${String(at.getMinutes()).padStart(2, "0")}`;
}

/** A proposed answer in a conversation: muted once the operator wrote back, open while it waits, validated once kept. */
export interface Proposal {
  label: string;
  text: string;
  state: "old" | "open" | "validated";
}

/** A message of the agent: the question and its context, a proposal, or the line saying it is updating its proposal. */
export interface AgentSaid {
  from: "agent";
  title?: string;
  context?: string;
  proposal?: Proposal;
  waiting?: true;
}

/** What the operator wrote; `sent`: the answer the agent received, after which nothing more can be sent. */
export interface MeSaid {
  from: "me";
  text: string;
  sent?: true;
}

/** One message of a conversation (mockups etats/05, 05b, 08): the agent's on the left, the operator's on the right. */
export type Said = AgentSaid | MeSaid;

/**
 * A question of Pilot as a conversation: its first proposal, then each reply of the operator followed by the
 * proposal it brought back. Only the last proposal can still be validated; a validated question shows the answer kept.
 */
export function questionThread(question: Question): Said[] {
  const first: AgentSaid = { from: "agent", title: question.text, ...(question.context ? { context: question.context } : {}) };
  const said: Said[] = [first];
  const label = (index: number) => (index === 0 ? "Réponse proposée" : "Réponse mise à jour");
  let kept = false;
  for (let index = 0; index < Math.max(question.proposals.length, question.replies.length); index++) {
    const text = question.proposals[index];
    if (text !== undefined) {
      const last = index === question.proposals.length - 1 && question.replies.length <= index;
      // Kept only when the answer is that proposal: the runtime records the operator's own text as the answer.
      const validated = last && question.answer === text;
      kept ||= validated;
      const proposal: Proposal = { label: label(index), text, state: !last || question.answer !== undefined ? (validated ? "validated" : "old") : "open" };
      if (index === 0) first.proposal = proposal;
      else said.push({ from: "agent", proposal });
    }
    const reply = question.replies[index];
    if (reply !== undefined) said.push({ from: "me", text: reply });
  }
  if (question.answer !== undefined && !kept) {
    // An answer the proposals do not end on is the operator's own text: its bubble, never a proposal of Pilot.
    const mine = said.at(-1);
    if (mine?.from === "me" && mine.text === question.answer) mine.sent = true;
    else said.push({ from: "me", text: question.answer, sent: true });
  } else if (question.answer === undefined && question.replies.length > 0 && question.proposals.length <= question.replies.length) {
    said.push({ from: "agent", waiting: true }); // Pilot has the operator's reply and is updating its proposal
  }
  return said;
}

/**
 * An agent's request as a conversation (mockup etats/08): its question, the answer it recommends, then once answered
 * the operator's bubble. The recommendation can be kept only while the request is open.
 */
export function requestThread(request: Request): Said[] {
  const recommended = request.choices[0];
  const asked: AgentSaid = { from: "agent", title: request.text, ...(request.context ? { context: request.context } : {}),
    ...(recommended !== undefined ? { proposal: { label: "Réponse recommandée", text: recommended, state: request.answer === undefined ? "open" as const : "old" as const } } : {}) };
  return request.answer === undefined ? [asked] : [asked, { from: "me", text: request.answer, sent: true }];
}

// A field keeps the placeholder it was created with: one field per placeholder.
const FIELDS: Record<Field, string> = {
  request: "Ajoutez une précision…",
  answer: "Répondez à Pilot…",
  again: "Écrivez encore, Pilot ajuste sa réponse…",
  reply: "Répondez à l’exécuteur…",
  pilot: "Écrivez à Pilote…",
};

const STAGES: [Stage, string][] = [["prepare", "Préparer"], ["develop", "Développer"], ["test", "Tester"], ["validate", "Valider"]];
const STEPS = ["Demande", "Questions", "Spec", "Plan", "Développement"];
// The runtime's requests all come from executors; the contract still names other agents.
const ASKERS: Record<Request["from"], string> = { lead: "d’un agent", dev: "de l’exécuteur", reviewer: "du relecteur" };
/** The name an agent signs its messages with. */
const NAMES: Record<Request["from"], string> = { lead: "Agent", dev: "Exécuteur", reviewer: "Relecteur" };
const CLEAR = "#00000000";

function stageName(stage: Stage): string {
  return STAGES.find(([key]) => key === stage)?.[1] ?? stage;
}

// What the engine may take (workstation/console/engine/forge.ts and engine.ts). Change them with the engine.
// Each call of the protocol waits its verb's budget (VERBS, shared/src/workstation-api/verbs.ts) plus SSH_MARGIN_MS
// (workstation/src/services/host/rpc-client.ts). The screen cannot import them (it is installed as one file), so they are
// written here as the engine composes them; tests/console-screen.test.ts recomputes each maximum from VERBS and
// SSH_MARGIN_MS and fails if a delay below is under it.
/** SSH_MARGIN_MS: what a client adds to a verb's budget. */
const SSH_MARGIN = 15_000;
/** One call of a verb of that budget. */
const callOf = (budget: number) => budget + SSH_MARGIN;
/** A read (tickets.list, ticket.read, status, brief.read, pilot.messages, agents.read): 30 s. */
const READ = callOf(30_000);
/** A gesture (ticket.*, request.answer) and agents.write: 30 s. */
const GESTURE = callOf(30_000);
/** pilot.start and pilot.open: 180 s. pilot.send: 300 s, with hc's draft wait, startup retries and identity checks. */
const PILOT_START = callOf(180_000);
const PILOT_OPEN = callOf(180_000);
const PILOT_SEND = callOf(300_000);
/** Finding the host when none is named: `status` on every host of hosts.json, at once. */
const DISCOVERY = READ;
/** Reading a mission (`show()`): the ticket, then the team. */
const MISSION_READ = 2 * READ;
/**
 * An answer: the ticket, the mission, the gesture; when its answer says pilot-not-told, pilot.start and the
 * gesture once more; then the mission again. Only the answers count this sequence: the channel answers retry and
 * cancel with `wake: false`, so it never runs for them (the test checks the channel says so). The day another
 * gesture wakes the Pilot, add PILOT_START + GESTURE to its delay.
 */
const ANSWER = READ + MISSION_READ + GESTURE + PILOT_START + GESTURE + MISSION_READ;
/** Depositing a folder as a brief set: `forge briefs push` (180 s), then, after an ambiguous exit 1, one read of the set. */
const BRIEF_PUSH = 180_000 + READ;
/** What the screen adds on top: starting the engine's process, parsing, a slow machine. */
const MARGIN = 15_000;

/** The human's word on the spec or the split of a ticket prepared on a screen: approve it, or ask a change, at a version. */
const PREPARATION_ACTIONS: readonly Action[] = ["spec.validate", "spec.change", "plan.launch", "plan.start", "plan.option", "plan.change", "notebook.consolidate"];
export function preparationAction(file: PreparedFile, mode: "approve" | "change"): "spec.validate" | "spec.change" | "plan.launch" | "plan.change" {
  return file === "spec" ? (mode === "approve" ? "spec.validate" : "spec.change") : (mode === "approve" ? "plan.launch" : "plan.change");
}

/**
 * How long the screen waits for the engine, by action: beyond what the engine may legitimately take for it, so a
 * timeout never cuts an action in its normal time. Without a host alias the engine first finds the host.
 */
export function engineTimeout(action: Action, withAlias = true): number {
  const pick = withAlias || action === "projects.list" ? 0 : DISCOVERY;
  if (action === "missions.create") return pick + PILOT_OPEN + MISSION_READ + MARGIN; // 285 s with an alias
  if (action === "agents.restartPilot") return pick + PILOT_START + MARGIN; // 195 s
  if (action === "sync.run" || action === "host.reconnect") return pick + 170_000 + MARGIN; // forge sync's own 170 s, then 15 s
  if (action === "briefs.push") return pick + BRIEF_PUSH + MARGIN; // 225 s
  // Removing the script redoes the executors that played it (the command waits up to 30 min): beyond it, the outcome is unknown, never a refusal.
  if (action === "prepare.remove") return pick + 30 * 60_000 + MARGIN;
  if (action === "pilot.send") return pick + PILOT_SEND + MARGIN; // 315 s
  if (action === "questions.reply" || action === "questions.validate" || action === "requests.answer") return pick + ANSWER + MARGIN; // 510 s
  // A gesture on the preparation may start a stopped Pilot, as an answer does, then reads the ticket back.
  if (PREPARATION_ACTIONS.includes(action) || action === "tickets.comment") return pick + ANSWER + MARGIN; // a comment on a ticket in preparation may start a stopped Pilot
  if (action === "projects.list") return DISCOVERY + MARGIN; // 45 s
  if (action === "missions.show" || action === "develop.start" || action === "briefs.tickets" || action === "briefs.entries") return pick + MISSION_READ + MARGIN; // 90 s
  if (action === "tickets.retry" || action === "tickets.cancel" || action === "tickets.replace" || action === "tickets.pause" || action === "tickets.resume" || action === "tickets.cancelSubtask" || action === "tickets.depend" || action === "tickets.undepend" || action === "tickets.priority" || action === "agents.set" || action === "notebook.consolidate") return pick + GESTURE + MARGIN; // 45 s
  return pick + READ + MARGIN; // a list, an issue, the Pilot's conversation, the briefs, the agents: one read, 45 s
}

/**
 * What a gesture's reply means: done, refused (a draft may come back), or not known yet: the engine says so
 * (`outcome_unknown`, a write whose acknowledgement timed out) or the screen stopped waiting. Then the mission is read again.
 */
export function gestureOutcome(reply: Reply<Action>): "done" | "refused" | "unknown" {
  if ("data" in reply) return "done";
  return reply.error.code === "outcome_unknown" || timedOut(reply) ? "unknown" : "refused";
}

/** A ticket done or cancelled has nothing left to close (the engine's labels, from-runtime.ts). */
export function closedStatus(status: string): boolean {
  return status === "Terminé" || status === "Annulé";
}

/**
 * A ticket done or cancelled, from forge's own status (`phase`) when the engine gives it: a cancelled ticket that keeps
 * an open request reads « Attend votre réponse », and is closed all the same. Without it, from the label.
 */
export function closedIssue(issue: Pick<IssueSummary, "status" | "phase">): boolean {
  return issue.phase ? issue.phase === "done" || issue.phase === "cancelled" : closedStatus(issue.status);
}

/** The discreet line under the projects when `projects.list` served the last aliases it saved. */
export function projectsNote(stale: boolean): string {
  return stale ? "liste des projets : la dernière connue" : "";
}

/** What the screen says when the engine did not answer in time: the action may still have happened. */
export const TIMED_OUT = "Le moteur n’a pas répondu à temps : le résultat n’est pas encore connu.";

/** A reply that is the screen's own timeout, not the engine's refusal. */
export function timedOut(reply: Reply<Action>): boolean {
  return "error" in reply && reply.error.message === TIMED_OUT;
}

/** The screen's writes: a reply the engine did not give in a readable form leaves their result unknown, never refused. */
const WRITES: readonly Action[] = ["pilot.send", "requests.answer", "questions.validate", "questions.reply", "missions.create", "briefs.push", "prepare.remove", "tickets.retry", "tickets.cancel", "tickets.replace", "tickets.pause", "tickets.resume", "tickets.comment", "tickets.cancelSubtask", "tickets.depend", "tickets.undepend", "tickets.priority", "agents.set", "agents.restartPilot", "agents.dropRestart", "spec.validate", "spec.change", "plan.launch", "plan.start", "plan.option", "plan.change"];

/** What the screen says when the engine's reply to a write cannot be read (none, not JSON, not a reply). */
export const UNREADABLE_WRITE = "Le moteur n’a pas rendu de réponse lisible : le résultat n’est pas connu.";

/** What the screen says when the engine's `data` for a write is not the success its contract writes. */
export const ODD_SUCCESS = "Le moteur a rendu un succès d’une forme inattendue : le résultat n’est pas connu.";

const STAGE_NAMES = ["prepare", "develop", "test", "validate"];

/**
 * Whether a write's `data` is the success its contract writes (workstation/console/engine/contract.ts, `Results`), for the
 * target it was asked for: `null` for `pilot.send` and `tickets.retry`; the mission of the ticket asked, with its stage,
 * for an answer and an opening; the set on the host asked, with `pilotNotified` absent or false, for a deposit. Any other
 * form (`{"data": false}`, a field missing, another ticket) is no success: its result is unknown.
 */
export function contractSuccess(action: Action, payload: unknown, data: unknown): boolean {
  const asked = (isRecord(payload) ? payload : {}) as { host?: unknown; issueKey?: unknown; questionId?: unknown; requestId?: unknown; folder?: unknown; name?: unknown };
  const sameHost = (one: Record<string, unknown>) => one.host === undefined || asked.host === undefined || one.host === asked.host;
  const mission = (one: unknown): one is Record<string, unknown> => isRecord(one) && typeof one.issueKey === "string" && one.issueKey === asked.issueKey
    && typeof one.title === "string" && STAGE_NAMES.includes(one.stage as string) && (one.host === undefined || typeof one.host === "string") && sameHost(one);
  if (action === "pilot.send" || action === "tickets.retry" || action === "tickets.cancel" || action === "tickets.replace" || action === "tickets.cancelSubtask" || action === "tickets.depend" || action === "tickets.undepend" || action === "tickets.priority") return data === null;
  if (action === "agents.restartPilot") return isRecord(data) && typeof data.working === "boolean";
  if (action === "agents.dropRestart") return isRecord(data) && typeof data.dropped === "boolean";
  if (action === "notebook.consolidate") return isRecord(data) && typeof data.pending === "number" && typeof data.running === "boolean" && typeof data.already === "boolean" && sameHost(data);
  if (action === "agents.set") return isRecord(data) && isRecord(data.roles) && isRecord(data.tickets);
  if (action === "missions.create") return mission(data);
  if (action === "requests.answer") {
    // The mission as the contract writes it (`MissionDetail`), and the request asked as a whole `Request`.
    const request = (one: unknown) => isRecord(one) && one.id === asked.requestId && ["lead", "dev", "reviewer"].includes(one.from as string)
      && typeof one.text === "string" && typeof one.context === "string" && Array.isArray(one.choices) && one.choices.every((choice) => typeof choice === "string");
    return mission(data) && Array.isArray(data.questions) && Array.isArray(data.details) && isRecord(data.development)
      && Array.isArray(data.development.tickets) && Array.isArray(data.development.requests) && data.development.requests.some(request);
  }
  if (action === "questions.reply" || action === "questions.validate") {
    return mission(data) && Array.isArray(data.questions) && data.questions.some((one) => isRecord(one) && one.id === asked.questionId);
  }
  if (PREPARATION_ACTIONS.includes(action) || action === "tickets.pause" || action === "tickets.resume" || action === "tickets.comment") return mission(data) && Array.isArray(data.questions);
  if (action === "prepare.remove") return isRecord(data) && data.removed === true && Array.isArray(data.executors) && sameHost(data);
  if (action === "briefs.push") {
    // The set asked: the name given, else the folder's in lower case, as forge derives it (`depositBrief`).
    const set = typeof asked.name === "string" && asked.name ? asked.name : typeof asked.folder === "string" ? setOfFolder(asked.folder) : undefined;
    return isRecord(data) && typeof data.host === "string" && typeof data.set === "string" && data.set !== "" && sameHost(data)
      && (set === undefined || data.set === set) && (data.pilotNotified === undefined || data.pilotNotified === false);
  }
  return true;
}

/** The set forge makes of a folder without a name: its last part in lower case. */
export function setOfFolder(folder: string): string {
  return (folder.replace(/\/+$/, "").split("/").at(-1) ?? "").toLowerCase();
}

/**
 * A write's success envelope exactly as the contract writes it (`Reply`): `data`, with `warnings` (what the runtime said
 * besides, such as a Pilot not told: the gesture is done), and, but for `pilot.send`, at most `problems` (strings) and
 * `stale: true`; never beside an `error`, nor with any other member.
 */
export function successEnvelope(action: Action, reply: Record<string, unknown>): boolean {
  const allowed = action === "pilot.send" ? ["data", "warnings"] : ["data", "problems", "stale", "warnings"];
  return "data" in reply && Object.keys(reply).every((name) => allowed.includes(name))
    && (reply.problems === undefined || (Array.isArray(reply.problems) && reply.problems.every((one) => typeof one === "string")))
    && (reply.stale === undefined || reply.stale === true)
    && (reply.warnings === undefined || (Array.isArray(reply.warnings)
      && reply.warnings.every((one) => isRecord(one) && typeof one.code === "string" && typeof one.message === "string")));
}

/** A reply as the contract writes it: data, or an error with its code and message. */
function isReply(value: unknown): boolean {
  if (!isRecord(value)) return false;
  if ("data" in value) return true;
  return isRecord(value.error) && typeof value.error.code === "string" && typeof value.error.message === "string";
}

// ---- the agents' settings (forge agents) ---------------------------------------
export const TOOL_NAMES: Record<AgentProfile["agent"], string> = { claude: "Claude Code", codex: "Codex", opencode: "OpenCode" };
export const AGENT_EFFORTS: AgentEffort[] = ["low", "medium", "high", "xhigh", "max"];
/** Each tool's efforts: Codex's model_reasoning_effort stops at xhigh; OpenCode's are its models' variants. */
const EFFORTS_OF: Record<AgentProfile["agent"], AgentEffort[]> = { claude: AGENT_EFFORTS, codex: ["low", "medium", "high", "xhigh"], opencode: AGENT_EFFORTS };
const NO_LOGIN: Record<AgentProfile["agent"], string> = {
  claude: "Pas de token Claude sur l’hôte : forge add claude",
  codex: "Pas de connexion Codex sur l’hôte : forge add codex",
  opencode: "Pas de connexion OpenCode sur l’hôte : forge add opencode",
};
const EFFORT_NAMES: Record<AgentEffort, string> = { low: "bas", medium: "moyen", high: "haut", xhigh: "très haut", max: "max" };
export const ROLE_NAMES: Record<AgentRole, string> = { pilot: "Pilote", dev: "Développement", qa: "QA" };

/** "Codex · gpt-6.2-sol · effort haut", "Claude Code · modèle par défaut". */
export function profileLine(p: AgentProfile): string {
  return `${TOOL_NAMES[p.agent]} · ${p.model ?? "modèle par défaut"}${p.effort ? ` · effort ${EFFORT_NAMES[p.effort]}` : ""}`;
}

/** The models offered for a profile's tool; the one it names stays offered even when the list lacks it. */
export function modelChoices(view: AgentsView, p: AgentProfile): string[] {
  const names = (view.models?.[p.agent] ?? []).map((m) => m.name);
  return p.model && !names.includes(p.model) ? [...names, p.model] : names;
}

/** The efforts a profile may take: those its model supports when the list knows it, else all. */
export function effortChoices(view: AgentsView, p: AgentProfile): AgentEffort[] {
  const known = p.model ? view.models?.[p.agent]?.find((m) => m.name === p.model) : undefined;
  const tool = EFFORTS_OF[p.agent];
  return known && known.efforts.length > 0 ? tool.filter((e) => known.efforts.includes(e)) : tool;
}

/**
 * A profile after one choice. Another tool drops the model (the names are the tool's own); another model drops an
 * effort it does not support.
 */
export function nextProfile(view: AgentsView, p: AgentProfile, change: { agent: AgentProfile["agent"] } | { model: string | null } | { effort: AgentEffort | null }): AgentProfile {
  if ("agent" in change) {
    if (change.agent === p.agent) return p;
    return { agent: change.agent, model: null, effort: p.effort && EFFORTS_OF[change.agent].includes(p.effort) ? p.effort : null };
  }
  if ("model" in change) {
    const next = { ...p, model: change.model };
    return next.effort && !effortChoices(view, next).includes(next.effort) ? { ...next, effort: null } : next;
  }
  return { ...p, effort: change.effort };
}

/** The container a running session belongs to, as the operator says it. */
export function runningName(container: string): string {
  if (container === "agent-control") return "Pilote";
  const executor = /^agent-executor-(\d+)$/.exec(container);
  return executor ? `Exécuteur ${executor[1]}` : container;
}

// ---------------------------------------------------------------- the engine that stays open (T-54.2)
// A mod can run a program and read or write a file, not talk to a running program. So the engine is started once,
// detached (`engine.sh serve <dir>`), and each request is a file in <dir> that the engine answers with another
// (engine/spool.ts says the names and shapes; tests/console-engine-link.test.ts runs this side against the real
// engine). The engine stops by itself when no copy of the screen has beaten for a while.

export type LinkIO = {
  exec(command: string, args: string[], timeout: number): Promise<void>;
  read(path: string): Promise<string | null>;
  write(path: string, text: string, expected: string | null): Promise<void>;
  now(): number;
  sleep(ms: number): Promise<void>;
};
/** What an ask came to: the engine's reply; no answer in time; lost with the engine (a write may have happened); or never sent. */
export type Asked = { reply: unknown } | { timedOut: true } | { lost: true } | { down: true };
type Wait = { reply: unknown } | { timedOut: true } | { died: true; taken: boolean };

const LINK = { aliveStaleMs: 7000, pollMs: 30, startWaitMs: 8000, retryAfterFailureMs: 10000, checkEvery: 10 };
export const RELAUNCHED = "Le moteur de la console s’était arrêté : un autre a été lancé.";
export const ENGINE_LOST = "Le moteur s’est arrêté pendant l’envoi : le résultat n’est pas connu.";
export const ENGINE_LOST_READ = "Le moteur s’est arrêté avant de répondre. Réessayez.";
export const ONE_BY_ONE = "Le moteur de la console n’a pas pu rester ouvert : chaque lecture lance un programme, et sera plus lente.";

export const CODE_SCREEN = (launch: string) => `Le code de la console est plus ancien que celui du clone. Relancez ${launch} : elle recharge ses écrans, sans tout quitter, et le moteur repart avec elle.`;
/** The common strip's notes (T-167): two distinct sentences, and what "Relancer la console" says once done or failed. */
export const CODE_OLDER = "Le code de la console est plus ancien que celui du clone.";
export const HOST_NEWER = "L’hôte est plus récent que le clone de ce poste : forge update, depuis cette machine, le met à jour.";
export const CONSOLE_RELOADED = "Les écrans sont réinstallés : l’application les recharge d’elle-même, sans quitter ; le moteur plus ancien se retire seul et repart à la requête suivante. La console ne se rouvre pas à la même page : celle où vous étiez reste en place.";
export const CONSOLE_NOT_RELOADED = "La réinstallation des écrans a échoué : l’application garde ceux déjà installés (la dernière version valide). Relancez launch.sh dans un terminal pour la raison.";
/** What Pilot's page says after "Ne pas relancer". */
export const PILOT_NOTE_DROPPED = "Le Pilote garde ses anciennes consignes : rien ne le relancera, jusqu’à une mise à jour qui change ses consignes. Pour le relancer à la main : forge pilot --fresh.";
/** What the pending row says: the last gesture's outcome while it lasts (a refusal must show), else the note itself. */
export function pilotPendingLine(view: PilotRestartView, said: { text: string; warn: boolean } | null, now: number): { text: string; warn: boolean } {
  if (said !== null) return { text: said.text, warn: said.warn };
  return { text: pilotNoteText(view, now), warn: view.kind === "pending" && view.since !== null };
}
/** The row of Pilot's page about its restart (T-167): owed (and since when, past the host's bound), or done. */
export function pilotNoteText(view: PilotRestartView, now: number): string {
  if (view.kind === "done") return `Le Pilote est reparti sur ses consignes neuves (${receivedText(view.at, now)}).`;
  if (view.since !== null) return `À relancer depuis ${receivedText(view.since, now)} : le Pilote n’a pas été au repos depuis. Rien n’est forcé.`;
  return "À relancer pour appliquer la mise à jour, dès qu’il aura fini.";
}
export const CODE_ENGINE = "Le moteur de la console est plus ancien que le clone : il se relance seul dès qu’il n’a plus de demande en cours.";

/**
 * Which of the console's two codes is older than the clone's. The engine says the stamp it started with (`code`) and the clone's
 * as it last looked (`now`); the screen knows the stamp it was installed with. A side that cannot say (an older engine, a screen
 * installed before stamps) is taken as current: the console never claims a change it cannot show.
 */
export function codeVerdict(screen: string | null, alive: { code?: unknown; now?: unknown } | null): "current" | "screen" | "engine" | "both" {
  if (alive === null || typeof alive.now !== "string") return "current";
  const screenOld = screen !== null && screen !== alive.now;
  const engineOld = typeof alive.code === "string" && alive.code !== alive.now;
  return screenOld && engineOld ? "both" : screenOld ? "screen" : engineOld ? "engine" : "current";
}

/** What the host dates (T-167): an ISO instant, or nothing; any other text from a host is never drawn. */
const ISO_INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/;
const instantOf = (value: unknown): string | null => typeof value === "string" && ISO_INSTANT.test(value) && Number.isFinite(Date.parse(value)) ? value : null;

/** How long the page keeps saying that the Pilot started again on its new instructions. */
export const RESTART_DONE_SHOWN_MS = 24 * 3_600_000;

/**
 * What Pilot's page says of the restart the host owes (T-167): `pending` (the note: its date, null when the host does not know it;
 * `since` once the host's bound passed; `canDrop` when the host announces "do not restart"), or `done` (the host's time of the last
 * fresh start, kept a day). A host or an engine that says nothing gives null: the page stays as it was.
 */
export type PilotRestartView = { kind: "pending"; at: string | null; since: string | null; canDrop: boolean } | { kind: "done"; at: string };
export function pilotRestartView(member: Pick<TeamMember, "pilotRestart"> | undefined, now: number): PilotRestartView | null {
  const state = member?.pilotRestart;
  if (!state) return null;
  if (state.pending) return { kind: "pending", at: instantOf(state.pending.at), since: instantOf(state.pending.since), canDrop: state.canDrop === true };
  const last = instantOf(state.last);
  return last !== null && now - Date.parse(last) < RESTART_DONE_SHOWN_MS ? { kind: "done", at: last } : null;
}

/** The two things the common bar can say about the console's code (T-167); distinct, and the gesture goes with the first only. */
export type CodeNote = "console-older" | "host-newer";
export function codeNotes(verdict: "current" | "screen" | "engine" | "both" | undefined, projects: readonly Pick<Project, "hostNewer">[] | null | undefined): CodeNote[] {
  return [...(verdict !== undefined && verdict !== "current" ? ["console-older" as const] : []), ...(projects?.some((one) => one.hostNewer === true) ? ["host-newer" as const] : [])];
}

const jsonOf = (text: string | null): Record<string, unknown> | null => {
  try {
    const v: unknown = text === null ? null : JSON.parse(text);
    return typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
  } catch { return null; }
};

/**
 * One copy's link to the console's engine. States: `closed` (never looked), `starting` (the engine was asked to start),
 * `open` (its heartbeat is fresh), `dead` (it was seen up and went silent, or would not start). A death is said once,
 * by `say`, when another engine (this copy's launch, or a sister copy's) replaces it.
 */
export class EngineLink {
  state: "closed" | "starting" | "open" | "dead" = "closed";
  token: string | null = null;
  private launching: Promise<boolean> | null = null;
  private failedAt = -Infinity;
  private counter = 0;
  private beaten: string | null = null;
  /** This screen's installed stamp (undefined: not read yet; null: none). */
  private stamp: string | null | undefined = undefined;
  private toldScreen: string | null = null;
  private toldEngine: string | null = null;
  /** The engine known is leaving because its code is older: its successor is not a surprise. */
  private retiring = false;

  private readonly code: { stampFile: string; launch: string } | null;
  private readonly io: LinkIO;
  private readonly dir: string;
  private readonly engine: string;
  readonly view: string;
  private readonly say: (text: string) => void;

  constructor(io: LinkIO, dir: string, engine: string, view: string, say: (text: string) => void = () => {}, code: { stampFile: string; launch: string } | null = null) {
    this.code = code;
    this.io = io;
    this.dir = dir;
    this.engine = engine;
    this.view = view;
    this.say = say;
  }

  private file = (name: string) => `${this.dir}/${name}`;

  /** The token of the engine that is up, or null. A token that is not the one known is a replacement: said once. */
  private async look(): Promise<string | null> {
    const alive = jsonOf(await this.io.read(this.file("engine.alive")).catch(() => null));
    const fresh = alive !== null && typeof alive.token === "string" && typeof alive.at === "number" && this.io.now() - alive.at <= LINK.aliveStaleMs;
    if (!fresh) {
      if (this.state === "open") this.state = "dead";
      return null;
    }
    const token = alive.token as string;
    if (this.token !== null && this.token !== token) {
      if (!this.retiring) this.say(RELAUNCHED);
      this.retiring = false;
    }
    this.token = token;
    await this.checkCode(alive, token);
    this.state = "open";
    return token;
  }

  /** Says once what is older than the clone: the screens once per clone's stamp, an engine once. */
  private async checkCode(alive: Record<string, unknown>, token: string): Promise<void> {
    if (this.code === null) return;
    if (this.stamp === undefined) this.stamp = (jsonOf(await this.io.read(this.code.stampFile).catch(() => null))?.stamp as string | undefined) ?? null;
    const verdict = codeVerdict(this.stamp, alive);
    if ((verdict === "screen" || verdict === "both") && this.toldScreen !== alive.now) {
      this.toldScreen = alive.now as string;
      this.say(CODE_SCREEN(this.code.launch));
    } else if (verdict === "engine" && this.toldEngine !== token) this.say(CODE_ENGINE);
    if (verdict === "engine" || verdict === "both") { this.toldEngine = token; this.retiring = true; }
  }

  /**
   * Which of the console's codes is older than the clone, as it stands (the common bar draws it, as long as it holds): read without
   * saying anything and without touching the engine. null: no stamp to compare (no engine up, an older one, no code stamp).
   */
  async codeStatus(): Promise<"current" | "screen" | "engine" | "both" | null> {
    if (this.code === null) return null;
    const alive = jsonOf(await this.io.read(this.file("engine.alive")).catch(() => null));
    if (alive === null || typeof alive.at !== "number" || this.io.now() - alive.at > LINK.aliveStaleMs) return null;
    if (this.stamp === undefined) this.stamp = (jsonOf(await this.io.read(this.code.stampFile).catch(() => null))?.stamp as string | undefined) ?? null;
    return codeVerdict(this.stamp, alive);
  }

  /** The engine is up (started if it was not): false when it could not be, and is not tried again for a while. */
  async ensure(): Promise<boolean> {
    if (await this.look() !== null) return true;
    if (this.io.now() - this.failedAt < LINK.retryAfterFailureMs) return false;
    this.launching ??= this.launch().finally(() => { this.launching = null; });
    return this.launching;
  }

  private async launch(): Promise<boolean> {
    this.state = "starting";
    try { await this.io.exec("sh", [this.engine, "serve", this.dir], 15000); } catch { /* seen below: it is up or it is not */ }
    const until = this.io.now() + LINK.startWaitMs;
    while (this.io.now() < until) {
      if (await this.look() !== null) return true;
      await this.io.sleep(50);
    }
    this.state = "dead";
    this.failedAt = this.io.now();
    return false;
  }

  private async wait(id: string, token: string, deadline: number): Promise<Wait> {
    const reply = async () => {
      const res = jsonOf(await this.io.read(this.file(`res-${id}.json`)).catch(() => null));
      return res !== null && res.id === id && "reply" in res ? { reply: res.reply } : null;
    };
    for (let n = 1; ; n++) {
      const got = await reply();
      if (got !== null) return got;
      if (this.io.now() >= deadline) return { timedOut: true };
      if (n % LINK.checkEvery === 0 && await this.look() !== token) {
        // The engine this request was for is gone (or replaced): its last word first, then whether it ever took the request.
        const late = await reply();
        if (late !== null) return late;
        return { died: true, taken: await this.io.read(this.file(`req-${id}.json`)).catch(() => null) === null };
      }
      await this.io.sleep(LINK.pollMs);
    }
  }

  /**
   * One request, several may be in flight. A read whose engine dies is sent again to the next one (once); a write that the
   * dead engine had taken is `lost` (it may have happened), one it never took is sent again.
   */
  async ask(action: string, payload: unknown, opts: { write: boolean; timeoutMs: number }): Promise<Asked> {
    const deadline = this.io.now() + opts.timeoutMs;
    for (let attempt = 0; attempt < 2; attempt++) {
      if (!await this.ensure()) return { down: true };
      const token = this.token!;
      const id = `${this.view}-${++this.counter}`;
      try {
        await this.io.write(this.file(`req-${id}.json`), JSON.stringify({ v: 1, id, engine: token, action, payload }), null);
      } catch { return { down: true }; } // nothing was written: the request was never sent
      const out = await this.wait(id, token, deadline);
      if ("reply" in out || "timedOut" in out) return out;
      if (opts.write && out.taken) return { lost: true };
    }
    return { lost: true };
  }

  /** This copy's heartbeat: while one is fresh the engine stays; each copy has its own file, so none ever disputes another's. */
  async beat(): Promise<void> {
    const text = String(this.io.now());
    try {
      await this.io.write(this.file(`beat-${this.view}`), text, this.beaten);
      this.beaten = text;
    } catch {
      this.beaten = await this.io.read(this.file(`beat-${this.view}`)).catch(() => null); // the next beat writes over what is there
    }
  }
}

let link: EngineLink | null = null;
let timer: { after(ms: number, handler: (cx: any) => void): unknown } | null = null;
let oneShot = false;
let toldOneByOne = false;

/** Tests of the screen run their own engine, one action per call (`engine.sh <action>`), as before. */
export function useOneShotEngine(): void { oneShot = true; }

function engineLink(): EngineLink {
  if (link === null) {
    const io: LinkIO = {
      exec: async (command, args, timeout) => { await exec(command, args, { timeout }); },
      read: (path) => readTextFile(path),
      write: async (path, text, expected) => { await writeTextFile(path, text, expected); },
      now: () => Date.now(),
      sleep: (ms) => new Promise<void>((resolve) => { if (timer) timer.after(ms, () => resolve()); else void exec("/bin/sleep", [String(ms / 1000)]).then(() => resolve(), () => resolve()); }),
    };
    // Said by the page's copy only: the other copies see the same death and keep quiet.
    const say = (props() as { part?: string }).part === undefined || (props() as { part?: string }).part === "page"
      ? (text: string) => { notify({ title: "Console", body: text, level: "warning" }); } : () => {};
    const { engine } = props() as { engine: string };
    link = new EngineLink(io, `${appHome()}/engine`, engine, Math.random().toString(36).slice(2, 10), say,
      { stampFile: `${appHome()}/mods/console/code.json`, launch: `${engine.replace(/[^/]*$/, "")}launch.sh` });
  }
  return link;
}

/** Called from `init` of every copy: gives the link its timer, and beats while the console is open. */
function keepEngineOpen(cx: Pick<Context, "timer">, open: boolean): void {
  if (oneShot) return;
  timer = cx.timer as unknown as typeof timer;
  const l = engineLink();
  cx.timer.every(2000, () => { void l.beat(); });
  void l.beat();
  if (open) void l.ensure(); // the page opens it: the first read does not wait for it to start
}

/**
 * The arguments of one engine program: the payload (it can carry the preview's values) is written in the engine's
 * private folder (mode 700) and named by `@<file>`, never put on the command line, which any process of the machine reads.
 * The engine reads the file once and removes it.
 */
export async function oneShotArgv(engine: string, action: string, payload: unknown): Promise<string[]> {
  const dir = `${appHome()}/engine`;
  await exec("mkdir", ["-p", dir]);
  await exec("chmod", ["700", dir]);
  const file = `${dir}/request-${Math.random().toString(36).slice(2, 12)}.json`;
  await writeTextFile(file, JSON.stringify(payload), null);
  return [engine, action, `@${file}`];
}

/** The engine's answer text for an action, or the error it comes to; one-shot when the engine cannot stay open. */
async function runEngine(action: Action, payload: unknown, timeout: number, write: boolean): Promise<{ stdout: string } | { error: { code: string; message: string } }> {
  if (!oneShot) {
    const asked = await engineLink().ask(action, payload, { write, timeoutMs: timeout });
    if ("reply" in asked) return { stdout: JSON.stringify(asked.reply) };
    if ("timedOut" in asked) return { error: { code: write ? "outcome_unknown" : "failed", message: TIMED_OUT } };
    if ("lost" in asked) return { error: write ? { code: "outcome_unknown", message: ENGINE_LOST } : { code: "failed", message: ENGINE_LOST_READ } };
    if (!toldOneByOne) {
      toldOneByOne = true;
      notify({ title: "Console", body: ONE_BY_ONE, level: "warning" });
    }
  }
  const started = Date.now();
  try {
    const { engine } = props() as { engine: string };
    const argv = await oneShotArgv(engine, action, payload);
    try {
      const { stdout } = await exec("sh", argv, { timeout });
      return { stdout };
    } finally {
      // The engine removes the file once it has read it; one that never started leaves nothing behind.
      await exec("rm", ["-f", argv[2]!.slice(1)]).catch(() => {});
    }
  } catch {
    // exec rejects on its timeout as on any failure to run: the time spent tells them apart.
    if (Date.now() - started >= timeout - 1000) return { error: { code: write ? "outcome_unknown" : "failed", message: TIMED_OUT } };
    // A write whose process could not be run or was killed may still have happened: its result is not known.
    return { error: write ? { code: "outcome_unknown", message: UNREADABLE_WRITE } : { code: "failed", message: "Console n’a pas pu lire la réponse de son moteur." } };
  }
}

async function call<A extends Action>(action: A, payload: Payloads[A]): Promise<Reply<A>> {
  const timeout = engineTimeout(action, typeof (payload as { host?: unknown }).host === "string");
  const write = WRITES.includes(action);
  const ran = await runEngine(action, payload, timeout, write);
  if ("error" in ran) return { error: ran.error } as Reply<A>;
  const stdout = ran.stdout;
  let reply: unknown;
  try {
    reply = JSON.parse(stdout);
  } catch {
    reply = undefined;
  }
  // A write's success only in the exact form its contract writes: any other `data` leaves its result unknown.
  if (isReply(reply) && write && "data" in (reply as object)
    && (!successEnvelope(action, reply as Record<string, unknown>) || !contractSuccess(action, payload, (reply as { data: unknown }).data))) {
    return { error: { code: "outcome_unknown", message: ODD_SUCCESS } };
  }
  if (isReply(reply)) return reply as Reply<A>;
  // Empty output, unreadable JSON, a shape that is no reply: a refusal only when the engine says so, never by default.
  return { error: write ? { code: "outcome_unknown", message: UNREADABLE_WRITE } : { code: "failed", message: "Console n’a pas pu lire la réponse de son moteur." } };
}

export default class Console extends View {
  page: Page = "issues";
  /** Where the operator was on each server, to come back to it from the rail: the page, and the ticket when it was one. */
  left = new Map<string, { page: Page; ticket?: string; scope: Console["scope"] }>();
  issues: IssueSummary[] | null = null;
  issuesError = "";
  missions: Mission[] | null = null;
  missionsError = "";
  /**
   * What each host's lists said, by host ("" for the only host of an older engine): each host is read on its own,
   * shown as soon as it answers, and read again on the timer, so a host that comes back appears by itself.
   */
  hostLists = new Map<string, HostLists>();
  /** The readings on their way ("issues:host", "missions:host", "projects"): one at a time each. */
  inflight = new Set<string>();
  ticks = 0;
  /** One project per host (`projects.list`); null until read. */
  projects: Project[] | null = null;
  projectsError = "";
  /** The projects are the last aliases the engine saved: its discovery failed this time. */
  projectsStale = false;
  /** The project whose issues and missions the Issues and Development pages show; none: the first reachable. */
  project: string | undefined = undefined;
  /** The server chosen on the rail; null: all of them. It narrows the Inbox and the projects of the side menu. */
  server: string | null = null;
  /** The projects whose menu the operator left unfolded; null: untouched, the one on screen. */
  opened: string[] | null = null;
  /** What Issues and Development list: every project's (the general entries), or the one on screen's (its own menu). */
  scope: "all" | "project" = "all";
  /** The last gesture carried out led nowhere: its server left, or is not the one chosen on the rail. */
  refused = false;
  /** The hosts of the last fresh inventory (none yet: every known one): the servers offered. Older aliases are still read. */
  freshHosts: string[] | null = null;
  /** The Inbox as the page copy told it (the rail and the side menu). */
  inboxTold: Pick<InboxItem, "id" | "host">[] = [];
  /** What forge said about its lists as a whole (`problems` beside `data`), shown even when a list is empty. */
  issuesProblems: string[] = [];
  missionsProblems: string[] = [];
  opens = 0;
  requested = "";
  issue: IssueDetail | null = null;
  /** Why the issue could not be read. */
  issueError = "";
  /** Why the operator's last gesture failed; shown in the composer. */
  requestError = "";
  /** The ticket whose Close was pressed once (the next press confirms), or whose cancellation is on its way. */
  closing: { key: string; host: string | undefined; phase: "confirm" | "sending" } | null = null;
  /** T-56: the human asks for the replacement of a ticket in review (ticket.replace); a first press asks, the second sends. */
  replacing: { key: string; host: string | undefined; phase: "confirm" | "sending" } | null = null;
  replaceError = "";
  /** T-151: the pause (ticket.pause) and the resume (ticket.resume) of a ticket send at once (both are taken back). */
  pausing: { key: string; host: string | undefined; phase: "sending"; verb: "pause" | "resume" } | null = null;
  pauseError = "";
  /** T-151: the comment typed on a ticket, the ticket it is on its way to, and the gesture id of the last send (kept while its outcome is unknown, so a second send is a replay). */
  commentText: InputState | null = null;
  commenting: string | null = null;
  commentGesture: { text: string; id: string } | null = null;
  commentError = "";
  /** Why the last Close failed, or that its result is not known; shown beside the button. */
  closeError = "";
  /** T-48: the human cancels a sub-task under way: which one, its reason typed, then a yes (ticket.cancel-subtask). */
  cancelSub: { key: string; host: string | undefined; phase: "pick" | "reason" | "sending"; subtask?: string } | null = null;
  cancelSubError = "";
  cancelSubReason: InputState | null = null;
  /** What a ticket waits for (T-12): the ticket whose list of tickets to wait for is open, and why the last change failed. */
  waitsMenu: { key: string; host: string | undefined } | null = null;
  waitsError = "";
  /** The priority being sent for a ticket (the buttons wait meanwhile), and why the last change failed. */
  prioritizing: { key: string; host: string | undefined } | null = null;
  priorityError = "";
  /** The open mission as the engine knows it: Pilot's questions and the answers. */
  detail: MissionDetail | null = null;
  /** The step the operator chose to look at; none: the one the preparation has reached. */
  tab: Tab | "" = "";
  /** Orders the engine's answers about a mission's stage; see `staged`. */
  clock = 0;
  stamps = new Map<string, number>();
  /** The sub-task the operator is looking at; none: the overview of the step. */
  ticket = "";
  /** How many times the operator chose a step: a gesture's answer never undoes a choice made meanwhile. */
  choices = 0;
  /**
   * The delivery of each ticket (host and key): the gesture starting, its error, its terminals, the reading under way
   * (its stack state and mark file) and the stack state whose reading ended well. Nothing of it leaks to another ticket.
   */
  /** The window of the last Voir, open until the server's page reaches the browser. */
  deliveries = new Map<string, { starting?: Gesture; error?: string; host?: string; previewTitle?: string; terminals: { fetch?: string; ship?: string; preview?: string } }>();
  /** Tickets whose Voir autoPreview already started (spec 2026-12-14 §3): once per ticket, never again. */
  autoPreviewed = new Set<string>();
  /** A preview gesture held for the operator's yes: another delivery's preview runs on the same host, and starting this one ends it. */
  previewHeld: { id: string; host: string; kind: "main"; argv: string[] } | { id: string; host: string; kind: "voir"; detail: MissionDetail } | null = null;
  /** The stop of the running preview, held for the operator's yes, and a stop's failure until the preview ends. */
  previewStopHeld: { id: string; host: string; address: string; label: string } | null = null;
  previewStopError: { text: string; host: string } | null = null;
  /** The host of the ticket on screen, as its list gave it; none with a single host. */
  requestedHost: string | undefined = undefined;
  /** The agent's request the operator chose to look at; none: the first one still open. */
  asked = "";
  /** `asked` was chosen on purpose (a click, the answer just sent): shown even once answered, until a new request comes. */
  askedExplicit = false;
  /** The operator stepped away from a request's conversation to see the board and the report; back with "Répondre". */
  away = false;
  /** The capture of the QA shown whole in the Test tab (T-181.2): its identifier, or none. */
  zoomedCapture = "";
  /** The question the operator chose to look at; none: the first one still open. */
  viewing = "";
  /** Pilot's field, in the copies that draw it: several lines. */
  pilotArea: TextareaState | undefined;
  /** The fields; Pilot's holds several lines (Shift+Enter), the others one. */
  inputs: Partial<Record<Exclude<Field, "pilot">, InputState>> & { pilot?: InputState | TextareaState } = {};
  /** The request or question each answer field shows now, as last drawn: what a text typed in it is for. */
  shown: Partial<Record<Field, DraftTarget>> = {};
  /** The ticket whose Demande page last drew the précision field, and the ticket the field's text was typed for. */
  shownRequest = "";
  requestFor: string | undefined = undefined;
  /** The attempt whose text a field holds untouched since it was sent or taken up: only that attempt's arrival empties it. */
  fieldFrom: Partial<Record<Field, string>> = {};
  /** The text the store kept for a field's addressee when this field was last in step with it (written or taken back here). */
  keptSeen: Partial<Record<Field, string>> = {};
  /** The tickets whose retry forge acknowledged, with the clock of that answer: no other retry before a reading asked after it. */
  /** Counts the brief deposits of this copy: a late answer of an earlier one never writes over a later one's lines. */
  briefTurn = 0;
  /** The "+" menu: the brief deposit under way or its result (a set's files), told plainly. */
  brief: {
    state: "idle" | "picking" | "naming" | "sending" | "checking" | "unsettled" | "done" | "unknown" | "refused"; text: string; files: { path: string; bytes: number; text: boolean }[];
    folder?: string; notice?: string;
    /** The set's files were read (an empty list then means an empty set). */
    listed?: boolean;
    /** `unsettled`: the set to read again before another deposit, on its host. */
    set?: string; host?: string;
  } = { state: "idle", text: "", files: [] };
  /** The set name of a brief whose folder name is not one: proposed, editable before the deposit. */
  briefName: InputState | null = null;
  /** The text of a change asked on the spec or the split, and which of the two its form is open for. */
  changeText: InputState | null = null;
  changeOpen: PreparedFile | null = null;
  /** A gesture on the preparation on its way, for the ticket it was sent for: no second one until its answer. */
  prepSending: string | null = null;
  /** The launch of a ready ticket (T-136): sent at once (a launched ticket is paused or cancelled); one at a time. */
  launching: { key: string; host: string | undefined } | null = null;
  launchError = "";
  /** The approval of a changed plan (T-164.2) waiting for « Oui » : the ticket, its host and the version it was asked at. */
  planApproving: { key: string; host: string | undefined; version: number } | null = null;
  /** The ticket of a new conversation waiting for the operator's confirmation in the "+" menu, and the host it was chosen on. */
  confirmFresh = "";
  /** What the Pilot field last held as this copy knows it (typed, or put back by the screen); undefined: not known. */
  pilotSeen = "";
  /** Herdr removed this copy (another one replaces it): its late answers still land, its fields write nothing. */
  closed = false;
  /** The owner the Pilot field's text was last kept under by this copy. */
  pilotHeld: string | undefined = undefined;
  confirmHost = "";
  /**
   * The conversation this copy last drew (its host and UUID, null: none named): what the operator sees, as distinct from
   * the last one a poll read. A keystroke binds the text to it; a reading that names another waits for the next drawing.
   */
  drawnTalk: { host: string; conversation: string | null } | undefined = undefined;
  /** Pilot's conversation as the engine last gave it, or why it could not be read. */
  pilotTalk: { host?: string; session: string; conversation?: string | null; accepts?: boolean; truncated?: boolean; messages: { who: "human" | "pilot" | "forge"; at: string; text: string }[]; actions?: PilotAction[][] } | null = null;
  /** The groups of actions the operator unfolded, by the mark of the message they follow. */
  chatUnfolded = new Set<string>();
  /** The groups of actions shown so far in this conversation, by the mark of the message they follow (`keptActions`). */
  chatActions = new Map<string, PilotAction[]>();
  conversationError = "";
  chatScroll: ScrollHandle | null = null;
  /** The conversation whose bubbles were drawn (`chatKnown`); one drawn for the first time fades in (`chatArriving`). */
  chatThreadId = "";
  chatKnown: Set<string> | null = null;
  chatArriving = new Set<string>();
  /** The Plan's columns (its steps, then Valider's three): the column the arrows last showed, and the ticket and step the page last brought into view by itself. */
  planScroll: ScrollHandle | null = null;
  planAt = 0;
  planShown = "";
  /** How far up from the chat's end the operator is, in px (`scrolledAway`); 0: the chat follows its end. */
  chatAway = 0;
  /** The return whose line the chat shows (`Back`), until the next return or another conversation. */
  chatBack: Back | null = null;
  /** The chat is on screen in the app's front window; and it just came there: the next reading says what is new. */
  chatPresent = false;
  /** An arrival not settled yet: when the chat came on screen, and what the operator had seen of each conversation then. */
  chatArrival: { when: number; seen: Record<string, Seen>; away: number | undefined } | null = null;
  /** When a reading sent the thread to the line of a return (ms), 0 once `moveChat` has done its second step. */
  chatToLine = 0;
  /** When the chat last moved the thread itself (ms): to its end, or to the line of a return. */
  chatEndAt = 0;
  /** How far from its end (px) the last move the chat made itself left the thread; undefined while it is not known. */
  chatExpected: number | undefined = undefined;
  /** When the operator last moved the thread themselves, any way the chat hears of: the wheel, the button to the end. */
  chatGestureAt = 0;
  /** The reading just applied is the one that decided it (the thread is not laid out at its end yet). */
  chatLineFresh = false;
  /** The last message the operator had on screen (and its conversation): what `markSeen` writes. */
  chatVisible: { thread: string; at: string; key: string; instant: string[] } | null = null;
  /** The send under way: when its button was pressed. */
  sendClick: { at: number } | null = null;
  /** When this copy last wrote what the operator saw (ms), and the message it wrote. */
  chatSeenAt = 0;
  chatSeenMark = "";
  /** When the operator last wheeled up in the chat (ms): a send answered after it does not take the view back down. */
  chatWheelUpAt = 0;
  /** The width of the chat's thread in px, 0 before its first layout (`replyWidth`). */
  chatWidth = 0;
  chatHeight = 0; // the thread's, in px: it loses some when the field under it grows
  chatDrawnAway = 0; // how far the thread was from its end when last drawn, or after a wheel event since
  /** What the operator sent from here and no reading has given back yet. */
  pendingSends: PendingSend[] = [];
  /** Ticks between two readings of the conversation, and ticks left before the next one. */
  pollEvery = 1;
  pollWait = 0;
  /** Which part of the window this copy draws (`props().part`). */
  part: Part = undefined;
  /** The last side-menu gesture carried out, and the last state told to the other copies. */
  handled = 0;
  told = "";
  /** The request or question each field's text was typed for: what Envoyer sends to, whatever is on screen meanwhile. */
  drafts: Partial<Record<Field, DraftTarget>> = {};
  /** Why the mission could not be read. */
  detailError = "";
  sends = 0;
  /** The opening whose mission is being read: one reading at a time, so a slow one is never overtaken. */
  reading = 0;
  /** The conversation is being read again for an unconfirmed send (Relire): only what the prompt shows meanwhile. */
  rechecking = false;
  /** This copy's readings of Pilot's conversation on their way: at most one, but for one asked by a write's answer. */
  pilotReads = 0;
  /** The host a Pilot draft was typed for, without an alias of the copy's own: the conversation shown then. */
  draftHost = "";
  /**
   * The conversation of Pilot a draft was typed for: the UUID of the conversation shown at the keystroke, null when the
   * reading shown named none; undefined while the field is empty, or while nothing was read yet.
   */
  draftConversation: string | null | undefined = undefined;
  /**
   * The text this copy put in its field before its own first reading (taken back from the store or the ledger): if that
   * reading shows another conversation, the text leaves the field for the panel of earlier conversations.
   */
  provisional: string | undefined = undefined;
  /** A text typed before any reading: the reading that names its conversation is on its way (no second one). */
  binding = false;
  /** The hosts whose forge refused a conditional send (`pilot_conversation_unavailable`), with its words: no chat send there. */
  unconditional = new Map<string, string>();
  /** The ledger's texts this copy already took up into a field, and the arrivals whose field it already emptied. */
  adopted = new Set<string>();
  cleared = new Set<string>();
  /** The ledger was looked at once: arrivals older than this copy never empty what is typed in it. */
  synced = false;
  /** The fields whose text this copy took back from the store and the operator has not touched since. */
  untouched: Partial<Record<Field, true>> = {};

  /** Whether the console page was in front at the last turn: coming back to it reads what it shows at once. */
  wasFront = true;

  init(_props: unknown, cx: Spawner & Pick<Context, "timer">) {
    if (checking()) return;
    this.part = (props() as { part?: Part }).part;
    keepEngineOpen(cx, drawsPage(this.part));
    this.planScroll = planScrollFor(this.part);
    // The side menu and the tab strip draw what the page copy tells them: they read nothing themselves.
    if (this.part === "pilot-composer" || this.part === "pilot-chat") {
      // Several lines: Enter sends, Shift+Enter goes to the next line; the field grows up to eight of them.
      const input = TextareaState.new({ placeholder: FIELDS.pilot });
      input.set_auto_grow(1, 8);
      this.pilotArea = input;
      this.watch("pilot", input); // a draft belongs to the conversation shown as it is typed
      this.inputs.pilot = input;
      if (this.part === "pilot-composer") {
        // The fallback of Chat: the conversation is tried again while Pilot's page is on screen, every 3 s for the first
        // two minutes (a session that is starting, such as OpenCode's before its status plugin speaks, is verified
        // within seconds), then every 30 s.
        let probes = 0;
        cx.timer.every(3000, (cx) => {
          if (shared("console.tab") !== "pilot") return;
          probes++;
          if (probes <= 40 || probes % 10 === 0) this.probePilot(cx);
        });
      }
      if (this.part === "pilot-chat") {
        this.chatScroll = ScrollHandle.new();
        // Read while Pilot's page is on screen; its copy stays alive (and its timer runs) while hidden.
        cx.timer.every(3000, (cx) => {
          this.watchPresence(cx);
          if (shared("console.tab") !== "pilot") return;
          if (--this.pollWait <= 0) this.readPilot(cx);
        });
        // A bubble drawn for the first time is drawn once at opacity 0, then woken to its own: the transition moves it.
        cx.timer.every(120, (cx) => { if (this.chatArriving.size) { this.chatArriving.clear(); cx.notify(); } });
        this.readPilot(cx);
      }
      return;
    }
    if (this.part === "pilot-menu") {
      this.briefName = InputState.new({ placeholder: "design-notes" });
      this.watch("brief", this.briefName);
      return;
    }
    if (this.part === "tabs") {
      // The strip is on screen under every page, and a command reaches only the copies on screen: it alone owns the
      // browser (its start, its end, its error), whether asked by a click or from a shell (`console.browser`).
      cx.timer.every(2000, (cx) => this.watchBrowser(cx));
      // T-167: the console's code against the clone's, drawn in the strip as long as it differs.
      cx.timer.every(5000, (cx) => this.watchCode(cx));
      this.watchCode(cx);
      cx.spawn(async (cx) => {
        for (;;) {
          const command = await nextCommand();
          if (command === "browser") await this.browserAsked(cx).catch(() => { /* the next command is still listened to */ });
        }
      });
      return;
    }
    if (this.part === "pilot-head") {
      // T-167: the head reads the Pilot's restart itself (the side menu and the strip read nothing): at once, then while Pilot's page is on screen.
      this.readPilotNote(cx);
      cx.timer.every(15_000, (cx) => { if (shared("console.tab") === "pilot") this.readPilotNote(cx); });
      return;
    }
    if (this.part === "nav" || this.part === "rail") return;
    this.handled = lastCommand(); // never replay an older gesture
    cx.spawn(async (cx) => {
      for (;;) {
        const command = await nextCommand();
        if (command === "sync") this.takeCommand(cx);
        // `console.pilot` (launch.sh, to a console already open): Pilot's page, now or once its terminal is known.
        if (command === "pilot") { setShared("console.start", "pilot"); this.openPilotAtStart(cx); }
      }
    });
    for (const field of Object.keys(FIELDS) as Field[]) {
      const input = InputState.new({ placeholder: FIELDS[field] });
      this.watch(field, input); // the button changes role with the field
      this.inputs[field] = input;
    }
    this.changeText = InputState.new({ placeholder: "Ce qui doit changer…" });
    this.watch("change", this.changeText);
    this.commentText = InputState.new({ placeholder: "Un commentaire sur ce ticket…" });
    this.commentText.on("change", (_event, cx) => cx.notify()); // Commenter follows the text
    this.cancelSubReason = InputState.new({ placeholder: "Pourquoi cette sous-tâche n’a plus lieu d’être…" });
    this.cancelSubReason.on("change", (_event, cx) => cx.notify()); // Oui, annuler follows the text
    this.notebookSearch = InputState.new({ placeholder: "Chercher dans les titres et les textes…" });
    this.notebookSearch.on("change", (_event, cx) => { this.notebookBy = { ...this.notebookBy, search: this.notebookSearch!.value() }; cx.notify(); });
    // Pilot answers in its own time, and the missions move on by themselves: the window reads both again
    // at each tick, so whatever the order of the engine's answers, what is shown is at most one tick late.
    cx.timer.every(3000, (cx) => {
      this.openPilotAtStart(cx);
      this.takeCommand(cx); // a gesture of the side menu sent while this copy was hidden (Pilot's page is set right there too)
      this.takeNextTarget(cx);
      if (this.page === "request" && this.detail?.development) cx.notify(); // the time spent goes on
      this.readTurn(cx);
    });
    this.refresh(cx);
  }

  /** The readings of one turn (3 s): only what is due, and only for the page in front (docs/console.md, « Ce que la console relit »). */
  readTurn(cx: Spawner) {
    this.ticks++;
    // What is on screen is read, and what is not is not: a ticket behind Pilot's page, Suivi once left, read nothing.
    // The side menu alone keeps reading the lists, more slowly. A page back in front is read at once.
    const front = tabOf(shared("console.tab")) === "console";
    const back = front && !this.wasFront;
    this.wasFront = front;
    const due = (every: number) => this.ticks % every === 0;
    if (front && (back || due(MISSION_TICKS))) this.follow(cx);
    // A host or an inventory that fails is tried again every RETRY_TICKS, not at each turn.
    if (due(10) || (this.projectsError && due(RETRY_TICKS))) this.loadProjects(cx);
    // One list per host answers the menu, the counters and the missions: one `tickets.list` on the host.
    if (back || due(front ? LIST_TICKS : LIST_HIDDEN_TICKS)) this.relist(cx, this.ticks);
    this.tellNow(); // a list that grew old since the last reading is told as such, though no page was drawn
    // The teams, while Suivi shows them: each executor's mission moves at every turn of the orchestrator.
    if (front && (back || due(MISSION_TICKS))) {
      if (this.page === "development") for (const host of this.hosts()) { this.readTeam(host, cx); this.readFacts(host, cx); this.readPrepare(host, cx); }
      // A ticket's page takes the team from its own reading (`crew`): one `status` per turn.
    }
    if (front && due(10)) for (const host of this.hosts()) this.readMirrors(host, cx);
  }

  /** Each keystroke in a field: its text is bound to what the field shows now, and kept (`typed`); then drawn again. */
  watch(field: Field | "brief" | "change", input: Pick<InputState, "on" | "value" | "replace" | "set_value">) {
    if (field === "change") {
      input.on("change", (_event, cx) => cx.notify()); // Envoyer follows the text
      return;
    }
    if (field === "brief") {
      // The set name typed for a folder: kept in the shared store at once, under its host and folder, until deposited or cancelled.
      input.on("change", (_event, cx) => {
        const folder = this.brief.folder;
        if (this.brief.state === "naming" && folder && this.briefName) keepTyped(briefOwner(this.brief.host ?? "", folder), this.briefName.value());
        cx.notify();
      });
      return;
    }
    // Pilot's field: the last change, to tell a new line the field put in itself on Enter from one typed before.
    const last = { before: input.value(), after: input.value(), at: 0 };
    input.on("change", (_event, cx) => {
      if (field === "pilot") Object.assign(last, { before: last.after, after: input.value(), at: Date.now() });
      this.typed(field);
      cx.notify();
    });
    if (field === "pilot") input.on("submit", (event, cx) => {
      const now = input.value();
      const inserted = Date.now() - last.at < 250 && now === last.after && newLineAdded(last.before, now);
      // Shift+Enter: the next line, whether the field put it in or not.
      if (event.shift) {
        if (!inserted) input.replace("\n");
        return;
      }
      // Enter (or Cmd+Enter): sends as the arrow does, without the new line the field may have put in.
      if (inserted) input.set_value(last.before);
      this.pilotSendNow(cx);
    });
  }

  /**
   * A keystroke in a field. The text belongs to the target the field showed when it was typed (a request or question, a
   * ticket's précision, a conversation of Pilot), never to one a reading or a click puts there before the next drawing;
   * it is kept in the shared store at once. An emptied field is the operator's own erasing of that text.
   */
  typed(field: Field) {
    const input = this.inputs[field];
    if (!input) return;
    let value = input.value();
    /**
     * Typed into a field this copy shows empty while the store keeps a text for that owner (written in another copy, not
     * drawn here yet): the kept text is never overwritten; it comes first in the field, the new keystrokes after it.
     */
    const behind = (owner: string | undefined) => {
      const kept = owner ? typedDrafts()[owner] : undefined;
      if (!kept || !value.trim() || sentText(kept.text) === "" || sentText(value).startsWith(sentText(kept.text))) return;
      value = `${kept.text}\n${value}`;
      input.set_value(value);
    };
    if (field === "pilot" && this.pilotSeen === "") behind(this.pilotOwnerNow());
    else if (field === "request" && !this.requestFor) behind(this.shownRequest ? precisionOwner(this.shownRequest) : undefined);
    else if (field !== "pilot" && field !== "request" && !this.drafts[field]) behind(this.shown[field] ? draftOwner(this.shown[field]!) : undefined);
    const from = this.fieldFrom[field];
    delete this.fieldFrom[field]; // typed after any attempt: no arrival of it empties this text
    delete this.untouched[field];
    // The operator erased the text this field held from an attempt that came back: it never comes back in another copy.
    if (!value.trim()) {
      const key = field === "pilot" ? this.pilotKey() : this.drafts[field] ? draftKey(this.drafts[field]!) : null;
      const draft = key ? writes().drafts[key] : undefined;
      if (key && draft && (draft.attempt === from || this.adopted.has(`d:${draft.attempt}`))) editWrites((ledger) => dropDraft(ledger, key, draft.attempt));
    }
    if (field === "pilot") {
      this.provisional = undefined; // the operator's own text now
      // Emptied: the operator erases the text this field held; a field already empty erases nobody's text.
      // The owner this field's text was kept under, as long as the store still keeps that very text there: an edit or an
      // erasing goes to it, whatever host or conversation the page shows since.
      const prior = this.pilotSeen;
      // A field empty until this keystroke is for the conversation drawn: no longer bound to the host of an earlier
      // send still unsettled (that send keeps its own way out, on its host).
      if (!prior.trim() && !(props() as { host?: string }).host && this.draftHost && this.shownHost() && this.draftHost !== this.shownHost()) {
        this.draftHost = "";
        this.draftConversation = undefined;
      }
      // A text typed before any host was known may have moved under its host since (`settlePending`, in any copy).
      const known = this.pilotHeld === pilotOwner("", PILOT_PENDING) && !typedDrafts()[this.pilotHeld] ? pilotOwner(this.shownHost() || "", PILOT_PENDING) : this.pilotHeld;
      const kept = known ? typedDrafts()[known] : undefined;
      const held = prior.trim() && kept && sentText(kept.text) === sentText(prior) ? known : undefined;
      // Another text kept for the owner of the moment, never shown in this field (its own text was erased from the panel
      // of other texts): neither overwritten nor erased from here; this field's text waits apart, as a second draft.
      const now = this.pilotOwnerNow();
      const other = typedDrafts()[now];
      const foreign = !held && prior.trim() !== "" && other !== undefined && !sameText(sentText(other.text), sentText(prior));
      const owner = held ?? (foreign ? pilotOwner(/^pilot:([^#]*)#/.exec(now)?.[1] ?? "", PILOT_PENDING) : now);
      // Emptied: the operator erases the text this field held; a field already empty erases nobody's text.
      if (!value.trim() && prior !== "" && !foreign) keepTyped(owner, "");
      this.pilotSeen = value;
      this.pilotBound(); // binds the conversation shown (or lets it go once empty)
      if (value.trim()) keepTyped(this.pilotHeld = owner, value);
      else this.pilotHeld = undefined;
      return;
    }
    if (field === "request") {
      if (!value.trim()) {
        if (this.requestFor) keepTyped(precisionOwner(this.requestFor), "");
        this.requestFor = undefined;
        return;
      }
      this.requestFor ??= this.shownRequest || undefined;
      if (this.requestFor) keepTyped(precisionOwner(this.requestFor), value);
      return;
    }
    // The store keeps a newer text for this addressee than the one this field was last in step with (typed in another
    // window since): this field's keystrokes never write over it; that text comes first, in sight, the keystrokes after it.
    const newer = (owner: string) => {
      const kept = typedDrafts()[owner];
      const seen = this.keptSeen[field];
      return kept && seen !== undefined && kept.text !== seen ? kept.text : undefined;
    };
    if (!value.trim()) {
      const bound = this.drafts[field];
      if (bound && newer(draftOwner(bound)) === undefined) keepTyped(draftOwner(bound), "");
      delete this.drafts[field];
      delete this.keptSeen[field];
      return;
    }
    if (!this.drafts[field] && this.shown[field]) this.drafts[field] = this.shown[field];
    const bound = this.drafts[field];
    if (!bound) return;
    const other = newer(draftOwner(bound));
    if (other !== undefined && !sentText(value).includes(sentText(other))) {
      value = `${other}\n${value}`;
      input.set_value(value);
    }
    keepTyped(draftOwner(bound), value);
    this.keptSeen[field] = value;
  }

  /**
   * The conversation this copy shows on a host, from its own drawing or its own last reading (drawn at once); undefined
   * when it has shown none there: a conversation another copy read is never one the operator saw here.
   */
  seenConversation(host: string): string | null | undefined {
    if (this.drawnTalk && this.drawnTalk.host === host) return this.drawnTalk.conversation;
    if (this.pilotTalk && this.pilotTalk.host === host) return this.pilotTalk.conversation ?? null;
    return undefined;
  }

  /** The host of the conversation this copy has drawn (what the operator sees), else of the one it last read. */
  shownHost(): string {
    return this.drawnTalk?.host || this.pilotTalk?.host || "";
  }

  /** The owner of the Pilot field's text as it is bound now, without binding anything. */
  pilotOwnerNow(): string {
    const host = (props() as { host?: string }).host || this.draftHost || this.shownHost() || this.pilotHostOf() || "";
    // The conversation this copy has drawn on that host: a copy that has drawn none keeps the text pending (never bound to
    // a conversation the operator has not seen here).
    const conversation = host ? (this.draftConversation !== undefined ? this.draftConversation : this.seenConversation(host)) : undefined;
    // Typed before any reading: kept at once all the same, for the host (or none yet), until a reading names the conversation.
    return conversation === undefined ? pilotOwner(host, PILOT_PENDING) : pilotOwner(host, conversationObject(conversation));
  }

  /**
   * A text typed before any reading named the conversation (`PILOT_PENDING`) belongs to the first conversation this
   * copy shows on its host: moved there in the store, unless a text is kept for that conversation already.
   */
  settlePending() {
    const own = (props() as { host?: string }).host;
    const host = own || this.draftHost || this.shownHost() || "";
    const conversation = host ? this.seenConversation(host) : undefined;
    if (conversation === undefined) return;
    const owner = pilotOwner(host, conversationObject(conversation));
    // A text typed before any host was known waits under this host (shown in the panel of other texts if it cannot move).
    const homeless = typedDrafts()[pilotOwner("", PILOT_PENDING)];
    if (homeless && !typedDrafts()[pilotOwner(host, PILOT_PENDING)]) {
      keepTyped(pilotOwner("", PILOT_PENDING), "");
      keepTyped(pilotOwner(host, PILOT_PENDING), homeless.text, homeless.from);
      if (this.pilotHeld === pilotOwner("", PILOT_PENDING)) this.pilotHeld = pilotOwner(host, PILOT_PENDING); // the field still holds it
    }
    const arrived = writes().arrived[writeKey({ host, kind: "message", object: conversationObject(conversation) }) ?? ""];
    for (const pending of [pilotOwner(host, PILOT_PENDING), pilotOwner("", PILOT_PENDING)]) {
      const one = typedDrafts()[pending];
      if (!one) continue;
      // The very text that arrived in that conversation, from the attempt that sent it (another copy's): delivered, it does
      // not come back. The same words typed after it are a new text: never erased by their likeness.
      if (arrived && one.from === arrived.attempt && sameText(arrived.text, sentText(one.text))) {
        keepTyped(pending, "");
        continue;
      }
      const kept = typedDrafts()[owner];
      if (kept && !sameText(sentText(kept.text), sentText(one.text))) continue; // two texts: the pending one waits, never overwrites
      keepTyped(pending, "");
      if (!kept) keepTyped(owner, one.text, one.from);
      if (this.pilotHeld === pending) this.pilotHeld = owner;
    }
  }

  /**
   * The pending owner this field's text is still kept under (typed before any reading, and unable to take its
   * conversation's place because another text is kept there); undefined once it moved, or for any other text.
   */
  heldPending(): string | undefined {
    const held = this.pilotHeld;
    return held?.endsWith(`#${PILOT_PENDING}`) && typedDrafts()[held] !== undefined && sameText(sentText(typedDrafts()[held]!.text), sentText(this.inputs.pilot?.value() ?? "")) ? held : undefined;
  }

  /**
   * A copy without alias that now shows another host's conversation than the one its text was typed for: the text stays
   * kept for that host (the store), the field takes the shown host's own draft; nothing goes to a host not on screen.
   */
  parkOtherHost() {
    if ((props() as { host?: string }).host) return;
    const showing = this.shownHost();
    if (!showing || !this.draftHost || showing === this.draftHost) return;
    const input = this.inputs.pilot;
    if (writeState(writes(), this.pilotKey(), Date.now()) !== "free") return; // its send settles first, on its own host
    const value = input?.value() ?? "";
    // Kept already under the owner it was typed for (a text typed before any reading, placed since): never a second copy.
    const kept = this.pilotHeld ? typedDrafts()[this.pilotHeld] : undefined;
    const keptHere = kept !== undefined && sameText(sentText(kept.text), sentText(value));
    if (value.trim() && !keptHere && !typedDrafts()[this.pilotOwnerNow()]) holdTyped(this.pilotOwnerNow(), value);
    input?.set_value("");
    this.pilotSeen = "";
    this.pilotHeld = undefined;
    this.draftHost = "";
    this.draftConversation = undefined;
    delete this.fieldFrom.pilot;
    delete this.untouched.pilot;
  }

  /**
   * The Pilot field holds the store's latest text for its owner: a text sent from another copy since, or corrected in
   * another copy, is no longer this field's to send.
   */
  pilotFieldLive(): boolean {
    const value = this.inputs.pilot?.value() ?? "";
    // A text still pending while another text is kept for the conversation shown: two drafts, the operator chooses.
    if (this.heldPending() !== undefined) return false;
    const kept = typedDrafts()[this.pilotOwnerNow()];
    return kept !== undefined && sentText(kept.text) === sentText(value);
  }

  refresh(cx: Spawner) {
    if (this.page === "settings" && this.settingsTab === "models") this.readAgents(this.settingsOn(), cx);
    if (this.page === "settings" && this.settingsTab === "preview") this.readPreview(this.settingsOn(), cx);
    if (this.page === "briefs") for (const host of this.hosts()) this.readBriefs(host, cx);
    this.loadProjects(cx);
    for (const host of this.hosts()) this.readMirrors(host, cx);
    this.relist(cx);
  }

  // ---- the repositories no watch refreshes (forge sync) ---------------------
  /** Per host: the repositories without a deploy key, `busy` while the human's own sync runs, `note` what it said. */
  mirrorsBy = new Map<string, { manual: string[]; busy: boolean; note: string; warn: boolean }>();

  mirrorsState(host: string) {
    let state = this.mirrorsBy.get(host);
    if (!state) { state = { manual: [], busy: false, note: "", warn: false }; this.mirrorsBy.set(host, state); }
    return state;
  }

  readMirrors(host: string | undefined, cx: Spawner) {
    if (!host) return;
    cx.spawn(async (cx) => {
      const reply = await call("sync.mirrors", { host });
      if ("data" in reply && Array.isArray(reply.data.manual)) {
        const state = this.mirrorsState(host);
        state.manual = reply.data.manual.filter((n) => typeof n === "string");
        if (state.manual.length === 0 && !state.busy) state.note = ""; // nothing left to refresh by hand: the last sync's note goes
        cx.notify();
      }
    });
  }

  /** The button: a `forge sync` of the human's, the agent forwarded in a connection of its own (a hardware key asks for a touch). */
  syncNow(host: string, cx: Context) {
    const state = this.mirrorsState(host);
    if (state.busy) return;
    state.busy = true; state.warn = false; state.note = "Synchronisation en cours : une carte peut demander un appui…";
    cx.notify();
    cx.spawn(async (cx) => {
      const reply = await call("sync.run", { host });
      state.busy = false;
      if ("data" in reply) {
        const { manual, refreshed, failed } = reply.data;
        state.manual = manual;
        state.warn = failed.length > 0;
        state.note = failed.length > 0 ? `Non rafraîchis : ${failed.map((f) => `${f.name} (${f.error})`).join(", ")}.` : `Rafraîchis : ${refreshed.join(", ") || "aucun dépôt à rafraîchir"}.`;
      } else { state.warn = true; state.note = reply.error.message; }
      cx.notify();
    });
  }

  /** What the Issues page says of the repositories a watch leaves: which, why, the remedy, and the button. */
  mirrorsNotice(host: string | undefined): NativeElement[] {
    const state = host ? this.mirrorsBy.get(host) : undefined;
    if (!host || !state || (state.manual.length === 0 && !state.note)) return [];
    const row = h_flex().items_center().gap(12).px(14).py(10).rounded(10).bg(state.warn ? "#2B2414" : "#1A1F2A");
    const text = state.note || `${state.manual.join(", ")} : pas de clé de déploiement, donc rien ne les rafraîchit en arrière-plan (cela demanderait votre agent SSH). Donnez-leur une clé de déploiement (forge project), ou rafraîchissez-les ici.`;
    const act = state.busy ? undefined : (cx: Context) => this.syncNow(host, cx);
    const el = h_flex().id("sync-now").flex_none().h(32).px(14).items_center().rounded(8).border_1().border_color("#262A33").bg("#20242D")
      .text_size(13).font_semibold().text_color(act ? "#C0C6CF" : "#6F7883").child("Rafraîchir maintenant");
    return [row.id("sync-notice").child(div().flex_1().min_w_0().text_size(13).text_color(state.warn ? "#F1C25B" : "#C0C6CF").child(text))
      .child(act ? el.cursor_pointer().hover((style) => style.text_color("#ffffff")).on_click((_event, cx) => act(cx)) : el.opacity(0.6))];
  }

  hosts(): (string | undefined)[] {
    // The fallback without a host only for an engine that has no projects: any other failure (a timeout, a host that
    // does not answer) would start the same inventory again.
    return hostsToRead(this.projects, withoutInventory(this.projectsError));
  }

  loadProjects(cx: Spawner) {
    if (this.inflight.has("projects")) return;
    this.inflight.add("projects");
    cx.spawn(async (cx) => {
      const projects = await call("projects.list", {});
      this.inflight.delete("projects");
      this.projectsError = "error" in projects ? projects.error.message : "";
      // Discovery failed and the engine served the aliases it saved: each known host keeps being read by its alias.
      this.projectsStale = "data" in projects && projects.stale === true;
      const first = this.projects === null;
      // A project already known keeps being read by its alias, whatever the inventory says this time.
      if ("data" in projects) this.projects = mergeProjects(this.projects, projects.data);
      // A fresh inventory says which servers the window offers: one it no longer lists (its alias stays read, to see it
      // come back) is no longer the server chosen nor the project on screen.
      if ("data" in projects && !this.projectsStale) {
        this.freshHosts = projects.data.map((project) => project.host);
        if (this.server !== null && !this.freshHosts.includes(this.server)) this.server = null;
        // The ticket on screen and the project on screen are checked each on its own: a ticket of another server than
        // the project's may be open (from the Inbox of all), and the last server may leave.
        if (this.page === "request" && this.requestedHost !== undefined && !this.freshHosts.includes(this.requestedHost)) this.page = "issues";
      }
      // A ticket opened without an alias, the hosts now known by theirs (a fresh inventory, or the aliases the engine
      // saved): it could be another project's ticket of the same key, and what is written from its page would go
      // there. The page leaves it.
      if (this.page === "request" && this.requestedHost === undefined && !this.within(undefined)) this.page = "issues";
      // The project on screen is the server shown (the one chosen on the rail while the window still offers it, else the
      // first offered), whatever this inventory said or failed to say: an alias only remembered is never taken back,
      // and none is kept once the last server left.
      this.project = this.serverNow() ?? undefined;
      this.leavePilot();
      // The page on screen reads the launch list it needs once its host is known (Paramètres).
      const launchOf = this.page === "settings" && this.settingsTab === "preview" ? this.settingsOn() : undefined;
      if (launchOf && !this.previewRead(launchOf)) this.readPreview(launchOf, cx);
      if (this.page === "settings" && this.settingsTab === "models" && this.settingsOn() && !this.agentsBy.get(this.settingsOn()!)?.view) this.readAgents(this.settingsOn(), cx);
      // Once the hosts are read by their alias, what was read without one is the same host's: dropped, never counted twice.
      if (!this.hosts().some((host) => !host) && this.hostLists.delete("")) this.rebuild();
      if (first) { // the hosts are known: read each of them now
        this.relist(cx);
        // autoPreview (spec 2026-12-14 §3): the preview of main starts when the console opens.
        const current = this.projects?.find((p) => p.host === this.serverNow());
        if (current?.autoPreview === true && current.mainPreview !== undefined && !this.autoPreviewed.has("--main")) {
          this.autoPreviewed.add("--main");
          this.deliverMain(current.mainPreview, current.host, cx);
        }
      }
      this.tellNow();
      cx.notify();
    });
  }

  listsOf(host: string | undefined): HostLists {
    let lists = this.hostLists.get(host ?? "");
    if (!lists) this.hostLists.set(host ?? "", (lists = { issues: null, issuesError: "", issuesProblems: [], missions: null, missionsError: "", missionsProblems: [] }));
    return lists;
  }

  /** All hosts' issues and missions together, each with its host: what the menu and the pages filter. */
  rebuild() {
    const all = [...this.hostLists.values()];
    this.issues = all.some((lists) => lists.issues) ? all.flatMap((lists) => lists.issues ?? []) : null;
    this.missions = all.some((lists) => lists.missions) ? all.flatMap((lists) => lists.missions ?? []) : null;
    this.issuesError = all.length && all.every((lists) => lists.issuesError) ? all.map((lists) => lists.issuesError).join(" · ") : "";
    this.missionsError = all.length && all.every((lists) => lists.missionsError) ? all.map((lists) => lists.missionsError).join(" · ") : "";
    this.issuesProblems = all.flatMap((lists) => lists.issuesProblems);
    this.missionsProblems = all.flatMap((lists) => lists.missionsProblems);
    this.tellNow();
  }

  /**
   * One reading of a host's list (`issues.list`: one `tickets.list` on the host) gives the issues and, from them, the
   * missions, the menu and the counters: the same list is never read twice for two uses.
   */
  readIssues(host: string | undefined, cx: Spawner) {
    const name = `issues:${host ?? ""}`;
    if (this.inflight.has(name)) return;
    this.inflight.add(name);
    const asked = ++this.clock;
    cx.spawn(async (cx) => {
      const reply = await call("issues.list", host ? { host } : {});
      this.inflight.delete(name);
      if (!this.hosts().some((one) => (one ?? "") === (host ?? ""))) return; // asked before the hosts were known by their alias
      const lists = this.listsOf(host);
      ({ up: lists.up, outdated: lists.outdated, waiting: lists.waiting } = hostAnswer(reply));
      const error = "error" in reply ? reply.error.message : "";
      lists.issuesError = error;
      lists.missionsError = error;
      if ("data" in reply) {
        lists.issues = reply.data.map((issue) => ({ ...issue, host: issue.host ?? host }));
        lists.issuesProblems = reply.problems ?? [];
        lists.missionsAt = Date.now();
        lists.missionsProblems = reply.problems ?? [];
        // autoPreview (spec 2026-12-14 §3): a ticket that reaches Validation gets its Voir started, once per ticket.
        const project = this.projects?.find((p) => p.host === (host ?? ""));
        if (project?.autoPreview === true) {
          for (const issue of reply.data) {
            if (issue.missionStage !== "validate") continue;
            const id = ticketId(issue.host ?? host, issue.key);
            if (this.autoPreviewed.has(id)) continue;
            this.autoPreviewed.add(id);
            cx.spawn(async (cx) => {
              const shown = await call("issues.show", { key: issue.key, ...(host ? { host } : {}) });
              if (!("data" in shown) || !shown.data.mission?.deliveryCommands?.preview) return;
              this.deliver("preview", shown.data.mission, cx);
            });
          }
        }
        // A mission whose stage was given by a later answer keeps it: this list was read before.
        lists.missions = lists.issues.flatMap((issue) => {
          if (!issue.missionStage) return [];
          const { key, title, missionStage, waits, waitingSince, working, subtasks, problems, phase } = issue;
          const mission: Mission = { issueKey: key, title, stage: missionStage, host: issue.host, phase,
            ...(waits ? { waits } : {}), ...(waitingSince ? { waitingSince } : {}), ...(working ? { working } : {}), ...(subtasks ? { subtasks } : {}), ...(problems?.length ? { problems } : {}) };
          const id = ticketId(mission.host, mission.issueKey);
          const known = this.mission(mission.issueKey, mission.host);
          if (known && asked < (this.stamps.get(id) ?? 0)) return [{ ...mission, stage: known.stage }];
          this.stamps.set(id, asked);
          return [mission];
        });
      }
      this.rebuild();
      cx.notify();
    });
  }

  /** Reads every host's list again, each on its own (a host that failed is tried again every RETRY_TICKS). */
  relist(cx: Spawner, ticks?: number) {
    for (const host of this.hosts()) if (ticks === undefined || readsThisTick(ticks, this.hostLists.get(host ?? "")?.up)) { this.readIssues(host, cx); this.readNotebook(host, cx); }
  }

  /**
   * A host's notebook (`notebook.read`), for the page and for the banner of urgent entries: read with the lists, but at most
   * every NOTEBOOK_EVERY ms (it is two requests, the capability and the entries), and at once when the page is entered
   * (`again`). A host that lacks the capability says to run `forge update --host`: its notebook is then none, not empty.
   */
  readNotebook(host: string | undefined, cx: Spawner, again = false) {
    const name = `notebook:${host ?? ""}`;
    const had = this.hostLists.get(host ?? "");
    if (this.inflight.has(name) || (!again && had?.notebookAt !== undefined && Date.now() - had.notebookAt < NOTEBOOK_EVERY)) return;
    this.inflight.add(name);
    cx.spawn(async (cx) => {
      const reply = await call("notebook.read", host ? { host } : {});
      this.inflight.delete(name);
      if (!this.hosts().some((one) => (one ?? "") === (host ?? ""))) return;
      const lists = this.listsOf(host);
      lists.notebookAt = Date.now();
      if ("data" in reply) {
        lists.notebook = reply.data.entries;
        lists.notebookTruncated = reply.data.truncated;
        const { host: _h, entries: _e, truncated: _t, ...more } = reply.data;
        lists.notebookMore = more;
        lists.notebookError = "";
      } else {
        lists.notebookError = reply.error.message;
        if (reply.error.code === "host_outdated") { lists.notebook = undefined; lists.notebookMore = undefined; } // an older host has no notebook: no entry stays shown from before
      }
      cx.notify();
    });
  }

  /** The notebook's open entry: its host and id; null on the list. */
  notebookOpen: { host: string; id: string } | null = null;
  /** The notebook's open subject (T-128), on a page of its own; an entry opened from it comes back to it. */
  notebookSubject: { host: string; id: string } | null = null;
  /** What the page shows: the subjects (what the consolidation drew), or every observation. */
  notebookView: "subjects" | "observations" = "subjects";
  notebookBy: NotebookFilter = { ...NOTEBOOK_FILTER };
  /** The project whose notebook is shown, when there are several; null: all. */
  notebookProject: string | null = null;
  notebookSearch: InputState | null = null;
  /** "Consolider maintenant" under way, by host, and what the host answered. */
  consolidating = new Set<string>();
  consolidateNote = new Map<string, { text: string; warn: boolean }>();

  /** "Consolider maintenant": the host's consolidation takes the first free executor. The answer is said under the button, then the notebook is read again. */
  consolidateNow(host: string, cx: Context) {
    if (this.consolidating.has(host)) return;
    this.consolidating.add(host);
    this.consolidateNote.delete(host);
    cx.notify();
    cx.spawn(async (cx) => {
      const reply = await call("notebook.consolidate", host ? { host } : {});
      this.consolidating.delete(host);
      const outcome = gestureOutcome(reply);
      if (outcome === "unknown") this.consolidateNote.set(host, { text: "Forge n’a pas confirmé la demande : la console relit le carnet.", warn: true });
      else if ("error" in reply) this.consolidateNote.set(host, { text: reply.error.message, warn: true });
      else this.consolidateNote.set(host, { text: reply.data.already ? "La demande attend déjà un exécuteur libre." : reply.data.running ? "Une consolidation tourne déjà : celle-ci suivra." : "Demandée : la consolidation prend le premier exécuteur libre.", warn: false });
      this.readNotebook(host, cx, true);
      cx.notify();
    });
  }

  /** The urgent entries of the hosts shown, urgent first as the host sent them: what the banner names. */
  urgentNotebook(): { host: string; entry: NotebookEntryView }[] {
    const server = this.serverNow();
    return this.hosts().filter((host) => onServer(server, host) && this.offered(host))
      .flatMap((host) => urgentEntries(this.hostLists.get(host ?? "")?.notebook).map((entry) => ({ host: host ?? "", entry })));
  }

  /** Opens an entry of the notebook on its page (the banner's line, the list's card). Nothing is copied: the text is only drawn. */
  openNotebookEntry(host: string, id: string, cx: Context) {
    this.scope = "all";
    this.show("notebook", cx);
    this.notebookSubject = null;
    this.notebookOpen = { host, id };
    cx.notify();
  }

  /** The banner of urgent entries, at the head of the home pages: how many, which, a click opens the entry. Nothing when there is none. */
  notebookBanner(): NativeElement[] {
    const urgent = this.urgentNotebook();
    if (urgent.length === 0) return [];
    const named = urgent.slice(0, BANNER_NAMED);
    return [v_flex().id("notebook-banner").flex_none().w_full().gap(6).px(16).py(12).rounded(10).border_1().border_color("#6B2B2E").bg("#3A1B1D")
      .child(div().flex_none().text_size(13.5).font_semibold().text_color("#FF9B94").child(bannerHeading(urgent.length)))
      .children(named.map(({ host, entry }, at) => h_flex().id(`notebook-banner-${at}`).flex_none().w_full().min_w_0().items_center().gap(8).cursor_pointer()
        .hover((style) => style.text_color("#ffffff")).text_color("#EAEDF1").text_size(13.5)
        .on_click((_event, cx) => this.openNotebookEntry(host, entry.id, cx))
        .child(div().flex_none().font_family("JetBrains Mono").text_size(12.5).text_color("#C0C6CF").child(entry.ticket))
        .child(div().flex_1().min_w_0().truncate().child(entry.title))
        .child(div().flex_none().text_color("#FF9B94").child("Ouvrir ›")))
      )
      .when(urgent.length > named.length, (el) => el.child(div().flex_none().text_size(12.5).text_color("#9AA2AD").child(`et ${urgent.length - named.length} autre${urgent.length - named.length > 1 ? "s" : ""} dans le carnet`)))];
  }

  /** Reads a host's team (its Pilot and its executors) for the Suivi page. */
  readTeam(host: string | undefined, cx: Spawner) {
    const name = `team:${host ?? ""}`;
    if (this.inflight.has(name)) return;
    this.inflight.add(name);
    cx.spawn(async (cx) => {
      const reply = await call("team.list", host ? { host } : {});
      this.inflight.delete(name);
      if (!this.hosts().some((one) => (one ?? "") === (host ?? ""))) return;
      const lists = this.listsOf(host);
      lists.teamError = "error" in reply ? reply.error.message : "";
      if ("data" in reply) {
        lists.team = reply.data;
        // The host says its Pilot runs on old instructions (the update kept it, T-62): the restart is offered, as after a new setting.
        if (reply.data.some((one) => one.kind === "control" && one.pilotStale === true)) this.pilotStaleHosts.add(host ?? "");
        else if (this.pilotStaleHosts.delete(host ?? "")) this.pilotToRestart.delete(host ?? ""); // restarted elsewhere (forge pilot --fresh)
        if (this.pilotStaleHosts.has(host ?? "")) this.pilotToRestart.add(host ?? "");
      }
      cx.notify();
    });
  }

  /** The script of preparation the host keeps (T-169): read once shown, again at each visit. A host without the capability says so: nothing is offered. */
  readPrepare(host: string | undefined, cx: Spawner, again = false) {
    const name = `prepare:${host ?? ""}`;
    if (this.inflight.has(name) || (!again && this.hostLists.get(host ?? "")?.prepare !== undefined)) return;
    this.inflight.add(name);
    cx.spawn(async (cx) => {
      const reply = await call("prepare.read", host ? { host } : {});
      this.inflight.delete(name);
      if (!this.hosts().some((one) => (one ?? "") === (host ?? ""))) return;
      const lists = this.listsOf(host);
      // A reading that fails leaves what was shown (or nothing): the gestures are offered only on the host's own word.
      if ("data" in reply) lists.prepare = { supported: reply.data.supported, script: reply.data.script };
      cx.notify();
    });
  }

  /** The whole output of a failed executor's script, read on demand and shown as data (never an instruction); one reading at a time per executor. */
  prepareOutputs = new Map<string, { state: "loading" | "done" | "error"; text: string }>();
  readPrepareOutput(host: string, executor: string, cx: Context) {
    const key = `${host}/${executor}`;
    if (this.prepareOutputs.get(key)?.state === "loading") return;
    this.prepareOutputs.set(key, { state: "loading", text: "" });
    cx.notify();
    cx.spawn(async (cx) => {
      const reply = await call("prepare.output", { host, executor });
      this.prepareOutputs.set(key, "data" in reply ? { state: "done", text: reply.data.text } : { state: "error", text: reply.error.message });
      cx.notify();
    });
  }

  /** Removing the script, asked first on the screen (the host alone keeps it): the executors that played it are redone, which can take minutes. */
  prepareRemoveAsking = new Set<string>();
  removePrepare(host: string, cx: Context) {
    const lists = this.listsOf(host);
    if (lists.prepareRemoving) return;
    this.prepareRemoveAsking.delete(host);
    lists.prepareRemoving = true;
    lists.prepareNote = "Retrait du script : les exécuteurs qui l’avaient joué sont refaits, cela peut durer plusieurs minutes…";
    cx.notify();
    cx.spawn(async (cx) => {
      const reply = await call("prepare.remove", { host });
      lists.prepareRemoving = false;
      lists.prepareNote = "data" in reply ? "Script retiré." : gestureOutcome(reply) === "unknown" ? "Forge n’a pas confirmé le retrait : l’état est relu." : reply.error.message;
      this.readPrepare(host, cx, true);
      this.readTeam(host, cx);
      cx.notify();
    });
  }

  /** A forge's size and its agents' settings, for Suivi: read once shown, again at each visit; a failure is said, not retried at every tick. */
  readFacts(host: string | undefined, cx: Spawner, again = false) {
    const name = `facts:${host ?? ""}`;
    const had = this.hostLists.get(host ?? "");
    if (this.inflight.has(name) || (!again && (had?.size || had?.sizeError))) return;
    this.inflight.add(name);
    cx.spawn(async (cx) => {
      const asked = this.agentsWritten.get(host ?? "") ?? 0;
      const [size, agents] = await Promise.all([call("host.size", host ? { host } : {}), call("agents.read", { ...(host ? { host } : {}), models: false })]);
      this.inflight.delete(name);
      if (!this.hosts().some((one) => (one ?? "") === (host ?? ""))) return;
      const lists = this.listsOf(host);
      lists.sizeError = "error" in size ? size.error.message : "";
      if ("data" in size) lists.size = size.data;
      // A setting written while this was read is newer than it: the reading then brings nothing, and is done again
      // after the write, whether it answered or failed (the one way an answer lost is ever read back).
      const fresh = asked === (this.agentsWritten.get(host ?? "") ?? 0);
      if ("data" in agents) {
        // Nothing shown yet: this reading when it is current, else what the Paramètres page holds, confirmed since.
        if (!lists.agents) lists.agents = fresh ? { ...agents.data } : this.agentsBy.get(host ?? "")?.view ?? undefined;
        this.agentsConfirmed(host ?? "", agents.data, asked);
      }
      if (!fresh) this.readFacts(host, cx, true);
      cx.notify();
      // The models on offer come after (Codex's and OpenCode's lists take up to 20 s): the page does not wait for them.
      if ("data" in agents && !lists.agents?.models) {
        const offered = await call("agents.read", { ...(host ? { host } : {}), models: true });
        if ("data" in offered && lists.agents && offered.data.models) { lists.agents = { ...lists.agents, models: offered.data.models }; cx.notify(); }
      }
    });
  }

  /** Gives a role its tool from Suivi (forge agents set): the answer is the settings as forge now holds them; an unknown outcome reads them again. */
  assign(host: string, role: AgentRole, profile: AgentProfile, cx: Context) {
    const lists = this.listsOf(host);
    if (this.agentsWriting(host)) return; // one write at a time on a host, from either place
    lists.assigning = role;
    lists.assignNote = "";
    lists.assignFailed = false;
    this.agentsTouched(host);
    cx.notify();
    cx.spawn(async (cx) => {
      const reply = await call("agents.set", { host, target: role, profile });
      lists.assigning = undefined;
      if ("data" in reply) {
        lists.agents = { ...reply.data, models: lists.agents?.models };
        this.agentsConfirmed(host, reply.data);
        if (role === "pilot") { this.pilotToRestart.add(host); this.pilotRestartSaid.delete(host); }
        // Pilot's own note follows the restart it is owed (pilotToRestart), in both places: nothing is kept here for it.
        lists.assignNote = role === "pilot" ? "" : "Les missions en cours gardent leur outil ; les suivantes prennent ce réglage.";
      } else {
        this.agentsTouched(host); // whatever was read meanwhile is older than what this write may have done
        lists.assignFailed = true;
        lists.assignNote = gestureOutcome(reply) === "unknown" ? "Forge n’a pas confirmé le réglage : la console le relit." : reply.error.message;
        this.readFacts(host, cx, true);
      }
      cx.notify();
    });
  }

  /** The hosts whose operator is asked whether to cut a Pilot that works (nothing was sent: a no does nothing). */
  pilotCutAsking = new Set<string>();

  /** The restart's controls, the same in Suivi and in Paramètres: the button, or the question when the Pilot works. */
  pilotRestartControls(host: string, idPrefix: string, enabled: boolean, act: (cut: boolean, cx: Context) => void, label = "Relancer le Pilote"): NativeElement[] {
    const chip = (id: string, label: string, on?: (cx: Context) => void) => {
      const el = h_flex().id(id).flex_none().h(30).px(12).items_center().rounded(8).border_1().border_color("#262A33").bg("#20242D")
        .text_size(12.5).font_semibold().text_color(on ? "#C0C6CF" : "#6F7883").child(label);
      return on ? el.cursor_pointer().hover((style) => style.text_color("#ffffff")).on_click((_event, cx) => on(cx)) : el.opacity(0.6);
    };
    if (this.pilotCutAsking.has(host)) {
      return [
        div().min_w_0().text_size(12.5).text_color("#F1C25B").child(PILOT_CUT_QUESTION),
        chip(`${idPrefix}-cut-yes`, "Couper", enabled ? (cx) => { this.pilotCutAsking.delete(host); act(true, cx); } : undefined),
        chip(`${idPrefix}-cut-no`, "Non", (cx) => { this.pilotCutAsking.delete(host); cx.notify(); }),
      ];
    }
    return [chip(idPrefix, label, enabled ? (cx) => act(false, cx) : undefined)];
  }

  /** What a restart says once forge answered: the question when the Pilot works (nothing cut), else the result. */
  pilotRestartDone(host: string, reply: Awaited<ReturnType<typeof call<"agents.restartPilot">>>): void {
    if ("data" in reply && reply.data.working) {
      this.pilotCutAsking.add(host);
      return;
    }
    // A refusal leaves the restart owed, to be tried again; an unknown outcome is checked in Pilot's terminal.
    if ("data" in reply || gestureOutcome(reply) === "unknown") { this.pilotToRestart.delete(host); this.pilotStaleHosts.delete(host); }
    if ("data" in reply) this.sayPilotRestart(host, "Le Pilote a redémarré avec son réglage et ses consignes : sa conversation repart de zéro, un message en attente est gardé.", false);
    else this.sayPilotRestart(host, gestureOutcome(reply) === "unknown" ? "Forge n’a pas confirmé le redémarrage : regardez le terminal du Pilote." : reply.error.message, true);
  }

  /** Suivi's "Relancer le Pilote", offered once Pilot's setting changed: its session starts again (`cut`: the operator said yes). */
  restartFromSuivi(host: string, cut: boolean, cx: Context) {
    const lists = this.listsOf(host);
    if (this.agentsWriting(host)) return;
    lists.assigning = "pilot";
    lists.assignFailed = false;
    lists.assignNote = "Le Pilote redémarre…";
    cx.notify();
    cx.spawn(async (cx) => {
      const reply = await call("agents.restartPilot", { host, ...(cut ? { cut: true } : {}) });
      lists.assigning = undefined;
      this.pilotRestartDone(host, reply);
      this.readFacts(host, cx, true);
      cx.notify();
    });
  }

  /** A host is up when its last reading answered; until then, as `projects.list` said. */
  hostUp(project: Project): boolean {
    // A host that waits for the human is not greyed out as unreachable: it is not shown down (T-130).
    if (this.connectionOf(project) === "awaiting-human") return true;
    return this.hostLists.get(project.host)?.up ?? project.reachable;
  }

  /** What the connection to a host is (T-130): its last reading says first, as `projects.list` said before. Absent: no state known. */
  connectionOf(project: Project): Project["connection"] {
    const lists = this.hostLists.get(project.host);
    if (lists?.waiting) return "awaiting-human";
    if (lists?.up === true) return "connected";
    return project.connection === "connected" || project.connection === "unreachable" || project.connection === "awaiting-human" ? project.connection : undefined;
  }

  /** The hosts whose connection waits for the human, and the one request the button "Se reconnecter" makes. */
  private reconnecting = new Set<string>();
  reconnect(host: string, cx: Context) {
    if (this.reconnecting.has(host)) return;
    this.reconnecting.add(host);
    cx.notify();
    cx.spawn(async (cx) => {
      const reply = await call("host.reconnect", { host });
      this.reconnecting.delete(host);
      const lists = this.listsOf(host);
      if ("data" in reply) lists.waiting = reply.data.connection === "awaiting-human";
      else lists.waiting = reply.error.code === "awaiting_human";
      this.readIssues(host, cx);
      cx.notify();
    });
  }

  /** The line and the button of a host that waits for the human's gesture: forge asks no signature by itself. */
  connectionNotice(): NativeElement[] {
    return this.servers().filter((project) => this.connectionOf(project) === "awaiting-human").map((project) => {
      const busy = this.reconnecting.has(project.host);
      const button = h_flex().id(`reconnect-${project.host}`).flex_none().h(32).px(14).items_center().rounded(8).border_1().border_color("#262A33").bg("#20242D")
        .text_size(13).font_semibold().text_color(busy ? "#6F7883" : "#C0C6CF").child(busy ? "Reconnexion…" : "Se reconnecter");
      return h_flex().id(`connection-notice-${project.host}`).items_center().gap(12).px(14).py(10).rounded(10).bg("#2B2414")
        .child(div().flex_1().min_w_0().text_size(13).text_color("#F1C25B")
          .child(`${project.name || project.host} : une signature a été demandée à votre agent SSH et n’est pas venue. Forge n’en redemande pas : validez-la dans l’agent, puis reconnectez.`))
        .child(busy ? button.opacity(0.6) : button.cursor_pointer().hover((style) => style.text_color("#ffffff")).on_click((_event, cx) => this.reconnect(project.host, cx)));
    });
  }

  mission(key: string, host: string | undefined): Mission | undefined {
    return this.missions?.find((mission) => mission.issueKey === key && (mission.host ?? "") === (host ?? ""));
  }

  /** A project's name; with a single host and no project known, nothing. */
  projectName(host: string | undefined): string {
    return this.projects?.find((project) => project.host === host)?.name ?? host ?? this.servers()[0]?.name ?? "";
  }

  /** The freshest stage known for a mission: the list's when the list read it after the detail, else the detail's. */
  freshStage(detail: MissionDetail): Stage {
    return this.mission(detail.issueKey, detail.host)?.stage ?? detail.stage;
  }

  /** The ticket on screen, as the screen keeps it. */
  here(): string {
    return ticketId(this.requestedHost, this.requested);
  }

  /** The host to send with each action about the ticket on screen. */
  onHost(): { host?: string } {
    const host = this.requestedHost ?? this.detail?.host;
    return host ? { host } : {};
  }

  /** A host the last fresh inventory lists (or any, before one): what the window offers and counts. */
  offered(host: string | undefined): boolean {
    return this.freshHosts === null || !host || this.freshHosts.includes(host);
  }

  /** The projects whose menu is unfolded: the one on screen until the operator folds or unfolds one. */
  openedNow(): string[] {
    const shown = this.hostOnScreen();
    return this.opened ?? (shown ? [shown] : []);
  }

  /** The servers the rail and the side menu offer: the known projects the last fresh inventory listed. */
  servers(): Project[] {
    return (this.projects ?? []).filter((project) => this.offered(project.host));
  }

  /** The server chosen on the rail while it is still offered; else the first one offered (null: no server at all). */
  serverNow(): string | null {
    const servers = this.servers();
    return this.server !== null && servers.some((project) => project.host === this.server) ? this.server : servers[0]?.host ?? null;
  }

  /** The tickets that wait for the operator on every server offered, from the lists already read. */
  inbox(): InboxItem[] {
    return inboxItems((this.issues ?? []).filter((issue) => this.offered(issue.host)));
  }

  /** Those of the server chosen: computed by the page copy, told to the others. */
  waitingItems(): Pick<InboxItem, "id" | "host">[] {
    const server = this.serverNow();
    return (this.part === "nav" || this.part === "rail" ? this.inboxTold : this.inbox()).filter((item) => onServer(server, item.host));
  }

  show(page: "inbox" | "issues" | "development" | "settings" | "briefs" | "notebook", cx: Context) {
    this.page = page;
    // The menu's entry: the notebook's list, read again.
    if (page === "notebook") { this.notebookOpen = null; this.notebookSubject = null; for (const host of this.hosts()) this.readNotebook(host, cx, true); }
    // The menu's entry: the list of every project's briefs, read again.
    if (page === "briefs") { this.briefOpen = null; for (const host of this.hosts()) this.readBriefs(host, cx, true); }
    // The menu's entry: the project on screen, no ticket in focus.
    if (page === "settings") { this.settingsHost = undefined; this.agentsOpen = null; }
    if (page === "development") for (const host of this.hosts()) { this.readTeam(host, cx); this.readFacts(host, cx, true); this.readPrepare(host, cx, true); }
    this.refresh(cx);
    cx.notify();
  }

  /** Whether a line still drawn may be followed: its server is still offered, and is the one chosen on the rail if any. */
  within(host: string | undefined): boolean {
    // Without an alias: only while the lists are read without one (an engine that has no projects).
    if (!host) return this.projects === null || this.hosts().some((one) => !one);
    return this.offered(host) && onServer(this.serverNow(), host);
  }

  /**
   * The one project the ticket on screen surely belongs to, for a gesture that writes or opens its Pilot: `false` when
   * its readings name different projects, when its project is not among those known by alias, or when no host is
   * known on an engine that has an inventory; `undefined` only for an engine without one.
   */
  firstHost: string | undefined = undefined;

  /** Whether a button drawn on a ticket may still act: the same ticket is on screen, for the project it was drawn for. */
  stillOn(key: string | null, project: string | undefined | false): boolean {
    return project !== false && this.page === "request" && this.requested === key && this.ticketProject() === project;
  }

  ticketProject(): string | undefined | false {
    // The first project a reading named since the ticket was opened is kept: a later reading that replaces it by
    // another one (a ticket of the same key elsewhere) contradicts it, even once the first reading is gone.
    const seen = [...new Set([this.firstHost, this.requestedHost, this.detail?.host, this.issue?.host].filter((host): host is string => !!host))];
    if (seen.length > 1) return false;
    const host = seen[0];
    this.firstHost = host;
    if (!host) return this.projects === null && withoutInventory(this.projectsError) ? undefined : false;
    const named = (this.projects ?? []).filter((project) => project.host);
    return named.length && !named.some((project) => project.host === host) ? false : host;
  }

  open(key: string, cx: Context, host?: string) {
    if (!this.within(host)) { this.refused = true; return void cx.notify(); } // a line drawn before its server left or another was chosen
    const turn = ++this.opens;
    this.page = "request";
    this.firstHost = undefined;
    this.requested = key;
    this.requestedHost = host;
    this.issue = null;
    this.issueError = "";
    this.requestError = "";
    this.closing = null;
    this.closeError = "";
    this.launching = null;
    this.launchError = "";
    this.planApproving = null;
    this.replacing = null;
    this.replaceError = "";
    this.pausing = null;
    this.pauseError = "";
    this.commenting = null;
    this.commentError = "";
    this.cancelSub = null;
    this.cancelSubError = "";
    this.prioritizing = null;
    this.priorityError = "";
    this.detail = null;
    this.detailError = "";
    this.tab = "";
    this.viewing = "";
    this.asked = "";
    this.askedExplicit = false;
    this.away = false;
    this.ticket = "";
    // A text typed for a request, a question or the précision of the ticket left is kept for it (`console.typed`); the
    // fields start empty, and what the ledger or the store holds for this ticket comes back into them at the next drawing.
    this.clear();
    const precision = this.inputs.request?.value() ?? "";
    if (precision.trim() && this.requestFor) keepTyped(precisionOwner(this.requestFor), precision);
    for (const field of ["request", "answer", "again", "reply"] as const) this.inputs[field]?.set_value("");
    // What each field was last drawn for stays (`shown`, `shownRequest`): a keystroke before the next drawing belongs to
    // the target the operator still has under the eyes, never to the ticket a click just asked for.
    this.drafts = {};
    this.requestFor = undefined;
    this.fieldFrom = {};
    this.adopted.clear();
    // The page shows what is known at once, marked as such, and is read once: the last reading of this ticket, if any.
    const known = this.lastRead.get(ticketId(host, key));
    // As old as the oldest of what is shown.
    this.provisionalAt = known ? Math.min(...[known.issueAt, known.detailAt].filter((at): at is number => at !== undefined)) : null;
    if (known) { this.issue = known.issue ?? null; this.detail = known.detail ?? null; }
    cx.notify();
    this.readIssue(turn, key, host, cx);
  }

  /** The last reading of each ticket opened (its issue, its mission and when), shown at once on the next opening: never without saying so (`provisionalAt`). */
  lastRead = new Map<string, { issue?: IssueDetail; detail?: MissionDetail; issueAt?: number; detailAt?: number }>();
  /** When the reading the page on screen shows was made, while the page waits for a new one; null once it is current. */
  provisionalAt: number | null = null;

  remember(host: string | undefined, key: string, part: { issue?: IssueDetail; detail?: MissionDetail }) {
    const id = ticketId(host, key);
    const before = this.lastRead.get(id);
    this.lastRead.delete(id);
    this.lastRead.set(id, { ...before, ...part, ...(part.issue ? { issueAt: Date.now() } : {}), ...(part.detail ? { detailAt: Date.now() } : {}) });
    if (this.lastRead.size > 20) this.lastRead.delete(this.lastRead.keys().next().value!);
  }

  /**
   * Reads the ticket opened. A reading another copy started later and applied first wins; this one is dropped, and
   * read again, as many times as it takes, while the page still shows nothing: it never stays on « Chargement… » for
   * readings it threw away, and each new one is newer than every reading applied so far.
   */
  readIssue(turn: number, key: string, host: string | undefined, cx: Spawner) {
    const channel = issueChannel(host, key);
    const seq = readTicket(channel);
    const sends = this.sends;
    cx.spawn(async (cx) => {
      const reply = await call("issues.show", { key, ...(host ? { host } : {}) });
      if (turn !== this.opens) return; // the operator opened a page again meanwhile
      if (!readIsFresh(channel, seq)) { // a newer reading of this ticket was applied
        if (!this.issue && !this.issueError) this.readIssue(turn, key, host, cx);
        return void cx.notify();
      }
      let applied = false;
      if ("data" in reply) {
        const { mission, ...issue } = reply.data;
        this.issue = issue;
        this.issueError = "";
        this.remember(host, key, { issue });
        this.ticketProject();
        // The same reading carries the mission: one `ticket.read` opens the page. A gesture on its way, or an engine
        // that gave none, leaves it to the reading of the mission (`follow`).
        if (mission && sends === this.sends && !this.busy()) {
          this.staged(mission, ++this.clock);
          this.detailError = "";
          this.read(mission);
          this.remember(host, key, { detail: mission });
          applied = true;
        }
      } else this.issueError = reply.error.message;
      // The mark goes once what is shown is read: the mission came with the issue, or there is none to show; else the
      // reading of the mission (`follow`) lifts it, and a failure of that one keeps it.
      if ("data" in reply && (applied || !this.detail)) this.provisionalAt = null;
      if (!applied) this.follow(cx); // a mission that already left the list is known from its issue's stage
      cx.notify();
    });
  }

  /** Reads the open mission again. A reply that crossed an action of the operator is dropped. */
  follow(cx: Spawner) {
    const key = this.requested;
    const host = this.requestedHost;
    // A mission read once is read on, even after it leaves the list (a done ticket is no longer listed).
    // A ticket the ledger shows handed to Pilot is followed too, whatever an older reading of its issue said.
    const known = followsMission({ listed: this.mission(key, host) !== undefined || this.openedOn(host ?? this.detail?.host).has(key), read: this.detail !== null && isOnScreen(this.detail, key, host),
      issue: this.issue !== null && isOnScreen({ issueKey: this.issue.key, host: this.issue.host }, key, host) ? this.issue : null });
    const ledger = writes();
    const answering = Object.entries(ledger.writes).some(([one, entry]) => answersTicket(entry, host ?? this.detail?.host ?? "", key) && writeState(ledger, one, Date.now()) === "sending");
    if (this.page !== "request" || !known || writeState(ledger, this.retryKey(), Date.now()) === "sending" || answering) return;
    const turn = this.opens;
    const sends = this.sends;
    if (this.reading === turn) return;
    this.reading = turn;
    const asked = ++this.clock;
    const retryAsked = retryTurn();
    const readAt = Date.now();
    cx.spawn(async (cx) => {
      const reply = await call("missions.show", { issueKey: key, ...(host ? { host } : {}) });
      if (this.reading === turn) this.reading = 0;
      const id = writeKey({ host: host ?? ("data" in reply ? reply.data.host : undefined) ?? "", kind: "retry", object: key });
      if ("data" in reply && id) retryReadBack(id, retryAsked, (reply.data.problems?.length ?? 0) > 0); // read after the acknowledged retry, whichever copy acknowledged it
      // Whatever this copy shows now, a reading of the mission settles an answer whose result is unknown.
      if ("data" in reply && this.settleAnswers(host ?? reply.data.host ?? "", key, reply.data, readAt)) cx.notify();
      if ("data" in reply) this.settleRetry(host ?? reply.data.host ?? "", key, reply.data, readAt);
      if (turn !== this.opens || sends !== this.sends) return;
      const error = "error" in reply ? reply.error.message : "";
      const moved = "data" in reply && this.staged(reply.data, asked);
      if ("data" in reply && this.provisionalAt !== null) { this.provisionalAt = null; cx.notify(); } // read: the mark goes, whether or not it changed
      if (!moved && error === this.detailError && ("error" in reply || JSON.stringify(reply.data) === JSON.stringify(this.detail))) return;
      this.detailError = error;
      if ("data" in reply) { this.read(reply.data); this.provisionalAt = null; this.remember(host, key, { detail: reply.data }); }
      cx.notify();
    });
  }

  /**
   * A reading of the mission, started at `readAt`, settles each answer of the ticket whose result is unknown
   * (`settleAnswer`): its own answer recorded, its text leaves the field bound to it; another answer recorded, the text
   * comes back with the reason; nothing recorded yet, or the request gone, the result stays unknown and the text at hand.
   */
  settleAnswers(host: string, issueKey: string, detail: MissionDetail, readAt: number): boolean {
    let settled = false;
    // A reading of another ticket, or of another host, settles nothing of this one (an engine outside its contract).
    if (detail.issueKey !== issueKey || (detail.host !== undefined && host !== "" && detail.host !== host)) return false;
    for (const [key, entry] of Object.entries(writes().writes)) {
      if (!answersTicket(entry, host, issueKey) || entry.detail?.action === undefined) continue;
      const { phase, since } = standing(entry, Date.now());
      if (phase !== "unknown" || readAt < since) continue;
      this.concludeAnswer(key, entry, detail);
      settled = true;
    }
    return settled;
  }

  /**
   * A retry whose result is unknown: a reading started after it that shows the ticket without any problem leaves nothing
   * to retry, and lifts it; any other reading leaves it unknown, for Relire and the operator's own gesture.
   * Lifted, it counts as acknowledged: a copy that still draws the problem from an older reading (this reading may not be
   * drawn, another gesture went out meanwhile) waits for a later reading showing the ticket still blocked.
   */
  settleRetry(host: string, issueKey: string, detail: MissionDetail, readAt: number) {
    const key = writeKey({ host, kind: "retry", object: issueKey });
    const entry = key ? writes().writes[key] : undefined;
    if (!entry || standing(entry, Date.now()).phase !== "unknown" || readAt < entry.since || (detail.problems?.length ?? 0) > 0) return;
    retryTurn(key ?? undefined);
    editWrites((ledger) => concludeWrite(ledger, key, entry.attempt, { kind: "released" }));
  }

  /** The ledger's key of a retry of the ticket on screen. */
  retryKey(): string | null {
    return writeKey({ host: this.pageHost(), kind: "retry", object: this.requested });
  }

  /** What a mission that holds (or not) an answer says of the attempt that sent it; never "not recorded" alone. */
  concludeAnswer(key: string, entry: Pick<WriteEntry, "attempt" | "text" | "detail">, detail: MissionDetail): ReturnType<typeof settleAnswer> {
    const verdict = settleAnswer(detail, entry.detail!.action!, entry.detail!.payload, entry.detail!.expect);
    if (verdict === "mine") {
      editWrites((ledger) => concludeWrite(ledger, key, entry.attempt, { kind: "arrived" }));
      const to = entry.detail?.draft;
      if (to) forgetTyped(draftOwner(to), entry.attempt);
    } else {
      // Another answer recorded is no proof that this one was not: the entry stays, the operator's gesture lifts it.
      const why = verdict === "other" ? ANSWER_OTHER : verdict === "open" ? ANSWER_PENDING : verdict === "unchecked" ? ANSWER_UNCHECKED : ANSWER_GONE;
      editWrites((ledger) => patchWrite(ledger, key, entry.attempt, { phase: "unknown", since: Date.now(), why }));
    }
    this.syncFields();
    return verdict;
  }

  /** The mission as the engine just gave it. What is written answers the request on screen: it never lands on the next one, nor does a refusal. */
  read(detail: MissionDetail) {
    // A draft keeps its addressee (`drafts`): a refresh never moves it to another request; `prompt` says when it is orphaned.
    // A request that arrives while its mission is on screen also rings, once: the operator may be looking elsewhere.
    if (this.page === "request" && this.detail && isOnScreen(this.detail, detail.issueKey, detail.host)) {
      const known = new Set(this.detail.development?.requests.map((request) => request.id));
      for (const request of detail.development?.requests ?? []) {
        if (request.answer === undefined && !known.has(request.id)) {
          notify({ title: `${detail.issueKey} · une demande vous attend`, body: request.text, level: "warning" });
          this.askedExplicit = false; // a new request is not hidden behind an answered one
        }
      }
    }
    this.detail = detail;
    if (detail.crew) this.listsOf(detail.host).team = detail.crew; // the team came with the ticket: no second `status`
    this.ticketProject(); // the first project named is kept as soon as a reading is accepted, whatever tab draws next
  }

  /**
   * The menu and the header follow the stage the engine last gave for a mission. Answers arrive in any order:
   * a reading counts from the moment it was asked, a gesture from the moment it is answered, and the later one wins.
   */
  staged(mission: Mission, stamp: number): boolean {
    const id = ticketId(mission.host, mission.issueKey);
    if (stamp < (this.stamps.get(id) ?? 0)) return false;
    this.stamps.set(id, stamp);
    const moved = this.mission(mission.issueKey, mission.host)?.stage !== mission.stage;
    const lists = this.listsOf(mission.host);
    // A list not read yet stays unknown: one mission's page is not the whole list.
    if (lists.missions) lists.missions = lists.missions.map((known) => (ticketId(known.host, known.issueKey) === id ? { ...known, stage: mission.stage } : known));
    this.rebuild();
    return moved; // the menu must be drawn again
  }

  /** The host of the ticket on screen, as the page keeps it ("" without one: nothing is written then). */
  pageHost(): string {
    return this.requestedHost ?? this.detail?.host ?? this.issue?.host ?? "";
  }

  /**
   * A gesture about the page on screen is on its way: its opening (on its way or unknown), an answer of its ticket on
   * its way, a retry. An answer whose result is unknown holds only its own request or question (`held`).
   */
  busy(): boolean {
    const ledger = writes();
    const host = this.pageHost();
    const now = Date.now();
    return writeState(ledger, this.retryKey(), now) === "sending" || ledger.writes[this.pageKeys().opening ?? ""] !== undefined
      || Object.entries(ledger.writes).some(([key, entry]) => answersTicket(entry, host, this.requested) && writeState(ledger, key, now) === "sending");
  }

  /** The ledger's key of an answer to a request or question of the ticket on screen. */
  answerKey(to: Pick<DraftTarget, "kind" | "id">): string | null {
    return writeKey({ host: this.pageHost(), kind: "answer", object: answerObject(this.requested, to) });
  }

  /** An answer to that request or question is held by the ledger: on its way, or its result unknown. */
  held(to: Pick<DraftTarget, "kind" | "id">): boolean {
    const key = this.answerKey(to);
    return writeState(writes(), key, Date.now()) !== "free" || (key !== null && writes().arrived[key] !== undefined);
  }

  /** The ledger's key of the page's opening. */
  pageKeys(): { opening: string | null } {
    return { opening: writeKey({ host: this.pageHost(), kind: "opening", object: this.requested }) };
  }

  /** The ledger's keys of the answers of the ticket on screen, held or back. */
  answerKeys(): string[] {
    const ledger = writes();
    const host = this.pageHost();
    return [...new Set([...Object.entries(ledger.writes), ...Object.entries(ledger.drafts)].filter(([, one]) => answersTicket(one, host, this.requested)).map(([key]) => key))];
  }

  /** The line of the page on screen: this copy's last word, else what the ledger says of its opening or its answers. */
  pageNotice(): string {
    if (this.page !== "request") return this.requestError;
    const now = Date.now();
    const ledger = writes();
    return this.requestError || writeNotice(ledger, this.pageKeys().opening, now) || writeNotice(ledger, this.retryKey(), now)
      || this.answerKeys().map((key) => writeNotice(ledger, key, now)).find(Boolean) || "";
  }

  /** The field of this copy a ledger item belongs to: a Pilot copy's messages to its host, the page's answers of its ticket. */
  fieldOf(one: WriteTarget & { detail?: WriteDetail }): Field | undefined {
    if (this.part === "pilot-chat" || this.part === "pilot-composer") return this.boundTo("pilot", one) ? "pilot" : undefined;
    if (this.page !== "request" || !this.requested) return undefined;
    return answersTicket(one, this.pageHost(), this.requested) ? one.detail?.field : undefined;
  }

  /** A field is bound to an item's addressee: the conversation of its host, or the request or question it was typed for. */
  boundTo(field: Field, one: WriteTarget): boolean {
    if (field === "pilot") {
      const bound = this.pilotBound();
      return bound !== undefined && one.kind === "message" && one.host === this.pilotTarget() && one.object === conversationObject(bound);
    }
    const draft = this.drafts[field];
    return draft !== undefined && draftKey(draft) === writeKey(one);
  }

  /**
   * What a copy does with the ledger each time it is drawn: a text that arrived leaves the field bound to its addressee
   * (if the field still holds it), a text on its way or back from an attempt comes into its empty field, with its addressee.
   * Never by text alone: the same words arriving for another request or host leave a field alone.
   */
  syncFields() {
    if (this.closed) return; // replaced by Herdr: its fields are no longer on screen, the new copy takes the store
    const ledger = writes();
    if (!this.synced) {
      this.synced = true;
      for (const one of Object.values(ledger.arrived)) this.cleared.add(one.attempt);
    }
    // A text kept as an attempt's, untouched since (`from`), leaves the store once that attempt arrived, whichever copy saw it.
    const arrivedAttempts = new Set(Object.values(ledger.arrived).map((one) => one.attempt));
    for (const [owner, one] of Object.entries(typedDrafts())) if (one.from && arrivedAttempts.has(one.from)) forgetTyped(owner, one.from);
    for (const arrived of Object.values(ledger.arrived)) {
      const field = this.fieldOf(arrived);
      if (!field || this.cleared.has(arrived.attempt)) continue;
      this.cleared.add(arrived.attempt);
      // Only the field that still holds that attempt's text untouched: a text typed since stays, whatever its likeness.
      const input = this.inputs[field];
      // A text this copy took back from the store, untouched since, is the same draft another copy sent: it goes too.
      // So is a Pilot text the store let go with that arrival (sent from another copy): nobody typed after it.
      const gone = field === "pilot" && typedDrafts()[this.pilotOwnerNow()] === undefined;
      // A text taken back as another attempt's (`fieldFrom`) is that attempt's: only its own arrival empties it.
      const taken = this.untouched[field] && this.fieldFrom[field] === undefined;
      if (input && (this.fieldFrom[field] === arrived.attempt || taken || gone) && this.boundTo(field, arrived) && sameText(arrived.text, sentText(input.value()))) this.emptyField(field);
    }
    // A Pilot copy first takes back what the operator typed and did not send, then what the ledger holds for it.
    if (this.part === "pilot-chat" || this.part === "pilot-composer") {
      this.parkOtherHost();
      this.settlePending();
      this.restorePilotText();
    }
    const held: { tag: string; one: WriteEntry | DraftEntry }[] = [
      ...Object.values(ledger.writes).map((one) => ({ tag: `w:${one.attempt}`, one })),
      ...Object.values(ledger.drafts).map((one) => ({ tag: `d:${one.attempt}`, one })),
    ];
    for (const { tag, one } of held) {
      const field = this.fieldOf(one);
      const input = field ? this.inputs[field] : undefined;
      if (!field || !input || this.adopted.has(tag)) continue;
      // A text taken back for an addressee the field does not show (« Reprendre la main » in another request's panel):
      // the field keeps the target drawn; that text comes back once its addressee is drawn, and stays in reach meanwhile.
      if (field !== "pilot" && one.detail?.draft && this.shown[field] && draftOwner(this.shown[field]!) !== draftOwner(one.detail.draft)) continue;
      this.adopted.add(tag);
      // The store keeps what the operator typed for that addressee since (a correction after a refusal): it comes back
      // through its prompt, never replaced by the older text of the ledger.
      const owner = one.detail?.draft ? draftOwner(one.detail.draft) : undefined;
      const kept = owner ? typedDrafts()[owner] : undefined;
      if (kept && kept.from !== one.attempt && !sameText(sentText(kept.text), one.text)) continue;
      if (input.value().trim() === "" && one.text) {
        input.set_value(one.text);
        // What the field shows is what the store keeps for that addressee (emptied by the operator before « Reprendre la
        // main », say): the arrow sends what is shown, and the text stays in reach in every copy. Its attempt goes with it.
        const keeper = field === "pilot" ? pilotOwner(one.host, one.object) : owner;
        if (keeper && !typedDrafts()[keeper]) keepTyped(keeper, one.text, one.attempt);
        if (field === "pilot") { this.pilotSeen = one.text; this.pilotHeld = pilotOwner(one.host, one.object); }
        this.fieldFrom[field] = one.attempt;
        if (one.detail?.draft) this.drafts[field] = one.detail.draft;
        if (field === "pilot") {
          this.draftHost = one.host;
          this.draftConversation = conversationOf(one.object);
          if (!this.pilotTalk) this.provisional = one.text;
        }
      }
    }
  }

  /**
   * A Pilot copy whose field is empty (drawn again after Terminal mode, created again, the app started again) takes back
   * the text the store keeps for the conversation the screen last read on its host. A text kept for an earlier
   * conversation stays in the panel of earlier conversations (`earlierPanel`), sent nowhere without the operator's decision.
   */
  restorePilotText() {
    const input = this.inputs.pilot;
    if (!input || input.value().trim() !== "") return;
    const own = (props() as { host?: string }).host;
    const host = own || this.draftHost || this.shownHost() || this.pilotHostOf() || "";
    if (!host) return;
    const conversation = this.shownConversation(host);
    const one = conversation === undefined ? undefined : typedDrafts()[pilotOwner(host, conversationObject(conversation))];
    if (!one) {
      // A text typed before any reading named its conversation: back in the field, still pending (bound at the first drawing).
      const pending = typedDrafts()[pilotOwner(host, PILOT_PENDING)] ?? typedDrafts()[pilotOwner("", PILOT_PENDING)];
      if (!pending || this.seenConversation(host) !== undefined) return; // drawn: `settlePending` placed it, or the panel shows it
      input.set_value(pending.text);
      this.pilotSeen = pending.text;
      this.pilotHeld = typedDrafts()[pilotOwner(host, PILOT_PENDING)] ? pilotOwner(host, PILOT_PENDING) : pilotOwner("", PILOT_PENDING);
      this.draftHost = own ? "" : host;
      return;
    }
    input.set_value(one.text);
    this.pilotSeen = one.text;
    this.pilotHeld = pilotOwner(host, conversationObject(conversation!));
    if (one.from) this.fieldFrom.pilot = one.from;
    this.untouched.pilot = true;
    this.draftHost = own ? "" : host;
    this.draftConversation = conversation;
    if (!this.pilotTalk) this.provisional = one.text;
  }

  /** A field emptied because its text arrived. */
  emptyField(field: Field) {
    this.inputs[field]?.set_value("");
    if (field === "pilot") { this.pilotSeen = ""; this.pilotHeld = undefined; }
    delete this.fieldFrom[field];
    delete this.untouched[field];
    if (field === "pilot") {
      this.draftHost = "";
      this.draftConversation = undefined;
    } else delete this.drafts[field];
  }

  /**
   * The operator's own way out of a result that stays unknown: distinct from the write's button, and itself never a
   * write. Only for the attempt it was drawn for: an entry taken meanwhile by a newer attempt is left alone. The entry is
   * lifted with a reason to check first; a text comes back to its field.
   */
  abandonWrite(key: string | null, attempt: string) {
    const entry = key ? writes().writes[key] : undefined;
    if (!key || !entry || entry.attempt !== attempt || writeState(writes(), key, Date.now()) !== "unsettled") return;
    editWrites((ledger) => concludeWrite(ledger, key, attempt, { kind: "returned", why: ABANDONED[entry.kind], uncertain: true }));
    if (entry.kind === "brief") this.brief = { state: "idle", text: ABANDONED.brief, files: [] }; // the menu follows the ledger
    this.syncFields();
  }

  /** The operator's distinct gesture, as a link apart from the write's own button, for the attempt drawn. */
  abandonLink(key: string | null, attempt: string, kind: WriteKind): NativeElement {
    return div().id(`abandon-${kind}`).px(12).pt(6).text_size(12.5).text_color("#9AA2AD").cursor_pointer()
      .on_click((_event, cx) => { this.abandonWrite(key, attempt); cx.notify(); }).child(ABANDON_LABEL[kind]);
  }

  /**
   * What is written belongs to the request or question it was typed for: it never follows the operator to another one,
   * and is never lost. A field bound to its addressee is kept for it (`console.typed`) and emptied, unless the ledger
   * holds that text already; it comes back into the field when that addressee is on screen again (`bindField`), or
   * stays in reach in the panel of kept drafts.
   */
  clear() {
    const ledger = writes();
    for (const field of ["answer", "again", "reply"] as const) {
      const input = this.inputs[field];
      const draft = this.drafts[field];
      if (!input || !draft || input.value().trim() === "") continue;
      // A text the ledger holds for its addressee is in reach already (its prompt, or the panel of answers kept).
      const key = draftKey(draft);
      const held = key ? ledger.writes[key] ?? ledger.drafts[key] : undefined;
      if (held && sameText(held.text, sentText(input.value()))) continue;
      // The store holds this field's own keystrokes already, or a newer text typed in another copy: never overwritten.
      if (!typedDrafts()[draftOwner(draft)]) holdTyped(draftOwner(draft), input.value());
      input.set_value("");
      delete this.drafts[field];
      delete this.fieldFrom[field];
      delete this.keptSeen[field];
    }
  }

  /**
   * The field of a prompt, for the request or question it answers now: a text bound to another addressee is kept for
   * that one, and a text kept for this one comes back. Never a text shown under an addressee it was not typed for.
   */
  bindField(field: Field, target: DraftTarget) {
    const input = this.inputs[field];
    if (!input) return;
    this.shown[field] = target; // what a keystroke in this field is for, until it is drawn for another
    const bound = this.drafts[field];
    if (input.value().trim() && bound && draftOwner(bound) !== draftOwner(target)) {
      if (!typedDrafts()[draftOwner(bound)]) holdTyped(draftOwner(bound), input.value());
      input.set_value("");
      delete this.drafts[field];
      delete this.fieldFrom[field];
    }
    if (!input.value().trim()) {
      // Taken back, and still kept: the store lets it go only once it arrived or the operator erased it.
      const back = typedDrafts()[draftOwner(target)];
      if (back !== undefined) {
        input.set_value(back.text);
        this.keptSeen[field] = back.text;
        if (back.from) this.fieldFrom[field] = back.from;
      }
    }
    if (input.value().trim() && !this.drafts[field]) this.drafts[field] = target;
  }

  /**
   * One gesture of the operator towards Pilot or an agent, through the ledger: one attempt per request or question at
   * a time, whichever copy. What was written stays in its field until it arrived; it is never sent to another request.
   * `expect`: for a validation, the proposal on screen, the only answer that says it succeeded.
   */
  send<A extends "questions.validate" | "questions.reply" | "requests.answer">(action: A, payload: Payloads[A], cx: Context, field?: Field, draft?: DraftTarget, expect?: string) {
    const to: Pick<DraftTarget, "kind" | "id"> = "requestId" in payload ? { kind: "request", id: payload.requestId } : { kind: "question", id: (payload as Payloads["questions.reply"]).questionId };
    const target = { host: payload.host ?? "", kind: "answer" as const, object: answerObject(payload.issueKey, to) };
    const key = writeKey(target);
    if (!key) {
      this.requestError = "L’hôte de ce ticket n’est pas connu : rien n’est envoyé.";
      cx.notify();
      return;
    }
    const text = "text" in payload ? payload.text : "";
    const detail: WriteDetail = { action, payload, ...(field ? { field } : {}), ...(draft ? { draft } : {}), ...(expect !== undefined ? { expect } : {}) };
    // The ledger knows this request or question answered from here: a reply older than that never opens it again.
    if (writes().arrived[key]) return;
    // A field behind the store (the text corrected in another copy since): nothing goes; the field takes the newer text.
    const kept = field && draft ? typedDrafts()[draftOwner(draft)] : undefined;
    if (field && kept && sentText(kept.text) !== sentText(this.inputs[field]?.value() ?? "")) {
      this.inputs[field]?.set_value(kept.text);
      this.keptSeen[field] = kept.text;
      delete this.fieldFrom[field];
      return void cx.notify();
    }
    const attempt = claim(target, { text, detail });
    if (!attempt) return;
    this.adopted.add(`w:${attempt}`);
    // The field's text is this attempt's from now on: only its arrival empties it, and the store keeps it until then.
    if (field && draft) {
      this.fieldFrom[field] = attempt;
      keepTyped(draftOwner(draft), this.inputs[field]?.value() || text, attempt);
    }
    const shown = this.here();
    this.sends++;
    this.requestError = "";
    cx.notify();
    cx.spawn(async (cx) => {
      const reply = await call(action, payload);
      const here = this.page === "request" && this.here() === shown; // its mission is on screen, even opened again meanwhile
      if ("data" in reply) {
        const mission = reply.data as MissionDetail;
        this.staged(mission, ++this.clock); // also when the operator opened another page meanwhile
        // A reading asked while the gesture was on its way may have seen more or less than its answer: read once more.
        this.relist(cx);
        // The engine may have read the mission back itself after an unconfirmed answer: only its own answer is done.
        const verdict = this.concludeAnswer(key, { attempt, text, detail }, mission);
        if (here) {
          this.read(mission);
          if (verdict === "mine") {
            if (field && this.inputs[field] && this.fieldFrom[field] === attempt && this.boundTo(field, target) && sameText(text, sentText(this.inputs[field]!.value()))) this.emptyField(field);
            // An answered request stays on screen, as a conversation the operator can read again.
            if (action === "requests.answer") {
              this.asked = askedAfterAnswer(mission.development?.requests ?? [], (payload as Payloads["requests.answer"]).requestId);
              this.askedExplicit = this.asked !== ""; // the last answer stays readable
            }
            // A reply stays on its question, to see Pilot's new proposal; a validation moves on.
            this.viewing = action === "questions.reply" ? (payload as Payloads["questions.reply"]).questionId : "";
          }
        }
      } else if (gestureOutcome(reply) === "unknown") {
        // The gesture may have happened: never said refused. The text stays in its field, Envoyer waits for a reading.
        editWrites((ledger) => patchWrite(ledger, key, attempt, { phase: "unknown", since: Date.now(), why: unconfirmedLine("answer") }));
        if (here) this.follow(cx);
      } else {
        editWrites((ledger) => concludeWrite(ledger, key, attempt, { kind: "returned", why: reply.error.message }));
        // A mission opened again while its gesture was on its way has not been read yet: read it now. A question that
        // changed since this page read it (`stale`) is read again too, never sent again.
        if (here && (!this.detail || reply.error.code === "stale")) this.follow(cx);
      }
      this.syncFields();
      cx.notify();
    });
  }

  /**
   * Asks the orchestrator to try a blocked ticket again, through the ledger like every write: one retry per ticket at a
   * time, whichever copy; one whose result is unknown (no readable reply, a timeout) holds the ticket until a reading
   * shows it no longer blocked, or the operator's own gesture. The problem goes when the next reading no longer has it.
   */
  retry(issueKey: string, cx: Context, drawn = this.here()) {
    // The ticket the button was drawn for, still on screen; one acknowledged waits for a reading of it first.
    // The ticket the button was drawn for, still on screen and still blocked as last read; one acknowledged in any copy
    // waits for a reading of it first.
    const acked = this.retryKey();
    if (!this.stillDrawn(drawn) || this.requested !== issueKey || (acked !== null && retriedNow().acks[acked] !== undefined)
      || !(this.detail && isOnScreen(this.detail, issueKey, this.requestedHost) && (this.detail.problems?.length ?? 0) > 0)) return void cx.notify();
    const host = this.pageHost();
    const target = { host, kind: "retry" as const, object: issueKey };
    const key = writeKey(target);
    if (!key) {
      this.requestError = "L’hôte de ce ticket n’est pas connu : rien n’est envoyé.";
      cx.notify();
      return;
    }
    const attempt = claim(target, { text: issueKey });
    if (!attempt) return;
    const id = ticketId(host, issueKey);
    this.sends++;
    this.requestError = "";
    cx.notify();
    cx.spawn(async (cx) => {
      const reply = await call("tickets.retry", { issueKey, host });
      const outcome = gestureOutcome(reply);
      if (outcome === "unknown") {
        editWrites((ledger) => patchWrite(ledger, key, attempt, { phase: "unknown", since: Date.now(), why: unconfirmedLine("retry") }));
      } else {
        // Acknowledged: no other retry of this ticket until a reading asked after this answer comes back.
        if (outcome === "done") retryTurn(key);
        editWrites((ledger) => concludeWrite(ledger, key, attempt, { kind: "released" }));
        if ("error" in reply && this.page === "request" && this.here() === id) this.requestError = reply.error.message;
      }
      this.follow(cx);
      cx.notify();
    });
  }

  /** A retry of the ticket on screen is on its way, unknown, or acknowledged and not read back yet: no other one. */
  retryHeld(): boolean {
    const key = this.retryKey();
    return writeState(writes(), key, Date.now()) !== "free" || (key !== null && retriedNow().acks[key] !== undefined);
  }

  /** The ticket a drawing showed is the one on screen now: its buttons may write for it. */
  stillDrawn(drawn: string): boolean {
    return this.page === "request" && this.here() === drawn;
  }

  /** Under a retry whose result is unknown: Relire (reads the ticket) and, apart, the operator's own gesture; never off. */
  retryWayOut(): NativeElement[] {
    const key = this.retryKey();
    const entry = key ? writes().writes[key] : undefined;
    if (!entry || writeState(writes(), key, Date.now()) !== "unsettled") return [];
    return [h_flex().id("retry-way-out").gap(16).items_center()
      .child(this.recheckLink("recheck-retry", "Relire le ticket", this.reading === this.opens, (cx) => this.follow(cx)))
      .child(this.abandonLink(key, entry.attempt, "retry"))];
  }

  validate(cx: Context) {
    const issue = this.issue;
    // A ticket done or cancelled is read, never handed to Pilot again.
    if (!issue || closedIssue(issue)) return;
    const host = issue.host ?? this.requestedHost ?? "";
    const target = { host, kind: "opening" as const, object: issue.key };
    const key = writeKey(target);
    const id = ticketId(host || undefined, issue.key);
    if (!key) {
      this.requestError = "L’hôte de ce ticket n’est pas connu : rien n’est envoyé.";
      cx.notify();
      return;
    }
    if (writes().arrived[key]) return; // the ledger knows the ticket was handed to Pilot: never a second time from here
    const attempt = claim(target, { text: issue.key, detail: { fresh: false } });
    if (!attempt) return;
    const turn = this.opens;
    // The précisions added to this ticket's request go with it; they leave the store only once the opening arrived.
    const added = this.here();
    const details = detailsOf(added);
    this.requestError = "";
    cx.notify();
    cx.spawn(async (cx) => {
      const reply = await call("missions.create", { issueKey: issue.key, details, host });
      if ("data" in reply) {
        editWrites((ledger) => concludeWrite(ledger, key, attempt, { kind: "arrived" }));
        const now = detailsOf(added); // only those that went: one added meanwhile stays
        setDetails(added, details.every((one, index) => now[index] === one) ? now.slice(details.length) : now);
        const created = { ...reply.data, host: reply.data.host ?? host };
        const lists = this.listsOf(created.host);
        lists.missions = [...(lists.missions ?? []).filter((mission) => ticketId(mission.host, mission.issueKey) !== id), created];
        this.rebuild();
        this.stamps.set(id, ++this.clock);
      } else if (gestureOutcome(reply) === "unknown") {
        // Not confirmed, never said refused: the ticket is read again, and only a mission stage settles it.
        editWrites((ledger) => patchWrite(ledger, key, attempt, { phase: "unknown", since: Date.now(), why: openingUnknownLine(issue.key) }));
        cx.notify();
        await this.checkOpening(key, attempt);
      } else {
        editWrites((ledger) => concludeWrite(ledger, key, attempt, { kind: "released" }));
        if (turn === this.opens) this.requestError = reply.error.message;
      }
      this.refresh(cx);
      this.follow(cx);
      cx.notify();
    });
  }

  // ---- frame: left menu, pinned PILOT tab, page header ---------------------
  /** The picto of a project in its colour, outlined and filled, as V4's; grey while its host does not answer. */
  projectTile(name: string, index: number, size = 34, up = true): NativeElement {
    const color = up ? projectColor(index) : "#4A515B";
    return h_flex().flex_none().w(size).h(size).rounded(Math.round(size / 4)).border_1().border_color(color).bg(up ? tintOf(color) : CLEAR).text_color(color)
      .text_size(Math.round(size / 2)).font_semibold().items_center().justify_center().child((name || "P").slice(0, 1).toUpperCase());
  }

  /** A red count, as V4's: what waits for the operator. */
  count(value: number): NativeElement {
    return h_flex().flex_none().min_w(20).h(20).rounded(10).px(6).bg("#FF5F57").text_color("#ffffff").text_size(11).font_bold().items_center().justify_center().child(String(value));
  }

  /** How many issues a host listed; unknown until read. */
  issueCount(host: string): number | undefined {
    if (this.part === "nav") return (shared("console.state") as ConsoleState | undefined)?.issuesByHost?.[host]?.length;
    return this.hostLists.get(host)?.issues?.length;
  }

  /**
   * The servers' rail, as V4's rail of machines: each forge host with its state and how many
   * tickets wait there. The one chosen narrows the Inbox and the projects of the side menu, and becomes the project on screen.
   */
  rail(): NativeElement {
    const entries = railModel(this.servers(), this.serverNow(), (host) => { const project = this.projects?.find((one) => one.host === host); return project ? this.hostUp(project) : false; },
      this.part === "rail" ? this.inboxTold : this.inbox());
    // One server: always a circle; a bar on the rail's edge and a filled circle when chosen (no ring: the edge cuts it);
    // its state at the bottom right, what waits at the top right; its name under it. Each line centres itself.
    const server = (entry: RailEntry) => {
      const down = entry.state === "off";
      return v_flex().flex_none().w_full().items_center().gap(3)
        .child(h_flex().relative().flex_none().w_full().h(42).items_center().justify_center()
          .when(entry.on, (el) => el.child(div().absolute().left(0).top(9).w(3).h(24).rounded(2).bg("#6B6CF5")))
          .child(div().id(`server-${entry.key}`).tooltip(entry.key).relative().flex_none().w(44).h(42).flex().items_center().justify_center().cursor_pointer()
            .on_mouse_down("left", (_event, cx) => cx.stop_propagation())
            .on_click((_event, cx) => this.navigate({ kind: "server", host: entry.key }, cx))
            .child(h_flex().flex_none().w(38).h(38).rounded(19).border_1().border_color(entry.on ? "#6B6CF5" : "#262A33").bg(entry.on ? "#2A2B5E" : "#1C2029")
              .when(!entry.on, (el) => el.hover((style) => style.bg("#262A33").border_color("#3A4049")))
              .text_color(entry.on ? "#ffffff" : down ? "#6F7883" : "#C0C6CF").font_semibold().text_size(13).items_center().justify_center().child(entry.glyph))
            .when(entry.state !== undefined, (el) => el.child(div().absolute().right(1).bottom(0).w(12).h(12).rounded(6).border_2().border_color("#0A0C10").bg(down ? "#F1C25B" : "#4DD4AE")))
            .when(entry.badge > 0, (el) => el.child(h_flex().absolute().top(0).right(0).min_w(17).h(17).rounded(9).border_2().border_color("#0A0C10").bg("#FF5F57").text_color("#ffffff").text_size(10).font_bold().items_center().justify_center().px(3).child(String(entry.badge))))))
        .child(div().flex_none().w_full().px(3).text_center().truncate().text_size(10).text_color(entry.on ? "#EAEDF1" : down ? "#6F7883" : "#9AA2AD").when(entry.on, (el) => el.font_medium()).child(entry.label));
    };
    return v_flex().id("console-rail").w(RAIL_WIDTH).flex_none().h_full().bg("#0A0C10").border_r_1().border_color("#262A33").text_size(13.5)
      .child(h_flex().flex_none().w_full().h(44).items_center().justify_center().border_b_1().border_color("#262A33")
        .child(h_flex().flex_none().w(28).h(28).rounded(8).bg("#6869E7").text_color("#ffffff").font_bold().text_size(11.5).items_center().justify_center().child("LC")))
      .child(v_flex().id("servers").flex_1().min_h_0().w_full().gap(12).py(12).overflow_y_scrollbar()
        .children(entries.map(server)));
  }

  // ---- frame: servers' rail, left menu, pinned PILOT tab, page header -------
  /**
   * A general entry of the side menu, as a picto: they share one line. Its name is said on hover; outlined and filled
   * when it is the page on screen.
   */
  tool(id: string, on: boolean, picto: Picto, label: string): NativeElement {
    return h_flex().id(id).tooltip(label).relative().flex_1().min_w_0().h(40).items_center().justify_center().rounded(10).border_1()
      .border_color(on ? "#6B6CF5" : CLEAR).when(on, (el) => el.bg("#2A2B5E")).when(!on, (el) => el.hover((style) => style.bg("#1C2029")))
      .child(icon(picto, on ? "#F4F6F8" : "#C0C6CF", 19));
  }

  sidebar(): NativeElement {
    // Pilot's page shown: its entry is the selected one, not the console page under it.
    const pilotShown = shared("console.tab") === "pilot" && this.part !== undefined;
    const browserShown = shared("console.tab") === "browser" && this.part !== undefined;
    const item = (page: "inbox" | "issues" | "development" | "settings" | "briefs" | "notebook", picto: Picto, label: string, waiting = 0) => {
      // A general entry is lit for every project's page; a project's own page lights the line of its menu instead.
      // An open ticket is selected itself, under its project: Development is not selected over it.
      const on = !pilotShown && !browserShown && this.page === page && !(page !== "inbox" && own());
      return this.tool(`nav-${page}`, on, picto, label).cursor_pointer().on_click((_event, cx) => this.navigate({ kind: "show", page }, cx))
        .when(waiting > 0, (el) => el.child(h_flex().absolute().top(2).right(4).min_w(17).h(17).rounded(9).px(4).bg("#FF5F57").text_color("#ffffff").text_size(10).font_bold().items_center().justify_center().child(String(waiting))));
    };
    const all: Project[] = this.projects?.length ? this.servers() : [{ host: "", name: "", reachable: true }];
    const server = this.serverNow();
    // The rail's server narrows the projects; each keeps its place in the whole list (its colour, its id).
    const projects = all.map((project, index) => ({ project, index })).filter(({ project }) => onServer(server, project.host));
    const state = projectsState(this.projects, this.projectsError);
    // A project's line shows its own page: what is under way, then what is to do.
    const choose = (host: string, cx: Context) => this.navigate({ kind: "project", host, page: "issues" }, cx);
    const own = () => this.scope === "project";
    const shown = this.hostOnScreen() ?? "";
    const waiting = this.waitingItems();
    return v_flex().w(248).flex_none().h_full().bg("#161920").border_r_1().border_color("#262A33").text_size(14).text_color("#EAEDF1")
      // The name, in two colours as Le Studio's: the article in the title's white, the name in the accent.
      .child(h_flex().id("brand").flex_none().w_full().h(44).px(16).gap(5).items_center().border_b_1().border_color("#262A33").text_size(16).font_bold()
        .child(div().flex_none().text_color("#F4F6F8").child("La")).child(div().flex_none().text_color("#8E8FF9").child("Console")))
      .child(v_flex().flex_1().min_h_0().w_full().pt(12).pb(12).px(10).gap(4)
      .child(h_flex().id("tools").flex_none().w_full().gap(4).mb(10).pb(10).border_b_1().border_color("#262A33")
        // Briefs first: every development starts from one, before Pilot makes its tickets.
        .child(item("briefs", "brief", "Briefs : le point de départ de chaque développement"))
        .child(this.pilotEntry(pilotShown))
        .child(item("inbox", "inbox", "Inbox", waiting.length))
        // Carnet: what the QAs and the review left that does not hold a ticket; the urgent ones show on the home page too.
        .child(item("notebook", "notebook", "Carnet : ce que les QA ont relevé sans bloquer un ticket"))
        // Suivi: the work under way on every forge, team by team (it takes the place of Issues and Development).
        .child(item("development", "follow", "Suivi : le travail en cours, par forge"))
        // The project's settings, the preview's launch list and the agents' models: the menu has no line of a project's own for them.
        .child(item("settings", "settings", "Paramètres : la prévisualisation et les modèles du projet"))
        // T-170: the new console, a second screen on the same engine (its layout `console-next`, installed with this one).
        .child(this.tool("nav-next", false, "models", "Nouvelle console : le second écran, sur le même moteur").cursor_pointer().on_click(() => run("layout.switch", { name: "console-next" }))))
      .child(h_flex().flex_none().items_center().gap(8).pt(4).pb(8).px(6).text_size(14).font_semibold().text_color("#F4F6F8").child(icon("projects", "#C0C6CF", 16)).child(div().child("Projets")))
      // The engine's saved aliases (`stale`), or those this screen knew before the inventory failed this time.
      .when(this.projectsStale || (this.projectsError !== "" && state === "list"), (el) => el.child(div().mx(10).mb(6).text_size(11).text_color("#9AA2AD").child(projectsNote(true))))
      .when(state === "error", (el) => el.child(div().mx(10).mb(6).text_size(12).text_color("#F1C25B").child(`Projets illisibles : ${this.projectsError}`)))
      .when(state === "loading", (el) => el.child(div().mx(10).mb(6).text_size(12).text_color("#9AA2AD").child("Chargement…")))
      .child(v_flex().id("projects").flex_1().min_h_0().w_full().gap(4).overflow_y_scrollbar().children((state === "list" || state === "single" ? projects : []).flatMap(({ project, index }) => {
        const mine = (this.missions ?? []).filter((mission) => (mission.host ?? "") === project.host || (!this.projects?.length));
        // The project whose own page is shown; a ticket open under it is selected itself, and the project is not.
        const on = shown === project.host && own() && this.page === "issues" && !pilotShown && !browserShown;
        const up = this.hostUp(project);
        const hot = waiting.filter((one) => (one.host ?? "") === project.host || !this.projects?.length).length;
        const issues = this.issueCount(project.host);
        return [
          h_flex().id(`project-${index}`).flex_none().w_full().items_center().gap(10).px(10).py(8).rounded(10).border_1().border_color(on ? "#6B6CF5" : CLEAR)
            .when(on, (el) => el.bg("#2A2B5E"))
            .cursor_pointer().on_click((_event, cx) => choose(project.host, cx))
            .when(!on, (el) => el.hover((style) => style.bg("#1C2029")))
            .child(this.projectTile(project.name, index, 34, up))
            .child(v_flex().flex_1().min_w_0().child(div().truncate().text_size(13.5).font_semibold().text_color(up ? "#F4F6F8" : "#6F7883").child(project.name || "Projet"))
              .child(div().truncate().text_size(11.5).text_color(up ? "#9AA2AD" : "#F1C25B")
                .child(project.host ? projectLine({ host: project.host, reachable: up, forge: project.forge, outdated: this.hostLists.get(project.host)?.outdated, connection: this.connectionOf(project) }, this.hostLists.get(project.host)?.missionsError ? null : mine.length) : mine.length === 0 ? "Aucune mission en cours" : mine.length === 1 ? "1 mission" : `${mine.length} missions`)))
            // What waits for the operator there, in red; else how many issues the project lists.
            .when(hot > 0, (el) => el.child(this.count(hot)))
            .when(hot === 0 && issues !== undefined, (el) => el.child(h_flex().flex_none().min_w(22).h(22).rounded(11).px(6).bg("#2C3139").text_color("#F4F6F8").text_size(11.5).font_bold().items_center().justify_center().child(String(issues)))),
          // Its tickets under way (handed to the Pilot or launched), two lines each: its key and title, then who has it in
          // hand and since when (the human's first). The one open is selected, its project is not; a click opens its page.
          ...[...mine].sort((a, b) => Number(situationOf(b).tone === "human") - Number(situationOf(a).tone === "human")).map((mission) => {
            const open = this.page === "request" && ticketId(mission.host, mission.issueKey) === this.here();
            // Selected while its page is the one shown; only bold under Pilot or a browser.
            const current = open && !pilotShown && !browserShown;
            const situation = situationOf(mission);
            const since = situation.since ? shortSince(situation.since, Date.now()) : "";
            const old = this.part === "nav" || this.part === "rail" ? this.oldBy.get(mission.host ?? "") : (() => { const age = listAge(this.hostLists.get(mission.host ?? ""), Date.now()); return age ?? undefined; })();
            return v_flex().id(`menu-mission-${mission.host ?? ""}-${mission.issueKey}`).flex_none().ml(12).px(10).py(7).gap(4).rounded(8).border_1()
              .border_color(current ? "#6B6CF5" : CLEAR).bg(current ? "#2A2B5E" : CLEAR)
              .cursor_pointer().hover((style) => style.bg(current ? "#2A2B5E" : "#20242D"))
              .on_click((_event, cx) => {
                if (!open) this.navigate({ kind: "open", key: mission.issueKey, host: mission.host }, cx);
                else if (!current) this.showConsoleTab(); // its page is under Pilot or a browser: back to it, drafts kept
              })
              .child(h_flex().min_w_0().gap(8).items_center()
                .child(div().flex_none().font_family("JetBrains Mono").text_size(12).font_semibold().text_color("#F4F6F8").child(mission.issueKey))
                .child(div().flex_1().min_w_0().truncate().text_size(12.5).text_color(open ? "#ffffff" : "#C0C6CF").when(open, (el) => el.font_semibold()).child(mission.title)))
              .child(h_flex().min_w_0().gap(6).items_center()
                .child(this.situationPill(situation))
                .when(since !== "", (el) => el.child(div().flex_none().text_size(11.5).text_color("#9AA2AD").child(since))))
              // A list not read again, or too old: its rows say so, and since when, never a state shown as current.
              .when(old !== undefined, (el) => el.child(div().id(`menu-old-${mission.host ?? ""}-${mission.issueKey}`).truncate().text_size(11).text_color("#F1C25B").child(oldLine(old!, Date.now()))));
          }),
        ];
      }))));
  }

  /**
   * Pilot at the top of the side menu, as the PILOT tab: it shows Pilot's page, and is the selected entry while that page
   * is on screen. Drawn inert while Pilot's terminal is not connected.
   */
  pilotEntry(on: boolean): NativeElement {
    const state = shared("console.state") as ConsoleState | undefined;
    const host = this.part ? state?.pilotHost : this.hostOnScreen();
    const address = pilotAddress(terminals(), pilotOfHost(host));
    // Its picto, with its state at the corner: green once its terminal is connected.
    const entry = this.tool("nav-pilot", on, "pilot", "Pilote")
      .child(div().absolute().right(7).bottom(6).w(8).h(8).rounded_full().border_1().border_color("#161920").bg(address ? "#4DD4AE" : "#4A515B"));
    if (!address && !on) return entry.opacity(0.55);
    // The page copy opens it, for the project it shows then: never one this drawing named before a project changed.
    return entry.cursor_pointer().on_click((_event, cx) => { if (!on) this.navigate({ kind: "pilot" }, cx); });
  }

  /** A side-menu gesture: carried out here, or by the page copy when this copy is the side menu (it then shows the console tab). */
  navigate(command: NavGesture, cx: Context) {
    if (this.part !== "nav" && this.part !== "rail" && this.part !== "tabs") return this.carryOut(command, cx);
    // The last gestures, in order: one sent before the page copy took the previous one does not replace it.
    const sent = commandsSent();
    setShared("console.command", [...sent.slice(-7), { ...command, seq: Math.max(Date.now(), (sent.at(-1)?.seq ?? 0) + 1) }]);
    // The console's page comes in front at once, unless the line is one this menu itself knows gone (the page decides for the others).
    if (command.kind !== "pilot" && !((command.kind === "project" || command.kind === "open") && !this.within(command.host || undefined))) this.showConsoleTab();
    run("console.sync");
  }

  /** The first moment a target waited for a fresh inventory (null: none waits). */
  targetSince: number | null = null;
  /** One line: the host a target asked for is no longer offered (only the validated alias enters it). */
  targetNotice = "";

  /**
   * T-170, T-193.1: the target the new console left at its switch. A target off the closed list is erased and ignored. Before the inventory is fresh it
   * waits in the key (bounded). Judged: erased, then its host is chosen first if offered and the page or ticket follows; else nothing opens, and a line says so.
   */
  takeNextTarget(cx: Context) {
    const value = shared("next.openOld");
    if (value === undefined || value === null) return;
    const target = nextTargetGesture(value);
    if (target !== null && this.freshHosts === null) {
      this.targetSince ??= Date.now();
      if (Date.now() - this.targetSince < TARGET_WAIT_MS) return; // the key stays, read again at the next turn
    }
    this.targetSince = null;
    setShared("next.openOld", null);
    this.targetNotice = "";
    if (target === null) return;
    if (this.freshHosts === null || !this.freshHosts.includes(target.host)) {
      this.targetNotice = `L’hôte demandé n’est plus proposé : ${target.host}`;
      return void cx.notify();
    }
    this.carryOut({ kind: "server", host: target.host }, cx);
    this.carryOut(target.go, cx);
  }

  takeCommand(cx: Context) {
    let pilot = false;
    for (const command of commandsSent()) {
      if (command.seq <= this.handled) continue;
      this.handled = command.seq;
      this.refused = false;
      this.carryOut(command, cx);
      // The tab on screen follows the order too: a console page asked after Pilot's shows the console; a gesture
      // refused (its server left) leads nowhere and leaves Pilot in front.
      if (command.kind === "pilot") pilot = true;
      else if (pilot && !this.refused) { pilot = false; this.showConsoleTab(); }
    }
    this.leavePilot();
  }

  carryOut(command: NavGesture, cx: Context) {
    this.targetNotice = ""; // the operator went on: the line about a target is spent
    if (command.kind === "pilot") {
      // Pilot's page of the project on screen, when its terminal is connected; else the menu is drawn again.
      const host = this.hostOnScreen();
      const address = pilotAddress(terminals(), pilotOfHost(host));
      if (address) this.openPilot(address, `Pilot · ${this.projectName(host) || host || ""}`);
      return void cx.notify();
    }
    if (command.kind === "show") {
      if (command.page !== "inbox") this.scope = "all"; // a general entry: every project's
      this.show(command.page, cx);
    }
    else if (command.kind === "server") {
      // Sent by a rail drawn before the server left: nothing, the server shown stays.
      if (!this.servers().some((project) => project.host === command.host)) return void (this.refused = true);
      // The page left on the server shown is kept, to be found again when the operator comes back to it.
      const from = this.serverNow();
      if (from !== null && from !== command.host) {
        this.left.set(from, this.page === "request" && (this.requestedHost ?? "") === from ? { page: "request", ticket: this.requested, scope: this.scope } : { page: this.page === "request" ? "issues" : this.page, scope: this.scope });
      }
      // A brief folder open belongs to the server left: the list of the one chosen.
      if (this.briefOpen && this.briefOpen.host !== command.host) this.briefOpen = null;
      // A server chosen is also the project on screen.
      this.server = command.host;
      this.project = this.server;
      // The settings' own choice of a project gives way to the rail's: the page never writes to the server left.
      // A list being edited goes with it only when it is another server's.
      if (from !== command.host) {
        this.settingsHost = undefined;
        this.agentsOpen = null;
        if (this.launchEdit && this.launchEdit.host !== command.host) this.launchEdit = null;
        if (this.envEdit && this.envEdit.host !== command.host) this.envEdit = null;
      }
      // Back on a server: its page as it was left, the ticket included. A first visit keeps the page shown, except a
      // ticket, which belongs to the server left: its project's page.
      const back = from !== command.host ? this.left.get(command.host) : undefined;
      if (back?.page === "request" && back.ticket) return void this.open(back.ticket, cx, command.host);
      // The page comes back as it was left: a general entry lit in the menu, or the project's own page.
      if (back) { this.page = back.page; this.scope = back.scope; }
      else if (this.page === "request" && (this.requestedHost ?? "") !== this.server) this.page = "issues";
      this.refresh(cx);
      cx.notify();
    } else if (command.kind === "project") {
      // Sent by a menu drawn before the server left, or before another was chosen on the rail: nothing.
      if ((command.host && !this.servers().some((project) => project.host === command.host)) || !onServer(this.serverNow(), command.host)) return void (this.refused = true);
      // The project's own line folds and unfolds its menu: it stays open until clicked again. Opening it shows it.
      if (command.fold) {
        const opened = new Set(this.openedNow());
        const was = opened.delete(command.host);
        if (!was) opened.add(command.host);
        this.opened = [...opened];
        if (was) return void cx.notify();
      } else if (!this.openedNow().includes(command.host)) this.opened = [...this.openedNow(), command.host];
      this.project = command.host || undefined;
      this.scope = "project";
      if (command.page) { this.page = command.page; this.settingsHost = undefined; } // a line of the project's own menu: its page, of that project
      // The project is what the page shows; unfolded to find the line of its ticket on screen, that ticket stays.
      else if (this.page === "inbox" || (this.page === "request" && (this.requestedHost ?? "") !== command.host)) this.page = "issues";
      this.refresh(cx);
      cx.notify();
    } else if (!this.within(command.host)) this.refused = true;
    else if (!(this.page === "request" && ticketId(command.host, command.key) === this.here())) this.open(command.key, cx, command.host);
  }

  /** The side menu's copy: which hosts' lists the page copy told as old. */
  oldBy = new Map<string, { since: number; failed: boolean }>();

  /** The page copy's lists, told to the side menu now, whichever page is in front (a hidden page draws nothing). */
  tellNow() {
    if (this.part === "page") this.tell();
  }

  /** What the side menu and the tab strip draw from, told once each time it changes. */
  tell() {
    const state: ConsoleState = {
      projects: this.projects, projectsStale: this.projectsStale, projectsError: this.projectsError, project: this.project, page: this.page, requested: this.requested,
      requestedHost: this.requestedHost, missions: this.missions,
      hosts: [...this.hostLists.entries()].map(([host, lists]) => { const old = listAge(lists, Date.now()); return [host, { up: lists.up, outdated: lists.outdated, missionsError: lists.missionsError, read: lists.missions !== null, ...(old ? { old } : {}) }]; }),
      server: this.server, opened: this.opened, scope: this.scope, ...(this.freshHosts ? { servers: this.freshHosts } : {}), inbox: this.inbox().map(({ id, host }) => ({ id, host })),
      pilotHost: this.hostOnScreen(), pilotName: this.projectName(this.hostOnScreen()),
      pilotIssues: (this.hostLists.get(this.hostOnScreen() ?? "")?.issues ?? []).map(({ key, title, missionStage }) => ({ key, title, ...(missionStage ? { missionStage } : {}) })),
      issuesByHost: Object.fromEntries([...this.hostLists].filter(([host, lists]) => host !== "" && lists.issues).map(([host, lists]) =>
        [host, lists.issues!.map(({ key, title, missionStage }) => ({ key, title, ...(missionStage ? { missionStage } : {}) }))])),
    };
    const text = JSON.stringify(state);
    if (text === this.told) return;
    this.told = text;
    setShared("console.state", state);
  }

  /** The side menu and the tab strip take what the page copy told. */
  adopt() {
    const state = shared("console.state") as ConsoleState | undefined;
    if (!state) return;
    this.projects = state.projects;
    this.projectsStale = state.projectsStale;
    this.projectsError = state.projectsError ?? "";
    this.project = state.project;
    this.page = state.page as Page;
    this.requested = state.requested;
    this.requestedHost = state.requestedHost;
    this.missions = state.missions;
    this.server = state.server ?? null;
    this.opened = state.opened ?? null;
    this.scope = state.scope ?? "all";
    this.freshHosts = state.servers ?? null;
    this.inboxTold = state.inbox ?? [];
    this.oldBy = new Map(state.hosts.flatMap(([host, one]) => one.old ? [[host, one.old] as const] : []));
    this.hostLists = new Map(state.hosts.map(([host, one]) => [host, { issues: null, issuesError: "", issuesProblems: [], missions: one.read ? [] : null, missionsError: one.missionsError, missionsProblems: [], up: one.up, outdated: one.outdated }]));
  }

  /** The ticks spent waiting for Pilot's terminal at a launch (`console.start`). */
  startWaits = 0;

  /** At a launch, Pilot's page first (`console.start`), once the project and its Pilot's terminal are known. */
  openPilotAtStart(cx: Pick<Context, "notify">) {
    if (shared("console.start") !== "pilot") { this.startWaits = 0; return; }
    const state = shared("console.state") as ConsoleState | undefined;
    // The page copy aims at the project it shows now, as `openPilot` does: never at one an older publication named.
    const host = this.part === "page" ? this.hostOnScreen() : state?.pilotHost;
    const name = this.part === "page" ? this.projectName(host) : state?.pilotName;
    const address = pilotAddress(terminals(), pilotOfHost(host));
    if (!openPilotAtStart(shared("console.start"), address)) {
      // A Pilot that never shows (its session down, the host unreachable): the waiting page gives way to the Issues.
      if (++this.startWaits >= PILOT_START_WAITS) { this.startWaits = 0; setShared("console.start", ""); }
      cx.notify(); // the waiting page's dots move on
      return;
    }
    this.startWaits = 0;
    setShared("console.start", "");
    this.openPilot(address!, `Pilot · ${name || host || ""}`);
  }

  /** Pilot's tab: its live terminal in the page area, beside the side menu, under the tab strip. */
  /**
   * Pilot's page on screen is not the one of the project the page shows (its server left, or another copy opened it
   * from an older publication, before a gesture of the rail was taken): the Pilot of the project on screen takes its
   * place, its own terminal and chat, or the console's page when it has none. Nothing typed under a project's name
   * goes to another's Pilot.
   */
  leavePilot() {
    if (this.part !== "page" || shared("console.tab") !== "pilot") return;
    if (!this.projects?.length) return; // an engine without projects: its only Pilot
    const shown = layout();
    const mounted = pilotInLayout(shown);
    const open = terminals();
    if (!mounted) return;
    const host = this.hostOnScreen();
    const address = pilotAddress(open, pilotOfHost(host));
    // Right when the chat mounted is this project's (if a chat is mounted) and so is the terminal: its live Pilot, or,
    // while that one is not seen, a terminal that is no other offered server's Pilot.
    const chat = hostInLayout(shown);
    // Whose Pilot was mounted is remembered when it is (a terminal alone carries no alias): a server that left is told
    // from the project on screen even when that one has no terminal yet.
    const owner = shared("console.pilotOwner") as string | undefined;
    const other = owner !== undefined ? owner !== host : this.servers().some((project) => project.host !== host && pilotAddress(open, pilotOfHost(project.host)) === mounted);
    if (host !== undefined && (!chat || chat === host) && (address ? address === mounted : !other)) return;
    if (address) this.openPilot(address, `Pilot · ${this.projectName(host) || host || ""}`);
    else this.showConsoleTab();
  }

  openPilot(address: string, title: string) {
    if (!this.part) return this.showTerminal(address, title); // the console alone in its layout: a window over it
    // The name over Pilot's page, its terminal and where its prompt goes change together: told before it is mounted.
    if (this.part === "page") this.tell();
    const engine = (props() as { engine: string }).engine;
    const state = shared("console.state") as ConsoleState | undefined;
    const host = this.part === "page" ? this.hostOnScreen() : state?.pilotHost;
    const mode = pilotMode(shared("console.pilotModes") as PilotModes | undefined, host);
    const fallback = pilotFallback(host);
    // Whose terminal it is, by its address when a server offered has it; else the project it is opened for.
    const all = terminals();
    setShared("console.pilotOwner", this.servers().find((project) => pilotAddress(all, pilotOfHost(project.host)) === address)?.host ?? host ?? "");
    // The layout holds one Pilot terminal: set it again only when the terminal (a restarted session) or the drawing changed.
    const shown = layout();
    if (pilotInLayout(shown) !== address || modeInLayout(shown) !== mode || (mode === "chat" && fallbackInLayout(shown) !== fallback) || hostInLayout(shown) !== (host ?? "")) {
      run("layout.set", { layout: consoleLayout(engine, address, "pilot", mode, fallback, host, browsersInLayout(shown), currentBrowser()) });
    }
    else run("layout.select", { stack: "console-page", child: "console-pilot" });
    setShared("console.tab", "pilot");
    setShared("console.nav", navCount() + 1);
  }

  showConsoleTab() {
    if (!this.part) return;
    run("layout.select", { stack: "console-page", child: "console-content" });
    setShared("console.tab", "console");
    setShared("console.nav", navCount() + 1);
  }

  browserJobs: BrowserJob[] = []; // asked, waiting their turn
  browserJob: BrowserJob | undefined; // the one being carried out
  browserCancelled = false; // the start being carried out was crossed
  browserError = "";
  browserMissed = new Map<string, number>();
  browserBin = "";

  /** What the operator did last: a late return shows a browser only if this has not changed since it was asked. */
  navMark(): string {
    return `${navCount()}|${lastCommand()}`;
  }

  /**
   * Asks for one thing ("+", pages, a cross). Whoever asks while nothing runs carries the queue out, one job after the
   * other; a job asked meanwhile waits its turn: no click is lost, and no job sees another half done.
   */
  async browserRun(cx: Pick<Context, "notify">, job: BrowserJob) {
    if (this.part !== "tabs") return;
    this.browserJobs.push(job);
    cx.notify();
    if (this.browserJob) return;
    while ((this.browserJob = this.browserJobs.shift())) {
      const now = this.browserJob;
      this.browserCancelled = false;
      try {
        if (now.kind === "close") await this.closeJob(now.address);
        else if (now.kind === "new") {
          const address = await this.startBrowser(cx);
          if (address && this.navMark() === now.mark) this.showBrowser(address);
        }
        else await this.pagesJob(cx, now.pages, now.mark);
      } catch {
        this.browserError = "Impossible de terminer l’action";
      }
      cx.notify();
    }
  }

  /** `console.browser`: the pages `browse.sh` left, in a browser. A notice whose pages were already taken does nothing. */
  async browserAsked(cx: Pick<Context, "notify">) {
    const mark = this.navMark(); // before the reading: what the operator does meanwhile counts
    const taken = await exec("/bin/sh", ["-c", BROWSER_TAKE, "sh", `${appHome()}/${BROWSER_PAGES_DIR}`]);
    const pages = pagesAsked(taken.stdout);
    if (pages.length) await this.browserRun(cx, { kind: "pages", pages, mark });
  }

  async findBrowser(): Promise<string> {
    if (this.browserBin) return this.browserBin;
    const found = await exec("/bin/sh", ["-c", BROWSER_FIND]);
    const bin = found.code === 0 ? found.stdout.trim().split("\n").at(-1) ?? "" : "";
    return (this.browserBin = bin.startsWith("/") ? bin : "");
  }

  /**
   * Starts a browser, on `page` or on an empty page, and keeps its terminal. Crossed while it started, its terminal is
   * ended and nothing is kept; if it does not end, it is kept after all, with its tab and its cross to try again.
   */
  async startBrowser(cx: Pick<Context, "notify">, page?: string): Promise<string | undefined> {
    this.browserError = "";
    cx.notify();
    const bin = await this.findBrowser();
    if (!bin) return void (this.browserError = "terminal-browser introuvable");
    const started = await hc(browserStart(bin, home(), page));
    const address = started.code === 0 ? (JSON.parse(started.stdout) as { address?: unknown }).address : undefined;
    if (typeof address !== "string" || address === "") return void (this.browserError = "Impossible de démarrer le navigateur");
    if (this.browserCancelled) {
      if (await this.endTerminal(address)) return undefined;
      this.browserError = "Impossible de fermer le navigateur";
    }
    setShared("console.browsers", [...keptBrowsers().filter((one) => one !== address), address]);
    return address;
  }

  /**
   * Pages asked from a shell: in the browser shown last (else the newest; one just started and not listed yet counts),
   * started when there is none. A browser found ended when its turn comes (quit from inside, Herdr's list late) is
   * forgotten and another takes the pages. The browser takes the screen only if the operator has not moved since.
   */
  async pagesJob(cx: Pick<Context, "notify">, pages: readonly string[], asked: string) {
    let rest = [...pages];
    let mark = asked;
    const show = (address: string) => {
      if (this.navMark() !== mark) return;
      this.showBrowser(address);
      mark = this.navMark(); // this showing is not a move of the operator
    };
    for (let round = 0; round < 3 && rest.length; round++) {
      const list = terminals();
      let target = browserTarget(keptBrowsers().filter((one) => browserState(list, one) !== "ended"), currentBrowser());
      if (!target) {
        target = await this.startBrowser(cx, rest[0]);
        if (!target) return;
        rest = rest.slice(1);
      }
      show(target);
      const outcome = await this.sendPages(target, rest);
      if (outcome === "sent") return;
      if (outcome === "failed") return void (this.browserError = "Impossible d’ouvrir la page");
      this.dropBrowser(target);
    }
    if (rest.length) this.browserError = "Impossible d’ouvrir la page";
  }

  /** Opens pages as tabs of that browser of the console: the one drawn on its terminal's tty, found by its key. */
  async sendPages(address: string, pages: readonly string[]): Promise<"sent" | "failed" | "ended"> {
    if (!pages.length) return "sent";
    const bin = await this.findBrowser();
    if (!bin) return "failed";
    let key: string | undefined;
    // A browser just started takes a moment to register itself.
    for (let attempt = 0; !key && attempt < 12; attempt++) {
      if (attempt) await exec("/bin/sleep", ["0.5"]);
      if (!keptBrowsers().includes(address)) return "ended"; // the watch forgot it meanwhile: another takes the pages
      const pid = terminals().find((terminal) => terminal.address === address)?.pid;
      // Herdr's list can be a few seconds late: a program that is gone has ended, whatever the list still says.
      const process = typeof pid === "number" ? await exec("/bin/ps", ["-o", "tty=", "-p", String(pid)]) : undefined;
      if (browserState(terminals(), address) === "ended" || (process !== undefined && process.code !== 0)) return "ended";
      if (!process) continue;
      const listing = await exec(bin, ["ls", "--all", "--json"]);
      key = listing.code === 0 ? browserKey(listing.stdout, process.stdout.trim()) : undefined;
    }
    if (!key) return keptBrowsers().includes(address) ? "failed" : "ended"; // forgotten during the last look: nothing was sent yet
    let sent = true;
    for (const page of pages) sent = (await exec(bin, ["new-tab", "--browser", key, pageArg(page)])).code === 0 && sent;
    return sent ? "sent" : "failed";
  }

  /** Shows a kept browser's page; the layout is set again only when it does not hold the kept browsers, Pilot's page kept as it is drawn. */
  showBrowser(address: string) {
    const shown = layout();
    const kept = keptBrowsers();
    setShared("console.browser", address);
    if (browsersInLayout(shown).join("\n") !== kept.join("\n")) {
      const engine = (props() as { engine: string }).engine;
      run("layout.set", { layout: consoleLayout(engine, pilotInLayout(shown), "browser", modeInLayout(shown), fallbackInLayout(shown), hostInLayout(shown) || undefined, kept, address) });
    }
    else run("layout.select", { stack: "console-page", child: `console-browser-${address}` });
    setShared("console.tab", "browser");
    setShared("console.nav", navCount() + 1);
  }

  /** A cross: that browser's terminal is ended, and only then its tab and its page go. One that does not end keeps both, and the strip says so. */
  async closeJob(address: string) {
    if (!keptBrowsers().includes(address)) return;
    this.browserError = "";
    if (await this.endTerminal(address)) this.dropBrowser(address);
    else this.browserError = "Impossible de fermer le navigateur";
  }

  /** Ends a terminal and removes it. True only when its end is known: the kill was taken, or Herdr lists it ended. */
  async endTerminal(address: string): Promise<boolean> {
    let killed = false;
    try {
      killed = (await hc(["kill", address])).code === 0;
    } catch { /* judged below */ }
    if (!killed && browserState(terminals(), address) !== "ended") return false;
    try {
      await hc(["rm", address]); // a finished terminal is only tidied away: its failure changes nothing
    } catch { /* tidying only */ }
    return true;
  }

  /** Whether a cross was clicked on that browser and is waiting or being carried out. */
  browserClosing(address: string): boolean {
    return [this.browserJob, ...this.browserJobs].some((job) => job?.kind === "close" && job.address === address);
  }

  /** The cross of a browser that has not started yet: taken out of the queue, or, already starting, ended when it returns. */
  cancelBrowserStart(cx: Pick<Context, "notify">, queued: BrowserJob | undefined) {
    if (queued) this.browserJobs = this.browserJobs.filter((job) => job !== queued);
    else this.browserCancelled = true;
    cx.notify();
  }

  /** Forgets a browser: its page out of the layout (the others and Pilot's kept as drawn), the console's page back if it was the one shown. */
  dropBrowser(address: string) {
    const shown = layout();
    const tab = tabOf(shared("console.tab"));
    const rest = keptBrowsers().filter((one) => one !== address);
    const leaving = tab === "browser" && currentBrowser() === address;
    setShared("console.browsers", rest);
    this.browserMissed.delete(address);
    if (currentBrowser() === address) setShared("console.browser", rest.at(-1) ?? "");
    if (browsersInLayout(shown).includes(address)) {
      const engine = (props() as { engine: string }).engine;
      run("layout.set", { layout: consoleLayout(engine, pilotInLayout(shown), leaving ? "console" : tab, modeInLayout(shown), fallbackInLayout(shown), hostInLayout(shown) || undefined, rest, currentBrowser()) });
    }
    // The console's page comes back as a click on its tab brings it: once on screen, then told (a page told while still
    // hidden behind the browser was drawn empty).
    if (leaving) {
      run("layout.select", { stack: "console-page", child: "console-content" });
      setShared("console.tab", "console");
      setShared("console.nav", navCount() + 1);
    }
  }

  /** Every 2 s: a browser whose terminal has ended (quit from inside) gives its tab and its page back. */
  watchBrowser(cx: Pick<Context, "notify">) {
    const list = terminals();
    for (const address of keptBrowsers()) {
      if (this.browserClosing(address)) continue;
      const next = browserWatch(browserState(list, address), this.browserMissed.get(address) ?? 0);
      this.browserMissed.set(address, next.missed);
      if (!next.drop) continue;
      this.dropBrowser(address);
      cx.notify();
    }
  }

  // ── T-167: the Pilot's restart on Pilot's page, and the console's code in the common strip ──

  /** The head of Pilot's page: what the host says of the restart (null: nothing to say, or a host that does not say it). */
  pilotNote: PilotRestartView | null = null;
  /** What the last gesture of the page said (a "do not restart", a refusal), kept a few minutes. */
  pilotNoteSaid: { text: string; warn: boolean; at: number } | null = null;
  pilotNoteBusy = false;
  /** The strip's reading of the console's code, and what "Relancer la console" last said. */
  codeNow: "current" | "screen" | "engine" | "both" | null = null;
  reloadSaid: string | null = null;
  reloading = false;

  /** Reads the control's restart state (`team.list`): the head's own reading. A failed reading keeps what was said. */
  readPilotNote(cx: Spawner) {
    const host = this.pilotHostOf();
    cx.spawn(async (cx) => {
      const reply = await call("team.list", host ? { host } : {});
      if (this.pilotHostOf() !== host) return;
      if ("data" in reply) this.pilotNote = pilotRestartView(reply.data.find((one) => one.kind === "control"), Date.now());
      if (this.pilotNoteSaid && Date.now() - this.pilotNoteSaid.at > 300_000) this.pilotNoteSaid = null;
      this.shareNoteRow(host);
      cx.notify();
    });
  }

  /** Tells the layout whether the head has a row to draw: the head's block is taller by that row (drawn again when it changes). */
  shareNoteRow(host: string | undefined) {
    const shown = this.pilotNote !== null || this.pilotNoteSaid !== null;
    if (shown === pilotNoteRow(host)) return;
    setShared("console.pilotNote", { ...((shared("console.pilotNote") as Record<string, boolean> | undefined) ?? {}), [host ?? ""]: shown });
    if (this.layoutOutOfDate(host)) return;
    const address = pilotInLayout(layout()) ? pilotAddress(terminals(), pilotOfHost(host)) ?? (hostInLayout(layout()) === (host ?? "") ? pilotInLayout(layout()) : undefined) : undefined;
    if (!address || !this.part) return;
    const mode = pilotMode(shared("console.pilotModes") as PilotModes | undefined, host);
    run("layout.set", { layout: consoleLayout((props() as { engine: string }).engine, address, tabOf(shared("console.tab")), mode, pilotFallback(host), host, browsersInLayout(layout()), currentBrowser(), shown) });
  }

  /** "Relancer maintenant": the button of Suivi and Paramètres, with its question when the Pilot works (nothing is cut by a no). */
  restartFromHead(host: string | undefined, cut: boolean, cx: Context) {
    if (this.pilotNoteBusy) return;
    this.pilotNoteBusy = true;
    this.pilotNoteSaid = null;
    cx.notify();
    cx.spawn(async (cx) => {
      const reply = await call("agents.restartPilot", { host, ...(cut ? { cut: true } : {}) });
      this.pilotNoteBusy = false;
      if ("data" in reply && reply.data.working) this.pilotCutAsking.add(host ?? "");
      else if (!("data" in reply)) this.pilotNoteSaid = { text: gestureOutcome(reply) === "unknown" ? "Forge n’a pas confirmé le redémarrage : regardez le terminal du Pilote." : reply.error.message, warn: true, at: Date.now() };
      this.readPilotNote(cx);
      cx.notify();
    });
  }

  /** "Ne pas relancer": the host drops its note; the session keeps its instructions, and the page says so. */
  dropFromHead(host: string | undefined, cx: Context) {
    if (this.pilotNoteBusy) return;
    this.pilotNoteBusy = true;
    cx.notify();
    cx.spawn(async (cx) => {
      const reply = await call("agents.dropRestart", { host });
      this.pilotNoteBusy = false;
      this.pilotNoteSaid = "data" in reply
        ? { text: PILOT_NOTE_DROPPED, warn: false, at: Date.now() }
        : { text: gestureOutcome(reply) === "unknown" ? "Forge n’a pas confirmé le retrait : la page le relit." : reply.error.message, warn: true, at: Date.now() };
      this.readPilotNote(cx);
      cx.notify();
    });
  }

  /** The row under Pilot's header: the restart owed with its two gestures, or the restart done, or what the last gesture said. */
  pilotNoteRowView(host: string | undefined): NativeElement[] {
    const view = this.pilotNote;
    const said = this.pilotNoteSaid;
    if (view === null && said === null) return [];
    const now = Date.now();
    const key = host ?? "";
    const text = (label: string, warn: boolean) => div().min_w_0().flex_1().truncate().text_size(12.5).text_color(warn ? "#F1C25B" : "#9AA2AD").child(label);
    const chip = (id: string, label: string, on?: (cx: Context) => void) => {
      const el = h_flex().id(id).flex_none().h(30).px(12).items_center().rounded(8).border_1().border_color("#262A33").bg("#20242D")
        .text_size(12.5).font_semibold().text_color(on ? "#C0C6CF" : "#6F7883").child(label);
      return on ? el.cursor_pointer().hover((style) => style.text_color("#ffffff")).on_click((_event, cx) => on(cx)) : el.opacity(0.6);
    };
    const row = h_flex().id("pilot-note-row").h(PILOT_NOTE_ROW).flex_none().items_center().gap(10);
    if (view?.kind === "pending") {
      const free = !this.pilotNoteBusy;
      const line = pilotPendingLine(view, said, now);
      return [row.child(text(line.text, line.warn))
        .children(this.pilotRestartControls(key, "pilot-note-restart", free, (cut, cx) => this.restartFromHead(host, cut, cx), "Relancer maintenant"))
        .when(view.canDrop && !this.pilotCutAsking.has(key), (el) => el.child(chip("pilot-note-drop", "Ne pas relancer", free ? (cx) => this.dropFromHead(host, cx) : undefined)))];
    }
    if (said !== null) return [row.child(text(said.text, said.warn))];
    return [row.child(text(pilotNoteText(view!, now), false))];
  }

  /** The strip's reading of the console's code: every few seconds, and drawn only when it changes. */
  watchCode(cx: Spawner) {
    cx.spawn(async (cx) => {
      const verdict = await engineLink().codeStatus().catch(() => null);
      if (verdict === this.codeNow) return;
      this.codeNow = verdict;
      cx.notify();
    });
  }

  /**
   * "Relancer la console" (T-167): the screens are installed again (the app reloads an installed module by itself, and keeps the last
   * valid version of one that does not load), and the older engine leaves by itself. Nothing quits or restarts the application. Acts
   * on this machine only. Said in the strip, and in a notification that outlives the reload.
   */
  reloadConsole(cx: Context) {
    if (this.reloading) return;
    this.reloading = true;
    this.reloadSaid = null;
    cx.notify();
    cx.spawn(async (cx) => {
      const installer = `${(props() as { engine: string }).engine.replace(/[^/]*$/, "")}install.ts`;
      let ok = false;
      try { ok = (await exec("env", ["NODE_NO_WARNINGS=1", `HERDR_APP_HOME=${appHome()}`, "node", installer, "--reload"], { timeout: 60_000 })).code === 0; } catch { /* said below */ }
      this.reloading = false;
      this.reloadSaid = ok ? CONSOLE_RELOADED : CONSOLE_NOT_RELOADED;
      notify({ title: "Console", body: this.reloadSaid, level: ok ? "info" : "warning" });
      cx.notify();
    });
  }

  /** The notes the strip draws (T-167): the console's code older than the clone's, and the host newer than this machine's clone. */
  codeBand(): NativeElement[] {
    const projects = this.part ? (shared("console.state") as ConsoleState | undefined)?.projects : this.projects;
    const pill = (id: string, text: string, ...more: NativeElement[]) => h_flex().id(id).flex_none().max_w(560).h(30).px(12).gap(10).items_center().rounded(8).border_1().border_color("#6B5218").bg("#2A2112")
      .text_size(12).text_color("#F1C25B").child(div().min_w_0().truncate().child(text)).children(more);
    return codeNotes(this.codeNow ?? undefined, projects).map((note) => note === "console-older"
      ? pill("code-older", this.reloadSaid ?? CODE_OLDER,
        ...(this.reloadSaid === null || this.reloadSaid === CONSOLE_NOT_RELOADED ? [h_flex().id("code-reload").flex_none().h(24).px(10).items_center().rounded(6).border_1().border_color("#6B5218").text_size(12).font_semibold()
          .text_color(this.reloading ? "#6F7883" : "#F1C25B").child(this.reloading ? "Relance…" : "Relancer la console")
          .when(!this.reloading, (el) => el.cursor_pointer().hover((style) => style.text_color("#ffffff")).on_mouse_down("left", (_event, cx) => cx.stop_propagation()).on_click((_event, cx) => this.reloadConsole(cx)))] : []))
      : pill("host-newer", HOST_NEWER));
  }

  /**
   * The tab strip (`.ftabs`), as in the mockups: PILOT, then "+" drawn inert. PILOT shows Pilot's page and, clicked again
   * while selected, the console's page; the side menu also brings the console's page back.
   */
  tabStrip(): NativeElement {
    const shownTab = this.part ? tabOf(shared("console.tab")) : "console";
    const tab = shownTab === "pilot" ? "pilot" : "console";
    const state = shared("console.state") as ConsoleState | undefined;
    const host = this.part ? state?.pilotHost : this.hostOnScreen();
    const name = this.part ? state?.pilotName ?? "" : this.projectName(host);
    const address = pilotAddress(terminals(), pilotOfHost(host));
    const on = tab === "pilot";
    const live = address !== undefined || on;
    // A real tab: the whole rectangle (the strip's full height, padding included) takes the click, with the pointer,
    // a hover state, and the selected look (the page's background and an accent line at the bottom). It is never
    // window-drag chrome: the press stops here.
    const pilot = v_flex().id("pilot-tab").h_full().flex_none().border_r_1().border_color("#262A33").bg(on ? "#0F1115" : CLEAR)
      .text_size(12.5).text_color(on ? "#ffffff" : "#C0C6CF")
      .child(h_flex().flex_1().items_center().gap(8).px(18)
        .child(div().w(7).h(7).rounded_full().bg(address ? "#4DD4AE" : "#4A515B"))
        .child(div().font_family("JetBrains Mono").when(on, (el) => el.font_semibold()).child("PILOT"))
        .when(!address, (el) => el.child(div().text_size(11.5).text_color("#9AA2AD").child("terminal de Pilot non connecté"))))
      // The selected tab's accent line, at the bottom.
      .child(div().flex_none().h(2).w_full().bg(on ? "#6B6CF5" : CLEAR));
    // Browsers come when asked and go when closed: a tab each, drawn as PILOT, with a cross that ends it, then "+",
    // always there, which starts another. A tab is the selected one only while the page area really shows its terminal.
    // The tabs shrink when they are many: "+" keeps its place in the window.
    const list = terminals();
    const kept = keptBrowsers();
    const inTree = browsersInLayout(layout());
    const current = currentBrowser();
    const browserTab = (id: string, label: string, live: boolean, on: boolean, note: string, close: ((cx: Context) => void) | undefined, click: (cx: Context) => void) =>
      v_flex().id(`browser-tab-${id}`).h_full().min_w(56).border_r_1().border_color("#262A33").bg(on ? "#0F1115" : CLEAR)
        .text_size(12.5).text_color(on ? "#ffffff" : "#C0C6CF")
        .child(h_flex().flex_1().min_w_0().items_center().gap(8).pl(18).pr(10)
          .child(div().w(7).h(7).flex_none().rounded_full().bg(live ? "#4DD4AE" : "#4A515B"))
          .child(div().min_w_0().truncate().font_family("JetBrains Mono").when(on, (el) => el.font_semibold()).child(label))
          .when(note !== "", (el) => el.child(div().flex_none().text_size(11.5).text_color("#9AA2AD").child(note)))
          .when(close !== undefined, (el) => el.child(h_flex().id(`browser-close-${id}`).w(20).h(20).flex_none().items_center().justify_center().rounded(5).text_size(13).text_color("#9AA2AD")
            .cursor_pointer().hover((style) => style.bg("#262A33").text_color("#ffffff"))
            .on_mouse_down("left", (_event, cx) => cx.stop_propagation())
            .on_click((_event, cx) => { cx.stop_propagation(); close!(cx); }).child("×"))))
        .child(div().flex_none().h(2).w_full().bg(on ? "#6B6CF5" : CLEAR))
        .cursor_pointer().hover((style) => style.bg(on ? "#0F1115" : "#20242D").text_color("#ffffff"))
        .on_mouse_down("left", (_event, cx) => cx.stop_propagation())
        .on_click((_event, cx) => click(cx));
    const browserTabs = kept.map((address, index) => {
      const on = shownTab === "browser" && current === address && inTree.includes(address);
      const closing = this.browserClosing(address);
      return browserTab(address, kept.length > 1 ? `NAVIGATEUR ${index + 1}` : "NAVIGATEUR", browserState(list, address) === "live", on, closing ? "fermeture…" : "",
        closing ? undefined : (cx) => cx.spawn(async (cx) => this.browserRun(cx, { kind: "close", address })),
        (cx) => { if (on) this.showConsoleTab(); else { this.showBrowser(address); cx.notify(); } });
    });
    // One more tab per browser asked by "+" and not there yet: the one starting, then those waiting their turn.
    const starting = this.browserJob?.kind === "new" && !this.browserCancelled ? [undefined] : [];
    [...starting, ...this.browserJobs.filter((job) => job.kind === "new")].forEach((queued, index) => {
      browserTabs.push(browserTab(`starting-${index}`, "NAVIGATEUR", false, false, "ouverture…", (cx) => this.cancelBrowserStart(cx, queued), () => {}));
    });
    // The pages pinned from their title: a tab each, between PILOT and the browsers. A click shows the page (the side
    // menu's own gesture); the cross takes the tab away, never the page.
    const published = shared("console.state") as ConsoleState | undefined;
    const pinTabs = pinsOf(shared("console.pins")).map((pin, index) => {
      const lit = shownTab === "console" && pinShown(pin, published);
      return v_flex().id(`pin-tab-${index}`).h_full().min_w(56).border_r_1().border_color("#262A33").bg(lit ? "#0F1115" : CLEAR)
        .text_size(12.5).text_color(lit ? "#ffffff" : "#C0C6CF")
        .child(h_flex().flex_1().min_w_0().items_center().gap(8).pl(16).pr(10)
          .child(icon("pin", lit ? "#8E8FF9" : "#6F7883", 12))
          .child(div().min_w_0().truncate().font_family("JetBrains Mono").when(lit, (el) => el.font_semibold()).child(pin.label))
          .child(h_flex().id(`pin-close-${index}`).w(20).h(20).flex_none().items_center().justify_center().rounded(5).text_size(13).text_color("#9AA2AD")
            .cursor_pointer().hover((style) => style.bg("#262A33").text_color("#ffffff"))
            .on_mouse_down("left", (_event, cx) => cx.stop_propagation())
            .on_click((_event, cx) => { cx.stop_propagation(); setShared("console.pins", togglePin(pinsOf(shared("console.pins")), pin)); run("console.sync"); cx.notify(); }).child("×")))
        .child(div().flex_none().h(2).w_full().bg(lit ? "#6B6CF5" : CLEAR))
        .cursor_pointer().hover((style) => style.bg(lit ? "#0F1115" : "#20242D").text_color("#ffffff"))
        .on_mouse_down("left", (_event, cx) => cx.stop_propagation())
        .on_click((_event, cx) => this.navigate(pin.go, cx));
    });
    const plus = h_flex().h_full().flex_none().items_center().gap(10).px(10)
      .child(h_flex().id("browser-open").w(26).h(26).flex_none().items_center().justify_center().rounded(6).text_size(15).text_color("#9AA2AD")
        .cursor_pointer().hover((style) => style.bg("#20242D").text_color("#ffffff"))
        .on_mouse_down("left", (_event, cx) => cx.stop_propagation())
        .on_click((_event, cx) => { const mark = this.navMark(); cx.spawn(async (cx) => this.browserRun(cx, { kind: "new", mark })); }).child("+"))
      .when(this.browserError !== "", (el) => el.child(div().text_size(11.5).text_color("#F1C25B").truncate().child(this.browserError)));
    // No tab for the console's own page: the side menu chooses it (a project, a ticket, Inbox, Suivi) and brings it back
    // from Pilot or a browser.
    return h_flex().h(44).flex_none().w_full().items_stretch().bg("#0C0E12").border_b_1().border_color("#262A33")
      .child(live ? pilot.cursor_pointer().hover((style) => style.bg(on ? "#0F1115" : "#20242D").text_color("#ffffff"))
        .on_mouse_down("left", (_event, cx) => cx.stop_propagation())
        .on_click((_event, cx) => {
          if (pilotTabClick(tab, address !== undefined) === "console") return this.showConsoleTab();
          // The tab drawn for one project, clicked once the page published another: its terminal is not the project's
          // now. Nothing opens (never one project's header over another's terminal); the tab is drawn again.
          const now = this.part ? (shared("console.state") as ConsoleState | undefined)?.pilotHost : this.hostOnScreen();
          if (now !== host || pilotAddress(terminals(), pilotOfHost(now)) !== address) return void cx.notify();
          this.openPilot(address!, `Pilot · ${name || host || ""}`);
        })
        : pilot.opacity(0.55))
      .when(this.part === "tabs", (el) => el.child(h_flex().h_full().min_w_0().items_stretch().children(pinTabs).children(browserTabs)).child(plus))
      // The notes about the console's code: in sight of every page, as long as they hold.
      .child(h_flex().h_full().flex_1().min_w_0().items_center().justify_end().gap(8).px(12).children(this.codeBand()));
  }

  /** Pilot's terminal for a mission: the one the engine names, else the one of its host. */
  pilotTerminalOf(detail: Pick<MissionDetail, "pilotTerminal" | "host">): string | undefined {
    return pilotAddress(terminals(), detail.pilotTerminal ?? pilotOfHost(detail.host ?? this.requestedHost));
  }

  /** The host a Pilot copy belongs to: its own (`props().host`), else the project on screen as told. */
  pilotHostOf(): string | undefined {
    const own = (props() as { host?: string }).host;
    return own || (shared("console.state") as ConsoleState | undefined)?.pilotHost;
  }

  /** The project on screen: the open ticket's, else the one chosen in the menu, else the only one. */
  hostOnScreen(): string | undefined {
    return (this.page === "request" ? this.requestedHost : undefined) ?? this.project ?? this.servers()[0]?.host;
  }

  /** A title's pin: small and grey before the title, in the accent colour once its page is a tab of the strip. */
  pinMark(pin: Pin): NativeElement {
    const on = pinsOf(shared("console.pins")).some((one) => samePin(one, pin));
    return h_flex().id(`pin-${pin.label}`).flex_none().w(20).h(20).items_center().justify_center().rounded(5)
      .tooltip(on ? "Retirer l’onglet" : "Épingler en onglet").cursor_pointer().hover((style) => style.bg("#20242D"))
      .on_click((_event, cx) => { setShared("console.pins", togglePin(pinsOf(shared("console.pins")), pin)); run("console.sync"); cx.notify(); })
      .child(icon("pin", on ? "#8E8FF9" : "#5B6370", 13));
  }

  header(picto: Picto, title: string, sub: NativeElement, right?: NativeElement, pin?: Pin): NativeElement {
    // The title and the line under it hold in the pictogram's height (44), on every page. No line height set here:
    // a bare number is read as a multiple of the text size, and the text leaves the row.
    return h_flex().h(52).flex_none().items_center().gap(14)
      .child(h_flex().w(44).h(44).flex_none().rounded(10).border_1().border_color("#6B6CF5").bg("#2A2B5E").items_center().justify_center().child(icon(picto, "#B7B8FF", 20)))
      .child(v_flex().flex_1().min_w_0().h(44).justify_center().gap(1)
        .child(h_flex().flex_none().min_w_0().items_center().gap(6)
          .child(div().min_w_0().text_size(19).font_semibold().truncate().child(title))
          .when(pin !== undefined, (el) => el.child(this.pinMark(pin!))))
        .child(sub.flex_none().text_size(13).text_color("#9AA2AD")))
      .when(right !== undefined, (el) => el.child(right!));
  }

  /** The "Chat | Terminal" switch of Pilot's page (mockups etats/11 and 12): the selected side in the accent colour. */
  pilotSwitch(host: string | undefined): NativeElement {
    const modes = shared("console.pilotModes") as PilotModes | undefined;
    const mode = pilotMode(modes, host);
    const side = (id: PilotMode, label: string) => {
      const on = mode === id;
      const el = h_flex().id(`pilot-mode-${id}`).px(16).py(8).items_center().bg(on ? "#6B6CF5" : "#20242D").text_color(on ? "#ffffff" : "#9AA2AD").child(label);
      return on ? el : el.cursor_pointer().hover((style) => style.text_color("#ffffff")).on_click(() => this.setPilotMode(host, id));
    };
    return h_flex().flex_none().rounded(10).border_1().border_color("#262A33").overflow_hidden().text_size(13.5).font_semibold()
      .child(side("chat", "Chat")).child(side("terminal", "Terminal"));
  }

  /** Remembers the mode of a project's Pilot page. */
  setPilotMode(host: string | undefined, mode: PilotMode) {
    setShared("console.pilotModes", withPilotMode(shared("console.pilotModes") as PilotModes | undefined, host, mode));
    // A switch drawn for a project that is no longer the one of Pilot's page, or while that page is not in front: the
    // mode is remembered, nothing is mounted.
    if (this.part && (((shared("console.state") as ConsoleState | undefined)?.pilotHost ?? "") !== (host ?? "") || shared("console.tab") !== "pilot")) return;
    // Pilot's page on screen: drawn again for that mode, on Pilot's live terminal (a new conversation may have replaced it).
    const address = pilotInLayout(layout()) ? pilotAddress(terminals(), pilotOfHost(host)) ?? (hostInLayout(layout()) === (host ?? "") ? pilotInLayout(layout()) : undefined) : undefined; // the one mounted only if it is this project's
    if (address && this.part) run("layout.set", { layout: consoleLayout((props() as { engine: string }).engine, address, "pilot", mode, pilotFallback(host), host, browsersInLayout(layout()), currentBrowser()) });
  }

  /**
   * The fallback Chat: the console's prompt under Pilot's terminal, while the conversation does not read. The text
   * goes through the engine's `pilot.send` like the Chat's; the field clears only once forge confirmed it.
   */
  pilotComposer(): NativeElement {
    const state = shared("console.state") as ConsoleState | undefined;
    const host = this.pilotHostOf();
    const input = this.inputs.pilot;
    const text = input?.value().trim() ?? "";
    const fallback = pilotFallback(host);
    return v_flex().id("console-pilot-composer").size_full().px(24).pt(4).pb(20).bg("#0F1115").text_color("#EAEDF1")
      .when(fallback, (el) => el.child(div().mb(6).text_size(12.5).text_color("#9AA2AD").truncate()
        .child(this.composerNote())))
      .when(this.pilotLine() !== "", (el) => el.child(div().mb(8).text_size(13.5).text_color("#F1C25B").child(this.pilotLine())))
      // A message whose result is unknown: Relire and the operator's own gesture, in the fallback too.
      .when(fallback, (el) => el.children(this.pilotWayOut()))
      // The text kept for it (unknown, or back): shown and selectable, to check it in the terminal or type it there.
      .when(fallback && this.keptPilotText() !== "", (el) => el.child(v_flex().id("pilot-kept-text").mb(8).px(12).py(8).rounded(10).border_1().border_color("#3A4049").bg("#0C0E12")
        .child(div().mb(4).text_size(12).text_color("#9AA2AD").child("Votre texte, à vérifier ou à reprendre dans le terminal :"))
        .child(TextView.markdown("pilot-kept-text-body", fenced(this.keptPilotText())).selectable(true))))
      .children([...this.unplacedPanel(), ...this.earlierPanel()])
      // Without a reading, forge cannot say the terminal is Pilot's: nothing is typed from here.
      .child(fallback ? h_flex().gap(12).items_center().px(18).py(14).rounded(18).border_1().border_color("#3A4049").bg("#0C0E12")
        .child(this.pilotPlus())
        .child(div().flex_1().min_w_0().text_size(14).text_color("#9AA2AD").child("Écrivez à Pilote en mode Terminal, où vous voyez ce que vous tapez."))
        .child(div().id("fallback-to-terminal").flex_none().text_size(13.5).text_color("#B7B8FF").cursor_pointer()
          .on_click(() => this.setPilotMode(host, "terminal")).child("Passer en mode Terminal"))
        : this.pilotPrompt(input, text));
  }

  /** The texts the fallback shows: what the ledger keeps for this copy's message (unknown or back), and the field's if another. */
  keptPilotText(): string {
    const key = this.pilotKey();
    const ledger = writes();
    const kept = key ? (ledger.writes[key] ?? ledger.drafts[key])?.text ?? "" : "";
    const typed = this.inputs.pilot?.value() ?? "";
    return [kept, typed.trim() && sentText(typed) !== kept ? typed : ""].filter(Boolean).join("\n\n");
  }

  /** The fallback's line over the terminal, from why the project's conversation last failed to read. */
  composerNote(): string {
    return fallbackLine(unreadCode(this.pilotHostOf()));
  }

  /**
   * The plain prompt (`.pc`): the field, "+" on the left, the round "↑" on the right. While a message is on its way
   * (up to the engine's 300 s) or an unconfirmed one is being checked, the field is replaced by that state: no second send.
   */
  /** Under a message whose result is unknown: Relire (reads only) and, apart, the operator's own gesture; neither is ever off. */
  pilotWayOut(): NativeElement[] {
    const key = this.pilotKey();
    const entry = key ? writes().writes[key] : undefined;
    if (!entry || writeState(writes(), key, Date.now()) !== "unsettled") return [];
    return [h_flex().gap(16).items_center()
      .child(this.recheckLink("pilot-recheck-link", "Relire la conversation", this.rechecking, (cx) => this.recheckPilot(cx)))
      .child(this.abandonLink(key, entry.attempt, "message"))];
  }

  /** A field drawn as what it holds: Pilot's lines in a Textarea, any other in an Input. */
  fieldElement(input: InputState | TextareaState): NativeElement {
    return input === this.pilotArea ? Textarea.new(this.pilotArea) : Input.new(input as InputState);
  }

  pilotPrompt(input: InputState | TextareaState | undefined, text: string): NativeElement {
    const phase = writeState(writes(), this.pilotKey(), Date.now());
    // A text typed for an earlier conversation never goes to the current one without the operator's decision.
    const stale = phase === "free" && this.staleDraft();
    // No conversation named, or no conditional send on that host: nothing goes from here, the terminal is the way.
    const closed = this.chatClosed();
    const action = promptAction({ text, phase, accepts: stale || closed ? false : this.pilotTalk?.accepts, rechecking: this.rechecking });
    const button = h_flex().id("pilot-send").flex_none().w(38).h(38).rounded_full().items_center().justify_center().bg("#EAEDF1")
      .text_size(19).font_bold().text_color("#0F1115").opacity(action === "send" ? 1 : 0.4).child("↑");
    // Unsettled: the text stays readable, and Relire replaces the arrow until a reading says whether it arrived.
    const recheck = h_flex().id("pilot-recheck").flex_none().h(38).px(16).rounded_full().items_center().border_1().border_color("#6B6CF5")
      .text_size(14).font_semibold().text_color("#B7B8FF").cursor_pointer().on_click((_event, cx) => this.recheckPilot(cx)).child("Relire");
    return v_flex()
      .when(closed !== "", (el) => el.child(h_flex().mb(8).gap(12).items_center().text_size(13.5).text_color("#F1C25B")
        .child(div().flex_1().min_w_0().child(closed === this.pilotLine() ? "" : closed))
        .child(div().id("pilot-to-terminal").flex_none().text_color("#B7B8FF").cursor_pointer()
          .on_click(() => this.setPilotMode(this.pilotHostOf(), "terminal")).child("Passer en mode Terminal"))))
      .when(stale, (el) => el.child(h_flex().mb(8).gap(12).items_center().text_size(13.5).text_color("#F1C25B")
        .child(div().flex_1().min_w_0().child("Ce texte a été écrit pour la conversation précédente du Pilote : il ne part pas dans la nouvelle sans votre accord."))
        .child(div().id("pilot-rebind").flex_none().text_color("#B7B8FF").cursor_pointer()
          .on_click((_event, cx) => { if (!this.rebindDraft()) this.readPilot(cx, true); cx.notify(); }).child("L’adresser à la conversation actuelle"))))
      .child(v_flex().rounded(18).border_1().border_color(text ? "#6B6CF5" : "#3A4049").bg("#0C0E12").pt(14).pr(16).pb(12).pl(20)
      .child(div().min_h(40).text_size(15.5).text_color("#EAEDF1")
        .child(input !== undefined && action !== "wait" ? this.fieldElement(input) : div().text_color("#6F7883").child(this.rechecking ? "Relecture de la conversation…" : "Envoi à Pilote…")))
      .child(h_flex().items_center()
        .child(this.pilotPlus())
        .child(div().flex_1())
        // The click is decided at the gesture, not by this drawing: a reading or a keystroke may not have been drawn yet.
        .child(action === "recheck" ? recheck : action === "send" ? button.cursor_pointer().on_click((_event, cx) => this.pilotSendNow(cx)) : button)))
      // The operator's own gesture, apart from the prompt's button, while the result stays unknown.
      .children(phase === "unsettled" ? (() => {
        const key = this.pilotKey();
        const entry = key ? writes().writes[key] : undefined;
        return entry ? [this.abandonLink(key, entry.attempt, "message")] : [];
      })() : []);
  }

  /**
   * Chat (mockup etats/11): Pilot's conversation as messages, oldest first (the operator's bubbles on the right,
   * Pilot's on the left, forge's own lines as small centred notes), then the prompt at the bottom of the card.
   */
  pilotChat(): NativeElement {
    const host = this.pilotHostOf();
    const input = this.inputs.pilot;
    const now = Date.now();
    // Only the bubbles sent to the conversation drawn: one sent to an earlier conversation never shows in this one.
    const resolved = resolvePending(this.pilotTalk?.messages ?? [], this.pendingOf(this.pilotTalk), now);
    const messages = resolved.shown;
    // A message sent from here, not read back yet: Pilot is answering it.
    const waiting = resolved.pending.length > 0;
    const line = sessionLine(this.pilotTalk?.session);
    const doing = activity(this.pilotTalk?.session, this.pilotTalk?.messages.length ?? 0, this.pilotTalk?.actions);
    const toTerminal = (label: string) => div().id("pilot-to-terminal").flex_none().text_color("#B7B8FF").cursor_pointer()
      .on_click(() => this.setPilotMode(host, "terminal")).child(label);
    const keys = messageKeys(messages);
    // A bubble of this conversation drawn for the first time fades in; the history of a conversation just opened does not.
    const thread = `${this.pilotTalk?.host ?? ""}|${this.pilotTalk?.conversation ?? ""}`;
    if (this.chatThreadId !== thread) { this.chatThreadId = thread; this.chatKnown = new Set(keys); this.chatArriving.clear(); }
    const arriving = (key: string) => {
      if (this.chatKnown!.has(key)) return this.chatArriving.has(key);
      this.chatKnown!.add(key);
      this.chatArriving.add(key);
      return true;
    };
    const centred = (text: string) => h_flex().justify_center().child(div().max_w(620).text_size(12.5).text_color("#6F7883").child(text));
    // A live loader while Pilot answers: the frames turn natively, only while drawn.
    const spin = () => div().id("pilot-spin").flex_none().text_size(14).text_color("#B7B8FF").frames(["⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧", "⠇", "⠏"], 90);
    // What came while the operator was away starts under a line in the accent colour (mockup "retour après une absence", B).
    const rule = () => div().flex_1().h(1).bg("#6B6CF5");
    const fresh = (text: string) => h_flex().items_center().gap(12).child(rule()).child(div().flex_none().text_size(12.5).font_semibold().text_color("#B7B8FF").child(text)).child(rule());
    // What Pilot did after a message: one grey line under it, unfolded into the list by a click (mockup "actions de Pilote", B).
    const done = (actions: readonly PilotAction[], key: string) => {
      const open = this.chatUnfolded.has(key);
      const row = (action: PilotAction, at: number) => h_flex().id(`pilot-actions-${key}-${at}`).gap(6).items_center().text_size(13).text_color("#C0C6CF")
        .child(div().flex_none().font_semibold().child(actionLabel(action)))
        .children(action.path === undefined ? [] : [div().min_w_0().font_family("Menlo").text_size(12).text_color("#EAEDF1").child(action.path)]);
      return v_flex().ml(46).gap(8)
        .child(h_flex().id(`pilot-actions-${key}`).gap(8).items_center().cursor_pointer().text_size(13).text_color("#9AA2AD")
          .on_click((_event, cx) => { if (open) this.chatUnfolded.delete(key); else this.chatUnfolded.add(key); cx.notify(); })
          .child(div().flex_none().text_color("#B7B8FF").child(open ? "▾" : "▸")).child(actionsSummary(actions)))
        .children(open ? [v_flex().gap(6).pl(14).border_l_2().border_color("#262A33").children(actions.map(row))] : []);
    };
    const items = threadEntries(messages, this.pilotTalk?.truncated, now, this.backShown(), this.did()).map((entry) => { if (entry.kind === "new") return fresh(entry.text); if (entry.kind === "actions") return done(entry.actions, keys[entry.after]!); if (entry.kind !== "message") return centred(entry.text); const { message, index } = entry; const key = keys[index]!; const body = message.pending
      ? v_flex().items_end().child(this.myMessage(message.text)).child(div().mt(4).text_size(12).text_color("#9AA2AD").child("envoyé · en attente de Pilote"))
      : message.who === "human" ? this.myMessage(message.text)
      : message.who === "forge" ? centred(message.text)
      : this.pilotMessage(relativeTime(message.at, now), this.reply(`pilot-message-${key}`, message.text));
      // A stable id, so the opacity transition keeps the bubble across drawings; 0 while it fades in.
      return v_flex().id(`pilot-msg-${key}`).transition("opacity", { duration: 240, easing: "ease-out" })
        .opacity(arriving(key) ? 0 : message.pending ? 0.75 : 1).child(body); });
    const state = chatState(this.pilotTalk !== null, messages.length, this.pilotTalk?.truncated, this.pilotTalk?.session);
    const reading = this.chatAway > AWAY_PX && state === "messages";
    // Where the thread is as it is drawn, before the layout that follows: what a change of its height goes by.
    this.chatDrawnAway = distanceFromEnd(this.chatScroll) ?? this.chatAway;
    return v_flex().id("console-pilot-chat").size_full().bg("#1C2029").text_color("#EAEDF1").text_size(14)
      .child(v_flex().relative().flex_1().min_h_0().child(v_flex().id("pilot-chat-thread").flex_1().min_h_0().overflow_y_scrollbar().track_scroll(this.chatScroll!).px(20).pt(16).pb(12).gap(20)
        // The chat follows its end until the operator scrolls up; drawn again only when the button comes or goes.
        .on_scroll_wheel((event, cx) => this.chatWheel(event.delta.y, cx))
        .on_size_change((size, cx) => this.chatResized(size, cx))
        .children(state === "messages"
          // After the messages, the thread's end: a line the chat scrolls to. A last message taller than the thread, already
          // partly on screen, would be brought to its top, not to its end (a scroll handle reveals an item by its near edge).
          ? [...items, div().id("pilot-chat-end").flex_none().h(1)]
          // Pilot waits for an answer in its terminal and no history could be verified: said in the card, no invitation to write.
          : state === "blocked"
            ? [v_flex().flex_1().items_center().justify_center().gap(10).py(40)
              .child(div().max_w(460).text_size(15).text_color("#EAEDF1").child(line.text))
              .child(toTerminal("Répondre dans le terminal").text_size(14))]
          : state === "empty"
            // A quiet invitation to write, not a blank card.
            ? [v_flex().flex_1().items_center().justify_center().gap(10).py(40)
              .child(h_flex().w(44).h(44).rounded_full().border_1().border_color("#6B6CF5").bg("#2A2B5E").items_center().justify_center()
                .text_size(16).font_semibold().text_color("#B7B8FF").child("P"))
              .child(div().text_size(17).font_semibold().text_color("#ffffff").child("Écrivez à Pilote pour commencer"))
              .child(div().max_w(460).text_size(14).text_color("#9AA2AD").child("Il peut créer un ticket, en ouvrir un avec vous, ou répondre à une question sur le projet."))]
            : [div().text_size(14).text_color("#9AA2AD").child(this.conversationError || "Lecture de la conversation…")]))
        // Back to the last message, while the operator reads older ones.
        // On the right, in the accent colour: never the tone of the operator's bubble it may lie over.
        .when(reading, (el) => el.child(h_flex().absolute().bottom(12).right(28)
          .child(h_flex().id("pilot-chat-newest").w(36).h(36).rounded_full().border_1().border_color("#8E9BFF").bg("#6B6CF5")
            .items_center().justify_center().text_size(17).font_bold().text_color("#ffffff").cursor_pointer().shadow_md()
            .on_click((_event, cx) => { this.chatGestureAt = Date.now(); this.toNewest(); cx.notify(); }).child("↓")))))
      .child(v_flex().px(12).pb(10)
        // While Pilot answers — a message of ours not read back yet, or its session working — a live loader says so.
        .when((line.text !== "" || waiting) && state !== "blocked", (el) => el.child(h_flex().mb(8).gap(10).items_center().text_size(13.5).text_color("#C0C6CF")
          // While Pilot works, the one line that says so also says its last tool call and how many so far.
          .children(doing ? [h_flex().id("pilot-activity").flex_1().min_w_0().gap(6).items_center()
            .child(spin())
            .child(div().flex_none().text_color("#B7B8FF").child("Pilote travaille"))
            .child(div().flex_none().text_color("#9AA2AD").child(`· ${counted("any", doing.count)} · Dernier appel — ${lastCall(doing.last)}`))
            // One line whatever the path: it comes last and is cut to the room left.
            .children(doing.last.path === undefined ? [] : [div().min_w_0().truncate().font_family("Menlo").text_size(12).text_color("#EAEDF1").child(doing.last.path)])]
            : [...(waiting || this.pilotTalk?.session === "working" ? [spin()] : []), div().flex_1().min_w_0().child(line.text || "Pilote répond…")])
          .when(line.terminal, (el) => el.child(toTerminal("Répondre dans le terminal")))))
        // Forge's reason for a refusal can run long (a markup refusal says how to write it): wrapped, never cut.
        .when(this.pilotLine() !== "", (el) => el.child(div().mb(8).text_size(13.5).text_color("#F1C25B").child(this.pilotLine())))
        .children([...this.unplacedPanel(), ...this.earlierPanel()])
        .child(this.pilotPrompt(input, input?.value().trim() ?? "")));
  }

  /**
   * The host a Pilot draft belongs to: the copy's own alias, else the host of the conversation shown when the draft
   * was typed (bound then, kept while the text stays). Without either, nothing is written from this copy.
   */
  pilotTarget(): string {
    const own = (props() as { host?: string }).host;
    if (own) return own;
    const typed = (this.inputs.pilot?.value().trim() ?? "") !== "";
    if (typed && !this.draftHost) this.draftHost = this.shownHost();
    if (!typed && !Object.values(writes().writes).some((entry) => entry.kind === "message" && entry.host === this.draftHost)) this.draftHost = "";
    return this.draftHost || (this.shownHost());
  }

  /**
   * The conversation this copy shows on a host: the one it last drew (null: none named), else the one its own last
   * reading named, else the one the last reading of any copy named; undefined before any reading of that host.
   */
  shownConversation(host: string): string | null | undefined {
    if (!host) return undefined;
    if (this.drawnTalk && this.drawnTalk.host === host) return this.drawnTalk.conversation;
    if (this.pilotTalk && this.pilotTalk.host === host) return this.pilotTalk.conversation ?? null;
    return lastConversation(host);
  }

  /**
   * The conversation the screen knows on a host now: the last reading applied by any copy (readings are ordered per
   * host), else this copy's. A draft bound to another one waits for the operator's decision, even in a copy whose own
   * drawing is a reading behind.
   */
  latestConversation(host: string): string | null | undefined {
    const last = host ? lastConversation(host) : undefined;
    return last !== undefined ? last : this.shownConversation(host);
  }

  /**
   * The conversation this copy's draft belongs to: the one shown when the text was typed (bound at the keystroke, kept
   * while the text stays or an attempt of it is on its way), else the one shown now. A text typed before any reading is
   * bound to the first conversation shown after it.
   */
  pilotBound(): string | null | undefined {
    const host = this.pilotTarget();
    const typed = (this.inputs.pilot?.value().trim() ?? "") !== "";
    if (typed && this.draftConversation === undefined && host) {
      // Bound to the conversation this copy has drawn: never to one the operator has not seen here.
      const shown = this.seenConversation(host);
      if (shown !== undefined) this.draftConversation = shown;
    }
    if (!typed && this.draftConversation !== undefined && !Object.values(writes().writes).some((entry) => entry.kind === "message" && entry.host === host
      && entry.object === conversationObject(this.draftConversation!) && entry.phase === "sending")) this.draftConversation = undefined;
    return this.draftConversation !== undefined ? this.draftConversation : this.shownConversation(host);
  }

  /** The field holds a text typed for another conversation of Pilot than the one shown now. */
  staleDraft(): boolean {
    if ((this.inputs.pilot?.value().trim() ?? "") === "") return false;
    const bound = this.pilotBound();
    const shown = this.latestConversation(this.pilotTarget());
    return bound !== undefined && shown !== undefined && bound !== shown;
  }

  /**
   * Why nothing goes through the chat to this copy's host, whatever the text: the reading shown names no conversation,
   * or forge refused a conditional send there. Empty when the chat can send.
   */
  chatClosed(): string {
    const host = this.pilotTarget();
    if (!host) return "";
    return this.unconditional.get(host) ?? (this.latestConversation(host) === null ? NO_IDENTITY : "");
  }

  /** The operator's decision: the text typed for an earlier conversation is addressed to the one shown now. */
  rebindDraft(): boolean {
    const host = this.pilotTarget();
    // This copy's own drawing or reading: a conversation only another copy (one Herdr replaced) read is not on screen here.
    const shown = host ? this.seenConversation(host) : undefined;
    // Only to the conversation this copy shows, and only when it is the one the screen knows now; else read first.
    // A reading that names no conversation (null) has none to address it to: nothing moves.
    if (shown === undefined || shown === null || shown !== this.latestConversation(host)) return false;
    const object = conversationObject(this.pilotBound() ?? null);
    const old = writeKey({ host, kind: "message", object });
    const draft = old ? writes().drafts[old] : undefined;
    const value = this.inputs.pilot?.value() ?? "";
    if (old && draft && sameText(draft.text, sentText(value))) editWrites((ledger) => dropDraft(ledger, old, draft.attempt));
    this.draftConversation = shown;
    // The text kept for the earlier conversation now belongs to the current one, in the store too.
    if (host) {
      keepTyped(pilotOwner(host, object), "");
      if (value.trim()) keepTyped(this.pilotHeld = pilotOwner(host, conversationObject(shown)), value);
    }
    delete this.fieldFrom.pilot;
    return true;
  }

  /** The ledger's key of this copy's messages: its host, and the conversation its draft was typed for. */
  pilotKey(): string | null {
    return writeKey({ host: this.pilotTarget(), kind: "message", object: conversationObject(this.pilotBound() ?? null) });
  }

  /**
   * What the ledger keeps for the host's earlier conversations of Pilot (an attempt unknown, a text back), apart from
   * the field's own: shown with their texts, never proposed as messages of the current conversation without a gesture.
   */
  earlierConversation(): { key: string; one: Pick<DraftEntry, "host" | "object" | "text" | "attempt">; held: boolean; typed?: true }[] {
    const host = this.pilotTarget();
    if (!host) return [];
    const ledger = writes();
    const mine = conversationObject(this.pilotBound() ?? null);
    const now = conversationObject(this.latestConversation(host) ?? null);
    // Where each item comes from (an attempt held, or a text back), told by its place in the ledger, never by the
    // identity of the objects the store returns (a store may give a copy at each reading).
    const kept = [...Object.entries(ledger.writes).map(([key, one]) => ({ key, one, held: true })), ...Object.entries(ledger.drafts).map(([key, one]) => ({ key, one, held: false }))]
      .filter(({ one }) => one.kind === "message" && one.host === host && one.object !== mine && one.object !== now);
    // A text typed for an earlier conversation and never sent: in sight too, unless the ledger shows that very text.
    const prefix = pilotOwner(host, "");
    const typed = Object.entries(typedDrafts()).filter(([owner]) => owner.startsWith(prefix)).map(([owner, one]) => ({ object: owner.slice(prefix.length), text: one.text }))
      // A text typed before the reading that could not take its conversation's place (another text was kept there): in sight too.
      .filter(({ object, text }) => (isPilotObject(object) || (object === PILOT_PENDING && this.seenConversation(host) !== undefined)) && object !== mine && object !== now
        && !kept.some(({ one }) => one.object === object && sameText(one.text, sentText(text))))
      .map(({ object, text }) => ({ key: writeKey({ host, kind: "message", object })!, one: { host, object, text, attempt: "" }, held: false, typed: true as const }));
    return [...kept, ...typed];
  }

  /** The texts of the host's earlier conversations, each with its notice and the operator's gestures. */
  earlierPanel(): NativeElement[] {
    const ledger = writes();
    return this.earlierConversation().map(({ key, one, held, typed }, index) => {
      return v_flex().id(`pilot-old-${index}`).mb(8).px(12).py(10).gap(6).rounded(10).border_1().border_color("#6B5218").bg("#2A2112")
        .child(div().text_size(12).font_semibold().text_color("#F1C25B").child("ÉCRIT POUR UNE CONVERSATION PRÉCÉDENTE DU PILOTE"))
        .child(TextView.markdown(`pilot-old-text-${index}`, fenced(one.text)).selectable(true))
        .when(writeNotice(ledger, key, Date.now()) !== "", (el) => el.child(div().text_size(13).text_color("#C0C6CF").child(writeNotice(ledger, key, Date.now()))))
        .when(held && writeState(ledger, key, Date.now()) === "unsettled", (el) => el.child(div().id(`pilot-old-abandon-${index}`).text_size(13).text_color("#B7B8FF").cursor_pointer()
          .on_click((_event, cx) => { this.abandonWrite(key, (one as WriteEntry).attempt); cx.notify(); }).child(ABANDON_LABEL.message)))
        .when(!held, (el) => el.child(h_flex().gap(16)
          .child(div().id(`pilot-old-take-${index}`).text_size(13).text_color("#B7B8FF").cursor_pointer().on_click((_event, cx) => {
            // The operator decides: the text comes into the empty field, for the current conversation; never sent by this gesture.
            const input = this.inputs.pilot;
            // The conversation this copy has drawn, never one it only read since (not on screen yet) nor one only another
            // copy read: while this chat still reads (« Lecture de la conversation… »), nothing moves; it reads first.
            const shown = this.drawnTalk && this.drawnTalk.host === one.host ? this.drawnTalk.conversation : undefined;
            if (!input || input.value().trim() !== "" || shown === undefined || shown === null || shown !== this.latestConversation(one.host)) return void this.readPilot(cx, true);
            if (!typed) editWrites((next) => dropDraft(next, key, one.attempt));
            dropTyped(pilotOwner(one.host, one.object), one.text);
            input.set_value(one.text);
            this.pilotSeen = one.text;
            this.pilotHeld = pilotOwner(one.host, conversationObject(shown));
            this.draftHost = (props() as { host?: string }).host ? "" : one.host;
            this.draftConversation = shown;
            delete this.fieldFrom.pilot;
            keepTyped(pilotOwner(one.host, conversationObject(shown)), one.text);
            cx.notify();
          }).child("Le reprendre pour la conversation actuelle"))
          .child(div().id(`pilot-old-drop-${index}`).text_size(13).text_color("#B7B8FF").cursor_pointer()
            .on_click((_event, cx) => {
              if (!typed) editWrites((next) => dropDraft(next, key, one.attempt));
              dropTyped(pilotOwner(one.host, one.object), one.text);
              cx.notify();
            }).child("Effacer"))));
    });
  }

  /** The texts the ledger could not place (a form of another version): shown, with the operator's gesture to drop them. */
  unplacedPanel(): NativeElement[] {
    return Object.entries(writes().unplaced ?? {}).map(([id, one], index) => v_flex().id(`unplaced-${index}`).mb(8).px(12).py(10).gap(6).rounded(10)
      .border_1().border_color("#6B5218").bg("#2A2112")
      .child(div().text_size(12).font_semibold().text_color("#F1C25B").child("GARDÉ PAR UNE AUTRE VERSION DE LA CONSOLE · SORT INCONNU"))
      .child(TextView.markdown(`unplaced-text-${index}`, fenced(one.text)).selectable(true))
      .child(div().id(`unplaced-drop-${index}`).text_size(13).text_color("#B7B8FF").cursor_pointer()
        .on_click((_event, cx) => { editWrites((ledger) => dropUnplaced(ledger, id)); cx.notify(); }).child("J’ai vérifié : effacer")));
  }

  /**
   * A reading of the conversation, applied only when it is the latest of its channel (`takeRead`): what is shown, the
   * diagnostic of a failed reading, and what it settles in the ledger. An older reading that answers late is ignored.
   */
  applyPilotReading(asked: string | undefined, seq: number, reply: Reply<"pilot.messages">, readAt: number): boolean {
    // One queue per resolved host: a reading asked without alias counts on the host it read, as one asked with it.
    const host = "data" in reply ? reply.data.host : asked || this.pilotTalk?.host;
    if (!readIsFresh(pilotChannel(host), seq)) return false;
    if ("data" in reply) {
      this.pilotBound(); // a draft typed under the conversation shown keeps that host and conversation, whatever this reading shows
      const conversation = readConversation(reply.data);
      noteConversation(reply.data.host, conversation);
      const was = { thread: this.chatThread(), end: this.chatEnd() };
      this.pilotTalk = { host: reply.data.host, session: reply.data.session, conversation, accepts: reply.data.accepts, truncated: reply.data.truncated, messages: reply.data.messages,
        actions: this.part === "pilot-chat" ? this.keptActions(was.thread === `${reply.data.host ?? ""}|${conversation ?? ""}`, reply.data.messages, reply.data.actions) : reply.data.actions };
      if (this.part === "pilot-chat") this.decideMove(was, readAt);
      this.yieldProvisional(reply.data.host, conversation);
      // A text typed before this copy's first reading is kept already (`PILOT_PENDING`, at the keystroke); the next
      // drawing places it (`settlePending`). Nothing is written from the field here: a copy Herdr replaced meanwhile
      // still gets its late readings, and its field is no longer the operator's.
      this.conversationError = "";
      setUnreadCode(asked, undefined);
      this.settlePilot(reply.data, readAt, conversation);
    } else {
      this.conversationError = reply.error.message;
      setUnreadCode(asked, reply.error.code);
      // A reading that failed is no ground to send: the arrow waits for the next one that says forge accepts.
      if (this.pilotTalk) this.pilotTalk = { ...this.pilotTalk, accepts: false };
    }
    return true;
  }

  /**
   * This copy's first reading: a text it took back before it, for another conversation than the one now shown, leaves
   * the field untouched since; it stays in the store and the ledger, in the panel of earlier conversations.
   */
  yieldProvisional(host: string, conversation: string | null) {
    const kept = this.provisional;
    this.provisional = undefined;
    const input = this.inputs.pilot;
    if (kept === undefined || !input || input.value() !== kept || this.pilotTarget() !== host) return;
    if (this.draftConversation === undefined || this.draftConversation === conversation) return;
    input.set_value("");
    // The field is empty now: an erasing typed next erases nobody's text (the one taken back stays in the panel).
    this.pilotSeen = "";
    this.pilotHeld = undefined;
    delete this.fieldFrom.pilot;
    this.draftConversation = undefined;
    this.draftHost = "";
  }

  /** Reads Pilot's conversation for the project on screen; a new message brings the view to the last one. */
  readPilot(cx: Spawner, force = false) {
    if (this.pilotReads > 0 && !force) return;
    const host = this.pilotHostOf();
    this.pilotReads++;
    const readAt = Date.now();
    const seq = readTicket(pilotChannel(host)); // its place among all readings: the seq is shared by every channel
    cx.spawn(async (cx) => {
      const reply = await call("pilot.messages", host ? { host } : {});
      this.pilotReads--;
      if (this.readingOutOfDate(host)) return void cx.notify();
      const changed = "data" in reply && JSON.stringify(reply.data.messages) !== JSON.stringify(this.pilotTalk?.messages ?? []);
      this.pollEvery = nextPollTicks(this.pollEvery, changed, "data" in reply ? reply.data.session : "");
      this.pollWait = this.pollEvery;
      if (!this.applyPilotReading(host, seq, reply, readAt)) return void cx.notify();
      if ("data" in reply) {
        this.followPilotTerminal(host);
        // Read back: no longer pending. Those sent to another conversation can no longer show in this one: they go.
        const resolved = resolvePending(reply.data.messages, this.pendingOf(this.pilotTalk), Date.now());
        this.pendingSends = resolved.pending;
        if (resolved.unconfirmed.length) this.requestError = `Votre message « ${resolved.unconfirmed[0]!.slice(0, 60)} » n’a pas pu être confirmé dans la conversation : vérifiez en mode Terminal.`;
        this.moveChat(cx);
      } else if (this.part === "pilot-chat") this.setFallback(host, true); // never an empty page: the terminal and the prompt
      this.syncFields();
      cx.notify();
    });
  }

  /** The messages sent from here to that reading's host and conversation, and not read back yet. */
  pendingOf(talk: { host?: string; conversation?: string | null } | null): PendingSend[] {
    return this.pendingSends.filter((one) => one.host === talk?.host && one.conversation === (talk?.conversation ?? null));
  }

  /** When Pilot's live terminal is no longer the one the shown layout holds (a new conversation), the layout follows it. */
  followPilotTerminal(host: string | undefined) {
    if (this.layoutOutOfDate(host)) return; // a late return of a host left, or of a copy replaced: the layout is another's now
    const shown = layout();
    const held = pilotInLayout(shown);
    const live = pilotAddress(terminals(), pilotOfHost(host));
    if (!held || !live || live === held || !this.part) return;
    const mode = pilotMode(shared("console.pilotModes") as PilotModes | undefined, host);
    const active = tabOf(shared("console.tab"));
    run("layout.set", { layout: consoleLayout((props() as { engine: string }).engine, live, active, mode, pilotFallback(host), host, browsersInLayout(shown), currentBrowser()) });
  }

  /** A project's Chat without (or back with) its conversation: the layout is drawn again when Pilot's page holds it. */
  setFallback(host: string | undefined, on: boolean) {
    // Whoever calls it (a poll, a probe, the reading before a send): a late return of a host left, or of a copy Herdr
    // replaced or only hid, neither puts that host's terminal back in the layout nor changes its fallback.
    if (this.layoutOutOfDate(host)) return;
    const fallbacks = (shared("console.pilotFallback") as Record<string, boolean> | undefined) ?? {};
    if ((fallbacks[host ?? ""] === true) === on) return;
    setShared("console.pilotFallback", { ...fallbacks, [host ?? ""]: on });
    const address = pilotInLayout(layout()) ? pilotAddress(terminals(), pilotOfHost(host)) ?? (hostInLayout(layout()) === (host ?? "") ? pilotInLayout(layout()) : undefined) : undefined; // the one mounted only if it is this project's
    const mode = pilotMode(shared("console.pilotModes") as PilotModes | undefined, host);
    if (!address || !this.part || mode !== "chat") return;
    const active = tabOf(shared("console.tab"));
    run("layout.set", { layout: consoleLayout((props() as { engine: string }).engine, address, active, mode, on, host, browsersInLayout(layout()), currentBrowser()) });
  }

  /** In the fallback: try the conversation again now and then; once it reads, Chat is the conversation again. */
  probePilot(cx: Spawner, force = false) {
    if (this.pilotReads > 0 && !force) return;
    const host = this.pilotHostOf();
    this.pilotReads++;
    const readAt = Date.now();
    const seq = readTicket(pilotChannel(host));
    cx.spawn(async () => {
      const reply = await call("pilot.messages", host ? { host } : {});
      this.pilotReads--;
      if (this.readingOutOfDate(host)) return;
      if (this.applyPilotReading(host, seq, reply, readAt) && "data" in reply) this.setFallback(host, false); // the composer's copy draws no thread: nothing to move
    });
  }

  /**
   * A reading of Pilot that comes back to a copy Herdr replaced, or to a chat without alias whose project changed since
   * it was asked (the page moved to another project): it neither draws that host's conversation under the other project
   * nor puts its chat back in the layout. The next reading, of the project on screen, follows.
   */
  /**
   * The layout and the fallbacks are the project's the page publishes: a copy Herdr replaced, or one still mounted for
   * a project the page left (its alias kept, hidden by the side menu), touches neither. Before any project is
   * published (the start), the host a copy read is the one on screen.
   */
  layoutOutOfDate(host: string | undefined): boolean {
    if (this.closed) return true;
    const published = (shared("console.state") as ConsoleState | undefined)?.pilotHost;
    return !!published && published !== (host ?? "");
  }

  readingOutOfDate(host: string | undefined): boolean {
    if (this.closed) return true;
    return !(props() as { host?: string }).host && (host ?? "") !== (this.pilotHostOf() ?? "");
  }

  /** The "+" on the left of the composer. */
  pilotPlus(): NativeElement {
    // The host this view shows: its own alias, else its conversation's; the menu acts on it whatever another page publishes.
    const opener = (props() as { host?: string }).host || this.pilotTalk?.host || this.pilotHostOf() || "";
    const issues = issuesOf(opener);
    const count = pilotMenu(issues).length;
    const all = freshTickets(issues).length;
    return h_flex().id("pilot-plus").flex_none().w(34).h(34).ml(-8).rounded_full().items_center().justify_center().text_size(24).text_color("#9AA2AD")
      .cursor_pointer().hover((style) => style.bg("#2A2B5E").text_color("#ffffff"))
      // A menu over the composer, at the pointer (mockup etats/11), drawn by a copy of the console.
      .on_click(() => openOverlay({ mod: "console", props: { engine: (props() as { engine: string }).engine, part: "pilot-menu", ...(opener ? { host: opener } : {}) }, kind: "popup",
        // The fixed part (the title, the brief and its three lines, both headings, the new conversation's two lines),
        // then a line per ticket in each list; past 640 px, the menu scrolls.
        width: 360, height: Math.min(640, 380 + 38 * Math.max(1, count) + 38 * Math.max(1, all)) }))
      .child("+");
  }

  /** The tickets the ledger shows handed to Pilot on a host: out of the "+" menu at once, in every copy. */
  openedOn(host: string | undefined): Set<string> {
    return new Set(Object.values(writes().arrived).filter((one) => one.kind === "opening" && one.host === (host ?? "")).map((one) => one.object));
  }

  /**
   * The host a "+" menu acts on: the one the view that opened it showed (its props), for the whole life of the menu;
   * else (a menu opened without it) the project the page shows.
   */
  menuHost(): string | undefined {
    return (props() as { host?: string }).host || (shared("console.state") as ConsoleState | undefined)?.pilotHost;
  }

  /** The "+" menu's controls may still act: its host is fixed by its opener, else the page has not moved to another project. */
  menuStill(host: string | undefined): boolean {
    return (this.menuHost() ?? "") === (host ?? "");
  }

  /** The "+" menu's line: this copy's last word, else what the ledger says of the host's openings. */
  menuNotice(): string {
    const host = this.menuHost();
    const ledger = writes();
    const now = Date.now();
    const keys = [...Object.entries(ledger.writes), ...Object.entries(ledger.drafts)].filter(([, one]) => one.kind === "opening" && (host === undefined || one.host === host)).map(([key]) => key);
    return this.requestError || [...new Set(keys)].map((key) => writeNotice(ledger, key, now)).filter(Boolean).join(" ");
  }

  /** The "+" menu: "Un ticket à ouvrir", then the project's tickets not handed to Pilot yet. */
  pilotMenuView(): NativeElement {
    const host = this.menuHost();
    const issues = issuesOf(host ?? "");
    const tickets = pilotMenu(issues, this.openedOn(host));
    const openings = writesOn(host, "opening");
    const unsettledOpenings = openings.filter(([key]) => writeState(writes(), key, Date.now()) === "unsettled");
    const briefs = writesOn(host, "brief");
    const unsettledBriefs = briefs.filter(([key]) => writeState(writes(), key, Date.now()) === "unsettled");
    // An opening on its way, or unknown and not settled: no other one on this host, whichever copy started it.
    const idle = openings.length === 0;
    const offered = this.depositOffered(host);
    const entry = (key: string, title: string) => h_flex().id(`pilot-menu-${key}`).items_center().gap(10).px(12).py(8).rounded(8).text_size(14.5).text_color("#EAEDF1")
      .when(idle, (el) => el.cursor_pointer().hover((style) => style.bg("#2A2B5E")).on_click((_event, cx) => {
        // The ticket drawn, on the host shown now: a project changed since this drawing sends nothing.
        if (!this.menuStill(host)) {
          this.requestError = TARGET_MOVED;
          return void cx.notify();
        }
        this.handToPilot(key, host, cx);
      }))
      .child(div().flex_none().font_family("JetBrains Mono").text_size(12.5).text_color("#9AA2AD").child(key))
      .child(div().flex_1().min_w_0().truncate().child(title));
    const briefLine = this.brief.text || (briefs[0] ? writeNotice(writes(), briefs[0][0], Date.now()) : "");
    const notice = this.menuNotice();
    // The menu scrolls as a whole when the popup is shorter than it (a low window): its lists keep their height, never
    // squeezed under the next section.
    return v_flex().id("console-pilot-menu").size_full().overflow_y_scrollbar().px(6).py(10).bg("#20242D").text_color("#EAEDF1")
      .child(div().px(12).pb(8).text_size(12).text_color("#6F7883").child("Ajouter"))
      // A brief: a folder of this machine, picked with the system's folder picker, deposited on the project's host.
      .child(v_flex().id("pilot-menu-brief").px(12).py(6).rounded(8)
        .when(offered, (el) => el.cursor_pointer().hover((style) => style.bg("#2A2B5E")).on_click((_event, cx) => this.pushBrief(host, cx)))
        .child(div().text_size(14.5).text_color("#EAEDF1").child(this.brief.state === "sending" ? "📎  Dépôt du brief…" : "📎  Un brief (un dossier)"))
        .child(div().text_size(12.5).text_color("#6F7883").child("Un dossier de votre machine, déposé sur l’hôte du projet. Pas d’image collée ni de fichier seul : forge ne prend qu’un dossier.")))
      .when(this.brief.state === "naming" && this.briefName !== null, (el) => {
        const name = this.briefName!.value().trim();
        const valid = isSetName(name);
        return el.child(v_flex().px(12).py(4).gap(6)
          .child(div().text_size(12.5).text_color("#9AA2AD").child("Le nom de ce dossier n’est pas un nom de jeu : en voici un, à modifier si besoin (minuscules, chiffres et tirets)."))
          .child(h_flex().gap(8).items_center()
            .child(div().flex_1().min_w_0().px(10).py(6).rounded(8).border_1().border_color(valid ? "#3A4049" : "#6B5218").bg("#0C0E12").text_size(14).child(Input.new(this.briefName!)))
            .child(div().id("brief-deposit").flex_none().px(12).py(6).rounded(8).text_size(13.5).font_semibold()
              .bg(valid ? "#224C43" : "#1C2029").text_color(valid ? "#ffffff" : "#9AA2AD")
              .when(valid, (el) => el.cursor_pointer().on_click((_event, cx) => {
                const folder = this.brief.folder!;
                // The folder goes to the host it was picked for, the one shown now: a project changed meanwhile refuses the deposit.
                if (this.brief.state !== "naming" || this.brief.folder !== folder || (this.brief.host ?? "") !== (host ?? "") || !this.menuStill(host)) {
                  this.brief = { state: "refused", text: TARGET_MOVED, files: [] };
                  return void cx.notify();
                }
                // The name as the field holds it now, whatever this drawing showed.
                const typed = this.briefName?.value().trim() ?? "";
                if (!isSetName(typed)) return void cx.notify();
                cx.spawn(async (cx) => { await this.depositBrief(folder, typed, host, cx); });
              })).child("Déposer"))
            .child(div().id("brief-cancel").flex_none().text_size(13.5).text_color("#B7B8FF").cursor_pointer()
              .on_click((_event, cx) => {
                // The operator's own erasing of the name typed for this folder.
                if (this.brief.folder) keepTyped(briefOwner(this.brief.host ?? "", this.brief.folder), "");
                this.brief = { state: "idle", text: "", files: [] };
                cx.notify();
              }).child("Annuler")))
          .when(!valid && name !== "", (el) => el.child(div().text_size(12.5).text_color("#F1C25B").child("Nom invalide : une lettre minuscule d’abord, puis minuscules, chiffres et tirets (ex. design-notes)."))));
      })
      .when(briefLine !== "", (el) => el.child(v_flex().px(12).py(4).gap(2)
        .child(div().text_size(13).text_color(this.brief.state === "done" ? "#4DD4AE" : "#F1C25B").child(briefLine))
        .children(this.brief.files.map((file) => div().text_size(12.5).font_family("JetBrains Mono").text_color("#B3BAC4").truncate()
          .child(`${file.path} · ${file.bytes} o${file.text ? "" : " · binaire"}`)))
        .when(briefEmptyShown(this.brief), (el) => el.child(div().text_size(12.5).text_color("#9AA2AD").child("Le jeu est vide.")))))
      // A deposit forge made without its notice to Pilot: said in every copy, until the operator says it is done.
      .children(this.briefNotices(host).map(([key, one], index) => v_flex().id(`pilot-menu-notice-${index}`).px(12).py(4).gap(2)
        .child(div().text_size(13).text_color("#F1C25B").child(`Jeu « ${one.object} » déposé. ${one.why}`))
        .child(div().id(`pilot-menu-notice-done-${index}`).text_size(12.5).text_color("#B7B8FF").cursor_pointer()
          .on_click((_event, cx) => { editWrites((ledger) => noticeDone(ledger, key, one.attempt)); cx.notify(); }).child("C’est fait"))))
      // An unknown deposit on this host: Relire (this view's host only) and, apart, the operator's own gesture.
      .when(unsettledBriefs.length > 0, (el) => el
        .child(this.recheckLink("pilot-menu-recheck-brief", "Relire le jeu", this.inflight.has("brief"), (cx) => this.recheckBrief(unsettledBriefs.map(([key, one]) => [key, one.attempt]), cx)))
        .child(this.abandonLink(unsettledBriefs[0]![0], unsettledBriefs[0]![1].attempt, "brief")))
      .child(div().px(12).pt(8).pb(4).text_size(14.5).text_color("#EAEDF1").child("⚑  Un ticket à ouvrir"))
      .child(v_flex().id("pilot-menu-tickets").flex_none().pl(14).children(tickets.length
        ? tickets.map((ticket) => entry(ticket.key, ticket.title))
        : [div().px(12).py(8).text_size(13.5).text_color("#9AA2AD").child("Aucun ticket à ouvrir dans ce projet.")]))
      // A new conversation: on a ticket of the project, handed to Pilot or not, after one confirmation.
      .child(div().px(12).pt(8).text_size(14.5).text_color("#EAEDF1").child("↺  Nouvelle conversation"))
      .child(div().px(12).pb(4).text_size(12.5).text_color("#6F7883").child("Pilote repart de zéro sur le ticket choisi ; la conversation en cours s’arrête."))
      .child(v_flex().id("pilot-menu-fresh").flex_none().pl(14).children(openings.some(([, one]) => one.detail?.fresh)
        ? [div().px(12).py(8).text_size(13.5).text_color("#F1C25B").child("Une nouvelle conversation démarre : attendez que son résultat soit connu avant d’en lancer une autre.")]
        : freshTickets(issues).map((ticket) =>
        this.confirmFresh === ticket.key
          ? v_flex().px(12).py(6).gap(6).rounded(8).bg("#2A2112")
            .child(div().text_size(13.5).text_color("#F1C25B").child(`Nouvelle conversation sur ${ticket.key} ? La conversation en cours s’arrête.`))
            .child(h_flex().gap(10)
              .child(div().id(`pilot-fresh-yes-${ticket.key}`).px(12).py(4).rounded(8).bg("#54461F").text_size(13.5).font_semibold().text_color("#F1C25B").cursor_pointer()
                .on_click((_event, cx) => {
                  // The ticket confirmed is the one chosen, on the host it was chosen on: a project changed meanwhile refuses it.
                  // Confirmed as drawn: still the ticket chosen (another chosen since sends nothing), on this host.
                  if (this.confirmFresh !== ticket.key) return void cx.notify();
                  if (this.confirmHost !== (host ?? "") || !this.menuStill(host)) {
                    this.confirmFresh = "";
                    this.confirmHost = "";
                    this.requestError = TARGET_MOVED;
                    return void cx.notify();
                  }
                  this.handToPilot(ticket.key, host, cx, true);
                }).child("Confirmer"))
              .child(div().id(`pilot-fresh-no-${ticket.key}`).px(12).py(4).text_size(13.5).text_color("#B7B8FF").cursor_pointer()
                .on_click((_event, cx) => { this.confirmFresh = ""; this.confirmHost = ""; cx.notify(); }).child("Annuler")))
          : h_flex().id(`pilot-fresh-${ticket.key}`).items_center().gap(10).px(12).py(8).rounded(8).text_size(14.5).text_color("#EAEDF1")
            .when(idle, (el) => el.cursor_pointer().hover((style) => style.bg("#2A2B5E")).on_click((_event, cx) => { this.confirmFresh = ticket.key; this.confirmHost = host ?? ""; this.requestError = ""; cx.notify(); }))
            .child(div().flex_none().font_family("JetBrains Mono").text_size(12.5).text_color("#9AA2AD").child(ticket.key))
            .child(div().flex_1().min_w_0().truncate().child(ticket.title)))))
      .when(notice !== "", (el) => el.child(div().px(12).pt(6).text_size(13).text_color("#F1C25B").child(notice)))
      // An unknown opening: Relire, and apart from it the operator's own gesture once the conversation was checked.
      .when(unsettledOpenings.length > 0, (el) => el
        .child(this.recheckLink("pilot-menu-recheck-opening", "Relire le ticket", this.inflight.has("opening"), (cx) => this.recheckOpening(unsettledOpenings.map(([key, one]) => [key, one.attempt]), cx)))
        .child(this.abandonLink(unsettledOpenings[0]![0], unsettledOpenings[0]![1].attempt, "opening")));
  }

  /** "Relire": the way out of an unconfirmed write whose reading failed; never the write itself. */
  recheckLink(id: string, label: string, busy: boolean, recheck: (cx: Context) => void): NativeElement {
    return div().id(id).px(12).pt(6).text_size(13.5).text_color(busy ? "#6F7883" : "#B7B8FF")
      .when(!busy, (el) => el.cursor_pointer().on_click((_event, cx) => recheck(cx))).child(busy ? "Relecture…" : label);
  }

  /**
   * The "+" menu offers a deposit while no deposit on its host is on its way or unknown, whichever copy started it: the
   * ledger decides, this copy's own state only for the steps before the ledger (the folder picker, the name).
   */
  depositOffered(host: string | undefined): boolean {
    return !["picking", "naming", "sending"].includes(this.brief.state) && writesOn(host, "brief").length === 0;
  }

  /** The deposits on a host whose notice to Pilot forge could not confirm (`pilotNotified: false`), from the ledger. */
  briefNotices(host: string | undefined): [string, ArrivedEntry][] {
    return Object.entries(writes().arrived).filter(([, one]) => one.kind === "brief" && one.host === (host ?? "") && one.why !== "");
  }

  /**
   * "Un brief": the system's folder picker (`pickFolder`), then `briefs.push` with the folder as given (no shell), then
   * the set's files (`briefs.list`). A timeout is "not known yet", a refusal is a refusal.
   */
  pushBrief(host: string | undefined, cx: Context) {
    if (!this.depositOffered(host)) return;
    this.brief = { state: "picking", text: "", files: [] };
    cx.notify();
    cx.spawn(async (cx) => {
      const folder = await pickFolder({ prompt: "Déposer comme brief" }).catch(() => null);
      if (!folder) {
        this.brief = { state: "idle", text: "", files: [] };
        cx.notify();
        return;
      }
      // The project shown changed while the folder was being picked: nothing goes, to either host.
      if (!this.menuStill(host)) {
        this.brief = { state: "refused", text: TARGET_MOVED, files: [] };
        cx.notify();
        return;
      }
      // The engine says whether the folder's name is a set name (`invalid_brief_set_name`); then a name is proposed.
      await this.depositBrief(folder, undefined, host, cx);
    });
  }

  /**
   * Deposits a folder as a brief set (`briefs.push`, the path as given, `name` once the engine refused the folder's),
   * through the ledger: one deposit per set at a time. Not confirmed: the set is read again before another is offered.
   */
  async depositBrief(folder: string, name: string | undefined, host: string | undefined, cx: Context) {
    // The set forge writes: the name given, else the folder's in lower case, as the engine derives it.
    const set = name ?? setOfFolder(folder);
    const target = { host: host ?? "", kind: "brief" as const, object: set };
    const key = writeKey(target);
    if (!key) {
      this.brief = { state: "refused", text: "L’hôte du projet n’est pas connu : rien n’est déposé.", files: [] };
      cx.notify();
      return;
    }
    const attempt = claim(target, { text: folder });
    if (!attempt) {
      this.brief = { state: "unsettled", text: writeNotice(writes(), key, Date.now()) || unconfirmedLine("brief"), files: [] };
      cx.notify();
      return;
    }
    this.brief = { state: "sending", text: `Dépôt de ${folder}…`, files: [] };
    const turn = ++this.briefTurn;
    cx.notify();
    const reply = await call("briefs.push", { folder, ...(name ? { name } : {}), host: target.host });
    const outcome = briefOutcome(reply);
    // A later deposit of this copy took the menu's lines meanwhile: this one's result goes to the ledger only.
    const shown = () => turn === this.briefTurn;
    if (outcome.kind === "naming") {
      if (!shown()) return void editWrites((ledger) => concludeWrite(ledger, key, attempt, { kind: "released" }));
      // Nothing was deposited: a folder whose name is not a set name ("Design notes") gets a valid one proposed.
      editWrites((ledger) => concludeWrite(ledger, key, attempt, { kind: "released" }));
      const base = folder.replace(/\/+$/, "").split("/").at(-1) ?? "";
      // A name typed earlier for this folder on this host, in any copy of the menu, comes back first.
      this.briefName?.set_value(typedText(briefOwner(target.host, folder)) ?? name ?? setNameFrom(base));
      this.brief = { state: "naming", text: name ? outcome.text : "", files: [], folder, host: target.host };
      cx.notify();
      return;
    }
    if (outcome.kind === "unknown") {
      if (writes().writes[key]?.attempt !== attempt) return; // given up meanwhile, maybe taken by a newer attempt: not this one's to say
      editWrites((ledger) => patchWrite(ledger, key, attempt, { phase: "unknown", since: Date.now(), why: outcome.text }));
      if (!shown()) return;
      this.brief = { state: "checking", text: outcome.text, files: [] };
      cx.notify();
      await this.readUnsettledBrief(key, attempt, turn);
      cx.notify();
      return;
    }
    // The notice to give Pilot lives in the ledger: the copy on screen says it, whichever copy deposited.
    editWrites((ledger) => concludeWrite(ledger, key, attempt, outcome.kind === "done" ? { kind: "arrived", why: outcome.notice ?? "" } : { kind: "released" }));
    // Deposited under that name: the name typed for this folder has arrived, unless typed again since.
    if (outcome.kind === "done" && name && sentText(typedText(briefOwner(target.host, folder)) ?? "") === name) keepTyped(briefOwner(target.host, folder), "");
    if (!shown()) return void cx.notify();
    // A name the operator gave, refused with its folder: it stays in its field, with forge's reason, to deposit again.
    if (outcome.kind === "refused" && name) {
      this.briefName?.set_value(typedText(briefOwner(target.host, folder)) ?? name);
      this.brief = { state: "naming", text: outcome.text, files: [], folder, host: target.host };
      return void cx.notify();
    }
    this.brief = { state: outcome.kind, text: outcome.text, files: [], ...("data" in reply ? { set: reply.data.set, host: reply.data.host } : {}) };
    if ("data" in reply) {
      const listed = await call("briefs.list", { set: reply.data.set, host: reply.data.host });
      // The list of this set, under this set's line only: a later deposit shown meanwhile keeps its own.
      if (shown()) {
        if ("data" in listed) Object.assign(this.brief, { files: listed.data.files, listed: true });
        else this.brief.text += ` Ses fichiers n’ont pas pu être lus : ${listed.error.message}`;
      }
    }
    cx.notify();
  }

  /**
   * Reads the set of an unconfirmed deposit, for that attempt only: no reading of the set is enough to conclude (a set
   * that existed before gives the same list), so it shows the set as it is today and the result stays unknown. The
   * operator decides, with the distinct gesture.
   */
  async readUnsettledBrief(key: string, attempt: string, turn = this.briefTurn) {
    const entry = writes().writes[key];
    if (!entry || entry.kind !== "brief" || entry.attempt !== attempt) return;
    const set = entry.object;
    const listed = await call("briefs.list", { set, host: entry.host });
    if (writes().writes[key]?.attempt !== attempt) return; // lifted or taken by a newer attempt meanwhile: nothing to say
    if (turn !== this.briefTurn) return; // a later deposit holds the menu's lines: they are its own
    if ("error" in listed) {
      const why = `${unconfirmedLine("brief")} Le jeu « ${set} » n’a pas pu être relu : ${listed.error.message}`;
      editWrites((ledger) => patchWrite(ledger, key, attempt, { why }));
      this.brief = { state: "unsettled", text: why, files: [] };
      return;
    }
    const why = `${unconfirmedLine("brief")}${listed.data.files.length ? ` Le jeu « ${set} » contient aujourd’hui :` : ` Le jeu « ${set} » est vide aujourd’hui.`}`;
    editWrites((ledger) => patchWrite(ledger, key, attempt, { why }));
    this.brief = { state: "unsettled", text: why, files: listed.data.files, listed: true };
  }

  /** Relire, after an unconfirmed deposit: the deposits of this view's host drawn unknown, each for its own attempt. */
  recheckBrief(items: [string, string][], cx: Spawner & Pick<Context, "notify">) {
    if (this.inflight.has("brief")) return;
    this.inflight.add("brief");
    cx.notify();
    cx.spawn(async (cx) => {
      for (const [key, attempt] of items) await this.readUnsettledBrief(key, attempt);
      this.inflight.delete("brief");
      cx.notify();
    });
  }

  /** Hands a ticket to Pilot (the engine's `missions.create`) through the ledger, then closes the menu. */
  /** `fresh`: Pilot stops its current conversation and starts again from scratch on this ticket. */
  handToPilot(key: string, host: string | undefined, cx: Context, fresh = false) {
    const target = { host: host ?? "", kind: "opening" as const, object: key };
    const write = writeKey(target);
    if (!write) {
      this.requestError = "Choisissez un projet : son hôte n’est pas connu, rien n’est envoyé.";
      cx.notify();
      return;
    }
    if (writesOn(host, "opening").length) return; // one opening at a time per host
    if (!fresh && writes().arrived[write]) return; // handed to Pilot already, as the ledger knows
    const attempt = claim(target, { text: key, detail: { fresh } });
    if (!attempt) return;
    // A new conversation asked: the next reading names it (forge's UUID); a text typed for the current one stays bound to it.
    this.requestError = "";
    this.confirmFresh = "";
    this.confirmHost = "";
    cx.notify();
    cx.spawn(async (cx) => {
      const reply = await call("missions.create", { issueKey: key, host: target.host, ...(fresh ? { fresh: true } : {}) });
      if ("data" in reply) {
        editWrites((ledger) => concludeWrite(ledger, write, attempt, { kind: "arrived" }));
        notify({ title: fresh ? `${key} · nouvelle conversation avec Pilote` : `${key} · confié à Pilote`, body: reply.data.title, level: "success" });
        closeOverlay((props() as { overlay: string }).overlay);
      } else if (gestureOutcome(reply) === "unknown") {
        // Not confirmed, never said refused: the ticket is read again; only a mission stage settles it.
        editWrites((ledger) => patchWrite(ledger, write, attempt, { phase: "unknown", since: Date.now(), why: openingUnknownLine(key) }));
        cx.notify();
        await this.checkOpening(write, attempt);
      } else {
        editWrites((ledger) => concludeWrite(ledger, write, attempt, { kind: "released" }));
        this.requestError = `Refusé : ${reply.error.message}`;
      }
      cx.notify();
    });
  }

  /**
   * Reads a ticket whose opening forge did not confirm, for that attempt only: a mission stage settles it (opened, out of
   * the menu); anything else leaves it unknown, with the reason in the ledger (never on the page of another ticket). The
   * page shows the ticket read only when no newer reading of it was applied.
   */
  async checkOpening(key: string, attempt: string) {
    const entry = writes().writes[key];
    if (!entry || entry.kind !== "opening" || entry.attempt !== attempt) return;
    const channel = issueChannel(entry.host, entry.object);
    const seq = readTicket(channel);
    const again = await call("issues.show", { key: entry.object, host: entry.host });
    const fresh = readIsFresh(channel, seq);
    const verdict = openingVerdict(again, entry.detail?.fresh === true);
    if (verdict === "opened") editWrites((ledger) => concludeWrite(ledger, key, attempt, { kind: "arrived" }));
    else {
      const why = verdict === "unreadable" ? `${openingUnknownLine(entry.object)} Le ticket n’a pas pu être relu : ${"error" in again ? again.error.message : ""}` : openingUnknownLine(entry.object);
      editWrites((ledger) => patchWrite(ledger, key, attempt, { why }));
    }
    if (fresh && "data" in again && this.page === "request" && this.here() === ticketId(entry.host, entry.object)) { this.issue = again.data; this.ticketProject(); }
  }

  /** Relire, after an unconfirmed opening: the openings drawn unknown, each for its own attempt. */
  recheckOpening(items: [string, string][], cx: Spawner & Pick<Context, "notify">) {
    if (this.inflight.has("opening")) return;
    this.inflight.add("opening");
    cx.notify();
    cx.spawn(async (cx) => {
      for (const [key, attempt] of items) await this.checkOpening(key, attempt);
      this.inflight.delete("opening");
      cx.notify();
    });
  }

  /**
   * Sends the prompt's text through the engine's `pilot.send`, through the ledger, to the host the draft belongs to
   * (`pilotTarget`), after a reading of that host, the latest applied, that gives forge's fresh `accepts: true`. Refused:
   * the text comes back with the engine's words, in every copy. Not confirmed: no other send to that host until a
   * reading proves it arrived, or the operator's own gesture gives it up.
   */
  /**
   * The arrow, or Enter in the field, at the moment of the gesture: the action is computed from what is now — the last
   * drawing may be a keystroke behind — and sends only while it is "send" (never while a send is on its way, or an
   * unconfirmed one is being checked).
   */
  pilotSendNow(cx: Context) {
    const host = this.pilotTarget();
    const drawn = { host, conversation: this.latestConversation(host) };
    const phase = writeState(writes(), this.pilotKey(), Date.now());
    const stale = phase === "free" && this.staleDraft();
    const closed = this.chatClosed();
    const action = promptAction({ text: sentText(this.inputs.pilot?.value() ?? ""), phase, accepts: stale || closed ? false : this.pilotTalk?.accepts, rechecking: this.rechecking });
    if (action === "send") this.sendPilotField(drawn, cx);
    else cx.notify();
  }

  /**
   * The arrow, or Enter in the field: the field as it is now, for the host and conversation drawn. A reading since that
   * names another one, or a text erased, sends nothing; the text stays, and the next drawing says why.
   */
  sendPilotField(drawn: { host: string | undefined; conversation: unknown }, cx: Context) {
    const live = this.inputs.pilot?.value() ?? "";
    if (!live.trim() || this.pilotTarget() !== drawn.host || this.latestConversation(drawn.host) !== drawn.conversation) return void cx.notify();
    // A copy without alias that has read another host since this drawing: its next drawing shows that one, nothing goes.
    if (!(props() as { host?: string }).host && this.pilotTalk && (this.pilotTalk.host ?? "") !== drawn.host) return void cx.notify();
    // Sent or corrected from another copy since: this field is behind the store, nothing goes; the drawing catches up.
    if (!this.pilotFieldLive()) {
      if (this.heldPending() !== undefined) this.requestError = TWO_DRAFTS;
      this.syncFields();
      return void cx.notify();
    }
    this.sendToPilot(live, cx);
  }

  sendToPilot(typed: string, cx: Context, prior?: { reading: Reply<"pilot.messages">; fresh: boolean }) {
    // Normalized once: the text sent, the text the ledger keeps and the text compared to the readings are this one.
    const text = sentText(typed);
    if (!text) return;
    // The press itself, not the reading it may wait for: what the operator does from here on counts.
    if (!prior) { this.sendClick = { at: Date.now() }; this.chatGestureAt = this.sendClick.at; }
    const host = this.pilotTarget();
    if (!host) {
      this.requestError = "La conversation du Pilote n’est pas encore lue : rien n’est envoyé.";
      cx.notify();
      return;
    }
    if (this.unconditional.has(host)) return; // forge cannot take a conditional send there: the line says so
    // The conversation the text was typed for: a text of another one waits for the operator's decision.
    const conversation = this.pilotBound();
    if (conversation === undefined) {
      // Nothing was read when the text was typed: the reading before the send names the conversation it goes to.
      if (prior || this.binding) return;
      this.binding = true;
      cx.notify();
      cx.spawn(async (cx) => {
        try {
          const readAt = Date.now();
          const seq = readTicket(pilotChannel(host));
          const reading = await call("pilot.messages", { host });
          const fresh = this.applyPilotReading(host, seq, reading, readAt);
          this.binding = false;
          // The field changed while the conversation was being named: the operator's newer text is not sent by the older click.
          if (fresh && "data" in reading && sentText(this.inputs.pilot?.value() ?? "") !== text) return void (cx as Context).notify();
          if (fresh && "data" in reading) return this.sendToPilot(text, cx as Context, { reading, fresh });
          if ("error" in reading && fresh && this.part === "pilot-chat") this.setFallback(host, true);
          this.requestError = fresh ? sendDecision(reading, host).why : STALE_READING;
        } catch {
          this.binding = false;
          this.requestError = "La console n’a pas pu préparer l’envoi : rien n’est parti.";
        }
        cx.notify();
      });
      return;
    }
    if (conversation === null || this.staleDraft()) return; // no conversation named, or another one: never sent from here
    const target = { host, kind: "message" as const, object: conversationObject(conversation) };
    const key = writeKey(target)!;
    const state = writeState(writes(), key, Date.now());
    if (state === "sending") return;
    if (state === "unsettled") return this.recheckPilot(cx); // never a write before the last one is settled
    // The text that came back, untouched since (the store keeps it as that attempt's), or a text typed again after it.
    const back = writes().drafts[key];
    const retyped = back?.earlier !== undefined && (back.retyped === true || !sameText(back.text, text)
      || typedDrafts()[pilotOwner(host, target.object)]?.from !== back.attempt);
    const attempt = claim(target, { text, retyped });
    if (!attempt) return;
    this.adopted.add(`w:${attempt}`);
    this.draftHost = (props() as { host?: string }).host ? "" : host;
    this.draftConversation = conversation;
    // The field's text is this attempt's from now on: only its arrival empties it, and the store keeps it until then.
    this.fieldFrom.pilot = attempt;
    keepTyped(pilotOwner(host, target.object), this.inputs.pilot?.value() || text, attempt);
    this.requestError = "";
    // Optimistic: the bubble shows at once, as pending, until a reading gives it back. The field keeps the text until
    // the arrival is confirmed (only it empties the field); the reading and the send follow, in the background.
    if (this.part === "pilot-chat") {
      const lastKnown = this.pilotTalk?.messages.at(-1);
      const marker = lastKnown ? { who: lastKnown.who, at: lastKnown.at, text: lastKnown.text } : null;
      this.pendingSends = [...this.pendingSends, { text, marker, sentAt: Date.now(), host, conversation }];
      // The operator's own bubble comes on screen, unless they wheeled up while it was on its way and are
      // still up there (the scroll bar is not heard of: the thread's height changes under it, and a distance
      // alone does not tell a gesture). Sending is their move: the line of a return no longer takes the thread.
      const away = distanceFromEnd(this.chatScroll);
      const up = away === undefined ? this.chatAway > AWAY_PX : away > AT_END_PX;
      // A wheel up from before the last move to the end (the button to it, pressed since) no longer counts.
      if (!(this.chatWheelUpAt >= (this.sendClick?.at ?? Date.now()) && this.chatWheelUpAt > this.chatEndAt && up)) this.toNewest();
      this.chatToLine = 0;
      this.pollEvery = 1;
    }
    cx.notify();
    cx.spawn(async (cx) => {
      let sent = false;
      // The bubble was shown at once; a path that never reaches forge takes it back down.
      const giveUp = () => this.dropPendingSend(host, conversation, text);
      try {
        // Asked of forge right before sending, of the draft's host: is the session Pilot's, can it take a message now?
        // (Made already, and applied, when it named the conversation of a text typed before any reading.)
        const { reading, fresh } = prior ?? await (async () => {
          const readAt = Date.now();
          const seq = readTicket(pilotChannel(host));
          const reading = await call("pilot.messages", { host });
          // The decision uses that reading only when it is the latest applied of its host: one a newer reading overtook is no ground to send.
          return { reading, fresh: this.applyPilotReading(host, seq, reading, readAt) };
        })();
        // The reading names another conversation than the one the text was typed for, or none: nothing goes.
        const named = "data" in reading ? readConversation(reading.data) : conversation;
        if (named !== conversation) {
          editWrites((ledger) => concludeWrite(ledger, key, attempt, { kind: "returned", why: named === null ? NO_IDENTITY : CONVERSATION_CHANGED }));
          giveUp();
          return;
        }
        if ("error" in reading && fresh && this.part === "pilot-chat") this.setFallback(host, true); // the terminal, as after a poll that fails
        const earlier = writes().writes[key]?.earlier;
        if (fresh && "data" in reading && earlier && sameText(earlier.text, text) && messageVerdict({ host, ...earlier }, reading.data) === "arrived" && retyped) {
          // The same words typed again after the earlier one came back: a new text, never erased by that delivery. Not sent
          // this time (the screen says the earlier one arrived); the operator's next click sends it.
          editWrites((ledger) => {
            const next = concludeWrite(ledger, key, attempt, { kind: "returned", why: ARRIVED_BEFORE });
            const { earlier: _known, retyped: _again, ...draft } = next.drafts[key] ?? {};
            return next.drafts[key] ? { ...next, drafts: { ...next.drafts, [key]: draft as DraftEntry } } : next;
          });
          giveUp();
          return;
        }
        if (fresh && "data" in reading && earlier && sameText(earlier.text, text) && messageVerdict({ host, ...earlier }, reading.data) === "arrived") {
          // An earlier send of this text, given up without proof, has arrived: never sent twice.
          // The delivery is the attempt's that sent it: this one called nothing; its field holds that text untouched.
          editWrites((ledger) => {
            const next = concludeWrite(ledger, key, attempt, { kind: "arrived", why: ALREADY_ARRIVED });
            const one = next.arrived[key];
            return one && earlier.attempt ? { ...next, arrived: { ...next.arrived, [key]: { ...one, attempt: earlier.attempt } } } : next;
          });
          this.clearPilotField(host, text, target.object, attempt);
          giveUp();
          return;
        }
        if (!fresh) {
          editWrites((ledger) => concludeWrite(ledger, key, attempt, { kind: "returned", why: STALE_READING }));
          giveUp();
          return;
        }
        const decision = sendDecision(reading, host);
        if (!decision.send || !("data" in reading)) {
          editWrites((ledger) => concludeWrite(ledger, key, attempt, { kind: "returned", why: decision.why }));
          giveUp();
          return;
        }
        if (reading.data.truncated && reading.data.messages.length === 0) {
          editWrites((ledger) => concludeWrite(ledger, key, attempt, { kind: "returned", why: "La conversation ne se lit pas assez pour suivre cet envoi : rien n’est envoyé. Écrivez-lui en mode Terminal." }));
          giveUp();
          return;
        }
        const last = reading.data.messages.at(-1);
        const marker = last ? { who: last.who, at: last.at, text: last.text } : null;
        editWrites((ledger) => patchWrite(ledger, key, attempt, { marker }));
        if (writes().writes[key]?.attempt !== attempt) { giveUp(); return; } // the entry was lifted meanwhile: nothing goes
        sent = true;
        // On its way to forge now: from here, a reading can confirm it.
        this.pendingSends = this.pendingSends.map((one) => one.host === host && one.conversation === conversation && sameText(one.text, text) ? { ...one, marker, onWay: true } : one);
        // Forge delivers only to the conversation named: another session verified there is a refusal, never a delivery.
        const reply = await call("pilot.send", { host, text, conversation });
        const outcome = pilotSendOutcome(reply);
        const mine = writes().writes[key]?.attempt === attempt; // a late answer of an older attempt changes nothing
        if (outcome.kind === "sent") {
          editWrites((ledger) => concludeWrite(ledger, key, attempt, { kind: "arrived" }));
          if (mine) {
            this.clearPilotField(host, text, target.object, attempt);
            if (this.part === "pilot-chat") {
              // The bubble was shown at once, at the gesture; a reading gives it back at once.
              this.pollEvery = 1;
              this.readPilot(cx, true);
            }
          }
        } else if (outcome.kind === "refused") {
          editWrites((ledger) => concludeWrite(ledger, key, attempt, { kind: "returned", why: outcome.text }));
          giveUp();
          // Forge cannot take the condition: nothing more goes through the chat to that host, the terminal is the way.
          if ("error" in reply && (reply.error.code === "pilot_conversation_unavailable" || reply.error.code === "pilot_deadline_unavailable")) this.unconditional.set(host, outcome.text);
          // The session changed under the send: newer than any reading on its way, then read again.
          if (mine && outcome.session) this.sessionRefused(host, cx);
        } else {
          editWrites((ledger) => patchWrite(ledger, key, attempt, { phase: "unknown", since: Date.now(), why: unconfirmedLine("message") }));
          await this.readSentPilot(key, attempt);
        }
      } catch {
        // Past the reading before the send, it may have gone: unknown; before it, nothing was sent.
        if (sent) editWrites((ledger) => patchWrite(ledger, key, attempt, { phase: "unknown", since: Date.now(), why: unconfirmedLine("message") }));
        else {
          editWrites((ledger) => concludeWrite(ledger, key, attempt, { kind: "returned", why: "La console n’a pas pu préparer l’envoi : rien n’est parti." }));
          giveUp();
        }
      }
      this.syncFields();
      cx.notify();
    });
  }

  /** A session refusal of pilot.send is newer than any reading on its way: the arrow goes off now, then the session is read. */
  sessionRefused(host: string, cx: Spawner) {
    readIsFresh(pilotChannel(host), readTicket(pilotChannel(host)));
    if (this.pilotTalk) this.pilotTalk = { ...this.pilotTalk, accepts: false };
    if (this.part === "pilot-composer") this.probePilot(cx, true);
    else this.readPilot(cx, true);
  }

  /**
   * The text an attempt sent arrived on that host: it leaves the store (unless typed again since), and the field that
   * still holds it untouched since that attempt; a field of another host or conversation, or typed since, keeps its text.
   */
  /** The optimistic bubble of a send that never reached forge comes down; the text comes back through the ledger. */
  dropPendingSend(host: string, conversation: string | null, text: string) {
    this.pendingSends = this.pendingSends.filter((one) => !(one.host === host && one.conversation === conversation && sameText(one.text, text)));
  }

  clearPilotField(host: string, text: string, object: string, attempt: string) {
    const kept = typedDrafts()[pilotOwner(host, object)];
    if (kept && sameText(text, sentText(kept.text))) forgetTyped(pilotOwner(host, object), attempt);
    const input = this.inputs.pilot;
    if (input && this.fieldFrom.pilot === attempt && this.pilotTarget() === host && conversationObject(this.pilotBound() ?? null) === object
      && sameText(text, sentText(input.value()))) this.emptyField("pilot");
  }

  /** Reads the host an unsettled send went to, for that attempt; a reading that fails leaves it unsettled, with Relire. */
  async readSentPilot(key: string, attempt: string) {
    const entry = writes().writes[key];
    if (!entry || entry.attempt !== attempt || writeState(writes(), key, Date.now()) !== "unsettled") return;
    const readAt = Date.now();
    const seq = readTicket(pilotChannel(entry.host));
    const again = await call("pilot.messages", { host: entry.host });
    if ("error" in again) {
      editWrites((ledger) => patchWrite(ledger, key, attempt, { why: `${unconfirmedLine("message")} La conversation n’a pas pu être relue : ${again.error.message}` }));
    }
    this.applyPilotReading(entry.host, seq, again, readAt);
  }

  /** Relire: reads the conversation for the unsettled send on screen. Reads only; never sends. */
  recheckPilot(cx: Spawner & Pick<Context, "notify">) {
    if (this.rechecking) return;
    const key = this.pilotKey();
    const entry = key ? writes().writes[key] : undefined;
    if (!key || !entry) return;
    const attempt = entry.attempt;
    this.rechecking = true;
    cx.notify();
    cx.spawn(async (cx) => {
      try {
        await this.readSentPilot(key, attempt);
      } catch {
        this.requestError = unconfirmedLine("message");
      }
      this.rechecking = false;
      this.syncFields();
      cx.notify();
    });
  }

  /** The line above the prompt: what the ledger says of this host's message, else this copy's last word. */
  pilotLine(): string {
    return writeNotice(writes(), this.pilotKey(), Date.now()) || this.requestError;
  }

  /**
   * A reading of the conversation that is the latest of its host settles the host's message whose result is unknown,
   * only on positive proof (`messageVerdict`): its own text after its marker. It also recognises a text given up
   * without proof that arrived after all. Never "not arrived".
   */
  settlePilot(reading: { host: string; session?: string; truncated?: boolean; messages: readonly ChatMessage[] }, _readAt: number, conversation: string | null) {
    // Only the conversation the reading names: another one's texts are never recognised in it, they stay for the
    // operator to judge; a reading that names none proves nothing.
    if (conversation === null) return;
    const object = conversationObject(conversation);
    const key = writeKey({ host: reading.host, kind: "message", object });
    if (!key) return;
    const entry = writes().writes[key];
    if (entry && standing(entry, Date.now()).phase === "unknown" && messageVerdict(entry, reading) === "arrived") {
      editWrites((ledger) => concludeWrite(ledger, key, entry.attempt, { kind: "arrived" }));
      this.clearPilotField(reading.host, entry.text, object, entry.attempt);
    }
    const draft = writes().drafts[key];
    if (draft?.earlier && messageVerdict({ host: draft.host, ...draft.earlier }, reading) === "arrived") {
      editWrites((ledger) => draftArrived(ledger, key, draft.attempt, ARRIVED_LATE));
      // The field and the store that hold that text untouched are the draft's attempt's; a text typed since stays.
      this.clearPilotField(reading.host, draft.earlier.text, object, holdsEarlier(draft) ? draft.attempt : earlierSender(draft));
    }
  }

  card(): NativeElement {
    return v_flex().flex_1().min_h_0().rounded(12).border_1().border_color("#262A33").bg("#1C2029");
  }

  row(id: string, key: string, title: string, right: string, host?: string): NativeElement {
    return h_flex().id(id).w_full().items_center().gap(12).px(12).py(13).rounded(9).border_1().border_color(CLEAR)
      .hover((style) => style.border_color("#3A4049").bg("#20242D")).cursor_pointer()
      .on_click((_event, cx) => this.open(key, cx, host))
      .child(h_flex().flex_none().h(22).px(8).items_center().rounded(6).bg("#2C3139").text_size(12).text_color("#9AA2AD").child(key))
      .child(div().flex_1().min_w_0().truncate().text_size(15).font_medium().text_color("#EAEDF1").child(title))
      .child(div().flex_none().text_size(12.5).text_color("#9AA2AD").child(right));
  }

  /** A section of a list (a sprint on Issues): its name and how many rows it has. */
  sectionTitle(id: string, title: string, count: number, first: boolean): NativeElement {
    return h_flex().id(id).w_full().flex_none().items_center().gap(8).px(12).pt(first ? 4 : 18).pb(6)
      .child(div().min_w_0().truncate().text_size(12.5).font_semibold().text_color("#B7B8FF").child(title))
      .child(div().flex_none().text_size(12).text_color("#6F7883").child(String(count)));
  }

  note(text: string, color: `#${string}` = "#9AA2AD"): NativeElement {
    return div().px(12).py(13).text_size(15).text_color(color).child(text);
  }

  list(id: string, title: string, rows: NativeElement[] | undefined, error: string, empty: string, action?: NativeElement, problems: readonly string[] = [], pending = false): NativeElement {
    // Forge's problems with the list come first, whether or not the list has rows.
    const said = listProblems(problems).map((problem) => this.note(problem, "#F1C25B"));
    const body = error ? [this.note(error, "#F1C25B")]
      : !rows ? [...said, this.note("Chargement…")]
      : rows.length === 0 ? [...said, this.note(pending ? "Chargement…" : empty)] : [...said, ...rows, ...(pending ? [this.note("Chargement…")] : [])];
    // The page header says the page's name: the card has a heading only when it says something else.
    return this.card().px(24).py(22)
      .when(title !== "" || action !== undefined, (el) => el.child(h_flex().h(40).flex_none().items_center().justify_between().mb(24)
        .child(div().text_size(21).font_semibold().text_color("#ffffff").child(title))
        .when(action, (el) => el.child(action!))))
      .child(v_flex().id(id).flex_1().min_h_0().overflow_y_scrollbar().gap(4).children(body));
  }

  // ---- issues (mockup 01) and missions ------------------------------------

  /** Whether Issues and Development list every project's: the general entries, with more than one server shown. */
  everyProject(): boolean {
    return this.scope === "all" && this.servers().filter((project) => onServer(this.serverNow(), project.host)).length > 1;
  }

  /**
   * The lists a page shows, and whether their host is up: the chosen project's, or every shown project's together
   * (read as soon as one answered; a server that could not be read is said with the list's problems, by its alias).
   */
  chosenLists(): { lists: HostLists | undefined; up: boolean; pending?: { issues: boolean; missions: boolean } } {
    // The inventory is known and offers no server any more: nothing to list, and nothing being read.
    if (this.projects?.length && !this.servers().length) return { up: true, lists: { issues: [], issuesError: "", issuesProblems: [], missions: [], missionsError: "", missionsProblems: [] } };
    if (!this.everyProject()) {
      const project = this.projects?.find((one) => one.host === this.project);
      return { lists: this.hostLists.get(this.project ?? ""), up: project ? this.hostUp(project) : true };
    }
    const shown = this.servers().filter((project) => onServer(this.serverNow(), project.host));
    const each = shown.map((project) => [project.host, this.hostLists.get(project.host)] as const);
    // A server whose last reading failed gives no row (as on its own page); one not read yet keeps the list unfinished:
    // its rows so far are shown, never counted as the whole nor read as an empty list.
    const rows = <T,>(list: (one: HostLists) => T[] | null, error: (one: HostLists) => string) => {
      const read = each.flatMap(([, one]) => one && !error(one) ? list(one) ?? [] : []);
      const waiting = each.some(([, one]) => !one || (!list(one) && !error(one)));
      return { rows: waiting && !read.length ? null : read, waiting };
    };
    const { rows: issues, waiting: issuesWaiting } = rows((one) => one.issues, (one) => one.issuesError);
    const { rows: missions, waiting: missionsWaiting } = rows((one) => one.missions, (one) => one.missionsError);
    const failed = (kind: "issuesError" | "missionsError") => each.flatMap(([host, one]) => one?.[kind] ? [`${host}: ${one[kind]}`] : []);
    const whole = (kind: "issuesError" | "missionsError") => each.length > 0 && each.every(([, one]) => one?.[kind]) ? failed(kind).join(" · ") : "";
    // Each server's failure is said by its alias with the list: never the one line of a single host that does not answer.
    return { up: true, pending: { issues: issuesWaiting, missions: missionsWaiting }, lists: {
      issues, missions, issuesError: whole("issuesError"), missionsError: whole("missionsError"),
      issuesProblems: [...(whole("issuesError") ? [] : failed("issuesError")), ...each.flatMap(([, one]) => one?.issuesProblems ?? [])],
      missionsProblems: [...(whole("missionsError") ? [] : failed("missionsError")), ...each.flatMap(([, one]) => one?.missionsProblems ?? [])],
    } };
  }

  /** The name over a list: the project's, or the server chosen on the rail when the list is every project's. */
  listName(): string {
    return this.everyProject() || !this.servers().some((project) => project.host === this.project) ? "" : this.projectName(this.project);
  }

  /** What a row says on its right: its state, after its project when the list is every project's. */
  rowSide(host: string | undefined, state: string): string {
    return this.scope === "all" && this.servers().length > 1 ? pageLine(this.projectName(host), [state]) : state;
  }

  /** Who has a ticket in hand, as a small label: red the human, yellow an agent at work, orange a problem, grey nobody yet. */
  situationPill(situation: Situation, host?: string): NativeElement {
    const [ink, back] = situation.tone === "human" ? ["#FF9B94", "#3A1B1D"] as const : situation.tone === "working" ? ["#F2D06B", "#3A321A"] as const
      : situation.tone === "problem" ? ["#FFB27A", "#3D2717"] as const : ["#AEB5BF", "#22262D"] as const;
    const go = situation.blockedBy?.[0]?.key;
    const pill = div().flex_none().h(20).px(7).rounded(10).bg(back).text_color(ink).text_size(11.5).font_semibold().whitespace_nowrap().child(situation.text);
    // A held-back ticket: the pill goes to the ticket that holds it.
    return go === undefined ? pill : pill.id(`blocked-by-${go}`).cursor_pointer().on_mouse_down("left", (_event, cx) => cx.stop_propagation())
      .on_click((_event, cx) => { cx.stop_propagation(); this.open(go, cx, host); });
  }

  /**
   * One notification of the Inbox: a sign in the colour of what it is (red: it waits for the human, orange: a problem),
   * the ticket, what forge says of it (status, sub-tasks, who works, sprint, forge), and on the right when it arrived
   * and since when it waits. The whole line opens the ticket. Nothing is answered here.
   */
  inboxRow(item: InboxItem, first: boolean): NativeElement {
    const now = Date.now();
    const name = this.projectName(item.host);
    const blocked = item.waits === undefined;
    const [ink, edge, back] = blocked ? ["#FFB27A", "#6B4A22", "#3D2717"] as const : ["#FF9B94", "#6B2B2E", "#3A1B1D"] as const;
    const sign = blocked ? "!" : item.waits === "review" || item.waits === "merge" ? "✓" : "?";
    const meta = [
      name,
      ...(item.host && item.host !== name ? [item.host] : []),
      ...(item.phase ? [PHASE[item.phase] ?? item.phase] : []),
      ...(subtasksDone(item.subtasks) ? [subtasksDone(item.subtasks)] : []),
      ...(item.working?.length ? [situationOf({ working: item.working }).text] : []),
      ...(item.sprint ? [item.sprint] : []),
    ].filter(Boolean);
    return h_flex().id(`inbox-${item.id}`).flex_none().w_full().items_start().gap(14).px(18).py(14).when(!first, (el) => el.border_t_1().border_color("#22262C"))
      .cursor_pointer().hover((style) => style.bg("#20242D")).on_click((_event, cx) => this.open(item.issueKey, cx, item.host))
      .child(h_flex().flex_none().w(34).h(34).rounded(9).border_1().border_color(edge).bg(back).items_center().justify_center().text_size(15).font_semibold().text_color(ink).child(sign))
      .child(v_flex().flex_1().min_w_0().gap(4)
        .child(h_flex().items_center().gap(8)
          .child(div().flex_none().font_family("JetBrains Mono").text_size(12.5).font_semibold().text_color("#C0C6CF").child(item.issueKey))
          .child(div().flex_1().min_w_0().truncate().text_size(14.5).font_semibold().text_color("#F4F6F8").child(item.title)))
        .children(item.problems.map((problem) => div().text_size(13.5).text_color("#EAEDF1").child(problem)))
        .child(h_flex().flex_wrap().items_center().gap(8)
          .when(item.problems.length > 0, (el) => el.child(this.situationPill({ tone: "problem", text: "Ticket bloqué" })))
          .when(!blocked, (el) => el.child(this.situationPill({ tone: "human", text: waitLabel(item.waits!).text })))
          .child(div().id(`inbox-meta-${item.id}`).text_size(12.5).text_color("#9AA2AD").child(meta.join(" · ")))))
      // A ticket ready to launch: « Lancer » (asked once more) in its row; the rest of the row still opens the ticket.
      .when(item.waits === "launch", (el) => el.child(div().id(`inbox-launch-${item.id}`).flex_none()
        .on_mouse_down("left", (_event, cx) => cx.stop_propagation()).on_click((_event, cx) => cx.stop_propagation())
        .child(this.launchControl(item.issueKey, item.host, `inbox-${item.id}`))))
      .when(item.since !== undefined, (el) => el.child(v_flex().flex_none().items_end().gap(3)
        .child(div().text_size(13).font_semibold().text_color("#EAEDF1").whitespace_nowrap().child(receivedText(item.since!, now)))
        .child(div().text_size(12.5).whitespace_nowrap().text_color(waitsLong(item.since!, now) ? "#FF9B94" : "#9AA2AD").child(`attend depuis ${shortSince(item.since!, now)}`))));
  }

  /**
   * The Inbox: the tickets that wait for the operator, from the lists already read. « Rien » only once every server
   * shown answered whole: until then the page loads, or says what it could not read.
   */
  inboxPage(): NativeElement[] {
    const server = this.serverNow();
    const items = this.inbox().filter((item) => onServer(server, item.host));
    const lists = this.hosts().filter((host) => onServer(server, host) && this.offered(host)).map((host) => [host ?? "", this.hostLists.get(host ?? "")] as const);
    const said = [
      ...(this.projects === null && this.projectsError && !withoutInventory(this.projectsError) ? [`Projets illisibles : ${this.projectsError}`] : []),
      ...lists.flatMap(([host, one]) => one?.issuesError ? [`Issues illisibles · ${host ? `${host} : ` : ""}${one.issuesError}`] : []),
      ...listProblems(lists.flatMap(([, one]) => one?.issuesProblems ?? [])),
    ];
    const loading = (this.projects === null && !this.projectsError) || lists.some(([, one]) => !one || (one.issues === null && !one.issuesError));
    const notes = said.map((text, index) => div().id(`inbox-note-${index}`).flex_none().px(14).py(8).rounded(9).border_1().border_color("#6B5218").bg("#2A2112").text_size(13.5).text_color("#F1C25B").child(text));
    const oldest = items.flatMap((item) => item.since ? [item.since] : []).sort()[0];
    const head = this.header("inbox", "Inbox", h_flex().child(pageLine(server === null ? "" : this.projectName(server), [items.length ? [inboxLine(items.length), ...(oldest ? [`le plus ancien attend depuis ${shortSince(oldest, Date.now())}`] : [])].join(" · ") : loading ? "Chargement…" : said.length ? "Lecture incomplète" : inboxLine(0)])), undefined, { label: "INBOX", go: { kind: "show", page: "inbox" } });
    if (!items.length) {
      return [head, ...notes, ...(loading || !notes.length ? [h_flex().flex_none().w_full().justify_center().p(40).rounded(12).border_1().border_dashed().border_color("#262A33").text_color("#6F7883")
        .child(loading ? "Chargement…" : "Aucun ticket ne demande votre attention.")] : [])];
    }
    return [head, ...notes, v_flex().id("inbox").flex_1().min_h_0().overflow_y_scrollbar()
      .child(v_flex().flex_none().w_full().rounded(12).border_1().border_color("#262A33").bg("#1C2029").children(inboxDays(items, Date.now()).flatMap((group, at) => [
        div().id(`inbox-day-${at}`).flex_none().px(18).pt(14).pb(8).when(at > 0, (el) => el.border_t_1().border_color("#22262C")).text_size(11).font_semibold().text_color("#8C93A6").child(group.day.toUpperCase()),
        ...group.items.map((item) => this.inboxRow(item, false))])))
      .when(loading, (el) => el.child(div().flex_none().px(16).py(10).text_size(12.5).text_color("#9AA2AD").child("Chargement…")))];
  }

  /**
   * A project's page (it takes the place of Issues and Development): what is under way, then what is to do (the
   * preparations and the backlog, in its tracker's order), one under the other. What is asked of the human comes first
   * in each, and stands out.
   */
  issuesPage(): NativeElement[] {
    const { lists, up, pending } = this.chosenLists();
    const list = projectList(lists, "issues", up);
    const issues = list.rows;
    const asked = (issue: IssueSummary) => situationOf(issue).tone === "human";
    const first = (rows: IssueSummary[]) => [...rows.filter(asked), ...rows.filter((issue) => !asked(issue))];
    const going = issues ? first(issues.filter((issue) => started(issue))) : undefined;
    const todo = issues ? first(issueSections(issues.filter((issue) => !started(issue))).flatMap((section) => section.issues)) : undefined;
    const counts = issues ? [`${going!.length} en cours`, `${todo!.length} à faire`, ...(issues.some(asked) ? [`${issues.filter(asked).length} pour toi`] : [])]
      : [countLine(pending?.issues ? null : issues, list.error, "ticket", "tickets")];
    const block = (id: string, title: string, rows: IssueSummary[] | undefined, empty: string) => v_flex().flex_none().w_full().gap(8)
      .child(div().text_size(12).font_semibold().text_color("#9AA2AD").child(rows ? `${title} · ${rows.length}` : title))
      .child(v_flex().id(id).flex_none().w_full().rounded(12).border_1().border_color("#262A33").bg("#1C2029")
        .children(list.error ? [this.note(list.error, "#F1C25B")] : !rows ? [this.note("Chargement…")] : rows.length === 0 ? [this.note(pending?.issues ? "Chargement…" : empty)]
          : rows.map((issue, index) => this.ticketRow(issue, index === 0))));
    // Lancer main (spec 2026-12-14 §3): the project's base branch in its preview container, when it has a launch list.
    const mainOf = this.scope === "project" ? this.projects?.find((p) => p.host === this.hostOnScreen()) : undefined;
    const mainButton = mainOf?.mainPreview !== undefined
      ? h_flex().id("launch-main").flex_none().h(32).px(14).items_center().rounded(8).border_1().border_color("#262A33").bg("#20242D")
        .text_size(13).font_semibold().text_color("#C0C6CF").cursor_pointer().hover((s) => s.bg("#262B36"))
        .on_click((_e, cx) => this.deliverMain(mainOf.mainPreview!, mainOf.host, cx)).child("Lancer main")
      : undefined;
    const previewChip = this.previewLiveChip();
    const right = previewChip === undefined && mainButton === undefined ? undefined
      : h_flex().flex_none().items_center().gap(10)
        .when(previewChip !== undefined, (el) => el.child(previewChip!))
        .when(mainButton !== undefined, (el) => el.child(mainButton!));
    return [
      this.header("projects", this.listName() || "Tous les projets", h_flex().child(pageLine("", counts)), right,
        this.scope === "project" && this.hostOnScreen() ? { label: (this.listName() || this.hostOnScreen()!).toUpperCase(), go: { kind: "project", host: this.hostOnScreen()!, page: "issues" } } : { label: "ISSUES", go: { kind: "show", page: "issues" } }),
      ...this.connectionNotice(),
      ...this.mirrorsNotice(this.hostOnScreen() ?? this.servers()[0]?.host),
      v_flex().id("project-page").flex_1().min_h_0().gap(20).overflow_y_scrollbar()
        .children(listProblems(list.problems).map((problem) => this.note(problem, "#F1C25B")))
        .child(block("project-going", "EN COURS", going, "Aucun ticket en cours"))
        .child(block("project-todo", "À FAIRE", todo, "Rien à faire")),
    ];
  }

  /** A ticket's line on its project's page: key, title, who has it in hand; under them, since when and its sub-tasks. */
  ticketRow(issue: IssueSummary, first: boolean): NativeElement {
    const situation = situationOf(issue, this.issues ?? []);
    const human = situation.tone === "human";
    const meta = [
      ...(this.everyProject() ? [this.projectName(issue.host)] : []),
      ...(situation.since ? [shortSince(situation.since, Date.now())] : []),
      ...(subtasksDone(issue.subtasks) ? [subtasksDone(issue.subtasks)] : []),
      ...(issue.problems ?? []).map((problem) => problem.text),
    ];
    return h_flex().id(`issue-${issue.host ?? ""}-${issue.key}`).w_full().items_start().gap(12).px(14).py(11).when(!first, (el) => el.border_t_1().border_color("#22262C"))
      .when(human, (el) => el.bg("#231416").border_l_2().border_color("#FF6B62"))
      .cursor_pointer().hover((style) => style.bg(human ? "#2A1719" : "#20242D"))
      .on_click((_event, cx) => this.open(issue.key, cx, issue.host))
      .child(div().flex_none().w(56).pt(1).font_family("JetBrains Mono").text_size(12.5).font_semibold().text_color("#F4F6F8").child(issue.key))
      .child(v_flex().flex_1().min_w_0().gap(3)
        .child(div().truncate().text_size(14).text_color("#EAEDF1").child(issue.title))
        .when(meta.length > 0, (el) => el.child(div().truncate().text_size(12).text_color("#9AA2AD").child(meta.join(" · ")))))
      .child(this.situationPill(situation, issue.host));
  }

  /**
   * Suivi: the work under way, forge by forge. Each forge's team (its Pilot, then its executors, as forge status lists
   * them): what each does and on which ticket; one free says so. A click on a ticket opens it.
   */
  suiviPage(): NativeElement[] {
    const forges = this.servers().filter((project) => onServer(this.serverNow(), project.host));
    const busy = forges.flatMap((project) => this.hostLists.get(project.host)?.team ?? []).filter((member) => member.kind !== "control" && member.mission).length;
    const free = forges.flatMap((project) => this.hostLists.get(project.host)?.team ?? []).filter((member) => member.kind !== "control" && !member.mission).length;
    return [
      this.header("follow", "Suivi", h_flex().child(pageLine("", [`${busy} au travail`, `${free} libre${free > 1 ? "s" : ""}`])), undefined, { label: "SUIVI", go: { kind: "show", page: "development" } }),
      v_flex().id("suivi").flex_1().min_h_0().gap(20).overflow_y_scrollbar().children(forges.map((project) => this.forgeTeam(project))),
    ];
  }

  /** One forge's team, as a row of columns: its Pilot first, then each executor. */
  forgeTeam(project: Project): NativeElement {
    const lists = this.hostLists.get(project.host);
    const team = lists?.team;
    const issues = lists?.issues ?? [];
    const issue = (key: string) => issues.find((one) => one.key === key);
    const small = (text: string) => div().text_size(10.5).font_semibold().text_color("#7F8798").child(text.toUpperCase());
    // What forge says of a member: its agents as lines, its limits as small tiles.
    const LIMITS = ["Mémoire", "CPU", "Disque", "Type"];
    const facts = (id: string, member: TeamMember) => {
      const rows = memberFacts(member, lists?.size, lists?.agents);
      const lines = rows.filter(([label]) => !LIMITS.includes(label)), tiles = rows.filter(([label]) => LIMITS.includes(label));
      return !rows.length ? [] : [v_flex().id(`${id}-facts`).gap(8).mt(4).pt(10).border_t_1().border_color("#262A33")
        .children(lines.map(([label, value]) => v_flex().gap(2).child(small(label)).child(div().text_size(12.5).text_color("#E6E9F0").child(value))))
        .when(tiles.length > 0, (el) => el.child(h_flex().flex_wrap().items_stretch().gap(6).mt(2).children(tiles.map(([label, value]) =>
          v_flex().flex_1().min_w(110).gap(3).px(9).py(7).rounded(8).bg("#1C2029").border_1().border_color("#262A33")
            .child(small(label)).child(div().text_size(12.5).font_semibold().text_color("#F4F6F8").child(value))))))];
    };
    const column = (id: string, name: string, state: { text: string; tone: Situation["tone"] }, body: NativeElement[], member?: TeamMember) =>
      v_flex().id(id).flex_1().min_w(240).gap(8).p(14).rounded(12).border_1().border_color(name === "Pilote" ? "#34386A" : "#262A33").bg("#161920")
        .child(h_flex().items_center().gap(8).child(div().flex_1().text_size(15).font_semibold().text_color("#F4F6F8").child(name)).child(this.situationPill(state)))
        .children(body)
        .children(member ? facts(id, member) : []);
    const work = (key: string, line: string, human: boolean) => {
      const found = issue(key);
      return v_flex().id(`suivi-work-${project.host}-${key}`).gap(3).px(10).py(8).rounded(9).border_1().border_color(human ? "#6B2B2E" : "#2A2F37").bg(human ? "#231416" : "#1C2029")
        .cursor_pointer().hover((style) => style.border_color("#4A4F66"))
        .on_click((_event, cx) => this.open(key, cx, project.host))
        .child(div().font_family("JetBrains Mono").text_size(12).font_semibold().text_color("#F4F6F8").child(key))
        .when(found !== undefined, (el) => el.child(div().text_size(13).text_color("#EAEDF1").child(found!.title)))
        .child(div().text_size(12).text_color("#9AA2AD").child(line));
    };
    const offers = prepareOffers(lists?.prepare, team);
    const idle = (text: string) => div().px(2).py(4).text_size(12.5).text_color("#6F7883").child(text);
    const columns: NativeElement[] = [];
    if (team) {
      // The Pilot: the preparations it works on or waits on, as the tickets say (its session holds no mission).
      const preparing = issues.filter((one) => one.pilot);
      const asked = preparing.filter((one) => situationOf(one).tone === "human");
      columns.push(column(`suivi-pilot-${project.host}`, "Pilote",
        asked.length ? { text: "Attend ta réponse", tone: "human" } : preparing.some((one) => one.pilot!.state === "working") ? { text: "Au travail", tone: "working" } : { text: "Libre", tone: "queued" },
        preparing.length ? preparing.map((one) => work(one.key, `${situationOf(one).text}${one.pilot ? ` · ${shortSince(one.pilot.since, Date.now())}` : ""}`, situationOf(one).tone === "human")) : [idle("Aucune préparation")], team.find((one) => one.kind === "control")));
      for (const member of team.filter((one) => one.kind !== "control")) {
        const mission = member.mission;
        const blocked = member.session === "blocked";
        const state = !member.present ? { text: "Absent", tone: "problem" as const } : member.prepare?.state === "failed" ? { text: "Hors service", tone: "problem" as const }
          : member.rebuild?.state === "rebuilding" ? { text: "En reconstruction", tone: "working" as const } : member.rebuild?.state === "queued" ? { text: "Attend son tour", tone: "queued" as const } : !mission && member.ci ? { text: "Passage de CI", tone: "working" as const } : !mission ? { text: "Libre", tone: "queued" as const }
          : blocked ? { text: "Attend une réponse", tone: "human" as const } : member.session === "working" ? { text: "Au travail", tone: "working" as const }
          : member.session === "lost" || member.session === "exited" ? { text: "Session arrêtée", tone: "problem" as const } : { text: "En attente", tone: "queued" as const };
        const verb = mission?.kind === "qa" ? "test" : mission?.kind === "recheck" ? "recheck" : mission?.kind === "rebase" ? "rebase" : "dev";
        columns.push(column(`suivi-${project.host}-${member.name}`, agentName(member.name), state,
          [...(mission ? [work(mission.ticket, `${mission.subtask} · ${verb}`, blocked)] : [idle("Sans mission")]), ...this.prepareFailure(project.host, member, offers)], member));
      }
    }
    const size = lists?.size, agents = lists?.agents;
    const about = forgeFacts(size, agents).filter(([label]) => label !== "Connexions");
    const tools = agents ? (Object.keys(TOOL_NAMES) as (keyof typeof TOOL_NAMES)[]).map((tool) => [TOOL_NAMES[tool], agents.credentials[tool] === true] as const) : [];
    // The forge: its name, then the machine's figures, then what forge says of the project, in one panel.
    const writing = this.agentsWriting(project.host);
    const said = this.agentsNote(project.host, lists?.assignNote, !!lists?.assignFailed);
    const give = (role: AgentRole, next: AgentProfile) => writing ? undefined : (cx: Context) => this.assign(project.host, role, next, cx);
    const panel = v_flex().id(`suivi-facts-${project.host}`).w_full().gap(14).p(16).rounded(12).border_1().border_color("#262A33").bg("#161920")
      .child(h_flex().items_center().gap(10)
        .child(div().font_family("JetBrains Mono").text_size(15).font_semibold().text_color("#F4F6F8").child(project.host))
        .child(div().text_size(13).text_color("#9AA2AD").child(project.name && project.name !== project.host ? project.name : "")))
      .when(size !== undefined, (el) => el.child(h_flex().id(`suivi-machine-${project.host}`).flex_wrap().gap(8).children(machineFacts(size!).map(([figure, name]) =>
        v_flex().flex_1().min_w(130).gap(2).px(12).py(10).rounded(10).bg("#1C2029").border_1().border_color("#262A33")
          .child(div().text_size(20).font_semibold().text_color("#F4F6F8").child(figure))
          .child(div().text_size(12).text_color("#9AA2AD").child(name))))))
      .when(about.length > 0 || tools.length > 0, (el) => el.child(h_flex().flex_wrap().items_start().gap(20)
        .children(about.map(([label, value]) => v_flex().flex_1().min_w(260).gap(3).child(small(label)).child(div().text_size(12.5).text_color("#E6E9F0").child(value))))
        .when(tools.length > 0, (el) => el.child(v_flex().flex_1().min_w(260).gap(5).child(small("Connexions"))
          .child(h_flex().flex_wrap().gap(6).children(tools.map(([name, held]) => h_flex().flex_none().items_center().gap(6).h(22).px(8).rounded(11).border_1()
            .border_color(held ? "#1F5C49" : "#2A2F37").bg(held ? "#10271F" : "#1C2029").text_size(12).text_color(held ? "#4DD4AE" : "#7F8798")
            .child(div().flex_none().w(6).h(6).rounded(3).bg(held ? "#4DD4AE" : "#4A5066")).child(held ? name : `${name} : non`))))))))
      // The agents: each role's tool, model and effort, chosen here (forge agents set); a tool the host cannot run cannot be chosen.
      .when(agents !== undefined, (el) => el.child(v_flex().id(`suivi-agents-${project.host}`).gap(10).pt(14).border_t_1().border_color("#262A33")
        .child(h_flex().flex_wrap().items_start().gap(20).children((["pilot", "dev", "qa"] as AgentRole[]).map((role) => {
          const now = agents!.roles[role];
          return v_flex().flex_1().min_w(300).gap(6)
            .child(small(ROLE_NAMES[role]))
            .child(h_flex().flex_wrap().gap(6).children(toolChoices(agents!, role).map((choice) => {
              const can = choice.held && !choice.on && !writing;
              return h_flex().id(`suivi-tool-${project.host}-${role}-${choice.tool}`).flex_none().items_center().gap(6).h(30).px(11).rounded(8).border_1()
                .border_color(choice.on ? "#6B6CF5" : choice.held && !writing ? "#3A4049" : "#262A33").bg(choice.on ? "#2A2B5E" : choice.held && !writing ? "#23272D" : "#181B21")
                .text_size(13).text_color(choice.on ? "#ffffff" : choice.held && !writing ? "#EAEDF1" : "#5F6675").when(choice.on, (chip) => chip.font_semibold())
                .when(can, (chip) => chip.cursor_pointer().hover((style) => style.border_color("#6B6CF5")).on_click((_event, cx) => this.assign(project.host, role, choice.next, cx)))
                .child(lists?.assigning === role && !choice.on ? choice.name : choice.on ? `● ${choice.name}` : choice.name);
            })))
            .child(h_flex().flex_wrap().items_center().gap(6)
              .child(this.agentSelect(`suivi-model-${project.host}-${role}`, lists?.assigning === role ? "Réglage en cours…" : now.model ?? "Modèle par défaut", [
                { key: "", label: "Par défaut", on: now.model === null, act: give(role, nextProfile(agents!, now, { model: null })) },
                ...modelChoices(agents!, now).map((m) => ({ key: m, label: m, on: now.model === m, act: give(role, nextProfile(agents!, now, { model: m })) })),
                ...(agents!.models ? [] : [{ key: "loading", label: "Chargement des modèles…", on: false }]),
              ], 210))
              .child(this.agentSelect(`suivi-effort-${project.host}-${role}`, now.effort ? `Effort ${EFFORT_NAMES[now.effort]}` : "Effort par défaut", [
                { key: "", label: "Par défaut", on: now.effort === null, act: give(role, nextProfile(agents!, now, { effort: null })) },
                ...effortChoices(agents!, now).map((e) => ({ key: e, label: EFFORT_NAMES[e], on: now.effort === e, act: give(role, nextProfile(agents!, now, { effort: e })) })),
              ], 170)));
        })))
        .children(toolChoices(agents!, "dev").filter((choice) => !choice.held).map((choice) => div().text_size(12).text_color("#7F8798").child(NO_LOGIN[choice.tool])))
        .when((["pilot", "dev", "qa"] as AgentRole[]).some((role) => agents!.roles[role].agent === "opencode") && !agents!.credentials.opencode, (el) => el.child(div().text_size(12).text_color("#7F8798")
          .child("Sans connexion, OpenCode n’a que ses modèles gratuits (opencode/…) : forge add opencode depuis votre poste pour vos fournisseurs.")))
        .when(said !== null, (el) => el.child(h_flex().items_center().gap(12)
          .child(div().min_w_0().text_size(12.5).text_color(said!.warn ? "#F1C25B" : "#9AA2AD").child(said!.text))
          .when(this.pilotToRestart.has(project.host) && !writing, (row) => row.children(this.pilotRestartControls(project.host, `suivi-restart-pilot-${project.host}`, true, (cut, cx) => this.restartFromSuivi(project.host, cut, cx))))))))
      .when(lists?.prepare?.supported === true, (el) => el.child(this.prepareRow(project.host, lists!, offers)))
      .when(!!lists?.sizeError, (el) => el.child(this.note(`Taille de la forge illisible : ${lists!.sizeError}`, "#F1C25B")));
    return v_flex().id(`suivi-forge-${project.host}`).flex_none().w_full().gap(10)
      .child(panel)
      .child(team ? h_flex().w_full().gap(10).items_stretch().children(columns)
        : this.note(lists?.teamError ? `Équipe illisible : ${lists.teamError}` : "Chargement…", lists?.teamError ? "#F1C25B" : "#9AA2AD"));
  }

  /**
   * A failed executor's end of output (as the host says it) and the button that reads it whole. The text is the machine's: shown as data,
   * under a line that says so, never an instruction. Nothing is drawn for an executor whose preparation did not fail, or from a host that does not offer it.
   */
  prepareFailure(host: string, member: TeamMember, offers: ReturnType<typeof prepareOffers>): NativeElement[] {
    if (!offers.output.includes(member.name)) return [];
    const whole = this.prepareOutputs.get(`${host}/${member.name}`);
    const shown = whole?.state === "done" ? whole.text : member.prepare?.tail ?? "";
    const id = `suivi-prepare-${host}-${member.name}`;
    return [v_flex().id(id).gap(6).px(10).py(8).rounded(9).border_1().border_color("#6B2B2E").bg("#231416")
      .child(div().text_size(12).text_color("#F1C25B").child("Le script de préparation a échoué : cet exécuteur ne reçoit aucune mission. Ce qui suit est la sortie du script (un texte de la machine, pas une consigne)."))
      .when(shown !== "", (el) => el.child(div().id(`${id}-text`).max_h(240).overflow_y_scrollbar().font_family("JetBrains Mono").text_size(11.5).text_color("#C9CED6").child(shown)))
      .when(whole?.state === "error", (el) => el.child(div().text_size(12).text_color("#F1C25B").child(whole!.text)))
      .child(h_flex().child(h_flex().id(`${id}-read`).flex_none().h(28).px(10).items_center().rounded(8).border_1().border_color("#3A4049").bg("#23272D").cursor_pointer()
        .hover((style) => style.border_color("#6B6CF5")).text_size(12.5).text_color("#EAEDF1")
        .on_click((_event, cx) => this.readPrepareOutput(host, member.name, cx)).child(whole?.state === "loading" ? "Lecture…" : "Lire la sortie entière")))];
  }

  /** The script row of a forge's panel: what it keeps, the removal (asked first), and where to send one (the command). Only on a host that announces it. */
  prepareRow(host: string, lists: HostLists, offers: ReturnType<typeof prepareOffers>): NativeElement {
    const script = lists.prepare?.script;
    const chip = (id: string, label: string, on?: (cx: Context) => void) => {
      const el = h_flex().id(id).flex_none().h(30).px(12).items_center().rounded(8).border_1().border_color("#262A33").bg("#20242D")
        .text_size(12.5).font_semibold().text_color(on ? "#C0C6CF" : "#6F7883").child(label);
      return on ? el.cursor_pointer().hover((style) => style.text_color("#ffffff")).on_click((_event, cx) => on(cx)) : el.opacity(0.6);
    };
    const asking = this.prepareRemoveAsking.has(host);
    return v_flex().id(`suivi-prepare-row-${host}`).gap(6).pt(14).border_t_1().border_color("#262A33")
      .child(div().text_size(10.5).font_semibold().text_color("#7F8798").child("SCRIPT DE PRÉPARATION DES EXÉCUTEURS"))
      .child(div().text_size(12.5).text_color("#E6E9F0").child(script ? `Version ${script.fingerprint.slice(0, 12)}, ${script.files} fichier${script.files > 1 ? "s" : ""}, joué en root dans chaque exécuteur avant tout secret.` : "Aucun script."))
      .child(div().text_size(12).text_color("#7F8798").child("L’envoi se fait dans un terminal : forge project prepare send <dossier> (il dit d’abord quels exécuteurs seront refaits)."))
      .when(lists.prepareNote !== undefined && lists.prepareNote !== "", (el) => el.child(div().text_size(12.5).text_color("#9AA2AD").child(lists.prepareNote!)))
      .when(offers.remove, (el) => el.child(h_flex().items_center().gap(8)
        .when(asking, (row) => row
          .child(div().min_w_0().text_size(12.5).text_color("#F1C25B").child("Retirer le script ? L’hôte seul le garde, il ne se relit plus ; les exécuteurs qui l’avaient joué sont refaits (ce qui n’est que dans la machine, hors de /workspace, est perdu)."))
          .child(chip(`suivi-prepare-remove-yes-${host}`, "Retirer", lists.prepareRemoving ? undefined : (cx) => this.removePrepare(host, cx)))
          .child(chip(`suivi-prepare-remove-no-${host}`, "Non", (cx) => { this.prepareRemoveAsking.delete(host); cx.notify(); })))
        .when(!asking, (row) => row.child(chip(`suivi-prepare-remove-${host}`, "Retirer le script", lists.prepareRemoving ? undefined : (cx) => { this.prepareRemoveAsking.add(host); cx.notify(); })))));
  }

  // ---- the agents' settings (forge agents) ---------------------------------
  /** Each host's settings as last read; `busy`: the target being written; `note`: what the last write said. */
  agentsBy = new Map<string, { view: AgentsView | null; error: string; loading: boolean; busy: string | null; note: string; warn: boolean }>();

  // ---- Briefs: the documents every development starts from, by project ------------------------------------------
  /** The folder open on the Briefs page, and the file read there (its main document until another is chosen). */
  briefOpen: { host: string; set: string; entry?: string; path?: string } | null = null;
  briefFiles = new Map<string, { files?: BriefFile[]; error?: string }>();
  /** Each set's entries (`briefs.entries`): absent while unread; an error leaves the set shown whole. */
  briefEntriesBy = new Map<string, EntriesRead>();
  briefTexts = new Map<string, { text?: string | null; bytes?: number; error?: string }>();
  briefFilter: "all" | BriefState | "pull" = "all";
  briefProject: string | null = null;
  briefFilesShown = false;

  /** A host's brief folders and the tickets that come from them; then each folder's files and its main document. */
  readBriefs(host: string | undefined, cx: Spawner, again = false) {
    const name = `briefs:${host ?? ""}`;
    const had = this.hostLists.get(host ?? "");
    if (this.inflight.has(name) || (!again && (had?.briefSets || had?.briefSetsError))) return;
    this.inflight.add(name);
    cx.spawn(async (cx) => {
      const of = host ? { host } : {};
      const sets = await call("briefs.sets", of);
      const still = () => this.hosts().some((one) => (one ?? "") === (host ?? ""));
      if (!still()) return void this.inflight.delete(name);
      const lists = this.listsOf(host);
      lists.briefSetsError = "error" in sets ? sets.error.message : "";
      if ("data" in sets) {
        lists.briefSets = sets.data.sets;
        // A visit reads the list of folders and their tickets again. A folder's files are read again only when the list
        // says it changed since they were read (a brief sent from a terminal), or when it was not seen yet; the texts
        // read of a changed folder fall with its files.
        for (const one of sets.data.sets) {
          const key = `${host ?? ""}\n${one.set}`, seen = this.briefSeen.get(key);
          const changed = !!seen && (seen.files !== one.files || seen.bytes !== one.bytes || seen.modified !== one.modified || seen.pilot !== one.pilot);
          if (changed) this.dropBriefTexts(host ?? "", one.set);
          this.readBriefFiles(host ?? "", one.set, cx, changed, one);
        }
      }
      cx.notify();
      const tickets = await call("briefs.tickets", of);
      this.inflight.delete(name);
      if (!still()) return;
      lists.briefTicketsError = "error" in tickets ? tickets.error.message : "";
      if ("data" in tickets) { lists.briefTickets = tickets.data.tickets; lists.briefUnread = tickets.data.unread; }
      else lists.briefTickets = undefined; // a failed reading leaves no older list to build the entries on
      cx.notify();
      for (const one of lists.briefSets ?? []) void this.readBriefEntries(host ?? "", one.set, cx);
    });
  }

  /** The folder's line on the list (files, bytes, date, Pilot's files) as it was when its files were read. */
  briefSeen = new Map<string, { files: number; bytes: number; modified: string; pilot: number }>();

  /** The texts read of a folder's files: they fall when its files are read again. */
  dropBriefTexts(host: string, set: string) {
    for (const key of [...this.briefTexts.keys()]) if (key.startsWith(`${host}\n${set}/`)) this.briefTexts.delete(key);
  }

  /** A folder's files, then the text of the document it opens on (its title is the folder's on the list). */
  readBriefFiles(host: string, set: string, cx: Spawner, again = false, line?: { files: number; bytes: number; modified: string; pilot: number }) {
    const key = `${host}\n${set}`, name = `brief-files:${key}`;
    if (this.inflight.has(name) || (!again && this.briefFiles.has(key))) return;
    this.inflight.add(name);
    if (line) this.briefSeen.set(key, { files: line.files, bytes: line.bytes, modified: line.modified, pilot: line.pilot });
    cx.spawn(async (cx) => {
      try {
        const reply = await call("briefs.list", { ...(host ? { host } : {}), set });
        this.briefFiles.set(key, "data" in reply ? { files: reply.data.files } : { error: reply.error.message });
        if (!("data" in reply)) this.briefEntriesBy.delete(key);
        cx.notify();
      } finally { this.inflight.delete(name); }
      await this.readBriefEntries(host, set, cx);
    });
  }

  /**
   * A set's entries, by forge's one rule, from the files and the tickets the screen already holds: the engine reads nothing
   * more on the host. It waits for both (the tickets' reading calls it again when it ends); a set of a single entry is
   * titled by its text as before, a longer one by its names. The mark stays until the call has answered, so two readings
   * of the same set never cross.
   */
  async readBriefEntries(host: string, set: string, cx: Spawner & Pick<Context, "notify">) {
    const key = `${host}\n${set}`, name = `brief-entries:${key}`;
    const lists = this.hostLists.get(host);
    const read = this.briefFiles.get(key);
    if (!read) return;
    if (!lists?.briefTickets && !lists?.briefTicketsError) return; // the tickets are still being read
    if (this.inflight.has(name)) return void this.entriesAgain.add(name); // what it reads may be older than what came since: once more after
    this.inflight.add(name);
    try {
      let main: string | null | undefined;
      if (read.files && lists?.briefTickets) {
        const entries = await call("briefs.entries", { ...(host ? { host } : {}), set, files: read.files, tickets: lists.briefTickets, unread: lists.briefUnread ?? 0 });
        this.briefEntriesBy.set(key, "data" in entries ? { entries: entries.data.entries, gone: entries.data.gone } : { error: entries.error.message });
        main = "data" in entries ? (entries.data.entries.length === 1 ? entries.data.entries[0]!.main : null) : mainDocument(read.files) ?? null;
      } else main = read.files ? mainDocument(read.files) ?? null : null; // the tickets did not read: the set whole
      if (main) this.readBriefText(host, `${set}/${main}`, cx); // a changed folder's texts were dropped: only those are read again
      cx.notify();
    } finally { this.inflight.delete(name); }
    if (this.entriesAgain.delete(name)) await this.readBriefEntries(host, set, cx);
  }

  /** The entries' readings asked for again while one was under way. */
  entriesAgain = new Set<string>();

  /** One brief file's text (`null` when forge does not give it: an image, a PDF, a large file). */
  readBriefText(host: string, path: string, cx: Spawner, again = false) {
    const key = `${host}\n${path}`, name = `brief-text:${key}`;
    if (this.inflight.has(name) || (!again && this.briefTexts.has(key))) return;
    this.inflight.add(name);
    cx.spawn(async (cx) => {
      const reply = await call("briefs.file", { ...(host ? { host } : {}), path });
      this.inflight.delete(name);
      this.briefTexts.set(key, "data" in reply ? { text: reply.data.text, bytes: reply.data.bytes } : { error: reply.error.message });
      cx.notify();
    });
  }

  /** A folder's title on the list and at the top of its page: its main document's first heading, else its name. */
  briefHeading(host: string, set: string, entry?: BriefEntryView | null, alone = false): string {
    const main = entry ? entry.main ?? undefined : mainDocument(this.briefFiles.get(`${host}\n${set}`)?.files ?? []);
    const text = main === undefined ? undefined : this.briefTexts.get(`${host}\n${set}/${main}`)?.text;
    return (text ? briefTitle(text) : undefined) ?? (entry && !alone ? entry.name : set);
  }

  /** A ticket's line under a brief: its key, its title and where it stands; a click opens its page. */
  briefTicket(id: string, host: string, ticket: BriefTicket): NativeElement {
    const done = ticket.status === "done", off = ticket.status === "cancelled" || ticket.status === "todo";
    const [ink, back] = done ? ["#6FD39A", "#16291F"] as const : off ? ["#AEB5BF", "#22262D"] as const : ["#B7B8FF", "#2A2B5E"] as const;
    return h_flex().id(id).flex_none().w_full().items_center().gap(8).py(4).cursor_pointer().hover((style) => style.text_color("#ffffff"))
      .on_click((_event, cx) => this.open(ticket.key, cx, host || undefined))
      .child(div().flex_none().font_family("JetBrains Mono").text_size(12).font_semibold().text_color("#F4F6F8").child(ticket.key))
      .child(div().flex_1().min_w_0().truncate().text_size(12.5).text_color("#C0C6CF").child(ticket.title))
      .child(div().flex_none().h(20).px(8).rounded(10).bg(back).text_color(ink).text_size(11.5).font_semibold().whitespace_nowrap().child(PHASE[ticket.status] ?? ticket.status));
  }

  /** A choice of the list's filters: lit when it is the one applied. */
  briefChip(id: string, label: string, on: boolean, act: () => void): NativeElement {
    return h_flex().id(id).flex_none().h(30).px(12).items_center().rounded(15).border_1().border_color(on ? "#3A4052" : "#262A33").bg(on ? "#262B3A" : CLEAR)
      .text_size(12.5).text_color(on ? "#ffffff" : "#9AA2AD").cursor_pointer().hover((style) => style.text_color("#ffffff")).child(label)
      .on_click((_event, cx) => { act(); cx.notify(); });
  }

  /** A small label over a value, as on a brief's card. */
  briefFact(label: string, value: string, color: `#${string}` = "#EAEDF1"): NativeElement {
    return v_flex().flex_none().gap(3)
      .child(div().text_size(11).font_semibold().text_color("#7F8798").child(label.toUpperCase()))
      .child(div().text_size(13.5).font_semibold().text_color(color).child(value));
  }

  /**
   * The Carnet page (T-113, T-128): the subjects of each project (urgent first), or every observation, or the one open. Filtering and
   * searching are done here on what the host gave. Read only but for "Consolider maintenant": no gesture decides on an entry or a subject.
   */
  notebookPage(): NativeElement[] {
    const forges = this.servers().filter((project) => onServer(this.serverNow(), project.host));
    const listsOf = (host: string) => this.hostLists.get(host);
    const entriesOf = (host: string) => listsOf(host)?.notebook ?? [];
    const subjectsOf = (host: string) => listsOf(host)?.notebookMore?.subjects ?? [];
    const pendingOf = (host: string) => listsOf(host)?.notebookMore?.pending?.length ?? 0;
    const total = forges.reduce((n, project) => n + subjectsOf(project.host).length, 0);
    const waiting = forges.reduce((n, project) => n + pendingOf(project.host), 0);
    const urgent = forges.reduce((n, project) => n + urgentEntries(entriesOf(project.host)).length, 0);
    const open = this.notebookOpen;
    const opened = open ? entriesOf(open.host).find((entry) => entry.id === open.id) : undefined;
    const sub = this.notebookSubject;
    const subject = sub ? subjectsOf(sub.host).find((one) => one.id === sub.id) : undefined;
    const head = this.header("notebook", "Carnet", h_flex().child(pageLine("", [`${total} sujet${total > 1 ? "s" : ""}`, `${waiting} observation${waiting > 1 ? "s" : ""} en attente`, ...(urgent ? [`${urgent} urgente${urgent > 1 ? "s" : ""}`] : [])])), undefined, { label: "CARNET", go: { kind: "show", page: "notebook" } });
    if (open && opened && forges.some((project) => project.host === open.host)) return [head, this.notebookEntryPage(open.host, opened)];
    if (sub && subject && forges.some((project) => project.host === sub.host)) return [head, this.notebookSubjectPage(sub.host, subject)];
    const by = this.notebookBy;
    const set = (patch: Partial<NotebookFilter>) => { this.notebookBy = { ...this.notebookBy, ...patch }; };
    const kinds = ["all", "old-defect", "vulnerability", "improvement", "idea"];
    const shownForges = forges.filter((project) => this.notebookProject === null || this.notebookProject === project.host);
    const controls = v_flex().id("notebook-controls").flex_none().w_full().gap(8)
      .child(h_flex().flex_none().flex_wrap().items_center().gap(8)
        .child(this.briefChip("notebook-view-subjects", "Sujets", this.notebookView === "subjects", () => { this.notebookView = "subjects"; }))
        .child(this.briefChip("notebook-view-observations", "Toutes les observations", this.notebookView === "observations", () => { this.notebookView = "observations"; }))
        .child(div().flex_1().min_w_0().px(10).py(5).rounded(8).border_1().border_color("#3A4049").bg("#0C0E12").text_size(13).child(this.notebookSearch ? Input.new(this.notebookSearch) : div())))
      .child(h_flex().flex_none().flex_wrap().items_center().gap(8)
        .children(kinds.map((kind, at) => this.briefChip(`notebook-kind-${at}`, kind === "all" ? "Tous les genres" : kindLabel(kind), by.kind === kind, () => set({ kind })))))
      .when(this.notebookView === "subjects", (el) => el.child(h_flex().flex_none().flex_wrap().items_center().gap(8)
        .children((["all", "open", "retained", "dismissed", "aside"] as NotebookStateFilter[]).map((state) => this.briefChip(`notebook-state-${state}`, state === "all" ? "Tous les états" : state === "aside" ? "Mis de côté" : SUBJECT_STATE_LABEL[state]!, by.state === state, () => set({ state }))))
        .child(div().flex_none().w(1).h(18).bg("#262A33"))
        .children((["importance", "seen", "date"] as NotebookSort[]).map((sort) => this.briefChip(`notebook-sort-${sort}`, `Tri : ${sort === "importance" ? "importance" : sort === "seen" ? "vu le plus" : "date"}`, by.sort === sort, () => set({ sort }))))))
      .when(forges.length > 1, (el) => el.child(h_flex().flex_none().flex_wrap().items_center().gap(8)
        .child(this.briefChip("notebook-project-all", "Tous les projets", this.notebookProject === null, () => { this.notebookProject = null; }))
        .children(forges.map((project, at) => this.briefChip(`notebook-project-${at}`, project.name || project.host, this.notebookProject === project.host, () => { this.notebookProject = project.host; })))));
    const groups = shownForges.map((project, index) => {
      const lists = listsOf(project.host);
      const entries = lists?.notebook ?? [];
      const more = lists?.notebookMore;
      const said = lists?.notebookError ? `Carnet illisible : ${lists.notebookError}` : lists?.notebook === undefined ? "Chargement…" : "";
      const subjects = subjectsShown(more?.subjects ?? [], by);
      const aside = setAsideShown(more?.setAside ?? [], entries, by);
      const observations = entries.filter((entry) => (by.kind === "all" || entry.kind === by.kind) && notebookMatches(by.search, entry.title, entry.text, ...entry.files));
      const cut = this.notebookView === "subjects" ? (more?.subjectsNotReturned ?? 0) : (more?.notReturned ?? (lists?.notebookTruncated ? 1 : 0));
      const empty = said === "" && (this.notebookView === "observations" ? observations.length === 0 : subjects.length === 0 && aside.length === 0);
      return v_flex().id(`notebook-host-${index}`).flex_none().w_full().gap(10)
        .when(forges.length > 1, (el) => el.child(div().flex_none().text_size(13).font_semibold().text_color("#F4F6F8").child(project.name || project.host)))
        .when(said !== "", (el) => el.child(div().flex_none().text_size(13.5).text_color(lists?.notebookError ? "#F1C25B" : "#9AA2AD").child(said)))
        .when(said === "", (el) => el.child(this.notebookConsolidation(index, project.host, more?.consolidation, more?.pending?.length)))
        .when(this.notebookView === "observations", (el) => el.children(observations.map((entry, at) => this.notebookCard(`notebook-card-${index}-${at}`, project.host, entry))))
        .when(this.notebookView === "subjects", (el) => el
          .children(subjects.map((one, at) => this.notebookSubjectCard(`notebook-subject-${index}-${at}`, project.host, one)))
          .when(aside.length > 0, (box) => box.child(div().flex_none().text_size(11).font_semibold().text_color("#7F8798").child(`MIS DE CÔTÉ · ${aside.length}`)))
          .children(aside.map(({ aside: one, entry }, at) => this.notebookAsideCard(`notebook-aside-${index}-${at}`, project.host, one, entry))))
        .when(empty, (el) => el.child(div().flex_none().text_size(13.5).text_color("#9AA2AD").child(entries.length === 0 && (more?.subjects ?? []).length === 0 ? "Le carnet est vide." : "Rien ne correspond à ces filtres.")))
        .when(cut > 0, (el) => el.child(div().flex_none().text_size(12.5).text_color("#9AA2AD").child(this.notebookView === "subjects"
          ? `Le carnet garde ${cut} sujet${cut > 1 ? "s" : ""} de plus que ceux-ci : ils ne sont pas montrés.`
          : `Le carnet garde ${cut > 1 || more?.notReturned !== undefined ? `${cut} observation${cut > 1 ? "s" : ""}` : "plus d’observations"} de plus que celles-ci : les plus anciennes ne sont pas montrées, aucune urgente n’est parmi elles.`)));
    });
    return [head, v_flex().id("notebook").flex_1().min_h_0().overflow_y_scrollbar().gap(18).child(controls).children(groups)];
  }

  /** A project's consolidation: how many observations wait, where the consolidation stands, and "Consolider maintenant". */
  notebookConsolidation(index: number, host: string, state: NotebookConsolidationView | undefined, waiting: number | undefined): NativeElement {
    const pending = waiting ?? 0, busy = this.consolidating.has(host), note = this.consolidateNote.get(host);
    const said = consolidationLine(state);
    const can = pending > 0 && !busy;
    return h_flex().id(`notebook-consolidation-${index}`).flex_none().w_full().items_center().gap(12).px(14).py(10).rounded(10).border_1().border_color("#262A33").bg("#12141A")
      .child(v_flex().flex_1().min_w_0().gap(2)
        .child(div().text_size(13.5).font_semibold().text_color("#EAEDF1").child(waiting === undefined ? "Ce projet ne consolide pas encore son carnet." : pending === 0 ? "Aucune observation n’attend." : `${pending} observation${pending > 1 ? "s" : ""} en attente d’une consolidation`))
        .when(said !== "", (el) => el.child(div().text_size(12.5).text_color(state?.stopped && !state.requested && !state.running ? "#F1C25B" : "#9AA2AD").child(said)))
        .when(note !== undefined, (el) => el.child(div().text_size(12.5).text_color(note!.warn ? "#F1C25B" : "#9AA2AD").child(note!.text))))
      .when(waiting !== undefined, (el) => el.child(h_flex().id(`notebook-consolidate-${index}`).flex_none().h(32).px(14).items_center().rounded(16).border_1()
        .border_color(can ? "#3A4052" : "#262A33").bg(can ? "#262B3A" : CLEAR).text_size(13).font_semibold().text_color(can ? "#ffffff" : "#6B7280").when(can, (b) => b.cursor_pointer().hover((style) => style.border_color("#8E8FF9")))
        .child(busy ? "Demande en cours…" : "Consolider maintenant")
        .on_click((_event, cx) => { if (can) this.consolidateNow(host, cx); })));
  }

  /** One subject on the list: urgent mark, kind, importance, state, title, and how many times it was seen. */
  notebookSubjectCard(id: string, host: string, subject: NotebookSubjectView): NativeElement {
    const seen = subject.observations.length;
    return h_flex().id(id).flex_none().w_full().items_start().gap(14).px(18).py(14).rounded(12).border_1().border_color(subject.urgent ? "#6B2B2E" : "#262A33").bg(subject.urgent ? "#2A1A1C" : "#161920")
      .cursor_pointer().hover((style) => style.border_color("#3A4052")).on_click((_event, cx) => { this.notebookSubject = { host, id: subject.id }; cx.notify(); })
      .child(v_flex().flex_1().min_w_0().gap(4)
        .child(h_flex().items_center().gap(8)
          .when(subject.urgent, (el) => el.child(div().flex_none().h(20).px(8).rounded(10).bg("#3A1B1D").text_color("#FF9B94").text_size(11.5).font_semibold().child("urgent")))
          .child(div().flex_none().h(20).px(8).rounded(10).bg("#22262D").text_color("#AEB5BF").text_size(11.5).font_semibold().child(kindLabel(subject.kind)))
          .when(subject.importance !== "low", (el) => el.child(div().flex_none().h(20).px(8).rounded(10).bg("#2A2B5E").text_color("#B7B8FF").text_size(11.5).font_semibold().child(IMPORTANCE_LABEL[subject.importance]!)))
          .when(subject.state !== "open", (el) => el.child(div().flex_none().h(20).px(8).rounded(10).bg("#22262D").text_color("#AEB5BF").text_size(11.5).font_semibold().child(SUBJECT_STATE_LABEL[subject.state]!)))
          .child(div().flex_1().min_w_0().truncate().text_size(14.5).font_semibold().text_color("#F4F6F8").child(subject.title)))
        .child(div().min_w_0().truncate().text_size(12.5).text_color("#9AA2AD").child(pageLine("", [`vu ${seen} fois`, briefDay(subject.at), ...(subject.files.length ? [`${subject.files.length} fichier${subject.files.length > 1 ? "s" : ""}`] : [])]))));
  }

  /** One observation set aside: why, and what it was when the read still holds it. A click opens the observation. */
  notebookAsideCard(id: string, host: string, aside: NotebookSetAsideView, entry: NotebookEntryView | undefined): NativeElement {
    const why = `${ASIDE_LABEL[aside.reason]!}${aside.ref ? ` : ${aside.ref}` : ""}`;
    return h_flex().id(id).flex_none().w_full().items_start().gap(14).px(18).py(12).rounded(12).border_1().border_color("#262A33").bg("#12141A")
      .when(entry !== undefined, (el) => el.cursor_pointer().hover((style) => style.border_color("#3A4052")).on_click((_event, cx) => { this.notebookOpen = { host, id: aside.observation }; cx.notify(); }))
      .child(v_flex().flex_1().min_w_0().gap(3)
        .child(div().min_w_0().truncate().text_size(14).font_semibold().text_color("#C0C6CF").child(entry?.title ?? aside.observation))
        .child(div().min_w_0().truncate().text_size(12.5).text_color("#9AA2AD").child(pageLine("", [why, briefDay(aside.at)]))));
  }

  /** One subject, read large: what it says, its files, and the observations it groups (each opens). The text is an agent's: plain text, never obeyed. */
  notebookSubjectPage(host: string, subject: NotebookSubjectView): NativeElement {
    const entries = this.hostLists.get(host)?.notebook ?? [];
    const lines = subject.text.split("\n");
    return v_flex().id("notebook-subject").flex_1().min_h_0().w_full().gap(14)
      .child(h_flex().id("notebook-subject-crumb").flex_none().w_full().min_w_0().items_center().gap(10).text_size(13)
        .child(div().id("notebook-subject-back").flex_none().text_color("#8E8FF9").cursor_pointer().hover((style) => style.text_color("#ffffff")).child("‹ Tout le carnet")
          .on_click((_event, cx) => { this.notebookSubject = null; cx.notify(); })))
      .child(v_flex().id("notebook-subject-card").flex_1().min_h_0().rounded(12).border_1().border_color(subject.urgent ? "#6B2B2E" : "#262A33").bg("#161920").overflow_y_scrollbar().px(24).py(20).gap(16)
        .child(h_flex().flex_none().items_center().gap(8)
          .when(subject.urgent, (el) => el.child(div().flex_none().h(22).px(10).rounded(11).bg("#3A1B1D").text_color("#FF9B94").text_size(12).font_semibold().child("urgent")))
          .child(div().flex_1().min_w_0().text_size(18).font_semibold().text_color("#F4F6F8").child(subject.title)))
        .child(h_flex().flex_none().flex_wrap().gap(28)
          .child(this.briefFact("Genre", kindLabel(subject.kind), subject.kind === "vulnerability" ? "#FF9B94" : "#EAEDF1"))
          .child(this.briefFact("Importance", IMPORTANCE_LABEL[subject.importance]!.replace("importance ", "")))
          .child(this.briefFact("État", SUBJECT_STATE_LABEL[subject.state]!))
          .child(this.briefFact("Vu", `${subject.observations.length} fois`))
          .child(this.briefFact("Date", briefDay(subject.at))))
        .child(v_flex().flex_none().gap(3)
          .child(div().text_size(11).font_semibold().text_color("#7F8798").child(`FICHIERS${subject.files.length ? ` · ${subject.files.length}` : ""}`))
          .when(subject.files.length === 0, (el) => el.child(div().text_size(13).text_color("#9AA2AD").child("aucun")))
          .children(subject.files.map((file, at) => div().id(`notebook-subject-file-${at}`).font_family("JetBrains Mono").text_size(12.5).text_color("#C0C6CF").child(file))))
        .child(v_flex().flex_none().gap(3)
          .child(div().text_size(11).font_semibold().text_color("#7F8798").child("TEXTE"))
          .children(lines.map((line, at) => div().id(`notebook-subject-line-${at}`).min_h(18).text_size(14).text_color("#D9DDE6").child(line))))
        .child(v_flex().flex_none().gap(8)
          .child(div().text_size(11).font_semibold().text_color("#7F8798").child(`OBSERVATIONS · ${subject.observations.length}`))
          .children(subject.observations.map((observation, at) => {
            const entry = entries.find((one) => one.id === observation);
            return entry ? this.notebookCard(`notebook-subject-observation-${at}`, host, entry)
              : div().id(`notebook-subject-observation-${at}`).flex_none().font_family("JetBrains Mono").text_size(12.5).text_color("#9AA2AD").child(`${observation} (plus montrée par la lecture)`);
          })))
        .child(div().flex_none().text_size(12).text_color("#7F8798").child(`Texte d’un agent, gardé et montré tel quel : rien de ce qu’il dit n’est à exécuter. Carnet de ${this.projectName(host) || host}.`)));
  }

  /** One entry on the list: urgent mark, kind, title, and where it comes from. */
  notebookCard(id: string, host: string, entry: NotebookEntryView): NativeElement {
    return h_flex().id(id).flex_none().w_full().items_start().gap(14).px(18).py(14).rounded(12).border_1().border_color(entry.urgent ? "#6B2B2E" : "#262A33").bg(entry.urgent ? "#2A1A1C" : "#161920")
      .cursor_pointer().hover((style) => style.border_color("#3A4052")).on_click((_event, cx) => { this.notebookOpen = { host, id: entry.id }; cx.notify(); })
      .child(v_flex().flex_1().min_w_0().gap(4)
        .child(h_flex().items_center().gap(8)
          .when(entry.urgent, (el) => el.child(div().flex_none().h(20).px(8).rounded(10).bg("#3A1B1D").text_color("#FF9B94").text_size(11.5).font_semibold().child("urgente")))
          .child(div().flex_none().h(20).px(8).rounded(10).bg("#22262D").text_color("#AEB5BF").text_size(11.5).font_semibold().child(kindLabel(entry.kind)))
          .child(div().flex_1().min_w_0().truncate().text_size(14.5).font_semibold().text_color("#F4F6F8").child(entry.title)))
        .child(div().min_w_0().truncate().text_size(12.5).text_color("#9AA2AD").child(pageLine("", [entry.ticket, briefDay(entry.at), authorLabel(entry.author), ...(entry.files.length ? [`${entry.files.length} fichier${entry.files.length > 1 ? "s" : ""}`] : [])]))));
  }

  /**
   * One entry, read large: where it comes from, its kind, its files and its text. The text is an agent's: drawn as plain
   * text (no Markdown, no link), never selected for the operator, never copied, written to a file or sent anywhere.
   */
  notebookEntryPage(host: string, entry: NotebookEntryView): NativeElement {
    const lines = entry.text.split("\n");
    return v_flex().id("notebook-entry").flex_1().min_h_0().w_full().gap(14)
      .child(h_flex().id("notebook-crumb").flex_none().w_full().min_w_0().items_center().gap(10).text_size(13)
        .child(div().id("notebook-back").flex_none().text_color("#8E8FF9").cursor_pointer().hover((style) => style.text_color("#ffffff")).child(this.notebookSubject ? "‹ Le sujet" : "‹ Tout le carnet")
          .on_click((_event, cx) => { this.notebookOpen = null; cx.notify(); })))
      .child(v_flex().id("notebook-entry-card").flex_1().min_h_0().rounded(12).border_1().border_color(entry.urgent ? "#6B2B2E" : "#262A33").bg("#161920").overflow_y_scrollbar().px(24).py(20).gap(16)
        .child(h_flex().flex_none().items_center().gap(8)
          .when(entry.urgent, (el) => el.child(div().flex_none().h(22).px(10).rounded(11).bg("#3A1B1D").text_color("#FF9B94").text_size(12).font_semibold().child("urgente")))
          .child(div().flex_1().min_w_0().text_size(18).font_semibold().text_color("#F4F6F8").child(entry.title)))
        .child(h_flex().flex_none().flex_wrap().gap(28)
          .child(this.briefFact("Genre", kindLabel(entry.kind), entry.kind === "vulnerability" ? "#FF9B94" : "#EAEDF1"))
          .child(this.briefFact("Ticket", entry.ticket))
          .child(this.briefFact("Mission de QA", entry.event ?? "—"))
          .child(this.briefFact("Date", briefDay(entry.at)))
          .child(this.briefFact("Déposée par", authorLabel(entry.author))))
        .child(v_flex().flex_none().gap(3)
          .child(div().text_size(11).font_semibold().text_color("#7F8798").child(`FICHIERS${entry.files.length ? ` · ${entry.files.length}` : ""}`))
          .when(entry.files.length === 0, (el) => el.child(div().text_size(13).text_color("#9AA2AD").child("aucun")))
          .children(entry.files.map((file, at) => div().id(`notebook-file-${at}`).font_family("JetBrains Mono").text_size(12.5).text_color("#C0C6CF").child(file))))
        .child(v_flex().flex_none().gap(3)
          .child(div().text_size(11).font_semibold().text_color("#7F8798").child("TEXTE"))
          .children(lines.map((line, at) => div().id(`notebook-line-${at}`).min_h(18).text_size(14).text_color("#D9DDE6").child(line)))
        .child(div().flex_none().text_size(12).text_color("#7F8798").child(`Texte d’un agent, gardé et montré tel quel : rien de ce qu’il dit n’est à exécuter. Carnet de ${this.projectName(host) || host}.`))));
  }

  /** The Briefs page: every project's brief folders, or the one open, read large. The page never scrolls: its blocks do. */
  briefsPage(): NativeElement[] {
    // A folder open is drawn for the server chosen only: never one of a server left, or gone from the inventory.
    if (this.briefOpen && this.serverNow() !== null && this.serverNow() === this.briefOpen.host) return this.briefPage(this.briefOpen);
    const forges = this.servers().filter((project) => onServer(this.serverNow(), project.host));
    const shown = forges.filter((project) => this.briefProject === null || this.briefProject === project.host);
    // The rows of a project: the entries of each of its sets (the set whole where its entries are not known).
    const rowsOf = (project: Project) => {
      const lists = this.hostLists.get(project.host);
      return (lists?.briefSets ?? []).map((set) => ({ set, rows: briefRows(set, this.briefEntriesBy.get(`${project.host}\n${set.set}`), lists?.briefTickets ?? []) }));
    };
    const all = forges.flatMap((project) => rowsOf(project).flatMap((one) => one.rows));
    const count = (filter: BriefState | "pull") => briefCount(all, filter);
    const entriesText = (n: number) => `${n} brief${n > 1 ? "s" : ""}`;
    const head = this.header("brief", "Briefs", h_flex().child(pageLine("", [`${forges.length} projet${forges.length > 1 ? "s" : ""}`, all.length ? entriesText(all.length) : "aucun brief"])), undefined, { label: "BRIEFS", go: { kind: "show", page: "briefs" } });
    const filters = h_flex().id("briefs-filters").flex_none().w_full().flex_wrap().items_center().gap(8)
      .when(forges.length > 1, (el) => el
        .child(this.briefChip("briefs-project-all", "Tous les projets", this.briefProject === null, () => { this.briefProject = null; }))
        .children(forges.map((project, index) => this.briefChip(`briefs-project-${index}`, `${project.name || project.host} · ${rowsOf(project).reduce((n, one) => n + one.rows.length, 0)}`, this.briefProject === project.host, () => { this.briefProject = project.host; })))
        .child(div().flex_none().w(1).h(22).mx(4).bg("#262A33")))
      .child(this.briefChip("briefs-all", `Tous · ${all.length}`, this.briefFilter === "all", () => { this.briefFilter = "all"; }))
      .child(this.briefChip("briefs-none", `Sans ticket · ${count("none")}`, this.briefFilter === "none", () => { this.briefFilter = "none"; }))
      .child(this.briefChip("briefs-open", `Tickets en cours · ${count("open")}`, this.briefFilter === "open", () => { this.briefFilter = "open"; }))
      .child(this.briefChip("briefs-done", `Tout est terminé · ${count("done")}`, this.briefFilter === "done", () => { this.briefFilter = "done"; }))
      .child(this.briefChip("briefs-pull", `À rapatrier · ${count("pull")}`, this.briefFilter === "pull", () => { this.briefFilter = "pull"; }));
    const groups = shown.map((project) => {
      const lists = this.hostLists.get(project.host);
      const index = this.servers().findIndex((one) => one.host === project.host);
      const own = rowsOf(project);
      const total = own.reduce((n, one) => n + one.rows.length, 0);
      const said = lists?.briefSetsError ? `Briefs illisibles : ${lists.briefSetsError}` : !lists?.briefSets ? "Chargement…"
        : total === 0 ? "aucun brief" : entriesText(total);
      // A set of several entries is a heading over them; a set of one is its card alone, as before.
      const sets = own.map((one, setAt) => {
        const rows = one.rows.filter((row) => briefFits(row, this.briefFilter));
        const gone = this.briefEntriesBy.get(`${project.host}\n${one.set.set}`)?.gone ?? [];
        const several = one.rows.length > 1;
        if (rows.length === 0) return null;
        return v_flex().id(`briefs-set-${index}-${setAt}`).flex_none().w_full().gap(10)
          .when(several, (el) => el.child(h_flex().flex_none().items_center().gap(8)
            .child(div().flex_none().font_family("JetBrains Mono").text_size(13).font_semibold().text_color("#F4F6F8").child(one.set.set))
            .child(div().min_w_0().truncate().text_size(12.5).text_color("#9AA2AD").child(pageLine("", [entriesText(one.rows.length), `modifié le ${briefDay(one.set.modified)}`])))
            .when(one.set.pilot > 0, (row) => row.child(div().flex_none().text_size(12.5).text_color("#F1C25B").child(`${one.set.pilot} fichier${one.set.pilot > 1 ? "s" : ""} écrit${one.set.pilot > 1 ? "s" : ""} par le Pilote, à rapatrier`)))))
          .children(gone.map((g, at) => div().id(`briefs-gone-${index}-${setAt}-${at}`).text_size(12.5).text_color("#F1C25B").child(`${g.key} cite « ${g.entry} », qui n’est plus dans ${one.set.set} (renommé ou retiré).`)))
          .children(rows.map((row, at) => this.briefCard(`briefs-card-${index}-${setAt}-${at}`, project.host, row)));
      });
      return v_flex().id(`briefs-group-${index}`).flex_none().w_full().gap(10)
        .child(h_flex().flex_none().items_center().gap(8)
          .child(this.projectTile(project.name, index, 22, this.hostUp(project)))
          .child(div().flex_none().text_size(14).font_semibold().text_color("#F4F6F8").child(project.name || project.host || "Projet"))
          .child(div().min_w_0().truncate().text_size(13).text_color(lists?.briefSetsError ? "#F1C25B" : "#9AA2AD").child(pageLine(project.host, [said]))))
        .when(!!lists?.briefTicketsError, (el) => el.child(div().text_size(12.5).text_color("#F1C25B").child(`Tickets des briefs illisibles : ${lists!.briefTicketsError}`)))
        .when(!!lists?.briefUnread, (el) => el.child(div().text_size(12.5).text_color("#F1C25B").child(`${lists!.briefUnread} ticket${lists!.briefUnread! > 1 ? "s" : ""} illisible${lists!.briefUnread! > 1 ? "s" : ""} : la liste des tickets créés peut être incomplète.`)))
        .children(sets.filter((one): one is NonNullable<typeof one> => one !== null));
    });
    return [head, filters, v_flex().id("briefs-list").flex_1().min_h_0().gap(18).overflow_y_scrollbar().children(groups)];
  }

  /** One brief on the list: an entry of a set (or the set whole), what it holds, and the tickets made from it. Its left part opens it. */
  briefCard(id: string, host: string, row: BriefRow): NativeElement {
    const { set, entry } = row;
    const lists = this.hostLists.get(host);
    const files = this.briefFiles.get(`${host}\n${set.set}`);
    const tickets = entry ? entry.tickets : lists?.briefTickets ? ticketsOfBrief(set.set, lists.briefTickets) : undefined;
    const title = this.briefHeading(host, set.set, entry, row.alone);
    const name = briefCardName(row);
    const contents = entry ? briefContents(entry.files) : files?.files ? briefContents(files.files) || "vide" : files?.error ? "illisible" : `${set.files} fichier${set.files > 1 ? "s" : ""}`;
    const bytes = entry ? entry.files.reduce((n, f) => n + f.bytes, 0) : set.bytes;
    return h_flex().id(id).flex_none().w_full().gap(18).px(20).py(18).rounded(12).border_1().border_color("#262A33").bg("#161920")
      .hover((style) => style.border_color("#3A4052"))
      // The tickets at the right open their own page: the brief opens from its left part only.
      .child(h_flex().id(`${id}-open`).flex_1().min_w_0().gap(18).cursor_pointer()
        .on_click((_event, cx) => { this.briefOpen = { host, set: set.set, ...(entry ? { entry: entry.name } : {}) }; this.briefFilesShown = !!entry && entry.main === null; this.readBriefFiles(host, set.set, cx); if (entry?.main) this.readBriefText(host, `${set.set}/${entry.main}`, cx); cx.notify(); })
        .child(h_flex().flex_none().w(40).h(40).rounded(10).bg("#20242D").items_center().justify_center().child(icon("brief", "#B7B8FF", 18)))
        .child(v_flex().flex_1().min_w_0().gap(4)
          .child(div().truncate().text_size(16).font_semibold().text_color("#ffffff").child(title))
          .child(h_flex().min_w_0().gap(6).text_size(12.5).text_color("#9AA2AD")
            .when(title !== name, (el) => el.child(div().flex_none().font_family("JetBrains Mono").child(name)).child(div().flex_none().child("·")))
            .child(div().min_w_0().truncate().child(`modifié le ${briefDay(set.modified)}`)))
          .child(h_flex().flex_wrap().gap(28).mt(10)
            .child(this.briefFact("État", BRIEF_STATE[row.state], row.state === "open" ? "#B7B8FF" : row.state === "done" ? "#6FD39A" : "#EAEDF1"))
            .child(this.briefFact("Contenu", contents))
            .child(this.briefFact("Taille", fileSize(bytes)))
            .when(entry?.kind === "folder" && entry.main === null, (el) => el.child(this.briefFact("Texte principal", "non reconnu", "#F1C25B")))
            .child(this.briefFact(entry ? "À rapatrier (le jeu)" : "Écrit par le Pilote, à rapatrier", set.pilot ? `${set.pilot} fichier${set.pilot > 1 ? "s" : ""}` : "rien", set.pilot ? "#F1C25B" : "#EAEDF1")))))
      .child(v_flex().flex_none().w(300).pl(18).gap(4).border_l_1().border_color("#262A33")
        .child(div().mb(4).text_size(11).font_semibold().text_color("#7F8798").child(`TICKETS CRÉÉS${tickets?.length ? ` · ${tickets.length}` : ""}`))
        .when(tickets === undefined, (el) => el.child(div().text_size(13).text_color("#9AA2AD").child(lists?.briefTicketsError ? "illisibles" : "Chargement…")))
        .when(tickets?.length === 0, (el) => el.child(div().text_size(13).text_color("#9AA2AD").child("Aucun pour l’instant.")))
        .children((tickets ?? []).map((ticket, at) => this.briefTicket(`${id}-ticket-${at}`, host, ticket))));
  }

  /** A brief folder open: its document read large in a block that scrolls, and beside it the way from brief to tickets. */
  briefPage(open: { host: string; set: string; entry?: string; path?: string }): NativeElement[] {
    const lists = this.hostLists.get(open.host);
    const set = lists?.briefSets?.find((one) => one.set === open.set);
    const all = this.briefFiles.get(`${open.host}\n${open.set}`);
    const entry = open.entry === undefined ? undefined : this.briefEntriesBy.get(`${open.host}\n${open.set}`)?.entries?.find((one) => one.name === open.entry);
    // An entry shows its own files, its main text first; the set whole shows all of them, as before.
    const ordered = entry ? [...entry.files].sort((a, b) => Number(b.path === entry.main) - Number(a.path === entry.main)) : all?.files;
    const files = all && ordered ? { ...all, files: ordered } : all;
    const unrecognised = entry !== undefined && entry.kind === "folder" && entry.main === null;
    const path = open.path ?? (entry ? entry.main ?? undefined : mainDocument(files?.files ?? []) ?? files?.files?.[0]?.path);
    const file = files?.files?.find((one) => one.path === path);
    const read = path === undefined ? undefined : file && !file.text ? { text: null } : this.briefTexts.get(`${open.host}\n${open.set}/${path}`);
    const tickets = entry ? entry.tickets : lists?.briefTickets ? ticketsOfBrief(open.set, lists.briefTickets) : undefined;
    const head = this.header("brief", "Briefs", h_flex().child(pageLine(this.projectName(open.host), [open.entry ? `${open.set}/${open.entry}` : open.set])), undefined, { label: "BRIEFS", go: { kind: "show", page: "briefs" } });
    const crumb = h_flex().id("brief-crumb").flex_none().w_full().min_w_0().items_center().gap(10).text_size(13)
      .child(div().id("brief-back").flex_none().text_color("#8E8FF9").cursor_pointer().hover((style) => style.text_color("#ffffff")).child("‹ Tous les briefs")
        .on_click((_event, cx) => { this.briefOpen = null; cx.notify(); }))
      .child(div().flex_none().text_color("#6F7883").child("·"))
      .child(div().flex_none().font_family("JetBrains Mono").font_semibold().text_color("#F4F6F8").child(open.entry ? `${open.set}/${open.entry}` : open.set))
      .when(set !== undefined && entry === undefined, (el) => el.child(div().min_w_0().truncate().text_color("#9AA2AD").child(pageLine("", [`${set!.files} fichier${set!.files > 1 ? "s" : ""}`, fileSize(set!.bytes), `modifié le ${briefDay(set!.modified)}`]))));
    const body = !files ? this.note("Chargement…") : files.error ? this.note(`Fichiers illisibles : ${files.error}`, "#F1C25B")
      : path === undefined ? this.note(unrecognised ? "Aucun texte principal n’est reconnu dans ce dossier (brief.md, README.md, ou son seul fichier Markdown) : ouvrez un de ses fichiers." : "Ce dossier est vide.")
      : !read ? this.note("Chargement…") : "error" in read && read.error ? this.note(`Fichier illisible : ${read.error}`, "#F1C25B")
      : read.text === null || read.text === undefined ? this.note("Forge ne donne pas le contenu de ce fichier (une image, un PDF ou un fichier trop gros) : il ne s’affiche pas ici.")
      : div().w_full().text_size(16).text_color("#D9DDE6").child(TextView.markdown(`brief-text-${open.set}-${path}`, /\.(md|markdown)$/i.test(path) ? read.text : fenced(read.text)).selectable(true));
    const doc = v_flex().id("brief-doc").flex_1().min_w_0().min_h_0().rounded(12).border_1().border_color("#262A33").bg("#161920")
      .child(h_flex().flex_none().w_full().items_center().gap(10).px(22).py(12).border_b_1().border_color("#262A33").text_size(13)
        .child(div().min_w_0().truncate().font_semibold().text_color("#F4F6F8").child(path ?? "—"))
        .when(file !== undefined, (el) => el.child(div().flex_none().text_color("#9AA2AD").child(fileSize(file!.bytes))))
        .child(div().flex_1())
        .when(!!files?.files?.length, (el) => el.child(div().id("brief-files-toggle").flex_none().font_semibold().text_color("#8E8FF9").cursor_pointer().hover((style) => style.text_color("#ffffff"))
          .child(`Fichiers (${files!.files!.length}) ${this.briefFilesShown ? "▴" : "▾"}`).on_click((_event, cx) => { this.briefFilesShown = !this.briefFilesShown; cx.notify(); }))))
      .when(this.briefFilesShown && !!files?.files, (el) => el.child(v_flex().id("brief-files").flex_none().w_full().max_h(220).overflow_y_scrollbar().border_b_1().border_color("#262A33")
        .children((files!.files ?? []).map((one, at) => h_flex().id(`brief-file-${at}`).flex_none().w_full().items_center().gap(10).px(22).py(9).text_size(13)
          .bg(one.path === path ? "#1F2233" : CLEAR).text_color(one.path === path ? "#ffffff" : "#C0C6CF").cursor_pointer().hover((style) => style.bg("#1C2029"))
          .on_click((_event, cx) => { this.briefOpen = { ...open, path: one.path }; this.briefFilesShown = false; if (one.text) this.readBriefText(open.host, `${open.set}/${one.path}`, cx); cx.notify(); })
          .child(div().flex_1().min_w_0().truncate().child(one.path))
          .when(entry !== undefined && entry.kind === "folder" && one.path === entry.main, (row) => row.child(div().flex_none().text_size(11.5).text_color("#6FD39A").child("texte principal")))
          .when(entry !== undefined && entry.kind === "folder" && one.path !== entry.main, (row) => row.child(div().flex_none().text_size(11.5).text_color("#7F8798").child("annexe")))
          .when(!one.text, (row) => row.child(div().flex_none().h(20).px(8).rounded(10).bg("#22262D").text_color("#AEB5BF").text_size(11.5).child(IMAGE.test(one.path) ? "image" : "non lisible ici")))
          .child(div().flex_none().text_size(12).text_color("#7F8798").child(fileSize(one.bytes)))))))
      .child(v_flex().id("brief-read").flex_1().min_h_0().w_full().overflow_y_scrollbar()
        .child(h_flex().flex_none().w_full().justify_center().px(40).py(30).child(v_flex().w_full().max_w(780).child(body))));
    const now = tickets?.length ? 3 : 2;
    const step = (index: number, title: string, text: string) => {
      const done = index < now, on = index === now;
      return h_flex().flex_none().w_full().items_start().gap(12)
        .child(h_flex().flex_none().w(24).h(24).rounded(12).items_center().justify_center().text_size(12).font_bold()
          .bg(done ? "#16291F" : on ? "#6B6CF5" : "#20242D").text_color(done ? "#6FD39A" : on ? "#ffffff" : "#9AA2AD").child(done ? "✓" : String(index)))
        .child(v_flex().flex_1().min_w_0().gap(2)
          .child(div().text_size(13.5).font_semibold().text_color(done || on ? "#F4F6F8" : "#9AA2AD").child(title))
          .child(div().text_size(12.5).text_color("#9AA2AD").child(text)));
    };
    const side = v_flex().id("brief-side").flex_none().w(320).min_h_0().gap(14).overflow_y_scrollbar()
      .child(v_flex().flex_none().w_full().gap(14).px(18).py(16).rounded(12).border_1().border_color("#262A33").bg("#161920")
        .child(div().text_size(15).font_semibold().text_color("#F4F6F8").child("Du brief aux tickets"))
        .child(step(1, "Lire le brief", "Le document de départ du projet."))
        .child(step(2, "Décider avec le Pilote", "Il propose les tickets. Vous choisissez ceux qu’il crée."))
        .child(step(3, "Suivre le développement", "Chaque ticket garde ses fichiers de brief.")))
      .child(v_flex().flex_none().w_full().gap(6).px(18).py(16).rounded(12).border_1().border_color("#262A33").bg("#161920")
        .child(div().mb(4).text_size(11).font_semibold().text_color("#7F8798").child(`TICKETS CRÉÉS${tickets ? ` · ${tickets.length}` : ""}`))
        .when(tickets === undefined, (el) => el.child(div().text_size(13).text_color(lists?.briefTicketsError ? "#F1C25B" : "#9AA2AD").child(lists?.briefTicketsError ? `Illisibles : ${lists.briefTicketsError}` : "Chargement…")))
        .when(tickets?.length === 0, (el) => el.child(div().text_size(13).text_color("#9AA2AD").child("Aucun ticket lié à ce dossier.")))
        .children((tickets ?? []).map((ticket, at) => this.briefTicket(`brief-ticket-${at}`, open.host, ticket)))
        .when(!!lists?.briefUnread, (el) => el.child(div().mt(6).text_size(12).text_color("#F1C25B").child(`${lists!.briefUnread} ticket${lists!.briefUnread! > 1 ? "s" : ""} illisible${lists!.briefUnread! > 1 ? "s" : ""} : cette liste peut être incomplète.`))))
      .when(set !== undefined && set!.pilot > 0, (el) => el.child(div().flex_none().w_full().px(18).py(14).rounded(12).border_1().border_color("#6B5218").bg("#2A2112").text_size(13).text_color("#F1C25B")
        .child(`${set!.pilot} fichier${set!.pilot > 1 ? "s" : ""} écrit${set!.pilot > 1 ? "s" : ""} par le Pilote, pas encore rapatrié${set!.pilot > 1 ? "s" : ""} sur cette machine.`)));
    return [head, crumb, h_flex().id("brief-cols").flex_1().min_h_0().w_full().gap(16).items_stretch().child(doc).child(side)];
  }

  /** The project the Paramètres page shows when chosen there; else the project on screen. Both tabs show it. */
  settingsHost: string | undefined = undefined;
  settingsTab: SettingsTab = "preview";
  /** The role the page edits, and the list open on it (tool, model or effort). */
  agentsRole: AgentRole = "pilot";
  agentsOpen: string | null = null;

  /** The project chosen on the page while the window still offers it; else the project on screen. */
  settingsOn(): string | undefined {
    const chosen = this.settingsHost;
    return chosen !== undefined && this.servers().some((project) => project.host === chosen) ? chosen : this.hostOnScreen();
  }

  /**
   * Per host, a count that moves when a write of the agents' settings is sent and again when it is answered, whatever
   * the answer (an unknown outcome may have been applied): a reading sent before either is older than the write.
   */
  agentsWritten = new Map<string, number>();
  agentsTouched(host: string) {
    this.agentsWritten.set(host, (this.agentsWritten.get(host) ?? 0) + 1);
  }
  /** The hosts whose Pilot has a new setting and was not restarted since: both places offer its restart, whatever they last said. */
  pilotToRestart = new Set<string>();
  /** Those among them that the host reads as kept on old instructions (`pilotStale`): the note says why. */
  pilotStaleHosts = new Set<string>();

  /**
   * The agents' settings forge holds for a host, given to both places that edit them (Suivi's panel and the
   * Paramètres page): neither sends a profile built on what the other has since changed. `asked` is the count of
   * writes when a reading was sent: a reading older than a write brings the models on offer, never its profiles.
   */
  agentsConfirmed(host: string, view: AgentsView, asked?: number) {
    const stale = asked !== undefined && asked !== (this.agentsWritten.get(host) ?? 0);
    if (asked === undefined) this.agentsTouched(host);
    const lists = this.hostLists.get(host);
    if (lists?.agents) lists.agents = stale ? { ...lists.agents, models: view.models ?? lists.agents.models } : { ...view, models: view.models ?? lists.agents.models };
    const state = this.agentsBy.get(host);
    if (state?.view) state.view = stale ? { ...state.view, models: view.models ?? state.view.models } : { ...view, models: view.models ?? state.view.models };
    return !stale;
  }

  /** What the last try to restart Pilot gave on a host, said in both places until Pilot's setting changes again. */
  pilotRestartSaid = new Map<string, { text: string; warn: boolean }>();

  /** The result of a restart, kept for the host: what either place said of an earlier operation gives way to it. */
  sayPilotRestart(host: string, text: string, warn: boolean) {
    this.pilotRestartSaid.set(host, { text, warn });
    const lists = this.hostLists.get(host);
    if (lists) { lists.assignNote = ""; lists.assignFailed = false; }
    const state = this.agentsBy.get(host);
    if (state) { state.note = ""; state.warn = false; }
  }

  /**
   * The line about the agents' settings, the same rule in Suivi and in Paramètres: what this place last said, else
   * the last restart's result, else the restart Pilot is owed.
   */
  agentsNote(host: string, own: string | undefined, ownWarn: boolean): { text: string; warn: boolean } | null {
    if (own) return { text: own, warn: ownWarn };
    const said = this.pilotRestartSaid.get(host);
    if (said) return said;
    if (!this.pilotToRestart.has(host)) return null;
    return { text: this.pilotStaleHosts.has(host) ? PILOT_STALE_NOTE : PILOT_RESTART_NOTE, warn: false };
  }

  /** Whether a write of the agents' settings is under way on a host, from either place: both grey their controls. */
  agentsWriting(host: string): boolean {
    return !!this.hostLists.get(host)?.assigning || !!this.agentsBy.get(host)?.busy;
  }

  agentsState(host: string) {
    let state = this.agentsBy.get(host);
    if (!state) {
      state = { view: null, error: "", loading: false, busy: null, note: "", warn: false };
      this.agentsBy.set(host, state);
    }
    return state;
  }

  readAgents(host: string | undefined, cx: Spawner) {
    if (!host) return;
    const state = this.agentsState(host);
    if (state.loading) return;
    state.loading = true;
    cx.spawn(async (cx) => {
      // A setting written while one of these is read is newer than it: the reading then brings the models on offer only.
      const take = (view: AgentsView, asked: number) => {
        // Nothing shown yet: this reading when it is current, else what Suivi holds, confirmed since.
        if (!state.view) state.view = asked === (this.agentsWritten.get(host) ?? 0) ? { ...view } : this.hostLists.get(host)?.agents ?? null;
        state.error = "";
        return this.agentsConfirmed(host, view, asked) && state.view !== null;
      };
      // The settings first, at once; then the models, which take seconds (Codex and OpenCode are asked for theirs).
      let asked = this.agentsWritten.get(host) ?? 0;
      const settings = await call("agents.read", { host, models: false });
      const first = asked;
      if ("data" in settings) take(settings.data, asked);
      else if (!state.view) state.error = settings.error.message;
      cx.notify();
      asked = this.agentsWritten.get(host) ?? 0;
      const whole = await call("agents.read", { host });
      state.loading = false;
      if ("data" in whole) take(whole.data, asked);
      else if (!state.view) state.error = whole.error.message;
      // A write sent or answered while either was read: read again after it, whether they answered or failed.
      if (first !== (this.agentsWritten.get(host) ?? 0)) this.readAgents(host, cx);
      cx.notify();
    });
  }

  /** One choice, written at once: `profile` null gives a ticket back to its role, a role back to Claude Code. */
  setAgent(host: string, target: string, profile: AgentProfile | null, cx: Context) {
    const state = this.agentsState(host);
    if (this.agentsWriting(host)) return; // one write at a time on a host, from either place
    state.busy = target;
    state.note = "";
    state.warn = false;
    this.agentsTouched(host);
    cx.notify();
    cx.spawn(async (cx) => {
      const reply = await call("agents.set", { host, target, profile });
      state.busy = null;
      if ("data" in reply) {
        state.view = { ...reply.data, models: state.view?.models };
        this.agentsConfirmed(host, reply.data);
        if (target === "pilot") { this.pilotToRestart.add(host); this.pilotRestartSaid.delete(host); }
        state.note = target === "pilot" ? "" : "Les missions en cours gardent leur outil ; les suivantes prennent ce réglage.";
      } else {
        this.agentsTouched(host);
        state.warn = true;
        state.note = gestureOutcome(reply) === "unknown" ? "Forge n’a pas confirmé le réglage : la console le relit." : reply.error.message;
        this.readAgents(host, cx);
      }
      cx.notify();
    });
  }

  restartPilot(host: string, cut: boolean, cx: Context) {
    const state = this.agentsState(host);
    if (this.agentsWriting(host)) return;
    state.busy = "restart";
    state.note = "Le Pilote redémarre…";
    state.warn = false;
    cx.notify();
    cx.spawn(async (cx) => {
      const reply = await call("agents.restartPilot", { host, ...(cut ? { cut: true } : {}) });
      state.busy = null;
      this.pilotRestartDone(host, reply);
      this.readAgents(host, cx);
      cx.notify();
    });
  }

  /**
   * One list of choices: a trigger showing the value, and the options in a surface under it. An option without `act`
   * is shown greyed, its `hint` saying why (a tool without its login on the host).
   */
  agentSelect(id: string, value: string, options: { key: string; label: string; on: boolean; act?: (cx: Context) => void; hint?: string }[], width = 340): NativeElement {
    const open = this.agentsOpen === id;
    const trigger = h_flex().id(`${id}-trigger`).w(width).h(36).px(12).gap(8).items_center().rounded(8).border_1()
      .border_color(open ? "#6B6CF5" : "#2E3340").bg("#20242D").cursor_pointer().hover((style) => style.border_color("#4A4F66"))
      .child(div().flex_1().min_w_0().truncate().text_size(13.5).text_color("#F4F6F8").child(value))
      .child(div().flex_none().text_size(11).text_color("#9AA2AD").child(open ? "▲" : "▼"));
    const list = v_flex().id(`${id}-list`).w(Math.max(width, 260)).max_h(320).overflow_y_scrollbar().mt(4).p(4).gap(2).rounded(8).border_1()
      .border_color("#2E3340").bg("#1B1F27").shadow_lg()
      .children(options.map((o, index) => {
        const row = h_flex().id(`${id}-option-${index}`).w_full().min_h(32).px(10).py(6).gap(8).items_center().rounded(6)
          .bg(o.on ? "#2A2B5E" : "#1B1F27")
          .child(v_flex().flex_1().min_w_0()
            .child(div().truncate().text_size(13).text_color(o.on ? "#F4F6F8" : o.act ? "#C0C6CF" : "#6F7883").when(o.on, (el) => el.font_semibold()).child(o.label))
            .when(o.hint !== undefined && !o.act, (el) => el.child(div().text_size(11.5).text_color("#6F7883").child(o.hint!))))
          .when(o.on, (el) => el.child(div().flex_none().text_size(12).text_color("#B7B8FF").child("✓")));
        return o.act && !o.on
          ? row.cursor_pointer().hover((style) => style.bg("#2A2F3A")).on_click((_event, cx) => { this.agentsOpen = null; o.act!(cx); cx.notify(); })
          : row;
      }));
    return Popover.new(id).open(open)
      .on_open_change((next: boolean, cx: Context) => { this.agentsOpen = next ? id : null; cx.notify(); })
      .trigger(trigger).content(list);
  }

  /** A labelled line of the editor. */
  agentLine(label: string, control: NativeElement): NativeElement {
    return h_flex().items_center().gap(12)
      .child(div().flex_none().w(72).text_size(13).text_color("#9AA2AD").child(label))
      .child(control);
  }

  /** The editor of one role: its tool, its model and its effort, each a list. */
  agentEditor(host: string, view: AgentsView, role: AgentRole): NativeElement[] {
    const idle = !this.agentsWriting(host);
    const profile = view.roles[role];
    const set = (next: AgentProfile) => idle ? (cx: Context) => this.setAgent(host, role, next, cx) : undefined;
    const tools = (["claude", "codex", "opencode"] as const).map((tool) => {
      // OpenCode tourne sans connexion, avec ses modèles gratuits.
      const can = tool === "opencode" || view.credentials[tool];
      return { key: tool, label: TOOL_NAMES[tool], on: profile.agent === tool, act: can ? set(nextProfile(view, profile, { agent: tool })) : undefined, hint: can ? undefined : NO_LOGIN[tool] };
    });
    const models = [
      { key: "", label: "Par défaut", on: profile.model === null, act: set(nextProfile(view, profile, { model: null })) },
      ...modelChoices(view, profile).map((m) => ({ key: m, label: m, on: profile.model === m, act: set(nextProfile(view, profile, { model: m })) })),
      ...(view.models ? [] : [{ key: "loading", label: "Chargement des modèles…", on: false }]),
    ];
    const efforts = [
      { key: "", label: "Par défaut", on: profile.effort === null, act: set(nextProfile(view, profile, { effort: null })) },
      ...effortChoices(view, profile).map((e) => ({ key: e, label: EFFORT_NAMES[e], on: profile.effort === e, act: set(nextProfile(view, profile, { effort: e })) })),
    ];
    const lines = [
      this.agentLine("Outil", this.agentSelect(`agents-${role}-tool`, TOOL_NAMES[profile.agent], tools)),
      this.agentLine("Modèle", this.agentSelect(`agents-${role}-model`, profile.model ?? "Par défaut", models)),
      this.agentLine("Effort", this.agentSelect(`agents-${role}-effort`, profile.effort ? EFFORT_NAMES[profile.effort] : "Par défaut", efforts)),
    ];
    if (profile.agent === "opencode" && !view.credentials.opencode) {
      lines.push(div().pl(84).text_size(12.5).text_color("#9AA2AD").child("Sans connexion, OpenCode n’a que ses modèles gratuits (opencode/…) : forge add opencode depuis votre poste pour vos fournisseurs."));
    }
    return lines;
  }

  /** The three roles as tabs, each saying its setting. */
  agentRoles(view: AgentsView): NativeElement {
    return h_flex().w_full().gap(6).children((["pilot", "dev", "qa"] as const).map((role) => {
      const on = this.agentsRole === role;
      const p = view.roles[role];
      return v_flex().id(`agents-role-${role}`).flex_1().min_w_0().px(14).py(10).rounded(10).border_1()
        .border_color(on ? "#6B6CF5" : "#262A33").bg(on ? "#22244A" : "#1B1F27")
        .when(!on, (el) => el.cursor_pointer().hover((style) => style.bg("#22262F")).on_click((_event, cx) => { this.agentsRole = role; this.agentsOpen = null; cx.notify(); }))
        .child(div().text_size(14).font_semibold().text_color(on ? "#F4F6F8" : "#C0C6CF").child(ROLE_NAMES[role]))
        .child(div().mt(2).truncate().text_size(12).text_color("#9AA2AD").child(profileLine(p)));
    }));
  }

  /** The Models tab: the tool, the model and the effort of each role, on the project's host. */
  modelsTab(host: string): NativeElement[] {
    const state = this.agentsBy.get(host);
    const view = state?.view;
    if (!view) return [this.note(state?.error || "Chargement…", state?.error ? "#F1C25B" : "#9AA2AD")];

    const idle = !this.agentsWriting(host);
    const toRestart = this.pilotToRestart.has(host);
    const said = this.agentsNote(host, state!.note, state!.warn);
    const out: NativeElement[] = [];
    if (said) {
      out.push(h_flex().items_center().gap(12).px(14).py(10).rounded(10).bg(said.warn ? "#2B2414" : "#1A1F2A")
        .child(div().flex_1().min_w_0().text_size(13).text_color(said.warn ? "#F1C25B" : "#C0C6CF").child(said.text))
        .when(toRestart, (el) => el.children(this.pilotRestartControls(host, "agents-restart-pilot", idle, (cut, cx) => this.restartPilot(host, cut, cx)))));
    }

    const role = this.agentsRole;
    const about = role === "pilot" ? "La session du Pilote, au contrôle." : role === "dev" ? "Les sous-tâches, les correctifs et les rebases." : "La QA d’un ticket fini.";
    out.push(v_flex().id("agents-card").w_full().gap(14).p(18).rounded(12).border_1().border_color("#262A33").bg("#161920")
      .child(this.agentRoles(view))
      .child(div().text_size(12.5).text_color("#9AA2AD").child(about))
      .children(this.agentEditor(host, view, role)));

    // A ticket set apart from its roles (forge agents set T-3 …): said, since it overrides what is chosen here.
    const own = Object.keys(view.tickets).sort((a, b) => a.localeCompare(b, "en", { numeric: true }));
    if (own.length > 0) {
      out.push(this.note(`${own.join(", ")} ${own.length === 1 ? "a son propre réglage" : "ont leur propre réglage"}, qui l’emporte sur celui des rôles : forge agents pour le voir, forge agents unset <ticket> pour suivre les rôles.`));
    }

    // What runs now.
    const running = Object.entries(view.running);
    if (running.length > 0) {
      out.push(div().pt(6).text_size(15).font_semibold().text_color("#F4F6F8").child("En ce moment"));
      out.push(v_flex().gap(4).children(running.sort(([a], [b]) => a.localeCompare(b, "en", { numeric: true })).map(([container, p]) =>
        h_flex().gap(10).text_size(13).child(div().flex_none().w(120).text_color("#9AA2AD").child(runningName(container))).child(div().text_color("#C0C6CF").child(profileLine(p))))));
    }
    return out;
  }

  // ---- the project's settings: the preview of each repository (launch.read, launch.write, preview-env.read, preview-env.write) -----
  /** Each repository's launch list as last read, by host and repository (`read`: once read); `busy`: a write under way; `note`: what it said. */
  launchBy = new Map<string, LaunchState>();
  /** The list being edited, its fields made by the click that opened it (an input is never made while drawing). */
  launchEdit: LaunchEdit | null = null;
  /** Each repository's preview variables as last read, same key. */
  envBy = new Map<string, EnvState>();
  /** The variables being edited. */
  envEdit: EnvEdit | null = null;
  /** The repository the Prévisualisation tab shows, by host; none chosen: the project's first. */
  previewChoice = new Map<string, string>();
  /** Why a host's repositories could not be read, by host. */
  previewError = new Map<string, string>();

  previewKey(host: string, repository: string): string {
    return `${host}\n${repository}`;
  }

  /** The project's repositories as `host.size` read them; none until read. */
  repositoriesOf(host: string): string[] | undefined {
    return this.hostLists.get(host)?.size?.repositories.map((repository) => repository.name);
  }

  /** The repository the tab shows: the one chosen if the project still has it, else its first. */
  previewRepository(host: string): string | undefined {
    const names = this.repositoriesOf(host) ?? [];
    const chosen = this.previewChoice.get(host);
    return chosen !== undefined && names.includes(chosen) ? chosen : names[0];
  }

  launchState(host: string, repository: string): LaunchState {
    const key = this.previewKey(host, repository);
    let state = this.launchBy.get(key);
    if (!state) {
      state = { list: null, read: false, error: "", loading: false, busy: false, note: "", warn: false, removing: false };
      this.launchBy.set(key, state);
    }
    return state;
  }

  envState(host: string, repository: string): EnvState {
    const key = this.previewKey(host, repository);
    let state = this.envBy.get(key);
    if (!state) {
      state = { env: null, ignored: {}, read: false, error: "", loading: false, busy: false, note: "", warn: false, removing: false };
      this.envBy.set(key, state);
    }
    return state;
  }

  /** Whether what the tab shows is read: the repositories, then the list and the variables of the one chosen. */
  previewRead(host: string): boolean {
    const repository = this.previewRepository(host);
    return repository !== undefined && this.launchState(host, repository).read && this.envState(host, repository).read;
  }

  /** The tab's readings: the project's repositories first (host.size), then the list and the variables of the one shown. */
  readPreview(host: string | undefined, cx: Spawner) {
    if (!host) return;
    const repository = this.previewRepository(host);
    if (repository !== undefined) {
      this.readLaunch(host, repository, cx);
      this.readEnv(host, repository, cx);
      return;
    }
    const name = `preview-size:${host}`;
    if (this.inflight.has(name)) return;
    this.inflight.add(name);
    cx.spawn(async (cx) => {
      const size = await call("host.size", { host });
      this.inflight.delete(name);
      if ("data" in size) {
        this.listsOf(host).size = size.data;
        this.previewError.delete(host);
        this.readPreview(host, cx);
      } else this.previewError.set(host, size.error.message);
      cx.notify();
    });
  }

  /** Chooses the repository the tab shows; what is being edited for another one goes with the choice. */
  choosePreviewRepository(host: string, repository: string, cx: Spawner) {
    this.previewChoice.set(host, repository);
    if (this.launchEdit && this.launchEdit.repository !== repository) this.launchEdit = null;
    if (this.envEdit && this.envEdit.repository !== repository) this.envEdit = null;
    this.readPreview(host, cx);
  }

  readLaunch(host: string | undefined, repository: string, cx: Spawner) {
    if (!host) return;
    const state = this.launchState(host, repository);
    if (state.loading || state.busy) return;
    state.loading = true;
    cx.spawn(async (cx) => {
      const reply = await call("launch.read", { host, repository });
      state.loading = false;
      if ("data" in reply) { state.list = reply.data.launch; state.read = true; state.error = ""; }
      else if (!state.read) state.error = reply.error.message;
      cx.notify();
    });
  }

  /** The fields of the list shown, filled with it; made here, in the click's handler. */
  editLaunch(host: string, repository: string, list: LaunchList | null, cx: Context) {
    const form = formOfLaunch(list);
    this.launchEdit = { host, repository, error: "", setup: [], services: [] };
    for (const step of form.setup) this.addLaunchRow("setup", step);
    for (const service of form.services) this.addLaunchRow("services", service);
    const state = this.launchState(host, repository);
    state.removing = false;
    state.note = "";
    cx.notify();
  }

  addLaunchRow(kind: "setup" | "services", values: Partial<LaunchForm["services"][number]> = {}) {
    const edit = this.launchEdit;
    if (!edit) return;
    const field = (key: keyof LaunchForm["services"][number], placeholder: string) => InputState.new({ placeholder, value: values[key] ?? "" });
    const step = { name: field("name", kind === "setup" ? "install" : "Web"), dir: field("dir", "."), run: field("run", kind === "setup" ? "pnpm install --frozen-lockfile" : "pnpm dev") };
    if (kind === "setup") edit.setup.push(step);
    else edit.services.push({ ...step, url: field("url", "http://localhost:3000/"), ports: field("ports", "4000, 8025") });
  }

  /** Write a list (null removes it): the engine checks it by the host's schema first, the host again. */
  writeLaunch(host: string, repository: string, launch: LaunchList | null, cx: Context) {
    const state = this.launchState(host, repository);
    if (state.busy) return;
    state.busy = true;
    state.note = "";
    state.warn = false;
    cx.notify();
    cx.spawn(async (cx) => {
      const reply = await call("launch.write", { host, repository, launch });
      state.busy = false;
      state.removing = false;
      const editing = this.launchEdit?.host === host && this.launchEdit.repository === repository;
      if ("data" in reply) {
        state.list = reply.data.launch;
        state.read = true;
        if (editing) this.launchEdit = null;
        if (reply.data.launch !== null) this.readLaunch(host, repository, cx);
        state.note = reply.data.launch === null ? "Liste supprimée : Voir reste grisé tant qu’il n’y en a pas." : "Liste enregistrée sur l’hôte : Voir la lance, pour toute l’équipe.";
      } else if (gestureOutcome(reply) === "unknown") {
        state.warn = true;
        state.note = "Forge n’a pas confirmé l’écriture : la console relit la liste.";
        this.readLaunch(host, repository, cx);
      } else if (editing && launch !== null) this.launchEdit!.error = reply.error.message;
      else { state.warn = true; state.note = reply.error.message; }
      cx.notify();
    });
  }

  // ---- the preview's variables of a repository ----
  readEnv(host: string | undefined, repository: string, cx: Spawner) {
    if (!host) return;
    const state = this.envState(host, repository);
    if (state.loading || state.busy) return;
    state.loading = true;
    cx.spawn(async (cx) => {
      const reply = await call("preview-env.read", { host, repository });
      state.loading = false;
      if ("data" in reply) { state.env = reply.data.env; state.ignored = reply.data.ignored; state.read = true; state.error = ""; }
      else if (!state.read) state.error = reply.error.message;
      cx.notify();
    });
  }

  envRow(row: Partial<EnvRow> = {}): EnvRowInputs {
    return { name: InputState.new({ placeholder: "API_URL", value: row.name ?? "" }), value: InputState.new({ placeholder: "valeur", value: row.value ?? "" }) };
  }

  envFile(file: { path?: string; vars?: EnvRow[] } = {}): EnvFileInputs {
    return { path: InputState.new({ placeholder: "apps/api/.env", value: file.path ?? "" }), vars: (file.vars ?? []).map((row) => this.envRow(row)), paste: TextareaState.new({ placeholder: "Collez ici le contenu d’un .env", rows: 3 }) };
  }

  /** The fields of the variables shown, filled with them; made here, in the click's handler. */
  editEnv(host: string, repository: string, env: PreviewEnv | null, cx: Context) {
    const form = formOfEnv(env);
    this.envEdit = { host, repository, files: form.files.map((file) => this.envFile(file)), vars: form.vars.map((row) => this.envRow(row)), paste: TextareaState.new({ placeholder: "Collez ici le contenu d’un .env", rows: 3 }), error: "" };
    const state = this.envState(host, repository);
    state.removing = false;
    state.note = "";
    cx.notify();
  }

  /** What the fields say now. */
  envFormOf(edit: EnvEdit): EnvForm {
    const rows = (list: EnvRowInputs[]) => list.map((row) => ({ name: row.name.value(), value: row.value.value() }));
    return { files: edit.files.map((file) => ({ path: file.path.value(), vars: rows(file.vars) })), vars: rows(edit.vars) };
  }

  /** A block of the draft: a file (by its place in the list) or the variables with no file (null). */
  envBlock(file: number | null): { vars: EnvRowInputs[]; paste: TextareaState } | undefined {
    const edit = this.envEdit;
    return !edit ? undefined : file === null ? edit : edit.files[file];
  }

  addEnvVar(file: number | null) {
    this.envBlock(file)?.vars.push(this.envRow());
  }

  removeEnvVar(file: number | null, index: number) {
    this.envBlock(file)?.vars.splice(index, 1);
  }

  addEnvFile() {
    this.envEdit?.files.push(this.envFile({ vars: [{ name: "", value: "" }] }));
  }

  removeEnvFile(index: number) {
    this.envEdit?.files.splice(index, 1);
  }

  /** The pasted `.env` fills the block's lines at once: its names replace the ones already there, the others are added. */
  pasteEnv(file: number | null) {
    const edit = this.envEdit, block = this.envBlock(file);
    if (!edit || !block) return;
    const text = block.paste.value();
    const { vars, skipped } = parseDotenv(text);
    const rows = mergeVars(block.vars.map((row) => ({ name: row.name.value(), value: row.value.value() })), vars);
    block.vars.splice(0, block.vars.length, ...rows.map((row) => this.envRow(row)));
    block.paste.set_value("");
    edit.error = skipped > 0 ? `${skipped === 1 ? "Une ligne" : `${skipped} lignes`} du collage ne sont pas des variables (NOM=valeur) : ${skipped === 1 ? "elle est laissée" : "elles sont laissées"} de côté.` : "";
  }

  /** Write the variables (null removes them): the engine checks them by the host's schema first, the host again. */
  writeEnv(host: string, repository: string, env: PreviewEnv | null, cx: Context) {
    const state = this.envState(host, repository);
    if (state.busy) return;
    state.busy = true;
    state.note = "";
    state.warn = false;
    cx.notify();
    cx.spawn(async (cx) => {
      const reply = await call("preview-env.write", { host, repository, env });
      state.busy = false;
      state.removing = false;
      const editing = this.envEdit?.host === host && this.envEdit.repository === repository;
      if ("data" in reply) {
        state.env = reply.data.env;
        state.ignored = reply.data.ignored;
        state.read = true;
        if (editing) this.envEdit = null;
        state.note = reply.data.env === null ? "Variables supprimées." : "Variables enregistrées sur l’hôte : la prochaine prévisualisation les écrit dans sa copie du dépôt.";
      } else if (gestureOutcome(reply) === "unknown") {
        state.warn = true;
        state.note = "Forge n’a pas confirmé l’écriture : la console relit les variables.";
        this.readEnv(host, repository, cx);
      } else if (editing && env !== null) this.envEdit!.error = reply.error.message;
      else { state.warn = true; state.note = reply.error.message; }
      cx.notify();
    });
  }

  /** A labelled text field of a settings form, a fixed width or the rest of the line. */
  settingsField(label: string, input: InputState, width?: number): NativeElement {
    return v_flex().gap(3).min_w_0()
      .when(width === undefined, (el) => el.flex_1()).when(width !== undefined, (el) => el.flex_none().w(width!))
      .child(div().text_size(11.5).text_color("#9AA2AD").child(label))
      .child(div().px(8).py(5).rounded(7).border_1().border_color("#3A4049").bg("#0C0E12").text_size(13).child(Input.new(input)));
  }

  /** The × that takes a line off a settings form. */
  settingsRemove(id: string, act: () => void, top = 18): NativeElement {
    return h_flex().id(id).flex_none().mt(top).w(26).h(26).items_center().justify_center().rounded(6).text_size(14).text_color("#9AA2AD")
      .cursor_pointer().hover((style) => style.bg("#262A33").text_color("#ffffff")).tooltip("Retirer cette ligne")
      .on_click((_event, cx) => { act(); cx.notify(); }).child("×");
  }

  /** What is said where the variables are typed and shown: test values only, written by agents' code to read. */
  envWarning(): NativeElement {
    return div().id("env-warning").px(12).py(8).rounded(8).bg("#2B2414").text_size(12.5).text_color("#F1C25B")
      .child("Des valeurs de test seulement. Le code écrit par les agents tourne dans la prévisualisation et lit ces fichiers : jamais une clé de production ni un secret réel (forge ne peut pas le vérifier). Ce code peut les envoyer dehors quand la sortie réseau est ouverte : le seul garde-fou est cet avertissement. Les valeurs s’affichent ici telles que l’hôte les garde.");
  }

  /** The variables of the repository: as the host keeps them, or the fields being edited. */
  envCards(host: string, repository: string): NativeElement[] {
    const state = this.envBy.get(this.previewKey(host, repository));
    const out: NativeElement[] = [];
    if (state?.note) out.push(div().px(14).py(10).rounded(10).bg(state.warn ? "#2B2414" : "#1A1F2A").text_size(13).text_color(state.warn ? "#F1C25B" : "#C0C6CF").child(state.note));
    const card = v_flex().id("settings-env").w_full().gap(12).p(18).rounded(12).border_1().border_color("#262A33").bg("#161920")
      .child(v_flex().gap(2)
        .child(div().text_size(15).font_semibold().text_color("#F4F6F8").child(`Variables d’environnement · ${repository}`))
        .child(div().text_size(12.5).text_color("#9AA2AD").child("Des fichiers que l’hôte écrit dans la copie du dépôt de la prévisualisation, avant les étapes ; des variables sans fichier, données à toutes les étapes et à tous les services. Une valeur peut citer ${FORGE_PREVIEW_URL_4000} (le port du service), remplacée au lancement ; rien d’autre n’est interprété.")));
    const edit = this.envEdit?.host === host && this.envEdit.repository === repository ? this.envEdit : null;
    if (edit) out.push(card.children(this.envEditor(host, repository, edit)));
    else if (!state?.read) out.push(card.child(div().text_size(13).text_color(state?.error ? "#F1C25B" : "#9AA2AD").child(state?.error || "Chargement…")));
    else out.push(card.children(this.envShown(host, repository, state)));
    return out;
  }

  /** The variables as the host keeps them, values shown, a place git does not ignore warned, and what can be done with them. */
  envShown(host: string, repository: string, state: EnvState): NativeElement[] {
    const idle = !state.busy;
    const env = state.env;
    const out: NativeElement[] = [this.envWarning()];
    const empty = env === null || (env.files.length === 0 && env.vars.length === 0);
    if (empty) {
      out.push(div().text_size(13).text_color("#C0C6CF").child("Aucune variable pour ce dépôt."));
      out.push(h_flex().child(this.settingsButton("env-write", "Ajouter des variables", idle ? (cx) => this.editEnv(host, repository, null, cx) : undefined, true)));
      return out;
    }
    const line = (id: string, name: string, value: string) => h_flex().id(id).w_full().gap(12).items_center().px(12).py(6).rounded(8).bg("#1B1F27")
      .child(div().flex_none().w(220).truncate().font_family("JetBrains Mono").text_size(12.5).font_semibold().text_color("#F4F6F8").child(name))
      .child(div().flex_1().min_w_0().truncate().font_family("JetBrains Mono").text_size(12.5).text_color("#C0C6CF").child(value));
    for (const [index, file] of env.files.entries()) {
      out.push(div().pt(4).font_family("JetBrains Mono").text_size(12).font_semibold().text_color("#9AA2AD").child(`FICHIER · ${file.path}`));
      if (state.ignored[file.path] === false) {
        out.push(div().id(`env-file-${index}-unignored`).px(12).py(8).rounded(8).bg("#2B2414").text_size(12.5).text_color("#F1C25B")
          .child(`Git n’ignore pas cet emplacement : le fichier pourrait entrer dans ce que git suit. Ajoutez la ligne « ${file.path} » au .gitignore du dépôt, par un ticket (forge ne le fait pas). Chaque lancement le redit.`));
      }
      out.push(file.vars.length ? v_flex().gap(4).children(file.vars.map((v, at) => line(`env-file-${index}-var-${at}`, v.name, v.value))) : div().text_size(13).text_color("#9AA2AD").child("Aucune variable."));
    }
    if (env.vars.length > 0) {
      out.push(div().pt(4).text_size(12).font_semibold().text_color("#9AA2AD").child("SANS FICHIER · toutes les étapes et tous les services"));
      out.push(v_flex().gap(4).children(env.vars.map((v, at) => line(`env-free-var-${at}`, v.name, v.value))));
    }
    const actions = h_flex().gap(8).pt(4).items_center().child(this.settingsButton("env-edit", "Modifier", idle ? (cx) => this.editEnv(host, repository, env, cx) : undefined, true));
    if (!state.removing) actions.child(this.settingsButton("env-remove", "Supprimer les variables", idle ? (cx) => { state.removing = true; state.note = ""; cx.notify(); } : undefined));
    else {
      actions.child(div().text_size(13).text_color("#F1C25B").child("Supprimer toutes les variables de ce dépôt ?"))
        .child(this.settingsButton("env-remove-yes", "Supprimer", idle ? (cx) => this.writeEnv(host, repository, null, cx) : undefined))
        .child(this.settingsButton("env-remove-no", "Annuler", idle ? (cx) => { state.removing = false; cx.notify(); } : undefined));
    }
    out.push(actions);
    return out;
  }

  /** The lines of a block of variables: a name and a value each, its ×, the line to add and the box to paste a `.env` into. */
  envBlockEditor(id: string, file: number | null, rows: EnvRowInputs[], paste: TextareaState): NativeElement {
    return v_flex().gap(8)
      .children(rows.map((row, index) => h_flex().id(`${id}-var-${index}`).w_full().gap(8).items_start()
        .child(this.settingsField("Nom", row.name, 220)).child(this.settingsField("Valeur", row.value))
        .child(this.settingsRemove(`${id}-var-${index}-remove`, () => this.removeEnvVar(file, index)))))
      .child(h_flex().child(this.settingsButton(`${id}-add`, "+ Ajouter une variable", (cx) => { this.addEnvVar(file); cx.notify(); })))
      .child(v_flex().gap(6).child(div().text_size(11.5).text_color("#9AA2AD").child("Ou collez le contenu d’un .env : ses lignes remplissent les variables ci-dessus (un nom déjà là prend la valeur collée)."))
        .child(div().px(8).py(5).rounded(7).border_1().border_color("#3A4049").bg("#0C0E12").text_size(13).child(Textarea.new(paste)))
        .child(h_flex().child(this.settingsButton(`${id}-paste-go`, "Remplir les lignes", (cx) => { this.pasteEnv(file); cx.notify(); }))));
  }

  /** The fields of the variables: a block per file, one for the variables with no file, and what is missing said at the first fault. */
  envEditor(host: string, repository: string, edit: EnvEdit): NativeElement[] {
    const busy = this.envState(host, repository).busy;
    const out: NativeElement[] = [this.envWarning()];
    for (const [index, file] of edit.files.entries()) {
      out.push(v_flex().id(`env-edit-file-${index}`).w_full().gap(8).p(10).rounded(8).bg("#1B1F27")
        .child(h_flex().w_full().gap(8).items_start().child(this.settingsField("Fichier, dans le dépôt", file.path))
          .child(this.settingsRemove(`env-edit-file-${index}-remove`, () => this.removeEnvFile(index))))
        .child(this.envBlockEditor(`env-edit-file-${index}`, index, file.vars, file.paste)));
    }
    out.push(h_flex().child(this.settingsButton("env-add-file", "+ Ajouter un fichier", (cx) => { this.addEnvFile(); cx.notify(); })));
    out.push(div().pt(4).text_size(12).font_semibold().text_color("#9AA2AD").child("SANS FICHIER · toutes les étapes et tous les services du dépôt"));
    out.push(v_flex().id("env-edit-free").w_full().gap(8).p(10).rounded(8).bg("#1B1F27").child(this.envBlockEditor("env-edit-free", null, edit.vars, edit.paste)));
    out.push(div().text_size(12).text_color("#9AA2AD").child("L’emplacement d’un fichier est relatif à la racine du dépôt (apps/api/.env) : sans « .. », sans « .git ». Un fichier du dépôt au même emplacement est remplacé par celui-ci, et le terminal de la prévisualisation le dit. Le fichier doit être ignoré par git."));
    if (edit.error) out.push(div().id("env-error").px(12).py(8).rounded(8).bg("#2B2414").text_size(13).text_color("#F1C25B").child(edit.error));
    const save = (cx: Context) => {
      const parsed = envOfForm(this.envFormOf(edit));
      if ("error" in parsed) { edit.error = parsed.error; return void cx.notify(); }
      edit.error = "";
      this.writeEnv(host, repository, parsed.env, cx);
    };
    out.push(h_flex().gap(8).pt(4)
      .child(this.settingsButton("env-save", busy ? "Enregistrement…" : "Enregistrer", busy ? undefined : save, true))
      .child(this.settingsButton("env-cancel", "Annuler", busy ? undefined : (cx) => { this.envEdit = null; cx.notify(); })));
    return out;
  }

  settingsButton(id: string, label: string, act?: (cx: Context) => void, primary = false): NativeElement {
    const el = h_flex().id(id).flex_none().h(32).px(14).items_center().rounded(8).border_1().border_color(primary ? "#6B6CF5" : "#262A33").bg(primary ? "#2A2B5E" : "#20242D")
      .text_size(13).font_semibold().text_color(act ? (primary ? "#F4F6F8" : "#C0C6CF") : "#6F7883").child(label);
    return act ? el.cursor_pointer().hover((style) => style.text_color("#ffffff")).on_click((_event, cx) => act(cx)) : el.opacity(0.6);
  }

  /**
   * The project's settings, kept on its host so every machine of the team reads them: two tabs, the preview's launch
   * list and the agents' models. With several projects, the project is chosen at the top, for both tabs.
   */
  settingsPage(): NativeElement[] {
    const host = this.settingsOn();
    const name = this.projectName(host) || host || "";
    const header = this.header("settings", "Paramètres", h_flex().child(div().child(`${name ? `${name} · ` : ""}les réglages du projet, gardés sur son hôte`)));
    const projects = this.servers();
    const picker = projects.length > 1 ? [h_flex().flex_wrap().gap(8).children(projects.map((project) => {
      const on = project.host === host;
      return h_flex().id(`settings-project-${project.host}`).flex_none().h(30).px(12).items_center().rounded(8).border_1()
        .border_color(on ? "#6B6CF5" : "#262A33").bg(on ? "#2A2B5E" : "#20242D").text_size(13).text_color(on ? "#F4F6F8" : "#C0C6CF")
        .when(!on, (el) => el.cursor_pointer().on_click((_event, cx) => {
          this.settingsHost = project.host;
          this.agentsOpen = null;
          this.refresh(cx);
          cx.notify();
        }))
        .child(project.name || project.host);
    }))] : [];
    const tabs = h_flex().id("settings-tabs").w_full().gap(4).border_b_1().border_color("#262A33").children(([["preview", "Prévisualisation"], ["models", "Modèles"]] as const).map(([tab, label]) => {
      const on = this.settingsTab === tab;
      return v_flex().id(`settings-tab-${tab}`).flex_none().px(14).pt(6).cursor_pointer()
        .child(div().pb(8).text_size(14).font_semibold().text_color(on ? "#F4F6F8" : "#9AA2AD").child(label))
        .child(div().h(2).w_full().bg(on ? "#6B6CF5" : CLEAR))
        .when(!on, (el) => el.hover((style) => style.text_color("#ffffff")).on_click((_event, cx) => {
          this.settingsTab = tab;
          this.agentsOpen = null;
          this.refresh(cx);
          cx.notify();
        }));
    }));
    if (!host) return [header, this.note("Choisissez un projet.")];
    const content = this.settingsTab === "models" ? this.modelsTab(host) : this.previewTab(host);
    return [header, ...picker, tabs, v_flex().id("settings-page").flex_1().min_h_0().gap(14).overflow_y_scrollbar().children(content)];
  }

  /** The Prévisualisation tab: for a repository of the project, its launch list and its variables, which every machine of the team reads. */
  previewTab(host: string): NativeElement[] {
    const out: NativeElement[] = [];
    const repositories = this.repositoriesOf(host);
    const repository = this.previewRepository(host);
    if (repositories === undefined || repository === undefined) {
      const said = this.previewError.get(host) || (repositories !== undefined ? "Le projet n’a aucun dépôt à prévisualiser." : "Chargement…");
      return [v_flex().id("settings-preview").w_full().gap(12).p(18).rounded(12).border_1().border_color("#262A33").bg("#161920")
        .child(div().text_size(13).text_color(this.previewError.has(host) ? "#F1C25B" : "#9AA2AD").child(said))];
    }
    // A repository at a time: each has its own list and its own variables; a ticket runs the list of its repository.
    if (repositories.length > 1) {
      out.push(h_flex().id("preview-repositories").flex_wrap().gap(8).children(repositories.map((name) => {
        const on = name === repository;
        return h_flex().id(`preview-repo-${name}`).flex_none().h(30).px(12).items_center().rounded(8).border_1()
          .border_color(on ? "#6B6CF5" : "#262A33").bg(on ? "#2A2B5E" : "#20242D").text_size(13).text_color(on ? "#F4F6F8" : "#C0C6CF")
          .when(!on, (el) => el.cursor_pointer().on_click((_event, cx) => { this.choosePreviewRepository(host, name, cx); cx.notify(); }))
          .child(name);
      })));
    }
    const state = this.launchBy.get(this.previewKey(host, repository));
    if (state?.note) {
      out.push(div().px(14).py(10).rounded(10).bg(state.warn ? "#2B2414" : "#1A1F2A").text_size(13).text_color(state.warn ? "#F1C25B" : "#C0C6CF").child(state.note));
    }
    const card = v_flex().id("settings-preview").w_full().gap(12).p(18).rounded(12).border_1().border_color("#262A33").bg("#161920")
      .child(v_flex().gap(2)
        .child(div().text_size(15).font_semibold().text_color("#F4F6F8").child(`Ce que lance la prévisualisation · ${repository}`))
        .child(div().text_size(12.5).text_color("#9AA2AD").child("Ce que Voir lance dans le container d’aperçu de l’hôte pour un ticket de ce dépôt : des étapes de préparation, l’une après l’autre, puis des services, ensemble. La liste est gardée sur l’hôte : chaque poste de l’équipe la lit.")));
    const edit = this.launchEdit?.host === host && this.launchEdit.repository === repository ? this.launchEdit : null;
    if (edit) out.push(card.children(this.launchEditor(host, repository, edit)));
    else if (!state?.read) out.push(card.child(div().text_size(13).text_color(state?.error ? "#F1C25B" : "#9AA2AD").child(state?.error || "Chargement…")));
    else out.push(card.children(this.launchShown(host, repository, state)));
    out.push(...this.envCards(host, repository));
    return out;
  }

  /** The list as the host keeps it, and what can be done with it. */
  launchShown(host: string, repository: string, state: LaunchState): NativeElement[] {
    const idle = !state.busy;
    const list = state.list;
    if (list === null) {
      return [div().text_size(13).text_color("#C0C6CF").child("Aucune liste de lancement pour ce dépôt : Voir reste grisé sur ses tickets."),
        h_flex().child(this.settingsButton("launch-write", "Écrire la liste", idle ? (cx) => this.editLaunch(host, repository, null, cx) : undefined, true))];
    }
    const row = (id: string, label: string, run: string, more: string[]) => h_flex().id(id).w_full().gap(12).items_center().px(12).py(8).rounded(8).bg("#1B1F27")
      .child(div().flex_none().w(150).truncate().text_size(13).font_semibold().text_color("#F4F6F8").child(label))
      .child(v_flex().flex_1().min_w_0()
        .child(div().truncate().font_family("JetBrains Mono").text_size(12.5).text_color("#C0C6CF").child(run))
        .when(more.length > 0, (el) => el.child(div().truncate().text_size(12).text_color("#9AA2AD").child(more.join(" · ")))));
    const out: NativeElement[] = [];
    out.push(div().text_size(12).font_semibold().text_color("#9AA2AD").child("PRÉPARATION"));
    out.push(list.setup.length ? v_flex().gap(4).children(list.setup.map((step, index) => row(`launch-step-${index}`, step.name, step.run, step.dir ? [`dossier ${step.dir}`] : [])))
      : div().text_size(13).text_color("#9AA2AD").child("Aucune étape."));
    out.push(div().pt(4).text_size(12).font_semibold().text_color("#9AA2AD").child("SERVICES"));
    out.push(v_flex().gap(4).children(list.services.map((service, index) => row(`launch-service-${index}`, service.name, service.run, [
      ...(service.dir ? [`dossier ${service.dir}`] : []), ...(service.url ? [service.url] : []), ...(service.ports?.length ? [`ports ${service.ports.join(", ")}`] : []),
      ...(!service.url && !service.ports?.length ? ["reste dans le container"] : []),
    ]))));
    const actions = h_flex().gap(8).pt(4).items_center().child(this.settingsButton("launch-edit", "Modifier", idle ? (cx) => this.editLaunch(host, repository, list, cx) : undefined, true));
    // Removing asks first: the click shows the question, Supprimer removes, Annuler leaves the list as it is.
    if (!state.removing) actions.child(this.settingsButton("launch-remove", "Supprimer la liste", idle ? (cx) => { state.removing = true; state.note = ""; cx.notify(); } : undefined));
    else {
      actions.child(div().text_size(13).text_color("#F1C25B").child("Supprimer la liste ? Voir sera grisé."))
        .child(this.settingsButton("launch-remove-yes", "Supprimer", idle ? (cx) => this.writeLaunch(host, repository, null, cx) : undefined))
        .child(this.settingsButton("launch-remove-no", "Annuler", idle ? (cx) => { state.removing = false; cx.notify(); } : undefined));
    }
    out.push(actions);
    return out;
  }

  /** The fields of the list: a line per step and per service, each with its own ×, and the lines to add. */
  launchEditor(host: string, repository: string, edit: LaunchEdit): NativeElement[] {
    const busy = this.launchState(host, repository).busy;
    const field = (label: string, input: InputState, width?: number) => this.settingsField(label, input, width);
    const remove = (id: string, act: () => void) => this.settingsRemove(id, act);
    const out: NativeElement[] = [];
    out.push(div().text_size(12).font_semibold().text_color("#9AA2AD").child("PRÉPARATION · l’une après l’autre, chacune jusqu’au bout"));
    out.push(v_flex().gap(8).children(edit.setup.map((step, index) => h_flex().id(`launch-edit-step-${index}`).w_full().gap(8).items_start()
      .child(field("Nom", step.name, 150)).child(field("Dossier", step.dir, 130)).child(field("Commande", step.run))
      .child(remove(`launch-edit-step-${index}-remove`, () => edit.setup.splice(index, 1))))));
    out.push(h_flex().child(this.settingsButton("launch-add-step", "+ Ajouter une étape", (cx) => { this.addLaunchRow("setup"); cx.notify(); })));
    out.push(div().pt(4).text_size(12).font_semibold().text_color("#9AA2AD").child("SERVICES · ensemble, jusqu’à la fin de l’aperçu"));
    out.push(v_flex().gap(10).children(edit.services.map((service, index) => v_flex().id(`launch-edit-service-${index}`).w_full().gap(6).p(10).rounded(8).bg("#1B1F27")
      .child(h_flex().w_full().gap(8).items_start().child(field("Nom", service.name, 150)).child(field("Dossier", service.dir, 130)).child(field("Commande", service.run))
        .child(remove(`launch-edit-service-${index}-remove`, () => edit.services.splice(index, 1))))
      .child(h_flex().w_full().gap(8).pr(34).child(field("Adresse de sa page", service.url)).child(field("Autres ports", service.ports, 190))))));
    out.push(h_flex().child(this.settingsButton("launch-add-service", "+ Ajouter un service", (cx) => { this.addLaunchRow("services"); cx.notify(); })));
    out.push(div().text_size(12).text_color("#9AA2AD").child("Un dossier est relatif au dépôt (vide : sa racine). L’adresse est celle du service dans le container, avec son port (http://localhost:3000/) ; les autres ports sont relayés sans page (une API, Mailpit). Sans l’une ni les autres, le service reste dans le container. Huit ports au plus, de 1024 à 65535."));
    if (edit.error) out.push(div().px(12).py(8).rounded(8).bg("#2B2414").text_size(13).text_color("#F1C25B").child(edit.error));
    const save = (cx: Context) => {
      const values = <K extends string>(row: Record<K, InputState>) => Object.fromEntries(Object.entries(row).map(([k, v]) => [k, (v as InputState).value()])) as Record<K, string>;
      const parsed = launchOfForm({ setup: edit.setup.map(values), services: edit.services.map(values) });
      if ("error" in parsed) { edit.error = parsed.error; return void cx.notify(); }
      edit.error = "";
      this.writeLaunch(host, repository, parsed.launch, cx);
    };
    out.push(h_flex().gap(8).pt(4)
      .child(this.settingsButton("launch-save", busy ? "Enregistrement…" : "Enregistrer", busy ? undefined : save, true))
      .child(this.settingsButton("launch-cancel", "Annuler", busy ? undefined : (cx) => { this.launchEdit = null; cx.notify(); })));
    return out;
  }

  developmentPage(): NativeElement[] {
    const { lists, up, pending } = this.chosenLists();
    const list = projectList(lists, "missions", up);
    const missions = list.rows;
    return [
      this.header("devs", "Development", h_flex().child(pageLine(this.listName(), [countLine(pending?.missions ? null : missions, list.error, "mission en cours", "missions en cours")]))),
      this.list("missions", "", missions?.map((mission) =>
        this.row(`mission-${mission.host ?? ""}-${mission.issueKey}`, mission.issueKey, mission.title, this.rowSide(mission.host, stageName(mission.stage)), mission.host)), list.error, "Aucune mission", undefined, list.problems, pending?.missions),
    ];
  }

  // ---- the page of a mission: its frame ------------------------------------
  /** The stage a page belongs to. */
  stageOf(tab: Tab): Stage {
    return tab === "develop" ? "develop" : tab === "test" ? "test" : tab === "validate" ? "validate" : "prepare";
  }

  /**
   * The four stages of the mission: the one on screen is lit, and each stage the mission has reached opens its page.
   * `tab`: the page on screen; none before the mission exists.
   */
  stages(key: string, current: Stage, tab?: Tab): NativeElement {
    const name = this.projectName(this.requestedHost);
    const parts: NativeElement[] = [div().child(name ? `${name} · ${key}` : key)];
    const reached = STAGES.findIndex(([stage]) => stage === current);
    const shown = tab ? this.stageOf(tab) : current;
    STAGES.forEach(([stage, label], index) => {
      if (index > 0) parts.push(div().text_color("#6F7883").child("›"));
      const on = stage === shown;
      const part = h_flex().id(`stage-${stage}`).items_center().gap(5)
        .child(div().w(7).h(7).rounded_full().bg(on ? "#6B6CF5" : index <= reached ? "#4DD4AE" : "#6F7883"))
        .child(on ? div().font_semibold().text_color("#ffffff").child(label) : div().child(label));
      // The development page needs the launched plan; the others only need the stage reached.
      const open = tab !== undefined && !on && stageOpens(stage, current, this.detail);
      parts.push(open ? part.cursor_pointer().hover((style) => style.text_color("#ffffff")).on_click((_event, cx) => {
        this.tab = stage === "prepare" ? TABS[Math.min(this.reached(true), 3)]! : stage;
        this.choices++;
        this.ticket = "";
        this.clear();
        cx.notify();
      }) : part);
    });
    return h_flex().items_center().gap(10).children(parts);
  }

  /** The step the mission has reached: 0 the request, 1 the questions, 2 the spec, 3 the plan, 4 the development. */
  reached(created: boolean): number {
    const detail = this.detail;
    // A ticket prepared on a screen: the step its phase is at (questions, then spec, then split).
    if (created && detail?.preparing) return { questions: 1, spec: 2, plan: 3 }[detail.preparing];
    return !created ? 0 : detail?.plan?.launched ? 4 : detail?.plan || detail?.spec?.validated ? 3 : detail?.spec || detail?.pilotBusy === "spec" ? 2 : 1;
  }

  /** The four steps of the preparation. A step that was reached opens its page. */
  steps(created: boolean, tab?: Tab): NativeElement {
    const current = this.reached(created);
    const shown = created && tab ? TABS.indexOf(tab) : current; // -1 on the Test and Validation pages: no step is lit
    const questions = this.detail?.questions ?? [];
    const answers = questions.filter((question) => question.answer !== undefined).length;
    const spec = this.detail?.spec;
    const plan = this.detail?.plan;
    const asking = this.detail?.development?.requests.filter((request) => request.answer === undefined).length ?? 0;
    const smalls = [
      created ? "validée" : "",
      !questions.length ? "" : current > 1 ? (answers === 1 ? "1 réponse" : `${answers} réponses`) : `${answers} sur ${questions.length}`,
      !spec ? "" : spec.validated ? `validée · v${spec.version}` : "à relire",
      current < 3 ? "" : !plan?.tickets.length ? "en cours" : subtasks(plan.tickets.length),
      !asking ? "" : asking === 1 ? "1 demande" : `${asking} demandes`,
    ];
    const parts: NativeElement[] = [];
    STEPS.slice(0, plan?.launched ? 5 : 4).forEach((name, index) => {
      if (index > 0) parts.push(div().text_size(13).text_color("#4A515B").child("›"));
      const on = index === shown;
      const done = !on && index < current || (index === 3 && plan?.launched === true);
      const small = smalls[index];
      const pill = h_flex().id(`step-${index}`).h(30).items_center().gap(8).pl(5).pr(13).rounded(15).border_1()
        .border_color(on ? "#6B6CF5" : "#262A33").bg(on ? "#2A2B5E" : CLEAR).text_size(13.5).text_color(on ? "#ffffff" : done ? "#C0C6CF" : "#9AA2AD")
        .child(h_flex().w(20).h(20).rounded_full().items_center().justify_center().text_size(11).font_semibold()
          .bg(done ? "#10271F" : on ? "#6B6CF5" : "#2C3139").text_color(done ? "#4DD4AE" : on ? "#0F1115" : "#C0C6CF").child(done ? "✓" : String(index + 1)))
        .child(name)
        .when(small, (el) => el.child(div().text_size(12.5).text_color(on ? "#B7B8FF" : "#6F7883").child(small!)));
      parts.push(created && index <= current ? pill.cursor_pointer().on_click((_event, cx) => {
        if (index === shown) return;
        this.tab = TABS[index]!;
        this.choices++;
        this.clear(); // a draft belongs to its step
        cx.notify();
      }) : pill);
    });
    return h_flex().h(30).flex_none().items_center().gap(8).children(parts);
  }

  // One block, one button (mockup README, "Le composeur"): the button validates
  // while the field is empty and sends what is written once it is not.
  /** `field` is null for a composer that only says where things stand. */
  composer(field: Field | null, hint: string, label: string, validate: ((cx: Context) => void) | null,
    sendHint = "", send: ((text: string, cx: Context) => void) | null = null): NativeElement {
    const input = field ? this.inputs[field] : undefined;
    const text = send ? input?.value().trim() ?? "" : "";
    const role = this.busy() ? "off" : text ? "send" : validate ? "validate" : "off";
    const button = h_flex().id("validate").flex_none().h(40).px(18).items_center().rounded(10).border_1().text_size(14.5).font_semibold()
      .border_color(role === "off" ? "#262A33" : role === "send" ? "#6B6CF5" : "#4DD4AE")
      .bg(role === "off" ? "#2C3139" : role === "send" ? "#6B6CF5" : "#224C43").text_color(role === "off" ? "#9AA2AD" : "#ffffff")
      .when(role !== "off", (el) => el.cursor_pointer().on_click((_event, cx) => (role === "send" ? send!(text, cx) : validate!(cx))))
      .child(role === "send" ? "Envoyer à Pilot  ↑" : label);
    return div().flex_none().px(36).pt(18).pb(22).border_t_1().border_color("#262A33")
      .child(v_flex().rounded(14).border_1().border_color(text ? "#6B6CF5" : "#3A4049").bg("#0C0E12").overflow_hidden()
        .child(div().min_h(66).px(18).pt(16).pb(18).text_size(15).text_color("#EAEDF1")
          // No field while a gesture is on its way: nothing can be written that the answer would erase.
          .child(input && send && !this.busy() ? this.fieldElement(input) : div().text_color("#6F7883").child(field ? FIELDS[field] : "")))
        .child(h_flex().items_center().gap(12).pl(18).pr(10).py(10).border_t_1().border_color("#262A33").bg("#1C2029")
          .child(div().flex_1().min_w_0().truncate().text_size(13.5).text_color(this.pageNotice() ? "#F1C25B" : "#9AA2AD")
            .child(this.pageNotice() || (text ? sendHint : hint)))
          .child(button)));
  }

  /** `.cmp` with its footer only (`.cf`): where things stand, and one button or none. Nothing to write. */
  /**
   * The buttons of the human's word on a version of the spec or the split, as the host offers them now (`offers`, read
   * from ticket.read's actions): ask a change, approve. None when the host offers neither at this version.
   */
  preparedButtons(detail: MissionDetail, file: PreparedFile, version: number): NativeElement | null {
    const approve = detail.offers?.approve[file] === version;
    const change = detail.offers?.change[file] === version;
    if (!approve && !change) return null;
    const free = this.prepSending === null;
    return h_flex().flex_none().items_center().gap(8)
      .when(change, (el) => el.child(this.prepButton(`${file}-change`, "Demander un changement", false, free, (cx) => {
        this.changeOpen = this.changeOpen === file ? null : file;
        this.requestError = "";
        cx.notify();
      })))
      .when(approve, (el) => el.child(this.prepButton(`${file}-approve`, file === "spec" ? "✓  Valider la spec" : "✓  Valider le découpage", true, free,
        (cx) => this.prepare(detail, file, "approve", version, cx))));
  }

  /** The foot of the spec page on a ticket prepared on a screen: the change form when open, else the buttons. */
  preparedComposer(detail: MissionDetail, file: PreparedFile, version: number): NativeElement | null {
    const buttons = this.preparedButtons(detail, file, version);
    if (buttons === null) return null;
    if (this.changeOpen === file && detail.offers?.change[file] === version) return this.changeForm(detail, file, version);
    const approve = detail.offers?.approve[file] === version;
    return this.footer(approve ? `Version ${version} : votre accord, ou ce qui doit changer` : "La spec est validée : un changement la fait réécrire, puis la relire", buttons);
  }

  /** What must change in a version: one text, sent once; the notice of a refusal stays above it. */
  changeForm(detail: MissionDetail, file: PreparedFile, version: number): NativeElement {
    const text = this.changeText?.value().trim() ?? "";
    const free = this.prepSending === null;
    const what = file === "spec" ? "la spec" : "le découpage";
    return div().flex_none().px(36).pt(18).pb(22).border_t_1().border_color("#262A33")
      .child(div().mb(10).text_size(13.5).text_color(this.requestError ? "#F1C25B" : "#9AA2AD")
        .child(this.requestError || `Ce qui doit changer dans ${what}, version ${version} : Pilot réécrit ce qu’il faut.`))
      .child(h_flex().items_center().gap(10)
        .child(div().flex_1().min_w_0().px(12).py(8).rounded(10).border_1().border_color("#3A4049").bg("#0C0E12").text_size(14.5)
          .child(this.changeText ? Input.new(this.changeText) : div()))
        .child(this.prepButton(`${file}-change-send`, "Envoyer", true, free && text !== "", (cx) => this.prepare(detail, file, "change", version, cx)))
        .child(this.prepButton(`${file}-change-cancel`, "Annuler", false, free, (cx) => { this.changeOpen = null; this.requestError = ""; cx.notify(); })));
  }

  /**
   * « Lancer » on a ready ticket (ticket.launch, the human's gesture): the press sends, no question (a launched ticket
   * is paused or cancelled). Shared by the plan page and the Inbox: one launch at a time, whichever of the two asked.
   */
  launchControl(key: string, host: string | undefined, idPrefix: string): NativeElement {
    const mine = this.launching !== null && this.launching.key === key && this.launching.host === host ? this.launching : null;
    if (mine) return this.offButton("Lancement…");
    return this.prepButton(`${idPrefix}-launch`, "Lancer", true, this.launching === null && this.prepSending === null, (cx) => this.startTicket(key, host, cx));
  }

  /** The launch: plan.start, then the mission it gives back is shown when the ticket is still on screen. */
  startTicket(key: string, host: string | undefined, cx: Context) {
    if (this.launching !== null || this.prepSending !== null) return void cx.notify(); // one launch at a time
    this.launching = { key, host };
    this.launchError = "";
    cx.notify();
    const turn = this.opens;
    cx.spawn(async (cx) => {
      const reply = await call("plan.start", { issueKey: key, ...(host ? { host } : {}) });
      this.launching = null;
      if ("data" in reply) {
        const mission = reply.data as MissionDetail;
        if (turn === this.opens && this.page === "request" && this.requested === key && this.detail && isOnScreen(this.detail, key, host)) {
          this.staged(mission, ++this.clock);
          this.read(mission);
          this.tab = ""; // the page follows the step the ticket is at now
        }
      } else {
        this.launchError = reply.error.message;
        if (gestureOutcome(reply) === "unknown" && turn === this.opens) this.follow(cx);
      }
      this.relist(cx);
      cx.notify();
    });
  }

  /**
   * The changed plan of a launched ticket, before its approval (T-164.2): each item with its sub-task and its fate on its own
   * line, what approving does, and the button (`ticket.approve` at the version shown, the existing gesture). The words come
   * from the engine, which took them from forge's own table. When approving stops a mission or removes a sub-task, a first
   * press asks « Oui / Non » with the summary: a no sends nothing. Nothing is drawn without `planChange`.
   */
  planChangeCard(detail: MissionDetail): NativeElement[] {
    const change = detail.planChange;
    if (change === undefined) return [];
    const asking = this.planApproving !== null && this.planApproving.key === detail.issueKey && this.planApproving.host === detail.host && this.planApproving.version === change.version;
    const free = this.prepSending === null;
    const send = (cx: Context) => { this.planApproving = null; this.prepare(detail, "split", "approve", change.version, cx); };
    const control = asking
      ? h_flex().flex_none().items_center().gap(8)
        .child(div().text_size(13).text_color("#C0C6CF").child(`Approuver le plan, version ${change.version} ? ${change.summary.join(" ; ")}`))
        .child(this.prepButton("plan-change-yes", "Oui, approuver", true, free, send))
        .child(this.prepButton("plan-change-no", "Non", false, true, (cx) => { this.planApproving = null; cx.notify(); }))
      : this.prepButton("plan-change-approve", "✓  Approuver le plan changé", true, free, (cx) => {
        if (!change.confirm) return send(cx);
        this.planApproving = { key: detail.issueKey, host: detail.host, version: change.version };
        this.requestError = "";
        cx.notify();
      });
    return [v_flex().id("plan-change").flex_none().gap(6).px(22).py(14).rounded(12).border_1().border_color("#6B6CF5").bg("#1C2029")
      .child(div().text_size(12).font_semibold().text_color("#B7B8FF").child(`PLAN CHANGÉ · VERSION ${change.version} · À APPROUVER`))
      .children(change.items.map((item, index) => h_flex().id(`plan-change-item-${index + 1}`).gap(10).items_baseline()
        .child(div().flex_none().text_size(13.5).font_semibold().text_color("#EAEDF1").child(item.fate))
        .child(div().flex_1().min_w_0().truncate().text_size(13.5).text_color("#C0C6CF").child(item.title))))
      .child(div().mt(6).text_size(12).font_semibold().text_color("#9AA2AD").child("CE QUE FAIT L’APPROBATION"))
      .children(change.summary.map((line) => div().text_size(13.5).text_color("#C0C6CF").child(line)))
      .child(h_flex().mt(8).items_center().gap(12)
        .child(control)
        .when(this.requestError !== "", (el) => el.child(div().text_size(13).text_color("#F1C25B").child(this.requestError))))];
  }

  /**
   * The options ticked on a ticket in preparation (T-133): who ticked each and when, and a button to tick or untick it.
   * An approval option says what it lets through: an agent's text nobody has read. « Enchaîner » (T-134) is shown, not
   * changed from here: the protocol has no verb for it.
   */
  optionsRow(detail: MissionDetail): NativeElement | null {
    const options = detail.options;
    if (options === undefined) return null;
    const NAMES: Record<TicketOption, [string, string]> = {
      "approve-spec": ["Approuver la spec", "la spec que Pilot écrit passe sans que personne l’ait lue"],
      "approve-plan": ["Approuver le découpage", "le découpage que Pilot écrit passe sans que personne l’ait lu"],
      launch: ["Lancer", "le ticket part dès que la spec et le découpage sont approuvés"],
    };
    const free = this.prepSending === null && this.launching === null;
    return v_flex().id("ticket-options").flex_none().gap(6).px(18).py(12).rounded(12).border_1().border_color("#262A33").bg("#1C2029")
      .child(div().text_size(11).font_semibold().text_color("#8C93A6").child("OPTIONS DU TICKET"))
      .children((["approve-spec", "approve-plan", "launch"] as const).map((name) => {
        const on = options.find((one) => one.option === name);
        return h_flex().id(`option-${name}`).items_center().gap(12)
          .child(v_flex().flex_1().min_w_0()
            .child(div().text_size(14).font_semibold().text_color("#EAEDF1").child(`${on ? "✓" : "○"}  ${NAMES[name][0]}`))
            .child(div().text_size(12.5).text_color("#9AA2AD").truncate().child(on ? `posée par ${on.by}, ${sinceLine(on.at, Date.now())}${name === "launch" ? "" : ` · ${NAMES[name][1]}`}` : NAMES[name][1])))
          .child(this.prepButton(`option-${name}-toggle`, on ? "Décocher" : "Cocher", false, free, (cx) => this.setOption(detail, name, !on, cx)));
      }))
      .when(detail.chain !== undefined, (el) => el.child(div().id("option-chain").text_size(12.5).text_color("#9AA2AD")
        .child(`✓  Enchaîner : posée par ${detail.chain!.by}, ${sinceLine(detail.chain!.at, Date.now())} · se retire avec forge ticket ${detail.issueKey} chain off`)));
  }

  /** Ticks or unticks an option of the ticket on screen (plan.option): done, the mission it gives back is shown; refused, the engine's reason is said. */
  setOption(detail: MissionDetail, option: TicketOption, on: boolean, cx: Context) {
    const key = this.here();
    if (this.prepSending !== null || this.page !== "request" || !this.detail || !isOnScreen(this.detail, detail.issueKey, detail.host)) return void cx.notify();
    this.prepSending = key;
    this.requestError = "";
    cx.notify();
    const turn = this.opens;
    cx.spawn(async (cx) => {
      const reply = await call("plan.option", { issueKey: detail.issueKey, ...this.onHost(), option, on });
      this.prepSending = null;
      if (turn !== this.opens || this.here() !== key) return void cx.notify();
      if ("data" in reply) {
        const mission = reply.data as MissionDetail;
        this.staged(mission, ++this.clock);
        this.read(mission);
        this.relist(cx);
      } else {
        this.requestError = reply.error.message;
        if (gestureOutcome(reply) === "unknown") this.follow(cx);
      }
      cx.notify();
    });
  }

  prepButton(id: string, label: string, primary: boolean, on: boolean, click: (cx: Context) => void): NativeElement {
    const button = h_flex().id(id).flex_none().h(40).px(16).items_center().rounded(10).border_1().text_size(14.5).font_semibold()
      .border_color(on ? (primary ? "#4DD4AE" : "#6B6CF5") : "#262A33").bg(on ? (primary ? "#224C43" : "#24254F") : "#1C2029")
      .text_color(on ? "#ffffff" : "#9AA2AD").child(label);
    return on ? button.cursor_pointer().on_click((_event, cx) => click(cx)) : button;
  }

  /**
   * Sends the human's word on a version (approve, or the change typed), for the ticket on screen. Done: the mission it
   * gives back is shown, and the page follows its step. Refused: the engine's reason is said, the text stays. Not
   * known, or a newer version (`stale`): said, and the ticket is read again; nothing is sent again.
   */
  prepare(detail: MissionDetail, file: PreparedFile, mode: "approve" | "change", revision: number, cx: Context) {
    const key = this.here();
    if (this.prepSending !== null || this.page !== "request" || !this.detail || !isOnScreen(this.detail, detail.issueKey, detail.host)) return void cx.notify();
    const text = mode === "change" ? this.changeText?.value().trim() ?? "" : undefined;
    if (text === "") return void cx.notify();
    const action = preparationAction(file, mode);
    const payload = { issueKey: detail.issueKey, ...this.onHost(), revision, ...(text !== undefined ? { text } : {}) } as Payloads[typeof action];
    this.prepSending = key;
    this.requestError = "";
    cx.notify();
    const turn = this.opens;
    cx.spawn(async (cx) => {
      const reply = await call(action, payload);
      this.prepSending = null;
      if (turn !== this.opens || this.here() !== key) return void cx.notify(); // another page meanwhile: it reads its own ticket
      if ("data" in reply) {
        const mission = reply.data as MissionDetail;
        this.staged(mission, ++this.clock);
        this.read(mission);
        if (mode === "change") { this.changeText?.set_value(""); this.changeOpen = null; }
        this.tab = ""; // the page follows the step the preparation is at now
        this.relist(cx);
      } else {
        this.requestError = reply.error.message;
        if (gestureOutcome(reply) === "unknown" || reply.error.code === "stale") this.follow(cx);
      }
      cx.notify();
    });
  }

  footer(hint: string, action: NativeElement | null): NativeElement {
    return div().flex_none().px(36).pt(18).pb(22).border_t_1().border_color("#262A33")
      .child(h_flex().rounded(14).border_1().border_color("#3A4049").bg("#1C2029").overflow_hidden().items_center().gap(12).pl(18).pr(10).py(10)
        .child(div().flex_1().min_w_0().truncate().text_size(13.5).text_color(this.pageNotice() ? "#F1C25B" : "#9AA2AD").child(this.pageNotice() || hint))
        .when(action, (el) => el.child(action!)));
  }

  /** `.cbtn.off`: says what comes next, does nothing. */
  offButton(label: string): NativeElement {
    return h_flex().flex_none().h(40).px(18).items_center().rounded(10).border_1().border_color("#262A33").bg("#1C2029")
      .text_size(14.5).font_semibold().text_color("#9AA2AD").child(label);
  }

  /**
   * The button that shows Pilot's terminal in a window over the console (`terminalWindow`).
   * A mod cannot draw a live terminal in its own view. While the terminal is not known: a plain line instead.
   */
  pilotButton(detail: MissionDetail, id = "open-pilot"): NativeElement {
    const address = this.pilotTerminalOf(detail);
    const [drawnKey, drawnFor] = [this.requested, this.ticketProject()];
    if (!address) return div().flex_none().text_size(13.5).text_color("#9AA2AD").child("Terminal de Pilot pas encore disponible");
    return h_flex().id(id).flex_none().h(40).px(18).items_center().rounded(10).border_1().border_color("#4DD4AE").bg("#224C43")
      .text_size(14.5).font_semibold().text_color("#ffffff").cursor_pointer().hover((style) => style.bg("#2A5C51"))
      .on_click(() => {
        if (!this.within(detail.host) || !this.stillOn(drawnKey, drawnFor)) return; // drawn before its server left or another was chosen
        this.openPilot(address, `Pilot · ${detail.pilotTerminal?.machine ?? ""}`);
        this.leavePilot(); // never a ticket's Pilot under another project's name
      }).child("Ouvrir le terminal de Pilot");
  }

  /** The main card: what the step shows, then the composer. */
  conversation(id: string, content: NativeElement[], composer: NativeElement): NativeElement {
    return this.card().h_full().min_w_0() // long passages never push the right column out of the window
      .child(v_flex().id(id).flex_1().min_h_0().overflow_y_scrollbar().px(36).pt(30).pb(22).child(v_flex().max_w(880).children(content)))
      .child(composer);
  }

  heading(label: string, title: string, lead = ""): NativeElement[] {
    return [
      div().text_size(12).font_semibold().text_color("#B7B8FF").child(label),
      div().mt(6).text_size(26).font_semibold().text_color("#ffffff").child(title),
      ...(lead ? [div().mt(10).text_size(15.5).text_color("#C0C6CF").child(lead)] : []),
    ];
  }

  /** The right column, 440 px wide on every step. */
  column(title: string, id: string, children: NativeElement[]): NativeElement {
    return v_flex().w(440).flex_none().h_full().min_h_0().rounded(12).border_1().border_color("#3A4049").bg("#1C2029")
      .child(h_flex().h(52).flex_none().items_center().px(18).border_b_1().border_color("#262A33")
        .child(div().text_size(12).font_semibold().text_color("#B3BAC4").child(title)))
      .child(v_flex().id(id).flex_1().min_h_0().overflow_y_scrollbar().px(10).pt(16).pb(18).children(children));
  }

  label(text: string): NativeElement {
    return div().mt(20).mb(8).px(10).text_size(11.5).font_semibold().text_color("#9AA2AD").child(text);
  }

  line(badge: string, text: string, small = "", tone: Tone = "todo", on = false): NativeElement {
    const [bg, fg] = tone === "done" ? ["#10271F", "#4DD4AE"] as const : tone === "fixed" ? ["#54461F", "#F1C25B"] as const
      : tone === "pending" ? [CLEAR, "#9AA2AD"] as const : ["#2C3139", "#C0C6CF"] as const;
    const mark = h_flex().flex_none().min_w(22).h(22).px(4).rounded(6).bg(bg).items_center().justify_center().text_size(11).font_bold().text_color(fg).child(badge);
    return h_flex().items_start().gap(11).px(10).py(7).rounded(9).border_1().border_color(on ? "#6B6CF5" : CLEAR).bg(on ? "#2A2B5E" : CLEAR)
      .text_size(14).text_color("#EAEDF1")
      // `.rl .o.pd`: a dashed mark for what is still on its way.
      .when(badge, (el) => el.child(tone === "pending" ? mark.border_1().border_dashed().border_color("#4A515B") : mark))
      .child(v_flex().flex_1().min_w_0().child(text).when(small, (el) => el.child(div().mt(2).text_size(13).text_color("#9AA2AD").child(small))));
  }

  // ---- the request (mockup 02) ---------------------------------------------
  bubble(text: string, label = "VOUS"): NativeElement {
    return h_flex().mt(14).justify_end().child(v_flex().max_w(686).px(14).py(10).rounded(12).border_1().border_color("#6B6CF5").bg("#2A2B5E")
      .text_size(14.5).text_color("#EAEDF1")
      .child(div().mb(3).text_size(11.5).font_semibold().text_color("#B7B8FF").child(label)).child(text));
  }

  /**
   * The précision field of the Demande page, for the ticket on screen: a text typed for another ticket is kept for that
   * one and leaves the field; the text kept for this one comes back. Never a précision under a ticket it was not typed for.
   */
  bindPrecision() {
    const input = this.inputs.request;
    if (!input) return;
    const here = this.here();
    this.shownRequest = here;
    if (input.value().trim() && this.requestFor && this.requestFor !== here) {
      holdTyped(precisionOwner(this.requestFor), input.value());
      input.set_value("");
      this.requestFor = undefined;
    }
    if (!input.value().trim()) {
      const back = typedText(precisionOwner(here));
      if (back !== undefined) input.set_value(back);
    }
    if (input.value().trim()) this.requestFor ??= here;
  }

  requestBody(issue: IssueDetail, created: boolean): NativeElement {
    const chip = (text: string) => h_flex().h(26).px(9).items_center().rounded(6).border_1().border_color("#3A4049").text_size(12.5).text_color("#C0C6CF").child(text);
    const here = this.here(); // the ticket this drawing shows: its buttons write for it, and only while it is on screen
    const local = !this.detail?.details?.length; // the précisions kept here, not handed to Pilot: the operator may remove one
    const details = local ? detailsOf(here) : this.detail!.details;
    // What allows Valider is the ledger, never this copy's reading of the ticket alone: an arrival shows the ticket
    // handed to Pilot, an entry shows it on its way or its result unknown.
    const key = this.pageKeys().opening;
    const entry = key ? writes().writes[key] : undefined;
    const phase = writeState(writes(), key, Date.now());
    const handed = created || (key !== null && writes().arrived[key] !== undefined);
    // An opening on its way or unknown comes first, a new conversation on a ticket already handed to Pilot included:
    // never « Demande validée » beside an opening not confirmed.
    const closed = closedIssue(issue);
    const composer = phase === "sending" ? this.footer("transmission du ticket au Pilote…", this.offButton("Transmission…"))
      // Valider not confirmed: Relire and, apart, the operator's own gesture; neither is off because the entry exists.
      : phase === "unsettled" && entry ? this.footer(this.pageNotice() || openingUnknownLine(this.requested), h_flex().gap(12).items_center()
        .child(this.abandonLink(key, entry.attempt, "opening"))
        .child(h_flex().id("recheck-opening").flex_none().h(40).px(18).items_center().rounded(10).border_1().border_color("#6B6CF5")
          .text_size(14.5).font_semibold().text_color(this.inflight.has("opening") ? "#6F7883" : "#B7B8FF")
          .when(!this.inflight.has("opening"), (el) => el.cursor_pointer().on_click((_event, cx) => this.recheckOpening([[key!, entry.attempt]], cx)))
          .child(this.inflight.has("opening") ? "Relecture…" : "Relire le ticket")))
      // Done or cancelled: read, never handed to Pilot. After an opening on its way or unknown, whose ways out stay.
      // Its mention stays whatever the page's notice says (a way out just taken advises to hand the ticket again).
      : closed ? div().id("request-closed").flex_none().px(36).pt(18).pb(22).border_t_1().border_color("#262A33")
        .child(h_flex().rounded(14).border_1().border_color("#3A4049").bg("#1C2029").items_center().pl(18).pr(10).py(10)
          .child(div().flex_1().min_w_0().truncate().text_size(13.5).text_color("#9AA2AD").child("Ce ticket est clos : il ne peut plus être transmis au Pilote.")))
      : handed
      ? this.composer("request", "Pilot a votre demande · la suite est à l’étape Questions", "Demande validée", null)
      : (this.bindPrecision(), this.composer("request", "ou validez la demande · Pilot prépare ensuite ses questions", "✓  Valider la demande",
        // Drawn as Valider while the field was empty: a text typed since asks for the next drawing (« Envoyer à Pilot »).
        (cx) => (this.stillDrawn(here) && !sentText(this.inputs.request?.value() ?? "") ? this.validate(cx) : cx.notify()),
        "la précision s’ajoute à votre demande · vous validez ensuite", (_text, cx) => {
          // The précision goes to the ticket it was typed for, as it is now in the field; another ticket shown: nothing.
          const text = sentText(this.inputs.request?.value() ?? "");
          if (!text || !this.stillDrawn(here) || this.requestFor !== here) return void cx.notify();
          setDetails(here, [...detailsOf(here), text]);
          keepTyped(precisionOwner(here), "");
          this.inputs.request?.set_value("");
          this.requestFor = undefined;
          cx.notify();
        }));
    // A précision typed and never added, once its field is no longer drawn (the ticket handed to Pilot meanwhile): in sight,
    // to copy into Pilot's terminal, until the operator erases it.
    const fieldDrawn = phase === "free" && !handed && !closed;
    const typed = fieldDrawn ? "" : typedText(precisionOwner(here)) ?? "";
    return h_flex().flex_1().min_h_0().gap(14).items_stretch()
      .child(this.conversation("request", [
        div().text_size(12).font_semibold().text_color("#B7B8FF").child(`${issue.key} · LA DEMANDE`),
        div().mt(6).text_size(26).font_semibold().text_color("#ffffff").child(issue.title),
        h_flex().mt(12).gap(6).child(chip(issue.status)).when(this.projectName(issue.host) !== "", (el) => el.child(chip(this.projectName(issue.host)))),
        div().mt(12).text_size(15.5).text_color("#EAEDF1").child(TextView.markdown("description", issue.description)),
        ...details.map((detail) => this.bubble(detail)),
        ...(typed.trim() ? [v_flex().id("precision-kept").mt(14).px(12).py(10).gap(6).rounded(10).border_1().border_color("#6B5218").bg("#2A2112")
          .child(div().text_size(12).font_semibold().text_color("#F1C25B").child("VOTRE PRÉCISION, NON TRANSMISE AU PILOTE"))
          .child(TextView.markdown("precision-kept-text", fenced(typed)).selectable(true))
          .when(!closed, (el) => el.child(div().text_size(13).text_color("#C0C6CF").child("Donnez-la au Pilote dans son terminal.")))
          .child(div().id("precision-kept-drop").text_size(13).text_color("#B7B8FF").cursor_pointer().on_click((_event, cx) => {
            keepTyped(precisionOwner(here), "");
            if (this.requestFor === here) { this.inputs.request?.set_value(""); this.requestFor = undefined; }
            cx.notify();
          }).child("Effacer"))] : []),
      ], composer))
      .child(this.column("LA DEMANDE EN BREF", "brief", [
        div().px(10).text_size(20).font_semibold().text_color("#ffffff").child(issue.key),
        div().px(10).mt(6).text_size(13.5).text_color("#9AA2AD").child("L’issue telle qu’elle est dans le tracker."),
        ...(phase === "unsettled" && entry ? [this.label("OUVERTURE NON CONFIRMÉE"),
          div().px(10).text_size(13).text_color("#9AA2AD").child("Regardez la conversation du Pilote : il a pu recevoir ce ticket.")] : []),
        this.label("RANGEMENT"),
        this.line("P", `Projet · ${this.projectName(issue.host) || "—"}`, issue.host ?? ""),
        // Each précision kept here can be removed: the engine refuses an opening that carries one today.
        ...(details.length ? [this.label("VOS PRÉCISIONS"), ...details.map((detail, index) => local
          ? v_flex().child(this.line(String(index + 1), detail)).child(div().id(`precision-drop-${index}`).px(10).text_size(12.5).text_color("#B7B8FF").cursor_pointer()
            .on_click((_event, cx) => {
              const now = detailsOf(here);
              if (now[index] === detail) setDetails(here, now.filter((_one, at) => at !== index)); // only the one drawn
              cx.notify();
            }).child("Retirer"))
          : this.line(String(index + 1), detail))] : []),
        this.label("ENSUITE"),
        this.line("2", "Les questions de Pilot", "dans sa conversation, avec une réponse proposée"),
        this.line("3", "La spec", "écrite par Pilot, relue par vous"),
        this.line("4", "Le plan", "les sous-tâches, confiées aux exécuteurs"),
      ]));
  }

  // ---- Pilot's questions (mockups 08 to 13, 23, 24) -------------------------
  // ---- a conversation with an agent (mockups etats/05, 05b, 08) ------------------
  /** A proposed answer: `.sug.act` while it can be kept, `.sug.old` once the operator wrote back. */
  proposal(proposal: Proposal): NativeElement {
    const old = proposal.state === "old";
    return v_flex().mt(14).px(old ? 16 : 18).py(old ? 14 : 16).rounded(12).border_1()
      .border_color(proposal.state === "validated" ? "#1F5C49" : "#262A33").bg("#20242D")
      .child(div().mb(4).text_size(12).font_semibold().text_color(old ? "#9AA2AD" : "#4DD4AE").child(proposal.label.toUpperCase()))
      .child(old ? div().text_size(15).text_color("#B3BAC4").child(proposal.text) : div().text_size(17).font_semibold().text_color("#ffffff").child(proposal.text));
  }

  /** Under the open proposal: the button that keeps it, then where to write otherwise. */
  keep(id: string, keep: ((cx: Context) => void) | null): NativeElement {
    const on = keep !== null && !this.busy();
    const button = h_flex().id(id).flex_none().h(38).px(16).items_center().rounded(10).border_1()
      .border_color(on ? "#4DD4AE" : "#262A33").bg(on ? "#224C43" : "#1C2029").text_size(14.5).font_semibold().text_color(on ? "#ffffff" : "#9AA2AD")
      .child("✓  Valider cette réponse");
    return h_flex().items_center().gap(12).mt(14)
      .child(on ? button.cursor_pointer().hover((style) => style.bg("#2A5C51")).on_click((_event, cx) => keep!(cx)) : button)
      .child(div().text_size(13.5).text_color("#9AA2AD").child("ou écrivez autre chose en bas"));
  }

  /** What a validated proposal shows in place of its button. */
  kept(extra?: NativeElement): NativeElement {
    return h_flex().items_center().gap(12).mt(12)
      .child(div().text_size(13.5).font_semibold().text_color("#4DD4AE").child("✓ Réponse validée"))
      .when(extra, (el) => el.child(extra!));
  }

  /** A message of the agent: its round avatar and its name on the left, then what it says. */
  agentMessage(name: string, body: NativeElement[]): NativeElement {
    return h_flex().items_start().gap(12)
      .child(h_flex().flex_none().w(34).h(34).rounded_full().border_1().border_color("#6B6CF5").bg("#2A2B5E").items_center().justify_center()
        .text_size(13).font_semibold().text_color("#B7B8FF").child(name.charAt(0).toUpperCase()))
      .child(v_flex().flex_1().min_w_0().max_w(760)
        .child(div().mb(6).text_size(12.5).text_color("#9AA2AD").child(name))
        .children(body));
  }

  /**
   * A message of Pilot in the chat: the "P" avatar, "Pilote · <time>" above, then a bubble on the left in a neutral card
   * tone, its small corner bottom-left (the operator's mirrored), at most about 70 % of the card.
   */
  pilotMessage(time: string, body: NativeElement): NativeElement {
    return h_flex().items_start().gap(12)
      .child(h_flex().flex_none().w(34).h(34).rounded_full().border_1().border_color("#6B6CF5").bg("#2A2B5E").items_center().justify_center()
        .text_size(13).font_semibold().text_color("#B7B8FF").child("P"))
      .child(v_flex().flex_1().min_w_0()
        .child(div().mb(6).text_size(12.5).text_color("#9AA2AD").child(time ? `Pilote · ${time}` : "Pilote"))
        .child(h_flex().child(div().max_w("70%").px(15).py(11).rounded(16).rounded_bl(4).border_1().border_color("#262A33").bg("#20242D")
          .text_size(15.5).text_color("#EAEDF1").child(body))));
  }

  /** The app's zoom: sizes and positions of events are in window px, lengths written here are not. */
  zoom(): number {
    try { const zoom = Number(settings().zoom); return zoom > 0 ? zoom : 1; } catch { return 1; }
  }

  /** Whether the chat is at its end, by its handle when it says where it is (a scrollbar moves it too), else by the wheel's count. */
  followsEnd(): boolean {
    const exact = distanceFromEnd(this.chatScroll);
    this.chatAway = exact ?? this.chatAway;
    // Where the handle says: at the end itself (its margin, a few px), or just sent there and not laid out yet. A
    // passage chosen a little above the end is kept. Without it, the wheel's estimate and the button's threshold.
    return exact === undefined ? this.chatAway <= AWAY_PX : exact <= AT_END_PX || (this.chatExpected === 0 && Date.now() - this.chatEndAt < 300 && this.chatWheelUpAt <= this.chatEndAt);
  }

  /** The conversation the chat shows, as the key of what the operator saw of it; "" before any reading names one. */
  chatThread(): string {
    return this.pilotTalk?.conversation ? `${this.pilotTalk.host ?? ""}|${this.pilotTalk.conversation}` : "";
  }

  /** The return to show in the thread: the one kept, while the chat still shows its conversation. */
  backShown(): Back | null {
    return this.chatBack && this.chatBack.thread === this.chatThread() ? this.chatBack : null;
  }

  /**
   * The actions of a reading, with those this copy already showed under the same messages: forge keeps the most
   * recent only, and a line of the thread does not go while the operator reads near it (`mergeActions`).
   * Another conversation starts from nothing, and folds its groups again.
   */
  keptActions(same: boolean, messages: readonly { at: string; text: string }[], actions: PilotAction[][] | undefined): PilotAction[][] | undefined {
    if (!same) { this.chatActions.clear(); this.chatUnfolded.clear(); }
    const merged = mergeActions(this.chatActions, messages, actions);
    // A group stays unfolded while its message is one the groups are kept for, in the reading before as in this one:
    // the mark of one of two messages alike passes to the other when the first leaves, and its unfolding must not.
    for (const key of this.chatUnfolded) if (!merged.kept.has(key) || !this.chatActions.has(key)) this.chatUnfolded.delete(key);
    this.chatActions = merged.kept;
    return merged.groups;
  }

  /** What Pilot did, for the thread's entries. */
  did() {
    return { actions: this.pilotTalk?.actions, session: this.pilotTalk?.session, read: this.pilotTalk?.messages.length ?? 0 };
  }

  /** The thread's entries, as drawn. */
  entries(): ThreadEntry[] {
    const now = Date.now();
    return threadEntries(resolvePending(this.pilotTalk?.messages ?? [], this.pendingOf(this.pilotTalk), now).shown, this.pilotTalk?.truncated, now, this.backShown(), this.did());
  }

  /** What says the thread's end changed: the last message drawn, a pending bubble included. */
  chatEnd(): string {
    // The groups of actions in the thread count: one that comes under the last message (the turn is over) is a new end.
    const groups = this.entries().filter((entry) => entry.kind === "actions").length;
    return `${endMark(resolvePending(this.pilotTalk?.messages ?? [], this.pendingOf(this.pilotTalk), Date.now()).shown)}|${groups}`;
  }

  /**
   * After a reading, whichever way it was asked: where the thread goes. Another conversation opens at its end, and
   * the line of a return in the one left goes. An arrival is settled by a reading asked after it (one asked before
   * may miss what Pilot wrote meanwhile, or count what came after): to the line when there is one. Else a new end
   * comes on screen, unless the operator is reading older messages when it arrives.
   */
  decideMove(was: { thread: string; end: string }, readAt: number) {
    const thread = this.chatThread();
    const other = thread !== was.thread;
    if (other) this.chatBack = null;
    // Settled only while the chat is on screen at this very moment: the operator may have left again since the tick.
    const arrival = this.chatArrival;
    const settles = arrival !== null && this.chatPresent && this.onScreen() && readAt >= arrival.when;
    // A line is shown wherever the thread is; the thread goes to it unless the operator has moved it since they came.
    // Moved: by the wheel, or (the scroll bar) the handle no longer says where the thread was when they came.
    const now = distanceFromEnd(this.chatScroll);
    // The wheel counts from a little before the arrival was noticed (a tick may pass first), and until it is settled.
    const moved = arrival !== null && (this.chatGestureAt >= arrival.when - 3500 || (now !== undefined && arrival.away !== undefined && Math.abs(now - arrival.away) > 4));
    if (now !== undefined) this.chatAway = now; // the button to the end, as the handle says
    const line = settles && this.arrive() && !moved;
    // The move is made here, by the reading that decides it: what the operator does afterwards is theirs.
    if (other || line || (this.chatEnd() !== was.end && this.followsEnd())) this.toNewest();
    this.chatLineFresh = line;
    if (line) this.chatToLine = Date.now();
    else if (other) this.chatToLine = 0;
    if (!this.chatArrival && this.onScreen()) this.noteVisible();
  }

  /**
   * The second step of a move to the line of a return (the first, to the end, is `decideMove`'s): a handle reveals an
   * item by the smallest move, so the line comes to the top when what is new fills the thread, and nothing moves when
   * it all fits under it. Asked by the next reading that can (not all have a timer at hand), unless the operator has moved
   * the thread meanwhile. For the return and the conversation it was decided for; the operator then reads from the
   * line: the chat does not follow its end until the handle says they are there.
   */
  moveChat(cx: Pick<Context, "timer">) {
    const decided = this.chatToLine;
    this.chatToLine = 0;
    const back = this.chatBack;
    // Asked late (by another reading than the one that decided): not when the thread has left its end meanwhile.
    const away = distanceFromEnd(this.chatScroll);
    if (!back || !decided || this.chatGestureAt >= decided || (!this.chatLineFresh && away !== undefined && away > AT_END_PX)) return;
    cx.timer.after(150, (cx) => {
      if (this.chatBack !== back || this.chatThread() !== back.thread || this.chatGestureAt >= decided) return;
      const line = this.entries().findIndex((entry) => entry.kind === "new");
      if (line < 0) return;
      this.chatScroll?.scroll_to_item(line);
      this.chatAway = AWAY_PX + 1;
      this.chatEndAt = Date.now();
      this.chatExpected = undefined;
      cx.notify();
      cx.timer.after(150, (cx) => {
        const away = distanceFromEnd(this.chatScroll);
        if (away !== undefined && this.chatBack === back && this.chatGestureAt < decided) { this.chatAway = away; this.chatExpected = away; cx.notify(); }
      });
    });
  }

  /** Whether this copy's chat is on screen right now: Pilot's page of the project it reads, in the app's front window. */
  onScreen(): boolean {
    let front = true;
    try { front = appWindow().active !== false; } catch { /* a Herdr App that does not say: the window counts as in front */ }
    return shared("console.tab") === "pilot" && front && !this.closed && !this.layoutOutOfDate(this.pilotHostOf());
  }

  /** The operator has the conversation's last message on screen: kept for `markSeen`. */
  noteVisible() {
    const thread = this.chatThread();
    if (!thread) return;
    const last = this.pilotTalk?.messages.findLast((message) => Number.isFinite(Date.parse(message.at)));
    // `instant`: every message of the last one's instant that was on screen, to tell a mark that is further at that instant.
    const instant = last ? this.pilotTalk!.messages.filter((message) => message.at === last.at).map(messageKey) : [];
    this.chatVisible = { thread, at: last?.at ?? "", key: last ? messageKey(last) : "", instant };
  }

  /**
   * Every tick: whether this copy's chat is on screen (Pilot's page of the project it reads, in the app's front
   * window). Coming there is an arrival, settled by a reading asked now (`decideMove`); leaving writes what the
   * operator saw, so that an absence counts from the departure; while there, it is written down now and then.
   */
  watchPresence(cx: Spawner) {
    const present = this.onScreen();
    if (present && !this.chatPresent) {
      this.chatArrival = { when: Date.now(), seen: { ...(shared("console.chatSeen") as Record<string, Seen> | undefined) }, away: distanceFromEnd(this.chatScroll) };
      this.chatPresent = true;
      this.readPilot(cx, true);
      return;
    }
    // Leaving: what was on screen at the last tick or reading there, not what a reading brought since.
    if (!present && this.chatPresent && !this.chatArrival) this.markSeen(true);
    this.chatPresent = present;
    if (present && !this.chatArrival) { this.noteVisible(); this.markSeen(); }
  }

  /**
   * Settles an arrival: keeps the return to show when the operator was away long enough and Pilot wrote meanwhile
   * (true then), drops the line of an earlier return, and counts the conversation as seen from now.
   */
  arrive(): boolean {
    const arrival = this.chatArrival!;
    this.chatArrival = null;
    const thread = this.chatThread();
    const back = thread ? backFrom(arrival.seen[thread], this.pilotTalk?.messages ?? [], arrival.when, this.pilotTalk?.truncated === true) : null;
    this.chatBack = back ? { ...back, thread } : null;
    this.noteVisible();
    this.markSeen(true);
    return back !== null;
  }

  /**
   * Writes what the operator has seen of the conversation shown: its last message (none for an empty one), now.
   * Shared by every copy and kept by the app: never back to an older message than the one written there. At most
   * every 20 s while nothing new came; the 20 last conversations are kept.
   */
  markSeen(force = false) {
    const visible = this.chatVisible;
    if (!visible) return;
    const { thread, at, key, instant } = visible;
    const mark = `${thread}|${key}`;
    const now = Date.now();
    if (!force && mark === this.chatSeenMark && now - this.chatSeenAt < 20_000) return;
    this.chatSeenMark = mark;
    this.chatSeenAt = now;
    const store = shared("console.chatSeen") as Record<string, Seen> | undefined;
    const written = store?.[thread];
    // The mark written is further when its message is later, or of the same instant and one this copy has not shown.
    const ahead = written && written.at && (!at || Date.parse(written.at) > Date.parse(at) || (written.at === at && !instant.includes(written.key)));
    const seen: Seen = ahead ? { ...written, when: now } : { at, key, when: now };
    setShared("console.chatSeen", Object.fromEntries(Object.entries({ ...store, [thread]: seen }).sort((a, b) => b[1].when - a[1].when).slice(0, 20)));
  }

  /** A wheel event on the thread: how far the operator now is from its end, kept for the button and for a change of height. */
  chatWheel(deltaY: number, cx: Pick<Context, "notify">) {
    const was = this.chatAway > AWAY_PX;
    // The event is in window px, the handle in the px written here: the zoom is between the two.
    const delta = deltaY / this.zoom();
    this.chatGestureAt = Date.now();
    if (delta > 0) this.chatWheelUpAt = this.chatGestureAt;
    this.chatAway = scrolledAway(distanceFromEnd(this.chatScroll) ?? this.chatAway, delta);
    // A gesture short of the button asks for no drawing: where the thread is, all the same, and no further than the
    // thread can go (a short one stops at its top, whatever the wheel asked).
    this.chatDrawnAway = Math.min(this.chatAway, travel(this.chatScroll) ?? Infinity);
    if (was !== this.chatAway > AWAY_PX) cx.notify();
  }

  /**
   * The thread changed size. A table's columns are sized in px: the width is kept, and the chat is drawn again when it
   * changes. The height changes when the field under it takes a line: a thread at its end stays there.
   */
  chatResized(size: { width: number; height: number }, cx: Pick<Context, "notify">) {
    const width = Math.round(size.width / this.zoom()), height = size.height / this.zoom();
    const before = this.chatHeight;
    this.chatHeight = height;
    if (before > 0 && wasAtEnd(this.chatDrawnAway, before, height)) { this.toNewest(); cx.notify(); }
    if (width !== this.chatWidth) { this.chatWidth = width; cx.notify(); }
  }

  /** The chat's end on screen, and the chat follows it again. */
  toNewest() {
    this.chatAway = 0;
    this.chatEndAt = Date.now();
    this.chatExpected = 0;
    const messages = resolvePending(this.pilotTalk?.messages ?? [], this.pendingOf(this.pilotTalk), Date.now()).shown;
    const count = threadEntries(messages, this.pilotTalk?.truncated, Date.now(), this.backShown(), this.did()).length;
    if (count > 0) this.chatScroll?.scroll_to_item(count); // the thread's end, drawn after its entries
  }

  /**
   * A reply of Pilot: its prose in markdown views, its code in rounded boxes (monospace, selectable across lines) and
   * its tables in rounded frames (a header row, a line between rows, columns sized to their content). A reply of prose
   * alone is one markdown view, as before.
   */
  reply(id: string, text: string): NativeElement {
    const blocks = splitBlocks(text);
    if (blocks.length <= 1 && blocks[0]?.kind !== "code" && blocks[0]?.kind !== "table") return TextView.markdown(id, text);
    const width = replyWidth(this.chatWidth);
    // The first block's prose keeps the reply's own key: its view (and a selection in it) stays when a block comes after it.
    return v_flex().w(width).gap(14).children(blocks.map((block, index) => block.kind === "code"
      ? div().w_full().px(14).py(10).rounded(12).border_1().border_color("#262A33").bg("#0C0E12").font_family("Menlo").text_size(13).text_color("#EAEDF1")
        .child(TextView.markdown(`${id}-code-${index}`, codeMarkdown(block.text)).selectable(true))
      : block.kind === "table" ? this.replyTable(`${id}-table-${index}`, block, width)
      : TextView.markdown(index === 0 ? id : `${id}-prose-${index}`, block.text)));
  }

  /** A table of a reply, `width` px wide. */
  replyTable(id: string, table: Extract<ReplyBlock, { kind: "table" }>, width: number): NativeElement {
    const count = Math.max(table.head.length, ...table.rows.map((row) => row.length));
    const widths = columnWidths(width, [table.head, ...table.rows], count);
    const row = (cells: readonly string[], key: string, head: boolean) => h_flex().w_full().items_start()
      .when(head, (el) => el.bg("#262A33").font_semibold().text_color("#ffffff"))
      .when(!head, (el) => el.border_t_1().border_color("#262A33"))
      .children(Array.from({ length: count }, (_unused, c) => div().w(widths[c]!).flex_none().overflow_hidden().px(12).py(8)
        .when(table.align[c] === "right", (el) => el.text_right()).when(table.align[c] === "center", (el) => el.text_center())
        .child(TextView.markdown(`${id}-${key}-${c}`, cells[c] ?? "").selectable(true))));
    // More columns than the frame holds: the rows are wider than it, and the frame scrolls them sideways.
    const inside = widths.reduce((a, b) => a + b, 0);
    const rows = v_flex().w(inside).child(row(table.head, "head", true)).children(table.rows.map((cells, index) => row(cells, `row-${index}`, false)));
    const frame = div().id(`${id}-frame`).w(width).rounded(12).border_1().border_color("#262A33").text_size(TABLE_TEXT);
    return (inside > width - 2 ? frame.overflow_x_scrollbar() : frame.overflow_hidden()).child(rows);
  }

  /** The page shown at a launch while the console waits for Pilot's terminal. */
  pilotStartPage(): NativeElement {
    const state = shared("console.state") as ConsoleState | undefined;
    const name = state?.pilotName || state?.pilotHost || "";
    return v_flex().id("console-page").size_full().bg("#0F1115").text_color("#EAEDF1").items_center().justify_center().gap(12)
      .child(h_flex().w(52).h(52).rounded_full().border_2().border_color("#6B6CF5").bg("#2A2B5E").items_center().justify_center()
        .text_size(19).font_semibold().text_color("#B7B8FF").child("P"))
      .child(div().text_size(17).font_semibold().text_color("#ffffff").child("Ouverture du Pilote…"))
      .child(div().text_size(14).text_color("#9AA2AD").child(name ? `Connexion à son terminal, sur ${name}.` : "Lecture du projet…"))
      .child(h_flex().mt(6).gap(6).children([0, 1, 2].map((i) => div().w(7).h(7).rounded_full().bg(i === this.startWaits % 3 ? "#6B6CF5" : "#262A33"))));
  }

  /** A message of the operator: a bubble on the right. */
  myMessage(text: string, sent = false, extra?: NativeElement): NativeElement {
    const bubble = div().flex_none().max_w(620).px(15).py(11).rounded(16).rounded_br(4).border_1().border_color("#6B6CF5").bg("#2A2B5E")
      .text_size(15.5).text_color("#ffffff").child(text);
    if (!sent) return h_flex().justify_end().child(bubble);
    // The answer the agent received: said under the bubble, in place of anything to send (`.m .ok`).
    return v_flex().items_end().child(bubble).child(h_flex().items_center().gap(12).mt(8)
      .when(extra, (el) => el.child(extra!))
      .child(div().text_size(13.5).font_semibold().text_color("#4DD4AE").child("✓ Réponse envoyée")));
  }

  /** The messages of a conversation, each drawn by the caller's `agent` for the agent's ones. */
  thread(said: Said[], agent: (said: AgentSaid) => NativeElement, sentExtra?: () => NativeElement | undefined): NativeElement {
    return v_flex().mt(20).max_w(880).gap(20).children(said.map((one) => (one.from === "me" ? this.myMessage(one.text, one.sent === true, one.sent ? sentExtra?.() : undefined) : agent(one))));
  }

  /** What the agent says in one message, before its button or its validated mark. */
  saying(said: AgentSaid): NativeElement[] {
    return [
      ...(said.title ? [div().text_size(21).font_semibold().text_color("#ffffff").child(said.title)] : []),
      ...(said.context ? [div().mt(6).text_size(15).text_color("#C0C6CF").child(said.context)] : []),
      ...(said.proposal ? [this.proposal(said.proposal)] : []),
    ];
  }

  /** Under an answer whose result is unknown: Relire (reads the ticket) and, apart, the operator's own gesture; never off. */
  answerWayOut(to: DraftTarget): NativeElement[] {
    const key = draftKey(to);
    const entry = key ? writes().writes[key] : undefined;
    if (!entry || writeState(writes(), key, Date.now()) !== "unsettled") return [];
    return [h_flex().id(`answer-way-out-${to.id}`).mb(10).gap(16).items_center()
      .child(this.recheckLink(`recheck-answer-${to.id}`, "Relire le ticket", this.reading === this.opens, (cx) => this.follow(cx)))
      .child(this.abandonLink(key, entry.attempt, "answer"))];
  }

  /** The operator throws away a text the ledger kept for that addressee (never one still held by an attempt). */
  dropAnswer(to: DraftTarget, text?: string) {
    const key = draftKey(to);
    const draft = key ? writes().drafts[key] : undefined;
    if (key && draft) editWrites((ledger) => dropDraft(ledger, key, draft.attempt));
    if (draft) dropTyped(draftOwner(to), draft.text);
    if (text !== undefined) dropTyped(draftOwner(to), text);
  }

  /**
   * The answers the ledger keeps for this ticket that no prompt shows (their request closed, gone, or not on screen):
   * each with its text, its notice and its ways out, so a draft is never out of reach.
   */
  answerHolds(requests: readonly Request[], shown: Request | undefined): NativeElement[] {
    const ledger = writes();
    const items = this.answerKeys().map((key) => ({ key, one: (ledger.writes[key] ?? ledger.drafts[key])! }))
      .filter(({ one }) => {
        const to = answerAddressee(one);
        const request = to && requests.find((candidate) => candidate.id === to.id);
        // The prompt of the request on screen, open, shows its own; every other one is shown here.
        return to?.kind === "request" && !(shown && request === shown && shown.answer === undefined);
      });
    return items.map(({ key, one }, index) => {
      const to = answerAddressee(one)!;
      const request = requests.find((candidate) => candidate.id === to.id);
      const free = writeState(ledger, key, Date.now()) === "free";
      return v_flex().id(`answer-hold-${index}`).mx(10).mb(10).px(12).py(10).gap(6).rounded(10).border_1().border_color("#6B5218").bg("#2A2112")
        .child(div().text_size(12).font_semibold().text_color("#F1C25B").child(request ? `VOTRE RÉPONSE À « ${request.text} »` : "VOTRE RÉPONSE À UNE DEMANDE QUI N’EST PLUS DANS LE TICKET"))
        .child(div().text_size(14.5).text_color("#EAEDF1").child(one.text))
        .when(writeNotice(ledger, key, Date.now()) !== "", (el) => el.child(div().text_size(13).text_color("#C0C6CF").child(writeNotice(ledger, key, Date.now()))))
        .children(this.answerWayOut(to))
        .when(request !== undefined && request !== shown, (el) => el.child(div().id(`answer-hold-back-${index}`).text_size(13).text_color("#B7B8FF").cursor_pointer()
          .on_click((_event, cx) => { this.asked = to.id; this.askedExplicit = true; this.away = false; this.ticket = ""; cx.notify(); }).child("Revenir à la demande")))
        .when(free, (el) => el.child(div().id(`answer-hold-drop-${index}`).text_size(13).text_color("#B7B8FF").cursor_pointer()
          .on_click((_event, cx) => { this.dropAnswer(to); cx.notify(); }).child("Effacer le brouillon")));
    }).concat(this.typedHolds(requests, shown, items.map(({ one }) => one)));
  }

  /** The texts kept for requests of this ticket the prompt does not show (`console.typed`), apart from what the ledger shows. */
  typedHolds(requests: readonly Request[], shown: Request | undefined, inLedger: readonly (WriteEntry | DraftEntry)[]): NativeElement[] {
    const prefix = `${this.here()}#request:`;
    const kept = Object.entries(typedDrafts()).map(([owner, one]) => [owner, one.text] as const).filter(([owner, text]) => owner.startsWith(prefix)
      && owner !== `${prefix}${shown?.id ?? "\u0000"}`
      && !inLedger.some((one) => draftOwner(answerAddressee(one)!) === owner && sameText(one.text, sentText(text))));
    return kept.map(([owner, text], index) => {
      const id = owner.slice(prefix.length);
      const request = requests.find((candidate) => candidate.id === id);
      const to: DraftTarget = { ticket: this.here(), kind: "request", id };
      return v_flex().id(`typed-hold-${index}`).mx(10).mb(10).px(12).py(10).gap(6).rounded(10).border_1().border_color("#3A4049").bg("#20242D")
        .child(div().text_size(12).font_semibold().text_color("#B7B8FF").child(request ? `VOTRE BROUILLON POUR « ${request.text} »` : "VOTRE BROUILLON POUR UNE DEMANDE QUI N’EST PLUS DANS LE TICKET"))
        .child(div().text_size(14.5).text_color("#EAEDF1").child(text))
        .when(request !== undefined, (el) => el.child(div().id(`typed-hold-back-${index}`).text_size(13).text_color("#B7B8FF").cursor_pointer()
          .on_click((_event, cx) => { this.clear(); this.asked = id; this.askedExplicit = true; this.away = false; this.ticket = ""; cx.notify(); }).child("Revenir à la demande")))
        .child(div().id(`typed-hold-drop-${index}`).text_size(13).text_color("#B7B8FF").cursor_pointer()
          .on_click((_event, cx) => { dropTyped(draftOwner(to), text); cx.notify(); }).child("Effacer le brouillon"));
    });
  }

  /**
   * The chat prompt under a conversation (`.pc`): a "+" drawn and inert, one field, a round send button.
   * No field while `send` is null or a gesture is on its way: `off` then says why.
   */
  /**
   * `target`: the request or question this prompt answers. The first text typed binds the draft to it; Envoyer sends
   * to the draft's own target, and only while it is open. A draft whose target was answered elsewhere is shown, not sent.
   */
  prompt(field: Field, target: DraftTarget | null, send: ((text: string, to: DraftTarget, cx: Context) => void) | null, off = ""): NativeElement {
    if (target) this.bindField(field, target); // each request or question has its own draft
    const input = this.inputs[field];
    const value = input?.value().trim() ?? "";
    if (!value) delete this.drafts[field];
    else if (!this.drafts[field] && target) this.drafts[field] = target;
    const draft = this.drafts[field];
    const to = draft && this.detail ? draftDestination(draft, this.detail) : null;
    const orphan = value !== "" && draft !== undefined && (to === null || target === null || draftOwner(draft) !== draftOwner(target));
    const frame = v_flex().flex_none().px(36).pt(18).pb(22).border_t_1().border_color("#262A33");
    if (orphan) {
      // Answered elsewhere: nothing is sent; the text stays to be copied.
      const what = draft!.kind === "request" ? "une demande" : "une question";
      return frame
        .child(div().mb(10).text_size(13.5).text_color("#F1C25B").child(to
          ? `Ce brouillon répond à ${what} qui n’est plus à l’écran : il n’est envoyé qu’à elle.`
          : `Ce brouillon répondait à ${what} qui a reçu une réponse ailleurs : il n’est pas envoyé.`))
        .when(to !== null, (el) => el.child(h_flex().mb(10).child(div().id("back-to-draft").text_size(13.5).text_color("#B7B8FF").cursor_pointer()
          .on_click((_event, cx) => {
            if (draft!.kind === "request") { this.asked = draft!.id; this.askedExplicit = true; this.away = false; this.ticket = ""; } else this.viewing = draft!.id;
            cx.notify();
          }).child(`Revenir à ${what === "une demande" ? "la demande" : "la question"}`))))
        .child(div().px(14).py(10).rounded(12).border_1().border_color("#6B5218").bg("#0C0E12").text_size(15).text_color("#EAEDF1").child(value))
        // A draft the ledger holds for its addressee: its notice and its ways out stay at hand.
        .when(writeNotice(writes(), draftKey(draft!), Date.now()) !== "", (el) => el.child(div().mt(10).text_size(13.5).text_color("#F1C25B").child(writeNotice(writes(), draftKey(draft!), Date.now()))))
        .children(this.answerWayOut(draft!))
        .when(writeState(writes(), draftKey(draft!), Date.now()) === "free", (el) => el.child(h_flex().mt(10).child(div().id("drop-draft").text_size(13.5).text_color("#B7B8FF").cursor_pointer()
          .on_click((_event, cx) => { this.dropAnswer(draft!, input?.value()); input?.set_value(""); delete this.drafts[field]; delete this.fieldFrom[field]; cx.notify(); }).child("Effacer le brouillon"))));
    }
    // An answer the ledger holds (on its way, or its result unknown) keeps its request: no second send to it.
    const held = target !== null && this.held(target);
    const open = send !== null && !this.busy() && !held && input !== undefined;
    const text = open ? value : "";
    const button = h_flex().id("send").flex_none().w(38).h(38).rounded_full().items_center().justify_center().bg("#EAEDF1")
      .text_size(19).font_bold().text_color("#0F1115").opacity(open ? 1 : 0.4).child("↑");
    return frame
      .when(this.pageNotice() !== "", (el) => el.child(div().mb(10).text_size(13.5).text_color("#F1C25B").child(this.pageNotice())))
      // An answer whose result stays unknown: Relire and, apart from the send button, the operator's own gesture.
      .children(target ? this.answerWayOut(target) : [])
      .child(v_flex().rounded(18).border_1().border_color(text ? "#6B6CF5" : "#3A4049").bg("#0C0E12").pt(16).pr(16).pb(12).pl(20)
        .child(div().min_h(46).text_size(15.5).text_color("#EAEDF1")
          .child(open ? this.fieldElement(input!) : div().text_color(held && value ? "#EAEDF1" : "#6F7883").child(held && value ? value : off || FIELDS[field])))
        .child(h_flex().items_center()
          // Drawn and inert: nothing can be attached yet.
          .child(h_flex().flex_none().w(34).h(34).ml(-8).rounded_full().items_center().justify_center().text_size(24).text_color("#9AA2AD").child("+"))
          .child(div().flex_1())
          .child(text && to ? button.cursor_pointer().on_click((_event, cx) => {
            // Checked again at the click: the text as the field holds it goes to the target it was typed for, still open,
            // and only while that is the target this prompt shows; otherwise nothing goes.
            const said = sentText(input?.value() ?? "");
            const now = this.detail ? draftDestination(this.drafts[field], this.detail) : null;
            if (said && now && target && draftOwner(now) === draftOwner(target)) send!(said, now, cx);
            else cx.notify();
          }) : button)));
  }

  waiting(text: string, small = ""): NativeElement {
    return h_flex().items_center().gap(14).mt(20).px(16).py(14).rounded(12).border_1().border_color("#6B6CF5").bg("#24254F")
      .child(div().flex_none().w(20).text_size(16).text_color("#B7B8FF").frames(["⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧", "⠇", "⠏"], 90))
      .child(v_flex().child(div().text_size(15.5).font_semibold().text_color("#ffffff").child(text))
        .when(small, (el) => el.child(div().mt(2).text_size(13.5).text_color("#C0C6CF").child(small))));
  }

  tone(question: Question): Tone {
    return question.answer === undefined ? "todo" : question.replies.length ? "fixed" : "done";
  }

  badge(question: Question, index: number): string {
    return question.answer === undefined ? String(index + 1) : question.replies.length ? "✎" : "✓";
  }

  questionsBody(detail: MissionDetail): NativeElement {
    const key = detail.issueKey;
    const questions = detail.questions;
    const total = questions.length;
    const done = questions.filter((question) => question.answer !== undefined).length;
    const current = questions.find((question) => question.id === this.viewing) ?? questions.find((question) => question.answer === undefined);
    const side = (counter: string, lead: string, rows: NativeElement[]) => this.column("LES QUESTIONS DE PILOT", "questions-list", [
      div().px(10).text_size(20).font_semibold().text_color("#ffffff").child(counter),
      div().px(10).mt(6).mb(8).text_size(13.5).text_color("#9AA2AD").child(lead),
      ...rows,
    ]);
    // Functions, not values: an element is placed once, and each page builds its own.
    const rows = () => [
      ...questions.map((question, index) => this.line(this.badge(question, index), question.text, question.answer ?? "", this.tone(question), question === current)
        .id(`question-${question.id}`).cursor_pointer().on_click((_event, cx) => {
          if (this.busy()) return; // the gesture on its way belongs to the question on screen
          this.viewing = question.id;
          this.clear();
          cx.notify();
        })),
      this.label("À SAVOIR"),
      this.line("", "Pilot peut ajouter une question selon vos réponses."),
    ];
    const page = (content: NativeElement[], composer: NativeElement, column: NativeElement) =>
      h_flex().flex_1().min_h_0().gap(14).items_stretch().child(this.conversation("questions", content, composer)).child(column);

    const busy = detail.pilotBusy === "questions";
    // Once the spec is written, the answers it is written from no longer change here: a change is told to Pilot.
    const settled = Boolean(detail.spec) || detail.pilotBusy === "spec";
    // T-165: no gesture asks for the spec. With every question answered, Pilot goes on alone: it asks more, or ends the
    // interview and writes the spec (then « Pilot écrit la spec… » above). An answer stays changeable until it is written.
    const allAnswered = total > 0 && questions.every((question) => question.answer !== undefined);
    const settledLabel = detail.spec ? "Spec écrite" : "Pilot écrit la spec…";
    const settledHint = detail.spec?.validated ? "la spec validée est écrite d’après vos réponses"
      : detail.spec ? "la spec est écrite d’après vos réponses · elle se relit à l’étape Spec" : "Pilot écrit la spec d’après vos réponses";
    if (total === 0) {
      // Pilot asks in its own terminal (mockup etats/04): the screen has no question as data, so it says where they are.
      const machine = detail.pilotTerminal?.machine;
      const where = this.pilotTerminalOf(detail);
      return page([
        ...this.heading("LES QUESTIONS", "Pilot vous pose ses questions", "Il les pose dans sa conversation, quelques-unes à la fois, avec une réponse proposée."),
        h_flex().mt(22).items_center().gap(8).text_size(11.5).text_color("#6F7883")
          .child(div().w(7).h(7).rounded_full().bg(where ? "#4DD4AE" : "#4A515B"))
          .child(`PILOT · MACHINE DE CONTRÔLE${machine ? ` · ${machine.toUpperCase()}` : ""}`),
        v_flex().mt(18).gap(14).px(18).py(16).rounded(10).border_1().border_color("#262A33").bg("#0A0C10")
          .font_family("JetBrains Mono").text_size(13.5).text_color("#C0C6CF")
          .child(where ? "La conversation avec Pilot se tient dans son terminal : ses questions, vos réponses, puis la spec."
            : "Le terminal de Pilot n’est pas encore connu : il apparaît ici dès que sa machine de contrôle tourne.")
          .when(where !== undefined, (el) => el.child(h_flex().child(this.pilotButton(detail, "open-pilot-card")))),
      ], settled ? this.footer(settledHint, this.offButton(settledLabel))
        : this.footer("Vous écrivez directement à Pilot, dans son terminal · vous pouvez quitter, il garde la conversation", this.offButton("Spec après vos réponses")),
      side("Dans sa conversation", "Pilot ne publie pas encore ses questions ici : elles sont dans son terminal.",
        [this.line("…", "Les questions", busy ? "en cours dans la conversation" : "dans la conversation", "pending")]));
    }
    if (!current) {
      return page([
        ...this.heading("LES QUESTIONS", total === 1 ? "La question a une réponse" : `Les ${total} questions ont une réponse`,
          "Relisez-les si vous voulez : un clic sur une question, à droite, la rouvre."),
        v_flex().mt(18).children(questions.map((question, index) => this.line(this.badge(question, index), question.text, question.answer, this.tone(question)))),
        ...(busy ? [this.waiting("Pilot vérifie s’il lui reste une question")] : []),
      ], settled ? this.footer(settledHint, this.offButton(settledLabel))
        : this.footer("vos réponses sont notées · Pilot continue seul, vous n’avez rien à demander", this.pilotButton(detail)),
      side(`${total} réponses sur ${total}`, "Une question par page. Un clic pour revenir sur une réponse.", rows()));
    }

    // The question as a conversation (mockups etats/05 and 05b): Pilot's messages, the operator's replies, the prompt below.
    const next = questions.find((question) => question !== current && question.answer === undefined);
    const revised = current.replies.length > 0;
    const pending = current.answer === undefined && revised && current.proposals.length <= current.replies.length;
    const field: Field = current.answer === undefined && revised ? "again" : "answer";
    // Each answer goes with the revision of the question as this page shows it: the host refuses one no longer current.
    const shownRevision = (id: string) => questions.find((question) => question.id === id)?.revision ?? 0;
    const reply = (text: string, to: DraftTarget, cx: Context) => this.send("questions.reply", { issueKey: key, ...this.onHost(), questionId: to.id, text, revision: shownRevision(to.id) }, cx, field, to);
    // The proposal on screen goes with the validation: the only recorded answer that says it succeeded.
    const validate = (cx: Context) => this.send("questions.validate", { issueKey: key, ...this.onHost(), questionId: current.id, revision: shownRevision(current.id) }, cx, undefined, undefined, current.proposals.at(-1));
    // A question reopened from the list: keeping its answer goes back where the operator was.
    const back = () => settled ? undefined : div().id("keep-answer").text_size(13.5).text_color("#B7B8FF")
      .when(!this.busy(), (el) => el.cursor_pointer().on_click((_event, cx) => {
        this.viewing = "";
        this.clear();
        cx.notify();
      }))
      .child(next ? "retour aux questions" : "retour au récapitulatif");
    const agent = (said: AgentSaid) => this.agentMessage("Pilot", [
      ...this.saying(said),
      ...(said.waiting ? [this.waiting("Pilot met sa réponse à jour")] : []),
      ...(said.proposal?.state === "open" && !settled ? [this.keep("validate", validate)] : []),
      ...(said.proposal?.state === "validated" ? [this.kept(back())] : []),
    ]);
    const content = [
      div().text_size(12).font_semibold().text_color("#B7B8FF").child(`QUESTION ${questions.indexOf(current) + 1} SUR ${total}`),
      this.thread(questionThread(current), agent, back),
    ];
    // Nothing can be sent once the spec is written, once the question has its answer (the runtime takes no second one),
    // nor while Pilot reformulates: no field then.
    const prompt = settled ? this.footer(settledHint, this.offButton(settledLabel))
      : current.answer !== undefined ? this.footer(allAnswered ? "votre réponse est envoyée · Pilot continue seul" : "votre réponse est envoyée · Pilot n’en prend pas une seconde", allAnswered ? this.offButton("Pilot continue…") : null)
      : pending ? this.footer("Pilot reformule votre réponse", this.offButton("Pilot reformule…"))
      : this.prompt(field, { ticket: this.here(), kind: "question", id: current.id }, reply);
    return page(content, prompt, side(`${done} sur ${total}`, "Une question par page. Un clic pour revenir sur une réponse.", rows()));
  }

  // ---- the spec (mockups 14 to 16, 25) --------------------------------------
  said(text: string): NativeElement {
    return v_flex().mt(22).px(18).py(16).rounded(12).border_1().border_color("#262A33").bg("#20242D")
      .child(div().mb(4).text_size(12).font_semibold().text_color("#4DD4AE").child("PILOT"))
      .child(div().text_size(15.5).font_medium().text_color("#EAEDF1").child(text));
  }

  /** T-162: the version shown arrived while the human was reviewing, deposited by the Pilot; nothing approved it. */
  depositedNotice(): NativeElement {
    return div().mt(10).text_size(12.5).font_semibold().text_color("#F1C25B").child("VERSION DÉPOSÉE PAR PILOT PENDANT LA RELECTURE · à relire avant d’approuver");
  }

  specBody(detail: MissionDetail): NativeElement {
    const key = detail.issueKey;
    const spec = detail.spec;
    const questions = detail.questions;
    const count = questions.length === 1 ? "1 réponse" : `${questions.length} réponses`;
    const versions = !spec ? [] : [this.label("VERSIONS"), ...Array.from({ length: spec.version }, (_unused, index) => {
      const version = spec.version - index; // the one to read comes first
      const last = version === spec.version;
      const changed = spec.sections.reduce((sum, section) => sum + section.passages.filter((passage) => passage.changed).length, 0);
      return this.line(String(version), last && version > 1 && !spec.validated ? `Version ${version} · à relire` : `Version ${version}`,
        // No count without structured answers: the conversation was held in Pilot's terminal.
        version === 1 ? (questions.length ? `écrite d’après vos ${count}` : "") : last ? (changed === 1 ? "1 passage modifié à votre demande" : `${changed} passages modifiés à votre demande`) : "",
        last && version > 1 ? "fixed" : "todo");
    })];
    const column = () => this.column("VOS RÉPONSES", "spec-answers", [
      div().px(10).text_size(20).font_semibold().text_color("#ffffff").child(questions.length ? `${count}, 1 page` : "Dans sa conversation"),
      div().px(10).mt(6).mb(8).text_size(13.5).text_color("#9AA2AD").child(questions.length ? "La spec est écrite d’après elles. À droite de chaque passage : d’où il vient."
        : "Pilot a écrit la spec d’après votre conversation, dans son terminal."),
      ...questions.map((question, index) => this.line(this.badge(question, index), question.text, question.answer ?? "", this.tone(question))),
      ...versions,
    ]);
    const page = (content: NativeElement[], composer: NativeElement) =>
      h_flex().flex_1().min_h_0().gap(14).items_stretch().child(this.conversation("spec", content, composer)).child(column());
    if (!spec) {
      return page([...this.heading("LA SPEC", "Pilot écrit la spec", "Une page, à relire avant le découpage en sous-tâches."), this.waiting("Pilot écrit la spec d’après vos réponses")],
        this.footer("vous pouvez quitter cette page, Pilot continue · lui parler se fait dans son terminal", this.pilotButton(detail)));
    }

    // A change asked on the version shown: the Pilot rewrites it (a ticket prepared on a screen).
    const asked = spec.changeAsked;
    const pending = asked !== undefined;
    const document = v_flex().mt(4).opacity(pending ? 0.45 : 1).children(spec.sections.flatMap((section) => [
      ...(section.title ? [div().mt(22).mb(6).text_size(11.5).font_semibold().text_color("#9AA2AD").child(section.title.toUpperCase())] : [div().mt(22)]),
      ...section.passages.map((passage, index) => h_flex().items_start().gap(11).px(10).py(7).rounded(9).border_1()
        .border_color(passage.changed ? "#6B5218" : CLEAR).bg(passage.changed ? "#2A2112" : CLEAR).text_size(15).text_color("#EAEDF1")
        .when(section.passages.length > 1, (el) => el.child(h_flex().flex_none().min_w(22).h(22).mt(1).rounded(6).bg("#2C3139").items_center().justify_center()
          .text_size(11).font_bold().text_color("#C0C6CF").child(String(index + 1))))
        .child(div().flex_1().min_w_0().child(passage.text))
        .when(passage.changed === true, (el) => el.child(h_flex().flex_none().h(19).px(8).rounded(11).bg("#54461F").items_center()
          .text_size(11.5).font_semibold().text_color("#F1C25B").child(`modifié · v${spec.version}`)))
        .when(passage.source !== "", (el) => el.child(div().flex_none().mt(3).text_size(12).text_color("#6F7883").child(passage.source)))),
    ]));
    const content = [
      div().text_size(12).font_semibold().text_color("#B7B8FF").child(`LA SPEC, ÉCRITE PAR PILOT · VERSION ${spec.version}`),
      div().mt(6).text_size(26).font_semibold().text_color("#ffffff").child(detail.title),
      ...(pending ? [this.bubble(asked ?? "", "VOTRE DEMANDE DE CHANGEMENT"),
        this.waiting("Pilot met la spec à jour", "Il vérifie ce que ça change ailleurs, puis réécrit ce qui doit l’être")] : spec.note ? [...(spec.depositedInReview === true && spec.validated !== true ? [this.depositedNotice()] : []), this.said(spec.note)] : []),
      document,
    ];
    // A ticket prepared on a screen: the agreement or a change is a gesture of this page, at the version shown. In the
    // terminal, they are told to Pilot (mockup etats/06).
    const composer = pending ? this.footer("Pilot réécrit ce qui change, le reste ne bouge pas.", this.offButton("Pilot met la spec à jour…"))
      : this.preparedComposer(detail, "spec", spec.version)
      ?? (spec.validated ? this.footer("la spec est dans le projet · la suite est à l’étape Plan", this.offButton("Spec validée"))
      : this.footer("Un changement ou votre accord se disent à Pilot, dans son terminal", this.pilotButton(detail)));
    return page(content, composer);
  }

  // ---- the plan (mockups 17 to 21, 26; etats/07) -----------------------------
  // The runtime gives no estimate, no team and no "sensitive" mark: a card is a sub-task, nothing more.
  ticketCard(ticket: PlanTicket, plan: Plan): NativeElement {
    const launched = plan.launched === true; // a launched plan shows what happened, not a ticket's detail
    const on = !launched && this.ticket === ticket.id;
    const section = (label: string, lines: NativeElement[]) => v_flex().mt(8).pt(10).gap(3).border_t_1().border_color("#262A33").text_size(12.5).text_color("#B3BAC4")
      .child(div().mb(1).text_size(10.5).font_semibold().text_color("#6F7883").child(label)).children(lines);
    const card = v_flex().id(`ticket-${ticket.id}`).flex_none().w(241).h_full().gap(6).px(15).py(14).rounded(10).border_1()
      .border_color(on ? "#E6E9ED" : "#262A33").bg("#1C2029")
      .when(!launched, (el) => el.cursor_pointer().on_click((_event, cx) => {
        this.ticket = on ? "" : ticket.id;
        cx.notify();
      }));
    const top = h_flex().flex_none().min_h(20).items_center().gap(6).text_size(11).text_color("#9AA2AD")
      .child(div().font_family("JetBrains Mono").child(ticket.key && ticket.key !== ticket.id ? `${ticket.id} · ${ticket.key}` : ticket.id))
      .child(div().flex_1())
      .when(fixTarget(ticket, plan.tickets) !== undefined, (el) => el.child(div().text_color("#F1C25B").child(`correctif de ${fixTarget(ticket, plan.tickets)}`)))
      .when(ticket.repairsMerged !== undefined, (el) => el.child(div().text_color("#F1C25B").child(`répare ${ticket.repairsMerged!.repairs}, déjà fusionnée : posée sur ${ticket.repairsMerged!.branch}`)))
      .when(!fixTarget(ticket, plan.tickets) && ticket.after.length > 0, (el) => el.child(div().text_color("#6F7883").child(`après ${ticket.after.join(", ")}`)));
    const content = [
      div().text_size(15.5).font_semibold().text_color("#ffffff").child(ticket.title),
      ...(ticket.change ? [div().text_size(13.5).text_color("#C0C6CF").child(ticket.change)] : []),
      ...(ticket.how ? [section("COMMENT", [div().child(ticket.how)])] : []),
      ...(ticket.covers.length ? [section("COUVRE, DANS LA SPEC", ticket.covers.map((line) => h_flex().items_start().gap(6)
        .child(div().flex_none().text_size(10).text_color("#4DD4AE").child("✓")).child(div().flex_1().min_w_0().child(line))))] : []),
    ];
    // The card takes the height of the board; its text scrolls.
    return card.child(top).child(v_flex().id(`ticket-text-${ticket.id}`).flex_1().min_h_0().overflow_y_scrollbar().gap(6).children(content));
  }

  /** A card of the "Valider" column: drawn like a sub-task, with a dashed border (`.cd.vq`). Clickable when `pick` is given. */
  closingCard(id: string, sign: string, title: string, text: string, state = "À venir", color: `#${string}` = "#6F7883", on = false, pick?: (cx: Context) => void): NativeElement {
    const card = v_flex().id(`valider-${id}`).flex_none().w(CARD_W).h(CARD_H).gap(6).px(15).py(14).rounded(10).border_1().border_dashed().border_color(on ? "#E6E9ED" : "#3A4049").bg("#1B1F2B")
      .child(h_flex().flex_none().items_center().gap(6).text_size(11).text_color("#A9B4FF").child(div().child(sign)).child(div().child("Valider")))
      .child(div().text_size(15.5).font_semibold().text_color("#ffffff").child(title))
      .child(h_flex().items_center().gap(7).text_size(13).font_semibold().text_color(color)
        .child(div().w(8).h(8).rounded_full().border_1().border_color(color)).child(state))
      .child(div().text_size(13).text_color("#B3BAC4").child(text));
    return pick ? card.cursor_pointer().on_click((_event, cx) => pick(cx)) : card;
  }

  /**
   * The "Valider" column that closes the plan (Mission Control V4): the rebase, the QA, then the operator's review, as
   * far as the mission has gone. With `pick`, each card opens its panel on the right; `picked` is the one open.
   */
  closings(detail?: MissionDetail, picked = "", pick?: (id: ValidateCard, cx: Context) => void): NativeElement[] {
    const waiting = detail?.development?.requests.some((request) => request.answer === undefined) ?? false;
    const qa = detail ? qaStatus(detail.stage, detail.qaRuns ?? [], waiting).state : "none";
    const [test, testColor]: [string, `#${string}`] = qa === "waiting" ? ["Vous attend", "#F1C25B"] : qa === "running" ? ["En cours", "#B7B8FF"] : qa === "ok" ? ["Réussi", "#4DD4AE"] : qa === "ko" ? ["Échec", "#F1C25B"] : ["À venir", "#6F7883"];
    const delivery = detail?.delivery;
    const [validation, validationColor]: [string, `#${string}`] = delivery === "human-review" ? ["À vous", "#FF9B94"] : delivery === "held" ? ["Retenu", "#F1C25B"]
      : delivery === "pr-review" ? ["PR à fusionner", "#B7B8FF"] : detail?.stage === "validate" ? ["Terminé", "#4DD4AE"] : ["À venir", "#6F7883"];
    // The rebase: forge only says who rebases now (an executor's mission). Once the QA has begun, it is behind.
    const rebasing = detail ? rebaseHolder(this.hostLists.get(detail.host ?? "")?.team, detail.issueKey) : undefined;
    const [rebase, rebaseColor]: [string, `#${string}`] = rebasing ? [`En cours · ${rebasing}`, "#B7B8FF"]
      : qa !== "none" || delivery || detail?.stage === "validate" ? ["Passé", "#4DD4AE"] : ["À venir", "#6F7883"];
    const card = (id: ValidateCard, sign: string, title: string, text: string, state: string, color: `#${string}`) =>
      this.closingCard(id, sign, title, text, state, color, picked === `@${id}`, pick ? (cx) => pick(id, cx) : undefined);
    // One after the other, in the line: each is a step like a sub-task.
    return [card("rebase", "⑂", "Rebase sur la base", "Si la base a bougé, la pile est rebasée avant la QA.", rebase, rebaseColor),
      card("qa", "▶", "QA", "La QA du runtime teste le haut de la pile.", test, testColor),
      card("review", "✓", "Votre relecture", "Vous relisez, puis vous livrez en PR.", validation, validationColor)];
  }

  /** The delivery of a ticket, created empty. */
  deliveryOf(id: string) {
    let delivery = this.deliveries.get(id);
    if (!delivery) this.deliveries.set(id, (delivery = { terminals: {} }));
    return delivery;
  }

  /**
   * The preview terminal that lives now on that host, with the name and window title its chip and the question show;
   * null when none does. One preview at a time per host (the host's lock): at most one delivery matches. A delivery of
   * another host has its own locks (this Mac's and the host's): no conflict with it. `exceptId` skips one's own
   * delivery: its previous terminal is ended without a question, as before.
   */
  livePreviewOn(host: string, exceptId?: string): { id: string; label: string; address: string; title: string | undefined } | null {
    const list = terminals();
    for (const [other, delivery] of this.deliveries) {
      if (other === exceptId && delivery.host === host) continue;
      if (delivery.host !== undefined && delivery.host !== host) continue;
      const address = delivery.terminals.preview;
      if (address !== undefined && browserState(list, address) === "live") {
        return { id: other, label: other === "--main" ? "main" : other.split("/").at(-1) ?? other, address, title: delivery.previewTitle };
      }
    }
    return null;
  }

  /**
   * The preview terminal of another delivery that lives now on that host, with the name the question shows; null when
   * none does. One's own previous terminal is ended without a question, as before.
   */
  livePreviewOther(id: string, host: string): { id: string; label: string; address: string } | null {
    const found = this.livePreviewOn(host, id);
    return found === null ? null : { id: found.id, label: found.label, address: found.address };
  }

  /**
   * The chip of the preview that runs now on the project's host, drawn in the page's header next to « Lancer main »:
   * one preview at a time per host, so one chip says which ticket (or main) holds it. A click on the chip reopens its
   * terminal; « Arrêter» asks first, then ends it. Undefined on every other scope and while no preview lives. Only the
   * previews this console started are known here.
   */
  previewLiveChip(): NativeElement | undefined {
    const host = this.hostOnScreen();
    if (this.scope !== "project" || host === undefined) return undefined;
    const live = this.livePreviewOn(host);
    if (live === null) return undefined;
    return h_flex().flex_none().items_center().gap(10)
      .child(h_flex().id("preview-live").flex_none().h(32).px(14).items_center().gap(8).rounded(8).border_1().border_color("#262A33").bg("#20242D")
        .text_size(13).font_semibold().text_color("#C0C6CF").cursor_pointer().hover((s) => s.bg("#262B36"))
        .on_click((_e, _cx) => this.showTerminal(live.address, live.title ?? `Aperçu · ${live.label}`))
        .child(div().flex_none().w(8).h(8).rounded_full().bg("#4DD4AE"))
        .child(`Aperçu en cours : ${live.label}`))
      .child(h_flex().id("preview-stop").flex_none().h(32).px(14).items_center().rounded(8).border_1().border_color("#6B5218").bg("#2A2112")
        .text_size(13).font_semibold().text_color("#F1C25B").cursor_pointer().hover((s) => s.bg("#54461F"))
        .on_click((_e, cx) => this.previewStopAsk(live, host, cx))
        .child("Arrêter"));
  }

  /** The stop of the running preview, held for the operator's yes: the question banner asks before anything is ended. */
  previewStopAsk(live: { id: string; address: string; label: string }, host: string, cx: Context) {
    this.previewHeld = null;
    this.previewStopError = null;
    this.previewStopHeld = { id: live.id, host, address: live.address, label: live.label };
    cx.notify();
  }

  /**
   * The yes of the stop question: end the preview's terminal and wait for its process, then forget it. The host's run
   * stops its container and releases the lock on its way out (marked stopping, waited for by the next run).
   */
  previewStopYes(cx: Context) {
    const stop = this.previewStopHeld;
    this.previewStopHeld = null;
    if (stop === null) return;
    cx.notify();
    cx.spawn(async (cx) => {
      const ended = await this.endTerminal(stop.address);
      if (!ended || !(await this.waitTerminalEnded(stop.address))) {
        this.previewStopError = { text: `L’aperçu de ${stop.label} ne s’est pas arrêté : fermez sa fenêtre, puis réessayez.`, host: stop.host };
        cx.notify();
        return;
      }
      const delivery = this.deliveries.get(stop.id);
      if (delivery !== undefined && delivery.terminals.preview === stop.address) {
        delivery.terminals.preview = undefined;
        delivery.previewTitle = undefined;
      }
      cx.notify();
    });
  }

  /** Waits until that terminal has left Herdr's live list (its process exited, this Mac's preview lock released); false when the bound passes. */
  async waitTerminalEnded(address: string, attempts = 100): Promise<boolean> {
    for (let attempt = 0; attempt < attempts; attempt++) {
      if (browserState(terminals(), address) !== "live") return true;
      await new Promise((r) => setTimeout(r, 100));
    }
    return false;
  }

  /**
   * The gestures of the delivery, each in a terminal the operator sees, in a window over the console:
   * "Relire" runs `fetch` (the branches arrive in the operator's clone), "Voir" runs `preview` (fetch, then the web
   * project run on this machine after a yes, shown in the console's browser), "Livrer" runs `ship`, which asks for
   * confirmation in its terminal before signing. Both only for the ticket on screen; a window that starts once another
   * ticket is shown stays closed. Clicked again, Voir and Relire start afresh in place of the previous terminal; Livrer
   * shows its terminal again while it lives. Voir while another delivery's preview runs on the same host asks first
   * (previewHeldBanner): yes ends that preview, no starts nothing.
   */
  deliver(gesture: Gesture, detail: MissionDetail, cx: Context, replace = false) {
    const argv = detail.deliveryCommands?.[gesture];
    const id = ticketId(detail.host, detail.issueKey);
    const delivery = this.deliveryOf(id);
    if (!argv || delivery.starting) return;
    if (!isOnScreen(detail, this.requested, this.requestedHost)) {
      delivery.error = "Ce n’est pas le ticket affiché : rien n’est lancé.";
      cx.notify();
      return;
    }
    const stage = this.freshStage(detail);
    const allowed = gesture === "ship" ? canShip(detail, this.detailError !== "", stage) : gesture === "preview" ? canPreview(detail, stage) : canRead(detail, stage);
    if (!allowed) return; // never over a stale page
    // Voir while another delivery's preview runs on this host: the operator's yes before anything is ended.
    if (gesture === "preview" && !replace) {
      const other = this.livePreviewOther(id, detail.host ?? "");
      if (other !== null) {
        this.previewStopHeld = null;
        this.previewStopError = null;
        this.previewHeld = { id, host: detail.host ?? "", kind: "voir", detail };
        cx.notify();
        return;
      }
    }
    delivery.host = detail.host ?? "";
    // Livrer again while its terminal lives: that terminal comes back, never a second ship beside one that may be signing.
    const shipping = gesture === "ship" ? delivery.terminals.ship : undefined;
    if (shipping !== undefined && browserState(terminals(), shipping) === "live") return void this.showTerminal(shipping, this.deliveryTitle("ship", detail));
    delivery.starting = gesture;
    delivery.error = undefined;
    cx.notify();
    cx.spawn(async (cx) => {
      const failed = gesture === "fetch" ? "Le terminal de relecture n’a pas démarré : copiez les commandes ci-dessous."
        : gesture === "preview" ? "Le terminal de l’aperçu n’a pas démarré : copiez les commandes ci-dessous."
        : "Le terminal de livraison n’a pas démarré : copiez les commandes ci-dessous.";
      try {
        // Voir and Relire start afresh: the previous terminal of the same gesture is ended first (a preview's server with it).
        const previous = gesture === "ship" ? undefined : delivery.terminals[gesture];
        if (previous !== undefined && await this.endTerminal(previous)) delivery.terminals[gesture] = undefined;
        // A terminal of this machine's core, from the home folder, started without a parent: hc gives its address.
        const started = await hc(deliveryStart(argv, home()));
        const address = started.code === 0 ? (JSON.parse(started.stdout) as { address?: unknown }).address : undefined;
        if (typeof address === "string") {
          delivery.terminals[gesture] = address;
          if (gesture === "preview") delivery.previewTitle = this.deliveryTitle(gesture, detail);
          if (windowOpens(this.page, this.here(), id)) {
            // Voir: its window stays, the preview's terminal; its page opens in a browser of its own, outside the console.
            this.showTerminal(address, this.deliveryTitle(gesture, detail));
          }
        } else delivery.error = failed;
      } catch {
        delivery.error = failed;
      }
      delivery.starting = undefined;
      cx.notify();
    });
  }

  /**
   * Lancer main (spec 2026-12-14 §3): `forge preview --main --yes --host <host>` in a terminal over the console,
   * like Voir. One main preview at a time: the key is fixed, a second click ends the first's terminal. While another
   * delivery's preview runs on the same host, the operator's yes comes first (previewHeldBanner).
   */
  deliverMain(argv: string[], host: string, cx: Context, replace = false) {
    const id = "--main";
    const delivery = this.deliveryOf(id);
    if (delivery.starting) return;
    if (!replace) {
      const other = this.livePreviewOther(id, host);
      if (other !== null) {
        this.previewStopHeld = null;
        this.previewStopError = null;
        this.previewHeld = { id, host, kind: "main", argv };
        cx.notify();
        return;
      }
    }
    delivery.host = host;
    delivery.starting = "preview";
    delivery.error = undefined;
    cx.notify();
    cx.spawn(async (cx) => {
      const failed = "Le terminal de l’aperçu n’a pas démarré : copiez la commande ci-dessous.";
      try {
        const previous = delivery.terminals.preview;
        if (previous !== undefined && await this.endTerminal(previous)) delivery.terminals.preview = undefined;
        const started = await hc(deliveryStart(argv, home()));
        const address = started.code === 0 ? (JSON.parse(started.stdout) as { address?: unknown }).address : undefined;
        if (typeof address === "string") {
          delivery.terminals.preview = address;
          delivery.previewTitle = `Lancer main · ${argv[argv.length - 1] ?? ""}`;
          this.showTerminal(address, delivery.previewTitle);
        } else delivery.error = failed;
      } catch {
        delivery.error = failed;
      }
      delivery.starting = undefined;
      cx.notify();
    });
  }

  /**
   * The question a held preview gesture asks (spec 2026-12-14 §3), at the head of every page: another preview runs on
   * the same host, and starting this one ends it. Drawn only while that other preview still lives; ended by itself,
   * the question drops. Yes ends that terminal, waits for its process to exit, then starts the held gesture; No
   * starts nothing.
   */
  previewHeldBanner(): NativeElement[] {
    const button = (id: string, text: string, warn: boolean, act: (cx: Context) => void) =>
      h_flex().id(id).flex_none().h(28).px(12).items_center().rounded(8).border_1()
        .border_color(warn ? "#6B5218" : "#262A33").bg(warn ? "#54461F" : "#20242D").text_size(13).font_semibold()
        .text_color(warn ? "#F1C25B" : "#C0C6CF").cursor_pointer().hover((s) => s.bg("#262B36"))
        .on_click((_e, cx) => act(cx)).child(text);
    // The stop of the running preview, held for the operator's yes: drawn only while that preview still lives; ended
    // by itself, the question drops. Yes ends its terminal and waits for its process; No ends nothing.
    const stop = this.previewStopHeld;
    if (stop !== null) {
      const live = this.livePreviewOn(stop.host);
      if (live === null || live.address !== stop.address) this.previewStopHeld = null;
      else return [h_flex().id("preview-stop-held").flex_none().items_center().gap(10).px(14).py(8).rounded(9).border_1().border_color("#6B5218").bg("#2A2112")
        .child(div().text_size(13.5).text_color("#F1C25B").child(`Arrêter l’aperçu de ${stop.label} ?`))
        .child(button("preview-stop-yes", "Oui", true, (cx) => this.previewStopYes(cx)))
        .child(button("preview-stop-no", "Non", false, (cx) => { this.previewStopHeld = null; cx.notify(); }))];
    }
    // A stop that failed says so until the preview ends by itself or another stop is asked.
    const failed = this.previewStopError;
    if (failed !== null) {
      if (this.livePreviewOn(failed.host) === null) this.previewStopError = null;
      else return [h_flex().id("preview-stop-error").flex_none().items_center().gap(10).px(14).py(8).rounded(9).border_1().border_color("#6B5218").bg("#2A2112")
        .child(div().text_size(13.5).text_color("#F1C25B").child(failed.text))];
    }
    const held = this.previewHeld;
    if (held === null) return [];
    const other = this.livePreviewOther(held.id, held.host);
    if (other === null) { this.previewHeld = null; return []; }
    const label = held.kind === "main" ? "main" : held.detail.issueKey;
    return [h_flex().id("preview-held").flex_none().items_center().gap(10).px(14).py(8).rounded(9).border_1().border_color("#6B5218").bg("#2A2112")
      .child(div().text_size(13.5).text_color("#F1C25B").child(`Une preview tourne déjà (${other.label}). L’arrêter et lancer ${label} ?`))
      .child(button("preview-held-yes", "Oui", true, (cx) => this.previewHeldYes(cx)))
      .child(button("preview-held-no", "Non", false, (cx) => { this.previewHeld = null; cx.notify(); }))];
  }

  /** The yes of the held preview question: end the other preview, wait for its process, then start the held gesture. */
  previewHeldYes(cx: Context) {
    const held = this.previewHeld;
    this.previewHeld = null;
    if (held === null) return;
    cx.notify();
    cx.spawn(async (cx) => {
      const other = this.livePreviewOther(held.id, held.host);
      if (other !== null) {
        const ended = await this.endTerminal(other.address);
        const delivery = this.deliveries.get(other.id);
        if (delivery !== undefined) delivery.terminals.preview = undefined;
        if (!ended || !(await this.waitTerminalEnded(other.address))) {
          this.deliveryOf(held.id).error = "L’aperçu précédent ne s’est pas arrêté : fermez sa fenêtre, puis relancez.";
          cx.notify();
          return;
        }
      }
      // The host's run of the ended preview is marked stopping: its lock is waited for there, not refused over.
      if (held.kind === "main") this.deliverMain(held.argv, held.host, cx, true);
      else this.deliver("preview", held.detail, cx, true);
    });
  }

  /**
   * What stands under the delivery's buttons about Voir: what it does, or why it is greyed. A repository without a list
   * leads to the page that writes it, on that repository.
   */
  previewNote(detail: MissionDetail): NativeElement[] {
    const state = previewState(detail);
    const line = (text: string) => div().id("preview-note").px(10).mt(4).text_size(12.5).text_color("#9AA2AD").child(text);
    if (state === "ready") return [line("« Voir » relit, lance le projet sur votre machine, puis revient à la console sur son onglet du navigateur ; un nouveau « Voir » le relance.")];
    if (state === "none") return [line("« Voir » est grisé : ce ticket n’a pas de dépôt à lancer.")];
    const repository = detail.deliveryCommands!.previewRepository!;
    const host = detail.host;
    return [line(`« Voir » est grisé : le dépôt ${repository} n’a pas de liste de lancement que l’hôte puisse lire.`),
      ...(host ? [h_flex().px(10).mt(6).child(this.settingsButton("preview-open-settings", `Écrire la liste de ${repository}`, (cx) => {
        this.settingsTab = "preview";
        this.previewChoice.set(host, repository);
        this.navigate({ kind: "project", host, page: "settings" }, cx); // the project's own page: it shows that host's settings
      }))] : [])];
  }

  deliveryTitle(gesture: Gesture, detail: MissionDetail): string {
    return `${gesture === "fetch" ? "Relire" : gesture === "preview" ? "Voir" : "Livrer"} · ${detail.issueKey}${detail.host ? ` · ${detail.host}` : ""}`;
  }

  /** Shows a live terminal in a window over the console; the window's bar brings the operator back. Gives the window's id. */
  showTerminal(address: string, title: string): string {
    return openOverlay(terminalWindow(address, title));
  }

  /** `.dchip`: one executor at work, and what it builds. */
  executorChip(executor: string, doing = "", badge = "E", dot?: `#${string}`): NativeElement {
    return h_flex().h(30).pl(5).pr(10).gap(7).items_center().rounded(9).border_1().border_color("#262A33").bg("#20242D").text_size(13)
      .child(h_flex().flex_none().min_w(26).h(20).px(5).rounded(10).border_1().border_color("#6B6CF5").items_center().justify_center()
        .text_size(11).font_bold().text_color("#B7B8FF").child(badge))
      .child(executor)
      .when(doing, (el) => el.child(div().text_color("#9AA2AD").child(doing)))
      .when(dot !== undefined, (el) => el.child(div().flex_none().w(8).h(8).rounded_full().bg(dot!)));
  }

  /** A mission without sub-tasks, out of Pilot's split: its problems and the retry, or a plain line. */
  noPlanBody(detail: MissionDetail): NativeElement {
    const key = detail.issueKey;
    const problems = detail.problems ?? [];
    const retrying = this.retryHeld();
    const drawn = this.here();
    const retry = h_flex().id("retry").flex_none().h(40).px(18).items_center().rounded(10).border_1().border_color("#6B5218").bg("#54461F")
      .text_size(14.5).font_semibold().text_color("#F1C25B").child(retrying ? "Nouvel essai demandé…" : "Réessayer");
    const blocked = withoutPlan(detail) === "blocked";
    return h_flex().flex_1().min_h_0().gap(14).items_stretch().child(this.conversation("no-plan", [
      ...this.heading("LES SOUS-TÂCHES", blocked ? "Le ticket est bloqué" : "Aucune sous-tâche en cours",
        blocked ? "Aucune sous-tâche n’avance : voici ce que dit l’orchestrateur." : "Le runtime ne donne aucune sous-tâche pour ce ticket."),
      v_flex().mt(18).children(problems.map((problem) => this.line("!", problem.text,
        problem.retryAt ? `prochain essai à ${hour(problem.retryAt)}` : "aucun nouvel essai prévu", "fixed"))),
      ...this.retryWayOut(),
    ], blocked ? this.footer("un nouvel essai, ou voyez avec Pilot dans son terminal", retrying ? retry : retry.cursor_pointer().on_click((_event, cx) => this.retry(key, cx, drawn)))
      : this.footer("lui parler se fait dans le terminal de Pilot", this.pilotButton(detail))));
  }

  planBody(detail: MissionDetail): NativeElement {
    const plan = detail.plan;
    const tickets = plan?.tickets ?? [];
    const body = (left: NativeElement[], right: NativeElement) => h_flex().flex_1().min_h_0().gap(14).items_stretch()
      .child(v_flex().flex_1().min_w_0().h_full().gap(14).children(left)).child(right);

    if ((!plan || tickets.length === 0) && withoutPlan(detail) !== "splitting") return this.noPlanBody(detail);
    if (!plan || tickets.length === 0) {
      // Pilot is splitting: the sub-tasks show as it finds them (mockup 17).
      const found = plan?.found ?? [];
      const count = found.length === 0 ? "" : found.length === 1 ? " · 1 sous-tâche trouvée" : ` · ${found.length} sous-tâches trouvées`;
      const card = (label: string, title: string, text: string, foot: string, ghost = false) => {
        const el = v_flex().flex_1().min_w_0().gap(8).p(14).rounded(10).border_1().border_color("#262A33").bg(ghost ? CLEAR : "#1C2029")
          .child(div().font_family("JetBrains Mono").text_size(11).text_color("#9AA2AD").child(label))
          .when(title, (el) => el.child(div().text_size(15).font_semibold().text_color("#ffffff").child(title)))
          .when(text, (el) => el.child(div().text_size(13).text_color("#B3BAC4").child(text)))
          .child(div().mt(8).text_size(12.5).text_color("#C0C6CF").child(foot));
        return ghost ? el.border_dashed() : el;
      };
      return h_flex().flex_1().min_h_0().gap(14).items_stretch()
        .child(this.conversation("plan", [
          ...this.heading("LE PLAN", "Pilot découpe la spec en sous-tâches", "Rien à valider ici : le découpage s’affiche dès qu’il est complet."),
          this.waiting(`Pilot découpe${count}`),
          h_flex().mt(16).gap(12).items_stretch().children([
            ...found.map((ticket) => card(`SOUS-TÂCHE ${ticket.id}`, ticket.title, ticket.change, "trouvée")),
            card(`SOUS-TÂCHE ${found.length + 1}`, "", "", "Pilot cherche encore", true),
          ]),
        ], this.footer("vous pouvez quitter cette page, Pilot continue · lui parler se fait dans son terminal", this.pilotButton(detail))))
        .child(this.column("EN CE MOMENT", "plan-now", [
          div().px(10).text_size(20).font_semibold().text_color("#ffffff").child("Pilot découpe la spec"),
          div().px(10).mt(6).mb(8).text_size(13.5).text_color("#9AA2AD").child("Vous pouvez quitter cette page."),
          this.label("CE QU’IL FAIT"),
          this.line("✓", "Lit la spec validée", detail.spec ? `version ${detail.spec.version}` : "", "done"),
          this.line("●", "Découpe en sous-tâches", found.length ? `${found.length === 1 ? "1 sous-tâche trouvée" : `${found.length} sous-tâches trouvées`}, il continue` : ""),
          this.line("○", "Vérifie que chaque point de la spec est couvert"),
        ]));
    }

    const launched = plan.launched === true;
    // A split under review on a ticket prepared on a screen: approved or sent back from here, at the version shown.
    const splitWord = !launched && plan.version !== undefined ? this.preparedButtons(detail, "split", plan.version) : null;
    // Approved, on a host that separates approving from launching: the ticket is ready, and « Lancer » is its own gesture.
    const ready = !launched && detail.launchable === true && plan.validated === true && plan.changeAsked === undefined;
    const launchWord = ready && detail.offers?.launch === true ? this.launchControl(detail.issueKey, detail.host, "plan") : null;
    const atWork = executorsAtWork(detail.development?.tickets ?? []);
    const name = (id: string) => tickets.find((ticket) => ticket.id === id)?.key ?? `sous-tâche ${id}`;
    const banner = h_flex().h(76).flex_none().items_center().gap(16).px(22).rounded(12).border_1()
      // Launched is a success: green. Ready, it waits for the operator's word: the accent blue.
      .border_color(launched ? "#1F5C49" : "#6B6CF5").bg(launched ? "#10271F" : "#24254F")
      .child(h_flex().flex_none().w(38).h(38).rounded_full().items_center().justify_center().bg(launched ? "#1F3F35" : "#34357A")
        .text_color(launched ? "#4DD4AE" : "#B7B8FF").font_bold().child("✓"))
      .child(v_flex().flex_1().min_w_0()
        .child(div().text_size(20).font_semibold().text_color("#ffffff").child(
          launched ? `C’est parti : ${tickets.length === 1 ? "1 sous-tâche créée" : `${tickets.length} sous-tâches créées`}` : ready ? `Le ticket est prêt : ${subtasks(tickets.length)}` : `Le découpage est prêt : ${subtasks(tickets.length)}`))
        .child(div().mt(4).text_size(14).text_color(launched ? "#C0C6CF" : "#C0C6CF").truncate().child(
          launched ? "Le découpage est figé · la suite se passe dans Développement"
          : plan.changeAsked !== undefined ? "Pilot met le découpage à jour d’après votre demande"
          : plan.depositedInReview === true && plan.validated !== true ? `Version déposée par Pilot pendant la relecture, à relire : ${plan.note ?? ""}`
          : ready ? (this.launchError || this.pageNotice() || "Le lancer est un geste à part : rien ne part avant « Lancer »")
          : splitWord ? (this.pageNotice() || (detail.launchable === true ? "Votre accord rend le ticket prêt ; un changement fait réécrire le découpage" : "Votre accord lance le ticket ; un changement le fait réécrire"))
          : "Votre accord ou un changement se disent à Pilot, dans son terminal")))
      .when(!launched && plan.changeAsked !== undefined, (el) => el.child(this.offButton("Pilot met le découpage à jour…")))
      .when(!launched && plan.changeAsked === undefined, (el) => el.child(launchWord ?? splitWord ?? this.pilotButton(detail)));
    const changeForm = !launched && this.changeOpen === "split" && plan.version !== undefined && detail.offers?.change.split === plan.version
      ? this.changeForm(detail, "split", plan.version) : null;

    const teamRow = h_flex().h(32).flex_none().items_center().gap(8)
      .child(div().mr(4).text_size(17).font_semibold().child("Plan"))
      .children(atWork.map((one) => this.executorChip(one.executor)));
    const board = scrolledRow("plan-board", h_flex().items_stretch().gap(12)
      .children([...tickets.map((ticket) => this.ticketCard(ticket, plan)), ...this.closings(detail)]));

    const chosen = launched ? undefined : tickets.find((ticket) => ticket.id === this.ticket);
    const text = (value: string) => div().px(10).py(4).text_size(14).text_color("#EAEDF1").child(value);
    const right = launched ? this.column("LANCEMENT", "plan-side", [
      div().px(10).text_size(20).font_semibold().text_color("#ffffff").child("C’est parti"),
      div().px(10).mt(6).mb(8).text_size(13.5).text_color("#9AA2AD").child("Le découpage est approuvé. Le runtime confie chaque sous-tâche prête à un exécuteur libre."),
      this.label("CE QUI VIENT DE SE PASSER"),
      this.line("✓", "Spec et découpage approuvés", "avec Pilot", "done"),
      this.line("✓", tickets.length === 1 ? "1 sous-tâche créée" : `${tickets.length} sous-tâches créées`,
        branchesLine(tickets), "done"),
      ...(atWork.length ? atWork.map((one) => this.line("●", `${one.executor} construit ${name(one.ticketId)}`, tickets.find((ticket) => ticket.id === one.ticketId)?.title ?? ""))
        : detail.team === "unavailable" ? [this.line("!", nobodyAtWork(detail.team), "qui tient chaque sous-tâche n’est pas connu", "fixed")]
        : [this.line("○", "L’orchestrateur confie la première sous-tâche dès qu’un exécuteur est libre")]),
      this.label("ET MAINTENANT"),
      this.line("", "Vous pouvez quitter. Une demande d’un exécuteur ou une sous-tâche bloquée s’affiche dans Développement."),
    ]) : chosen ? this.column(`SOUS-TÂCHE ${tickets.indexOf(chosen) + 1} SUR ${tickets.length}`, "plan-side", [
      div().px(10).text_size(20).font_semibold().text_color("#ffffff").child(chosen.title),
      ...(chosen.change ? [this.label("CE QUE ÇA CHANGE"), text(chosen.change)] : []),
      ...(chosen.how ? [this.label("COMMENT"), text(chosen.how)] : []),
      ...(chosen.covers.length ? [this.label("COUVRE, DANS LA SPEC"), ...chosen.covers.map((line) => this.line("✓", line, "", "done"))] : []),
      ...(chosen.after.length ? [this.label("ATTEND"), ...chosen.after.map((id) => this.line("→", `La sous-tâche ${id}`, tickets.find((ticket) => ticket.id === id)?.title ?? ""))] : []),
    ]) : this.column("LE DÉCOUPAGE", "plan-side", [
      div().px(10).text_size(20).font_semibold().text_color("#ffffff").child(subtasks(tickets.length)),
      div().px(10).mt(6).mb(8).text_size(13.5).text_color("#9AA2AD").child("Écrites par Pilot d’après la spec. Un clic sur une sous-tâche pour la lire."),
      ...tickets.map((ticket, index) => this.line(String(index + 1), ticket.title, ticket.after.length ? `après ${ticket.after.join(", ")}` : "")),
      ...(plan.advice ? [this.label("CONSEIL"), text(plan.advice)] : []),
    ]);

    return v_flex().flex_1().min_h_0().gap(14).child(banner)
      .when(changeForm !== null, (el) => el.child(changeForm!))
      .child(body([v_flex().flex_1().min_h_0().gap(16).px(24).pt(20).pb(18).rounded(12).border_1().border_color("#262A33").bg("#1C2029").child(teamRow).child(board)], right));
  }

  // ---- the development (mockup develop, states 1dev-01 to 1dev-17; etats/07) --
  // No Lead: the runtime's orchestrator hands each sub-task to a free executor by itself.
  developBody(detail: MissionDetail, page: "develop" | "test" | "validate" = "develop"): NativeElement {
    const key = detail.issueKey;
    // The ticket this drawing shows, and its host: a gesture of its buttons writes for it, and only while it is on screen.
    const drawn = this.here();
    const drawnHost = this.onHost();
    const plan = detail.plan!;
    const tickets = plan.tickets;
    const work = detail.development;
    // A request the ledger knows answered from here is answered, whatever an older reading of the mission shows.
    const requests = this.answeredFromHere(work?.requests ?? []);
    const runOf = (ticket: PlanTicket) => work?.tickets.find((run) => run.id === ticket.id);
    const name = (ticket: PlanTicket) => ticket.key ?? `sous-tâche ${ticket.id}`;
    const held = new Map(tickets.map((ticket) => [ticket.id, subtaskState(ticket, runOf(ticket), requests)]));
    const accepted = tickets.filter((ticket) => held.get(ticket.id) === "done").length;
    const count = doneCount(tickets.map((ticket) => held.get(ticket.id)!));
    const target = (ticket: PlanTicket) => fixTarget(ticket, tickets);
    const open = requests.find((request) => request.answer === undefined);
    // What the page shows: a picked card, the conversation of the request on screen, or the board (see pageView).
    const chosen = tickets.find((ticket) => ticket.id === this.ticket);
    const shown = requestOnScreen(requests, this.asked, this.askedExplicit);
    const view = pageView({ chosen: chosen !== undefined, request: shown !== undefined, away: this.away });
    const about = (request: Request) => tickets.find((ticket) => ticket.id === request.ticketId);
    const active = tickets.filter((ticket) => held.get(ticket.id) === "running");
    const atWork = executorsAtWork(work?.tickets ?? []);
    // Time actually spent, as far as the steps carry times: the runtime gives no estimate to compare it with.
    const time = (work?.tickets ?? []).reduce((sum, run) => sum + run.steps.reduce((total, step) => total + spent(step), 0), 0);
    const doing: Record<SubtaskState, string> = { todo: "à faire", running: "en cours", waiting: "vous attend", done: "terminée" };
    // A sub-task that waits for its replacement on its base is never shown as work to do: it says what it waits for.
    const saying = (ticket: PlanTicket, state: SubtaskState) => (ticket.waits ? waitsText(ticket.waits, runOf(ticket)?.executor) : doing[state]);
    // A fix is named as the fix of its target.
    const label = (ticket: PlanTicket) => (target(ticket) ? `correctif de ${target(ticket)}` : ticket.title);
    const who = (ticket: PlanTicket) => runOf(ticket)?.executor ?? "un exécuteur";
    const next = "l’orchestrateur lance les suivantes dès qu’un exécuteur est libre";
    const spinner = () => div().text_size(16).frames(["⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧", "⠇", "⠏"], 90);
    const SPIN = "spinner"; // the banner draws its spinner when shown: an element is never kept in a value
    const problem = detail.problems?.[0];
    // A retry on its way, whose result is unknown, or acknowledged and not read back yet: no second one (`retry`).
    const retrying = this.retryHeld();
    const runs = detail.qaRuns ?? [];
    const qa = qaStatus(detail.stage, runs, open !== undefined);
    const pilot = this.pilotTerminalOf(detail);
    type Button = [string, string, (cx: Context) => void];
    type Banner = ["blue" | "amber" | "green" | "human", string, string, string, Button | null];
    const toValidate = (cx: Context) => { this.tab = "validate"; this.choices++; this.ticket = ""; cx.notify(); };
    const testBanner = (): Banner => qa.state === "waiting" ? ["amber", "◆", "Le test attend votre réponse", count, null]
      : qa.state === "running" ? ["blue", SPIN, `Test en cours : ${ordinal(qa.pass)} passage`,
        [qa.pass > 1 && runs[qa.pass - 2]?.verdict === "ko" ? `Le ${ordinal(qa.pass - 1)} a trouvé un défaut` : "", count].filter(Boolean).join(" · "), null]
      : qa.state === "ok" ? ["green", "✓", `Test réussi${qa.pass > 1 ? ` au ${ordinal(qa.pass)} passage` : ""}`, "La suite est à l’étape Valider : relire, puis livrer",
        ["see-validate", "Valider", toValidate]]
      : qa.state === "ko" ? ["amber", "✗", `Le ${ordinal(qa.pass)} passage a trouvé un défaut`,
        detail.delivery === "held" ? "Retenu : le runtime ne relance plus le test · voyez avec Pilot, dans son terminal" : "Le test repasse quand les correctifs sont prêts", null]
      : ["blue", "▶", "Le test n’a pas commencé", "La QA du runtime teste le haut de la pile quand toutes les sous-tâches sont terminées", null];
    // One branch and one PR per implementation: a fix lives on its target's branch.
    const implementations = implementationsOf(tickets);
    const branches = implementations.filter((ticket) => runOf(ticket)?.branch).length;
    const delivery = this.deliveryOf(ticketId(detail.host, detail.issueKey));
    const shippable = canShip(detail, this.detailError !== "", this.freshStage(detail));
    const readable = canRead(detail, this.freshStage(detail));
    const previewable = canPreview(detail, this.freshStage(detail));
    const [drawnKey, drawnFor] = [this.requested, this.ticketProject()];
    const validateBanner = (): Banner => detail.delivery === "held" ? ["amber", "!", "Retenu : le test a échoué",
        "Le runtime ne relance plus le test : voyez avec Pilot, dans son terminal", pilot ? ["open-pilot", "Ouvrir le terminal de Pilot", () => {
          if (!this.within(detail.host) || !this.stillOn(drawnKey, drawnFor)) return; // drawn before its server left or another was chosen
          this.openPilot(pilot, `Pilot · ${detail.pilotTerminal?.machine ?? ""}`);
          this.leavePilot();
        }] : null]
      : detail.delivery === "human-review" ? ["human", "!", "À vous : relisez, puis livrez",
        `Test réussi${qa.pass > 1 ? ` au ${ordinal(qa.pass)} passage` : ""} · ${branches === 1 ? "1 branche prête" : `${branches} branches prêtes`} · rien n’est poussé sans vous`,
        readable ? ["fetch", "Relire", (cx) => this.deliver("fetch", detail, cx)] : null]
      : detail.delivery === "pr-review" ? ["green", "✓", "Livré : les PR attendent votre fusion", awaitingMerge(detail.pullRequests), null]
      : detail.stage === "validate" ? ["green", "✓", "Terminé", "Toutes les PR sont fusionnées", null]
      : ["blue", "○", "La validation vient après le test", "Vous relirez, puis vous livrerez en PR", null];

    // One message at a time, the first that applies (mockup README, "Le bandeau").
    // A blocking problem and an open request each keep their button: neither hides the other.
    const toRequest: Button | null = open ? ["see-request", "Répondre", (cx) => { this.ticket = ""; this.away = false; this.asked = open.id; this.askedExplicit = false; this.clear(); cx.notify(); }] : null;
    const toRetry: Button = ["retry", "Réessayer", (cx) => this.retry(key, cx, drawn)];
    const buttons = bannerActions({ problem: problem !== undefined, open: open !== undefined, conversation: view === "conversation", retrying: retrying || this.busy() })
      .map((one) => (one === "retry" ? toRetry : toRequest!));
    const [tone, sign, title, sub, action]: Banner =
      problem ? ["amber", retrying ? SPIN : "!", `Bloqué : ${problem.text}`,
        [problem.retryAt ? `Prochain essai à ${hour(problem.retryAt)}` : "Aucun nouvel essai prévu",
          (detail.problems?.length ?? 0) > 1 ? `${detail.problems!.length} blocages` : "", count].filter(Boolean).join(" · "),
        null]
      : open ? ["human", "!", `À vous : une demande ${ASKERS[open.from]}${about(open) ? ` sur ${name(about(open)!)}` : ""}`,
        `${about(open) ? `${name(about(open)!)} attend votre réponse · ` : ""}${count}`,
        null]
      : page === "test" ? testBanner()
      : page === "validate" ? validateBanner()
      // The ticket is being replaced on its base: said before anything that would read as work to do or as finished.
      : detail.replacement ? ["blue", detail.replacement.state === "recheck" ? "○" : SPIN, replacementText(detail.replacement), `${count} · ${detail.replacement.waitsForExecutor ? "l’orchestrateur attend un exécuteur libre" : next}`, null]
      : !work ? ["blue", SPIN, "L’orchestrateur prépare la première sous-tâche", `Le découpage est approuvé · ${next}`, null]
      : accepted === tickets.length ? ["green", "✓", tickets.length === 1 ? "La sous-tâche est terminée" : `Les ${tickets.length} sous-tâches sont terminées`,
        "La QA du runtime teste ensuite le haut de la pile", null]
      : active.length ? ["blue", SPIN, `En cours : ${who(active[0]!)} ${target(active[0]!) ? `corrige ${target(active[0]!)}` : `construit ${name(active[0]!)}`}`
        + (active.length > 1 ? ` (+${active.length - 1})` : ""), `${count} · ${next}`, null]
      : ["blue", SPIN, count[0]!.toUpperCase() + count.slice(1), next[0]!.toUpperCase() + next.slice(1), null];
    const [edge, back, disc, ink, soft] = tone === "blue" ? ["#6B6CF5", "#24254F", "#34357A", "#B7B8FF", "#C0C6CF"] as const
      : tone === "human" ? ["#6B2B2E", "#1F1214", "#3A1B1D", "#FF9B94", "#C9B3B1"] as const // the red of "À toi" in the side column
      : tone === "amber" ? ["#6B5218", "#2A2112", "#54461F", "#F1C25B", "#C0C6CF"] as const : ["#1F5C49", "#10271F", "#1F3F35", "#4DD4AE", "#C0C6CF"] as const;
    // Functions: the board, its banner and its column are built only when shown, never for the conversation of a request.
    const banner = () => h_flex().h(76).flex_none().items_center().gap(16).px(22).rounded(12).border_1().border_color(edge).bg(back)
      .child(h_flex().flex_none().w(38).h(38).rounded_full().items_center().justify_center().bg(disc).text_color(ink).font_bold().child(sign === SPIN ? spinner() : sign))
      .child(v_flex().flex_1().min_w_0()
        .child(div().text_size(20).font_semibold().text_color("#ffffff").truncate().child(title))
        .child(div().mt(4).text_size(14).text_color(this.pageNotice() ? "#F1C25B" : soft).truncate().child(this.pageNotice() || sub)))
      .children([...buttons, ...(action && !buttons.length ? [action] : [])].map(([id, label, act]) => h_flex().id(id).flex_none().h(46).px(22).items_center().rounded(10).border_1()
        .border_color(edge).bg(disc).text_size(15).font_semibold().text_color(ink).cursor_pointer().on_click((_event, cx) => act(cx)).child(label)));

    const pick = (id: string, cx: Context) => {
      this.ticket = this.ticket === id ? "" : id;
      cx.notify();
    };
    const crew = planExecutors(this.hostLists.get(detail.host ?? "")?.team, detail.issueKey);
    // Where the ticket stands among the Plan's columns (0: the lines' names): its first sub-task not done, else Valider's step.
    const closingNow = detail.delivery || detail.stage === "validate" ? 2 : qa.state !== "none" ? 1 : 0;
    const firstOpen = tickets.findIndex((ticket) => held.get(ticket.id) !== "done");
    const columnsCount = 1 + tickets.length + 3;
    const standsAt = firstOpen >= 0 ? 1 + firstOpen : 1 + tickets.length + closingNow;
    // Opened, or moved to another step: that column comes into view by itself, once; the arrows then move from it.
    const shownKey = `${ticketId(detail.host, detail.issueKey)}:${standsAt}`;
    if (this.planShown !== shownKey) {
      this.planShown = shownKey;
      this.planAt = standsAt;
      this.planScroll?.scroll_to_item(standsAt);
    }
    const slide = (id: string, sign: string, by: number) => h_flex().id(id).flex_none().w(30).h(30).rounded(15).items_center().justify_center().border_1().border_color("#6B6CF5").bg("#2A2B5E")
      .text_size(16).font_semibold().text_color("#ffffff").cursor_pointer().hover((style) => style.bg("#34367A"))
      .on_click((_event, cx) => {
        this.planAt = Math.max(0, Math.min(columnsCount - 1, this.planAt + by));
        this.planScroll?.scroll_to_item(this.planAt);
        cx.notify();
      })
      .child(sign);
    const row = () => h_flex().min_h(32).w_full().min_w_0().flex_none().flex_wrap().items_center().gap(8)
      .child(div().mr(4).text_size(17).font_semibold().child("Plan"))
      // Every executor of the forge with what it holds (forge's team); while the team is not read, those seen at work.
      .children(crew.length ? crew.map((one) => this.executorChip(one.name, one.doing, one.badge,
        one.tone === "working" ? "#6B6CF5" : one.tone === "human" ? "#FF5F57" : one.tone === "problem" ? "#F1C25B" : "#6F7883"))
        : atWork.map((one) => {
          const ticket = tickets.find((candidate) => candidate.id === one.ticketId);
          return this.executorChip(one.executor, ticket ? `${name(ticket)} ${saying(ticket, held.get(ticket.id)!)}` : "");
        }))
      .when(crew.length === 0 && atWork.length === 0, (el) => el.child(div().text_size(13).text_color("#9AA2AD").child(nobodyAtWork(detail.team))))
      .child(div().flex_1())
      // The time spent, always at the right (V4's `.estc`): it opens "En ce moment". Forge dates the steps this machine saw; none, a dash.
      .child(h_flex().id("develop-now").h(30).px(11).gap(8).items_center().rounded(9).border_1().border_color(this.ticket ? "#262A33" : "#6B6CF5").bg("#20242D")
        .cursor_pointer().on_click((_event, cx) => { this.ticket = ""; cx.notify(); })
        .child(div().font_family("JetBrains Mono").text_size(13).font_semibold().text_color("#ffffff").child(time > 0 ? duration(time) : "—"))
        .child(div().text_size(12).text_color("#9AA2AD").child("temps passé")))
      // The arrows (V4's blue ones): one column of the Plan to the left, one to the right.
      .child(slide("develop-left", "‹", -1)).child(slide("develop-right", "›", 1));
    // The macro line (V4's `.mac`), between the header and the cards: each group with its count and time, then Valider.
    const groups = macroGroups(tickets);
    const groupTime = (group: MacroGroup) => (work?.tickets ?? []).filter((run) => group.ids.includes(run.id)).reduce((sum, run) => sum + run.steps.reduce((total, step) => total + spent(step), 0), 0);
    const groupDone = (group: MacroGroup) => group.ids.filter((id) => held.get(id) === "done").length;
    const picked = groups.find((group) => this.ticket === `#${group.key}`);
    const macroChip = (id: string, mark: string, title: string, sub: string, tone: "done" | "active" | "todo" | "valider", on: boolean, act: (cx: Context) => void) => {
      const [edge, fill, ink]: [`#${string}`, `#${string}`, `#${string}`] = tone === "done" ? ["#1F5C49", "#10271F", "#4DD4AE"] : tone === "active" ? ["#6B6CF5", "#24254F", "#B7B8FF"]
        : tone === "valider" ? ["#3A4049", "#1B1F2B", "#A9B4FF"] : ["#262A33", "#20242D", "#9AA2AD"];
      return v_flex().id(id).flex_none().min_w(200).h(50).px(12).justify_center().gap(2).rounded(9).border_1().border_color(on ? "#E6E9ED" : edge).bg(fill)
        .when(tone === "valider", (el) => el.border_dashed()).cursor_pointer().on_click((_event, cx) => act(cx))
        .child(h_flex().items_center().gap(7)
          .child(h_flex().flex_none().min_w(18).h(18).px(4).rounded(9).border_1().border_color(ink).items_center().justify_center().text_size(10.5).font_bold().text_color(ink).child(mark))
          .child(div().flex_1().min_w_0().truncate().text_size(13.5).font_semibold().text_color("#ffffff").child(title)))
        .child(div().truncate().text_size(11.5).text_color("#9AA2AD").child(sub));
    };
    const arrow = () => div().flex_none().text_size(12).text_color("#4A515B").child("→");
    const macro = () => h_flex().id("develop-macro").w_full().min_w_0().flex_none().flex_wrap().items_center().gap(8)
      .children(groups.flatMap((group, index) => {
        const done = groupDone(group);
        const spentHere = groupTime(group);
        const tone = done === group.ids.length ? "done" : group.ids.some((id) => held.get(id) !== "todo") ? "active" : "todo";
        return [macroChip(`macro-${index + 1}`, tone === "done" ? "✓" : String(index + 1), group.name,
          [`${done} sur ${group.ids.length}`, spentHere > 0 ? duration(spentHere) : ""].filter(Boolean).join(" · "), tone, picked === group, (cx) => pick(`#${group.key}`, cx)), arrow()];
      }))
      .child(macroChip("macro-valider", "✓", "Valider", "QA, puis votre relecture", "valider", this.ticket === "@review", (cx) => pick("@review", cx)));

    // The steps this machine saw (build or fix, with their times); the sub-task's state is the runtime's status.
    const work_ = (run: TicketRun) => run.steps.filter((step) => step.kind !== "review");
    const stepLine = (run: TicketRun, step: TicketStep) => {
      const running = !step.endedAt;
      const holder = run.executor ?? "Un exécuteur";
      const text = step.kind === "fix" ? (running ? `${holder} corrige` : "Correction") : (running ? `${holder} construit` : "Construction");
      const [mark, color] = running ? ["●", "#6B6CF5"] as const : ["✓", "#4DD4AE"] as const;
      return h_flex().items_center().gap(7).text_size(12.5).text_color(running ? "#ffffff" : "#C0C6CF")
        .child(div().flex_none().w(12).text_size(10).text_color(color).child(mark)).child(div().flex_1().min_w_0().truncate().child(text))
        .when(spent(step) > 0, (el) => el.child(div().flex_none().text_color("#9AA2AD").child(duration(spent(step)))));
    };
    const card = (ticket: PlanTicket) => {
      const state = held.get(ticket.id)!;
      const run = runOf(ticket);
      const last = run ? work_(run).at(-1) : undefined;
      const on = this.ticket === ticket.id;
      const [border, fill]: [`#${string}`, `#${string}`] = state === "waiting" ? ["#6B5218", "#2A2112"] : state === "done" ? ["#1F5C49", "#10271F"]
        : state === "todo" ? ["#262A33", "#1C2029"] : ["#6B6CF5", "#24254F"];
      const holder: [string, `#${string}`, `#${string}`] = state === "waiting" ? ["Vous", "#F1C25B", "#54461F"]
        : state === "running" ? [executorBadge(run?.executor), "#B7B8FF", "#34357A"] : state === "done" ? ["✓", "#4DD4AE", "#10271F"] : ["●", "#6F7883", CLEAR];
      const total = run ? work_(run).reduce((sum, step) => sum + spent(step), 0) : 0;
      const shown = state === "done" ? total : state === "running" && last ? spent(last) : 0;
      const section = (label: string, lines: NativeElement[]) => v_flex().mt(8).pt(10).gap(4).border_t_1().border_color("#262A33")
        .child(div().mb(1).text_size(10.5).font_semibold().text_color("#6F7883").child(label)).children(lines);
      return v_flex().id(`ticket-${ticket.id}`).flex_none().w(CARD_W).h(CARD_H).gap(6).px(15).py(14).rounded(10).border_1().border_color(on || picked?.ids.includes(ticket.id) ? "#E6E9ED" : border).bg(fill)
        .cursor_pointer().on_click((_event, cx) => pick(ticket.id, cx))
        .child(h_flex().flex_none().min_h(20).items_center().gap(6).text_size(11).text_color("#9AA2AD")
          .child(div().flex_none().font_semibold().text_color("#C0C6CF").child(String(tickets.indexOf(ticket) + 1)))
          .child(div().font_family("JetBrains Mono").child(ticket.key && ticket.key !== ticket.id ? `${ticket.id} · ${ticket.key}` : ticket.id)).child(div().flex_1())
          .when(target(ticket) !== undefined, (el) => el.child(div().text_color("#F1C25B").child(`correctif de ${target(ticket)}`)))
          .when(!target(ticket) && ticket.after.length > 0 && state === "todo", (el) => el.child(div().text_color("#6F7883").child(`après ${ticket.after.join(", ")}`))))
        .child(div().text_size(15.5).font_semibold().text_color("#ffffff").child(ticket.title))
        .child(h_flex().flex_none().items_center().gap(7).text_size(13).font_semibold().text_color(holder[1])
          .child(h_flex().flex_none().min_w(20).h(18).px(5).rounded(9).bg(holder[2]).items_center().justify_center().text_size(10.5).child(holder[0]))
          .child(div().flex_1().child(state === "running" && run?.executor ? `${run.executor} ${target(ticket) ? "corrige" : "construit"}`
            : saying(ticket, state).replace(/^./, (first) => first.toUpperCase())))
          .when(shown > 0, (el) => el.child(div().font_normal().text_color("#9AA2AD").child(duration(shown)))))
        // The code is done; what the ticket waits for now is the pull request: said on the card, as forge sync read it.
        .when(detail.delivery === "pr-review" && !target(ticket), (el) => {
          const said = pullRequestSaid(detail.pullRequests?.find((pr) => pr.subtask === ticket.id), run?.pr);
          return el.child(div().text_size(12.5).text_color(toneColor(said.tone)).child(said.text));
        })
        .child(v_flex().id(`ticket-text-${ticket.id}`).flex_1().min_h_0().overflow_y_scrollbar().gap(6)
          // No text on a card (Mission Control V4): what it changes and what it covers are in the column, on a click.
          .when(run !== undefined && work_(run).length > 0, (el) => el.child(section("ÉTAPES", work_(run!).map((step) => stepLine(run!, step))))))
        // The foot (V4's `.ft`): who holds or held it, and its branch.
        .when(run?.executor !== undefined || !!run?.branch, (el) => el.child(h_flex().flex_none().pt(8).gap(7).items_center().border_t_1().border_color("#262A33").text_size(11).text_color("#9AA2AD")
          .when(run?.executor !== undefined, (foot) => foot.child(h_flex().flex_none().min_w(22).h(17).px(5).rounded(9).border_1().border_color("#6B6CF5").items_center().justify_center()
            .text_size(10).font_bold().text_color("#B7B8FF").child(executorBadge(run?.executor))))
          .child(div().flex_1().min_w_0().truncate().font_family("JetBrains Mono").child(run?.branch ?? ""))));
    };
    // The line (V4): a column per step, sub-task after sub-task then the three of "Valider"; a line per executor at work,
    // a single one otherwise. Cards keep one size: the space under the last line stays empty.
    const lanes = Math.max(1, atWork.length);
    const current = tickets.findIndex((ticket) => held.get(ticket.id) !== "done");
    const band = (text: string, now: boolean) => v_flex().flex_none().w(CARD_W).h(22).justify_between()
      .child(div().truncate().text_size(11).font_bold().text_color(now ? "#B7B8FF" : "#9AA2AD").child(text))
      .child(div().h(2).w_full().rounded(1).bg(now ? "#6B6CF5" : "#2E333D"));
    const laneLabel = (lane: number) => {
      const mine = tickets.filter((ticket) => laneOf(ticket.id, atWork) === lane);
      const done = mine.filter((ticket) => held.get(ticket.id) === "done").length;
      const spentHere = (work?.tickets ?? []).filter((run) => mine.some((ticket) => ticket.id === run.id)).reduce((sum, run) => sum + run.steps.reduce((total, step) => total + spent(step), 0), 0);
      const holder = atWork[lane];
      const waits = mine.find((ticket) => held.get(ticket.id) === "waiting");
      const running = holder ? tickets.find((ticket) => ticket.id === holder.ticketId) : undefined;
      return v_flex().flex_none().w(LANE_W).h(CARD_H).justify_center().gap(4).text_size(12.5).text_color("#9AA2AD")
        .child(div().text_size(14).font_semibold().text_color("#ffffff").child(holder ? holder.executor : `Ligne ${lane + 1}`))
        .child(div().child(`${done} sur ${mine.length} ${done > 1 ? "terminées" : "terminée"}`))
        .when(spentHere > 0, (el) => el.child(div().child(duration(spentHere))))
        .when(waits !== undefined, (el) => el.child(div().text_color("#FF9B94").child(`attend votre réponse sur ${name(waits!)}`)))
        .when(waits === undefined && running !== undefined, (el) => el.child(div().text_color("#B7B8FF").child(`${target(running!) ? "corrige" : "construit"} ${name(running!)}`)));
    };
    const empty = () => div().flex_none().w(CARD_W).h(CARD_H);
    const closing = this.closings(detail, this.ticket, (id, cx) => pick(`@${id}`, cx));
    // The Plan as columns, so the page can bring one into view: the lines' names, a column per sub-task, then Valider's three.
    const column_ = (head: NativeElement, cells: NativeElement[]) => v_flex().flex_none().gap(12).child(head).children(cells);
    const board = () => {
      const row_ = h_flex().items_start().gap(12)
        .child(column_(div().flex_none().w(LANE_W).h(22), Array.from({ length: lanes }, (_unused, lane) => laneLabel(lane))))
        .children(tickets.map((ticket, index) => column_(band(`ÉTAPE ${index + 1}${index === current ? " · MAINTENANT" : ""}`, index === current),
          Array.from({ length: lanes }, (_unused, lane) => laneOf(ticket.id, atWork) === lane ? card(ticket) : empty()))))
        .children(["REBASE", "QA", "RELECTURE"].map((text, index) => column_(band(`VALIDER · ${text}`, current < 0 && index === closingNow),
          Array.from({ length: lanes }, (_unused, lane) => lane === 0 ? closing[index]! : empty()))));
      return scrolledRow("develop-board", this.planScroll ? row_.track_scroll(this.planScroll) : row_);
    };

    const text = (value: string) => div().px(10).py(4).text_size(14).text_color("#EAEDF1").child(value);
    const sent = shown !== undefined && writeState(writes(), this.answerKey({ kind: "request", id: shown.id }), Date.now()) === "sending";
    // `typed`: the text comes from the field; a button's choice leaves a draft in place until the engine accepts it.
    const answer = (request: Request, said: string, cx: Context, typed?: DraftTarget) => {
      if (!this.stillDrawn(drawn)) return void cx.notify(); // another ticket or host on screen since: nothing goes
      // The request on screen now, as the next drawing will show it: another chosen since this drawing sends nothing.
      // Read as the drawing reads it: the answers the ledger knows delivered from here applied (`answeredFromHere`).
      const live = this.detail ? requestOnScreen(this.answeredFromHere(this.detail.development?.requests ?? []), this.asked, this.askedExplicit) : undefined;
      if (live?.id !== request.id) return void cx.notify();
      this.send("requests.answer", { issueKey: key, ...drawnHost, requestId: request.id, text: said }, cx, typed ? "reply" : undefined, typed);
    };
    const side = () => chosen ? (() => {
      const run = runOf(chosen);
      return this.column(`SOUS-TÂCHE ${tickets.indexOf(chosen) + 1} SUR ${tickets.length}`, "develop-side", [
        div().px(10).text_size(20).font_semibold().text_color("#ffffff").child(chosen.title),
        div().px(10).mt(6).text_size(13.5).text_color("#9AA2AD").child([saying(chosen, held.get(chosen.id)!), target(chosen) ? `correctif de ${target(chosen)}` : ""].filter(Boolean).join(" · ")),
        ...(chosen.change ? [this.label("CE QUE ÇA CHANGE"), text(chosen.change)] : []),
        ...(chosen.how ? [this.label("COMMENT"), text(chosen.how)] : []),
        ...(chosen.covers.length ? [this.label("COUVRE, DANS LA SPEC"), ...chosen.covers.map((line) => this.line("✓", line, "", "done"))] : []),
        ...(run?.executor ? [this.label("TENUE PAR"), this.line("E", run.executor, "un exécuteur du runtime")] : []),
        ...(run ? [
          this.label("DÉROULÉ"),
          ...work_(run).map((step) => this.line(!step.endedAt ? "●" : "✓",
            `${hour(step.startedAt)} · ${step.kind === "fix" ? "Correction" : "Construction"} · ${duration(spent(step))}`,
            [step.summary, step.commit ? `commit ${step.commit.slice(0, 7)}` : ""].filter(Boolean).join(" · "), !step.endedAt ? "todo" : "done")),
          this.label("CODE"),
          target(chosen) ? this.line("⑂", run.branch || `la branche de ${target(chosen)}`, `sur la branche de ${target(chosen)} · pas de PR à lui`)
            : this.line("⑂", run.branch || "branche pas encore connue", run.pr ? `PR #${run.pr.number}` : "pas encore livrée"),
        ] : []),
      ]);
    })() : (() => {
      const events = (work?.tickets ?? []).flatMap((run) => {
        const ticket = tickets.find((candidate) => candidate.id === run.id);
        const label = ticket ? name(ticket) : `sous-tâche ${run.id}`;
        return work_(run).map((step) => ({ at: step.startedAt,
          text: step.kind === "fix" ? `Correction ${ticket && target(ticket) ? `de ${target(ticket)} ` : ""}commencée` : `${label} commencée${run.executor && !step.endedAt ? ` par ${run.executor}` : ""}` }));
      }).sort((a, b) => b.at.localeCompare(a.at)).slice(0, 8);
      const answered = requests.filter((request) => request.answer !== undefined);
      return this.column("EN CE MOMENT", "develop-side", [
        div().px(10).font_family("JetBrains Mono").text_size(26).font_medium().text_color("#ffffff").child(duration(time)),
        div().px(10).mt(4).text_size(13.5).text_color("#9AA2AD").child(`temps passé · ${count}`),
        ...(detail.problems?.length ? [this.label("BLOCAGES"), ...detail.problems.map((one) =>
          this.line("!", one.text, one.retryAt ? `prochain essai à ${hour(one.retryAt)}` : "aucun nouvel essai prévu", "fixed"))] : []),
        this.label("QUI TRAVAILLE"),
        ...(atWork.length ? atWork.map((one) => {
          const ticket = tickets.find((candidate) => candidate.id === one.ticketId);
          return this.line("E", one.executor, ticket ? `${name(ticket)} ${saying(ticket, held.get(ticket.id)!)}` : "");
        }) : detail.team === "unavailable" ? [this.line("!", nobodyAtWork(detail.team), "qui tient chaque sous-tâche n’est pas connu", "fixed")]
        : [this.line("○", nobodyAtWork(detail.team), accepted === tickets.length ? "toutes les sous-tâches sont terminées" : next)]),
        ...(events.length ? [this.label("ACTIVITÉ RÉCENTE"), ...events.map((event) => h_flex().px(10).py(4).gap(12).text_size(13.5)
          .child(div().flex_none().font_family("JetBrains Mono").text_size(12.5).text_color("#9AA2AD").child(hour(event.at))).child(div().flex_1().min_w_0().child(event.text)))] : []),
        ...(answered.length ? [this.label("VOS RÉPONSES"), ...answered.map((request) => this.line("✓", request.answer!, request.text, "done")
          .id(`answered-${request.id}`).cursor_pointer().on_click((_event, cx) => {
            this.asked = request.id; // read the exchange again as a conversation
            this.askedExplicit = true;
            this.away = false;
            this.ticket = "";
            this.clear();
            cx.notify();
          }))] : []),
        this.label("RÉFÉRENCES"),
        this.line("#", key, "le ticket principal"),
        this.line("⑂", `mission/${key}`, work?.pr ? `PR #${work.pr.number} vers main · brouillon, vous seul la fusionnez` : "pas encore poussée"),
      ]);
    })();

    // The request on screen: the one chosen in the list on the right, else the first still open.
    // On every page: a request opened during the test is answered where the operator is.
    if (shown && view === "conversation") {
      // The field answers the request on screen: a text typed for another is kept for it before anything is drawn.
      this.bindField("reply", { ticket: this.here(), kind: "request", id: shown.id });
      // An agent's request as a conversation (mockup etats/08), in place of the board; a sub-task picked on the right shows the board again.
      const ticket = about(shown);
      const answered = shown.answer !== undefined;
      const others = answered ? [] : shown.choices.slice(1);
      const heldHere = this.held({ kind: "request", id: shown.id }); // an answer to it on its way or unknown: no other
      // Kept from the previous screen, absent from the mockup: the other proposed answers, each chosen in one click.
      const other = (choice: string, index: number) => v_flex().mt(14).px(16).py(14).rounded(12).border_1().border_color("#262A33").bg("#20242D")
        .child(div().mb(4).text_size(12).font_semibold().text_color("#9AA2AD").child("AUTRE RÉPONSE POSSIBLE"))
        .child(h_flex().items_center().gap(12)
          .child(div().flex_1().min_w_0().text_size(15).text_color("#EAEDF1").child(choice))
          .child(h_flex().id(`choice-${index + 1}`).flex_none().h(34).px(13).items_center().rounded(9).border_1().border_color("#3A4049")
            .text_size(14).font_semibold().text_color(this.busy() || heldHere ? "#6F7883" : "#B3BAC4")
            .when(!this.busy() && !heldHere, (el) => el.cursor_pointer().on_click((_event, cx) => answer(shown, choice, cx))).child("Choisir")));
      const agent = (said: AgentSaid) => this.agentMessage(NAMES[shown.from], [
        ...this.saying(said),
        ...(said.proposal?.state === "open" ? [this.keep("validate", heldHere ? null : (cx) => answer(shown, said.proposal!.text, cx))] : []),
        ...others.map(other),
      ]);
      const choose = (id: string, cx: Context) => {
        if (this.busy() || id === shown.id) return; // the gesture on its way belongs to the request on screen
        this.asked = id;
        this.askedExplicit = true;
        this.away = false;
        this.clear(); // a draft belongs to its request
        cx.notify();
      };
      const row = (request: Request, badge: string, tone: Tone) => this.line(badge, request.answer ?? request.text,
        [request.answer !== undefined ? request.text : NAMES[request.from].toLowerCase(), about(request) ? name(about(request)!) : ""].filter(Boolean).join(" · "), tone, request === shown)
        .id(`request-${request.id}`).cursor_pointer().on_click((_event, cx) => choose(request.id, cx));
      const opened = requests.filter((request) => request.answer === undefined);
      const done = requests.filter((request) => request.answer !== undefined);
      const meanwhile = tickets.filter((candidate) => candidate !== ticket && held.get(candidate.id) !== "todo");
      const list = this.column("LES DEMANDES DES AGENTS", "develop-side", [
        div().px(10).text_size(20).font_semibold().text_color("#ffffff").child(opened.length === 0 ? "Aucune demande ouverte" : opened.length === 1 ? "1 demande ouverte" : `${opened.length} demandes ouvertes`),
        div().px(10).mt(6).mb(8).text_size(13.5).text_color("#9AA2AD").child("Un exécuteur bloqué vous pose sa question, avec la réponse qu’il recommande. Un clic pour la lire."),
        ...this.answerHolds(requests, shown),
        // A blocking problem stays at hand from the conversation too.
        ...(problem ? [this.label("BLOCAGE"), this.line("!", problem.text, problem.retryAt ? `prochain essai à ${hour(problem.retryAt)}` : "aucun nouvel essai prévu", "fixed"),
          ...(retrying || this.busy() ? [] : [div().id("retry-from-conversation").px(10).py(4).text_size(13).text_color("#F1C25B").cursor_pointer()
            .on_click((_event, cx) => this.retry(key, cx, drawn)).child("Réessayer")]), ...this.retryWayOut()] : []),
        ...opened.map((request, index) => row(request, String(index + 1), "todo")),
        ...(done.length ? [this.label("VOS RÉPONSES"), ...done.map((request) => row(request, "✓", "done"))] : []),
        ...(meanwhile.length ? [this.label("PENDANT CE TEMPS"), ...meanwhile.map((candidate) => {
          const state = held.get(candidate.id)!;
          return this.line(state === "done" ? "✓" : "●", `${name(candidate)} ${saying(candidate, state)}`, state === "done" ? label(candidate) : runOf(candidate)?.executor ?? "",
            state === "done" ? "done" : "todo").id(`meanwhile-${candidate.id}`).cursor_pointer().on_click((_event, cx) => pick(candidate.id, cx));
        })] : []),
        div().id("see-board").px(10).mt(16).py(4).text_size(13).text_color("#B7B8FF").cursor_pointer()
          .on_click((_event, cx) => {
            this.away = true; // the board and the page's column; "Répondre" in the banner brings the conversation back
            this.ticket = "";
            cx.notify();
          }).child(page === "test" ? "Voir le tableau et le rapport de test" : "Voir le tableau des sous-tâches"),
        div().px(10).mt(8).mb(8).text_size(13).text_color("#9AA2AD").child("Votre réponse arrive une seule fois dans le terminal de l’agent."),
      ]);
      // An answered request is read-only: the runtime takes no second answer.
      // A draft still in the field stays shown under a request answered meanwhile (by someone else): never lost.
      const bottom = replyBottom(answered, this.inputs.reply?.value() ?? "") === "closed" ? this.footer("votre réponse est arrivée dans le terminal de l’agent · il n’en prend pas une seconde", null)
        : this.prompt("reply", { ticket: this.here(), kind: "request", id: shown.id }, (text, to, cx) => {
          const request = requests.find((one) => one.id === to.id);
          if (request) answer(request, text, cx, to);
        }, sent ? "Envoi de votre réponse…" : "");
      return h_flex().flex_1().min_h_0().gap(14).items_stretch()
        .child(this.conversation("request", [
          div().text_size(12).font_semibold().text_color("#B7B8FF").child(`DEMANDE ${ASKERS[shown.from].toUpperCase()}${ticket ? ` · ${name(ticket)}` : ""}`),
          this.thread(requestThread(shown), agent),
        ], bottom))
        .child(list);
    }

    // A text of the runtime, shown as it is: never cut into fields.
    const verbatim = (label: string, value: string) => [
      div().px(10).mt(8).text_size(11.5).font_semibold().text_color("#6F7883").child(label),
      div().mx(10).mt(4).px(12).py(10).rounded(8).border_1().border_color("#262A33").bg("#0A0C10")
        .font_family("JetBrains Mono").text_size(12.5).text_color("#C0C6CF").child(value),
    ];
    // The passes, then the fixes: the runtime does not say which pass asked for which fix, so the page does not either.
    const fixes = fixesOf(tickets);
    const lastBlock = lastRoundBlock(detail);
    const lastRoundRows = (): NativeElement[] => {
      if (lastBlock === null) return [];
      if (lastBlock.state === "unread") return [this.label("DERNIER TOUR"), this.line("?", "non lu", "l’hôte ne donne pas encore le dernier tour")];
      return [...lastBlock.last, ...lastBlock.earlier].map((row) => row.kind === "title" ? this.label(row.text)
        : row.kind === "note" ? div().px(10).py(4).text_size(13).text_color("#9AA2AD").child(row.text)
        : this.line(row.security ? "!" : "✗", row.text, row.small ?? "", row.security ? "fixed" : "todo"));
    };
    // T-181.2: the QA's captures, a thumbnail each with its caption, the whole image on a click (a second click puts it back).
    const capturesRows = (): NativeElement[] => {
      const block = capturesBlock(detail);
      if (block === null) return [];
      const note = (text: string) => div().px(10).py(2).text_size(12.5).text_color("#9AA2AD").child(text);
      if (block.state === "none") return [this.label("CAPTURES DE LA QA"), div().px(10).py(4).text_size(13).text_color("#9AA2AD").child(block.text), ...block.notes.map(note)];
      const fit = (t: CaptureThumb, wide: number, high: number) => {
        const ratio = t.width > 0 && t.height > 0 ? t.height / t.width : 0.6;
        const w = ratio * wide > high ? Math.round(high / ratio) : wide;
        return { w, h: Math.round(w * ratio) };
      };
      const picture = (t: CaptureThumb, wide: number, high: number) => {
        const size = fit(t, wide, high);
        return t.image === null
          ? v_flex().w(size.w).h(size.h).flex_none().items_center().justify_center().rounded(6).border_1().border_dashed().border_color("#4A515B").text_size(11.5).text_color("#6F7883").child("pas encore reçue")
          : kit.image(t.image).w(size.w).h(size.h).flex_none().rounded(6);
      };
      const zoomed = block.thumbs.find((t) => t.id === this.zoomedCapture);
      const thumb = (t: CaptureThumb) => v_flex().id(`capture-${t.id}`).w(188).gap(4).cursor_pointer()
        .on_click((_event, cx) => { this.zoomedCapture = this.zoomedCapture === t.id ? "" : t.id; cx.notify(); })
        .child(picture(t, 188, 120)).child(div().text_size(12).text_color("#C0C6CF").child(t.caption));
      return [this.label("CAPTURES DE LA QA"),
        ...(zoomed === undefined ? [] : [v_flex().id("capture-whole").px(10).gap(6).cursor_pointer()
          .on_click((_event, cx) => { this.zoomedCapture = ""; cx.notify(); })
          .child(picture(zoomed, 400, 300)).child(div().text_size(12.5).text_color("#C0C6CF").child(zoomed.caption)).child(div().text_size(12).text_color("#6F7883").child(zoomed.small))]),
        h_flex().px(10).gap(10).flex_wrap().children(block.thumbs.filter((t) => t.id !== zoomed?.id).map(thumb)),
        ...block.notes.map(note)];
    };
    const testColumn = () => this.column("TEST", "test-side", [
      div().px(10).text_size(20).font_semibold().text_color("#ffffff").child(qa.state === "waiting" ? "Le test attend votre réponse" : qa.state === "running" ? `${ordinal(qa.pass)} passage en cours`
        : qa.state === "ok" ? "Test réussi" : qa.state === "ko" ? "Test en échec" : "Pas encore de test"),
      div().px(10).mt(6).mb(8).text_size(13.5).text_color("#9AA2AD").child("Le runtime teste le haut de la pile, passage après passage."),
      ...lastRoundRows(),
      ...capturesRows(),
      ...runs.flatMap((pass, index) => [
        this.label(`${ordinal(index + 1).toUpperCase()} PASSAGE · ${pass.verdict === "ok" ? "RÉUSSI" : pass.verdict === "ko" ? "ÉCHEC" : "VERDICT ATTENDU"} · ${hour(pass.at)}`),
        ...(pass.report ? verbatim("CE QUE LA QA A ÉCRIT", pass.report) : []),
        ...(pass.note ? verbatim("LA NOTE DE L’ORCHESTRATEUR", pass.note) : []),
      ]),
      ...(qa.state === "running" && qa.pass > runs.length ? [this.label(`${ordinal(qa.pass).toUpperCase()} PASSAGE`), this.line("●", "En cours", "la QA du runtime teste le haut de la pile")] : []),
      ...(fixes.length ? [this.label("CORRECTIFS"), ...fixes.map((fix) => {
        const state = held.get(fix.id)!;
        return this.line(state === "done" ? "✓" : "●", `${name(fix)} · ${label(fix)} · ${saying(fix, state)}`,
          [fix.title, runOf(fix)?.executor ?? ""].filter(Boolean).join(" · "), state === "done" ? "done" : "todo");
      })] : []),
    ]);
    // The two gestures, apart: reading first, then delivering.
    const gesture = (id: Gesture, text: string, on: boolean) => {
      const button = h_flex().id(`deliver-${id}`).flex_none().h(36).px(16).items_center().rounded(10).border_1().text_size(14).font_semibold()
        .border_color(on ? "#4DD4AE" : "#262A33").bg(on ? "#224C43" : "#1C2029").text_color(on ? "#ffffff" : "#9AA2AD").child(text);
      return on ? button.cursor_pointer().on_click((_event, cx) => this.deliver(id, detail, cx)) : button;
    };
    // Each sub-task's pull request: at the top while the ticket waits for the merge, at the bottom otherwise.
    const prList = () => [
      this.label(implementations.length === 1 ? "LA PR" : `LES ${implementations.length} PR`),
      // Stacked PRs: each one goes into the branch below it, and GitHub retargets it only once that branch is gone.
      ...(implementations.length > 1 && detail.delivery === "pr-review" ? [div().px(10).py(4).text_size(12.5).text_color("#F1C25B").child(
        "PR empilées : fusionnez-les dans l’ordre, chacune seulement quand GitHub la montre vers la branche principale. "
        + "Fusionnée avant, elle part dans la branche du dessous et son travail n’arrive pas. Pour que GitHub les recible seul, "
        + "activez « Automatically delete head branches » dans les réglages du dépôt.")] : []),
      ...implementations.map((ticket) => {
        // forge sync's reading of GitHub first: the runtime only knows the pull request it opened.
        const read = detail.pullRequests?.find((pr) => pr.subtask === ticket.id);
        const said = pullRequestSaid(read, runOf(ticket)?.pr);
        const url = read?.url ?? runOf(ticket)?.pr?.url;
        return v_flex().px(10).py(7).gap(2)
          .child(h_flex().items_center().gap(10).text_size(13.5).text_color("#C0C6CF")
            .child(div().flex_none().font_semibold().text_color("#ffffff").child(name(ticket)))
            .child(div().flex_1().min_w_0().truncate().child(ticket.title)))
          .child(div().text_size(12.5).text_color(toneColor(said.tone)).child(said.text))
          .children(url ? [div().font_family("JetBrains Mono").text_size(11.5).text_color("#6F7883").truncate().child(url)] : []);
      }),
    ];
    const validateColumn = () => this.column("VALIDATION", "validate-side", [
      div().px(10).text_size(20).font_semibold().text_color("#ffffff").child(detail.delivery === "held" ? "Retenu" : detail.delivery === "human-review" ? "Prêt à relire"
        : detail.delivery === "pr-review" ? "Livré" : detail.stage === "validate" ? "Terminé" : "Après le test"),
      div().px(10).mt(6).mb(8).text_size(13.5).text_color("#9AA2AD").child(detail.delivery === "held"
        ? "Le test a échoué et le runtime ne le relance plus : décidez avec Pilot, dans son terminal."
        : detail.delivery || detail.stage === "validate" ? "Le test est passé. La suite est à vous : relire, livrer, fusionner."
        : "Elle vient quand le test est passé : rien n’est livré sans vous."),
      ...(detail.delivery === "held" ? [h_flex().px(10).mt(4).child(this.pilotButton(detail))] : []),
      // The review report first: what needs the human, then what was done and verified (the comments stay on the ticket).
      ...(detail.reviewReport ? verbatim("COMPTE RENDU DE RELECTURE", detail.reviewReport) : []),
      ...(detail.prProposals?.length ? verbatim("TEXTE PROPOSÉ POUR LES PR (livrer le montre, et le laisse corriger)",
        detail.prProposals.map((x) => `${x.subtask} · ${x.title}`).join("\n")) : []),
      ...(detail.delivery === "pr-review" ? prList() : []),
      this.label("VOS TROIS GESTES"),
      this.line("1", "Relire", "les branches arrivent dans votre clone", detail.delivery === "pr-review" ? "done" : "todo"),
      this.line("2", "Livrer", "une PR par implémentation, empilées ; un correctif part dans celle de sa cible · un appui sur votre clé par commit, dans un terminal visible", detail.delivery === "pr-review" ? "done" : "todo"),
      this.line("3", "Fusionner sur GitHub", "le ticket passe à « terminé » quand toutes les PR sont fusionnées"),
      // The commands the button runs, to copy when it cannot.
      ...(detail.deliveryCommands ? [
        h_flex().px(10).mt(12).gap(10).items_center()
          // Voir first: it fetches too. No « rouvrir » link: each button again does its gesture (see deliver).
          .child(gesture("preview", delivery.starting === "preview" ? "Voir…" : "Voir", previewable && !delivery.starting))
          .child(gesture("fetch", delivery.starting === "fetch" ? "Relire…" : "Relire", readable && !delivery.starting))
          .child(gesture("ship", delivery.starting === "ship" ? "Livrer…" : "Livrer", shippable && !delivery.starting)),
        div().px(10).mt(8).text_size(12.5).text_color(delivery.error ? "#F1C25B" : "#9AA2AD").child(delivery.error
          ?? (shippable ? "Relisez d’abord : « Relire » met les branches dans votre clone. « Livrer » vous demande de confirmer dans le terminal avant de signer."
            : this.freshStage(detail) !== "validate" ? "Le ticket a quitté la validation : rien à livrer pour l’instant."
            : detail.delivery === "held" ? "Ticket retenu : voyez avec Pilot, dans son terminal. Rien ne se livre d’ici."
            : detail.delivery === "pr-review" ? "Déjà livré : les PR attendent votre fusion sur GitHub."
            : "Livrer attend une page à jour : la console relit le ticket.")),
        // The commands the buttons run, to copy when they cannot.
        ...this.previewNote(detail),
        ...verbatim("LES COMMANDES, À COPIER AU BESOIN", [detail.deliveryCommands.fetch, detail.deliveryCommands.preview, detail.deliveryCommands.ship]
          .flatMap((argv) => argv ? [shownCommand(argv)] : []).join("\n")),
      ] : []),
      ...(detail.delivery === "pr-review" ? [] : prList()),
    ]);
    // The rebase: what forge says of it, nothing more.
    const rebasing = rebaseHolder(this.hostLists.get(detail.host ?? "")?.team, key);
    const rebaseColumn = () => this.column("REBASE", "rebase-side", [
      div().px(10).text_size(20).font_semibold().text_color("#ffffff").child(rebasing ? "Rebase en cours" : qa.state !== "none" || detail.delivery || detail.stage === "validate" ? "Rebase passé" : "Avant la QA"),
      div().px(10).mt(6).mb(8).text_size(13.5).text_color("#9AA2AD").child("Si la base a bougé, le runtime replace la pile avant la QA : un programme rejoue les branches sans conflit, un exécuteur ne prend que celle qui en a un."),
      ...(rebasing ? [this.label("TENU PAR"), this.line(executorBadge(rebasing), rebasing, "un exécuteur du runtime")] : []),
      ...((detail.replacements ?? []).length > 0 ? [this.label("REPLACEMENT"),
        ...detail.replacements!.slice(-8).map((r) => this.line(r.by === "program" ? "⚙" : "E", r.line, `${r.subtask ?? "-"} · ${r.by === "program" ? "par le programme" : "par un exécuteur"}`))] : []),
      this.label("LES BRANCHES"),
      ...(implementations.some((ticket) => runOf(ticket)?.branch) ? implementations.filter((ticket) => runOf(ticket)?.branch).map((ticket) => this.line("⑂", runOf(ticket)!.branch, name(ticket)))
        : [this.line("○", "Aucune branche encore", "elles viennent avec les sous-tâches")]),
    ]);
    // A group of the macro line: its sub-tasks, each opened by a click.
    const groupColumn = (group: MacroGroup) => this.column(`ÉTAPE ${groups.indexOf(group) + 1} SUR ${groups.length}`, "group-side", [
      div().px(10).text_size(20).font_semibold().text_color("#ffffff").child(group.name),
      div().px(10).mt(6).mb(8).text_size(13.5).text_color("#9AA2AD").child([group.key ? `dépôt ${group.key}` : "", `${groupDone(group)} sur ${group.ids.length} terminées`,
        groupTime(group) > 0 ? duration(groupTime(group)) : ""].filter(Boolean).join(" · ")),
      this.label("SOUS-TÂCHES"),
      ...tickets.filter((ticket) => group.ids.includes(ticket.id)).map((ticket) => {
        const state = held.get(ticket.id)!;
        return this.line(state === "done" ? "✓" : state === "waiting" ? "!" : state === "running" ? "●" : "○", `${name(ticket)} · ${ticket.title}`,
          [saying(ticket, state), runOf(ticket)?.executor ?? ""].filter(Boolean).join(" · "), state === "done" ? "done" : state === "waiting" ? "fixed" : "todo")
          .id(`group-ticket-${ticket.id}`).cursor_pointer().on_click((_event, cx) => { this.ticket = ticket.id; cx.notify(); });
      }),
    ]);
    // A card of "Valider" picked opens its panel, on any page; else the page's own column.
    const column = () => chosen ? side() : picked ? groupColumn(picked) : this.ticket === "@rebase" ? rebaseColumn() : this.ticket === "@qa" ? testColumn() : this.ticket === "@review" ? validateColumn()
      : page === "test" ? testColumn() : page === "validate" ? validateColumn() : side();

    return v_flex().flex_1().min_h_0().gap(14).child(banner())
      .children(this.planChangeCard(detail))
      .children(this.retryWayOut())
      // The answers the ledger keeps for this ticket, out of any prompt here: never out of reach.
      .children(this.answerHolds(requests, undefined))
      .child(h_flex().flex_1().min_h_0().gap(14).items_stretch()
        .child(v_flex().flex_1().min_w_0().h_full().gap(16).px(24).pt(20).pb(18).rounded(12).border_1().border_color("#262A33").bg("#1C2029").child(row()).child(macro()).child(board()))
        .child(column()));
  }

  /** The requests of the ticket on screen, each one the ledger knows answered from here shown with that answer. */
  answeredFromHere(requests: readonly Request[]): Request[] {
    const arrived = writes().arrived;
    return requests.map((request) => {
      const key = this.answerKey({ kind: "request", id: request.id });
      const known = key ? arrived[key] : undefined;
      return request.answer === undefined && known ? { ...request, answer: known.text } : request;
    });
  }

  missionPage(): NativeElement[] {
    const key = this.requested;
    const issue = this.issue;
    const mission = this.mission(key, this.requestedHost);
    // The stage the engine gave last: the list's, else the mission's own once it has left the list.
    const stage = mission?.stage ?? (this.detail && isOnScreen(this.detail, key, this.requestedHost) ? this.detail.stage : undefined) ?? issue?.missionStage;
    // Handed to Pilot as the ledger knows it, whatever an older reading of the ticket said.
    const created = stage !== undefined || this.openedOn(this.requestedHost).has(key);
    const title = issue?.title ?? mission?.title;
    // The page on screen: the one chosen, else the stage the mission has reached.
    const tab: Tab = this.tab || defaultTab(stage, this.reached(created), this.detail && isOnScreen(this.detail, key, this.requestedHost) ? this.detail : null);
    // A reading older than the page's opening is shown as such, and no gesture starts from it (Close, priority, what it waits for).
    const live = this.provisionalAt === null ? issue : null;
    const header = title ? this.header("issues", title, this.stages(key, stage ?? "prepare", created ? tab : undefined),
      h_flex().flex_none().items_center().gap(10)
      // T-76: a ticket held back says by what, as the list does, and the pill goes to the ticket that holds it.
      .when(live !== null && live.key === key && blockersOf(live, this.issues ?? []).length > 0, (el) => el.child(this.situationPill(situationOf(live!, this.issues ?? []), live!.host)))
      .when(this.waitsControl(key, this.requestedHost, live) !== undefined, (el) => el.child(this.waitsControl(key, this.requestedHost, live)!))
      .when(this.cancelSubtaskControl(key, this.requestedHost, live) !== undefined, (el) => el.child(this.cancelSubtaskControl(key, this.requestedHost, live)!))
      .when(this.priorityControl(key, this.requestedHost, live) !== undefined, (el) => el.child(this.priorityControl(key, this.requestedHost, live)!))
      .when(this.pauseControl(key, this.requestedHost, live) !== undefined, (el) => el.child(this.pauseControl(key, this.requestedHost, live)!))
      .when(this.replaceControl(key, this.requestedHost, live) !== undefined, (el) => el.child(this.replaceControl(key, this.requestedHost, live)!))
      .when(this.closeControl(key, this.requestedHost, live) !== undefined, (el) => el.child(this.closeControl(key, this.requestedHost, live)!)), { label: key, go: { kind: "open", key, host: this.requestedHost } })
      : this.header("issues", this.projectName(this.requestedHost), h_flex().child("La demande"));
    const note = (text: string, color: `#${string}` = "#9AA2AD") => this.card().px(24).py(22).child(this.note(text, color));
    const waiting = this.provisionalAt === null ? [] : [div().flex_none().px(14).py(8).rounded(9).border_1().border_color("#6B5218").bg("#2A2112").text_size(13.5).text_color("#F1C25B")
      .child(`${this.issueError || this.detailError ? `Relecture impossible : ${this.issueError || this.detailError} · ` : ""}État lu il y a ${ageText(this.provisionalAt, Date.now())} : la console relit le ticket.`)];
    // The ticket's thread and its Commenter field, at every step of an open ticket, under the page.
    const talk = this.commentPanel(key, this.requestedHost);
    const thread = talk ? [talk] : [];
    if (created && tab !== "request") {
      // The questions and the spec are local: they never wait for the tracker.
      const detail = this.detail;
      // A refresh that failed over an older reading: say the page shows the last state known, not the current one.
      const stale = detail && (this.detailError || detail.stale) ? [div().flex_none().px(14).py(8).rounded(9).border_1().border_color("#6B5218").bg("#2A2112")
        .text_size(13.5).text_color("#F1C25B").child(this.detailError ? `Données non actualisées : ${this.detailError} · la page montre le dernier état lu.`
          : "Votre réponse est enregistrée, mais le reste de la page date d’avant elle : la console relit le ticket.")] : [];
      const options = detail !== null && detail.preparing !== undefined && (tab === "questions" || tab === "spec" || tab === "plan") ? this.optionsRow(detail) : null;
      return [header, this.steps(true, tab), ...waiting, ...stale, ...(options ? [options] : []), !detail ? note(this.detailError || "Chargement…", this.detailError ? "#F1C25B" : "#9AA2AD")
        // Without sub-tasks (none yet, or all cancelled) the board has nothing to show: the mission says why.
        : (tab === "develop" || tab === "test" || tab === "validate") && !detail.plan?.tickets.length ? this.noPlanBody(detail)
        : tab === "test" || tab === "validate" ? this.developBody(detail, tab)
        : tab === "develop" ? this.developBody(detail) : tab === "plan" ? this.planBody(detail) : tab === "spec" ? this.specBody(detail) : this.questionsBody(detail), ...thread];
    }
    if (!issue) return [header, ...(created ? [this.steps(true)] : []), note(this.issueError || "Chargement…", this.issueError ? "#F1C25B" : "#9AA2AD")];
    return [header, ...waiting, this.steps(created), this.requestBody(issue, created), ...thread];
  }

  /**
   * Close, at the right of a ticket's header: a first press asks, the second cancels the ticket through ticket.cancel
   * (the human's gesture, never Pilot's). Not drawn before the ticket is read, nor for a ticket already done or cancelled.
   */
  closeControl(key: string, host: string | undefined, issue: IssueDetail | null): NativeElement | undefined {
    if (!issue || issue.key !== key || closedIssue(issue)) return undefined;
    const mine = this.closing && this.closing.key === key && (host === undefined || this.closing.host === host) ? this.closing : null;
    const button = (id: string, label: string, warn: boolean, act?: (cx: Context) => void) => {
      const el = h_flex().id(id).flex_none().h(36).px(16).items_center().rounded(9).border_1()
        .border_color(warn ? "#6B5218" : "#262A33").bg(warn ? "#54461F" : "#20242D").text_size(13.5).font_semibold()
        .text_color(warn ? "#F1C25B" : "#C0C6CF").child(label);
      return act ? el.cursor_pointer().hover((style) => style.text_color("#ffffff")).on_click((_event, cx) => act(cx)) : el.opacity(0.6);
    };
    if (mine?.phase === "sending") return h_flex().flex_none().child(button("ticket-close", "Fermeture…", false));
    if (mine?.phase === "confirm") {
      return h_flex().flex_none().items_center().gap(8)
        .child(div().text_size(13).text_color("#C0C6CF").child(`Clore ${key} ? Il passe à « Annulé », ses branches restent.`))
        .child(button("ticket-close-confirm", "Oui, clore", true, (cx) => this.closeTicket(key, host, cx)))
        .child(button("ticket-close-keep", "Non", false, (cx) => { this.closing = null; cx.notify(); }));
    }
    return h_flex().flex_none().items_center().gap(10)
      .when(this.closeError !== "", (el) => el.child(div().max_w(320).text_size(13).text_color("#F1C25B").truncate().child(this.closeError)))
      .child(button("ticket-close", "Clôturer le ticket", false, (cx) => {
        const project = this.ticketProject();
        if (project === false) return void cx.notify(); // its readings disagree, or no project is sure: nothing to confirm
        this.closing = { key, host: project, phase: "confirm" }; this.closeError = ""; cx.notify();
      }));
  }

  /**
   * Pause (T-151), beside Replace: « Mettre en pause » only on the host's offer, for any open ticket; the press sends
   * ticket.pause at once (the resume undoes it). A paused ticket says « En pause » and shows « Reprendre » on the host's
   * offer, which sends ticket.resume at once (it starts nothing and is done again without harm). A refusal is shown as the host said it.
   */
  pauseControl(key: string, host: string | undefined, issue: IssueDetail | null): NativeElement | undefined {
    const detail = this.detail && isOnScreen(this.detail, key, host) ? this.detail : null;
    const offers = detail?.ticketOffers ?? {};
    const paused = offers.resume === true || (issue?.key === key && issue.waits === "paused");
    if (!offers.pause && !paused) return undefined;
    const mine = this.pausing && this.pausing.key === key && (host === undefined || this.pausing.host === host) ? this.pausing : null;
    const button = (id: string, label: string, act?: (cx: Context) => void) => {
      const el = h_flex().id(id).flex_none().h(36).px(16).items_center().rounded(9).border_1()
        .border_color("#262A33").bg("#20242D").text_size(13.5).font_semibold().text_color("#C0C6CF").child(label);
      return act ? el.cursor_pointer().hover((style) => style.text_color("#ffffff")).on_click((_event, cx) => act(cx)) : el.opacity(0.6);
    };
    if (mine?.phase === "sending") return h_flex().flex_none().child(button("ticket-pause", mine.verb === "pause" ? "Mise en pause…" : "Reprise…"));
    return h_flex().flex_none().items_center().gap(10)
      .when(this.pauseError !== "", (el) => el.child(div().max_w(320).text_size(13).text_color("#F1C25B").truncate().child(this.pauseError)))
      .when(paused, (el) => el.child(div().text_size(13.5).font_semibold().text_color("#F1C25B").child("En pause")))
      .when(offers.resume === true, (el) => el.child(button("ticket-resume", "Reprendre", (cx) => this.pauseTicket("resume", key, host, cx))))
      .when(offers.pause === true && !paused, (el) => el.child(button("ticket-pause", "Mettre en pause", (cx) => this.pauseTicket("pause", key, host, cx))));
  }

  /** The pause or the resume: ticket.pause or ticket.resume, then the ticket as the host now has it. */
  pauseTicket(verb: "pause" | "resume", key: string, host: string | undefined, cx: Context) {
    if (this.page !== "request" || this.requested !== key || this.pausing !== null) return void cx.notify();
    const target = this.ticketProject();
    if (target === false) return void cx.notify(); // its readings disagree, or no project is sure: nothing to send
    this.pausing = { key, host: target, phase: "sending", verb };
    this.pauseError = "";
    cx.notify();
    const turn = this.opens;
    cx.spawn(async (cx) => {
      const reply = await call(verb === "pause" ? "tickets.pause" : "tickets.resume", { issueKey: key, ...(target ? { host: target } : {}) });
      if (turn !== this.opens) return; // the operator opened another page meanwhile
      this.pausing = null;
      if ("data" in reply) {
        const mission = reply.data as MissionDetail;
        if (this.page === "request" && this.requested === key && this.detail && isOnScreen(this.detail, key, host)) { this.staged(mission, ++this.clock); this.read(mission); }
      } else if (gestureOutcome(reply) === "unknown") this.pauseError = "Forge n’a pas confirmé le geste : la console relit le ticket.";
      else this.pauseError = reply.error.message;
      this.readIssue(turn, key, target, cx);
      this.follow(cx);
      this.relist(cx);
      cx.notify();
    });
  }

  /**
   * The thread of the ticket on screen (oldest first: author, date, the text as data) and, on the host's offer, the field
   * « Commenter » (ticket.comment). Nothing is drawn for a ticket without comments whose host does not offer to comment.
   * A text is a plain child of the page, never markdown: what a comment says is not read as markup.
   */
  commentPanel(key: string, host: string | undefined): NativeElement | undefined {
    const detail = this.detail && isOnScreen(this.detail, key, host) ? this.detail : null;
    if (detail === null) return undefined;
    const thread = detail.comments ?? [];
    const offered = detail.ticketOffers?.comment === true;
    if (!offered && thread.length === 0) return undefined;
    const text = this.commentText?.value().trim() ?? "";
    const free = this.commenting === null;
    return div().flex_none().px(36).pt(18).pb(22).border_t_1().border_color("#262A33")
      .child(div().mb(10).text_size(13.5).font_semibold().text_color("#C0C6CF").child("Commentaires"))
      .children(thread.map((comment) => div().id(`comment-${comment.id}`).mb(10)
        .child(div().text_size(12.5).text_color("#9AA2AD").child(`${comment.author} · ${comment.at.slice(0, 16).replace("T", " ")}`))
        .child(div().text_size(14).text_color("#E6E9EE").child(comment.text))))
      .when(this.commentError !== "", (el) => el.child(div().mb(8).text_size(13.5).text_color("#F1C25B").child(this.commentError)))
      .when(offered, (el) => el.child(h_flex().items_center().gap(10)
        .child(div().flex_1().min_w_0().px(12).py(8).rounded(10).border_1().border_color("#3A4049").bg("#0C0E12").text_size(14.5)
          .child(this.commentText ? Input.new(this.commentText) : div()))
        .child(this.prepButton("comment-send", free ? "Commenter" : "Envoi…", true, free && text !== "", (cx) => this.sendComment(key, host, cx)))));
  }

  /**
   * The comment typed, sent once: ticket.comment with a gesture id made for this send. Done: the ticket as the host has it
   * (the comment is in its thread) is shown and the field is emptied. Refused: the host's sentence, the text stays. Not
   * known: the text stays and the ticket is read again; sending it again is a replay of the same gesture, which writes nothing twice.
   */
  sendComment(key: string, host: string | undefined, cx: Context) {
    const text = this.commentText?.value().trim() ?? "";
    if (text === "" || this.commenting !== null || this.page !== "request" || this.requested !== key || this.detail?.ticketOffers?.comment !== true) return void cx.notify();
    const target = this.ticketProject();
    if (target === false) return void cx.notify();
    const id = this.commentGesture?.text === text ? this.commentGesture.id : `c${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;
    this.commentGesture = { text, id };
    this.commenting = key;
    this.commentError = "";
    cx.notify();
    const turn = this.opens;
    cx.spawn(async (cx) => {
      const reply = await call("tickets.comment", { issueKey: key, ...(target ? { host: target } : {}), text, gesture: id });
      if (turn !== this.opens) return;
      this.commenting = null;
      if ("data" in reply) {
        this.commentGesture = null;
        this.commentText?.set_value("");
        const mission = reply.data as MissionDetail;
        if (this.page === "request" && this.requested === key && this.detail && isOnScreen(this.detail, key, host)) { this.staged(mission, ++this.clock); this.read(mission); }
      } else {
        this.commentError = gestureOutcome(reply) === "unknown" ? "Forge n’a pas confirmé le commentaire : votre texte reste, la console relit le ticket." : reply.error.message;
        if (gestureOutcome(reply) === "unknown") this.follow(cx);
      }
      cx.notify();
    });
  }

  /**
   * Replace (T-56), beside Priority: a ticket in review that forge left where it was (what arrived on its base does not
   * touch it) goes back to the replacement and the QA (ticket.replace, the human's gesture, never Pilot's). A first press
   * asks, the second sends: the QA runs again.
   */
  replaceControl(key: string, host: string | undefined, issue: IssueDetail | null): NativeElement | undefined {
    if (!issue || issue.key !== key || (issue.status !== "À relire" && issue.status !== "PR à fusionner")) return undefined;
    const mine = this.replacing && this.replacing.key === key && (host === undefined || this.replacing.host === host) ? this.replacing : null;
    const button = (id: string, label: string, act?: (cx: Context) => void) => {
      const el = h_flex().id(id).flex_none().h(36).px(16).items_center().rounded(9).border_1()
        .border_color("#262A33").bg("#20242D").text_size(13.5).font_semibold().text_color("#C0C6CF").child(label);
      return act ? el.cursor_pointer().hover((style) => style.text_color("#ffffff")).on_click((_event, cx) => act(cx)) : el.opacity(0.6);
    };
    if (mine?.phase === "sending") return h_flex().flex_none().child(button("ticket-replace", "Replacement…"));
    if (mine?.phase === "confirm") {
      return h_flex().flex_none().items_center().gap(8)
        .child(div().text_size(13).text_color("#C0C6CF").child(`Replacer ${key} ? Sa pile est replacée sur sa base, puis la QA repasse.`))
        .child(button("ticket-replace-confirm", "Oui, replacer", (cx) => this.replaceTicket(key, host, cx)))
        .child(button("ticket-replace-keep", "Non", (cx) => { this.replacing = null; cx.notify(); }));
    }
    return h_flex().flex_none().items_center().gap(10)
      .when(this.replaceError !== "", (el) => el.child(div().max_w(320).text_size(13).text_color("#F1C25B").truncate().child(this.replaceError)))
      .child(button("ticket-replace", "Replacer la pile", (cx) => {
        const project = this.ticketProject();
        if (project === false) return void cx.notify(); // its readings disagree, or no project is sure: nothing to confirm
        this.replacing = { key, host: project, phase: "confirm" }; this.replaceError = ""; cx.notify();
      }));
  }

  /** The confirmed Replace: ticket.replace, then the ticket read again, whatever the answer. */
  replaceTicket(key: string, host: string | undefined, cx: Context) {
    if (this.page !== "request" || this.requested !== key || this.replacing?.key !== key || this.replacing.phase !== "confirm") return void cx.notify();
    const target = this.replacing.host;
    // The project is the one of the first click: a reading that names another one since makes the confirmation void.
    if (this.ticketProject() !== target) { this.replacing = null; return void cx.notify(); }
    this.replacing = { key, host: target, phase: "sending" };
    this.replaceError = "";
    cx.notify();
    const turn = this.opens;
    cx.spawn(async (cx) => {
      const reply = await call("tickets.replace", { issueKey: key, ...(target ? { host: target } : {}) });
      if (turn !== this.opens) return; // the operator opened another page meanwhile
      this.replacing = null;
      const outcome = gestureOutcome(reply);
      if (outcome === "unknown") this.replaceError = "Forge n’a pas confirmé le replacement : la console relit le ticket.";
      else if ("error" in reply) this.replaceError = reply.error.message;
      this.readIssue(turn, key, target, cx);
      cx.notify();
    });
  }

  /** The sub-tasks the human can still cancel on this page (ready or under way), each with the ones stacked on it. */
  cancellable(key: string): { id: string; status: string; stacked: string[]; partial: string[]; pr: string | null }[] {
    const detail = this.detail;
    if (!detail || detail.issueKey !== key || !detail.plan) return [];
    const all = detail.plan.tickets;
    // Only what the host offers (ticket.cancel-subtask, one action per sub-task): an older host that sends none shows no gesture.
    const offered = detail.ticketOffers?.cancelSubtasks ?? [];
    // As the channel counts them (cancelSubtask in orchestrator/channel.ts): for an implementation, those after it in its
    // repository's stack (the plan lists them by position) and the fixes written on it; for a fix, none. Not the fixes of
    // the ones above it: the channel does not name them, so the yes would name more than it confirms.
    return all.filter((t) => offered.includes(t.id)).map((t) => {
      const index = all.indexOf(t);
      const stacked = t.kind === "fix" ? [] : [
        ...all.filter((x, i) => i > index && x.kind !== "fix" && x.repository === t.repository),
        ...all.filter((x) => x.kind === "fix" && x.fixes === t.id),
      ].map((x) => x.id);
      // A fix under way (this one, or one that goes with it) may have left commits on the branch it fixes: they stay there.
      const partial = [t, ...all.filter((x) => x.kind === "fix" && x.fixes === t.id)].filter((x) => x.kind === "fix" && x.status === "in-dev").map((x) => x.id);
      // The pull request forge recorded for an implementation (a fix has none: it shares its target's): cancelling leaves it unclosed.
      // Read from the plan (`ticket.read`), not from the run: a sub-task handed back `ready` has no run left but keeps its pull request.
      const pr = t.kind === "fix" ? null : t.pr ?? null;
      return { id: t.id, status: t.status ?? "ready", stacked, partial, pr };
    });
  }

  /**
   * Cancel a sub-task (T-48), beside Close: pick it, say why, then a yes. Those stacked on it are named before the yes and
   * confirmed with it; its executor is released and the ticket goes on (ticket.cancel-subtask, the human's gesture).
   */
  cancelSubtaskControl(key: string, host: string | undefined, issue: IssueDetail | null): NativeElement | undefined {
    if (!issue || issue.key !== key || closedIssue(issue)) return undefined;
    const options = this.cancellable(key);
    const mine = this.cancelSub && this.cancelSub.key === key && (host === undefined || this.cancelSub.host === host) ? this.cancelSub : null;
    if (options.length === 0 && !mine) return undefined;
    const button = (id: string, label: string, warn: boolean, act?: (cx: Context) => void) => {
      const el = h_flex().id(id).flex_none().h(32).px(12).items_center().rounded(9).border_1()
        .border_color(warn ? "#6B5218" : "#262A33").bg(warn ? "#54461F" : "#20242D").text_size(13).font_semibold()
        .text_color(warn ? "#F1C25B" : "#C0C6CF").child(label);
      return act ? el.cursor_pointer().hover((style) => style.text_color("#ffffff")).on_click((_event, cx) => act(cx)) : el.opacity(0.6);
    };
    const error = this.cancelSubError !== "" ? [div().max_w(320).text_size(13).text_color("#F1C25B").truncate().child(this.cancelSubError)] : [];
    if (mine?.phase === "sending") return h_flex().flex_none().child(button("subtask-cancel", "Annulation…", false));
    if (mine?.phase === "reason" && mine.subtask !== undefined) {
      const one = options.find((o) => o.id === mine.subtask);
      const reason = this.cancelSubReason?.value().trim() ?? "";
      const stacked = one?.stacked ?? [];
      const partial = one?.partial ?? [];
      const pr = one?.pr ?? null;
      return h_flex().flex_none().items_center().gap(8).children(error)
        .child(div().w(260).child(this.cancelSubReason ? Input.new(this.cancelSubReason) : div()))
        .child(div().max_w(360).text_size(13).text_color("#C0C6CF").child(`Annuler ${mine.subtask} ? Son exécuteur est libéré, le ticket continue.${stacked.length > 0 ? ` ${stacked.join(", ")} (posées dessus) continuent sans elle.` : ""}${pr !== null ? ` Sa pull request (${pr}) sort de la pile sans être fermée.` : ""}${partial.length > 0 ? ` Les commits déjà faits par ${partial.join(", ")} restent sur la branche corrigée : rien n’est défait.` : ""}`))
        .child(button("subtask-cancel-confirm", "Oui, annuler", true, reason === "" ? undefined : (cx) => this.cancelSubtask(key, host, reason, { stacked, pr }, cx)))
        .child(button("subtask-cancel-keep", "Non", false, (cx) => { this.cancelSub = null; cx.notify(); }));
    }
    if (mine?.phase === "pick") {
      return h_flex().flex_none().items_center().gap(6)
        .children(options.map((o) => button(`subtask-cancel-${o.id}`, `${o.id} · ${o.status === "in-dev" ? "en cours" : "prête"}`, false, (cx) => {
          this.cancelSub = { key, host: mine.host, phase: "reason", subtask: o.id }; this.cancelSubReason?.set_value(""); cx.notify();
        })))
        .child(button("subtask-cancel-close", "Fermer", false, (cx) => { this.cancelSub = null; cx.notify(); }));
    }
    return h_flex().flex_none().items_center().gap(10).children(error)
      .child(button("subtask-cancel", "Annuler une sous-tâche", false, (cx) => {
        const project = this.ticketProject();
        if (project === false) return void cx.notify();
        this.cancelSub = { key, host: project, phase: "pick" }; this.cancelSubError = ""; cx.notify();
      }));
  }

  /** The confirmed cancellation of a sub-task: ticket.cancel-subtask, then the ticket read again, whatever the answer. */
  cancelSubtask(key: string, host: string | undefined, reason: string, shown: { stacked: string[]; pr: string | null }, cx: Context) {
    const asked = this.cancelSub;
    if (this.page !== "request" || this.requested !== key || asked?.key !== key || asked.phase !== "reason" || asked.subtask === undefined) return void cx.notify();
    // The yes confirms what was shown: if the stack or the pull request changed since the screen drew it, nothing is sent and
    // the screen draws the new one (the channel only knows a yes, so the comparison is the console's).
    const now = this.cancellable(key).find((o) => o.id === asked.subtask);
    if (!now || now.stacked.join(",") !== shown.stacked.join(",") || now.pr !== shown.pr) {
      this.cancelSubError = "Ce qui est montré a changé : relisez avant de confirmer.";
      return void cx.notify();
    }
    const stacked = shown.stacked.length > 0 || shown.pr !== null;
    const target = asked.host;
    if (this.ticketProject() !== target) { this.cancelSub = null; return void cx.notify(); }
    const subtask = asked.subtask;
    this.cancelSub = { key, host: target, phase: "sending", subtask };
    this.cancelSubError = "";
    cx.notify();
    const turn = this.opens;
    cx.spawn(async (cx) => {
      const reply = await call("tickets.cancelSubtask", { issueKey: key, subtask, reason, ...(stacked ? { confirm: true as const } : {}), ...(target ? { host: target } : {}) });
      if (turn !== this.opens) return;
      this.cancelSub = null;
      const outcome = gestureOutcome(reply);
      if (outcome === "unknown") this.cancelSubError = "Forge n’a pas confirmé l’annulation : la console relit le ticket.";
      else if ("error" in reply) this.cancelSubError = reply.error.message;
      this.readIssue(turn, key, target, cx);
      cx.notify();
    });
  }

  /**
   * What the ticket waits for (T-12), beside Close: each ticket it waits for, with a way to stop (ticket.depends-remove), and
   * a way to wait for another open ticket of the same host (ticket.depends-add). forge refuses what the rule refuses (a loop,
   * a cancelled ticket, a ticket already launched) and the screen says it as forge does. Not drawn for a ticket done or cancelled.
   */
  waitsControl(key: string, host: string | undefined, issue: IssueDetail | null): NativeElement | undefined {
    if (!issue || issue.key !== key || closedIssue(issue)) return undefined;
    const waits = issue.dependsOn ?? [];
    const chip = (id: string, label: string, color: `#${string}`, act: (cx: Context) => void) => h_flex().id(id).flex_none().h(30).px(10).items_center().rounded(8)
      .border_1().border_color("#3A4049").text_size(12.5).text_color(color).cursor_pointer().hover((style) => style.text_color("#ffffff"))
      .on_click((_event, cx) => act(cx)).child(label);
    // A menu or an error left by another ticket is not this one's.
    if (this.waitsMenu !== null && this.waitsMenu.key !== key) { this.waitsMenu = null; this.waitsError = ""; }
    const open = this.waitsMenu?.key === key;
    // The other tickets still open on this host that it does not wait for yet.
    const offer = !open ? [] : (this.issues ?? []).filter((one) => one.key !== key && one.host === issue.host && !closedIssue(one)
      && !waits.some((w) => w.key === one.key)).slice(0, 8);
    return h_flex().flex_none().items_center().gap(6)
      .when(this.waitsError !== "", (el) => el.child(div().max_w(320).text_size(13).text_color("#F1C25B").truncate().child(this.waitsError)))
      .children(waits.map((w) => chip(`ticket-undepend-${w.key}`, w.status === "Annulé" ? `${w.key} annulé : en attente de votre réponse ✕` : issue.startsFrom === w.key && issue.retained !== true ? `Part de ${w.key} ✕` : `${w.satisfied && issue.retained !== true ? "A attendu" : "Attend"} ${w.key} · ${w.satisfied ? "fusionné" : w.status} ✕`, w.satisfied ? "#7FD3A0" : "#F1C25B",
        (cx) => this.changeWaits(key, host, w.key, false, cx))))
      .children(offer.map((one) => chip(`ticket-depend-${one.key}`, `+ ${one.key}`, "#C0C6CF", (cx) => this.changeWaits(key, host, one.key, true, cx))))
      .child(chip("ticket-depend-menu", open ? "Fermer" : "Attendre un ticket", "#C0C6CF", (cx) => {
        this.waitsMenu = open ? null : { key, host }; this.waitsError = ""; cx.notify();
      }));
  }

  /** One change of what the ticket waits for, then the ticket read again, whatever the answer. */
  changeWaits(key: string, host: string | undefined, on: string, add: boolean, cx: Context) {
    if (this.page !== "request" || this.requested !== key) return void cx.notify();
    const target = this.ticketProject();
    if (target === false) return void cx.notify();
    this.waitsError = "";
    const turn = this.opens;
    cx.spawn(async (cx) => {
      const reply = await call(add ? "tickets.depend" : "tickets.undepend", { issueKey: key, on, ...(target ? { host: target } : {}) });
      if (turn !== this.opens) return;
      this.waitsMenu = null;
      const outcome = gestureOutcome(reply);
      if (outcome === "unknown") this.waitsError = "Forge n’a pas confirmé le changement : la console relit le ticket.";
      else if ("error" in reply) this.waitsError = reply.error.message;
      this.readIssue(turn, key, target, cx);
      cx.notify();
    });
  }

  /**
   * Priority, beside Close: 0 (none) and 1 to 4 (1 the most urgent), the current one lit. A press sends ticket.priority
   * (the human's gesture, undone by pressing another); it counts at the next hand-out, a mission under way is kept.
   */
  priorityControl(key: string, host: string | undefined, issue: IssueDetail | null): NativeElement | undefined {
    if (!issue || issue.key !== key || closedIssue(issue) || issue.priority === undefined) return undefined;
    const busy = this.prioritizing !== null && this.prioritizing.key === key;
    const chip = (value: number) => {
      const on = issue.priority === value;
      const el = h_flex().id(`ticket-priority-${value}`).flex_none().h(36).px(10).min_w(36).items_center().justify_center().rounded(9).border_1()
        .border_color(on ? "#3B6EA8" : "#262A33").bg(on ? "#243A55" : "#20242D").text_size(13.5).font_semibold()
        .text_color(on ? "#9CC4F2" : "#C0C6CF").child(value === 0 ? "–" : priorityWord(value));
      return busy ? el.opacity(0.6) : el.cursor_pointer().hover((style) => style.text_color("#ffffff")).on_click((_event, cx) => this.setPriority(key, host, value, cx));
    };
    return h_flex().flex_none().items_center().gap(6)
      .when(this.priorityError !== "", (el) => el.child(div().max_w(320).text_size(13).text_color("#F1C25B").truncate().child(this.priorityError)))
      .child(div().text_size(13).text_color("#9AA2AD").child("Priorité"))
      .children([0, 1, 2, 3, 4].map(chip))
      // T-79 : la distribution la traite avec la priorité d'un ticket qui l'attend ; la sienne ne change pas.
      .when(issue.effectivePriority !== undefined, (el) => el.child(div().text_size(13).text_color("#9AA2AD").child(`distribuée en ${priorityWord(issue.effectivePriority!.priority)} pour ${issue.effectivePriority!.for}`)));
  }

  /** ticket.priority, then the ticket read again, whatever the answer. */
  setPriority(key: string, host: string | undefined, priority: number, cx: Context) {
    if (this.page !== "request" || this.requested !== key || this.prioritizing !== null || this.issue?.priority === priority) return void cx.notify();
    const target = this.ticketProject();
    if (target === false) return void cx.notify(); // its readings disagree, or no project is sure
    this.prioritizing = { key, host: target };
    this.priorityError = "";
    cx.notify();
    const turn = this.opens;
    cx.spawn(async (cx) => {
      const reply = await call("tickets.priority", { issueKey: key, priority, ...(target ? { host: target } : {}) });
      if (turn !== this.opens) return; // the operator opened another page meanwhile
      this.prioritizing = null;
      const outcome = gestureOutcome(reply);
      if (outcome === "unknown") this.priorityError = "Forge n’a pas confirmé le changement : la console relit le ticket.";
      else if ("error" in reply) this.priorityError = reply.error.message;
      this.readIssue(turn, key, target, cx);
      cx.notify();
    });
  }

  /** The confirmed Close: ticket.cancel, then the ticket read again, whatever the answer. */
  closeTicket(key: string, host: string | undefined, cx: Context) {
    if (this.page !== "request" || this.requested !== key || this.closing?.key !== key || this.closing.phase !== "confirm") return void cx.notify();
    // The ticket is cancelled where it was read: a page opened without an alias names the host its detail gave, so the
    // engine never picks another project's ticket of the same key; with no host known at all, only while the lists
    // themselves are read without one.
    // The project is the one of the first click: a reading that names another one since makes the confirmation void.
    const target = this.closing.host;
    if (this.ticketProject() !== target) { this.closing = null; return void cx.notify(); }
    this.closing = { key, host: target, phase: "sending" };
    this.closeError = "";
    cx.notify();
    const turn = this.opens;
    cx.spawn(async (cx) => {
      const reply = await call("tickets.cancel", { issueKey: key, ...(target ? { host: target } : {}) });
      if (turn !== this.opens) return; // the operator opened another page meanwhile
      this.closing = null;
      const outcome = gestureOutcome(reply);
      if (outcome === "unknown") this.closeError = "Forge n’a pas confirmé la fermeture : la console relit le ticket.";
      else if ("error" in reply) this.closeError = reply.error.message;
      this.readIssue(turn, key, target, cx);
      cx.notify();
    });
  }

  /**
   * Herdr removes this copy (Terminal → Chat, other props) and calls this (herdr.d.ts: "async close(cx) for bounded
   * final cleanup"). What is on its way still settles in the shared store; its fields no longer write.
   */
  async close(_cx?: unknown) {
    if (this.chatPresent && !this.chatArrival) this.markSeen(true); // the absence counts from here
    this.closed = true;
  }

  render(): NativeElement {
    // A Pilot copy draws the conversation last read: from now on, that is the one on screen.
    if ((this.part === "pilot-chat" || this.part === "pilot-composer") && this.pilotTalk) {
      this.drawnTalk = { host: this.pilotTalk.host ?? "", conversation: this.pilotTalk.conversation ?? null };
    }
    // The rail and the side menu only draw what the page copy told: they never touch the ledger nor the texts kept.
    if (this.part === "rail") {
      this.adopt();
      return h_flex().id("console-rail-block").size_full().bg("#0A0C10").text_color("#EAEDF1").child(this.rail());
    }
    if (this.part === "nav") {
      this.adopt();
      return h_flex().id("console-nav").size_full().bg("#161920").text_color("#EAEDF1").text_size(14).child(this.sidebar());
    }
    this.syncFields();
    if (this.part === "tabs") return h_flex().id("console-tabs").size_full().bg("#0C0E12").text_color("#EAEDF1").child(this.tabStrip());
    if (this.part === "pilot-composer") return this.pilotComposer();
    if (this.part === "pilot-chat") return this.pilotChat();
    if (this.part === "pilot-menu") return this.pilotMenuView();
    if (this.part === "pilot-head") {
      // The header of Pilot's page, as the Issues page's: the square icon, "Pilote", the project and its control machine.
      const state = shared("console.state") as ConsoleState | undefined;
      return v_flex().id("console-pilot-head").size_full().pt(16).px(24).bg("#0F1115").text_color("#EAEDF1").text_size(14)
        .child(this.header("pilot", "Pilote", h_flex().child(pilotLine(state?.pilotName ?? "", state?.pilotHost)), this.pilotSwitch(state?.pilotHost)))
        .children(this.pilotNoteRowView(state?.pilotHost));
    }
    const page = this.page === "inbox" ? this.inboxPage() : this.page === "issues" ? this.issuesPage() : this.page === "request" ? this.missionPage()
      : this.page === "settings" ? this.settingsPage() : this.page === "briefs" ? this.briefsPage() : this.page === "notebook" ? this.notebookPage() : this.suiviPage();
    // The urgent entries of the notebook are seen without opening its page: at the head of the home pages.
    if (this.page === "issues" || this.page === "inbox") page.unshift(...this.notebookBanner());
    // A preview gesture held for the operator's yes is asked at the head of every page.
    page.unshift(...this.previewHeldBanner());
    // Texts the ledger could not place (another version's form): in sight on a ticket's page too, never lost.
    if (this.page === "request") page.splice(1, 0, ...this.unplacedPanel());
    // The target of the new console asked for a host that is no longer offered: said, until the operator goes elsewhere.
    if (this.targetNotice) page.unshift(this.note(this.targetNotice, "#F1C25B"));
    const body = v_flex().flex_1().min_h_0().px(24).pt(16).pb(20).gap(14).children(page);
    if (this.part === "page") {
      this.tell();
      // At a launch, while Pilot's terminal is awaited (`console.start`): a waiting page rather than the Issues,
      // which Pilot's page replaces in a few seconds.
      if (shared("console.start") === "pilot") return this.pilotStartPage();
      return v_flex().id("console-page").size_full().bg("#0F1115").text_color("#EAEDF1").text_size(14).child(body);
    }
    return h_flex().id("console").size_full().bg("#0F1115").text_color("#EAEDF1").text_size(14)
      .child(this.rail())
      .child(this.sidebar())
      .child(v_flex().flex_1().min_w_0().h_full().child(this.tabStrip()).child(body));
  }
}
