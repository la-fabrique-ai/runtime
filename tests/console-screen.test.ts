// The pure logic of the Console screen. The screen imports Herdr App's
// modules, which exist only inside Herdr App: they are replaced here by empty
// stand-ins, enough to load the file, never to draw it.
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { test } from "node:test";
import type { MissionDetail, QaRun, Question, Request, Stage, TicketRun } from "../workstation/console/engine/contract.ts";

// Each stand-in calls the test's hook of the same name (`globalThis.__herdr`), else throws: the journeys below drive
// the real view with a fake engine, a fake shared store and a record of every `hc` call.
const STAND_IN = "export class View {}; const H = (globalThis.__herdr ??= {});"
  + " const none = (name) => (...args) => { if (H[name]) return H[name](...args); throw new Error('not in Herdr App'); };"
  + " export const div = none('div'), svg = none('svg'), v_flex = none('v_flex'), h_flex = none('h_flex'), exec = none('exec'), notify = none('notify'), props = none('props'), run = none('run'), terminals = none('terminals'), pickFolder = none('pickFolder'), layout = none('layout'), nextCommand = none('nextCommand'), setShared = none('setShared'), shared = none('shared'), hc = none('hc'), home = none('home'), openOverlay = none('openOverlay'), closeOverlay = none('closeOverlay'), appHome = none('appHome'), readTextFile = none('readTextFile'), writeTextFile = none('writeTextFile'), settings = none('settings'), window = none('window'), checking = () => !globalThis.consoleStarts;"
  + " export const TextView = { markdown: (...args) => none('markdown')(...args) }, Input = { new: (...args) => none('input')(...args) }, InputState = { new: (o = {}) => { let v = o.value ?? ''; return { value: () => v, set_value: (x) => { v = x; } }; } }, Textarea = { new: (...args) => none('input')(...args) }, TextareaState = { new: (o = {}) => { let v = o.value ?? ''; return { value: () => v, set_value: (x) => { v = x; } }; } }, ScrollHandle = { get new() { return H.scrollHandleNew; } }, Scrollbar = { horizontal: (...args) => none('div')(...args) }, Popover = { new: (...args) => none('popover')(...args) };";
registerHooks({
  resolve(specifier, context, next) {
    if (["gpui-kit", "gpui-base", "herdr"].includes(specifier)) return { url: `data:text/javascript,${encodeURIComponent(STAND_IN)}`, shortCircuit: true };
    return next(specifier, context);
  },
});

interface Said { from: "agent" | "me"; text?: string; sent?: true; title?: string; context?: string; proposal?: { label: string; text: string; state: string }; waiting?: true }
// A computed path: the root type check never reads the screen, which only Herdr App's types describe.
const screen = new URL("../workstation/console/screen/main.ts", import.meta.url).href;
const { wasAtEnd, newLineAdded, questionThread, requestThread, pilotAddress, pilotOfHost, consoleLayout, browserStart, browserState, browserWatch, browserKey, pagesAsked, pageArg, browserTarget, browsersInLayout, tabOf, pilotInLayout, pilotLine, pilotTabClick, modeInLayout, fallbackInLayout, hostInLayout, nextPollTicks, sessionLine, resolvePending, chatDrawing, chatState, sendDecision, pilotSendOutcome, deliveredIn, pilotMenu, briefOutcome, answerRecorded, isSetName, setNameFrom, freshTickets, pilotMode, withPilotMode, executorsAtWork, qaStatus, stageOpens, deliveryStart, isOnScreen, canShip, canRead, canPreview, shownCommand, windowOpens, terminalWindow, withoutPlan, fixesOf, fixTarget, subtaskState, implementationsOf, listProblems, ticketId, projectLine, projectList, hostsToRead, engineTimeout, mergeProjects, withoutInventory, gestureOutcome, TIMED_OUT, requestOnScreen, askedAfterAnswer, draftDestination, bannerActions, pageView, defaultTab, branchesLine, followsMission, countLine, nobodyAtWork, unconfirmedLine, projectsState, hostAnswer, listAge, readsThisTick, LIST_OLD_AFTER, splitBlocks, tableCells, codeMarkdown, timeSeparator, threadEntries, scrolledAway, messageKeys, distanceFromEnd, endMark, backFrom, messageKey, activity, mergeActions, ...rest } = await import(screen) as {
  mergeActions: (before: Map<string, { kind: string; path?: string }[]>, messages: { at: string; text: string }[], actions: { kind: string }[][] | undefined) => { groups: { kind: string }[][] | undefined; kept: Map<string, { kind: string }[]> };
  activity: (session: string | undefined, messages: number, actions: { kind: string; path?: string }[][] | undefined) => { last: { kind: string; path?: string }; count: number } | null;
  backFrom: (seen: { at: string; key: string; when: number } | undefined, messages: { who: string; at: string; text: string; pending?: true }[], now: number, truncated?: boolean) => { first: string; count: number; away: number } | null;
  messageKey: (message: { at: string; text: string }) => string;
  messageKeys: (messages: { at: string; text: string }[]) => string[];
  distanceFromEnd: (handle: object | null | undefined) => number | undefined;
  endMark: (messages: { who: string; at: string; text: string; pending?: true }[]) => string;
  timeSeparator: (previous: string | undefined, at: string, now: number) => string;
  threadEntries: (messages: { who: string; at: string; text: string; pending?: true }[], truncated: boolean | undefined, now: number, back?: { first: string; count: number; away: number } | null, did?: { actions?: { kind: string; path?: string }[][]; session?: string; read: number }) => { kind: string; text?: string; index?: number }[];
  scrolledAway: (away: number, deltaY: number) => number;
  wasAtEnd: (away: number, before: number, after: number) => boolean;
  splitBlocks: (text: string) => ({ kind: string; text?: string; lang?: string; head?: string[]; align?: string[]; rows?: string[][] })[];
  tableCells: (line: string) => string[];
  codeMarkdown: (text: string) => string;
  [name: string]: unknown;
  newLineAdded: (before: string, after: string) => boolean;
  pilotSendOutcome: (reply: unknown) => { kind: string; text: string };
  deliveredIn: (messages: { who: string; at: string; text: string }[], text: string, marker: { who: string; at: string; text: string } | null) => boolean;
  unconfirmedLine: (subject: "answer" | "opening" | "brief" | "message") => string;
  projectsState: (projects: { host: string }[] | null, error: string) => string;
  fixesOf: <T extends { kind?: string }>(tickets: T[]) => T[];
  fixTarget: (ticket: { kind?: string; fixes?: string }, tickets: { id: string; key?: string }[]) => string | undefined;
  subtaskState: (ticket: { id: string; status?: string }, run: TicketRun | undefined, requests: Request[]) => string;
  listProblems: (problems: string[]) => string[];
  nobodyAtWork: (team?: "unavailable") => string;
  ticketId: (host: string | undefined, key: string) => string;
  projectLine: (project: { host: string; reachable: boolean; outdated?: boolean }, missions: number | null) => string;
  hostAnswer: (reply: object) => { up: boolean; outdated: boolean };
  listAge: (lists: { missions: unknown[] | null; missionsError: string; missionsAt?: number } | undefined, now: number, maxAge?: number) => { since: number; failed: boolean } | null;
  readsThisTick: (ticks: number, up: boolean | undefined) => boolean;
  LIST_OLD_AFTER: number;
  projectList: (lists: Record<string, unknown> | undefined, kind: "issues" | "missions", reachable: boolean) => { rows: unknown[] | undefined; error: string; problems: string[] };
  hostsToRead: (projects: { host: string; name: string; reachable: boolean }[] | null, failed: boolean) => (string | undefined)[];
  engineTimeout: (action: string, withAlias?: boolean) => number;
  gestureOutcome: (reply: unknown) => string;
  TIMED_OUT: string;
  withoutInventory: (error: string) => boolean;
  mergeProjects: (known: { host: string; name: string; reachable: boolean }[] | null, fresh: { host: string; name: string; reachable: boolean }[]) => { host: string }[];
  requestOnScreen: (requests: Request[], asked: string, explicit: boolean) => Request | undefined;
  bannerActions: (input: { problem: boolean; open: boolean; conversation: boolean; retrying: boolean }) => string[];
  askedAfterAnswer: (requests: Request[], answered: string) => string;
  draftDestination: (draft: { ticket: string; kind: "request" | "question"; id: string } | undefined, detail: unknown) => unknown;
  defaultTab: (stage: Stage | undefined, reached: number, detail: Pick<MissionDetail, "stage" | "problems" | "plan"> | null) => string;
  branchesLine: (tickets: { kind?: string }[]) => string;
  followsMission: (input: { listed: boolean; read: boolean; issue: { missionStage?: Stage } | null }) => boolean;
  countLine: (rows: unknown[] | null | undefined, error: string, one: string, many: string) => string;
  pageView: (input: { chosen: boolean; request: boolean; away: boolean }) => string;
  implementationsOf: <T extends { kind?: string }>(tickets: T[]) => T[];
  withoutPlan: (detail: Pick<MissionDetail, "stage" | "problems">) => string;
  terminalWindow: (address: string, title: string) => { kind: string; layout: { children: { content: Record<string, unknown> }[] } };
  qaStatus: (stage: Stage, runs: QaRun[], waiting?: boolean) => { state: string; pass: number };
  stageOpens: (stage: Stage, current: Stage, detail: Pick<MissionDetail, "qaRuns" | "plan"> | null) => boolean;
  deliveryStart: (argv: string[], cwd: string) => string[];
  canShip: (detail: { delivery?: string; deliveryCommands?: unknown; stale?: true }, refreshFailed: boolean, stage: Stage | undefined) => boolean;
  canRead: (detail: { delivery?: string; deliveryCommands?: unknown }, stage: Stage | undefined) => boolean;
  canPreview: (detail: { delivery?: string; deliveryCommands?: { fetch: string[]; ship: string[]; preview?: string[] } }, stage: Stage | undefined) => boolean;
  shownCommand: (argv: string[]) => string;
  windowOpens: (page: string, here: string, launched: string) => boolean;
  isOnScreen: (detail: { issueKey: string; host?: string }, key: string, host: string | undefined) => boolean;
  questionThread: (question: Question) => Said[];
  requestThread: (request: Request) => Said[];
  pilotAddress: (list: Record<string, unknown>[], where: MissionDetail["pilotTerminal"]) => string | undefined;
  pilotOfHost: (host: string | undefined) => MissionDetail["pilotTerminal"];
  consoleLayout: (engine: string, pilot: string | undefined, active: "console" | "pilot" | "browser", mode?: "chat" | "terminal", fallback?: boolean, host?: string, browsers?: string[], current?: string) => Record<string, unknown>;
  browserStart: (bin: string, cwd: string, page?: string) => string[];
  browserState: (list: Record<string, unknown>[], kept: unknown) => "none" | "live" | "ended" | "unlisted";
  browserWatch: (state: "none" | "live" | "ended" | "unlisted", missed: number) => { missed: number; drop: boolean };
  browserKey: (listing: string, tty: string) => string | undefined;
  pagesAsked: (text: string | null) => string[];
  pageArg: (page: string) => string;
  browserTarget: (usable: string[], current: string | undefined) => string | undefined;
  browsersInLayout: (tree: unknown) => string[];
  tabOf: (value: unknown) => string;
  hostInLayout: (tree: unknown) => string;
  pilotInLayout: (tree: unknown) => string | undefined;
  pilotLine: (name: string, host: string | undefined) => string;
  pilotTabClick: (tab: "console" | "pilot", known: boolean) => string;
  modeInLayout: (tree: unknown) => string;
  fallbackInLayout: (tree: unknown) => boolean;
  nextPollTicks: (current: number, changed: boolean, session: string) => number;
  sessionLine: (session: string | undefined) => { text: string; terminal: boolean };
  chatDrawing: (mode: string, readable: boolean) => string;
  chatState: (read: boolean, count: number, truncated?: boolean, session?: string) => string;
  resolvePending: (messages: { who: string; at: string; text: string }[], pending: { text: string; marker: { who: string; at: string; text: string } | null; sentAt: number }[], now: number) => { shown: { who: string; text: string; pending?: true }[]; pending: unknown[]; unconfirmed: string[] };
  sendDecision: (reply: unknown, host?: string) => { send: boolean; why: string };
  briefOutcome: (reply: unknown) => { kind: string; text: string; notice?: string };
  answerRecorded: (detail: unknown, action: string, payload: unknown) => boolean;
  isSetName: (name: string) => boolean;
  setNameFrom: (folder: string) => string;
  freshTickets: (issues: { key: string; title: string; missionStage?: string }[]) => { key: string; title: string }[];
  pilotMenu: (issues: { key: string; title: string; missionStage?: string }[], opened?: ReadonlySet<string>) => { key: string; title: string }[];
  pilotMode: (modes: Record<string, string> | undefined, host: string | undefined) => string;
  withPilotMode: (modes: Record<string, string> | undefined, host: string | undefined, mode: string) => Record<string, string>;
  executorsAtWork: (runs: TicketRun[]) => { executor: string; ticketId: string }[];
};

const question = (more: Partial<Question>): Question => ({ id: "q1", text: "Qui reçoit les messages ?", context: "Tous les joueurs, ou ceux qui ont accepté.",
  proposals: ["Seulement les joueurs qui ont accepté."], replies: [], ...more });

test("a new question is one message of Pilot: the question, its context and the proposal to validate (state 05)", () => {
  assert.deepEqual(questionThread(question({})).map((one) => [one.from, one.title, one.context, one.proposal?.text, one.proposal?.state]),
    [["agent", "Qui reçoit les messages ?", "Tous les joueurs, ou ceux qui ont accepté.", "Seulement les joueurs qui ont accepté.", "open"]]);
});

test("after a reply, the first proposal is muted, the reply is the operator's bubble, and the updated proposal can be validated (state 05b)", () => {
  const said = questionThread(question({ proposals: ["Oui.", "Oui, le texte seulement."], replies: ["Seulement le texte."] }));
  assert.deepEqual(said.map((one) => [one.from, one.proposal?.text ?? one.text, one.proposal?.state]), [
    ["agent", "Oui.", "old"],
    ["me", "Seulement le texte.", undefined],
    ["agent", "Oui, le texte seulement.", "open"],
  ]);
  assert.equal(said[2]!.title, undefined); // the question is asked once
});

test("while Pilot updates its proposal, nothing can be validated: the conversation ends on its waiting line", () => {
  const said = questionThread(question({ replies: ["Seulement le texte."] }));
  assert.deepEqual(said.map((one) => [one.from, one.proposal?.state ?? (one.waiting ? "waiting" : one.text)]),
    [["agent", "old"], ["me", "Seulement le texte."], ["agent", "waiting"]]);
});

test("a validated question shows the answer kept in place of the button, after the whole exchange", () => {
  const said = questionThread(question({ proposals: ["Oui.", "Oui, le texte seulement."], replies: ["Seulement le texte."], answer: "Oui, le texte seulement." }));
  assert.deepEqual([said.at(-1)!.proposal?.text, said.at(-1)!.proposal?.state], ["Oui, le texte seulement.", "validated"]);
  assert.equal(said.filter((one) => one.proposal?.state === "open").length, 0);
});

test("a question without proposal is the question alone: the operator writes the answer", () => {
  const said = questionThread(question({ proposals: [], context: "" }));
  assert.deepEqual(said, [{ from: "agent", title: "Qui reçoit les messages ?" }]);
  // Answered without any proposal: the operator's bubble, and no proposal invented for Pilot.
  assert.deepEqual(questionThread(question({ proposals: [], context: "", answer: "Tous." })),
    [{ from: "agent", title: "Qui reçoit les messages ?" }, { from: "me", text: "Tous.", sent: true }]);
});

test("an answer that is not Pilot's proposal is the operator's own text: the proposal is muted, the answer is the operator's bubble", () => {
  // The runtime records the operator's text as the answer and gives no replies.
  const said = questionThread(question({ proposals: ["E-mail"], answer: "SMS" }));
  assert.deepEqual(said.map((one) => [one.from, one.proposal?.state ?? one.text, one.sent]), [["agent", "old", undefined], ["me", "SMS", true]]);
});

test("an agent's request reads as a conversation: the recommendation while open, then the operator's bubble once answered", () => {
  const asked: Request = { id: "4", from: "dev", ticketId: "2", text: "Quel fuseau horaire ?", context: "", choices: ["Celui du golf.", "UTC."] };
  assert.deepEqual(requestThread(asked).map((one) => [one.from, one.title, one.proposal?.text, one.proposal?.state]), [["agent", "Quel fuseau horaire ?", "Celui du golf.", "open"]]);
  const said = requestThread({ ...asked, answer: "UTC." });
  assert.deepEqual(said.map((one) => [one.from, one.proposal?.state ?? one.text, one.sent]), [["agent", "old", undefined], ["me", "UTC.", true]]);
});

test("Pilot's terminal is the one with its name on its machine; none while the engine or Herdr does not know it (state 04)", () => {
  const list = [
    { address: "ai-dev-control-2/t1", name: "agent" }, // another machine whose name starts the same
    { address: "ai-dev-control/t3", name: "shell" },
    { address: "ai-dev-control/t7", name: "agent" },
  ];
  assert.equal(pilotAddress(list, { machine: "ai-dev-control", name: "agent" }), "ai-dev-control/t7");
  assert.equal(pilotAddress(list, undefined), undefined);
  assert.equal(pilotAddress(list.slice(0, 2), { machine: "ai-dev-control", name: "agent" }), undefined);
});

test("the executors at work are those holding a running sub-task, each once (state 07)", () => {
  const run = (id: string, executor: string | undefined, ended = false): TicketRun => ({ id, branch: "", steps: [{ kind: "build", tool: "claude", startedAt: "2026-12-02T10:00:00Z", ...(ended ? { endedAt: "2026-12-02T10:30:00Z" } : {}) }], ...(executor ? { executor } : {}) });
  assert.deepEqual(executorsAtWork([run("1", "exec-1", true), run("2", "exec-1"), run("3", undefined), run("4", "exec-2"), run("5", "exec-2")]),
    [{ executor: "exec-1", ticketId: "2" }, { executor: "exec-2", ticketId: "4" }]);
});

test("the QA's state: a pass runs while the ticket is in test, the last verdict speaks once it has left (state 09)", () => {
  const ko: QaRun = { at: "2026-12-02T11:00:00Z", verdict: "ko", report: "Le retour au texte d’origine échoue.", note: "qa: ko" };
  assert.deepEqual(qaStatus("develop", []), { state: "none", pass: 0 });
  assert.deepEqual(qaStatus("test", []), { state: "running", pass: 1 });
  assert.deepEqual(qaStatus("develop", [ko]), { state: "ko", pass: 1 }); // its fixes are being built
  assert.deepEqual(qaStatus("test", [ko]), { state: "running", pass: 2 });
  assert.deepEqual(qaStatus("test", [ko, { at: "2026-12-02T12:00:00Z", report: "Tout passe." }]), { state: "running", pass: 2 }); // report seen, verdict not yet
  assert.deepEqual(qaStatus("validate", [ko, { at: "2026-12-02T12:00:00Z", verdict: "ok" }]), { state: "ok", pass: 2 });
});

test("each delivery gesture runs the engine's argv as arguments, never as a shell line, from the home folder, and only for the ticket on screen (state 10)", () => {
  const fetch = ["/opt/forge/cli/forge", "fetch", "FG-729", "--host", "ai-dev"];
  const start = deliveryStart(fetch, "/home/x");
  assert.deepEqual(start.slice(-fetch.length), fetch); // each argument stays one argument
  assert.equal(start[start.indexOf("--cwd") + 1], "/home/x");
  assert.equal(isOnScreen({ issueKey: "FG-729", host: "ai-dev" }, "FG-729", "ai-dev"), true);
  assert.equal(isOnScreen({ issueKey: "FG-729", host: "forge-local" }, "FG-729", "ai-dev"), false); // the same key on another host
  assert.equal(isOnScreen({ issueKey: "FG-729" }, "FG-729", undefined), true); // a single host
  assert.equal(shownCommand(["/opt/my forge/forge", "ship", "FG-729"]), "'/opt/my forge/forge' ship FG-729");
});

test("Livrer only for a ticket waiting for review, at the freshest stage known; Relire also once delivered", () => {
  const commands = { fetch: ["/f", "fetch", "FG-729"], ship: ["/f", "ship", "FG-729"] };
  const review = { delivery: "human-review" as const, deliveryCommands: commands };
  assert.equal(canShip(review, false, "validate"), true);
  assert.equal(canShip(review, false, "develop"), false); // the list says it is back in development
  assert.equal(canRead(review, "develop"), false);
  assert.equal(canPreview(review, "validate"), false); // no web project in the clone: Voir is greyed
  assert.equal(canPreview({ ...review, deliveryCommands: { ...commands, preview: ["/f", "preview", "FG-729"] } }, "validate"), true);
  assert.equal(canShip({ ...review, stale: true }, false, "validate"), false);
  assert.equal(canShip(review, true, "validate"), false); // a failed refresh
  assert.equal(canShip({ delivery: "held", deliveryCommands: commands }, false, "validate"), false); // Pilot decides
  assert.equal(canShip({ delivery: "pr-review", deliveryCommands: commands }, false, "validate"), false);
  assert.equal(canRead({ delivery: "pr-review", deliveryCommands: commands }, "validate"), true);
});

test("journey: switching host while a delivery terminal starts: its window never opens over the other ticket", () => {
  const launched = ticketId("ai-dev", "FG-729");
  assert.equal(windowOpens("request", ticketId("forge-local", "FG-729"), launched), false);
  assert.equal(windowOpens("issues", launched, launched), false);
  assert.equal(windowOpens("request", launched, launched), true);
});
test("a terminal is shown in a window over the console: the bar that brings the operator back, then the live terminal", () => {
  const window = terminalWindow("ai-dev-control/t7", "Pilot · ai-dev-control");
  assert.equal(window.kind, "window");
  assert.deepEqual(window.layout.children.map((block) => block.content), [{ mod: "console-bar", props: { title: "Pilot · ai-dev-control" } }, { terminal: "ai-dev-control/t7" }]);
});

test("a mission without sub-tasks shows its problems, Pilot splitting only while it prepares, else that there is none", () => {
  const cancelled = { text: "Toutes les sous-tâches sont annulées.", retryAt: null };
  assert.equal(withoutPlan({ stage: "develop", problems: [cancelled] }), "blocked");
  assert.equal(withoutPlan({ stage: "prepare", problems: [cancelled] }), "blocked"); // never hidden behind "Pilot découpe la spec"
  assert.equal(withoutPlan({ stage: "prepare" }), "splitting");
  assert.equal(withoutPlan({ stage: "develop", problems: [] }), "none");
});

test("the Test page stays open once a QA pass exists, even after a failed pass sent the ticket back to dev (state 09)", () => {
  const ko: QaRun = { at: "2026-12-02T11:00:00Z", verdict: "ko" };
  assert.equal(stageOpens("test", "develop", { qaRuns: [ko] }), true);
  assert.equal(stageOpens("test", "develop", { qaRuns: [] }), false);
  assert.equal(stageOpens("validate", "develop", { qaRuns: [ko] }), false);
  assert.equal(stageOpens("prepare", "test", null), true);
});

test("while a request waits for the operator during the test, the QA does not say it is running", () => {
  assert.deepEqual(qaStatus("test", [], true), { state: "waiting", pass: 1 });
});

test("the fixes are the sub-tasks the runtime marks as fixes, started or not, each named as the fix of its target", () => {
  const tickets = [{ id: "FG-729.3", key: "FG-729.3", kind: "implementation" as const }, { id: "FG-729.5", key: "FG-729.5", kind: "fix" as const, fixes: "FG-729.3" }];
  assert.deepEqual(fixesOf(tickets).map((ticket) => ticket.id), ["FG-729.5"]);
  assert.equal(fixTarget(tickets[1]!, tickets), "FG-729.3");
  assert.equal(fixTarget(tickets[0]!, tickets), undefined);
});

test("a sub-task's state is the runtime's status: three done sub-tasks are three done, never 'en correction'", () => {
  const run: TicketRun = { id: "1", branch: "", steps: [{ kind: "build", tool: "claude", startedAt: "2026-12-02T10:00:00Z" }] };
  assert.equal(subtaskState({ id: "1", status: "done" }, run, []), "done");
  assert.equal(subtaskState({ id: "1", status: "in-dev" }, run, []), "running");
  assert.equal(subtaskState({ id: "1", status: "ready" }, undefined, []), "todo");
  const asked: Request = { id: "4", from: "dev", ticketId: "1", text: "?", context: "", choices: [] };
  assert.equal(subtaskState({ id: "1", status: "in-dev" }, run, [asked]), "waiting");
});

test("a PR is promised for each implementation only: a fix lives on its target's branch", () => {
  const tickets = [{ id: "1", kind: "implementation" as const }, { id: "2", kind: "fix" as const }, { id: "3" }];
  assert.deepEqual(implementationsOf(tickets).map((ticket) => ticket.id), ["1", "3"]);
});

test("forge's problems with its lists are shown once each, beside the issues", () => {
  assert.deepEqual(listProblems(["Ticket illisible : FG-12", "Ticket illisible : FG-12", " "]), ["Ticket illisible : FG-12"]);
});

test("several hosts: one project per host, its missions and host under its name, an unreachable one said so without hiding the others", () => {
  // A host without forge rpc answers: it is up, and its line says what the other pages say, the update.
  assert.deepEqual(hostAnswer({ error: { code: "host_outdated", message: "forge doit être mis à jour sur l’hôte" } }), { up: true, outdated: true });
  assert.deepEqual(hostAnswer({ error: { code: "failed", message: "L’hôte du runtime ne répond pas." } }), { up: false, outdated: false });
  assert.deepEqual(hostAnswer({ data: [] }), { up: true, outdated: false });
  const projects = [{ host: "ai-dev", name: "FlashGolf", reachable: true }, { host: "cloud", name: "LBA", reachable: false }, { host: "forge-local", name: "Jiroo", reachable: true }];
  assert.deepEqual(hostsToRead(projects, false), ["ai-dev", "cloud", "forge-local"]); // the unreachable one is tried again
  assert.deepEqual(hostsToRead(null, false), []); // not known yet: nothing read on a guess
  assert.deepEqual(hostsToRead(null, true), [undefined]); // an older engine: its only host, as before
  assert.notEqual(ticketId("ai-dev", "FG-729"), ticketId("forge-local", "FG-729")); // the same key on two hosts
});

test("when the team could not be read, the page says so instead of showing that nobody holds a sub-task", () => {
  assert.match(nobodyAtWork("unavailable"), /pas pu être lue/);
  assert.doesNotMatch(nobodyAtWork(undefined), /pas pu être lue/);
});

// What the engine may take for each action, recomputed from the protocol's budgets (VERBS) and the client's SSH
// margin, call by call as workstation/console/engine/forge.ts and engine.ts make them.
test("no delay of the screen is under what the engine may take for the action, the Pilot's start included for an answer", async () => {
  const { VERBS } = await import("../shared/src/workstation-api/verbs.ts");
  const { SSH_MARGIN_MS } = await import("../workstation/src/services/host/rpc-client.ts");
  const c = (verb: keyof typeof VERBS) => VERBS[verb].budgetMs + SSH_MARGIN_MS;
  const mission = c("ticket.read") + c("status");
  // An answer: the ticket, the mission, the gesture, then pilot.start and the gesture again (pilot-not-told), the mission.
  const answer = c("ticket.read") + mission + c("request.answer") + c("pilot.start") + c("request.answer") + mission;
  const engine: Record<string, number> = {
    "projects.list": c("status"), "issues.list": c("tickets.list"), "missions.list": c("tickets.list"), "issues.show": c("ticket.read"),
    "missions.show": mission, "develop.start": mission, "missions.create": c("pilot.open") + mission,
    "requests.answer": answer, "questions.reply": answer, "questions.validate": answer,
    "tickets.retry": c("ticket.retry"), "tickets.cancel": c("ticket.cancel"), "tickets.replace": c("ticket.replace"),
    "pilot.messages": c("pilot.messages"), "pilot.send": c("pilot.send"), "agents.restartPilot": c("pilot.start"),
    "agents.read": c("agents.read"), "agents.set": c("agents.write"), "launch.read": c("launch.read"), "launch.write": c("launch.write"), "preview-env.read": c("preview-env.read"), "preview-env.write": c("preview-env.write"), "briefs.list": c("brief.read"), "briefs.push": 180_000 + c("brief.read"),
  };
  for (const [action, max] of Object.entries(engine)) {
    assert.ok(engineTimeout(action) > max, `${action}: the screen waits ${engineTimeout(action)} ms, the engine may take ${max}`);
    if (action !== "projects.list") assert.ok(engineTimeout(action, false) > max + c("status"), `${action} without an alias`);
  }
});

test("an unknown outcome is never a refusal", () => {
  assert.equal(gestureOutcome({ error: { code: "outcome_unknown", message: "Forge n’a pas confirmé l’action à temps. Vérifiez le ticket avant de réessayer." } }), "unknown");
  assert.equal(gestureOutcome({ error: { code: "failed", message: TIMED_OUT } }), "unknown"); // the screen stopped waiting
  assert.equal(gestureOutcome({ error: { code: "failed", message: "Réponse vide." } }), "refused");
});test("journey: two successive QA requests: after the first answer, the second is on screen and answerable", () => {
  const ask = (id: string, answer?: string): Request => ({ id, from: "dev", text: `question ${id}`, context: "", choices: [], ...(answer ? { answer } : {}) });
  assert.equal(requestOnScreen([ask("1"), ask("2")], "", false)?.id, "1");
  const after = [ask("1", "oui"), ask("2")];
  const asked = askedAfterAnswer(after, "1");
  assert.equal(asked, ""); // no stale choice
  assert.equal(requestOnScreen(after, asked, false)?.id, "2");
  assert.equal(requestOnScreen(after, "1", false)?.id, "2"); // a stale choice never hides it
  assert.equal(askedAfterAnswer([ask("1", "oui")], "1"), "1"); // the last one stays readable
  assert.equal(requestOnScreen([ask("1", "oui")], "1", true)?.id, "1");
});

test("leaving a request's conversation shows the board and the report until the operator comes back to it", () => {
  assert.equal(pageView({ chosen: false, request: true, away: false }), "conversation");
  assert.equal(pageView({ chosen: false, request: true, away: true }), "board"); // the QA report stays reachable
  assert.equal(pageView({ chosen: true, request: true, away: false }), "card");
  assert.equal(pageView({ chosen: false, request: false, away: false }), "board");
});

test("a ticket in development with neither spec nor plan and with problems opens on its problems, not on Pilot's questions", () => {
  const cancelled = { text: "Toutes les sous-tâches sont annulées.", retryAt: null };
  assert.equal(defaultTab("develop", 1, { stage: "develop", problems: [cancelled] }), "plan"); // the page of the problems and "Réessayer"
  assert.equal(defaultTab("develop", 1, { stage: "develop", problems: [] }), "questions");
  assert.equal(defaultTab("test", 1, null), "test");
  assert.equal(defaultTab("prepare", 2, null), "spec");
});

test("the plan never promises a branch to a fix", () => {
  // The count is only said in words: the number of branches, a fix counted in none.
  assert.match(branchesLine([{ kind: "implementation" }, { kind: "implementation" }]), /^2 branches/);
  assert.match(branchesLine([{ kind: "implementation" }, { kind: "fix" }]), /^une branche/);
});

test("diagnostics keep their project: a failed project never reads as empty, and its problems stay under it", () => {
  const lists = (more: Record<string, unknown>) => ({ issues: null, issuesError: "", issuesProblems: [], missions: null, missionsError: "", missionsProblems: [], ...more });
  const failed = projectList(lists({ missionsError: "forge n’a pas répondu" }), "missions", true);
  assert.equal(failed.rows, undefined); // not "Aucune mission"
  assert.equal(failed.error, "forge n’a pas répondu");
  assert.notEqual(projectList(undefined, "issues", false).error, ""); // unreachable: said so, not "Chargement…"
  assert.deepEqual(projectList(lists({ issues: [], issuesProblems: ["FG-12 illisible"] }), "issues", true), { rows: [], error: "", problems: ["FG-12 illisible"] });
  assert.match(projectLine({ host: "ai-dev", reachable: true }, null), /illisibles/);
});

test("a mission that left the list before its first reading is still read, from its issue's stage", () => {
  assert.equal(followsMission({ listed: false, read: false, issue: { missionStage: "validate" } }), true);
  assert.equal(followsMission({ listed: false, read: false, issue: {} }), false); // an issue never handed to Pilot
  assert.equal(followsMission({ listed: false, read: false, issue: null }), false);
});

test("a project already known keeps being read by its alias, whatever a new inventory leaves out", () => {
  const known = [{ host: "ai-dev", name: "FlashGolf", reachable: true }, { host: "cloud", name: "LBA", reachable: true }];
  assert.deepEqual(mergeProjects(known, [{ host: "ai-dev", name: "FlashGolf", reachable: false }]).map((project) => project.host), ["ai-dev", "cloud"]);
  assert.deepEqual(mergeProjects(null, known).map((project) => project.host), ["ai-dev", "cloud"]);
});

test("a draft never changes addressee: typed for request 2, 2 answered elsewhere, 3 arrives: nothing goes to 3", () => {
  const ask = (id: string, answer?: string): Request => ({ id, from: "dev", text: `question ${id}`, context: "", choices: [], ...(answer ? { answer } : {}) });
  const mission = (requests: Request[], questions: Question[] = []) => ({ issueKey: "FG-729", host: "ai-dev", questions, development: { tickets: [], requests } });
  const draft = { ticket: ticketId("ai-dev", "FG-729"), kind: "request" as const, id: "2" };
  assert.deepEqual(draftDestination(draft, mission([ask("1", "oui"), ask("2"), ask("3")])), draft); // explicit or implicit, it goes to 2
  assert.equal(draftDestination(draft, mission([ask("1", "oui"), ask("2", "ailleurs"), ask("3")])), null); // never to 3
  assert.equal(draftDestination(draft, { ...mission([ask("2")]), host: "forge-local" }), null); // the same key on another host
  const forQuestion = { ticket: ticketId("ai-dev", "FG-729"), kind: "question" as const, id: "q1" };
  assert.equal(draftDestination(forQuestion, mission([], [question({ answer: "Tous." })])), null);
  assert.deepEqual(draftDestination(forQuestion, mission([], [question({})])), forQuestion);
});

test("with an open request and a blocking problem at once, both Répondre and Réessayer stay reachable", () => {
  assert.deepEqual(bannerActions({ problem: true, open: true, conversation: false, retrying: false }), ["retry", "see-request"]);
  assert.deepEqual(bannerActions({ problem: true, open: true, conversation: true, retrying: false }), ["retry"]); // the conversation is the answer
  assert.deepEqual(bannerActions({ problem: false, open: true, conversation: false, retrying: false }), ["see-request"]);
});

test("on the Test page, an answered request clicked in « Vos réponses » shows that conversation", () => {
  const ask = (id: string, answer?: string): Request => ({ id, from: "dev", text: `question ${id}`, context: "", choices: [], ...(answer ? { answer } : {}) });
  const requests = [ask("1", "oui"), ask("2")];
  assert.equal(requestOnScreen(requests, "1", true)?.id, "1"); // chosen on purpose
  assert.equal(requestOnScreen(requests, "1", false)?.id, "2"); // a stale choice
});

test("a header never says 0 missions for a project whose reading failed", () => {
  assert.match(countLine(undefined, "forge n’a pas répondu", "mission en cours", "missions en cours"), /illisibles/);
  assert.doesNotMatch(countLine(undefined, "forge n’a pas répondu", "mission en cours", "missions en cours"), /0/);
  assert.match(countLine([], "", "mission en cours", "missions en cours"), /^0 /);
});

test("a failed inventory, whatever the reason the engine gives, never falls back to listing without a host", () => {
  assert.equal(withoutInventory("Le délai de lecture du runtime est dépassé."), false);
  assert.equal(withoutInventory("L’hôte du runtime ne répond pas."), false);
  assert.equal(withoutInventory(TIMED_OUT), false);
  assert.equal(withoutInventory("Action inconnue."), true); // an older engine: its only host, as before
});

test("Pilot's terminal of a host is found with no mission: machine <host>-control, name agent, the live one of several", () => {
  assert.deepEqual(pilotOfHost("forge-local"), { machine: "forge-local-control", name: "agent" });
  assert.equal(pilotOfHost(undefined), undefined);
  const list = [
    { address: "forge-local-control/t1", name: "agent", state: "exited" },
    { address: "forge-local-control/t2", name: "agent", state: "live" },
    { address: "forge-local-control/t3", name: "agent", state: "exited" },
    { address: "ai-dev-control/t1", name: "agent", state: "live" },
  ];
  assert.equal(pilotAddress(list, pilotOfHost("forge-local")), "forge-local-control/t2"); // a restarted session: the live one
  assert.equal(pilotAddress(list.filter((one) => one.state !== "live"), pilotOfHost("forge-local")), "forge-local-control/t3"); // else the last
  assert.equal(pilotAddress(list, pilotOfHost("cloud")), undefined);
});

test("Pilot is a tab of the window: the page area is a stack of the console's page and Pilot's live terminal", () => {
  const before = consoleLayout("/e/engine.sh", undefined, "console");
  assert.equal(pilotInLayout(before), undefined);
  const after = consoleLayout("/e/engine.sh", "forge-local-control/t2", "pilot");
  assert.equal(pilotInLayout(after), "forge-local-control/t2");
  const stack = (after as any).children[2].children[1];
  assert.equal(stack.type, "stack");
  assert.equal(stack.active, "console-pilot");
  const card = stack.children[1].children[1].children[0];
  assert.deepEqual(card.children[0].content, { terminal: "forge-local-control/t2" });
  // The console's copies keep their mod and props: the page keeps its ticket and drafts across the switch.
  assert.deepEqual(stack.children[0], (before as any).children[2].children[1].children[0]);
  assert.equal(JSON.stringify((after as any).children[0]), JSON.stringify((before as any).children[0]));
});

test("each browser is a page of the stack: a terminal that runs terminal-browser, kept across Pilot's changes", () => {
  const stackOf = (tree: any) => tree.children[2].children[1];
  // Without Pilot: the console's page and the browser's.
  const alone = consoleLayout("/e/engine.sh", undefined, "browser", "terminal", false, undefined, ["t7"], "t7");
  assert.deepEqual(stackOf(alone).children.map((child: any) => child.id), ["console-content", "console-browser-t7"]);
  assert.equal(stackOf(alone).active, "console-browser-t7");
  assert.deepEqual(browsersInLayout(alone), ["t7"]);
  assert.equal(pilotInLayout(alone), undefined);
  assert.deepEqual(stackOf(alone).children[1].children[0].children[0].content, { terminal: "t7" });
  // Several browsers: a page each, the one shown last on screen.
  const two = consoleLayout("/e/engine.sh", undefined, "browser", "terminal", false, undefined, ["t7", "t9"], "t9");
  assert.deepEqual(browsersInLayout(two), ["t7", "t9"]);
  assert.equal(stackOf(two).active, "console-browser-t9");
  // With Pilot: its page is drawn as before, and showing it keeps the browsers' terminals in the tree.
  const both = consoleLayout("/e/engine.sh", "forge-local-control/t2", "pilot", "chat", false, "forge-local", ["t7", "t9"], "t7");
  assert.deepEqual(stackOf(both).children.map((child: any) => child.id), ["console-content", "console-pilot", "console-browser-t7", "console-browser-t9"]);
  assert.equal(stackOf(both).active, "console-pilot");
  assert.deepEqual(browsersInLayout(both), ["t7", "t9"]);
  assert.deepEqual(stackOf(both).children[1], stackOf(consoleLayout("/e/engine.sh", "forge-local-control/t2", "pilot", "chat", false, "forge-local")).children[1]);
  // The browser's tab asked for with no browser, or for one that is not kept: the console's page, never an empty one.
  assert.equal(stackOf(consoleLayout("/e/engine.sh", undefined, "browser")).active, "console-content");
  assert.equal(stackOf(consoleLayout("/e/engine.sh", undefined, "browser", "terminal", false, undefined, ["t7"], "t8")).active, "console-content");
  assert.deepEqual(browsersInLayout(consoleLayout("/e/engine.sh", "forge-local-control/t2", "pilot")), []);
  assert.deepEqual([tabOf("pilot"), tabOf("browser"), tabOf("console"), tabOf(undefined), tabOf("other")], ["pilot", "browser", "console", "console", "console"]);
});

test("the browser starts in a terminal of this machine, and starts again once that terminal has ended", () => {
  // No shell: the program found, then its arguments, the page as one of them.
  assert.deepEqual(browserStart("/opt/bin/terminal-browser", "/home/me"), ["run", "--json", "--bg", "--no-parent", "--cwd", "/home/me", "--", "/opt/bin/terminal-browser", "open", "about:blank"]); // an empty page, not the browser's own site
  assert.deepEqual(browserStart("/opt/bin/terminal-browser", "/home/me", "/tmp/a b/index.html; echo x").slice(8), ["open", "/tmp/a b/index.html; echo x"]);
  assert.deepEqual(browserStart("/opt/bin/terminal-browser", "/home/me", "--ssh").slice(8), ["open", "./--ssh"]); // a path, never an option
  assert.equal(pageArg("localhost:3000"), "localhost:3000");
});

test("the browser's terminal: kept while live or not listed yet, forgotten once ended or long gone", () => {
  const list = [{ address: "t7", state: "live" }, { address: "t8", state: "finished" }];
  assert.equal(browserState(list, "t7"), "live");
  assert.equal(browserState(list, "t8"), "ended");
  assert.equal(browserState(list, "t9"), "unlisted"); // just started: never a reason to start another
  assert.equal(browserState(list, ""), "none");
  assert.equal(browserState(list, undefined), "none");
  // An ended terminal gives its tab back at once.
  assert.deepEqual(browserWatch("ended", 0), { missed: 0, drop: true });
  // One late inventory between two live ones forgets nothing: present, absent, present.
  let missed = browserWatch("live", 3).missed;
  assert.equal(missed, 0);
  const absent = browserWatch("unlisted", missed);
  assert.deepEqual(absent, { missed: 1, drop: false });
  assert.deepEqual(browserWatch("live", absent.missed), { missed: 0, drop: false });
  // Absent five ticks in a row: gone.
  missed = 0;
  const drops: boolean[] = [];
  for (let tick = 0; tick < 5; tick++) { const next = browserWatch("unlisted", missed); missed = next.missed; drops.push(next.drop); }
  assert.deepEqual(drops, [false, false, false, false, true]);
});

test("a page goes to the console's own browser, the one on its terminal's tty, never to another terminal's", () => {
  const listing = JSON.stringify({ browsers: [{ key: "100-1", tty: "/dev/ttys001" }, { key: "200-1", tty: "/dev/ttys067" }] });
  assert.equal(browserKey(listing, "ttys067"), "200-1"); // not the first of the list
  assert.equal(browserKey(listing, "ttys099"), undefined);
  assert.equal(browserKey(listing, ""), undefined);
  assert.equal(browserKey(listing, "??"), undefined);
  assert.equal(browserKey("not json", "ttys067"), undefined);
  assert.equal(browserKey(JSON.stringify({ browsers: [] }), "ttys067"), undefined);
  // Two requests before the console reads them: both pages, oldest first.
  assert.deepEqual(pagesAsked("localhost:3000\nlocalhost:4000\n"), ["localhost:3000", "localhost:4000"]);
  assert.deepEqual(pagesAsked(""), []);
  assert.deepEqual(pagesAsked(null), []);
  // Among the console's browsers: the one looked at last while it runs, else the newest; none starts one.
  assert.equal(browserTarget(["t7", "t9"], "t7"), "t7");
  assert.equal(browserTarget(["t7", "t9"], "t8"), "t9"); // the one shown last has ended
  assert.equal(browserTarget(["t7", "t9"], undefined), "t9");
  assert.equal(browserTarget([], "t7"), undefined);
  // A page kept by a console that knew a single browser is still found in its layout, to be taken out of it.
  assert.deepEqual(browsersInLayout({ id: "root", children: [{ id: "console-browser-term", content: { terminal: "t3" } }] }), ["t3"]);
});

test("the strip has no CONSOLE tab: PILOT clicked again while selected brings the console's page back", () => {
  assert.equal(pilotTabClick("pilot", true), "console");
  assert.equal(pilotTabClick("pilot", false), "console"); // even once its terminal is gone
  assert.equal(pilotTabClick("console", true), "pilot");
  assert.equal(pilotTabClick("console", false), "none");
});

test("Pilot's page mode is remembered per project, Chat first", () => {
  assert.equal(pilotMode(undefined, "forge-local"), "chat");
  const modes = withPilotMode(undefined, "forge-local", "terminal");
  assert.equal(pilotMode(modes, "forge-local"), "terminal");
  assert.equal(pilotMode(modes, "ai-dev"), "chat"); // another project keeps its own
  assert.equal(pilotMode(withPilotMode(modes, "forge-local", "chat"), "forge-local"), "chat");
});

test("Chat is the conversation without the terminal; when it cannot be read, the terminal and the prompt come back", () => {
  const pageOf = (tree: any) => tree.children[2].children[1].children[1];
  const chat = consoleLayout("/e/engine.sh", "forge-local-control/t2", "pilot", "chat") as any;
  const card = pageOf(chat).children[1].children[0];
  assert.deepEqual(card.children.map((child: any) => child.id), ["console-pilot-chat"]);
  assert.equal(card.children[0].content.props.part, "pilot-chat");
  assert.equal(pilotInLayout(chat), "forge-local-control/t2"); // the terminal its prompt types into
  assert.equal(modeInLayout(chat), "chat");
  assert.equal(fallbackInLayout(chat), false);
  const fallback = consoleLayout("/e/engine.sh", "forge-local-control/t2", "pilot", "chat", true) as any;
  assert.deepEqual(pageOf(fallback).children.map((child: any) => child.id), ["console-pilot-head", "console-pilot-frame", "console-pilot-composer"]);
  assert.equal(pageOf(fallback).children[1].children[0].children[0].content.terminal, "forge-local-control/t2");
  assert.equal(fallbackInLayout(fallback), true);
  assert.equal(modeInLayout(consoleLayout("/e/engine.sh", "forge-local-control/t2", "pilot", "terminal")), "terminal");
});

test("the + menu offers the project's tickets not handed to Pilot yet, and nothing the engine cannot do", () => {
  const menu = pilotMenu([{ key: "T-1", title: "Corriger le README" }, { key: "T-2", title: "Déjà en cours", missionStage: "develop" }]);
  assert.deepEqual(menu, [{ key: "T-1", title: "Corriger le README" }]); // no brief, no new conversation, no model
  assert.deepEqual(pilotMenu([]), []);
});

test("a brief deposit says the set, a timeout as not known yet, a refusal as a refusal", () => {
  assert.equal(briefOutcome({ data: { host: "forge-local", set: "maquettes" } }).kind, "done");
  assert.equal(briefOutcome({ error: { code: "outcome_unknown", message: "Vérifiez le jeu." } }).kind, "unknown");
  assert.equal(briefOutcome({ error: { code: "failed", message: "Dossier introuvable." } }).kind, "refused");
});

test("a deposit whose Pilot notice forge could not confirm is a deposit, with a line asking to tell Pilot", () => {
  const done = briefOutcome({ data: { host: "forge-local", set: "maquettes", pilotNotified: false } });
  assert.equal(done.kind, "done");
  assert.ok(done.notice);
  assert.equal(briefOutcome({ data: { host: "forge-local", set: "maquettes" } }).notice, undefined);
});

test("a new conversation can start on any ticket of the project, those already handed to Pilot included", () => {
  const issues = [{ key: "T-1", title: "Corriger le README" }, { key: "T-2", title: "Déjà en cours", missionStage: "develop" }];
  assert.deepEqual(freshTickets(issues).map((ticket) => ticket.key), ["T-1", "T-2"]);
  assert.deepEqual(pilotMenu(issues).map((ticket) => ticket.key), ["T-1"]); // "Un ticket à ouvrir" keeps the others out
});

test("Pilot's conversation is read at once while it moves, less and less often while quiet; its state is said in words", () => {
  assert.equal(nextPollTicks(4, true, "idle"), 1);
  assert.equal(nextPollTicks(4, false, "working"), 1);
  assert.equal(nextPollTicks(1, false, "idle"), 2);
  assert.equal(nextPollTicks(8, false, "idle"), 8); // 24 s at most
  assert.equal(sessionLine("working").terminal, false);
  assert.equal(sessionLine("blocked").terminal, true); // with the link to Terminal mode
  assert.equal(sessionLine("idle").text, "");
});

test("a message sent from here stays pending until a reading holds it, by tail marker and text, never by clock, never twice", () => {
  const now = Date.parse("2026-12-02T10:30:00Z");
  const first = { who: "pilot", at: "2026-12-02T08:00:00Z", text: "Je suis le Pilote." };
  // Nicolas's screenshot: Pilot, then "Bonjour le pilot", then Pilot's answer, with that message still pending.
  const sent = { text: "Bonjour le pilot", marker: first, sentAt: now - 20_000, onWay: true as const };
  const read = [first, { who: "human", at: "2026-12-02T08:01:00Z", text: "Bonjour le pilot" }, { who: "pilot", at: "2026-12-02T08:01:30Z", text: "Bonjour !" }];
  const resolved = resolvePending(read, [sent], now);
  assert.equal(resolved.shown.filter((one) => one.text.trim() === "Bonjour le pilot").length, 1);
  assert.deepEqual([resolved.pending.length, resolved.unconfirmed.length], [0, 0]);
  // Exact (relecture 11, decision 3): another spacing is another text, never taken for the one sent.
  const spaced = [first, { who: "human", at: "2026-12-02T08:01:00Z", text: "Bonjour  le pilot" }];
  assert.deepEqual(resolvePending(spaced, [sent], now).pending.length, 1);
  // Not read back yet: shown once, as pending.
  assert.deepEqual(resolvePending([first], [sent], now).shown.map((one) => [one.who, one.pending]), [["pilot", undefined], ["human", true]]);
  // The same words before the marker do not count.
  const older = { who: "human", at: "2026-12-02T07:00:00Z", text: "Bonjour le pilot" };
  assert.equal(resolvePending([older, first], [sent], now).pending.length, 1);
  // A full window: the marker has left it, the count no longer grows; the text after sending still resolves it.
  const window = Array.from({ length: 100 }, (_v, index) => ({ who: index % 2 ? "human" : "pilot", at: `t${index}`, text: `m${index}` }));
  const full = { text: "Encore une chose", marker: window[99]!, sentAt: now - 5_000, onWay: true as const };
  const shifted = [...window.slice(2), { who: "human", at: "t100", text: "Encore une chose" }, { who: "pilot", at: "t101", text: "Oui ?" }];
  const afterFull = resolvePending(shifted, [full], now);
  assert.equal(afterFull.shown.filter((one) => one.text === "Encore une chose").length, 1);
  assert.equal(afterFull.pending.length, 0);
  // Pilot answered after it without the text coming back, or too long: dropped, said unconfirmed.
  assert.deepEqual(resolvePending([first, { who: "pilot", at: "x", text: "?" }], [sent], now).unconfirmed, ["Bonjour le pilot"]);
  assert.deepEqual(resolvePending([first], [{ ...sent, sentAt: now - 10 * 60_000 }], now).unconfirmed, ["Bonjour le pilot"]);
  // Shown at once, before forge was asked (no `onWay`): a reading says nothing of it yet, never « unconfirmed ».
  const notYet = { text: "Bonjour le pilot", marker: first, sentAt: now - 20_000 };
  assert.deepEqual(resolvePending([first, { who: "pilot", at: "x", text: "?" }], [notYet], now).unconfirmed, []);
  assert.equal(resolvePending([first], [notYet], now).shown.filter((one) => one.pending).length, 1);
});

test("Chat falls back to the terminal with the prompt when the conversation cannot be read; the page is never empty", () => {
  assert.equal(chatDrawing("chat", true), "conversation");
  assert.equal(chatDrawing("chat", false), "terminal-and-prompt"); // pilot_messages_unavailable, or any failed reading
  assert.equal(chatDrawing("terminal", true), "terminal");
});

test("a reply is split into prose, code boxes and tables, in order", () => {
  const blocks = splitBlocks("Voici le plan.\n\n```ts title=a.ts\nconst a = 1;\n\n  b();\n```\n\n| Étape | Durée |\n| :-- | --: |\n| Spec | 2 h |\n| Dev \\| QA | `a|b` |\nFin.");
  assert.deepEqual(blocks, [
    { kind: "prose", text: "Voici le plan.\n" },
    { kind: "code", lang: "ts", text: "const a = 1;\n\n  b();" },
    { kind: "table", head: ["Étape", "Durée"], align: ["left", "right"], rows: [["Spec", "2 h"], ["Dev | QA", "`a|b`"]] },
    { kind: "prose", text: "Fin." },
  ]);
  // Prose alone stays one block: the chat draws it as before.
  assert.deepEqual(splitBlocks("Un **mot** et `du code`."), [{ kind: "prose", text: "Un **mot** et `du code`." }]);
  // Two definitions with a blank label in two blocks: a plain line among them is left as it is.
  const blank = splitBlocks("[ ]: /a\nhello\n\n```\nx\n```\n\n[ ]: /b\nworld [Guide](/guide)").filter((block) => block.kind === "prose").map((block) => block.text).join("\n");
  assert.ok(blank.includes("hello") && blank.includes("world") && !blank.includes("hell\\o") && !blank.includes("worl\\d") && blank.includes("world [Guide](/guide)"), blank);
  // A pipe line without a rule under it is prose; a fence closes only on its own character, at least as long.
  assert.equal(splitBlocks("| pas | un tableau |\nsuite").length, 1);
  assert.deepEqual(splitBlocks("````\n```\ndedans\n````"), [{ kind: "code", lang: "", text: "```\ndedans" }]);
  // A fence Pilot is still writing runs to the end.
  assert.deepEqual(splitBlocks("avant\n```sh\nnpm test"), [{ kind: "prose", text: "avant" }, { kind: "code", lang: "sh", text: "npm test" }]);
  assert.deepEqual(tableCells("| a | b |"), ["a", "b"]);
});

test("a table is one only under a rule of as many cells, its outer pipes optional; a heading underlined is prose", () => {
  assert.deepEqual(splitBlocks("| Janvier | Février |\n---"), [{ kind: "prose", text: "| Janvier | Février |\n---" }]);
  assert.deepEqual(splitBlocks("Nom | État\n--- | ---\nAPI | prêt\n\nsuite"), [
    { kind: "table", head: ["Nom", "État"], align: ["left", "left"], rows: [["API", "prêt"]] }, { kind: "prose", text: "\nsuite" }]);
  assert.equal(splitBlocks("Titre\n---").length, 1);
  // A backtick escaped opens no code span; a span of two backticks keeps its pipe.
  assert.deepEqual(tableCells("| a \\` | b |"), ["a \\`", "b"]);
  assert.deepEqual(tableCells("| ``x | y`` | z |"), ["``x | y``", "z"]);
  // A fence indented four spaces is a line of the code, not its end.
  assert.deepEqual(splitBlocks("```md\n    ```\nencore\n```\nfin"), [{ kind: "code", lang: "md", text: "    ```\nencore" }, { kind: "prose", text: "fin" }]);
  // A link's definition written after a block still reaches the prose before it.
  assert.deepEqual(splitBlocks("Voir [la doc][doc].\n```\nx\n```\n[doc]: https://example.com/doc"), [
    { kind: "prose", text: "Voir [la doc][doc].\n\n[doc]: https://example.com/doc" }, { kind: "code", lang: "", text: "x" }, { kind: "prose", text: "[doc]: https://example.com/doc" }]);
});

test("a message keeps its key when the reading drops older ones, even one of the same instant", () => {
  const read = [{ at: "t1", text: "a" }, { at: "t2", text: "b" }, { at: "t2", text: "c" }, { at: "t2", text: "c" }, { at: "", text: "d" }];
  const keys = messageKeys(read);
  assert.equal(new Set(keys).size, 5);
  assert.deepEqual(messageKeys(read.slice(2)).slice(0, 1), [keys[2]]); // "b" left the window: "c" keeps its key
});

test("around a table, a quote, indented code and an escaped pipe in code keep their nature", () => {
  assert.deepEqual(splitBlocks("| a | b |\n| - | - |\n| 1 | 2 |\n> Comparer A | B"), [
    { kind: "table", head: ["a", "b"], align: ["left", "left"], rows: [["1", "2"]] }, { kind: "prose", text: "> Comparer A | B" }]);
  assert.equal(splitBlocks("    | a | b |\n    | - | - |\n    | 1 | 2 |")[0]!.kind, "prose"); // indented code
  assert.deepEqual(tableCells("| `a\\|b` | c |"), ["`a|b`", "c"]);
});

test("what Pilot did with its tools is one entry under the message it follows; while it works, the last group is its activity", () => {
  const at = (minutes: number) => new Date(2026, 11, 7, 14, minutes).toISOString();
  const talk = [{ who: "human", at: at(0), text: "a" }, { who: "pilot", at: at(1), text: "b" }, { who: "pilot", at: at(2), text: "c" }];
  const shown = [...talk, { who: "human", at: "", text: "en attente", pending: true as const }];
  const actions = [[{ kind: "command" }, { kind: "read", path: "src/a.js" }], [], [{ kind: "read" }, { kind: "search" }, { kind: "write", path: "spec.md" }]];
  const kinds = (session: string) => threadEntries(shown, false, new Date(2026, 11, 7, 15, 0).getTime(), null, { actions, session, read: 3 })
    .map((entry) => entry.kind === "message" ? entry.index : entry.kind);
  assert.deepEqual(kinds("done"), ["separator", 0, "actions", 1, 2, "actions", 3]); // an empty group is no entry; a bubble in wait has none
  assert.deepEqual(kinds("working"), ["separator", 0, "actions", 1, 2, 3]); // the last group is said near the prompt instead
  assert.deepEqual(activity("working", 3, actions), { last: { kind: "write", path: "spec.md" }, count: 3 });
  assert.equal(activity("done", 3, actions), null);
  assert.equal(activity("working", 2, actions), null); // no tool since its last message: the session's line says it thinks
  assert.equal(activity("working", 3, undefined), null); // a host that sends no actions
  assert.equal(activity("working", 0, []), null);
  // No actions at all: the thread is as before.
  assert.deepEqual(threadEntries(shown, false, 0, null, { actions: undefined, session: "done", read: 3 }).filter((entry) => entry.kind === "actions"), []);
});

test("a group of actions shown under a message stays there when forge no longer sends it, and only then", () => {
  const c = { kind: "command" }, r = { kind: "read" }, w = { kind: "write", path: "bilan.md" };
  const m = (text: string, at = "2026-12-07T10:00:00.000Z") => ({ at, text });
  const first = mergeActions(new Map(), [m("a"), m("b")], [[c], [r, r]]);
  assert.deepEqual(first.groups, [[c], [r, r]]);
  // The window of 200 slid: the old group is gone from the reading, the live one grew.
  const next = mergeActions(first.kept, [m("a"), m("b")], [[], [r, r, c]]);
  assert.deepEqual(next.groups, [[c], [r, r, c]]);
  // A shorter group with a new action: the reading is shown, not what was kept.
  assert.deepEqual(mergeActions(next.kept, [m("a"), m("b")], [[], [r, c, w]]).groups, [[c], [r, c, w]]);
  // A message that left the reading takes its group with it.
  assert.deepEqual(mergeActions(next.kept, [m("b"), m("d")], [[r], []]).kept.size, 1);
  // A reading without actions shows none, whatever was shown, and forgets it.
  assert.equal(mergeActions(new Map(), [m("a")], undefined).groups, undefined);
  const none = mergeActions(first.kept, [m("a"), m("b")], undefined);
  assert.equal(none.groups, undefined);
  assert.equal(none.kept.size, 0);
  // Two messages alike: nothing is kept for them, so the one that stays never takes the other's group.
  const twins = mergeActions(new Map(), [m("OK"), m("OK")], [[r, c], [w]]);
  assert.deepEqual(twins.groups, [[r, c], [w]]);
  assert.equal(twins.kept.size, 0);
  assert.deepEqual(mergeActions(twins.kept, [m("OK")], [[w]]).groups, [[w]]);
  assert.deepEqual(mergeActions(twins.kept, [m("OK")], [[]]).groups, [[]]);
});

test("back after an absence, a line opens what Pilot wrote meanwhile; a short absence or a silent Pilot gets none", () => {
  const at = (minutes: number) => new Date(2026, 11, 7, 14, minutes).toISOString();
  const talk = [
    { who: "pilot", at: at(0), text: "a" }, { who: "human", at: at(2), text: "b" },
    { who: "pilot", at: at(4), text: "c" }, { who: "pilot", at: at(11), text: "d" }, { who: "pilot", at: at(12), text: "e" },
  ];
  const now = 1_000_000_000;
  const saw = (index: number, minutesAgo: number) => ({ at: talk[index]!.at, key: messageKey(talk[index]!), when: now - minutesAgo * 60_000 });
  const back = backFrom(saw(1, 47), talk, now);
  assert.deepEqual(back, { first: messageKey(talk[2]!), count: 3, away: 47 * 60_000 });
  assert.equal(backFrom(saw(1, 4), talk, now), null); // four minutes away
  assert.equal(backFrom(saw(4, 47), talk, now), null); // nothing came
  assert.equal(backFrom(saw(0, 47), talk.slice(0, 2), now), null); // only the operator wrote
  assert.equal(backFrom(undefined, talk, now), null); // a first visit
  // A conversation seen empty: everything is new. A message of the very instant of the last one seen is new too.
  assert.equal(backFrom({ at: "", key: "", when: now - 600_000 }, talk, now)!.count, 4);
  assert.equal(backFrom(saw(1, 47), [...talk.slice(0, 2), { who: "pilot", at: at(2), text: "même instant" }], now)!.count, 1);
  // The message seen has left the reading: by the messages' times.
  assert.deepEqual(backFrom(saw(1, 47), talk.slice(3), now), { first: messageKey(talk[3]!), count: 2, away: 47 * 60_000 });
  // ... but not in a reading that was cut: what came before the cut is unknown.
  assert.equal(backFrom(saw(1, 47), talk.slice(3), now, true), null);
  assert.equal(backFrom(saw(1, 47), talk, now, true)!.count, 3);
  // The line sits before the first message that came, over its time separator; what comes after the return changes nothing.
  const later = [...talk, { who: "pilot", at: at(12), text: "f" }, { who: "pilot", at: at(50), text: "g" }];
  const entries = threadEntries(later, false, new Date(2026, 11, 7, 15, 0).getTime(), back);
  assert.deepEqual(entries.map((entry) => entry.kind === "message" ? entry.index : entry.kind), ["separator", 0, 1, "new", 2, 3, 4, 5, "separator", 6]);
  // Its first message has left the reading: no line.
  assert.ok(!threadEntries(later.slice(5), false, now, back).some((entry) => entry.kind === "new"));
});

test("a link's definition counts only where markdown reads one, and a name written twice goes to no other block", () => {
  const blocks = splitBlocks("Texte\n[doc]: /brouillon\n```\na\n```\nVoir [le guide][doc].\n```\nb\n```\n[doc]: /publie");
  assert.deepEqual(blocks.filter((block) => block.kind === "prose").map((block) => block.text),
    ["Texte\n\\[doc]: /brouillon", "Voir [le guide][doc].", "\\[doc]: /publie"]); // the name is written in two blocks: it defines nothing
  assert.deepEqual(splitBlocks("Texte\n[x]: /non\n```\na\n```\nVoir [le guide][doc].\n```\nb\n```\n[doc]: /publie").filter((block) => block.kind === "prose").map((block) => block.text),
    ["Texte\n[x]: /non\n\n[doc]: /publie", "Voir [le guide][doc].\n\n[doc]: /publie", "[doc]: /publie"]);
  // A name two lines may define goes to no other block: the link stays plain rather than pointing to the wrong one.
  const twice = splitBlocks("# Titre\n[doc]: /premier\n```\na\n```\nVoir [le guide][doc].\n```\nb\n```\n\n[doc]: /second");
  assert.equal(twice.filter((block) => block.kind === "prose")[1]!.text, "Voir [le guide][doc].");
  // The second one next to the link itself would win in that block alone: made plain text there.
  assert.equal(splitBlocks("[doc]: /premier\n```\na\n```\nVoir [le guide][doc].\n\n[doc]: /second").at(-1)!.text, "Voir [le guide][doc].\n\n\\[doc]: /second");
  assert.notEqual(messageKey({ at: "t", text: "AB" }), messageKey({ at: "t", text: "B!" }));
  // Two lines of one block: left to that block's markdown, passed to no other.
  assert.equal(splitBlocks("# Sources\n[doc]: /premier\n\n[doc]: /second\n```\na\n```\nVoir [le guide][doc].").at(-1)!.text, "Voir [le guide][doc].");
  // A name made plain text does not stop the definition written right under it.
  assert.equal(splitBlocks("[d]: /a\n[bon]: /valide\n```\na\n```\n[d]: /b\n\nVoir [le guide][bon].").at(-1)!.text, "[bon]: /valide\n\n\\[d]: /b\n\nVoir [le guide][bon].");
  // The same name with other blanks, or in a quote, is the same name.
  assert.equal(splitBlocks("# Sources\n[Guide  API]: /premier\n\n[Guide API]: /second\n```\na\n```\nVoir [le guide][Guide API].").at(-1)!.text, "Voir [le guide][Guide API].");
  assert.equal(splitBlocks("> [doc]: /premier\n\n[doc]: /second\n```\na\n```\nVoir [le guide][doc].").at(-1)!.text, "Voir [le guide][doc].");
  assert.equal(splitBlocks("Documentation :\n- [1]: /docs/v2\n\n```sh\nexemple\n```\nVoir [le guide][1].\n\n[1]: /docs/v1").at(-1)!.text, "Voir [le guide][1].\n\n\\[1]: /docs/v1");
  // A heading or a list item right after a table is not one of its rows.
  assert.equal(splitBlocks("| a | b |\n| - | - |\n| 1 | 2 |\n# Comparer A | B")[1]!.kind, "prose");
  assert.equal(splitBlocks("| a | b |\n| - | - |\n- x | y").length, 2);
});

test("the chat follows its end by where its handle says it is, and by the end of the conversation, not its length", () => {
  const handle = (y: number) => ({ offset: () => ({ y }), viewport_size: () => ({ height: 600 }), content_size: () => ({ height: 2000 }) });
  assert.equal(distanceFromEnd(handle(1400)), 0);
  assert.equal(distanceFromEnd(handle(1100)), 300);
  assert.equal(distanceFromEnd({}), undefined); // a Herdr App whose handle has no position: the wheel's count
  assert.equal(distanceFromEnd({ offset: () => ({ y: 0 }), viewport_size: () => ({ height: 0 }), content_size: () => ({ height: 0 }) }), undefined); // before the first frame
  // A reading of 100 messages that drops its oldest and gains one keeps its length: its end still changed.
  const full = Array.from({ length: 100 }, (_unused, i) => ({ who: "pilot", at: `t${i}`, text: `m${i}` }));
  assert.notEqual(endMark(full), endMark([...full.slice(1), { who: "pilot", at: "t100", text: "m100" }]));
  assert.equal(endMark(full), endMark([...full]));
  assert.equal(endMark([]), "");
});

test("a code box is drawn as written: no markup read in it, its indentation and empty lines kept", () => {
  assert.equal(codeMarkdown("if (a < b) {\n\treturn *p;\n\n  }"), "if \\(a \\< b\\) \\{\\\n    return \\*p\\;\\\n \\\n  \\}");
});

test("a time separator opens the chat, each day and each long silence, by this machine's clock", () => {
  const at = (day: number, hours: number, minutes: number) => new Date(2026, 11, day, hours, minutes).toISOString();
  const now = new Date(2026, 11, 7, 16, 0).getTime();
  // Whether a separator comes, not its words.
  assert.notEqual(timeSeparator(undefined, at(7, 15, 5), now), "");
  assert.equal(timeSeparator(at(7, 15, 5), at(7, 15, 20), now), ""); // the same exchange
  assert.notEqual(timeSeparator(at(7, 15, 5), at(7, 15, 40), now), ""); // a silence
  assert.notEqual(timeSeparator(at(6, 23, 55), at(7, 0, 5), now), ""); // another day, ten minutes later
  assert.equal(timeSeparator(undefined, "", now), "");
  // The thread: the history note first, a separator before the messages that get one, none for a pending bubble.
  const entries = threadEntries([
    { who: "pilot", at: at(7, 15, 5), text: "a" }, { who: "human", at: at(7, 15, 6), text: "b" },
    { who: "pilot", at: at(7, 15, 50), text: "c" }, { who: "human", at: "", text: "d", pending: true },
  ], true, now);
  assert.deepEqual(entries.map((entry) => entry.kind === "message" ? entry.index : entry.kind),
    ["note", "separator", 0, 1, "separator", 2, 3]);
});

test("the chat stops following its end once the operator scrolls up, and follows again at the end", () => {
  assert.equal(scrolledAway(0, 120), 120);
  assert.equal(scrolledAway(120, -50), 70);
  assert.equal(scrolledAway(70, -500), 0); // never under the end
});

test("an empty conversation shows a quiet invitation to write, not a blank card", () => {
  assert.equal(chatState(true, 0), "empty");
  assert.equal(chatState(false, 0), "loading");
  assert.equal(chatState(true, 2), "messages");
  assert.equal(chatState(true, 1), "messages"); // a pending bubble alone already counts
});

test("a message is offered to the engine only on a fresh accepts: true of the selected host, whatever the status", () => {
  const reading = (session: string, more: Record<string, unknown> = {}) => ({ data: { host: "forge-local", session, messages: [], ...more } });
  assert.equal(sendDecision(reading("lost")).send, false); // a plain shell after a restart: no hc send
  assert.equal(sendDecision({ error: { code: "pilot_messages_unavailable", message: "?" } }).send, false); // reading failed: no hc send
  assert.equal(sendDecision({ error: { code: "failed", message: "?" } }).send, false);
  for (const session of ["none", "exited", "unknown", "blocked"]) assert.equal(sendDecision(reading(session)).send, false);
  // Only a fresh accepts: true decides; the session alone never does (no fallback on idle/working/done).
  for (const session of ["idle", "working", "done"]) assert.equal(sendDecision(reading(session)).send, false);
  for (const session of ["idle", "working", "done"]) assert.equal(sendDecision(reading(session, { accepts: false })).send, false);
  // Forge decides on accepts, the status included: Pilot at rest after a turn (done) takes a message too.
  for (const session of ["idle", "working", "done"]) assert.deepEqual(sendDecision(reading(session, { accepts: true }), "forge-local"), { send: true, why: "" });
  assert.equal(sendDecision(reading("idle", { accepts: true }), "ai-dev").send, false); // another host's reading
});

test("a sent message is sent; a clear refusal keeps the engine's words; an unconfirmed one is neither sent nor refused", () => {
  assert.equal(pilotSendOutcome({ data: null }).kind, "sent");
  assert.deepEqual(pilotSendOutcome({ error: { code: "failed", message: "Le runtime a refusé cette action." } }), { kind: "refused", text: "Le runtime a refusé cette action." });
  for (const reply of [{ error: { code: "outcome_unknown", message: "?" } }, { error: { code: "failed", message: TIMED_OUT } }]) {
    const unknown = pilotSendOutcome(reply);
    assert.equal(unknown.kind, "unknown");
    assert.equal(unknown.text, unconfirmedLine("message"));
    assert.doesNotMatch(unknown.text, /refus|envoyé\b/i);
  }
});

test("after an unconfirmed send, the conversation read again tells whether the text arrived after its marker", () => {
  const first = { who: "pilot", at: "t1", text: "Je suis le Pilote." };
  assert.equal(deliveredIn([first, { who: "human", at: "t2", text: "Bonjour" }], "Bonjour", first), true);
  assert.equal(deliveredIn([first, { who: "human", at: "t2", text: "Bonjour\r\n" }], "Bonjour", first), false); // forge sends no \r: another text
  assert.equal(deliveredIn([first], "Bonjour", first), false);
  assert.equal(deliveredIn([{ who: "human", at: "t0", text: "Bonjour" }, first], "Bonjour", first), false); // the same words before the marker
  assert.equal(deliveredIn([{ who: "human", at: "t0", text: "Bonjour" }], "Bonjour", null), true);
});

test("an unconfirmed write is never said refused: the screen reads the state again before another attempt", () => {
  for (const subject of ["answer", "opening", "brief", "message"] as const) assert.doesNotMatch(unconfirmedLine(subject), /refus/i);
  assert.match(unconfirmedLine("answer"), /pas confirmé/);
  assert.match(unconfirmedLine("opening"), /pas confirmé/);
  const unknown = briefOutcome({ error: { code: "outcome_unknown", message: "?" } });
  assert.deepEqual(unknown, { kind: "unknown", text: unconfirmedLine("brief") });
  assert.equal(briefOutcome({ error: { code: "failed", message: TIMED_OUT } }).text, unconfirmedLine("brief"));
});

test("a set name the engine refuses asks for a name; the screen does not decide it alone", () => {
  assert.equal(briefOutcome({ error: { code: "invalid_brief_set_name", message: "Indiquez un nom de jeu de briefs comme « notes-v2 »." } }).kind, "naming");
});

test("the projects: a failed inventory is said, never shown as no project", () => {
  assert.equal(projectsState([{ host: "forge-local" }], ""), "list");
  assert.equal(projectsState([{ host: "forge-local" }], "forge n’a pas répondu"), "list"); // the aliases already known
  assert.equal(projectsState(null, "forge n’a pas pu lire la liste des hôtes installés."), "error");
  assert.equal(projectsState(null, ""), "loading");
  assert.equal(projectsState(null, "Action inconnue."), "single"); // an older engine: its only host
  assert.equal(projectsState([], ""), "single"); // a fresh inventory without project: read without a host, as before
});

test("a Pilot draft never crosses projects: each host has its own chat and prompt copy", () => {
  const a = consoleLayout("/e/engine.sh", "a-control/t1", "pilot", "chat", false, "a") as any;
  const b = consoleLayout("/e/engine.sh", "b-control/t1", "pilot", "chat", false, "b") as any;
  const chatOf = (tree: any) => tree.children[2].children[1].children[1].children[1].children[0].children[0];
  assert.notDeepEqual(chatOf(a).content.props, chatOf(b).content.props); // another copy, another field
  assert.equal(hostInLayout(a), "a");
  assert.equal(hostInLayout(consoleLayout("/e/engine.sh", "b-control/t1", "pilot", "chat", true, "b")), "b"); // the fallback prompt too
});

test("while a new conversation starts or its result is unknown, the menu offers no other one", async () => {
  const h = harness();
  const answer = deferred();
  h.state.engine = (action) => action === "missions.create" ? answer.promise : { data: { key: "T-1", host: "forge-local", title: "x", status: "dev", description: "", missionStage: "prepare" } };
  const creates = () => h.calls.filter((call) => call.action === "missions.create").map((call) => call.payload.host);
  const menu = h.view({ part: "pilot-menu", overlay: "o1" });
  h.act(menu, () => menu.handToPilot("T-1", "forge-local", h.cx, true));
  await flush();
  h.act(menu, () => menu.handToPilot("T-2", "forge-local", h.cx, true)); // on its way: none other on this project
  h.act(menu, () => menu.handToPilot("T-2", "ai-dev", h.cx, true)); // another project
  await flush();
  assert.deepEqual(creates(), ["forge-local", "ai-dev"]);
  answer.resolve(unknownOutcome); // answered, its result unknown: a reading of the ticket never settles a new conversation
  await flush();
  h.act(menu, () => menu.handToPilot("T-2", "forge-local", h.cx, true));
  await flush();
  assert.deepEqual(creates(), ["forge-local", "ai-dev"]);
  h.store.set("console.state", { pilotHost: "forge-local" }); // the menu of this project
  await h.click(menu, "abandon-opening"); // the operator's own gesture, as the menu draws it
  h.act(menu, () => menu.handToPilot("T-2", "forge-local", h.cx, true));
  await flush();
  assert.deepEqual(creates(), ["forge-local", "ai-dev", "forge-local"]);
});

test("a QA or executor answer the engine read back unrecorded is not done: the request is still open", () => {
  const open: Request = { id: "4", from: "dev", text: "?", context: "", choices: [] };
  const mission = (requests: Request[]) => ({ questions: [], development: { tickets: [], requests } });
  assert.equal(answerRecorded(mission([open]), "requests.answer", { requestId: "4", text: "Oui" }), false);
  assert.equal(answerRecorded(mission([{ ...open, answer: "Oui" }]), "requests.answer", { requestId: "4", text: "Oui" }), true);
  assert.equal(answerRecorded({ questions: [question({})] }, "questions.reply", { questionId: "q1", text: "x" }), false);
  assert.equal(answerRecorded({ questions: [question({ answer: "x" })] }, "questions.validate", { questionId: "q1" }), true);
});

test("a folder whose name is not a set name gets a valid one proposed, never a dead end", () => {
  assert.equal(setNameFrom("Design notes"), "design-notes");
  assert.equal(setNameFrom("Maquettes été 2026"), "maquettes-ete-2026");
  assert.equal(setNameFrom("2026 plans"), "brief-2026-plans"); // a set name starts with a letter
  assert.equal(setNameFrom("!!!"), "brief");
  for (const folder of ["Design notes", "Maquettes été 2026", "2026 plans", "!!!"]) assert.equal(isSetName(setNameFrom(folder)), true);
  assert.equal(isSetName("checkout-v2"), true);
  assert.equal(isSetName("Design notes"), false);
});

// ---- journeys through the real view: a fake engine, a fake shared store, a record of every hc call ----------------

const more = rest as Record<string, any>;
const Console = more.default as new () => any;
const H = ((globalThis as any).__herdr ??= {}) as Record<string, unknown>;
type Engine = (action: string, payload: any) => unknown;
const failed = { error: { code: "failed", message: "Hôte injoignable." } };
const unknownOutcome = { error: { code: "outcome_unknown", message: "Forge n’a pas confirmé." } };

/** A field as the view uses it; `type`: a keystroke or a paste, whose change handlers Herdr calls before any drawing; `enter`: Enter, its submit handlers. */
function field(value = "") {
  let text = value;
  const handlers: { event: string; handler: (event: unknown, cx: unknown) => void }[] = [];
  const fire = (event: string, cx: unknown) => { for (const h of handlers) if (h.event === event) h.handler({}, cx); };
  return {
    value: () => text,
    set_value: (next: string) => { text = next; },
    on: (event: string, handler: (event: unknown, cx: unknown) => void) => { handlers.push({ event, handler }); },
    type: (next: string, cx: unknown) => { text = next; fire("change", cx); },
    enter: (cx: unknown) => fire("submit", cx),
  };
}

/** What the view drew: an element's id, its texts, its children, and the click handler the rendering built. */
interface Drawn { id?: string; bg?: string; scroll?: unknown; opacity?: number; texts: string[]; kids: Drawn[]; click?: (event: unknown, cx: unknown) => unknown }

/** A stand-in for gpui's elements: every style call is accepted, ids, texts, children and clicks are kept. */
function element(text?: string): any {
  const node: Drawn = { texts: text === undefined ? [] : [text], kids: [] };
  const add = (child: any) => {
    if (typeof child === "string" || typeof child === "number") node.texts.push(String(child));
    else if (child?.__node) node.kids.push(child.__node);
  };
  const proxy: any = new Proxy({}, {
    get(_target, prop) {
      if (prop === "__node") return node;
      if (typeof prop === "symbol" || prop === "then") return undefined;
      if (prop === "id") return (id: string) => { node.id = id; return proxy; };
      if (prop === "bg") return (color: string) => { node.bg = color; return proxy; }; // what is lit
      if (prop === "opacity") return (value: number) => { node.opacity = value; return proxy; }; // what fades in
      if (prop === "child") return (child: unknown) => { add(child); return proxy; };
      if (prop === "children") return (children: unknown[]) => { for (const child of children ?? []) add(child); return proxy; };
      if (prop === "when") return (condition: unknown, then: (el: unknown) => unknown) => (condition ? then(proxy) : proxy);
      if (prop === "on_click") return (handler: Drawn["click"]) => { node.click = handler; return proxy; };
      if (prop === "track_scroll") return (handle: unknown) => { node.scroll = handle; return proxy; };
      return () => proxy;
    },
  });
  return proxy;
}

/** The first drawn element with that id, and all the text under an element. */
function find(node: Drawn | undefined, id: string): Drawn | undefined {
  if (!node) return undefined;
  if (node.id === id) return node;
  for (const kid of node.kids) {
    const found = find(kid, id);
    if (found) return found;
  }
  return undefined;
}
function textIn(node: Drawn | undefined): string {
  return node ? [...node.texts, ...node.kids.map(textIn)].join(" ") : "";
}

/** Lets every spawned task run as far as the engine's answers allow. */
async function flush() {
  for (let i = 0; i < 20; i++) await new Promise((resolve) => setImmediate(resolve));
}

/** One Herdr App for a journey: copies of the console share its store; the engine and hc are recorded. */
function harness() {
  const store = new Map<string, unknown>();
  const calls: { action: string; payload: any }[] = [];
  const hcCalls: unknown[][] = [];
  const state = { engine: ((): unknown => failed) as Engine, props: { engine: "/e/engine.sh" } as Record<string, unknown> };
  const sent = new Map<string, string>();
  Object.assign(H, {
    // The payload reaches the engine through a file, never the arguments.
    appHome: () => "/app",
    writeTextFile: async (path: string, text: string) => { sent.set(path, text); return null; },
    exec: async (command: string, args: string[]) => {
      if (command !== "sh") return { code: 0, stdout: "", stderr: "" };
      const action = args[1]!;
      const payload = JSON.parse(sent.get(args[2]!.slice(1))!);
      calls.push({ action, payload });
      return { stdout: JSON.stringify(await state.engine(action, payload)) };
    },
    hc: async (...args: unknown[]) => { hcCalls.push(args); return {}; },
    shared: (key: string) => store.get(key),
    setShared: (key: string, value: unknown) => { store.set(key, structuredClone(value)); return null; },
    props: () => state.props,
    layout: () => null, terminals: () => [], notify: () => null, closeOverlay: () => null, run: () => null, openOverlay: () => null,
    div: () => element(), v_flex: () => element(), h_flex: () => element(), svg: () => element(),
    markdown: (_id: string, text: string) => element(text), input: (input: { value(): string }) => element(input.value()),
  });
  const cx = { notify() {}, spawn(fn: (cx: unknown) => unknown) { return fn(cx); } };
  /** A copy of the console (a Pilot chat of one host, the menu, the page…), as Herdr creates it on a layout change. */
  const view = (props: Record<string, unknown>) => {
    const one = new Console();
    one.part = props.part;
    one.inputs = { pilot: field(), request: field(), answer: field(), again: field(), reply: field() };
    // The keystroke handlers the view puts on its fields, as `init` does (absent before relecture 11: typing then binds nothing).
    for (const [name, input] of Object.entries(one.inputs)) one.watch?.(name, input);
    one.props = { engine: "/e/engine.sh", ...props };
    // Herdr draws a copy as soon as it exists: it takes up what the shared store already holds for it.
    state.props = one.props;
    one.syncFields?.();
    return one;
  };
  /** A gesture on a copy: Herdr gives each copy its own props. */
  const act = (one: any, gesture: () => unknown) => { state.props = one.props; return gesture(); };
  const writes = () => calls.filter((call) => call.action === "pilot.send");
  /** What a copy draws now, as Herdr would draw it. */
  const draw = (one: any): Drawn => (act(one, () => one.render()) as any).__node;
  /** A click on what the copy drew: the handler its rendering built, never a method called by hand. */
  const click = async (one: any, id: string) => {
    const node = find(draw(one), id);
    assert.ok(node?.click, `« ${id} » est dessiné et cliquable`);
    act(one, () => node!.click!({}, cx));
    await flush();
  };
  /** The operator types or pastes in a copy's field: the text changes, no drawing follows. */
  const type = (one: any, name: string, text: string) => act(one, () => one.inputs[name].type(text, cx));
  return { store, calls, hcCalls, state, cx, view, act, writes, draw, click, type };
}

const said = (who: string, at: string, text: string) => ({ who, at, text });
/** Two conversations of Pilot, as forge names them (`pilot.messages.data.conversation`). */
const C1 = "00000000-0000-4000-8000-000000000001";
const C2 = "00000000-0000-4000-8000-000000000002";
/** The ledger's object of the conversation C1 (`conversationObject`). */
const PILOT = `pilot:${C1}`;
/** A reading of Pilot's conversation; forge names it (C1 unless `more` says otherwise). */
const conversation = (host: string, messages: unknown[], more: Record<string, unknown> = {}) =>
  ({ data: { host, session: "idle", conversation: C1, accepts: true, truncated: false, messages, ...more } });

test("journey (1): without an alias, the message goes to the host the reading before it verified, never to one the engine picks again", async () => {
  const h = harness();
  const chat = h.view({ part: "pilot-chat", host: "" }); // no alias selected
  h.state.engine = (action) => action === "pilot.messages" ? conversation("a", []) : { data: null };
  // Nothing is shown yet: no host the draft could belong to, nothing is written.
  chat.inputs.pilot.set_value("Bonjour");
  h.act(chat, () => chat.sendToPilot("Bonjour", h.cx));
  await flush();
  assert.equal(h.writes().length, 0);
  // A's conversation shown, the draft typed under it: it goes to A, the host the reading before it verified.
  h.act(chat, () => chat.readPilot(h.cx));
  await flush();
  h.act(chat, () => chat.sendToPilot("Bonjour", h.cx));
  await flush();
  assert.deepEqual(h.writes().map((call) => call.payload), [{ host: "a", text: "Bonjour", conversation: C1 }]);
});

test("journey (2, 12): a send belongs to its host: switching to another host and back during it never allows a second one; hc is never called", async () => {
  const h = harness();
  let release: (value: unknown) => void = () => {};
  h.state.engine = (action, payload) => action === "pilot.messages" ? conversation(payload.host, [])
    : action === "pilot.send" && payload.host === "a" && !h.writes().slice(0, -1).some((call) => call.payload.host === "a") ? new Promise((resolve) => { release = resolve; })
    : { data: null };
  const first = h.view({ part: "pilot-chat", host: "a" });
  first.inputs.pilot.set_value("Bonjour");
  h.act(first, () => first.sendToPilot("Bonjour", h.cx));
  await flush();
  assert.equal(h.writes().length, 1); // on its way, no answer yet
  // The operator goes to project b: a new chat copy; b is free.
  const other = h.view({ part: "pilot-chat", host: "b" });
  h.type(other, "pilot", "Salut"); // the text the arrow sends is the field's
  h.act(other, () => other.sendToPilot("Salut", h.cx));
  await flush();
  assert.deepEqual(h.writes().map((call) => call.payload.host), ["a", "b"]);
  // Back to a: Herdr creates the chat again. Its send is still on its way: nothing more goes to a.
  const again = h.view({ part: "pilot-chat", host: "a" });
  assert.equal(phaseOf(h), "sending");
  h.type(again, "pilot", "Encore");
  h.act(again, () => again.sendToPilot("Encore", h.cx));
  await flush();
  assert.deepEqual(h.writes().map((call) => call.payload.host), ["a", "b"]);
  release({ data: null });
  await flush();
  h.act(again, () => again.sendToPilot("Encore", h.cx)); // answered: a takes a message again
  await flush();
  assert.deepEqual(h.writes().map((call) => call.payload.host), ["a", "b", "a"]);
  assert.equal(h.hcCalls.length, 0); // never hc send: only the engine's pilot.send writes
  assert.ok(h.calls.every((call) => call.action === "pilot.messages" || call.action === "pilot.send"));
});

test("journey (3): an unconfirmed send followed by a failed reading offers Relire, never the arrow; the same text is never sent twice", async () => {
  const h = harness();
  const pilot = said("pilot", "t1", "Je suis le Pilote.");
  let readings = 0;
  let after: unknown = failed;
  h.state.engine = (action) => {
    if (action === "pilot.send") return unknownOutcome; // it arrived, its acknowledgement got lost
    readings++;
    return readings === 1 ? conversation("a", [pilot]) : after;
  };
  const chat = h.view({ part: "pilot-chat", host: "a" });
  chat.inputs.pilot.set_value("Bonjour");
  h.act(chat, () => chat.sendToPilot("Bonjour", h.cx));
  await flush();
  assert.equal(h.writes().length, 1);
  assert.equal(phaseOf(h), "unsettled");
  assert.equal(more.promptAction({ text: "Bonjour", phase: "unsettled", accepts: true, rechecking: false }), "recheck");
  // A click while nothing settled it reads again, never writes; still failing, still unsettled.
  h.act(chat, () => chat.sendToPilot("Bonjour", h.cx));
  await flush();
  assert.equal(h.writes().length, 1);
  assert.equal(phaseOf(h), "unsettled");
  // Relire, once the conversation reads: the message is there; the field clears, nothing is sent again.
  after = conversation("a", [pilot, said("human", "t2", "Bonjour")]);
  h.act(chat, () => chat.recheckPilot(h.cx));
  await flush();
  assert.equal(h.writes().length, 1);
  assert.equal(chat.inputs.pilot.value(), "");
  assert.equal(phaseOf(h), "free");
});

test("journey (3): the reading before a click recognises a message an earlier unconfirmed send delivered late", async () => {
  const h = harness();
  const pilot = said("pilot", "t1", "Je suis le Pilote.");
  let readings = 0;
  h.state.engine = (action) => {
    if (action === "pilot.send") return unknownOutcome;
    readings++;
    // Before the send, then the reading that settles it (not there yet), then the one before the next click (arrived).
    return readings <= 2 ? conversation("a", [pilot]) : conversation("a", [pilot, said("human", "t2", "Bonjour")]);
  };
  const chat = h.view({ part: "pilot-chat", host: "a" });
  chat.inputs.pilot.set_value("Bonjour");
  h.act(chat, () => chat.sendToPilot("Bonjour", h.cx));
  await flush();
  assert.equal(chat.inputs.pilot.value(), "Bonjour"); // not arrived at the reading: the text stays to send again
  h.act(chat, () => chat.sendToPilot("Bonjour", h.cx));
  await flush();
  assert.equal(h.writes().length, 1); // it had arrived meanwhile: not sent twice
  assert.equal(chat.inputs.pilot.value(), "");
});

test("journey (4): an earlier « Oui » in the reading made just before the send is never taken for the new one", async () => {
  const h = harness();
  const pilot = said("pilot", "t1", "On garde le fuseau du golf ?");
  const before = [pilot, said("human", "t2", "Oui")]; // what the reading just before the send gives
  h.state.engine = (action) => action === "pilot.send" ? unknownOutcome : conversation("a", before);
  const chat = h.view({ part: "pilot-chat", host: "a" });
  chat.pilotTalk = { session: "idle", messages: [pilot] }; // the last display, older
  chat.inputs.pilot.set_value("Oui");
  h.act(chat, () => chat.sendToPilot("Oui", h.cx));
  await flush();
  assert.equal(chat.inputs.pilot.value(), "Oui"); // the reading after the attempt is the same: never taken for arrived
  assert.equal(ledgerOf(h).writes[key("a", "message", PILOT)]?.marker?.text, "Oui");
  assert.equal(phaseOf(h), "unsettled"); // nor for missing: the result stays unknown
});

test("(5) an unconfirmed answer settles on whose answer was recorded; a request gone from the ticket stays unknown", () => {
  const h = harness();
  const page = h.view({ part: "page" });
  page.page = "request";
  page.requested = "FG-729";
  page.requestedHost = "a";
  const ask: Request = { id: "4", from: "dev", ticketId: "2", text: "Quel jour ?", context: "", choices: [] };
  const mission = (requests: Request[]) => ({ issueKey: "FG-729", host: "a", stage: "develop", questions: [], development: { tickets: [], requests } });
  const draft = { ticket: ticketId("a", "FG-729"), kind: "request", id: "4" };
  const pending = { action: "requests.answer", payload: { issueKey: "FG-729", host: "a", requestId: "4", text: "mardi" }, field: "reply", draft };
  const k = key("a", "answer", "FG-729#request:4"); // the addressee: request 4 of FG-729, never the whole ticket
  /** An answer « mardi » whose result is unknown, in the shared ledger. */
  const unknown = () => {
    h.store.delete("console.writes");
    page.drafts.reply = draft; // the field was typed for request 4
    const claimed = L().claimWrite(L().NO_WRITES, { host: "a", kind: "answer", object: "FG-729#request:4" }, { text: "mardi", detail: pending }, 0);
    h.store.set("console.writes", L().patchWrite(claimed.ledger, k, claimed.attempt, { phase: "unknown", since: 0 }));
    page.fieldFrom = { reply: claimed.attempt }; // this copy sent it: its field holds that attempt's text, untouched
  };
  const said = () => h.act(page, () => page.pageNotice()) as string;
  // A colleague answered « jeudi »: the draft « mardi » stays.
  page.inputs.reply.set_value("mardi");
  unknown();
  h.act(page, () => page.settleAnswers("a", "FG-729", mission([{ ...ask, answer: "jeudi" }]), Date.now()));
  assert.equal(page.inputs.reply.value(), "mardi");
  assert.doesNotMatch(said(), /pas été enregistrée/);
  // Its own answer: the draft goes.
  unknown();
  h.act(page, () => page.settleAnswers("a", "FG-729", mission([{ ...ask, answer: "mardi" }]), Date.now()));
  assert.equal(page.inputs.reply.value(), "");
  // The request is no longer in the ticket read again: unknown, never « not recorded ».
  page.inputs.reply.set_value("mardi");
  unknown();
  h.act(page, () => page.settleAnswers("a", "FG-729", mission([]), Date.now()));
  assert.doesNotMatch(said(), /pas été enregistrée/);
  assert.match(said(), /inconnu/);
  assert.equal(page.inputs.reply.value(), "mardi");
  assert.equal(L().writeState(ledgerOf(h), k, Date.now()), "unsettled"); // still nothing sent again
  assert.equal(more.settleAnswer(mission([{ ...ask, answer: "jeudi" }]), "requests.answer", pending.payload), "other");
  assert.equal(more.settleAnswer(mission([ask]), "requests.answer", pending.payload), "open");
  // Still open at the reading: never « not recorded », the result stays unknown and the text at hand.
  page.inputs.reply.set_value("mardi");
  unknown();
  h.act(page, () => page.settleAnswers("a", "FG-729", mission([ask]), Date.now()));
  assert.equal(L().writeState(ledgerOf(h), k, Date.now()), "unsettled");
  assert.equal(page.inputs.reply.value(), "mardi");
  assert.equal(more.settleAnswer(mission([]), "requests.answer", pending.payload), "unknown");
});

test("journey (6): an unconfirmed opening from the menu: a reading showing the ticket opened closes its entry; a failed reading keeps it off until Relire", async () => {
  const h = harness();
  const menu = h.view({ part: "pilot-menu", overlay: "o1" });
  h.store.set("console.state", { pilotHost: "a" });
  const issues = [{ key: "T-1", title: "Corriger le README" }, { key: "T-2", title: "Autre" }];
  let show: unknown = { data: { key: "T-1", host: "a", title: "Corriger le README", status: "todo", description: "", missionStage: "prepare" } };
  h.state.engine = (action) => action === "missions.create" ? unknownOutcome : show;
  h.act(menu, () => menu.handToPilot("T-1", "a", h.cx));
  await flush();
  assert.deepEqual(pilotMenu(issues, menu.openedOn("a")).map((one: { key: string }) => one.key), ["T-2"]); // closed at once
  const state = (ticket: string) => L().writeState(ledgerOf(h), key("a", "opening", ticket), Date.now());
  assert.equal(state("T-1"), "free");
  // A failed reading: the entry stays off, Relire reads again.
  show = failed;
  h.act(menu, () => menu.handToPilot("T-2", "a", h.cx));
  await flush();
  assert.equal(state("T-2"), "unsettled");
  await h.click(menu, "pilot-menu-recheck-opening");
  assert.equal(state("T-2"), "unsettled"); // still unreadable: still off
  // Read without a mission stage: Pilot may have it all the same (relecture 8, scenario 8). Still off, never « not opened ».
  show = { data: { key: "T-2", host: "a", title: "Autre", status: "todo", description: "" } };
  await h.click(menu, "pilot-menu-recheck-opening");
  assert.equal(state("T-2"), "unsettled");
  // The operator's own gesture, once the conversation was checked: offered again.
  await h.click(menu, "abandon-opening");
  assert.equal(state("T-2"), "free");
  assert.deepEqual(pilotMenu(issues, menu.openedOn("a")).map((one: { key: string }) => one.key), ["T-2"]);
});

test("journey (6): on the request page, an unconfirmed Valider with a failed reading never gives Valider back", async () => {
  const h = harness();
  const page = h.view({ part: "page" });
  page.page = "request";
  page.requested = "T-1";
  page.requestedHost = "a";
  page.issue = { key: "T-1", host: "a", title: "Corriger", status: "todo", description: "" };
  let show: unknown = failed;
  h.state.engine = (action) => action === "missions.create" ? unknownOutcome : action === "issues.show" ? show : failed;
  h.act(page, () => page.validate(h.cx));
  await flush();
  const state = () => L().writeState(ledgerOf(h), key("a", "opening", "T-1"), Date.now());
  assert.equal(state(), "unsettled"); // answered, unknown: never on its way forever, never free
  assert.equal(page.busy(), true); // Valider stays off
  assert.doesNotMatch(textIn(h.draw(page)), /Valider la demande/);
  show = { data: { key: "T-1", host: "a", title: "Corriger", status: "todo", description: "", missionStage: "prepare" } };
  await h.click(page, "recheck-opening"); // Relire, as the page draws it: never off because the entry exists
  assert.equal(state(), "free");
  assert.equal(page.issue.missionStage, "prepare");
});

test("journey (7): an unconfirmed deposit is never offered again by a reading of its set; only the operator's gesture does", async () => {
  const h = harness();
  const menu = h.view({ part: "pilot-menu" });
  h.store.set("console.state", { pilotHost: "a" });
  let list: unknown = failed;
  h.state.engine = (action) => action === "briefs.push" ? unknownOutcome : list;
  await h.act(menu, () => menu.depositBrief("/x/maquettes", undefined, "a", h.cx));
  await flush();
  assert.equal(menu.depositOffered("a"), false);
  await h.click(menu, "pilot-menu-recheck-brief");
  assert.equal(menu.depositOffered("a"), false); // still unreadable
  // Readable: the set as it is today, for the operator to check; no reading of a set concludes (relecture 9, 5).
  list = { data: { host: "a", set: "maquettes", files: [{ path: "a.md", bytes: 3, text: true }] } };
  await h.click(menu, "pilot-menu-recheck-brief");
  assert.equal(menu.depositOffered("a"), false);
  assert.equal(menu.brief.files.length, 1);
  assert.match(textIn(h.draw(menu)), /a\.md/);
  await h.click(menu, "abandon-brief");
  assert.equal(menu.depositOffered("a"), true);
});

test("journey (7): a confirmed deposit whose files cannot be read never also says the set is empty", async () => {
  const h = harness();
  const menu = h.view({ part: "pilot-menu" });
  h.state.engine = (action) => action === "briefs.push" ? { data: { host: "a", set: "maquettes" } } : failed;
  await h.act(menu, () => menu.depositBrief("/x/maquettes", undefined, "a", h.cx));
  assert.match(menu.brief.text, /n’ont pas pu être lus/);
  assert.equal(more.briefEmptyShown(menu.brief), false);
  assert.equal(more.briefEmptyShown({ state: "done", files: [], listed: true }), true);
});

test("journey (8): a failed inventory reaches the side menu: an error at first, the last projects with a warning after", async () => {
  const h = harness();
  const page = h.view({ part: "page" });
  let inventory: unknown = { error: { code: "failed", message: "forge n’a pas pu lire la liste des hôtes installés." } };
  h.state.engine = (action) => action === "projects.list" ? inventory : failed;
  h.act(page, () => page.loadProjects(h.cx));
  await flush();
  page.tell();
  const nav = h.view({ part: "nav" });
  nav.adopt();
  assert.equal(projectsState(nav.projects, nav.projectsError), "error");
  inventory = { data: [{ host: "a", name: "A", reachable: true }] };
  h.act(page, () => page.loadProjects(h.cx));
  await flush();
  inventory = { error: { code: "failed", message: "délai dépassé" } };
  h.act(page, () => page.loadProjects(h.cx));
  await flush();
  page.tell();
  nav.adopt();
  assert.equal(projectsState(nav.projects, nav.projectsError), "list");
  assert.equal(nav.projectsError, "délai dépassé"); // the side menu says the list is the last known
});

test("journey (8b): a host without forge rpc reaches the side menu as a forge to update, through the state the page tells", async () => {
  const h = harness();
  const page = h.view({ part: "page" });
  const outdated = { error: { code: "host_outdated", message: "forge doit être mis à jour sur l’hôte" } };
  h.state.engine = (action) => action === "projects.list" ? { data: [{ host: "a", name: "A", reachable: true }, { host: "b", name: "B", reachable: true }] } : outdated;
  h.act(page, () => page.loadProjects(h.cx));
  await flush();
  h.act(page, () => page.readIssues("a", h.cx));
  await flush();
  page.tell();
  const nav = h.view({ part: "nav" });
  nav.adopt();
  assert.match(textIn(h.draw(nav)), /forge à mettre à jour · a/);
  assert.doesNotMatch(textIn(h.draw(nav)), /missions illisibles · a/);
});

const oneMission = { key: "T-1", host: "a", title: "Un", status: "spec", missionStage: "prepare" };

test("journey (8c): a list read while the page is hidden reaches the side menu without any redraw of the page", async () => {
  const h = harness();
  const page = h.view({ part: "page" });
  const nav = h.view({ part: "nav" });
  let missions: unknown = { data: [] };
  h.state.engine = (action) => action === "projects.list" ? { data: [{ host: "a", name: "A", reachable: true }] } : action === "issues.list" ? missions : failed;
  h.act(page, () => page.loadProjects(h.cx));
  await flush();
  // No `render` of the page from here on: Pilot is in front. The reading alone tells the menu.
  missions = { data: [oneMission] };
  h.act(page, () => page.readIssues("a", h.cx));
  await flush();
  nav.adopt();
  assert.deepEqual(nav.missions.map((one: { issueKey: string }) => one.issueKey), ["T-1"]);
  missions = { data: [{ ...oneMission, missionStage: "develop" }] };
  h.act(page, () => page.readIssues("a", h.cx));
  await flush();
  nav.adopt();
  assert.equal(nav.missions[0].stage, "develop");
});

test("journey (8d): a list that could not be read again keeps its rows and the side menu says since when", async () => {
  const h = harness();
  const page = h.view({ part: "page" });
  const nav = h.view({ part: "nav" });
  let missions: unknown = { data: [oneMission] };
  h.state.engine = (action) => action === "projects.list" ? { data: [{ host: "a", name: "A", reachable: true }] } : action === "issues.list" ? missions : failed;
  h.act(page, () => page.loadProjects(h.cx));
  await flush();
  h.act(page, () => page.readIssues("a", h.cx));
  await flush();
  nav.adopt();
  assert.equal(nav.oldBy.size, 0); // a fresh list says nothing
  missions = { error: { code: "failed", message: "délai dépassé" } };
  h.act(page, () => page.readIssues("a", h.cx));
  await flush();
  nav.adopt();
  assert.equal(nav.missions.length, 1); // the rows stay
  assert.equal(nav.oldBy.get("a")?.failed, true);
  assert.equal(typeof nav.oldBy.get("a")?.since, "number");
  // The reading that comes back clears it.
  missions = { data: [oneMission] };
  h.act(page, () => page.readIssues("a", h.cx));
  await flush();
  nav.adopt();
  assert.equal(nav.oldBy.size, 0);
});

test("a list too old is told as old by the page's tick, whatever drew", async () => {
  const h = harness();
  const page = h.view({ part: "page" });
  const nav = h.view({ part: "nav" });
  h.state.engine = (action) => action === "projects.list" ? { data: [{ host: "a", name: "A", reachable: true }] } : action === "issues.list" ? { data: [oneMission] } : failed;
  h.act(page, () => page.loadProjects(h.cx));
  await flush();
  h.act(page, () => page.readIssues("a", h.cx));
  await flush();
  page.hostLists.get("a").missionsAt = Date.now() - LIST_OLD_AFTER - 1000;
  page.tellNow();
  nav.adopt();
  assert.equal(nav.oldBy.get("a")?.failed, false);
  assert.ok(listAge({ missions: [], missionsError: "", missionsAt: Date.now() }, Date.now()) === null);
  assert.equal(listAge({ missions: null, missionsError: "x" }, Date.now()), null); // never read: no rows to mislabel
});

test("a host that does not answer is read again every few ticks, not at each one", () => {
  assert.equal(readsThisTick(1, true), true);
  assert.equal(readsThisTick(1, undefined), true);
  assert.equal(readsThisTick(1, false), false);
  assert.equal(readsThisTick(5, false), true);
});

test("(9) the arrow is off when the last reading already says accepts: false", () => {
  assert.equal(more.promptAction({ text: "Bonjour", phase: "free", accepts: false, rechecking: false }), "off");
  assert.equal(more.promptAction({ text: "Bonjour", phase: "free", accepts: true, rechecking: false }), "send");
  assert.equal(more.promptAction({ text: "", phase: "free", accepts: true, rechecking: false }), "off");
  assert.equal(more.promptAction({ text: "Bonjour", phase: "sending", accepts: true, rechecking: false }), "wait");
});

test("(10) a truncated reading without messages shows the history note, not the invitation to start", () => {
  assert.equal(chatState(true, 0, true), "messages");
  assert.equal(chatState(true, 0, false), "empty");
});

test("journey (11): on a host without readable conversation, a confirmed new conversation leaves the action available", async () => {
  const h = harness();
  const menu = h.view({ part: "pilot-menu", overlay: "o1" });
  h.state.engine = (action) => action === "missions.create" ? { data: { host: "a", issueKey: "T-1", title: "Corriger", stage: "prepare" } } : { error: { code: "pilot_messages_unavailable", message: "?" } };
  h.act(menu, () => menu.handToPilot("T-1", "a", h.cx, true));
  await flush();
  assert.equal(L().writeState(ledgerOf(h), key("a", "opening", "T-1"), Date.now()), "free");
  h.act(menu, () => menu.handToPilot("T-2", "a", h.cx, true));
  await flush();
  assert.equal(h.calls.filter((call) => call.action === "missions.create").length, 2); // offered again at once
});

// ---- refusals of pilot.send and readings forge cannot vouch for (contract of console 13) ----------------------------

/** The engine's own words for each refusal code (workstation/console/engine/forge.ts). */
const REFUSALS: Record<string, string> = {
  pilot_message_empty: "Écrivez un message au Pilote.",
  pilot_message_too_long: "Raccourcissez le message à 4 096 caractères au maximum.",
  pilot_message_control: "Retirez les caractères de contrôle du message.",
  pilot_message_command: "Saisissez les commandes qui commencent par / ou ! dans le terminal du Pilote.",
  pilot_message_reserved: "Le préfixe [forge] est réservé aux notifications de Forge.",
  pilot_message_markup: "Une partie du message ressemble à une balise. Pour une comparaison, ajoutez des espaces autour de < et >. Pour envoyer une balise, utilisez le terminal du Pilote.",
  pilot_session_absent: "La session du Pilote est absente ou terminée. Ouvrez-la avant d’envoyer le message.",
  pilot_session_blocked: "Le Pilote attend une réponse dans son terminal. Répondez-y avant d’envoyer le message.",
  pilot_session_unavailable: "La session du Pilote ne peut pas recevoir ce message. Vérifiez son terminal.",
};
const SESSION_REFUSALS = ["pilot_session_absent", "pilot_session_blocked", "pilot_session_unavailable"];
const GENERIC_REFUSAL = "Le runtime a refusé cette action.";

test("journey (13): each clear refusal of pilot.send shows forge's reason, keeps the draft, offers no Relire, and the corrected text goes", async () => {
  for (const [code, message] of Object.entries(REFUSALS)) {
    const h = harness();
    let refuse = true;
    h.state.engine = (action) => action === "pilot.messages" ? conversation("a", [])
      : refuse ? { error: { code, message } } : { data: null };
    const chat = h.view({ part: "pilot-chat", host: "a" });
    chat.inputs.pilot.set_value("Bonjour <b>");
    h.act(chat, () => chat.sendToPilot("Bonjour <b>", h.cx));
    await flush();
    assert.equal(chat.pilotLine(), message, code);
    assert.notEqual(chat.pilotLine(), GENERIC_REFUSAL, code);
    assert.equal(chat.inputs.pilot.value(), "Bonjour <b>", code); // nothing erased
    const phase = phaseOf(h);
    assert.equal(phase, "free", code); // a refusal is not an unknown result
    assert.equal(more.promptAction({ text: "Bonjour <b>", phase, accepts: chat.pilotTalk?.accepts, rechecking: chat.rechecking }), "send", code);
    // The operator corrects the text: it goes.
    refuse = false;
    chat.inputs.pilot.set_value("Bonjour");
    h.act(chat, () => chat.sendToPilot("Bonjour", h.cx));
    await flush();
    assert.deepEqual(h.writes().map((call) => call.payload.text), ["Bonjour <b>", "Bonjour"], code);
    assert.equal(chat.inputs.pilot.value(), "", code);
  }
});

test("journey (14): a session refusal reads the conversation again, so the arrow follows forge's state; a content refusal does not", async () => {
  for (const code of SESSION_REFUSALS) {
    const h = harness();
    let readings = 0;
    h.state.engine = (action) => {
      if (action === "pilot.send") return { error: { code, message: REFUSALS[code] } };
      readings++;
      return readings === 1 ? conversation("a", []) : conversation("a", [], { session: code === "pilot_session_blocked" ? "blocked" : "exited", accepts: false });
    };
    const chat = h.view({ part: "pilot-chat", host: "a" });
    chat.inputs.pilot.set_value("Bonjour");
    h.act(chat, () => chat.sendToPilot("Bonjour", h.cx));
    await flush();
    assert.equal(readings, 2, code);
    assert.equal(chat.pilotTalk?.accepts, false, code);
    assert.equal(more.promptAction({ text: "Bonjour", phase: phaseOf(h), accepts: chat.pilotTalk?.accepts, rechecking: false }), "off", code);
    assert.equal(chat.pilotLine(), REFUSALS[code], code); // the reason stays said
    assert.equal(chat.inputs.pilot.value(), "Bonjour", code);
  }
  const h = harness();
  let readings = 0;
  h.state.engine = (action) => action === "pilot.send" ? { error: { code: "pilot_message_markup", message: REFUSALS.pilot_message_markup } } : (readings++, conversation("a", []));
  const chat = h.view({ part: "pilot-chat", host: "a" });
  h.act(chat, () => chat.sendToPilot("if x<y and z>w then stop", h.cx));
  await flush();
  assert.equal(readings, 1);
});

test("journey (15): a blocked Pilot (accepts: false) says it waits for an answer in its terminal, invites no message, offers no arrow, keeps Terminal mode at hand", async () => {
  const h = harness();
  h.state.engine = () => conversation("a", [], { session: "blocked", accepts: false });
  const chat = h.view({ part: "pilot-chat", host: "a" });
  h.act(chat, () => chat.readPilot(h.cx));
  await flush();
  assert.equal(chat.pilotTalk?.accepts, false);
  assert.deepEqual(sessionLine(chat.pilotTalk?.session), { text: "Le Pilote attend une réponse dans son terminal. Répondez-y avant d’envoyer le message.", terminal: true });
  assert.equal(chatState(true, 0, false, "blocked"), "blocked"); // never « Écrivez à Pilote pour commencer »
  assert.equal(chatState(true, 2, false, "blocked"), "messages"); // a verified history stays shown
  assert.equal(more.promptAction({ text: "Bonjour", phase: "free", accepts: chat.pilotTalk?.accepts, rechecking: false }), "off");
  chat.inputs.pilot.set_value("Bonjour");
  h.act(chat, () => chat.sendToPilot("Bonjour", h.cx));
  await flush();
  assert.equal(h.writes().length, 0);
  assert.match(chat.pilotLine(), /attend une réponse/);
  assert.equal(chat.inputs.pilot.value(), "Bonjour");
});

test("journey (16): an unverifiable session is said so, never as an unreachable host or an empty conversation; nothing is sent", async () => {
  const h = harness();
  const unverified = { error: { code: "pilot_session_unverified", message: "Forge n’a pas pu vérifier la conversation du Pilote. Consultez son terminal." } };
  h.state.engine = () => unverified;
  const chat = h.view({ part: "pilot-chat", host: "a" });
  h.act(chat, () => chat.readPilot(h.cx));
  await flush();
  assert.equal(chat.pilotTalk, null); // not an empty conversation
  assert.equal(chat.conversationError, unverified.error.message);
  // The terminal with the composer under it: its line says the session cannot be verified.
  const composer = h.view({ part: "pilot-composer", host: "a" });
  const note = h.act(composer, () => composer.composerNote()) as string;
  assert.match(note, /ne peut pas être vérifiée/);
  assert.doesNotMatch(note, /injoignable|ne se lit pas encore/);
  // Another failed reading keeps the older wording for its own case.
  h.state.engine = () => ({ error: { code: "pilot_messages_unavailable", message: "?" } });
  h.act(chat, () => chat.readPilot(h.cx));
  await flush();
  assert.match(h.act(composer, () => composer.composerNote()) as string, /ne se lit pas encore/);
  // A send never goes on an unverifiable session.
  h.state.engine = (action) => action === "pilot.messages" ? unverified : { data: null };
  chat.inputs.pilot.set_value("Bonjour");
  h.act(chat, () => chat.sendToPilot("Bonjour", h.cx));
  await flush();
  assert.equal(h.writes().length, 0);
  assert.match(chat.pilotLine(), /ne peut pas être vérifiée/);
  assert.equal(chat.inputs.pilot.value(), "Bonjour");
});

// ---- one ledger for every write of the screen (relecture 8): its properties, then the twelve scenarios -------------

/** The screen's clock moved by hand: the real time plus an offset. */
function clock() {
  const real = Date.now;
  let offset = 0;
  Date.now = () => real() + offset;
  return { advance(ms: number) { offset += ms; }, restore() { Date.now = real; } };
}

/** An engine answer the test gives when it chooses. */
function deferred() {
  let resolve: (value: unknown) => void = () => {};
  const promise = new Promise((done) => { resolve = done; });
  return { promise, resolve };
}

const L = () => more as Record<string, any>;
const key = (host: string, kind: string, object: string) => L().writeKey({ host, kind, object });
const ledgerOf = (h: ReturnType<typeof harness>) => (h.store.get("console.writes") ?? L().NO_WRITES);
const phaseOf = (h: ReturnType<typeof harness>, host = "a") => L().writeState(ledgerOf(h), key(host, "message", PILOT), Date.now());
const notice = (h: ReturnType<typeof harness>, copy: any) => h.act(copy, () => copy.pilotLine()) as string;
const render = (h: ReturnType<typeof harness>, copy: any) => h.act(copy, () => copy.syncFields?.());
/** The attempt that holds a target now: what a button drawn for it carries. */
const attemptOf = (h: ReturnType<typeof harness>, k: string) => ledgerOf(h).writes[k]?.attempt as string;

test("ledger (A, C): a target is (resolved host, kind, object); no key without a host; one entry blocks every other claim on it", () => {
  assert.equal(key("", "message", "pilot"), null); // no write without an explicit host
  assert.notEqual(key("a", "message", "pilot"), key("b", "message", "pilot"));
  const first = L().claimWrite(L().NO_WRITES, { host: "a", kind: "message", object: "pilot" }, { text: "Bonjour" }, 1000);
  assert.ok(first.attempt);
  const second = L().claimWrite(first.ledger, { host: "a", kind: "message", object: "pilot" }, { text: "Encore" }, 1001);
  assert.equal(second.attempt, null); // whoever asks, whichever copy
  assert.ok(L().claimWrite(first.ledger, { host: "b", kind: "message", object: "pilot" }, { text: "Salut" }, 1001).attempt);
  assert.equal(L().claimWrite(first.ledger, { host: "", kind: "message", object: "pilot" }, { text: "x" }, 1001).attempt, null);
  // An unknown result blocks as long as an attempt on its way.
  const unknown = L().patchWrite(first.ledger, key("a", "message", "pilot"), first.attempt, { phase: "unknown", since: 1500 });
  assert.equal(L().writeState(unknown, key("a", "message", "pilot"), 2000), "unsettled");
  assert.equal(L().claimWrite(unknown, { host: "a", kind: "message", object: "pilot" }, { text: "x" }, 2000).attempt, null);
  // An attempt whose copy disappeared before its answer is unsettled once its longest legitimate time is over.
  assert.equal(L().writeState(first.ledger, key("a", "message", "pilot"), 1000 + L().writeSpan("message") + 1), "unsettled");
});

test("ledger (B): only the conclusion of the attempt that holds an entry can lift it", () => {
  const target = { host: "a", kind: "message", object: "pilot" };
  const k = key("a", "message", "pilot");
  const one = L().claimWrite(L().NO_WRITES, target, { text: "Bonjour" }, 1000);
  const freed = L().concludeWrite(one.ledger, k, one.attempt, { kind: "returned", why: "pas arrivé", late: true });
  const two = L().claimWrite(freed, target, { text: "Bonjour" }, 2000);
  // The first attempt's late answer: nothing changes for the second.
  assert.deepEqual(L().concludeWrite(two.ledger, k, one.attempt, { kind: "arrived" }), two.ledger);
  assert.deepEqual(L().patchWrite(two.ledger, k, one.attempt, { phase: "unknown" }), two.ledger);
  assert.equal(L().writeState(two.ledger, k, 2001), "sending");
  assert.equal(L().writeState(L().concludeWrite(two.ledger, k, two.attempt, { kind: "arrived" }), k, 2002), "free");
});

test("ledger (D): the text lives in the ledger: returned with its reason, or arrived for every copy to clear its field", () => {
  const target = { host: "a", kind: "message", object: "pilot" };
  const k = key("a", "message", "pilot");
  const one = L().claimWrite(L().NO_WRITES, target, { text: "Bonjour" }, 1000);
  assert.equal(one.ledger.writes[k].text, "Bonjour");
  const back = L().concludeWrite(one.ledger, k, one.attempt, { kind: "returned", why: "Refusé." });
  assert.deepEqual([back.drafts[k].text, back.drafts[k].why], ["Bonjour", "Refusé."]);
  const arrived = L().concludeWrite(one.ledger, k, one.attempt, { kind: "arrived" });
  assert.equal(arrived.arrived[k].text, "Bonjour");
  assert.equal(arrived.writes[k], undefined);
});

test("ledger (D): every copy takes up a returned draft, and every copy clears its field once the text arrived", async () => {
  const h = harness();
  const k = key("a", "message", PILOT);
  h.store.set("console.pilotConversations", { a: C1 }); // the conversation the screen read on A
  const one = h.view({ part: "pilot-chat", host: "a" });
  one.inputs.pilot.set_value("Bonjour");
  const claimed = L().claimWrite(ledgerOf(h), { host: "a", kind: "message", object: PILOT }, { text: "Bonjour" }, Date.now());
  h.store.set("console.writes", claimed.ledger);
  one.fieldFrom = { pilot: claimed.attempt }; // the copy that sent it: its field holds that attempt's text, untouched
  const two = h.view({ part: "pilot-chat", host: "a" });
  assert.equal(two.inputs.pilot.value(), "Bonjour"); // a copy that takes up the entry finds the draft
  h.store.set("console.writes", L().concludeWrite(ledgerOf(h), k, claimed.attempt, { kind: "arrived" }));
  render(h, one);
  render(h, two);
  assert.deepEqual([one.inputs.pilot.value(), two.inputs.pilot.value()], ["", ""]);
  // A copy created after the arrival never clears the same words typed again.
  const three = h.view({ part: "pilot-chat", host: "a" });
  three.inputs.pilot.set_value("Bonjour");
  render(h, three);
  assert.equal(three.inputs.pilot.value(), "Bonjour");
});

test("ledger (E): « arrived » only from its own text after the marker; a reading never says « not arrived »", () => {
  const marker = { who: "pilot", at: "t1", text: "Je suis le Pilote." };
  const entry = { host: "a", marker, since: 100 };
  const reading = (messages: unknown[], more: Record<string, unknown> = {}) => ({ host: "a", session: "idle", truncated: false, messages, ...more });
  const verdict = (one: unknown, read: unknown, at = 200) => L().messageVerdict(one, read, at);
  assert.equal(verdict({ ...entry, text: "Bonjour" }, reading([marker])), "none"); // read again without it: unknown, never missing
  assert.equal(verdict({ ...entry, text: "Salut" }, reading([marker, { who: "human", at: "t2", text: "Bonjour" }])), "none"); // another text after it
  assert.equal(verdict({ ...entry, text: "Bonjour" }, reading([marker, { who: "human", at: "t2", text: "Bonjour" }])), "arrived");
  assert.equal(verdict({ ...entry, text: "print(\"a b\")" }, reading([marker, { who: "human", at: "t2", text: "print(\"a  b\")" }])), "none"); // exact
  assert.equal(verdict({ ...entry, text: "Bonjour" }, reading([{ who: "human", at: "t0", text: "Bonjour" }, marker])), "none"); // the same words before it
  assert.equal(verdict({ ...entry, text: "Bonjour" }, reading([], { truncated: true })), "none"); // cut before the marker
  assert.equal(verdict({ ...entry, text: "Bonjour" }, reading([{ who: "pilot", at: "t5", text: "?" }], { truncated: true })), "none");
  assert.equal(verdict({ ...entry, text: "Bonjour" }, reading([], { session: "blocked" })), "none"); // no verifiable history
  assert.equal(verdict({ host: "a", marker: null, since: 100, text: "Bonjour" }, reading([], { session: "blocked" })), "none");
  assert.equal(verdict({ host: "a", marker: null, since: 100, text: "Bonjour" }, reading([])), "none"); // empty and whole: still unknown
  assert.equal(verdict({ host: "a", marker: null, since: 100, text: "Bonjour" }, reading([], { session: "none", accepts: false })), "none"); // terminal gone
  assert.equal(verdict({ host: "a", marker: null, since: 100, text: "Bonjour" }, reading([{ who: "human", at: "t2", text: "Bonjour" }])), "arrived");
  assert.equal(verdict({ host: "a", marker: null, since: 100, text: "Bonjour" }, reading([], { truncated: true })), "none");
  assert.equal(verdict({ ...entry, text: "Bonjour" }, { ...reading([marker]), host: "b" }), "none"); // another host
  assert.equal(verdict({ host: "a", since: 100, text: "Bonjour" }, reading([{ who: "human", at: "t2", text: "Bonjour" }])), "none"); // never past its reading: never sent
});

test("ledger (F): an opening is concluded only by a mission stage, and never for a new conversation", () => {
  const issue = (more: Record<string, unknown>) => ({ data: { key: "T-1", host: "a", title: "x", status: "todo", description: "", ...more } });
  assert.equal(L().openingVerdict(issue({ missionStage: "prepare" }), false), "opened");
  assert.equal(L().openingVerdict(issue({}), false), "unknown"); // never « not opened »
  assert.equal(L().openingVerdict(issue({ missionStage: "prepare" }), true), "unknown"); // fresh: the stage was there before
  assert.equal(L().openingVerdict(failed, false), "unreadable");
});

test("ledger (G): a reading that keeps failing never frees an entry; the human's distinct gesture does", async () => {
  const h = harness();
  h.state.engine = (action) => action === "pilot.send" ? unknownOutcome : action === "pilot.messages" && h.calls.filter((c) => c.action === "pilot.messages").length === 1 ? conversation("a", []) : failed;
  const chat = h.view({ part: "pilot-chat", host: "a" });
  chat.inputs.pilot.set_value("Bonjour");
  h.act(chat, () => chat.sendToPilot("Bonjour", h.cx));
  await flush();
  for (let i = 0; i < 3; i++) await h.click(chat, "pilot-recheck"); // Relire, as drawn
  assert.equal(phaseOf(h), "unsettled");
  await h.click(chat, "abandon-message"); // the gesture as the chat draws it
  render(h, chat);
  assert.equal(phaseOf(h), "free");
  assert.equal(chat.inputs.pilot.value(), "Bonjour"); // the text stays, with a reason to check the terminal first
  assert.match(notice(h, chat), /terminal/);
  assert.equal(h.writes().length, 1); // the gesture itself never writes
});

test("ledger (H): a reading older than the last one applied on its channel is ignored", () => {
  const a = L().startRead(L().NO_WRITES, "pilot|a");
  const b = L().startRead(a.ledger, "pilot|a");
  const newer = L().takeRead(b.ledger, "pilot|a", b.seq);
  assert.equal(newer.fresh, true);
  assert.equal(L().takeRead(newer.ledger, "pilot|a", a.seq).fresh, false);
  assert.equal(L().takeRead(newer.ledger, "pilot|b", a.seq).fresh, true); // another channel
});

test("relecture 8 (1): a draft typed under A's conversation never goes to B, even when B answers the reading before the send", async () => {
  const h = harness();
  const chat = h.view({ part: "pilot-chat", host: "" }); // no alias selected
  h.state.engine = (action) => action === "pilot.messages" ? conversation("a", [said("pilot", "t1", "Je suis A.")]) : { data: null };
  h.act(chat, () => chat.readPilot(h.cx));
  await flush();
  chat.inputs.pilot.set_value("pour A");
  render(h, chat);
  h.state.engine = (action) => action === "pilot.messages" ? conversation("b", []) : { data: null }; // B is now the only host
  h.act(chat, () => chat.sendToPilot("pour A", h.cx));
  await flush();
  assert.equal(h.writes().length, 0);
  assert.equal(chat.inputs.pilot.value(), "pour A");
  assert.deepEqual(h.calls.filter((call) => call.action === "pilot.messages").at(-1)!.payload, { host: "a" });
});

test("relecture 8 (2): a send started without an alias and one with the alias share one entry: never two pilot.send to A", async () => {
  const h = harness();
  const answer = deferred();
  h.state.engine = (action) => action === "pilot.messages" ? conversation("a", []) : answer.promise;
  const hostless = h.view({ part: "pilot-chat", host: "" });
  h.act(hostless, () => hostless.readPilot(h.cx));
  await flush();
  hostless.inputs.pilot.set_value("Bonjour");
  h.act(hostless, () => hostless.sendToPilot("Bonjour", h.cx));
  await flush();
  const named = h.view({ part: "pilot-chat", host: "a" }); // the inventory now gives the alias
  named.inputs.pilot.set_value("Bonjour");
  h.act(named, () => named.sendToPilot("Bonjour", h.cx));
  await flush();
  assert.equal(h.writes().length, 1);
  answer.resolve({ data: null });
  await flush();
});

test("relecture 8 (3a): the copy that takes up an expired send finds its draft, unknown until a proof or the operator's gesture", async () => {
  const h = harness();
  const time = clock();
  try {
    const pilot = said("pilot", "t1", "Je suis le Pilote.");
    h.state.engine = (action) => action === "pilot.send" ? new Promise(() => {}) : conversation("a", [pilot]);
    const first = h.view({ part: "pilot-chat", host: "a" });
    first.inputs.pilot.set_value("Bonjour");
    h.act(first, () => first.sendToPilot("Bonjour", h.cx));
    await flush();
    time.advance(10 * 60_000); // the first copy is gone, its send never answered
    const second = h.view({ part: "pilot-chat", host: "a" });
    assert.equal(second.inputs.pilot.value(), "Bonjour"); // taken up at once
    await h.click(second, "pilot-recheck");
    assert.doesNotMatch(notice(h, second), /pas arrivé/); // read again without it: still unknown
    assert.equal(phaseOf(h), "unsettled");
    await h.click(second, "abandon-message");
    assert.equal(phaseOf(h), "free");
    assert.equal(second.inputs.pilot.value(), "Bonjour");
    assert.match(notice(h, second), /terminal/);
  } finally { time.restore(); }
});

test("relecture 8 (3b): a clear refusal that arrives after the copy was recreated reaches the active copy, text and reason", async () => {
  const h = harness();
  const answer = deferred();
  h.state.engine = (action) => action === "pilot.send" ? answer.promise : conversation("a", []);
  const first = h.view({ part: "pilot-chat", host: "a" });
  first.inputs.pilot.set_value("Bonjour <b>");
  h.act(first, () => first.sendToPilot("Bonjour <b>", h.cx));
  await flush();
  const second = h.view({ part: "pilot-chat", host: "a" });
  second.inputs.pilot.set_value("");
  answer.resolve({ error: { code: "pilot_message_markup", message: REFUSALS.pilot_message_markup } });
  await flush();
  render(h, second);
  assert.equal(second.inputs.pilot.value(), "Bonjour <b>");
  assert.equal(notice(h, second), REFUSALS.pilot_message_markup);
});

test("relecture 8 (3c): when another copy sees the message arrive, the sending copy's field is emptied too: no second send", async () => {
  const h = harness();
  const pilot = said("pilot", "t1", "Je suis le Pilote.");
  let readings = 0;
  let after: unknown = failed;
  h.state.engine = (action) => action === "pilot.send" ? unknownOutcome : (readings++ === 0 ? conversation("a", [pilot]) : after);
  const first = h.view({ part: "pilot-chat", host: "a" });
  first.inputs.pilot.set_value("Bonjour");
  h.act(first, () => first.sendToPilot("Bonjour", h.cx));
  await flush();
  const second = h.view({ part: "pilot-chat", host: "a" });
  after = conversation("a", [pilot, said("human", "t2", "Bonjour")]);
  h.act(second, () => second.recheckPilot(h.cx));
  await flush();
  render(h, first);
  assert.equal(first.inputs.pilot.value(), "");
  h.act(first, () => first.sendToPilot(first.inputs.pilot.value(), h.cx));
  await flush();
  assert.equal(h.writes().length, 1);
});

test("relecture 8 (4): a reading cut before the marker, or blocked without history, never says the message is missing", async () => {
  for (const after of [conversation("a", [], { truncated: true }), conversation("a", [], { session: "blocked", accepts: false })]) {
    const h = harness();
    const pilot = said("pilot", "t1", "Je suis le Pilote.");
    let readings = 0;
    h.state.engine = (action) => action === "pilot.send" ? unknownOutcome : (readings++ === 0 ? conversation("a", [pilot]) : after);
    const chat = h.view({ part: "pilot-chat", host: "a" });
    chat.inputs.pilot.set_value("Bonjour");
    h.act(chat, () => chat.sendToPilot("Bonjour", h.cx));
    await flush();
    assert.doesNotMatch(notice(h, chat), /pas arrivé/);
    h.act(chat, () => chat.sendToPilot(chat.inputs.pilot.value(), h.cx));
    await flush();
    assert.equal(h.writes().length, 1);
    assert.equal(phaseOf(h), "unsettled");
  }
});

test("relecture 8 (5): a late answer of an expired attempt never frees the entry of a newer one", async () => {
  const h = harness();
  const time = clock();
  try {
    const pilot = said("pilot", "t1", "Je suis le Pilote.");
    const first = deferred();
    const second = deferred();
    let sends = 0;
    h.state.engine = (action) => action === "pilot.messages" ? conversation("a", [pilot]) : (++sends === 1 ? first.promise : sends === 2 ? second.promise : { data: null });
    const chat = h.view({ part: "pilot-chat", host: "a" });
    chat.inputs.pilot.set_value("Bonjour");
    h.act(chat, () => chat.sendToPilot("Bonjour", h.cx));
    await flush();
    time.advance(10 * 60_000);
    await h.click(chat, "pilot-recheck"); // the first send read: not there, still unknown
    assert.equal(h.writes().length, 1);
    await h.click(chat, "abandon-message"); // the operator checked the terminal
    h.act(chat, () => chat.sendToPilot(chat.inputs.pilot.value(), h.cx)); // the second
    await flush();
    assert.equal(h.writes().length, 2);
    first.resolve({ data: null }); // the first attempt's answer, late
    await flush();
    h.act(chat, () => chat.sendToPilot(chat.inputs.pilot.value() || "Bonjour", h.cx));
    await flush();
    assert.equal(h.writes().length, 2);
    second.resolve({ data: null });
    await flush();
  } finally { time.restore(); }
});

test("relecture 8 (7a): closing and reopening « + » never gives back an opening whose result is unknown", async () => {
  const h = harness();
  h.state.engine = (action) => action === "missions.create" ? unknownOutcome : failed;
  const first = h.view({ part: "pilot-menu", overlay: "o1" });
  h.act(first, () => first.handToPilot("T-1", "a", h.cx));
  await flush();
  const again = h.view({ part: "pilot-menu", overlay: "o2" });
  h.act(again, () => again.handToPilot("T-1", "a", h.cx));
  await flush();
  assert.equal(h.calls.filter((call) => call.action === "missions.create").length, 1);
});

test("relecture 8 (7b): closing and reopening « + » never gives back a deposit whose result is unknown", async () => {
  const h = harness();
  h.state.engine = (action) => action === "briefs.push" ? unknownOutcome : failed;
  const first = h.view({ part: "pilot-menu" });
  await h.act(first, () => first.depositBrief("/x/maquettes", undefined, "a", h.cx));
  await flush();
  const again = h.view({ part: "pilot-menu" });
  await h.act(again, () => again.depositBrief("/x/maquettes", undefined, "a", h.cx));
  await flush();
  assert.equal(h.calls.filter((call) => call.action === "briefs.push").length, 1);
});

test("relecture 8 (8): a todo ticket without mission stage after an unknown opening is never said « not opened »; only a distinct gesture gives the action back", async () => {
  const h = harness();
  h.state.engine = (action) => action === "missions.create" ? unknownOutcome : { data: { key: "T-1", host: "a", title: "Corriger", status: "todo", description: "" } };
  const menu = h.view({ part: "pilot-menu", overlay: "o1" });
  h.store.set("console.state", { pilotHost: "a" });
  h.act(menu, () => menu.handToPilot("T-1", "a", h.cx));
  await flush();
  const said = h.act(menu, () => menu.menuNotice?.() ?? menu.requestError) as string;
  assert.doesNotMatch(said, /n’a pas été ouvert|réessayer/);
  assert.match(said, /conversation/);
  h.act(menu, () => menu.handToPilot("T-1", "a", h.cx));
  await flush();
  assert.equal(h.calls.filter((call) => call.action === "missions.create").length, 1);
  await h.click(menu, "abandon-opening");
  h.act(menu, () => menu.handToPilot("T-1", "a", h.cx));
  await flush();
  assert.equal(h.calls.filter((call) => call.action === "missions.create").length, 2);
});

test("relecture 8 (9a): a reading at the click that finds Pilot blocked turns the arrow off", async () => {
  const h = harness();
  h.state.engine = () => conversation("a", []);
  const chat = h.view({ part: "pilot-chat", host: "a" });
  h.act(chat, () => chat.readPilot(h.cx));
  await flush();
  assert.equal(chat.pilotTalk?.accepts, true);
  h.state.engine = () => conversation("a", [], { session: "blocked", accepts: false });
  chat.inputs.pilot.set_value("Bonjour");
  h.act(chat, () => chat.sendToPilot("Bonjour", h.cx));
  await flush();
  assert.equal(h.writes().length, 0);
  assert.equal(chat.pilotTalk?.accepts, false);
});

test("relecture 8 (9b): a refusal pilot_session_blocked during a poll in flight: the older poll never gives the arrow back", async () => {
  const h = harness();
  const old = deferred();
  let readings = 0;
  h.state.engine = (action) => {
    if (action === "pilot.send") return { error: { code: "pilot_session_blocked", message: REFUSALS.pilot_session_blocked } };
    const n = ++readings;
    return n === 1 ? old.promise : n === 2 ? conversation("a", []) : conversation("a", [], { session: "blocked", accepts: false });
  };
  const chat = h.view({ part: "pilot-chat", host: "a" });
  h.act(chat, () => chat.readPilot(h.cx)); // the poll, on its way
  await flush();
  chat.inputs.pilot.set_value("Bonjour");
  h.act(chat, () => chat.sendToPilot("Bonjour", h.cx));
  await flush();
  old.resolve(conversation("a", [])); // accepts: true, read before the refusal
  await flush();
  assert.equal(chat.pilotTalk?.accepts, false);
  assert.equal(L().promptAction({ text: "Bonjour", phase: phaseOf(h), accepts: chat.pilotTalk?.accepts, rechecking: false }), "off");
});

test("relecture 8 (10): an older reading's success never erases a newer pilot_session_unverified", async () => {
  const h = harness();
  const slow = deferred();
  let readings = 0;
  const unverified = { error: { code: "pilot_session_unverified", message: "Forge n’a pas pu vérifier la conversation du Pilote." } };
  h.state.engine = () => (++readings === 1 ? slow.promise : unverified);
  const one = h.view({ part: "pilot-chat", host: "a" });
  const two = h.view({ part: "pilot-chat", host: "a" });
  h.act(one, () => one.readPilot(h.cx));
  await flush();
  h.act(two, () => two.readPilot(h.cx));
  await flush();
  slow.resolve(conversation("a", []));
  await flush();
  const composer = h.view({ part: "pilot-composer", host: "a" });
  assert.match(h.act(composer, () => composer.composerNote()) as string, /ne peut pas être vérifiée/);
});

test("relecture 8 (11): a message read again without it stays unknown; once a reading shows it, the notice and the text go", async () => {
  const h = harness();
  const pilot = said("pilot", "t1", "Je suis le Pilote.");
  let readings = 0;
  h.state.engine = (action) => action === "pilot.send" ? unknownOutcome : (++readings <= 2 ? conversation("a", [pilot]) : conversation("a", [pilot, said("human", "t2", "Bonjour")]));
  const chat = h.view({ part: "pilot-chat", host: "a" });
  chat.inputs.pilot.set_value("Bonjour");
  h.act(chat, () => chat.sendToPilot("Bonjour", h.cx));
  await flush();
  assert.doesNotMatch(notice(h, chat), /pas arrivé/);
  assert.equal(phaseOf(h), "unsettled");
  h.act(chat, () => chat.readPilot(h.cx));
  await flush();
  render(h, chat);
  assert.equal(phaseOf(h), "free");
  assert.doesNotMatch(notice(h, chat), /confirmé/);
  assert.equal(chat.inputs.pilot.value(), "");
});

test("relecture 8 (12): the late reading of T-1's opening never writes on T-2's page", async () => {
  const h = harness();
  const page = h.view({ part: "page" });
  page.page = "request";
  page.requested = "T-1";
  page.requestedHost = "a";
  page.issue = { key: "T-1", host: "a", title: "Corriger", status: "todo", description: "" };
  const show = deferred();
  h.state.engine = (action, payload) => action === "missions.create" ? unknownOutcome
    : action === "issues.show" ? (payload.key === "T-1" ? show.promise : { data: { key: "T-2", host: "a", title: "Autre", status: "todo", description: "" } })
    : failed;
  h.act(page, () => page.validate(h.cx));
  await flush();
  h.act(page, () => page.open("T-2", h.cx, "a"));
  await flush();
  show.resolve({ data: { key: "T-1", host: "a", title: "Corriger", status: "todo", description: "" } });
  await flush();
  assert.equal(page.requestError, "");
  assert.equal(h.act(page, () => page.pageNotice?.() ?? "") as string, "");
});

// ---- relecture 9: what happens after a target is taken, through the views as they are drawn -----------------------

const ask4: Request = { id: "4", from: "dev", ticketId: "2", text: "Quel jour ?", context: "", choices: [] };
const subtask2 = { id: "2", key: "FG-729.2", title: "Agenda", status: "in-dev", kind: "implementation", after: [], covers: [], change: "", how: "", minutes: 0, sensitive: false };
const developMission = (requests: Request[]) => ({ issueKey: "FG-729", host: "a", title: "Agenda", stage: "develop", questions: [], details: [] as string[],
  plan: { tickets: [subtask2], launched: true }, development: { tickets: [], requests } });
const issue729 = { key: "FG-729", host: "a", title: "Agenda", status: "dev", description: "", missionStage: "develop" };

/** The page of FG-729 on host a, in development. */
function developing(h: ReturnType<typeof harness>, requests: Request[] = [ask4]) {
  const page = h.view({ part: "page" });
  page.page = "request";
  page.requested = "FG-729";
  page.requestedHost = "a";
  page.opens = 1; // opened, as from the list
  page.issue = issue729;
  page.detail = developMission(requests);
  return page;
}

test("relecture 8 (6), relecture 9 (B4): « mardi » sent, « jeudi » recorded: « mardi » stays in reach on the board and through « Vos réponses »", async () => {
  const h = harness();
  const page = developing(h);
  const answered = developMission([{ ...ask4, answer: "jeudi" }]);
  h.state.engine = (action) => action === "requests.answer" || action === "missions.show" ? { data: answered } : action.endsWith(".list") ? { data: [] } : failed;
  page.inputs.reply.set_value("mardi");
  h.draw(page); // the prompt binds the draft to request 4
  await h.click(page, "send");
  assert.equal(page.inputs.reply.value(), "mardi");
  assert.match(h.act(page, () => page.pageNotice()) as string, /autre réponse/);
  // The board (the request is closed): « mardi » is drawn, with its notice.
  assert.match(textIn(h.draw(page)), /mardi/);
  // « Vos réponses »: reading the exchange again never erases the draft the ledger keeps.
  await h.click(page, "answered-4");
  assert.equal(page.inputs.reply.value(), "mardi");
  const tree = h.draw(page);
  assert.match(textIn(tree), /mardi/);
  // Another answer recorded frees nothing alone (relecture 10, decision 5): the entry stays until the operator's gesture,
  // then the draft can be thrown away.
  assert.equal(L().writeState(ledgerOf(h), key("a", "answer", "FG-729#request:4"), Date.now()), "unsettled");
  assert.equal(find(tree, "drop-draft")?.click ?? find(tree, "answer-hold-drop-0")?.click, undefined);
  await h.click(page, "abandon-answer");
  const after = h.draw(page);
  assert.match(textIn(after), /mardi/);
  assert.ok(find(after, "drop-draft")?.click ?? find(after, "answer-hold-drop-0")?.click);
  assert.equal(h.calls.filter((call) => call.action === "requests.answer").length, 1);
});

test("relecture 9 (B4): an unknown answer survives leaving and reopening its ticket; once its request leaves the ticket it stays drawn, with Relire and the gesture", async () => {
  const h = harness();
  const page = developing(h);
  let mission = developMission([ask4]);
  h.state.engine = (action) => action === "requests.answer" ? unknownOutcome : action === "missions.show" ? { data: mission }
    : action === "issues.show" ? { data: issue729 } : action.endsWith(".list") ? { data: [] } : failed;
  const k = key("a", "answer", "FG-729#request:4");
  page.inputs.reply.set_value("mardi");
  h.draw(page);
  await h.click(page, "send");
  assert.equal(L().writeState(ledgerOf(h), k, Date.now()), "unsettled"); // read again, still open: unknown, never « not recorded »
  // Leave FG-729, come back: the field finds « mardi ».
  h.act(page, () => page.open("T-2", h.cx, "a"));
  await flush();
  h.act(page, () => page.open("FG-729", h.cx, "a"));
  await flush();
  h.draw(page);
  assert.equal(page.inputs.reply.value(), "mardi");
  // The request leaves the ticket: « mardi » stays drawn, with Relire and the operator's gesture.
  mission = developMission([]);
  await h.click(page, "recheck-answer-4");
  const tree = h.draw(page);
  assert.match(textIn(tree), /mardi/);
  assert.match(textIn(tree), /n’est plus dans le ticket/);
  assert.ok(find(tree, "recheck-answer-4")?.click);
  await h.click(page, "abandon-answer");
  assert.equal(L().writeState(ledgerOf(h), k, Date.now()), "free");
  assert.equal(page.inputs.reply.value(), "mardi");
  assert.equal(h.calls.filter((call) => call.action === "requests.answer").length, 1);
});

test("relecture 9 (B1): the reading at the click, overtaken by a newer reading that says blocked, never sends", async () => {
  const h = harness();
  const atClick = deferred();
  let readings = 0;
  h.state.engine = (action) => {
    if (action === "pilot.send") return { data: null };
    readings++;
    return readings === 1 ? conversation("a", []) : readings === 2 ? atClick.promise : conversation("a", [], { session: "blocked", accepts: false });
  };
  const chat = h.view({ part: "pilot-chat", host: "a" });
  h.act(chat, () => chat.readPilot(h.cx));
  await flush();
  h.type(chat, "pilot", "Bonjour");
  await h.click(chat, "pilot-send"); // its reading waits
  h.act(chat, () => chat.readPilot(h.cx)); // the poll: blocked, applied first
  await flush();
  atClick.resolve(conversation("a", [])); // accepts: true, but older than the reading applied
  await flush();
  assert.equal(h.writes().length, 0);
  assert.equal(chat.inputs.pilot.value(), "Bonjour");
  assert.equal(find(h.draw(chat), "pilot-send")?.click, undefined);
});

test("relecture 9 (B1): without an alias, an older poll of A never turns the arrow back on after the reading at the click found A blocked", async () => {
  const h = harness();
  const poll = deferred();
  let readings = 0;
  h.state.engine = (action) => {
    if (action === "pilot.send") return { data: null };
    readings++;
    return readings === 1 ? conversation("a", []) : readings === 2 ? poll.promise : conversation("a", [], { session: "blocked", accepts: false });
  };
  const chat = h.view({ part: "pilot-chat", host: "" });
  h.act(chat, () => chat.readPilot(h.cx));
  await flush();
  h.act(chat, () => chat.readPilot(h.cx)); // a poll without alias, on its way
  await flush();
  h.type(chat, "pilot", "Bonjour");
  await h.click(chat, "pilot-send"); // the reading at the click asks for A explicitly: blocked
  poll.resolve(conversation("a", [])); // the older poll, of the same host A
  await flush();
  assert.equal(chat.pilotTalk?.accepts, false);
  assert.equal(find(h.draw(chat), "pilot-send")?.click, undefined);
  assert.equal(h.writes().length, 0);
});

test("relecture 9 (B1): before any reading, the arrow is off", () => {
  const h = harness();
  h.state.engine = () => new Promise(() => {});
  const chat = h.view({ part: "pilot-chat", host: "a" });
  chat.inputs.pilot.set_value("Bonjour");
  assert.equal(find(h.draw(chat), "pilot-send")?.click, undefined);
  assert.equal(L().promptAction({ text: "Bonjour", phase: "free", accepts: undefined, rechecking: false }), "off");
});

test("relecture 9 (B2): a failed reading in between never lets a message already shown go a second time", async () => {
  const h = harness();
  const pilot = said("pilot", "t1", "Je suis le Pilote.");
  const shown = conversation("a", [pilot, said("human", "t2", "OK")]);
  // Before the send, then read again whole without it, then a failed reading at the next click, then the bubble.
  const readings: unknown[] = [conversation("a", [pilot]), conversation("a", [pilot]), failed, shown];
  h.state.engine = (action) => action === "pilot.send" ? unknownOutcome : readings.shift() ?? shown;
  const chat = h.view({ part: "pilot-chat", host: "a" });
  chat.inputs.pilot.set_value("OK");
  h.act(chat, () => chat.sendToPilot("OK", h.cx));
  await flush();
  assert.doesNotMatch(notice(h, chat), /pas arrivé/);
  h.act(chat, () => chat.sendToPilot(chat.inputs.pilot.value(), h.cx)); // the prompt's button: a reading only, which fails
  await flush();
  h.act(chat, () => chat.readPilot(h.cx)); // the poll shows « OK »
  await flush();
  render(h, chat);
  h.act(chat, () => chat.sendToPilot(chat.inputs.pilot.value(), h.cx)); // whatever the field holds now
  await flush();
  assert.equal(h.writes().length, 1);
  assert.equal(chat.inputs.pilot.value(), "");
});

test("relecture 9 (B2): `session: \"none\"` after a first message is never « not arrived »", async () => {
  const h = harness();
  let readings = 0;
  h.state.engine = (action) => action === "pilot.send" ? unknownOutcome : (++readings === 1 ? conversation("a", []) : conversation("a", [], { session: "none", accepts: false }));
  const chat = h.view({ part: "pilot-chat", host: "a" });
  chat.inputs.pilot.set_value("Bonjour");
  h.act(chat, () => chat.sendToPilot("Bonjour", h.cx));
  await flush();
  assert.doesNotMatch(notice(h, chat), /pas arrivé/);
  assert.equal(phaseOf(h), "unsettled");
  assert.equal(chat.inputs.pilot.value(), "Bonjour");
});

test("relecture 9 (B3): once the menu saw the ticket opened, an older reading of the page never brings Valider back", async () => {
  const h = harness();
  const page = h.view({ part: "page" });
  page.page = "request";
  page.requested = "T-1";
  page.requestedHost = "a";
  const todo = { key: "T-1", host: "a", title: "Corriger", status: "todo", description: "" };
  page.issue = todo;
  const slow = deferred();
  let shows = 0;
  h.state.engine = (action) => action === "missions.create" ? unknownOutcome
    : action === "issues.show" ? (++shows === 1 ? slow.promise : { data: { ...todo, missionStage: "prepare" } }) : failed;
  await h.click(page, "validate");
  const menu = h.view({ part: "pilot-menu", overlay: "o1" });
  h.store.set("console.state", { pilotHost: "a" });
  await h.click(menu, "pilot-menu-recheck-opening"); // the menu reads the ticket opened
  slow.resolve({ data: todo }); // the page's first reading, older, answers last
  await flush();
  const tree = h.draw(page);
  assert.doesNotMatch(textIn(tree), /Valider la demande/);
  const button = find(tree, "validate");
  if (button?.click) h.act(page, () => button.click!({}, h.cx));
  h.act(page, () => page.validate(h.cx));
  await flush();
  assert.equal(h.calls.filter((call) => call.action === "missions.create").length, 1);
});

test("relecture 9 (B5): a readable list never frees an unknown deposit: closing and reopening « + » offers no second one", async () => {
  const h = harness();
  h.store.set("console.state", { pilotHost: "a" });
  h.state.engine = (action) => action === "briefs.push" ? unknownOutcome : { data: { host: "a", set: "maquettes", files: [{ path: "a.md", bytes: 3, text: true }] } };
  const first = h.view({ part: "pilot-menu" });
  await h.act(first, () => first.depositBrief("/x/maquettes", undefined, "a", h.cx));
  await flush();
  assert.match(textIn(h.draw(first)), /a\.md/); // the set as it is today, for the operator to judge
  const again = h.view({ part: "pilot-menu" });
  assert.equal(find(h.draw(again), "pilot-menu-brief")?.click, undefined);
  await h.act(again, () => again.depositBrief("/x/maquettes", undefined, "a", h.cx));
  await flush();
  assert.equal(h.calls.filter((call) => call.action === "briefs.push").length, 1);
});

test("relecture 9 (B6): the request page and the fallback composer draw Relire and the gesture, both clickable while the entry exists", async () => {
  const h = harness();
  const page = h.view({ part: "page" });
  page.page = "request";
  page.requested = "T-1";
  page.requestedHost = "a";
  page.issue = { key: "T-1", host: "a", title: "Corriger", status: "todo", description: "" };
  h.state.engine = (action) => action === "missions.create" ? unknownOutcome : failed;
  await h.click(page, "validate");
  const opening = key("a", "opening", "T-1");
  assert.equal(L().writeState(ledgerOf(h), opening, Date.now()), "unsettled");
  const reads = () => h.calls.filter((call) => call.action === "issues.show").length;
  const before = reads();
  await h.click(page, "recheck-opening");
  assert.equal(reads(), before + 1);
  await h.click(page, "abandon-opening");
  assert.equal(L().writeState(ledgerOf(h), opening, Date.now()), "free");
  // The fallback composer (the conversation does not read): the same two ways out.
  h.store.set("console.pilotFallback", { a: true });
  h.store.set("console.pilotConversations", { a: C1 }); // the conversation read before the fallback
  const claimed = L().claimWrite(ledgerOf(h), { host: "a", kind: "message", object: PILOT }, { text: "Bonjour" }, Date.now());
  h.store.set("console.writes", L().patchWrite(claimed.ledger, key("a", "message", PILOT), claimed.attempt, { phase: "unknown", since: Date.now(), marker: null }));
  const composer = h.view({ part: "pilot-composer", host: "a" });
  assert.ok(find(h.draw(composer), "pilot-recheck-link")?.click);
  await h.click(composer, "abandon-message");
  assert.equal(phaseOf(h), "free");
});

test("relecture 9 (à corriger 1): Relire le jeu in B reads B's set only; after the gesture B offers a deposit; a notice reaches the copy on screen", async () => {
  const h = harness();
  h.state.engine = (action) => action === "briefs.push" ? unknownOutcome : failed;
  const menu = h.view({ part: "pilot-menu" });
  await h.act(menu, () => menu.depositBrief("/x/plans", undefined, "a", h.cx));
  await h.act(menu, () => menu.depositBrief("/x/notes", undefined, "b", h.cx));
  await flush();
  const from = h.calls.length;
  h.state.engine = (action, payload) => action === "briefs.list" ? { data: { host: payload.host, set: payload.set, files: [{ path: `${payload.host}.md`, bytes: 1, text: true }] } } : failed;
  h.store.set("console.state", { pilotHost: "b" });
  await h.click(menu, "pilot-menu-recheck-brief");
  assert.deepEqual(h.calls.slice(from).map((call) => call.payload.host), ["b"]);
  assert.doesNotMatch(textIn(h.draw(menu)), /a\.md/);
  await h.click(menu, "abandon-brief");
  assert.ok(find(h.draw(menu), "pilot-menu-brief")?.click); // offered again in this copy at once
  // A deposit whose notice to Pilot forge could not confirm, answered after the menu was opened again.
  const push = deferred();
  h.state.engine = (action) => action === "briefs.push" ? push.promise : failed;
  const old = h.view({ part: "pilot-menu" });
  const pushed = h.act(old, () => old.depositBrief("/x/notes", undefined, "b", h.cx)) as Promise<void>;
  await flush();
  const shown = h.view({ part: "pilot-menu" });
  push.resolve({ data: { host: "b", set: "notes", pilotNotified: false } });
  await pushed;
  await flush();
  assert.match(textIn(h.draw(shown)), /Prévenez le Pilote/);
  await h.click(shown, "pilot-menu-notice-done-0");
  assert.doesNotMatch(textIn(h.draw(shown)), /Prévenez le Pilote/);
});

test("relecture 9 (à corriger 2): « Oui » confirmed for request 1 never empties « Oui » typed for request 2; a message arriving on A never empties a draft for B", async () => {
  const h = harness();
  const ask1 = { ...ask4, id: "1" };
  const ask2 = { ...ask4, id: "2" };
  const one = developing(h, [ask1, ask2]);
  const two = developing(h, [ask1, ask2]);
  two.inputs.reply.set_value("Oui");
  two.drafts.reply = { ticket: ticketId("a", "FG-729"), kind: "request", id: "2" };
  h.state.engine = (action) => action === "requests.answer" ? { data: developMission([{ ...ask1, answer: "Oui" }, ask2]) } : action.endsWith(".list") ? { data: [] } : failed;
  one.inputs.reply.set_value("Oui");
  h.draw(one);
  await h.click(one, "send");
  assert.equal(one.inputs.reply.value(), ""); // its own field, bound to request 1
  render(h, two);
  assert.equal(two.inputs.reply.value(), "Oui");
  // Pilot: a copy without alias holds « Oui » typed under B; A's conversation shows A's « Oui » arriving.
  let readings = 0;
  h.state.engine = (action, payload) => action === "pilot.send" ? unknownOutcome
    : payload.host === "a" ? (++readings <= 2 ? conversation("a", []) : conversation("a", [said("human", "t1", "Oui")])) : conversation("b", []);
  const chatA = h.view({ part: "pilot-chat", host: "a" });
  chatA.inputs.pilot.set_value("Oui");
  h.act(chatA, () => chatA.sendToPilot("Oui", h.cx));
  await flush();
  const hostless = h.view({ part: "pilot-chat", host: "" });
  h.act(hostless, () => hostless.readPilot(h.cx)); // B shown
  await flush();
  hostless.inputs.pilot.set_value("Oui");
  render(h, hostless); // bound to B
  h.state.engine = (action) => action === "pilot.messages" ? conversation("a", [said("human", "t1", "Oui")]) : failed; // A is now the only host
  h.act(hostless, () => hostless.readPilot(h.cx));
  await flush();
  render(h, chatA);
  render(h, hostless);
  assert.equal(phaseOf(h, "a"), "free");
  assert.equal(chatA.inputs.pilot.value(), "");
  assert.equal(hostless.inputs.pilot.value(), "Oui");
});

test("relecture 9 (à corriger 3): a late unknown of an older deposit never reads nor frees a newer one; a stale abandon button leaves it alone", async () => {
  const h = harness();
  const time = clock();
  try {
    h.store.set("console.state", { pilotHost: "a" });
    const first = deferred();
    const second = deferred();
    let pushes = 0;
    h.state.engine = (action) => action === "briefs.push" ? (++pushes === 1 ? first.promise : pushes === 2 ? second.promise : unknownOutcome)
      : { data: { host: "a", set: "maquettes", files: [] } };
    const menu = h.view({ part: "pilot-menu" });
    h.act(menu, () => menu.depositBrief("/x/maquettes", undefined, "a", h.cx));
    await flush();
    time.advance(10 * 60_000); // its copy never heard back: unknown
    const stale = find(h.draw(menu), "abandon-brief"); // drawn for the first attempt
    await h.click(menu, "abandon-brief");
    h.act(menu, () => menu.depositBrief("/x/maquettes", undefined, "a", h.cx));
    await flush();
    assert.equal(pushes, 2);
    first.resolve(unknownOutcome); // the first attempt's answer, late
    await flush();
    h.act(menu, () => menu.depositBrief("/x/maquettes", undefined, "a", h.cx));
    await flush();
    assert.equal(pushes, 2); // the second still holds the set
    time.advance(10 * 60_000); // the second unknown in turn
    h.act(menu, () => stale!.click!({}, h.cx)); // the old button, on a stale rendering
    assert.equal(L().writeState(ledgerOf(h), key("a", "brief", "maquettes"), Date.now()), "unsettled");
    second.resolve({ data: { host: "a", set: "maquettes" } });
    await flush();
  } finally { time.restore(); }
});

test("relecture 9 (suivi): validating « mardi » then reading « jeudi » is not a success; a reply taken up in « answer » leaves it once confirmed", async () => {
  const h = harness();
  const q = { id: "q1", text: "Quel jour ?", context: "", proposals: ["mardi"], replies: [] as string[] };
  const mission = (question: Record<string, unknown>) => ({ issueKey: "FG-729", host: "a", title: "Agenda", stage: "prepare", questions: [question] });
  const page = h.view({ part: "page" });
  page.page = "request";
  page.requested = "FG-729";
  page.requestedHost = "a";
  page.opens = 1;
  page.issue = issue729;
  page.detail = mission(q);
  h.state.engine = (action) => action === "questions.validate" ? unknownOutcome : action === "missions.show" ? { data: mission({ ...q, answer: "jeudi" }) } : action.endsWith(".list") ? { data: [] } : failed;
  await h.click(page, "validate");
  assert.equal(ledgerOf(h).arrived[key("a", "answer", "FG-729#question:q1")], undefined);
  assert.match(h.act(page, () => page.pageNotice()) as string, /autre réponse/);
  // questions.reply: a copy that took the text up in « answer » empties it once the reply is recorded.
  const h2 = harness();
  const reading = deferred();
  h2.state.engine = (action) => action === "questions.reply" ? unknownOutcome : action === "missions.show" ? reading.promise : action.endsWith(".list") ? { data: [] } : failed;
  const copy = () => {
    const one = h2.view({ part: "page" });
    one.page = "request";
    one.requested = "FG-729";
    one.requestedHost = "a";
    one.opens = 1;
    one.issue = issue729;
    one.detail = mission(q);
    return one;
  };
  const other = copy();
  const sender = copy();
  sender.inputs.answer.set_value("Plutôt jeudi");
  const to = { ticket: ticketId("a", "FG-729"), kind: "question", id: "q1" };
  h2.act(sender, () => sender.send("questions.reply", { issueKey: "FG-729", host: "a", questionId: "q1", text: "Plutôt jeudi" }, h2.cx, "answer", to));
  await flush();
  render(h2, other);
  assert.equal(other.inputs.answer.value(), "Plutôt jeudi"); // taken up, bound to q1
  reading.resolve({ data: mission({ ...q, replies: ["Plutôt jeudi"] }) });
  await flush();
  render(h2, other);
  assert.equal(other.inputs.answer.value(), "");
});

// ---- relecture 10: the operator's short journeys, each replayed through the rendering ------------------------------

const menuOf = (h: ReturnType<typeof harness>, host = "a") => {
  h.store.set("console.state", { pilotHost: host, pilotIssues: [{ key: "T-1", title: "Un", missionStage: "prepare" }, { key: "T-2", title: "Deux" }] });
  return h.view({ part: "pilot-menu", overlay: "o1" });
};
const opened2 = { data: { issueKey: "T-2", host: "a", title: "Deux", stage: "prepare" } };

test("relecture 10 (a1): a message typed in T-1's conversation never goes to the new conversation started on T-2 while its reading is on its way", async () => {
  const h = harness();
  const atClick = deferred();
  let readings = 0;
  h.state.engine = (action) => action === "pilot.messages" ? (++readings === 1 ? conversation("a", [said("pilot", "t1", "Sur T-1.")]) : readings === 2 ? atClick.promise : conversation("a", [], { conversation: C2 }))
    : action === "missions.create" ? opened2 : { data: null };
  const chat = h.view({ part: "pilot-chat", host: "a" });
  h.act(chat, () => chat.readPilot(h.cx));
  await flush();
  h.type(chat, "pilot", "Pour T-1"); // 1: typed under T-1's conversation
  h.draw(chat);
  await h.click(chat, "pilot-send"); // 2: its reading waits
  const menu = menuOf(h);
  await h.click(menu, "pilot-fresh-T-2"); // 3, 4: « + », a new conversation on T-2
  await h.click(menu, "pilot-fresh-yes-T-2"); // 5: confirmed
  atClick.resolve(conversation("a", [], { conversation: C2 })); // the new conversation, which accepts
  await flush();
  assert.equal(h.writes().length, 0);
  assert.equal(chat.inputs.pilot.value(), "Pour T-1"); // kept, never sent
  const tree = h.draw(chat);
  assert.equal(find(tree, "pilot-send")?.click, undefined); // not for the new conversation without the operator's decision
  assert.ok(find(tree, "pilot-rebind")?.click);
});

test("relecture 10 (a1): a text refused in T-1's conversation is never proposed as a message of T-2's new conversation; the operator sees it and decides", async () => {
  const h = harness();
  let renamed = false; // forge names the new conversation once it is opened
  h.state.engine = (action) => action === "pilot.messages" ? conversation("a", [], renamed ? { conversation: C2 } : {})
    : action === "pilot.send" ? { error: { code: "pilot_message_markup", message: "Écrivez x < y avec des espaces." } }
    : action === "missions.create" ? (renamed = true, opened2) : failed;
  const chat = h.view({ part: "pilot-chat", host: "a" });
  h.act(chat, () => chat.readPilot(h.cx));
  await flush();
  h.type(chat, "pilot", "si a<b");
  h.draw(chat);
  await h.click(chat, "pilot-send"); // refused: back in the field, with forge's reason
  const menu = menuOf(h);
  await h.click(menu, "pilot-fresh-T-2");
  await h.click(menu, "pilot-fresh-yes-T-2");
  const fresh = h.view({ part: "pilot-chat", host: "a" }); // the layout draws a new copy for the new conversation
  h.act(fresh, () => fresh.readPilot(h.cx));
  await flush();
  assert.equal(fresh.inputs.pilot.value(), ""); // not proposed as a message of the new conversation
  let tree = h.draw(fresh);
  assert.match(textIn(tree), /si a<b/); // but in sight, said to belong to the previous conversation
  assert.match(textIn(tree), /CONVERSATION PRÉCÉDENTE/);
  assert.equal(find(tree, "pilot-send")?.click, undefined);
  await h.click(fresh, "pilot-old-take-0"); // the operator's decision
  assert.equal(fresh.inputs.pilot.value(), "si a<b");
  assert.equal(h.writes().length, 1);
  // The copy still showing the old field: its text waits for the same decision.
  tree = h.draw(chat);
  assert.equal(find(tree, "pilot-send")?.click, undefined);
});

test("relecture 10 (a3): an acknowledgement the engine lost (no output) is an unknown result: never a second pilot.send, even once the poll shows the first", async () => {
  const h = harness();
  const pilot = said("pilot", "t1", "Bonjour.");
  const shown = conversation("a", [pilot, said("human", "t2", "OK")]);
  const readings: unknown[] = [conversation("a", [pilot]), conversation("a", [pilot]), conversation("a", [pilot])];
  h.state.engine = (action) => action === "pilot.send" ? undefined : readings.shift() ?? shown; // pilot.send delivers, prints nothing
  const chat = h.view({ part: "pilot-chat", host: "a" });
  h.act(chat, () => chat.readPilot(h.cx));
  await flush();
  h.type(chat, "pilot", "OK"); // 1
  h.draw(chat);
  await h.click(chat, "pilot-send"); // 2
  assert.equal(phaseOf(h), "unsettled"); // neither sent nor refused
  assert.equal(find(h.draw(chat), "pilot-send")?.click, undefined); // Relire in place of the arrow
  h.act(chat, () => chat.readPilot(h.cx)); // the poll shows the first « OK »
  await flush();
  render(h, chat);
  const button = find(h.draw(chat), "pilot-send"); // 3: whatever the prompt offers now
  if (button?.click) h.act(chat, () => button.click!({}, h.cx));
  h.act(chat, () => chat.sendToPilot(chat.inputs.pilot.value(), h.cx));
  await flush();
  assert.equal(h.writes().length, 1);
});

test("relecture 10 (a3): every write whose reply cannot be read is unknown, never refused; a read keeps its error", async () => {
  const h = harness();
  const page = developing(h);
  h.state.engine = (action) => action === "requests.answer" ? undefined : action === "missions.show" ? new Promise(() => {}) : action.endsWith(".list") ? { data: [] } : failed;
  page.inputs.reply.set_value("mardi");
  h.draw(page);
  await h.click(page, "send");
  assert.equal(L().writeState(ledgerOf(h), key("a", "answer", "FG-729#request:4"), Date.now()), "unsettled");
  assert.equal(page.inputs.reply.value(), "mardi");
  // A deposit and an opening whose process prints garbage: unknown too.
  h.state.engine = (action) => action === "briefs.push" || action === "missions.create" ? ("not json" as unknown) : failed;
  h.store.set("console.state", { pilotHost: "a" });
  const menu = h.view({ part: "pilot-menu" });
  await h.act(menu, () => menu.depositBrief("/x/plans", undefined, "a", h.cx));
  h.act(menu, () => menu.handToPilot("T-9", "a", h.cx));
  await flush();
  assert.equal(L().writeState(ledgerOf(h), key("a", "brief", "plans"), Date.now()), "unsettled");
  assert.equal(L().writeState(ledgerOf(h), key("a", "opening", "T-9"), Date.now()), "unsettled");
});

test("relecture 10 (b1): moving to another request keeps the text typed for the first; request 5 can be answered meanwhile", async () => {
  const h = harness();
  const ask5: Request = { ...ask4, id: "5", text: "Quelle heure ?" };
  const page = developing(h, [ask4, ask5]);
  h.state.engine = (action) => action.endsWith(".list") ? { data: [] } : new Promise(() => {});
  page.inputs.reply.set_value("mardi"); // 1: typed for request 4
  h.draw(page);
  await h.click(page, "request-5"); // 2
  let tree = h.draw(page);
  assert.equal(page.inputs.reply.value(), ""); // 5's own field, open
  assert.ok(find(tree, "send"));
  assert.match(textIn(tree), /mardi/); // 4's draft in reach
  await h.click(page, "request-4");
  tree = h.draw(page);
  assert.equal(page.inputs.reply.value(), "mardi");
  assert.equal(h.calls.filter((call) => call.action === "requests.answer").length, 0);
});

test("relecture 10 (b1): a poll that shows request 4 answered elsewhere, then validating 5's recommendation, never erases what was typed for 4", async () => {
  const h = harness();
  const ask5: Request = { ...ask4, id: "5", text: "Quelle heure ?", choices: ["14 h"] };
  const page = developing(h, [ask4, ask5]);
  const polled = developMission([{ ...ask4, answer: "jeudi" }, ask5]);
  h.state.engine = (action) => action === "missions.show" ? { data: polled }
    : action === "requests.answer" ? { data: developMission([{ ...ask4, answer: "jeudi" }, { ...ask5, answer: "14 h" }]) }
    : action.endsWith(".list") ? { data: [] } : failed;
  page.inputs.reply.set_value("mardi"); // 1: typed for request 4
  h.draw(page);
  h.act(page, () => page.follow(h.cx)); // the poll: 4 answered elsewhere, 5 open
  await flush();
  assert.match(textIn(h.draw(page)), /mardi/);
  await h.click(page, "validate"); // 2: 5's recommendation
  assert.deepEqual(h.calls.filter((call) => call.action === "requests.answer").map((call) => [call.payload.requestId, call.payload.text]), [["5", "14 h"]]);
  const tree = h.draw(page);
  assert.match(textIn(tree), /mardi/); // still in reach
  await h.click(page, "typed-hold-back-0");
  h.draw(page);
  assert.equal(page.inputs.reply.value(), "mardi");
});

test("relecture 10 (b2): the late arrival of A empties only A: B, typed after it, stays, also once the chat is drawn again", async () => {
  const h = harness();
  const pilot = said("pilot", "t1", "Bonjour.");
  const readings: unknown[] = [conversation("a", [pilot]), conversation("a", [pilot]), conversation("a", [pilot]), failed];
  h.state.engine = (action) => action === "pilot.send" ? unknownOutcome : readings.shift() ?? conversation("a", [pilot, said("human", "t2", "A")]);
  const chat = h.view({ part: "pilot-chat", host: "a" });
  h.act(chat, () => chat.readPilot(h.cx));
  await flush();
  h.type(chat, "pilot", "A"); // 1
  h.draw(chat);
  await h.click(chat, "pilot-send"); // 2: unknown
  await h.click(chat, "abandon-message"); // 3: the operator takes it back
  h.type(chat, "pilot", "B"); // 4
  h.draw(chat);
  await h.click(chat, "pilot-send"); // 5: the reading at the click fails, B does not go
  h.act(chat, () => chat.readPilot(h.cx)); // the poll shows A
  await flush();
  render(h, chat);
  assert.equal(chat.inputs.pilot.value(), "B");
  assert.equal(ledgerOf(h).drafts[key("a", "message", PILOT)]?.text, "B");
  const again = h.view({ part: "pilot-chat", host: "a" }); // the chat drawn again
  assert.equal(again.inputs.pilot.value(), "B");
  assert.equal(h.writes().length, 1);
});

test("relecture 10 (migration): a content of console.writes of an unknown form is kept, unknown and visible, never ignored nor read as something else", async () => {
  const h = harness();
  // An item that still names its target: a write whose result is unknown, its text back in the field.
  h.store.set("console.writes", { seq: 4, writes: { x: { host: "a", kind: "message", object: "pilot", text: "Salut", late: true } }, drafts: {}, arrived: {}, reads: {} });
  h.state.engine = () => new Promise(() => {});
  const chat = h.view({ part: "pilot-chat", host: "a" });
  // An earlier version's object names no conversation forge knows: an earlier conversation's, in sight, never in the field.
  assert.equal(L().writeState(ledgerOf(h), key("a", "message", "pilot"), Date.now()), "unsettled");
  assert.equal(chat.inputs.pilot.value(), "");
  assert.match(textIn(h.draw(chat)), /Salut/);
  assert.ok(find(h.draw(chat), "pilot-old-abandon-0")?.click);
  // A whole store of another shape: its texts are shown until the operator drops them.
  const h2 = harness();
  h2.store.set("console.writes", { version: 2, entries: [{ to: "FG-729", text: "mardi" }] });
  h2.state.engine = () => new Promise(() => {});
  const other = h2.view({ part: "pilot-chat", host: "a" });
  assert.match(textIn(h2.draw(other)), /mardi/);
  await h2.click(other, "unplaced-drop-0");
  assert.doesNotMatch(textIn(h2.draw(other)), /mardi/);
});

test("relecture 10 (c): a request the ledger knows answered is never answered again, whatever an older reply shows", async () => {
  const h = harness();
  const one: Request = { ...ask4, choices: ["lundi"] };
  const two: Request = { ...ask4, id: "5", text: "Quelle heure ?", choices: ["14 h"] };
  const page = developing(h, [one, two]);
  h.state.engine = (action, payload) => action === "requests.answer" ? (payload.requestId === "4" ? unknownOutcome : { data: developMission([one, { ...two, answer: "14 h" }]) })
    : action === "missions.show" ? { data: developMission([{ ...one, answer: "lundi" }, two]) } : action.endsWith(".list") ? { data: [] } : failed;
  await h.click(page, "validate"); // 4: unknown, then the reading shows « lundi »
  await h.click(page, "request-5");
  await h.click(page, "validate"); // 5: its reply is an older state where 4 is open
  const button = find(h.draw(page), "validate");
  if (button?.click) h.act(page, () => button.click!({}, h.cx));
  await flush();
  assert.deepEqual(h.calls.filter((call) => call.action === "requests.answer").map((call) => call.payload.requestId), ["4", "5"]);
});

test("relecture 10 (c): a new conversation left unknown on a ticket already open shows Relire and the gesture on Demande, never « Demande validée »", async () => {
  const h = harness();
  h.state.engine = (action) => action === "missions.create" ? unknownOutcome : action === "issues.show" ? { data: { key: "T-1", host: "a", title: "Un", status: "spec", description: "", missionStage: "prepare" } } : failed;
  const menu = menuOf(h);
  await h.click(menu, "pilot-fresh-T-1");
  await h.click(menu, "pilot-fresh-yes-T-1");
  const page = h.view({ part: "page" });
  page.page = "request";
  page.requested = "T-1";
  page.requestedHost = "a";
  page.issue = { key: "T-1", host: "a", title: "Un", status: "spec", description: "", missionStage: "prepare" };
  page.tab = "request";
  const tree = h.draw(page);
  assert.doesNotMatch(textIn(tree), /Demande validée/);
  assert.ok(find(tree, "recheck-opening")?.click);
  assert.ok(find(tree, "abandon-opening")?.click);
});

test("relecture 10 (c): a page whose reading of the ticket was overtaken by the menu's never stays on « Chargement… »", async () => {
  const h = harness();
  const slow = deferred();
  let shows = 0;
  const todo = { key: "T-1", host: "a", title: "Un", status: "todo", description: "" };
  h.state.engine = (action) => action === "issues.show" ? (++shows === 1 ? slow.promise : { data: todo }) : action === "missions.create" ? unknownOutcome : action.endsWith(".list") ? { data: [] } : failed;
  const page = h.view({ part: "page" });
  h.act(page, () => page.open("T-1", h.cx, "a"));
  await flush();
  const menu = menuOf(h);
  h.store.set("console.state", { pilotHost: "a", pilotIssues: [todo] });
  await h.click(menu, "pilot-menu-T-1"); // unknown: the menu reads the ticket, applied first
  slow.resolve({ data: todo });
  await flush();
  assert.doesNotMatch(textIn(h.draw(page)), /Chargement…/);
  assert.equal(page.issue?.key, "T-1");
});

test("relecture 10 (c): « Prévenez le Pilote » stays through a new deposit of the same set, until « C'est fait »", async () => {
  const h = harness();
  h.store.set("console.state", { pilotHost: "a" });
  h.state.engine = (action) => action === "briefs.push" ? { data: { host: "a", set: "notes", pilotNotified: false } } : { data: { host: "a", set: "notes", files: [] } };
  const menu = h.view({ part: "pilot-menu" });
  await h.act(menu, () => menu.depositBrief("/x/notes", undefined, "a", h.cx));
  await flush();
  h.state.engine = (action) => action === "briefs.push" ? { error: { code: "brief_push_refused", message: "Dossier illisible." } } : failed;
  await h.act(menu, () => menu.depositBrief("/x/notes", undefined, "a", h.cx));
  h.state.engine = (action) => action === "briefs.push" ? { data: { host: "a", set: "notes" } } : { data: { host: "a", set: "notes", files: [] } };
  await h.act(menu, () => menu.depositBrief("/x/notes", undefined, "a", h.cx));
  await flush();
  assert.match(textIn(h.draw(menu)), /Prévenez le Pilote/);
  await h.click(menu, "pilot-menu-notice-done-0");
  assert.doesNotMatch(textIn(h.draw(menu)), /Prévenez le Pilote/);
});

test("relecture 10 (c): a new conversation confirmed after the project shown changed is refused; the chosen ticket never goes to the other host", async () => {
  const h = harness();
  h.state.engine = (action) => action === "missions.create" ? opened2 : failed;
  const menu = menuOf(h, "a");
  await h.click(menu, "pilot-fresh-T-2");
  h.store.set("console.state", { pilotHost: "b", pilotIssues: [{ key: "T-2", title: "Homonyme" }] }); // another view shows B
  await h.click(menu, "pilot-fresh-yes-T-2");
  assert.equal(h.calls.filter((call) => call.action === "missions.create").length, 0);
  assert.match(textIn(h.draw(menu)), /a changé/);
});

test("relecture 10 (c): a reading at the click in error turns the arrow off; the fallback shows the text kept after an unknown send", async () => {
  const h = harness();
  let readings = 0;
  h.state.engine = (action) => action === "pilot.messages" ? (++readings === 1 ? conversation("a", []) : { error: { code: "pilot_session_unverified", message: "pilot_session_unverified" } }) : { data: null };
  const chat = h.view({ part: "pilot-chat", host: "a" });
  h.act(chat, () => chat.readPilot(h.cx));
  await flush();
  h.type(chat, "pilot", "Bonjour");
  h.draw(chat);
  await h.click(chat, "pilot-send");
  assert.equal(h.writes().length, 0);
  assert.equal(find(h.draw(chat), "pilot-send")?.click, undefined);
  // The fallback after an unknown send: the text, shown to be checked or typed in the terminal.
  h.store.set("console.pilotFallback", { a: true });
  const claimed = L().claimWrite(ledgerOf(h), { host: "a", kind: "message", object: PILOT }, { text: "Texte gardé" }, Date.now());
  h.store.set("console.writes", L().patchWrite(claimed.ledger, key("a", "message", PILOT), claimed.attempt, { phase: "unknown", since: Date.now(), marker: null }));
  const composer = h.view({ part: "pilot-composer", host: "a" });
  composer.inputs.pilot.set_value("");
  const tree = h.draw(composer);
  assert.ok(find(tree, "pilot-kept-text"));
  assert.match(textIn(find(tree, "pilot-kept-text")), /Texte gardé/);
});

// ---- relecture 11: each journey of the report, its exact gestures replayed through the rendering --------------------

const ask5: Request = { ...ask4, id: "5", text: "Quelle heure ?" };
const answersTo = (h: ReturnType<typeof harness>) => h.calls.filter((call) => call.action === "requests.answer").map((call) => [call.payload.requestId, call.payload.text]);
/** A click on a button as a copy drew it, if that button is clickable there. */
const clickIf = async (h: ReturnType<typeof harness>, one: any, id: string, tree = h.draw(one)) => {
  const node = find(tree, id);
  if (node?.click) h.act(one, () => node.click!({}, h.cx));
  await flush();
};

test("relecture 11 (a3): pasted for request 4, request 5 chosen before any drawing, sent: nothing goes to 5, the text stays 4's", async () => {
  const h = harness();
  const page = developing(h, [ask4, ask5]);
  h.state.engine = (action) => action.endsWith(".list") ? { data: [] } : action === "requests.answer" ? { data: developMission([ask4, { ...ask5, answer: "x" }]) } : new Promise(() => {});
  const before = h.draw(page); // request 4 on screen, its field empty
  h.type(page, "reply", "mardi"); // 1: the paste; no drawing after it
  h.act(page, () => find(before, "request-5")!.click!({}, h.cx)); // 2: 5 chosen in the list drawn before the paste
  await flush();
  await clickIf(h, page, "send"); // 3: Envoyer, as the page draws it now
  assert.deepEqual(answersTo(h), []);
  assert.equal(page.inputs.reply.value(), ""); // 5's own field
  await h.click(page, "request-4");
  h.draw(page);
  assert.equal(page.inputs.reply.value(), "mardi");
});

test("relecture 11 (a3): pasted for request 4 while a poll is on its way, the poll puts 5 on screen before any drawing: nothing goes to 5", async () => {
  const h = harness();
  const page = developing(h, [ask4, ask5]);
  const poll = deferred();
  h.state.engine = (action) => action === "missions.show" ? poll.promise : action.endsWith(".list") ? { data: [] }
    : action === "requests.answer" ? { data: developMission([{ ...ask4, answer: "jeudi" }, { ...ask5, answer: "x" }]) } : failed;
  h.draw(page); // request 4 on screen
  h.act(page, () => page.follow(h.cx)); // the poll, on its way
  await flush();
  h.type(page, "reply", "mardi"); // 1: the paste, for 4
  poll.resolve({ data: developMission([{ ...ask4, answer: "jeudi" }, ask5]) }); // 4 answered elsewhere: 5 comes on screen
  await flush();
  await clickIf(h, page, "send"); // 2
  assert.deepEqual(answersTo(h), []);
  assert.match(textIn(h.draw(page)), /mardi/); // 4's text in reach, never under 5
  assert.equal(page.inputs.reply.value(), "");
});

const PRECISION_REFUSED = "Le runtime ne sait pas encore ajouter une précision à un ticket : donnez-la à Pilot dans son terminal.";
/** The engine's `missions.create` as it is today (workstation/console/engine/cli.ts): refused as soon as `details` is not empty. */
const createRefusingDetails = (issueKey: string, title: string) => (payload: any) => payload.details?.length
  ? { error: { code: "failed", message: PRECISION_REFUSED } } : { data: { issueKey, host: "a", title, stage: "prepare" } };

/** The whole window (side menu and page) on T-1's Demande page, host a; T-2 is a mission listed in the side menu. */
function demand(h: ReturnType<typeof harness>) {
  const t1 = { key: "T-1", host: "a", title: "Un", status: "todo", description: "" };
  const t2 = { key: "T-2", host: "a", title: "Deux", status: "spec", description: "", missionStage: "prepare" };
  h.state.engine = (action, payload) => action === "projects.list" ? { data: [{ host: "a", name: "A", reachable: true }] }
    : action === "issues.list" ? { data: [t1, t2] } : action === "missions.list" ? { data: [{ issueKey: "T-2", host: "a", title: "Deux", stage: "prepare" }] }
    : action === "issues.show" ? { data: payload.key === "T-1" ? t1 : t2 } : new Promise(() => {});
  const page = h.view({});
  page.projects = [{ host: "a", name: "A", reachable: true }];
  page.project = "a";
  page.missions = [{ issueKey: "T-2", host: "a", title: "Deux", stage: "prepare" }];
  page.listsOf("a").missions = page.missions;
  page.listsOf("a").issues = [t1, t2];
  page.page = "request";
  page.requested = "T-1";
  page.requestedHost = "a";
  page.opens = 1;
  page.issue = t1;
  return page;
}

test("relecture 11 (b1): a précision typed on T-1, then T-2 opened from the side menu: back on T-1, the précision is there", async () => {
  const h = harness();
  const page = demand(h);
  h.draw(page);
  h.type(page, "request", "Aussi sur mobile"); // 1
  await h.click(page, "menu-mission-a-T-2"); // 2
  await h.click(page, "project-0");
  await h.click(page, "issue-a-T-1");
  h.draw(page);
  assert.equal(page.inputs.request.value(), "Aussi sur mobile");
});

test("relecture 11 (b1): a précision added to T-1's request, then T-2 opened: back on T-1, the list of précisions is whole", async () => {
  const h = harness();
  const page = demand(h);
  h.draw(page);
  h.type(page, "request", "Aussi sur mobile"); // 1
  await h.click(page, "validate"); // 2: « Envoyer à Pilot », the précision joins the request
  assert.match(textIn(h.draw(page)), /VOS PRÉCISIONS/);
  await h.click(page, "menu-mission-a-T-2"); // 3
  await h.click(page, "project-0");
  await h.click(page, "issue-a-T-1");
  const tree = h.draw(page);
  assert.match(textIn(tree), /VOS PRÉCISIONS/);
  assert.match(textIn(tree), /Aussi sur mobile/);
  // Validated: the précisions go with the request; the engine refuses them today (relecture 13), and says so.
  const create = createRefusingDetails("T-1", "Un");
  h.state.engine = (action, payload) => action === "missions.create" ? create(payload) : new Promise(() => {});
  await h.click(page, "validate");
  assert.deepEqual(h.calls.find((call) => call.action === "missions.create")?.payload.details, ["Aussi sur mobile"]);
  assert.equal(h.act(page, () => page.pageNotice()), PRECISION_REFUSED);
  assert.match(textIn(h.draw(page)), /Aussi sur mobile/);
});

test("relecture 11 (b2): `print(\"a b\")` sent, its acknowledgement lost, a space added meanwhile: A's arrival leaves B in the field and the store", async () => {
  const h = harness();
  const pilot = said("pilot", "t1", "Bonjour.");
  const a = 'print("a b")';
  const b = 'print("a  b")';
  const readings: unknown[] = [conversation("a", [pilot]), conversation("a", [pilot]), conversation("a", [pilot])];
  h.state.engine = (action) => action === "pilot.send" ? unknownOutcome : readings.shift() ?? conversation("a", [pilot, said("human", "t2", a)]);
  const chat = h.view({ part: "pilot-chat", host: "a" });
  h.act(chat, () => chat.readPilot(h.cx));
  await flush();
  h.type(chat, "pilot", a); // 1
  await h.click(chat, "pilot-send"); // 2: unknown
  h.type(chat, "pilot", b); // 3: a second space, while the result is unknown
  h.act(chat, () => chat.readPilot(h.cx)); // the poll shows A
  await flush();
  h.draw(chat);
  assert.equal(phaseOf(h), "free"); // A arrived
  assert.equal(chat.inputs.pilot.value(), b);
  assert.equal(h.view({ part: "pilot-chat", host: "a" }).inputs.pilot.value(), b); // kept in the store too
  assert.equal(h.writes().length, 1);
});

test("relecture 11 (b3): a Chat draft survives Terminal mode and back: the new copy of the chat finds it", async () => {
  const h = harness();
  h.state.engine = (action) => action === "pilot.messages" ? conversation("a", []) : failed;
  h.store.set("console.state", { pilotHost: "a" });
  const chat = h.view({ part: "pilot-chat", host: "a" });
  h.act(chat, () => chat.readPilot(h.cx));
  await flush();
  h.type(chat, "pilot", "Peux-tu relire la spec ?"); // 1
  const head = h.view({ part: "pilot-head" });
  await h.click(head, "pilot-mode-terminal"); // 2
  await h.click(head, "pilot-mode-chat"); // 3: the layout draws a new copy of the chat
  const again = h.view({ part: "pilot-chat", host: "a" });
  h.draw(again);
  assert.equal(again.inputs.pilot.value(), "Peux-tu relire la spec ?");
});

test("relecture 11 (b3): an answer typed for request 4, 5 visited, back on 4: the text stays in the store, and a page created again finds it", async () => {
  const h = harness();
  const page = developing(h, [ask4, ask5]);
  h.state.engine = (action) => action.endsWith(".list") ? { data: [] } : new Promise(() => {});
  h.draw(page);
  h.type(page, "reply", "mardi"); // 1
  await h.click(page, "request-5");
  await h.click(page, "request-4"); // back on 4: the text comes back into the field
  h.draw(page);
  assert.equal(page.inputs.reply.value(), "mardi");
  const restarted = developing(h, [ask4, ask5]); // the page created again (the app started again) at that instant
  h.draw(restarted);
  assert.equal(restarted.inputs.reply.value(), "mardi");
});

test("relecture 11 (b4): a console.writes of an unknown form keeps every text found, also once written back", () => {
  const h = harness();
  h.store.set("console.writes", { entries: [{ text: "première réponse" }, { body: "seconde réponse" }] });
  h.state.engine = () => new Promise(() => {});
  const chat = h.view({ part: "pilot-chat", host: "a" });
  const shown = textIn(h.draw(chat));
  assert.match(shown, /première réponse/);
  assert.match(shown, /seconde réponse/);
  const again = textIn(h.draw(h.view({ part: "pilot-chat", host: "a" }))); // read from what the screen wrote back
  assert.match(again, /première réponse/);
  assert.match(again, /seconde réponse/);
});

test("relecture 11 (b5): a success of another form than the contract's (`{\"data\": false}`, a field missing) is an unknown result: the text stays", async () => {
  const h = harness();
  h.state.engine = (action) => action === "pilot.send" ? { data: false } : action === "pilot.messages" ? conversation("a", []) : failed;
  const chat = h.view({ part: "pilot-chat", host: "a" });
  h.act(chat, () => chat.readPilot(h.cx));
  await flush();
  h.type(chat, "pilot", "Bonjour"); // 1
  await h.click(chat, "pilot-send"); // 2
  assert.equal(phaseOf(h), "unsettled");
  assert.equal(chat.inputs.pilot.value(), "Bonjour");
  assert.equal(ledgerOf(h).arrived[key("a", "message", PILOT)], undefined);
  await clickIf(h, chat, "pilot-send");
  assert.equal(h.writes().length, 1);
  // An answer and an opening whose `data` misses what the contract writes: unknown as well.
  const page = developing(h);
  h.state.engine = (action) => action === "requests.answer" ? { data: { issueKey: "FG-729" } } : action === "missions.create" ? { data: {} }
    : action === "missions.show" ? new Promise(() => {}) : action.endsWith(".list") ? { data: [] } : failed;
  h.draw(page);
  h.type(page, "reply", "mardi");
  await h.click(page, "send");
  assert.equal(L().writeState(ledgerOf(h), key("a", "answer", "FG-729#request:4"), Date.now()), "unsettled");
  assert.equal(page.inputs.reply.value(), "mardi");
  const menu = menuOf(h);
  await h.click(menu, "pilot-menu-T-2");
  assert.equal(L().writeState(ledgerOf(h), key("a", "opening", "T-2"), Date.now()), "unsettled");
});

test("relecture 11 (lecture prudente): an item under an unexpected key never brings its text back with the arrow on; nothing hides a text or fails the drawing", async () => {
  const h = harness();
  h.store.set("console.writes", { seq: 3, reads: {}, arrived: {}, drafts: {},
    writes: { x: { host: "a", kind: "message", object: "pilot", text: "OK", attempt: "w1.x", phase: "unknown", why: "", started: 0, since: 0, marker: null } } });
  h.state.engine = (action) => action === "pilot.messages" ? conversation("a", []) : { data: null };
  const chat = h.view({ part: "pilot-chat", host: "a" });
  h.act(chat, () => chat.readPilot(h.cx));
  await flush();
  assert.equal(find(h.draw(chat), "pilot-send")?.click, undefined);
  await clickIf(h, chat, "pilot-send");
  assert.equal(h.writes().length, 0);
  // An answer whose object names only the ticket: in sight on that ticket's page.
  const h2 = harness();
  h2.store.set("console.writes", { seq: 2, reads: {}, arrived: {}, drafts: {},
    writes: { [key("a", "answer", "FG-729")]: { host: "a", kind: "answer", object: "FG-729", text: "mardi", attempt: "w1.x", phase: "unknown", why: "", started: 0, since: 0 } } });
  h2.state.engine = (action) => action.endsWith(".list") ? { data: [] } : new Promise(() => {});
  assert.match(textIn(h2.draw(developing(h2))), /mardi/);
  // Kept texts of a form this version did not write: drawn, never a failed drawing.
  const h3 = harness();
  h3.store.set("console.writes", { seq: 1, reads: {}, writes: {}, drafts: {}, arrived: {}, unplaced: { old: { body: "mardi" } } });
  h3.state.engine = () => new Promise(() => {});
  assert.match(textIn(h3.draw(h3.view({ part: "pilot-chat", host: "a" }))), /mardi/);
});

test("relecture 11 (c): the page's readings of the ticket overtaken again and again never leave it on « Chargement… »", async () => {
  const h = harness();
  const todo = { key: "T-1", host: "a", title: "Un", status: "todo", description: "" };
  const slow = [deferred(), deferred()];
  let shows = 0;
  h.state.engine = (action) => action === "issues.show" ? (++shows === 1 ? slow[0]!.promise : shows === 3 ? slow[1]!.promise : { data: todo })
    : action === "missions.create" ? unknownOutcome : action.endsWith(".list") ? { data: [] } : new Promise(() => {});
  const page = h.view({ part: "page" });
  h.act(page, () => page.open("T-1", h.cx, "a")); // 1: T-1 on the page, its reading slow
  await flush();
  const menu = menuOf(h);
  h.store.set("console.state", { pilotHost: "a", pilotIssues: [todo] });
  await h.click(menu, "pilot-menu-T-1"); // 2, 3: « + », T-1: unknown, the menu's reading applied first
  slow[0]!.resolve({ data: todo }); // the page's first reading, overtaken: read again (slow too)
  await flush();
  await h.click(menu, "pilot-menu-recheck-opening"); // 4: « Relire le ticket », applied first again
  slow[1]!.resolve({ data: todo });
  await flush();
  assert.doesNotMatch(textIn(h.draw(page)), /Chargement…/);
  assert.equal(page.issue?.key, "T-1");
});

test("relecture 11 (c): once the ledger knows request 4 answered, an older reply to 5 never shows « 1 demande ouverte »", async () => {
  const h = harness();
  const one: Request = { ...ask4, choices: ["lundi"] };
  const two: Request = { ...ask5, choices: ["14 h"] };
  const page = developing(h, [one, two]);
  h.state.engine = (action, payload) => action === "requests.answer"
    ? { data: payload.requestId === "4" ? developMission([{ ...one, answer: "lundi" }, two]) : developMission([one, { ...two, answer: "14 h" }]) }
    : action.endsWith(".list") ? { data: [] } : new Promise(() => {});
  await h.click(page, "validate"); // 4's recommendation, recorded
  await h.click(page, "request-5");
  await h.click(page, "validate"); // 5's: its reply is a state where 4 is still open
  const tree = h.draw(page);
  assert.doesNotMatch(textIn(tree), /1 demande ouverte/);
  assert.equal(find(tree, "validate")?.click, undefined);
  assert.deepEqual(answersTo(h).map(([id]) => id), ["4", "5"]);
});

test("relecture 11 (c): the late list of « plans » never shows under « Jeu de briefs notes déposé »", async () => {
  const h = harness();
  h.store.set("console.state", { pilotHost: "a" });
  const plans = deferred();
  h.state.engine = (action, payload) => action === "briefs.push" ? { data: { host: "a", set: payload.folder.split("/").at(-1) } }
    : payload.set === "plans" ? plans.promise : { data: { host: "a", set: "notes", files: [{ path: "notes.md", bytes: 1, text: true }] } };
  const menu = h.view({ part: "pilot-menu" });
  const first = h.act(menu, () => menu.depositBrief("/x/plans", undefined, "a", h.cx)) as Promise<void>; // « Un brief », plans
  await flush();
  await h.act(menu, () => menu.depositBrief("/x/notes", undefined, "a", h.cx)); // « Un brief », notes
  plans.resolve({ data: { host: "a", set: "plans", files: [{ path: "plans.md", bytes: 1, text: true }] } });
  await first;
  await flush();
  const shown = textIn(h.draw(menu));
  assert.match(shown, /notes.*déposé/);
  assert.match(shown, /notes\.md/);
  assert.doesNotMatch(shown, /plans\.md/);
});

test("relecture 11 (c): « Réessayer » without a readable acknowledgement is an unknown result: no second tickets.retry", async () => {
  const h = harness();
  const page = developing(h, []);
  page.detail = { ...page.detail, problems: [{ text: "Conflit de branche", retryAt: null }] };
  h.state.engine = (action) => action === "tickets.retry" ? undefined : action.endsWith(".list") ? { data: [] } : new Promise(() => {});
  await h.click(page, "retry"); // 1: forge prints nothing, the reading is still on its way
  await clickIf(h, page, "retry"); // 2
  await clickIf(h, page, "retry-from-conversation");
  assert.equal(h.calls.filter((call) => call.action === "tickets.retry").length, 1);
  const tree = h.draw(page);
  assert.ok(find(tree, "recheck-retry")); // « Relecture… » while the reading is on its way, then « Relire le ticket »
  assert.ok(find(tree, "abandon-retry")?.click);
});

test("relecture 11 (c): with a store read by value, an earlier conversation's unknown send keeps its own gesture, not « Le reprendre »", async () => {
  const h = harness();
  const read = H.shared as (key: string) => unknown;
  H.shared = (name: string) => structuredClone(read(name)); // each reading gives a copy
  let renamed = false; // forge names the new conversation once it is opened
  h.state.engine = (action) => action === "pilot.messages" ? conversation("a", [], renamed ? { conversation: C2 } : {}) : action === "pilot.send" ? unknownOutcome : action === "missions.create" ? (renamed = true, opened2) : failed;
  const chat = h.view({ part: "pilot-chat", host: "a" });
  h.act(chat, () => chat.readPilot(h.cx));
  await flush();
  h.type(chat, "pilot", "Pour T-1"); // 1
  await h.click(chat, "pilot-send"); // 2: acknowledgement lost
  const menu = menuOf(h);
  await h.click(menu, "pilot-fresh-T-2"); // 3, 4
  await h.click(menu, "pilot-fresh-yes-T-2"); // 5
  const fresh = h.view({ part: "pilot-chat", host: "a" });
  h.act(fresh, () => fresh.readPilot(h.cx));
  await flush();
  const tree = h.draw(fresh);
  assert.match(textIn(tree), /Pour T-1/);
  assert.ok(find(tree, "pilot-old-abandon-0")?.click);
  assert.equal(find(tree, "pilot-old-take-0"), undefined);
  assert.equal(find(tree, "pilot-old-drop-0"), undefined);
});

// ---- relecture 12: a conversation of Pilot is the UUID forge names in its reading ---------------------------------

const CHANGED = "La conversation du Pilote a changé. Relisez-la avant d’envoyer votre message.";
const UNAVAILABLE = "Mettez forge à jour sur ce poste et sur l’hôte pour envoyer un message à cette conversation.";
const INVALID = "L’identifiant de conversation est invalide. Rouvrez la conversation du Pilote.";
const refusal = (code: string, message: string) => ({ error: { code, message } });
const STALE_TEXT = /écrit pour la conversation précédente/;

/** What the chat shows of a text written for an earlier conversation: in sight, never sendable without the operator's decision. */
function assertStale(h: ReturnType<typeof harness>, chat: any, text: string) {
  assert.equal(chat.inputs.pilot.value(), text);
  const tree = h.draw(chat);
  assert.match(textIn(tree), STALE_TEXT);
  assert.ok(find(tree, "pilot-rebind")?.click);
  assert.equal(find(tree, "pilot-send")?.click, undefined);
  assert.equal(find(tree, "pilot-recheck"), undefined); // a clear refusal is never an unknown result
}

test("relecture 12 (parcours 1): « + », T-2, confirmed, an answer to T-1's question still shown, sent: the reading at the click sees T-2, nothing goes", async () => {
  const h = harness();
  let fresh = false;
  h.state.engine = (action) => action === "pilot.messages" ? (fresh ? conversation("a", [], { conversation: C2 }) : conversation("a", [said("pilot", "t1", "Pour T-1 : mardi ou jeudi ?")]))
    : action === "missions.create" ? (fresh = true, opened2) : { data: null };
  const chat = h.view({ part: "pilot-chat", host: "a" });
  h.act(chat, () => chat.readPilot(h.cx));
  await flush();
  const menu = menuOf(h); // 1: « + »
  await h.click(menu, "pilot-fresh-T-2"); // 2
  await h.click(menu, "pilot-fresh-yes-T-2"); // 3: T-2's conversation is opened; the chat still shows T-1's question
  h.type(chat, "pilot", "Mardi"); // 4: an answer to T-1
  await h.click(chat, "pilot-send"); // 5
  assert.equal(h.writes().length, 0);
  assertStale(h, chat, "Mardi");
});

test("relecture 12 (parcours 1): the reading at the click still shows T-1, forge refuses pilot_conversation_changed: the text stays T-1's, then goes to T-2 only on the operator's decision", async () => {
  const h = harness();
  let switched = false;
  h.state.engine = (action) => {
    if (action === "missions.create") return opened2;
    if (action === "pilot.send") {
      if (!switched) return (switched = true, refusal("pilot_conversation_changed", CHANGED)); // forge verified T-2's session
      return { data: null };
    }
    return switched ? conversation("a", [], { conversation: C2 }) : conversation("a", [said("pilot", "t1", "Pour T-1 : mardi ou jeudi ?")]);
  };
  const chat = h.view({ part: "pilot-chat", host: "a" });
  h.act(chat, () => chat.readPilot(h.cx));
  await flush();
  const menu = menuOf(h);
  await h.click(menu, "pilot-fresh-T-2");
  await h.click(menu, "pilot-fresh-yes-T-2");
  h.type(chat, "pilot", "Mardi");
  await h.click(chat, "pilot-send");
  assert.deepEqual(h.writes().map((call) => call.payload), [{ host: "a", text: "Mardi", conversation: C1 }]);
  assert.equal(chat.pilotLine(), CHANGED);
  assert.equal(phaseOf(h), "free");
  assert.equal(chat.pilotTalk?.conversation, C2); // read again after the refusal
  assertStale(h, chat, "Mardi");
  await h.click(chat, "pilot-rebind"); // the operator's decision
  await h.click(chat, "pilot-send");
  assert.deepEqual(h.writes().map((call) => call.payload.conversation), [C1, C2]);
  assert.equal(chat.inputs.pilot.value(), "");
});

test("relecture 12 (parcours 2): a send on its way, a new conversation asked: forge refuses the --fresh; the screen says so and the send arrives in T-1", async () => {
  const h = harness();
  const sending = deferred();
  h.state.engine = (action) => action === "pilot.messages" ? conversation("a", [said("pilot", "t1", "Pour T-1 ?")])
    : action === "pilot.send" ? sending.promise
    : action === "missions.create" ? refusal("failed", GENERIC_REFUSAL) : failed;
  const chat = h.view({ part: "pilot-chat", host: "a" });
  h.act(chat, () => chat.readPilot(h.cx));
  await flush();
  h.type(chat, "pilot", "Mardi"); // 1
  await h.click(chat, "pilot-send"); // 2: slow
  const menu = menuOf(h);
  await h.click(menu, "pilot-fresh-T-2"); // 3, 4
  await h.click(menu, "pilot-fresh-yes-T-2"); // 5: refused while the send holds the Pilot
  assert.equal(h.calls.filter((call) => call.action === "missions.create").length, 1);
  assert.match(textIn(h.draw(menu)), /Refusé : Le runtime a refusé cette action/);
  sending.resolve({ data: null });
  await flush();
  assert.deepEqual(h.writes().map((call) => call.payload), [{ host: "a", text: "Mardi", conversation: C1 }]);
  assert.equal(chat.inputs.pilot.value(), "");
});

test("relecture 12 (parcours 2): a send on its way, T-2's conversation opened before forge checks it: pilot_conversation_changed, the text stays T-1's", async () => {
  const h = harness();
  const sending = deferred();
  let fresh = false;
  h.state.engine = (action) => action === "pilot.messages" ? (fresh ? conversation("a", [], { conversation: C2 }) : conversation("a", [said("pilot", "t1", "Pour T-1 ?")]))
    : action === "pilot.send" ? sending.promise
    : action === "missions.create" ? (fresh = true, opened2) : failed;
  const chat = h.view({ part: "pilot-chat", host: "a" });
  h.act(chat, () => chat.readPilot(h.cx));
  await flush();
  h.type(chat, "pilot", "Mardi");
  await h.click(chat, "pilot-send");
  const menu = menuOf(h);
  await h.click(menu, "pilot-fresh-T-2");
  await h.click(menu, "pilot-fresh-yes-T-2");
  sending.resolve(refusal("pilot_conversation_changed", CHANGED));
  await flush();
  assert.deepEqual(h.writes().map((call) => call.payload), [{ host: "a", text: "Mardi", conversation: C1 }]);
  assert.equal(chat.pilotLine(), CHANGED);
  assert.equal(phaseOf(h), "free");
  assertStale(h, chat, "Mardi");
});

test("relecture 12 (codes): pilot_conversation_unavailable says forge's words, keeps the text, and nothing more goes through the chat", async () => {
  const h = harness();
  h.state.engine = (action) => action === "pilot.messages" ? conversation("a", []) : action === "pilot.send" ? refusal("pilot_conversation_unavailable", UNAVAILABLE) : failed;
  const chat = h.view({ part: "pilot-chat", host: "a" });
  h.act(chat, () => chat.readPilot(h.cx));
  await flush();
  h.type(chat, "pilot", "Bonjour");
  await h.click(chat, "pilot-send");
  assert.equal(chat.pilotLine(), UNAVAILABLE);
  assert.equal(chat.inputs.pilot.value(), "Bonjour");
  assert.equal(phaseOf(h), "free");
  h.act(chat, () => chat.readPilot(h.cx, true)); // a later reading that accepts
  await flush();
  const tree = h.draw(chat);
  assert.equal(find(tree, "pilot-send")?.click, undefined);
  assert.equal(find(tree, "pilot-recheck"), undefined);
  assert.match(textIn(tree), /Mettez forge à jour/);
  assert.ok(find(tree, "pilot-to-terminal")?.click); // Terminal mode at hand
  h.act(chat, () => chat.sendToPilot("Bonjour", h.cx));
  await flush();
  assert.equal(h.writes().length, 1);
});

test("relecture 12 (codes): pilot_conversation_invalid reads the conversation again, then a new attempt goes with the identifier just read", async () => {
  const h = harness();
  let readings = 0;
  let sends = 0;
  h.state.engine = (action) => {
    if (action === "pilot.send") return ++sends === 1 ? refusal("pilot_conversation_invalid", INVALID) : { data: null };
    readings++;
    return conversation("a", [], { conversation: readings < 3 ? C1 : C2 });
  };
  const chat = h.view({ part: "pilot-chat", host: "a" });
  h.act(chat, () => chat.readPilot(h.cx));
  await flush();
  h.type(chat, "pilot", "Bonjour");
  await h.click(chat, "pilot-send"); // the reading at the click (C1), then the refusal
  assert.equal(chat.pilotLine(), INVALID);
  assert.equal(chat.inputs.pilot.value(), "Bonjour");
  assert.equal(phaseOf(h), "free");
  assert.equal(readings, 3); // read again after the refusal
  assert.equal(find(h.draw(chat), "pilot-recheck"), undefined);
  await h.click(chat, "pilot-rebind"); // the identifier read now
  await h.click(chat, "pilot-send");
  assert.deepEqual(h.writes().map((call) => call.payload.conversation), [C1, C2]);
});

test("relecture 12 (sans identité): a reading without conversation (an older forge) or with a malformed one sends nothing through the chat; the text stays", async () => {
  for (const id of [undefined, "pas-un-uuid"]) {
    const h = harness();
    h.state.engine = (action) => action === "pilot.messages" ? conversation("a", [], { conversation: id }) : { data: null };
    const chat = h.view({ part: "pilot-chat", host: "a" });
    h.act(chat, () => chat.readPilot(h.cx));
    await flush();
    h.type(chat, "pilot", "Bonjour");
    const tree = h.draw(chat);
    assert.equal(find(tree, "pilot-send")?.click, undefined, String(id));
    assert.match(textIn(tree), /mode Terminal/, String(id));
    assert.ok(find(tree, "pilot-to-terminal")?.click, String(id));
    h.act(chat, () => chat.sendToPilot("Bonjour", h.cx));
    await flush();
    assert.equal(h.writes().length, 0, String(id));
    assert.equal(chat.inputs.pilot.value(), "Bonjour", String(id));
  }
});

test("relecture 12 (point 4): a poll that shows another conversation while a text is in the field: never proposed for it without the operator's decision", async () => {
  const h = harness();
  let readings = 0;
  h.state.engine = (action) => action === "pilot.messages" ? conversation("a", [], { conversation: ++readings === 1 ? C1 : C2 }) : { data: null };
  const chat = h.view({ part: "pilot-chat", host: "a" });
  h.act(chat, () => chat.readPilot(h.cx));
  await flush();
  h.draw(chat); // C1 on screen
  h.type(chat, "pilot", "Bonjour");
  h.act(chat, () => chat.readPilot(h.cx)); // Pilot restarted elsewhere
  await flush();
  assertStale(h, chat, "Bonjour");
  await h.click(chat, "pilot-rebind");
  await h.click(chat, "pilot-send");
  assert.deepEqual(h.writes().map((call) => call.payload), [{ host: "a", text: "Bonjour", conversation: C2 }]);
});

// ---- relecture 13: every write takes its text from the live field and its target from what is drawn ----------------

test("relecture 13 (1): pasted under T-1's question while a poll just read T-2, no drawing between: never sent with T-2's UUID, the text stays T-1's", async () => {
  const h = harness();
  let readings = 0;
  h.state.engine = (action) => action === "pilot.messages"
    ? (++readings === 1 ? conversation("a", [said("pilot", "t1", "Pour T-1 : mardi ou jeudi ?")]) : conversation("a", [], { conversation: C2 }))
    : { data: null };
  const chat = h.view({ part: "pilot-chat", host: "a" });
  h.act(chat, () => chat.readPilot(h.cx));
  await flush();
  h.draw(chat); // T-1's question on screen
  h.act(chat, () => chat.readPilot(h.cx)); // the poll reads T-2's conversation; nothing drawn yet
  await flush();
  h.type(chat, "pilot", "Mardi"); // the paste, in front of T-1's question
  await clickIf(h, chat, "pilot-send");
  assert.equal(h.writes().length, 0);
  assertStale(h, chat, "Mardi");
});

test("relecture 13 (2): the recommendation of request 4 on host A, FG-729 opened on B before any drawing: nothing goes to B", async () => {
  const h = harness();
  const one: Request = { ...ask4, choices: ["mardi"] };
  const page = developing(h, [one]);
  h.state.engine = (action, payload) => action === "requests.answer" ? { data: { ...developMission([{ ...one, answer: payload.text }]), host: payload.host } }
    : action === "missions.show" || action === "issues.show" ? new Promise(() => {}) : action.endsWith(".list") ? { data: [] } : failed;
  const onA = h.draw(page); // A's recommendation on screen
  h.act(page, () => page.navigate({ kind: "open", key: "FG-729", host: "b" }, h.cx)); // 1: the homonym on B, from the side menu
  await flush();
  await clickIf(h, page, "validate", onA); // 2: the button A's drawing built
  assert.deepEqual(answersTo(h), []);
});

test("relecture 13 (3): a brief renamed then « Déposer » before any drawing: the set name sent is the field's", async () => {
  const h = harness();
  h.store.set("console.state", { pilotHost: "a" });
  h.state.engine = (action, payload) => action === "briefs.push" ? (payload.name ? { data: { host: "a", set: payload.name } } : { error: { code: "invalid_brief_set_name", message: "Nom de jeu invalide." } })
    : { data: { host: "a", set: payload.set, files: [] } };
  const menu = h.view({ part: "pilot-menu" });
  menu.briefName = field();
  await h.act(menu, () => menu.depositBrief("/x/Design notes", undefined, "a", h.cx)); // « Un brief », Design notes
  assert.equal(menu.briefName.value(), "design-notes");
  const proposed = h.draw(menu);
  menu.briefName.type("commande-client", h.cx); // the name replaced; no drawing after it
  await clickIf(h, menu, "brief-deposit", proposed);
  assert.deepEqual(h.calls.filter((call) => call.action === "briefs.push").map((call) => call.payload.name), [undefined, "commande-client"]);
});

test("relecture 13 (4): two views of the same chat: a single draft sent from the first never goes again from the second", async () => {
  const h = harness();
  let sent = false;
  h.state.engine = (action) => action === "pilot.messages" ? conversation("a", sent ? [said("human", "t2", "Bonjour")] : [])
    : action === "pilot.send" ? (sent = true, { data: null }) : failed;
  const one = h.view({ part: "pilot-chat", host: "a" });
  const two = h.view({ part: "pilot-chat", host: "a" });
  h.act(one, () => one.readPilot(h.cx));
  h.act(two, () => two.readPilot(h.cx));
  await flush();
  h.draw(one);
  h.type(one, "pilot", "Bonjour"); // 1
  h.draw(two);
  assert.equal(two.inputs.pilot.value(), "Bonjour"); // the second view took the draft up
  await h.click(one, "pilot-send"); // 2
  h.act(two, () => two.readPilot(h.cx)); // the second view reads the message delivered
  await flush();
  await clickIf(h, two, "pilot-send"); // 3
  assert.equal(h.writes().length, 1);
  assert.equal(two.inputs.pilot.value(), "");
});

test("relecture 13 (5): a text pasted during the chat's very first reading is kept: Terminal then Chat finds it", async () => {
  const h = harness();
  const first = deferred();
  h.state.engine = (action) => action === "pilot.messages" ? first.promise : failed;
  h.store.set("console.state", { pilotHost: "a" });
  const chat = h.view({ part: "pilot-chat", host: "a" });
  h.act(chat, () => chat.readPilot(h.cx)); // the first reading, on its way
  h.type(chat, "pilot", "Peux-tu relire la spec ?"); // 1: pasted meanwhile
  first.resolve(conversation("a", [])); // 2: the reading succeeds
  await flush();
  const head = h.view({ part: "pilot-head" });
  await h.click(head, "pilot-mode-terminal"); // 3
  await h.click(head, "pilot-mode-chat");
  const again = h.view({ part: "pilot-chat", host: "a" });
  h.draw(again);
  assert.equal(again.inputs.pilot.value(), "Peux-tu relire la spec ?");
});

test("relecture 13 (6): a précision typed on Demande, then the ticket handed to Pilot from « + »: the précision stays readable on Demande", async () => {
  const h = harness();
  const page = demand(h);
  const engine = h.state.engine;
  h.state.engine = (action, payload) => action === "missions.create" ? { data: { issueKey: "T-1", host: "a", title: "Un", stage: "prepare" } } : engine(action, payload);
  h.draw(page);
  h.type(page, "request", "Aussi sur mobile"); // 1
  h.store.set("console.state", { pilotHost: "a", pilotIssues: [{ key: "T-1", title: "Un" }] });
  const menu = h.view({ part: "pilot-menu", overlay: "o1" });
  await h.click(menu, "pilot-menu-T-1"); // 2, 3, 4: « + », T-1 handed to Pilot
  page.tab = "request"; // back on the console, Demande
  const tree = h.draw(page);
  assert.match(textIn(tree), /Demande validée/);
  assert.match(textIn(tree), /Aussi sur mobile/);
});

test("relecture 13 (7): a success is the contract's exact envelope: data beside an error, or a requests.answer missing what the contract requires, is unknown", async () => {
  const h = harness();
  h.state.engine = (action) => action === "pilot.send" ? { data: null, error: { code: "outcome_unknown", message: "non confirmé" } }
    : action === "pilot.messages" ? conversation("a", []) : failed;
  const chat = h.view({ part: "pilot-chat", host: "a" });
  h.act(chat, () => chat.readPilot(h.cx));
  await flush();
  h.type(chat, "pilot", "Bonjour");
  await h.click(chat, "pilot-send");
  assert.equal(phaseOf(h), "unsettled");
  assert.equal(chat.inputs.pilot.value(), "Bonjour");
  assert.equal(ledgerOf(h).arrived[key("a", "message", PILOT)], undefined);
  const { details: _details, ...noDetails } = developMission([{ ...ask4, answer: "mardi" }]);
  const { from: _from, context: _context, ...bare } = { ...ask4, answer: "mardi" };
  for (const data of [noDetails, developMission([bare as Request])]) {
    const h2 = harness();
    const page = developing(h2);
    h2.state.engine = (action) => action === "requests.answer" ? { data } : action === "missions.show" ? new Promise(() => {}) : action.endsWith(".list") ? { data: [] } : failed;
    h2.draw(page);
    h2.type(page, "reply", "mardi");
    await h2.click(page, "send");
    assert.equal(L().writeState(ledgerOf(h2), key("a", "answer", "FG-729#request:4"), Date.now()), "unsettled");
    assert.equal(page.inputs.reply.value(), "mardi");
  }
});

test("relecture 13 (8): a custom brief name survives a refused deposit: still in the field, ready to deposit again", async () => {
  const h = harness();
  h.store.set("console.state", { pilotHost: "a" });
  h.state.engine = (action, payload) => action === "briefs.push" ? (payload.name ? { error: { code: "brief_push_refused", message: "Dossier illisible." } } : { error: { code: "invalid_brief_set_name", message: "Nom de jeu invalide." } })
    : failed;
  const menu = h.view({ part: "pilot-menu" });
  menu.briefName = field();
  await h.act(menu, () => menu.depositBrief("/x/Design notes", undefined, "a", h.cx)); // 1, 2
  h.draw(menu);
  menu.briefName.type("commande-client", h.cx); // 3
  await h.click(menu, "brief-deposit"); // 4: refused
  const tree = h.draw(menu);
  assert.match(textIn(tree), /Dossier illisible/);
  assert.match(textIn(tree), /commande-client/);
  assert.equal(menu.briefName.value(), "commande-client");
  assert.ok(find(tree, "brief-deposit")?.click);
});

test("relecture 13 (9): the chat's arrow sends what the field holds now: nothing once erased, the new text once replaced", async () => {
  const h = harness();
  h.state.engine = (action) => action === "pilot.messages" ? conversation("a", []) : { data: null };
  const chat = h.view({ part: "pilot-chat", host: "a" });
  h.act(chat, () => chat.readPilot(h.cx));
  await flush();
  h.type(chat, "pilot", "A"); // 1
  const withA = h.draw(chat);
  h.type(chat, "pilot", ""); // 2: erased
  await clickIf(h, chat, "pilot-send", withA); // 3: the arrow as drawn with A
  assert.equal(h.writes().length, 0);
  h.type(chat, "pilot", "A");
  const again = h.draw(chat);
  h.type(chat, "pilot", "B"); // replaced
  await clickIf(h, chat, "pilot-send", again);
  assert.deepEqual(h.writes().map((call) => call.payload.text), ["B"]);
});

test("Enter in Pilot's field sends as the arrow does, and nothing while the arrow does not send", async () => {
  const h = harness();
  h.state.engine = (action) => action === "pilot.messages" ? conversation("a", []) : { data: null };
  const chat = h.view({ part: "pilot-chat", host: "a" });
  h.act(chat, () => chat.readPilot(h.cx));
  await flush();
  h.draw(chat); // empty: the arrow does not send
  h.act(chat, () => (chat.inputs.pilot as any).enter(h.cx));
  await flush();
  assert.equal(h.writes().length, 0);
  h.type(chat, "pilot", "Bonjour");
  h.draw(chat);
  h.act(chat, () => (chat.inputs.pilot as any).enter(h.cx));
  await flush();
  assert.deepEqual(h.writes().map((call) => call.payload.text), ["Bonjour"]);
});

test("Enter right after a keystroke, before any drawing, sends as the arrow does", async () => {
  const h = harness();
  h.state.engine = (action) => action === "pilot.messages" ? conversation("a", []) : { data: null };
  const chat = h.view({ part: "pilot-chat", host: "a" });
  h.act(chat, () => chat.readPilot(h.cx));
  await flush();
  h.type(chat, "pilot", "Bonjour"); // no drawing between the keystroke and Enter
  h.act(chat, () => (chat.inputs.pilot as any).enter(h.cx));
  await flush();
  assert.deepEqual(h.writes().map((call) => call.payload.text), ["Bonjour"]);
});

test("the send shows at once: the bubble is pending at the gesture, before any answer of the engine", async () => {
  const h = harness();
  let reads = 0;
  h.state.engine = (action) => {
    if (action === "pilot.messages") { reads++; return reads === 1 ? conversation("a", []) : new Promise(() => {}); } // the reading at the click never answers
    return { data: null };
  };
  const chat = h.view({ part: "pilot-chat", host: "a" });
  h.act(chat, () => chat.readPilot(h.cx));
  await flush();
  h.type(chat, "pilot", "Bonjour");
  await h.click(chat, "pilot-send"); // the reading before the send waits forever
  const tree = h.draw(chat);
  assert.match(textIn(tree), /Bonjour/);
  assert.match(textIn(tree), /envoyé · en attente de Pilote/);
  assert.equal(h.writes().length, 0); // pilot.send not called yet: the reading comes first
});

test("a send the reading at the click refuses takes its bubble back down; the text stays in the field", async () => {
  const h = harness();
  let reads = 0;
  h.state.engine = (action) => {
    if (action === "pilot.messages") { reads++; return reads === 1 ? conversation("a", []) : conversation("a", [], { accepts: false }); }
    return { data: null };
  };
  const chat = h.view({ part: "pilot-chat", host: "a" });
  h.act(chat, () => chat.readPilot(h.cx));
  await flush();
  h.type(chat, "pilot", "Bonjour");
  await h.click(chat, "pilot-send");
  await flush();
  assert.doesNotMatch(textIn(h.draw(chat)), /en attente de Pilote/);
  assert.equal(chat.inputs.pilot.value(), "Bonjour");
  assert.equal(h.writes().length, 0);
});

test("a bubble drawn for the first time fades in: opacity 0 at its first drawing, its own once woken", async () => {
  const h = harness();
  h.state.engine = (action) => action === "pilot.messages" ? conversation("a", []) : { data: null };
  const chat = h.view({ part: "pilot-chat", host: "a" });
  h.act(chat, () => chat.readPilot(h.cx));
  await flush();
  h.type(chat, "pilot", "Bonjour");
  await h.click(chat, "pilot-send"); // acknowledged: shown at once as a pending bubble
  const key = messageKey({ at: "", text: "Bonjour" });
  const first = h.draw(chat);
  assert.equal(find(first, `pilot-msg-${key}`)?.opacity, 0); // drawn once at 0…
  chat.chatArriving.clear(); // …then woken by the timer
  const second = h.draw(chat);
  assert.equal(find(second, `pilot-msg-${key}`)?.opacity, 0.75); // pending: its own opacity, the transition moves it
});

test("while a message waits for Pilot's answer, a live loader says so under the thread", async () => {
  const h = harness();
  h.state.engine = (action) => action === "pilot.messages" ? conversation("a", []) : { data: null };
  const chat = h.view({ part: "pilot-chat", host: "a" });
  h.act(chat, () => chat.readPilot(h.cx));
  await flush();
  h.type(chat, "pilot", "Bonjour");
  await h.click(chat, "pilot-send"); // sent, not read back yet
  const tree = h.draw(chat);
  assert.ok(find(tree, "pilot-spin"), "le loader est dessiné");
  assert.match(textIn(tree), /Pilote répond…/);
});

test("while Pilot's session works, the line under the thread carries the live loader", async () => {
  const h = harness();
  h.state.engine = (action) => action === "pilot.messages" ? conversation("a", [said("human", "t1", "Bonjour")], { session: "working" }) : { data: null };
  const chat = h.view({ part: "pilot-chat", host: "a" });
  h.act(chat, () => chat.readPilot(h.cx));
  await flush();
  const tree = h.draw(chat);
  assert.ok(find(tree, "pilot-spin"), "le loader est dessiné");
  assert.match(textIn(tree), /Pilote réfléchit…/);
});

test("relecture 13 (10): a bubble « envoyé · en attente » of T-1 never shows in T-2's conversation", async () => {
  const h = harness();
  let fresh = false;
  h.state.engine = (action) => action === "pilot.messages" ? (fresh ? conversation("a", [], { conversation: C2 }) : conversation("a", [said("pilot", "t1", "Pour T-1 ?")]))
    : action === "missions.create" ? (fresh = true, opened2) : action === "pilot.send" ? { data: null } : failed;
  const chat = h.view({ part: "pilot-chat", host: "a" });
  h.act(chat, () => chat.readPilot(h.cx));
  await flush();
  h.type(chat, "pilot", "Mardi"); // 1
  await h.click(chat, "pilot-send"); // 2: acknowledged, its transcription late
  assert.match(textIn(h.draw(chat)), /en attente de Pilote/);
  const menu = menuOf(h);
  await h.click(menu, "pilot-fresh-T-2"); // 3, 4
  await h.click(menu, "pilot-fresh-yes-T-2"); // 5
  h.act(chat, () => chat.readPilot(h.cx));
  await flush();
  const shown = textIn(h.draw(chat));
  assert.doesNotMatch(shown, /en attente de Pilote/);
  assert.doesNotMatch(shown, /Mardi/);
});

test("relecture 13 (11): a text the operator erased after a refusal never comes back in a new copy of the chat", async () => {
  const h = harness();
  h.state.engine = (action) => action === "pilot.messages" ? conversation("a", []) : action === "pilot.send" ? refusal("pilot_conversation_unavailable", UNAVAILABLE) : failed;
  h.store.set("console.state", { pilotHost: "a" });
  const chat = h.view({ part: "pilot-chat", host: "a" });
  h.act(chat, () => chat.readPilot(h.cx));
  await flush();
  h.type(chat, "pilot", "Bonjour"); // 1
  await h.click(chat, "pilot-send"); // 2: refused, the text back in the field
  h.type(chat, "pilot", ""); // 3: erased
  const head = h.view({ part: "pilot-head" });
  await h.click(head, "pilot-mode-terminal"); // 4
  await h.click(head, "pilot-mode-chat"); // 5
  const again = h.view({ part: "pilot-chat", host: "a" });
  h.act(again, () => again.readPilot(h.cx));
  await flush();
  h.draw(again);
  assert.equal(again.inputs.pilot.value(), "");
  assert.equal(ledgerOf(h).drafts[key("a", "message", PILOT)], undefined);
  await clickIf(h, again, "pilot-send");
  assert.equal(h.writes().length, 1);
});

test("relecture 13 (12): « Réessayer » acknowledged, the reading of the ticket late: no second tickets.retry", async () => {
  const h = harness();
  const page = developing(h, []);
  page.detail = { ...page.detail, problems: [{ text: "Conflit de branche", retryAt: null }] };
  h.state.engine = (action) => action === "tickets.retry" ? { data: null } : action.endsWith(".list") ? { data: [] } : new Promise(() => {});
  await h.click(page, "retry"); // 1: acknowledged, the reading still on its way
  await clickIf(h, page, "retry"); // 2
  await clickIf(h, page, "retry-from-conversation");
  assert.equal(h.calls.filter((call) => call.action === "tickets.retry").length, 1);
});

test("relecture 13 (12): an acknowledgement of a deposit for another set than the one asked is no success", async () => {
  const h = harness();
  h.store.set("console.state", { pilotHost: "a" });
  h.state.engine = (action, payload) => action === "briefs.push" ? { data: { host: "a", set: "notes" } }
    : { data: { host: "a", set: payload.set, files: payload.set === "notes" ? [{ path: "notes.md", bytes: 1, text: true }] : [] } };
  const menu = h.view({ part: "pilot-menu" });
  await h.act(menu, () => menu.depositBrief("/x/plans", undefined, "a", h.cx)); // « Un brief », plans
  await flush();
  assert.equal(ledgerOf(h).arrived[key("a", "brief", "plans")], undefined);
  assert.equal(L().writeState(ledgerOf(h), key("a", "brief", "plans"), Date.now()), "unsettled");
  assert.doesNotMatch(textIn(h.draw(menu)), /notes\.md/);
});

test("relecture 13 (13): a précision refused by the engine is said as the engine says it, stays readable, and can be removed to validate without it", async () => {
  const h = harness();
  const page = demand(h);
  const engine = h.state.engine;
  const create = createRefusingDetails("T-1", "Un");
  h.state.engine = (action, payload) => action === "missions.create" ? create(payload) : engine(action, payload);
  h.draw(page);
  h.type(page, "request", "Aussi sur mobile"); // 1
  await h.click(page, "validate"); // 2: the précision joins the request
  await h.click(page, "validate"); // 3: Valider: refused
  let tree = h.draw(page);
  assert.equal(h.act(page, () => page.pageNotice()), PRECISION_REFUSED);
  assert.match(textIn(tree), /Aussi sur mobile/); // readable, to copy into Pilot's terminal
  await h.click(page, "precision-drop-0"); // the operator removes it
  tree = h.draw(page);
  assert.doesNotMatch(textIn(tree), /VOS PRÉCISIONS/);
  await h.click(page, "validate"); // validated without it
  assert.deepEqual(h.calls.filter((call) => call.action === "missions.create").map((call) => call.payload.details), [["Aussi sur mobile"], []]);
  assert.ok(ledgerOf(h).arrived[key("a", "opening", "T-1")]);
});

test("relecture 13 (magasin a5): a store whose only odd part is `reads` keeps its unknown send: no second pilot.send", async () => {
  const h = harness();
  const claimed = L().claimWrite(L().NO_WRITES, { host: "a", kind: "message", object: PILOT }, { text: "OK" }, Date.now());
  const ledger = L().patchWrite(claimed.ledger, key("a", "message", PILOT), claimed.attempt, { phase: "unknown", since: Date.now(), marker: null });
  h.store.set("console.writes", { ...ledger, reads: [] });
  h.store.set("console.typed", { [`pilot:a#${PILOT}`]: { text: "OK", from: claimed.attempt } });
  h.state.engine = (action) => action === "pilot.messages" ? conversation("a", [said("human", "t2", "OK")]) : { data: null };
  const chat = h.view({ part: "pilot-chat", host: "a" });
  h.act(chat, () => chat.readPilot(h.cx)); // the first message shows delivered
  await flush();
  await clickIf(h, chat, "pilot-send");
  assert.equal(h.writes().length, 0);
});

test("relecture 13 (magasin b4): a store of another form loses no text once written back: a detail's text, an unplaced id taken", () => {
  const h = harness();
  h.store.set("console.writes", { seq: 0, reads: {}, arrived: {}, drafts: {}, unplaced: { u2: { text: "déjà gardé" } },
    writes: { x: { host: "a", kind: "message", object: "pilot", text: "première réponse", detail: { body: "seconde réponse" } }, y: { body: "troisième réponse" } } });
  h.state.engine = () => new Promise(() => {});
  const chat = h.view({ part: "pilot-chat", host: "a" });
  h.draw(chat);
  const again = textIn(h.draw(h.view({ part: "pilot-chat", host: "a" }))); // read from what the screen wrote back
  for (const text of ["déjà gardé", "première réponse", "seconde réponse", "troisième réponse"]) assert.match(again, new RegExp(text));
});

// ---- relecture 13, à corriger: each blocking journey of the report, its exact gestures replayed through the rendering ----

/** The "+" menu a chat opens, with the props the chat gives it (its host), as Herdr creates it. */
async function plusOf(h: ReturnType<typeof harness>, chat: any) {
  let opened: Record<string, unknown> | undefined;
  H.openOverlay = (spec: { props: Record<string, unknown> }) => { opened = spec.props; return null; };
  await h.click(chat, "pilot-plus");
  assert.ok(opened, "« + » ouvre son menu");
  return h.view({ ...opened, overlay: "o1" });
}
const answersOf = (h: ReturnType<typeof harness>) => h.calls.filter((call) => call.action === "requests.answer").map((call) => [call.payload.host, call.payload.issueKey, call.payload.requestId, call.payload.text]);
const askPort: Request = { ...ask4, id: "5", text: "Quel port ?" };
/** FG-729 (request 4, « Quel jour ? ») and T-2 (request 5, « Quel port ? »), both in development on host a. */
function twoTickets(h: ReturnType<typeof harness>, t2Requests: Request[] = [askPort]) {
  const t2 = { ...developMission(t2Requests), issueKey: "T-2", title: "Ports" };
  h.state.engine = (action, payload) => action === "missions.show" ? { data: payload.issueKey === "T-2" ? t2 : developMission([ask4]) }
    : action === "issues.show" ? { data: payload.key === "T-2" ? { ...issue729, key: "T-2", title: "Ports" } : issue729 }
    : action.endsWith(".list") ? { data: [] } : action === "requests.answer" ? { data: payload.issueKey === "T-2" ? { ...t2, development: { tickets: [], requests: [{ ...askPort, answer: payload.text }] } } : developMission([{ ...ask4, answer: payload.text }]) }
    : failed;
  const page = developing(h);
  page.missions = [{ issueKey: "FG-729", host: "a", title: "Agenda", stage: "develop" }, { issueKey: "T-2", host: "a", title: "Ports", stage: "develop" }];
  page.listsOf("a").missions = page.missions;
  return page;
}

test("relecture 13 (a1): « Mardi » with a final space, sent and read back delivered: the arrow sends it once, as « Mardi », and the field empties", async () => {
  const h = harness();
  let sent = false;
  h.state.engine = (action) => action === "pilot.messages" ? conversation("a", sent ? [said("human", "t2", "Mardi")] : []) : action === "pilot.send" ? (sent = true, { data: null }) : failed;
  const chat = h.view({ part: "pilot-chat", host: "a" });
  h.act(chat, () => chat.readPilot(h.cx));
  await flush();
  h.draw(chat);
  h.type(chat, "pilot", "Mardi "); // 1: pasted with its final space
  await h.click(chat, "pilot-send"); // 2: acknowledged
  h.act(chat, () => chat.readPilot(h.cx)); // the reading shows it delivered
  await flush();
  await clickIf(h, chat, "pilot-send"); // 3
  assert.deepEqual(h.writes().map((call) => call.payload.text), ["Mardi"]);
  assert.equal(chat.inputs.pilot.value(), "");
});

test("relecture 13 (a2): pasted in T-1's field after T-2 was chosen, before the drawing, then Envoyer on T-2: nothing goes to T-2, the text stays T-1's", async () => {
  const h = harness();
  const page = twoTickets(h);
  h.draw(page); // request 4 of FG-729 on screen
  h.act(page, () => page.navigate({ kind: "open", key: "T-2", host: "a" }, h.cx)); // 1: T-2 from the side menu
  h.type(page, "reply", "Mardi"); // 2: pasted in front of the old question, before the drawing
  await flush();
  h.draw(page); // T-2's request 5 on screen
  await clickIf(h, page, "send"); // 3
  assert.deepEqual(answersOf(h), []);
  h.act(page, () => page.navigate({ kind: "open", key: "FG-729", host: "a" }, h.cx));
  await flush();
  h.draw(page);
  assert.equal(page.inputs.reply.value(), "Mardi"); // back on T-1: its text
});

test("relecture 13 (a2): request 5 chosen, then the recommendation of request 4 still drawn: nothing goes to 4", async () => {
  const h = harness();
  const page = developing(h, [{ ...ask4, choices: ["mardi"] }, ask5]);
  h.state.engine = (action) => action === "requests.answer" ? { data: developMission([{ ...ask4, answer: "mardi" }, ask5]) } : action.endsWith(".list") ? { data: [] } : new Promise(() => {});
  const four = h.draw(page); // request 4 and its recommendation on screen
  h.act(page, () => find(four, "request-5")!.click!({}, h.cx)); // 1: request 5 chosen
  await flush();
  await clickIf(h, page, "validate", four); // 2: the recommendation of 4, as drawn before
  assert.deepEqual(answersOf(h), []);
});

test("relecture 13 (a3): a new conversation chosen on T-2 then on T-1: the « Confirmer » still drawn for T-2 opens nothing", async () => {
  const h = harness();
  h.state.engine = (action) => action === "missions.create" ? opened2 : failed;
  const menu = menuOf(h);
  await h.click(menu, "pilot-fresh-T-2"); // 1
  const forT2 = h.draw(menu);
  await clickIf(h, menu, "pilot-fresh-T-1", forT2); // 2: T-1 chosen in the same drawing
  await clickIf(h, menu, "pilot-fresh-yes-T-2", forT2); // 3: T-2's Confirmer, before the drawing
  assert.deepEqual(h.calls.filter((call) => call.action === "missions.create"), []);
});

test("relecture 13 (a4): the « + » of the chat showing A acts on A, though another page published B: a ticket, a brief", async () => {
  const h = harness();
  h.state.engine = (action, payload) => action === "pilot.messages" ? conversation("a", [said("pilot", "t1", "Je suis A.")])
    : action === "missions.create" ? { data: { issueKey: payload.issueKey, host: payload.host, title: "Deux", stage: "prepare" } }
    : action === "briefs.push" ? { data: { host: payload.host, set: "plans" } } : { data: { host: payload.host, set: "plans", files: [] } };
  const issues = [{ key: "T-1", title: "Un", missionStage: "prepare" }, { key: "T-2", title: "Deux" }];
  h.store.set("console.state", { pilotHost: "b", pilotIssues: issues, issuesByHost: { a: issues, b: issues } }); // page B told its state
  const chat = h.view({ part: "pilot-chat", host: "" });
  h.act(chat, () => chat.readPilot(h.cx)); // the chat shows A's messages
  await flush();
  h.draw(chat);
  const menu = await plusOf(h, chat); // 1
  await clickIf(h, menu, "pilot-menu-T-2"); // 2: the homonym
  H.pickFolder = async () => "/x/plans";
  const again = await plusOf(h, chat);
  await clickIf(h, again, "pilot-menu-brief"); // « Un brief », plans
  const hosts = h.calls.filter((call) => call.action === "missions.create" || call.action === "briefs.push").map((call) => [call.action, call.payload.host]);
  assert.deepEqual(hosts, [["missions.create", "a"], ["briefs.push", "a"]]);
});

test("relecture 13 (a5): « L’adresser à la conversation actuelle » never sends to a conversation this view has not shown", async () => {
  const h = harness();
  let fresh = false;
  h.state.engine = (action) => action === "pilot.messages" ? (fresh ? conversation("a", [], { conversation: C2 }) : conversation("a", [said("pilot", "t1", "Pour T-1 : mardi ou jeudi ?")]))
    : action === "missions.create" ? (fresh = true, opened2) : action === "pilot.send" ? { data: null } : failed;
  const issues = [{ key: "T-1", title: "Un", missionStage: "prepare" }, { key: "T-2", title: "Deux" }];
  h.store.set("console.state", { pilotHost: "a", pilotIssues: issues, issuesByHost: { a: issues } });
  const one = h.view({ part: "pilot-chat", host: "a" });
  h.act(one, () => one.readPilot(h.cx));
  await flush();
  h.draw(one);
  h.type(one, "pilot", "Mardi"); // 1: in front of T-1's question
  const menu = await plusOf(h, one); // 2
  await h.click(menu, "pilot-fresh-T-2"); // 3
  await h.click(menu, "pilot-fresh-yes-T-2"); // 4
  const two = h.view({ part: "pilot-chat", host: "a" });
  h.act(two, () => two.readPilot(h.cx)); // only the second view reads T-2's conversation
  await flush();
  h.draw(one);
  await clickIf(h, one, "pilot-rebind"); // 5
  h.draw(one);
  const shownByOne = (one.pilotTalk?.conversation ?? null) as string | null; // what the first view shows at the click
  await clickIf(h, one, "pilot-send"); // 6
  for (const call of h.writes()) assert.ok(call.payload.conversation !== C2 || shownByOne === C2, "never to a conversation the first view did not show");
});

test("relecture 13 (a6): two views, one draft: sent from the second, never again from the first, in either order", async () => {
  for (const order of ["second-then-first", "first-then-second"]) {
    const h = harness();
    let sent = false;
    h.state.engine = (action) => action === "pilot.messages" ? conversation("a", sent ? [said("human", "t2", "Bonjour")] : []) : action === "pilot.send" ? (sent = true, { data: null }) : failed;
    const a = h.view({ part: "pilot-chat", host: "a" });
    const b = h.view({ part: "pilot-chat", host: "a" });
    h.act(a, () => a.readPilot(h.cx));
    h.act(b, () => b.readPilot(h.cx));
    await flush();
    h.draw(a);
    h.type(a, "pilot", "Bonjour"); // 1
    const drawnA = h.draw(a);
    const drawnB = h.draw(b); // B takes the draft up
    const [first, firstTree, second, secondTree] = order === "second-then-first" ? [b, drawnB, a, drawnA] : [a, drawnA, b, drawnB];
    await clickIf(h, first, "pilot-send", firstTree); // 2
    h.act(first, () => first.readPilot(h.cx));
    await flush();
    await clickIf(h, second, "pilot-send", secondTree); // 3: the arrow it drew before
    assert.equal(h.writes().length, 1, order);
  }
});

test("relecture 13 (a7): « Réessayer » acknowledged in A is not sent again from B; nor from a button drawn before the ticket was read unblocked", async () => {
  const h = harness();
  const blocked = { ...developMission([]), problems: [{ ticket: "FG-729", subtask: null, text: "Conflit de branche", retryAt: null }] };
  h.state.engine = (action) => action === "tickets.retry" ? { data: null } : action.endsWith(".list") ? { data: [] } : new Promise(() => {});
  const a = developing(h, []);
  const b = developing(h, []);
  a.detail = blocked;
  b.detail = blocked;
  const inB = h.draw(b);
  await h.click(a, "retry"); // 1: acknowledged, the reading on its way
  await clickIf(h, b, "retry", inB); // 2
  assert.equal(h.calls.filter((call) => call.action === "tickets.retry").length, 1);
  const h2 = harness();
  h2.state.engine = (action) => action === "tickets.retry" ? { data: null } : action === "missions.show" ? { data: developMission([]) } : action.endsWith(".list") ? { data: [] } : failed;
  const one = developing(h2, []);
  one.detail = blocked;
  const before = h2.draw(one);
  await h2.click(one, "retry"); // acknowledged; the reading shows the ticket unblocked
  await clickIf(h2, one, "retry", before); // the button still drawn
  assert.equal(h2.calls.filter((call) => call.action === "tickets.retry").length, 1);
});

test("relecture 13 (b1): a text pasted during the chat's very first reading survives Terminal then Chat, whichever reading answers first", async () => {
  const h = harness();
  const first = deferred();
  const second = deferred();
  let readings = 0;
  h.state.engine = (action) => action === "pilot.messages" ? (++readings === 1 ? first.promise : second.promise) : failed;
  h.store.set("console.state", { pilotHost: "a" });
  const chat = h.view({ part: "pilot-chat", host: "a" });
  h.act(chat, () => chat.readPilot(h.cx));
  h.type(chat, "pilot", "Peux-tu relire la spec ?"); // 1
  const again = h.view({ part: "pilot-chat", host: "a" }); // 2, 3: Terminal, then Chat
  h.act(again, () => again.readPilot(h.cx));
  second.resolve(conversation("a", [])); // the new chat's reading first
  await flush();
  first.resolve(conversation("a", []));
  await flush();
  h.draw(again);
  assert.equal(again.inputs.pilot.value(), "Peux-tu relire la spec ?");
});

test("relecture 13 (b2): a free answer pasted in T-1's field after T-2 was chosen: back on T-1, the text is there", async () => {
  const h = harness();
  const page = twoTickets(h, []); // T-2 has no open request
  h.draw(page);
  h.act(page, () => page.navigate({ kind: "open", key: "T-2", host: "a" }, h.cx)); // 1
  h.type(page, "reply", "Mardi"); // 2: before the drawing
  await flush();
  h.draw(page);
  h.act(page, () => page.navigate({ kind: "open", key: "FG-729", host: "a" }, h.cx)); // 3
  await flush();
  h.draw(page);
  assert.equal(page.inputs.reply.value(), "Mardi");
  assert.deepEqual(answersOf(h), []);
});

test("relecture 13 (b3): a correction typed after a refusal is never replaced by the refused text, after a visit elsewhere and back", async () => {
  const h = harness();
  const page = twoTickets(h);
  const engine = h.state.engine;
  const both = developMission([ask4, ask5]);
  h.state.engine = (action, payload) => action === "requests.answer" ? { error: { code: "failed", message: "Refusé." } }
    : action === "missions.show" && payload.issueKey === "FG-729" ? { data: both } : engine(action, payload);
  page.detail = both;
  h.draw(page);
  h.type(page, "reply", "A"); // 1
  await h.click(page, "send"); // 2, 3: refused
  h.type(page, "reply", "B"); // 4: the correction
  h.act(page, () => page.navigate({ kind: "open", key: "T-2", host: "a" }, h.cx)); // 5
  await flush();
  h.draw(page);
  h.act(page, () => page.navigate({ kind: "open", key: "FG-729", host: "a" }, h.cx));
  await flush();
  h.draw(page);
  assert.equal(page.inputs.reply.value(), "B");
  await h.click(page, "request-5"); // 6
  await h.click(page, "request-4");
  h.draw(page);
  assert.equal(page.inputs.reply.value(), "B");
});

test("relecture 13 (b4): a brief name typed, then a ticket handed to Pilot from the same menu: « + », « Un brief », the folder again give the name back", async () => {
  const h = harness();
  h.state.engine = (action, payload) => action === "briefs.push" ? { error: { code: "invalid_brief_set_name", message: "Nom de jeu invalide." } }
    : action === "missions.create" ? { data: { issueKey: payload.issueKey, host: "a", title: "Deux", stage: "prepare" } } : failed;
  H.pickFolder = async () => "/x/Design notes";
  const issues = [{ key: "T-2", title: "Deux" }];
  h.store.set("console.state", { pilotHost: "a", pilotIssues: issues, issuesByHost: { a: issues } });
  const menu = h.view({ part: "pilot-menu", overlay: "o1", host: "a" });
  menu.briefName = field();
  menu.watch?.("brief", menu.briefName);
  await h.click(menu, "pilot-menu-brief"); // 1, 2: « Un brief », Design notes
  h.draw(menu);
  menu.briefName.type("commande-client", h.cx); // 3
  await h.click(menu, "pilot-menu-T-2"); // 4: handed to Pilot, the menu closes
  const again = h.view({ part: "pilot-menu", overlay: "o2", host: "a" });
  again.briefName = field();
  again.watch?.("brief", again.briefName);
  await h.click(again, "pilot-menu-brief");
  h.draw(again);
  assert.equal(again.briefName.value(), "commande-client");
});

test("relecture 13 (b5): a correction typed in A while B holds the earlier text: whatever B sends, the correction is never lost", async () => {
  const h = harness();
  let sent: string[] = [];
  h.state.engine = (action, payload) => action === "pilot.messages" ? conversation("a", sent.map((text, index) => said("human", `t${index + 2}`, text)))
    : action === "pilot.send" ? (sent = [...sent, payload.text], { data: null }) : failed;
  const a = h.view({ part: "pilot-chat", host: "a" });
  const b = h.view({ part: "pilot-chat", host: "a" });
  h.act(a, () => a.readPilot(h.cx));
  h.act(b, () => b.readPilot(h.cx));
  await flush();
  h.draw(a);
  h.type(a, "pilot", "Avant"); // 1
  const inB = h.draw(b); // 2: B takes it up
  h.type(a, "pilot", "Correction importante"); // 3
  await clickIf(h, b, "pilot-send", inB); // 4
  h.act(b, () => b.readPilot(h.cx));
  await flush();
  const fresh = h.view({ part: "pilot-chat", host: "a" }); // 5: Terminal, then Chat in A
  h.act(fresh, () => fresh.readPilot(h.cx));
  await flush();
  h.draw(fresh);
  assert.ok(sent.includes("Correction importante") || fresh.inputs.pilot.value() === "Correction importante", `la correction est arrivée ou dans le champ (envoyé : ${JSON.stringify(sent)})`);
});

test("relecture 13 (c): a ledger whose `drafts` is of another form keeps its unknown send: once the reading shows it delivered, no second pilot.send", async () => {
  const h = harness();
  const claimed = L().claimWrite(L().NO_WRITES, { host: "a", kind: "message", object: PILOT }, { text: "OK" }, Date.now());
  const ledger = L().patchWrite(claimed.ledger, key("a", "message", PILOT), claimed.attempt, { phase: "unknown", since: Date.now(), marker: null });
  h.store.set("console.writes", { ...ledger, drafts: [] });
  h.store.set("console.typed", { [`pilot:a#${PILOT}`]: { text: "OK", from: claimed.attempt } });
  h.state.engine = (action) => action === "pilot.messages" ? conversation("a", [said("human", "t2", "OK")]) : { data: null };
  const chat = h.view({ part: "pilot-chat", host: "a" });
  h.act(chat, () => chat.readPilot(h.cx));
  await flush();
  await clickIf(h, chat, "pilot-send");
  assert.equal(h.writes().length, 0);
});

test("relecture 13 (c): an engine outside its contract never makes a false success: choices: [null], or a reading of another ticket after an unknown answer", async () => {
  const h = harness();
  const page = developing(h);
  h.state.engine = (action) => action === "requests.answer" ? { data: developMission([{ ...ask4, choices: [null as unknown as string], answer: "mardi" }]) }
    : action === "missions.show" ? new Promise(() => {}) : action.endsWith(".list") ? { data: [] } : failed;
  h.draw(page);
  h.type(page, "reply", "mardi");
  await h.click(page, "send");
  assert.equal(page.inputs.reply.value(), "mardi");
  assert.equal(ledgerOf(h).arrived[key("a", "answer", "FG-729#request:4")], undefined);
  const h2 = harness();
  const other = developing(h2);
  h2.state.engine = (action) => action === "requests.answer" ? unknownOutcome
    : action === "missions.show" ? { data: { ...developMission([{ ...ask4, answer: "mardi" }]), issueKey: "FG-730" } } : action.endsWith(".list") ? { data: [] } : failed;
  h2.draw(other);
  h2.type(other, "reply", "mardi");
  await h2.click(other, "send");
  h2.act(other, () => other.follow(h2.cx));
  await flush();
  assert.equal(other.inputs.reply.value(), "mardi");
  assert.equal(ledgerOf(h2).arrived[key("a", "answer", "FG-729#request:4")], undefined);
});

test("relecture 13 (c): pilot_busy, pilot_lock_error, pilot_send_timeout, pilot_deadline_unavailable: clear refusals, the engine's words, the text kept; the last closes the chat on that host", async () => {
  for (const code of ["pilot_busy", "pilot_lock_error", "pilot_send_timeout", "pilot_deadline_unavailable"]) {
    const h = harness();
    h.state.engine = (action) => action === "pilot.messages" ? conversation("a", []) : action === "pilot.send" ? refusal(code, `Refus ${code}.`) : failed;
    const chat = h.view({ part: "pilot-chat", host: "a" });
    h.act(chat, () => chat.readPilot(h.cx));
    await flush();
    h.draw(chat);
    h.type(chat, "pilot", "Bonjour");
    await h.click(chat, "pilot-send");
    const tree = h.draw(chat);
    assert.equal(chat.inputs.pilot.value(), "Bonjour", code);
    assert.match(textIn(tree), new RegExp(`Refus ${code}`), code);
    assert.equal(phaseOf(h), "free", code);
    if (code === "pilot_deadline_unavailable") assert.equal(find(tree, "pilot-send")?.click, undefined, code);
  }
});

// ---- disposition réelle: a chat Herdr replaced still gets its late answers ----------------------------------------

test("disposition réelle: the late first reading of a chat Herdr replaced never brings its old text back over the correction typed in the new chat", async () => {
  const h = harness();
  const first = deferred();
  let readings = 0;
  h.state.engine = (action) => action === "pilot.messages" ? (++readings === 1 ? first.promise : conversation("a", [])) : { data: null };
  h.store.set("console.state", { pilotHost: "a" });
  const old = h.view({ part: "pilot-chat", host: "" });
  h.act(old, () => old.readPilot(h.cx)); // its first reading, on its way
  h.type(old, "pilot", "Avant"); // 1: typed before any reading
  await old.close(); // 2: Terminal, then Chat: Herdr closes this copy
  const chat = h.view({ part: "pilot-chat", host: "" });
  h.draw(chat);
  assert.equal(chat.inputs.pilot.value(), "Avant"); // the pending text, in the new chat
  h.type(chat, "pilot", "Correction importante"); // 3: corrected there
  first.resolve(conversation("a", [])); // the old copy's reading lands late
  await flush();
  h.act(chat, () => chat.readPilot(h.cx));
  await flush();
  h.draw(chat);
  assert.equal(chat.inputs.pilot.value(), "Correction importante");
  assert.ok(!JSON.stringify(h.store.get("console.typed") ?? {}).includes("Avant"), "l’ancien texte ne revient pas");
  await h.click(chat, "pilot-send");
  assert.deepEqual(h.writes().map((call) => call.payload.text), ["Correction importante"]);
});

test("disposition réelle: a new chat whose first reading shows a new conversation empties its field; erasing that empty field leaves the earlier conversation's text kept", async () => {
  const h = harness();
  const C3 = "00000000-0000-4000-8000-000000000003";
  let current = C1;
  h.state.engine = (action) => action === "pilot.messages" ? conversation("a", [], { conversation: current }) : { data: null };
  h.store.set("console.state", { pilotHost: "a" });
  const old = h.view({ part: "pilot-chat", host: "" });
  h.act(old, () => old.readPilot(h.cx));
  await flush();
  h.draw(old);
  h.type(old, "pilot", "Mardi"); // 1: kept for C1
  await old.close(); // 2: Terminal, then Chat
  current = C3; // forge started a new conversation meanwhile
  const chat = h.view({ part: "pilot-chat", host: "" });
  h.draw(chat); // takes back « Mardi » from the last conversation known
  h.act(chat, () => chat.readPilot(h.cx));
  await flush();
  h.draw(chat);
  assert.equal(chat.inputs.pilot.value(), ""); // C3 shown: « Mardi » is C1's, in the panel of earlier conversations
  h.type(chat, "pilot", ""); // 3: an erasing in a field already empty
  h.draw(chat);
  assert.ok(JSON.stringify(h.store.get("console.typed") ?? {}).includes("Mardi"), "le texte de C1 reste gardé");
});

test("disposition réelle: a text typed in a new chat before any host was known, erased after its reading met another text for that conversation, erases only itself", async () => {
  const h = harness();
  const first = deferred();
  let readings = 0;
  h.state.engine = (action) => action === "pilot.messages" ? (++readings === 2 ? first.promise : conversation("a", [])) : { data: null };
  const old = h.view({ part: "pilot-chat", host: "" });
  h.act(old, () => old.readPilot(h.cx));
  await flush();
  h.draw(old);
  h.type(old, "pilot", "Mardi"); // 1: kept for C1 on a
  await old.close(); // 2: Terminal, then Chat
  h.store.set("console.state", {}); // the page shows no project
  const chat = h.view({ part: "pilot-chat", host: "" });
  h.draw(chat);
  h.act(chat, () => chat.readPilot(h.cx)); // its first reading, on its way
  if (chat.inputs.pilot.value() === "") h.type(chat, "pilot", "Avant"); // 3: typed before any host is known
  first.resolve(conversation("a", []));
  await flush();
  h.draw(chat);
  h.type(chat, "pilot", ""); // 4: erased
  h.draw(chat);
  const kept = JSON.stringify(h.store.get("console.typed") ?? {});
  assert.ok(kept.includes("Mardi"), "le texte de C1 reste gardé");
  assert.ok(!kept.includes("Avant"), "le texte effacé ne revient pas");
});

test("disposition réelle: « Réessayer » unknown, then read unblocked while another gesture went out: the old problem still drawn sends no second tickets.retry", async () => {
  const h = harness();
  const page = developing(h, []);
  page.detail = { ...page.detail, problems: [{ text: "Conflit de branche", retryAt: null }] };
  const reading = deferred();
  h.state.engine = (action) => action === "tickets.retry" ? undefined : action === "missions.show" ? reading.promise : action.endsWith(".list") ? { data: [] } : new Promise(() => {});
  await h.click(page, "retry"); // 1: forge prints nothing; the reading of the ticket is on its way
  page.sends++; // 2: another gesture of this page goes out meanwhile (an answer): that reading will not be drawn
  reading.resolve({ data: { ...page.detail, problems: [] } }); // forge: the retry was carried out
  await flush();
  assert.ok((page.detail.problems?.length ?? 0) > 0); // the problem is still drawn
  await clickIf(h, page, "retry"); // 3
  await clickIf(h, page, "retry-from-conversation");
  assert.equal(h.calls.filter((call) => call.action === "tickets.retry").length, 1);
});

test("disposition réelle: a text typed in an emptied field while the chat shows another project is kept for that project's conversation, not for the host of an unsettled send", async () => {
  const h = harness();
  let host = "a";
  h.state.engine = (action) => action === "pilot.messages" ? conversation(host, [], host === "b" ? { conversation: C2 } : {}) : action === "pilot.send" ? unknownOutcome : { data: null };
  h.store.set("console.state", { pilotHost: "a" });
  const chat = h.view({ part: "pilot-chat", host: "" });
  h.act(chat, () => chat.readPilot(h.cx));
  await flush();
  h.draw(chat);
  h.type(chat, "pilot", "Pour a");
  await h.click(chat, "pilot-send"); // 1: forge does not confirm
  h.type(chat, "pilot", ""); // 2: emptied
  host = "b";
  h.store.set("console.state", { pilotHost: "b" }); // 3: the page opens a ticket of b
  h.act(chat, () => chat.readPilot(h.cx, true));
  await flush();
  h.draw(chat); // b's conversation drawn
  h.type(chat, "pilot", "Mardi"); // 4
  h.draw(chat);
  const typed = (h.store.get("console.typed") ?? {}) as Record<string, { text: string }>;
  assert.equal(typed[`pilot:b#pilot:${C2}`]?.text, "Mardi");
  assert.ok(!Object.entries(typed).some(([key, one]) => key.startsWith("pilot:a#") && one.text === "Mardi"));
});

test("disposition réelle: a text typed for one project before any reading, the chat showing another project first, is kept once, never copied to the other project", async () => {
  const h = harness();
  const late = deferred();
  let readings = 0;
  h.state.engine = (action, payload) => action === "pilot.messages" ? (++readings === 1 ? late.promise : conversation((payload as { host?: string }).host || "b", [], { conversation: C2 })) : { data: null };
  h.store.set("console.state", { pilotHost: "a" });
  const chat = h.view({ part: "pilot-chat", host: "" });
  h.act(chat, () => chat.readPilot(h.cx)); // 1: a reading of a, on its way
  h.store.set("console.state", { pilotHost: "b" }); // 2: the page opens a ticket of b
  h.draw(chat);
  h.type(chat, "pilot", "Correction importante"); // 3: typed before any reading, for b
  late.resolve(conversation("a", [])); // the reading of a lands: the chat shows a
  await flush();
  h.draw(chat);
  h.act(chat, () => chat.readPilot(h.cx, true)); // 4: then b's conversation
  await flush();
  h.draw(chat);
  const copies = Object.entries((h.store.get("console.typed") ?? {}) as Record<string, { text: string }>).filter(([, one]) => one.text === "Correction importante");
  assert.deepEqual(copies.map(([key]) => key), [`pilot:b#pilot:${C2}`]);
});

test("disposition réelle: two texts for one conversation, the field's own erased from the panel: the next keystroke never overwrites the other one", async () => {
  const h = harness();
  const first = deferred();
  let readings = 0;
  h.state.engine = (action) => action === "pilot.messages" ? (++readings === 2 ? first.promise : conversation("a", [])) : { data: null };
  const old = h.view({ part: "pilot-chat", host: "" });
  h.act(old, () => old.readPilot(h.cx));
  await flush();
  h.draw(old);
  h.type(old, "pilot", "Avant"); // 1: kept for C1 on a
  await old.close(); // 2: Terminal, then Chat
  h.store.set("console.state", {}); // the page shows no project
  const chat = h.view({ part: "pilot-chat", host: "" });
  h.draw(chat);
  h.act(chat, () => chat.readPilot(h.cx));
  if (chat.inputs.pilot.value() === "") h.type(chat, "pilot", "Jeudi"); // 3: typed before any host is known
  first.resolve(conversation("a", []));
  await flush();
  h.draw(chat);
  await clickIf(h, chat, "pilot-old-drop-0"); // 4: « Effacer » in the panel of other texts
  h.draw(chat);
  h.type(chat, "pilot", "Correction importante"); // 5
  h.draw(chat);
  assert.ok(JSON.stringify(h.store.get("console.typed") ?? {}).includes("Avant"), "le texte de C1 reste gardé");
});

test("disposition réelle: « L’adresser à la conversation actuelle » in a chat that shows no conversation yet never moves the text to one only a replaced copy read", async () => {
  const h = harness();
  const C3 = "00000000-0000-4000-8000-000000000003";
  let current = C1;
  const refused = deferred();
  let live = true;
  h.state.engine = (action) => action === "pilot.messages" ? (live ? conversation("a", [], { conversation: current }) : new Promise(() => {}))
    : action === "pilot.send" ? refused.promise : { data: null };
  h.store.set("console.state", { pilotHost: "a" });
  const old = h.view({ part: "pilot-chat", host: "" });
  h.act(old, () => old.readPilot(h.cx));
  await flush();
  h.draw(old);
  h.type(old, "pilot", "Pour C1"); // 1
  await h.click(old, "pilot-send"); // 2: on its way
  await old.close(); // 3: Terminal, then Chat
  live = false; // the new chat's own reading stays on its way
  const chat = h.view({ part: "pilot-chat", host: "" });
  h.draw(chat);
  live = true;
  current = C3; // forge opened another conversation meanwhile
  refused.resolve({ error: { code: "pilot_conversation_changed", message: "Une autre conversation." } }); // the replaced copy hears it, and reads C3
  await flush();
  live = false;
  h.draw(chat);
  await clickIf(h, chat, "pilot-rebind"); // 4
  h.draw(chat);
  const typed = (h.store.get("console.typed") ?? {}) as Record<string, { text: string }>;
  assert.equal(typed[`pilot:a#pilot:${C3}`], undefined, "rien n’est adressé à une conversation que ce chat n’a pas montrée");
});

// ---- relecture 14 ------------------------------------------------------------------------------------------------

test("relecture 14 (a): « Reprendre la main » in 5's panel while 4 is drawn, then a paste before the next drawing: the text stays 4's, nothing goes to 5", async () => {
  const h = harness();
  const page = developing(h, [ask4, ask5]);
  h.state.engine = (action) => action === "requests.answer" ? unknownOutcome : action === "missions.show" ? { data: developMission([ask4, ask5]) } : action.endsWith(".list") ? { data: [] } : new Promise(() => {});
  h.draw(page);
  await h.click(page, "request-5"); // 1
  h.draw(page);
  h.type(page, "reply", "9h"); // 2
  await h.click(page, "send"); // 3: unknown, read again: 5 still open
  await flush();
  h.draw(page);
  await h.click(page, "request-4"); // 4
  const tree = h.draw(page);
  assert.match(textIn(tree), /Quel jour/);
  assert.equal(page.inputs.reply.value(), "");
  h.act(page, () => find(tree, "abandon-answer")!.click!({}, h.cx)); // 5: « Reprendre la main » for 5
  h.type(page, "reply", "lundi"); // 6: pasted before the next drawing
  const typed = (h.store.get("console.typed") ?? {}) as Record<string, { text: string }>;
  assert.equal(typed["a/FG-729#request:5"]?.text === "lundi", false, "« lundi » n’est pas rangé sous la 5");
  assert.equal(typed["a/FG-729#request:4"]?.text, "lundi");
  h.draw(page);
  await h.click(page, "request-5"); // 7
  h.draw(page);
  await clickIf(h, page, "send"); // 8
  assert.ok(!h.calls.some((call) => call.action === "requests.answer" && call.payload.text === "lundi"), "« lundi » ne part pas vers la 5");
});

test("relecture 14 (b): « Oui » delivered, Terminal → Chat, « Oui » typed again during the first reading: the new text is kept, and can be sent", async () => {
  const h = harness();
  let delivered = false;
  const reading = deferred();
  let readings = 0;
  h.state.engine = (action) => action === "pilot.messages"
    ? (++readings === 3 ? reading.promise : conversation("a", delivered ? [said("human", "t2", "Oui")] : []))
    : action === "pilot.send" ? (delivered = true, { data: null }) : { data: null };
  h.store.set("console.state", { pilotHost: "a" });
  const old = h.view({ part: "pilot-chat", host: "" });
  h.act(old, () => old.readPilot(h.cx));
  await flush();
  h.draw(old);
  h.type(old, "pilot", "Oui"); // 1
  await h.click(old, "pilot-send"); // 2: delivered
  await flush();
  h.draw(old);
  await old.close(); // 3: Terminal, then Chat
  const chat = h.view({ part: "pilot-chat", host: "" });
  h.draw(chat);
  h.act(chat, () => chat.readPilot(h.cx)); // its first reading, on its way
  h.type(chat, "pilot", "Oui"); // 4: typed again, on purpose
  reading.resolve(conversation("a", [said("human", "t2", "Oui")])); // 5
  await flush();
  h.draw(chat);
  assert.match(JSON.stringify(h.store.get("console.typed") ?? {}), /"Oui"/, "le nouveau « Oui » reste gardé");
  assert.equal(chat.inputs.pilot.value(), "Oui");
  const again = h.view({ part: "pilot-chat", host: "" }); // 6: Terminal → Chat once more
  await chat.close();
  h.draw(again);
  assert.equal(again.inputs.pilot.value(), "Oui"); // 7
  h.act(again, () => again.readPilot(h.cx));
  await flush();
  h.draw(again);
  assert.equal(again.inputs.pilot.value(), "Oui");
  await h.click(again, "pilot-send");
  await flush();
  assert.equal(h.calls.filter((call) => call.action === "pilot.send").length, 2, "le second « Oui » part");
});

test("relecture 14 (b): « Oui » typed again in the new chat after the old « Oui » arrived: the arrow drawn active sends it", async () => {
  const h = harness();
  let delivered = false;
  const reading = deferred();
  let readings = 0;
  h.state.engine = (action) => action === "pilot.messages"
    ? (++readings === 3 ? reading.promise : conversation("a", delivered ? [said("human", "t2", "Oui")] : []))
    : action === "pilot.send" ? (delivered = true, { data: null }) : { data: null };
  h.store.set("console.state", { pilotHost: "a" });
  const old = h.view({ part: "pilot-chat", host: "" });
  h.act(old, () => old.readPilot(h.cx));
  await flush();
  h.draw(old);
  h.type(old, "pilot", "Oui");
  await h.click(old, "pilot-send");
  await flush();
  h.draw(old);
  await old.close();
  const chat = h.view({ part: "pilot-chat", host: "" });
  h.draw(chat);
  h.act(chat, () => chat.readPilot(h.cx));
  h.type(chat, "pilot", "Oui");
  reading.resolve(conversation("a", [said("human", "t2", "Oui")]));
  await flush();
  h.draw(chat);
  await h.click(chat, "pilot-send");
  await flush();
  assert.equal(h.calls.filter((call) => call.action === "pilot.send").length, 2);
});

test("relecture 14 (c): the late probe of project A's chat, back after the page moved to B, neither draws A under B nor touches A's fallback; « + » acts on B", async () => {
  const h = harness();
  const probe = deferred();
  h.state.engine = (action) => action === "pilot.messages" ? probe.promise : { data: null };
  h.store.set("console.state", { pilotHost: "a" });
  h.store.set("console.pilotFallback", { a: true });
  const chat = h.view({ part: "pilot-chat", host: "" });
  h.act(chat, () => chat.probePilot(h.cx)); // 1: A's probe, on its way
  h.store.set("console.state", { pilotHost: "b" }); // 2: the page opens project B
  probe.resolve(conversation("a", [])); // 3: A's probe comes back
  await flush();
  assert.equal(chat.pilotTalk, null, "la conversation de A n’est pas dessinée sous B");
  assert.deepEqual(h.store.get("console.pilotFallback"), { a: true }, "le repli de A n’est pas touché");
  const opened: unknown[] = [];
  (globalThis as unknown as { __herdr: Record<string, unknown> }).__herdr.openOverlay = (spec: unknown) => { opened.push(spec); return null; };
  const tree = h.draw(chat);
  h.act(chat, () => find(tree, "pilot-plus")!.click!({}, h.cx)); // 4
  assert.equal((opened[0] as { props: { host?: string } }).props.host, "b");
});

test("relecture 14 (c): « Le reprendre pour la conversation actuelle » clicked while the new chat still reads moves nothing to the UUID another copy read", async () => {
  const h = harness();
  let renamed = false;
  let stall = false;
  h.state.engine = (action) => action === "pilot.messages" ? (stall ? new Promise(() => {}) : conversation("a", [], renamed ? { conversation: C2 } : {}))
    : action === "missions.create" ? (renamed = true, opened2) : { data: null };
  const chat = h.view({ part: "pilot-chat", host: "a" });
  h.act(chat, () => chat.readPilot(h.cx));
  await flush();
  h.draw(chat);
  h.type(chat, "pilot", "Pour C1"); // 1
  const menu = menuOf(h);
  await h.click(menu, "pilot-fresh-T-2"); // 2, 3
  await h.click(menu, "pilot-fresh-yes-T-2"); // 4
  h.act(chat, () => chat.readPilot(h.cx, true)); // 5: the probe reads C2
  await flush();
  await chat.close(); // 6: Terminal, then Chat
  stall = true;
  const fresh = h.view({ part: "pilot-chat", host: "a" });
  h.act(fresh, () => fresh.readPilot(h.cx)); // its first reading, on its way
  const tree = h.draw(fresh);
  if (find(tree, "pilot-old-take-0")) await h.click(fresh, "pilot-old-take-0"); // 7
  const typed = (h.store.get("console.typed") ?? {}) as Record<string, { text: string }>;
  assert.equal(typed[`pilot:a#pilot:${C2}`], undefined, "rien n’est rangé sous C2 pendant la lecture");
  assert.equal(typed[`pilot:a#pilot:${C1}`]?.text, "Pour C1");
});

test("relecture 14 (c): 4 known answered from here, the reading that proved it not drawn: the page draws 5, and the arrow drawn active for 5 sends to 5", async () => {
  const h = harness();
  const page = developing(h, [ask4, ask5]);
  const reading = deferred();
  let answers = 0;
  h.state.engine = (action) => action === "requests.answer" ? (++answers === 1 ? unknownOutcome : { data: null })
    : action === "missions.show" ? reading.promise : action.endsWith(".list") ? { data: [] } : new Promise(() => {});
  h.draw(page);
  h.type(page, "reply", "mardi"); // 1: for 4
  await h.click(page, "send"); // 2: unknown; the reading of the mission is on its way
  page.sends++; // 3: another gesture of this page went out meanwhile: that reading will not be drawn
  reading.resolve({ data: developMission([{ ...ask4, answer: "mardi" }, ask5]) }); // it proves 4 answered
  await flush();
  const tree = h.draw(page);
  assert.match(textIn(tree), /Quelle heure/); // 5 drawn
  h.type(page, "reply", "9h"); // 4
  h.draw(page);
  await h.click(page, "send"); // 5
  const sent = h.calls.filter((call) => call.action === "requests.answer").map((call) => [call.payload.requestId, call.payload.text]);
  assert.deepEqual(sent, [["4", "mardi"], ["5", "9h"]]);
});

test("relecture 14 (explorateur): a text « Reprendre la main » brings back to an emptied field is kept for its conversation, and its arrow sends it", async () => {
  const h = harness();
  let sends = 0;
  h.state.engine = (action) => action === "pilot.send" ? (++sends === 1 ? unknownOutcome : { data: null }) : action === "pilot.messages" ? conversation("a", []) : failed;
  const chat = h.view({ part: "pilot-chat", host: "a" });
  h.act(chat, () => chat.readPilot(h.cx));
  await flush();
  h.draw(chat);
  h.type(chat, "pilot", "Mardi");
  h.draw(chat);
  await h.click(chat, "pilot-send"); // unknown
  await flush();
  h.type(chat, "pilot", ""); // the operator empties the field
  h.draw(chat);
  await h.click(chat, "abandon-message"); // the text comes back
  h.draw(chat);
  assert.equal(chat.inputs.pilot.value(), "Mardi");
  const typed = (h.store.get("console.typed") ?? {}) as Record<string, { text: string }>;
  assert.equal(typed[`pilot:a#pilot:${C1}`]?.text, "Mardi"); // kept for its conversation, as the field shows it
  await h.click(chat, "pilot-send"); // the arrow drawn active sends it
  await flush();
  assert.equal(h.calls.filter((call) => call.action === "pilot.send").length, 2);
});

test("relecture 14 (explorateur): « L’adresser à la conversation actuelle » when the reading names no conversation moves nothing", async () => {
  const h = harness();
  let named = true;
  h.state.engine = (action) => action === "pilot.messages" ? (named ? conversation("a", []) : { data: { host: "a", session: "idle", accepts: true, truncated: false, messages: [] } }) : failed;
  const chat = h.view({ part: "pilot-chat", host: "a" });
  h.act(chat, () => chat.readPilot(h.cx));
  await flush();
  h.draw(chat);
  h.type(chat, "pilot", "Pour C1");
  named = false; // forge's next reading names no conversation
  h.act(chat, () => chat.readPilot(h.cx, true));
  await flush();
  h.draw(chat);
  await clickIf(h, chat, "pilot-rebind");
  await flush();
  const typed = (h.store.get("console.typed") ?? {}) as Record<string, { text: string }>;
  assert.equal(typed[`pilot:a#pilot:${C1}`]?.text, "Pour C1"); // still the text of C1
  assert.equal(typed["pilot:a#pilot:none"], undefined); // never addressed to « no conversation »
});

test("relecture 14 (explorateur): after « Reprendre la main », the same words TYPED again are a new text: the earlier delivery never erases them; a second click sends them", async () => {
  const h = harness();
  const pilot = { who: "pilot", at: "t0", text: "Bonjour." };
  let shows = false; // forge's readings show the first « Mardi » only later
  let sends = 0;
  h.state.engine = (action) => action === "pilot.send" ? (++sends === 1 ? unknownOutcome : { data: null })
    : action === "pilot.messages" ? conversation("a", shows ? [pilot, { who: "human", at: "t1", text: "Mardi" }] : [pilot]) : failed;
  const chat = h.view({ part: "pilot-chat", host: "a" });
  h.act(chat, () => chat.readPilot(h.cx));
  await flush();
  h.draw(chat);
  h.type(chat, "pilot", "Mardi");
  h.draw(chat);
  await h.click(chat, "pilot-send"); // delivered, but forge says nothing sure
  await flush();
  h.draw(chat);
  await h.click(chat, "abandon-message"); // the operator takes it back
  shows = true;
  h.type(chat, "pilot", "Mardi"); // and types it again
  h.draw(chat);
  await h.click(chat, "pilot-send");
  await flush();
  assert.equal(chat.inputs.pilot.value(), "Mardi"); // never erased by the earlier delivery
  const typed = (h.store.get("console.typed") ?? {}) as Record<string, { text: string }>;
  assert.equal(typed[`pilot:a#pilot:${C1}`]?.text, "Mardi");
  assert.match(textIn(h.draw(chat)), /déjà arrivé/); // and the screen says why it did not go
  assert.equal(sends, 1);
  await h.click(chat, "pilot-send"); // the operator's second click: sent
  await flush();
  assert.equal(sends, 2);
});

test("relecture 14 (explorateur): after « Reprendre la main », the text that came back, untouched, is still recognised as delivered: never sent twice", async () => {
  const h = harness();
  const pilot = { who: "pilot", at: "t0", text: "Bonjour." };
  let shows = false;
  let sends = 0;
  h.state.engine = (action) => action === "pilot.send" ? (++sends, unknownOutcome)
    : action === "pilot.messages" ? conversation("a", shows ? [pilot, { who: "human", at: "t1", text: "Mardi" }] : [pilot]) : failed;
  const chat = h.view({ part: "pilot-chat", host: "a" });
  h.act(chat, () => chat.readPilot(h.cx));
  await flush();
  h.draw(chat);
  h.type(chat, "pilot", "Mardi");
  h.draw(chat);
  await h.click(chat, "pilot-send");
  await flush();
  h.draw(chat);
  await h.click(chat, "abandon-message");
  shows = true;
  h.draw(chat);
  await h.click(chat, "pilot-send"); // the same text, as it came back
  await flush();
  assert.equal(sends, 1);
  assert.equal(chat.inputs.pilot.value(), "");
});

test("relecture 14 (explorateur): two windows on one request: a keystroke in the window left behind never writes over the newer text typed in the other", async () => {
  const h = harness();
  const one = developing(h, [ask4]);
  h.draw(one);
  h.type(one, "reply", "Mardi");
  const two = developing(h, [ask4]); // a second window: the text comes back in its field
  h.draw(two);
  assert.equal(two.inputs.reply.value(), "Mardi");
  h.type(one, "reply", "Jeudi"); // corrected in the first window
  h.type(two, "reply", "Mardi !"); // the second, not drawn again since, takes a keystroke
  const typed = (h.store.get("console.typed") ?? {}) as Record<string, { text: string }>;
  assert.match(typed["a/FG-729#request:4"]?.text ?? "", /Jeudi/); // the newer text stays
  assert.match(typed["a/FG-729#request:4"]?.text ?? "", /Mardi !/); // with the keystrokes of the second window
  assert.match(two.inputs.reply.value(), /Jeudi/); // in sight where the operator types
});

/** Relecture 15 (1): a first text, unknown then taken back; a second one typed and refused before any send; then the first shows. */
async function refusedAfterTakenBack(first: string, second: string, opts: { redraw?: boolean } = {}) {
  const h = harness();
  const pilot = { who: "pilot", at: "t0", text: "Bonjour." };
  let shows = false; // forge's readings show the first text only later
  let accepts = true;
  let sends = 0;
  h.state.engine = (action) => action === "pilot.send" ? (++sends === 1 ? unknownOutcome : { data: null })
    : action === "pilot.messages" ? conversation("a", shows ? [pilot, { who: "human", at: "t1", text: first }] : [pilot], { accepts }) : failed;
  let chat = h.view({ part: "pilot-chat", host: "a" });
  h.act(chat, () => chat.readPilot(h.cx));
  await flush();
  h.draw(chat);
  h.type(chat, "pilot", first);
  h.draw(chat);
  await h.click(chat, "pilot-send"); // 1: delivered, forge says nothing sure
  await flush();
  const sender = ledgerOf(h).writes[key("a", "message", `pilot:${C1}`)]?.attempt; // the attempt that called pilot.send
  assert.ok(sender);
  h.draw(chat);
  await h.click(chat, "abandon-message"); // the operator takes it back
  h.type(chat, "pilot", second); // and types a text
  h.draw(chat);
  accepts = false;
  await h.click(chat, "pilot-send"); // refused by the reading before the send: nothing leaves
  await flush();
  assert.equal(sends, 1);
  if (opts.redraw) {
    const again = h.view({ part: "pilot-chat", host: "a" }); // Herdr replaces the copy: the new one takes the store
    await chat.close();
    chat = again;
    h.draw(chat);
  }
  shows = true;
  accepts = true;
  h.act(chat, () => chat.readPilot(h.cx)); // the poll shows the FIRST text
  await flush();
  render(h, chat);
  return { h, chat, sends: () => sends, sender };
}

for (const [first, second] of [["Oui", "Oui"], ["Lundi", "Mardi"]] as const) {
  for (const redraw of [false, true]) {
    test(`relecture 15 (1): « ${first} » taken back, « ${second} » refused before any send, then « ${first} » arrives: « ${second} » stays and its arrow sends it${redraw ? " (copy replaced)" : ""}`, async () => {
      const { h, chat, sends, sender } = await refusedAfterTakenBack(first, second, { redraw });
      assert.equal(chat.inputs.pilot.value(), second); // never erased by the delivery of the first
      const typed = (h.store.get("console.typed") ?? {}) as Record<string, { text: string }>;
      assert.equal(typed[`pilot:a#pilot:${C1}`]?.text, second);
      assert.equal(ledgerOf(h).drafts[key("a", "message", `pilot:${C1}`)]?.text, second);
      // The arrival is the first attempt's, the one that called pilot.send: never the refused one's.
      const arrived = ledgerOf(h).arrived[key("a", "message", `pilot:${C1}`)];
      assert.equal(arrived?.text, first);
      assert.equal(arrived?.attempt, sender);
      await h.click(chat, "pilot-send"); // the operator's click: the second text goes
      await flush();
      assert.equal(sends(), 2);
    });
  }
}

for (const read of [false, true]) {
  test(`relecture 15 (5): the reading before a send of project A (${read ? "conversation read before" : "nothing read yet"}), failing after the chat closed and the page moved to B, touches neither the layout nor A's fallback`, async () => {
    const h = harness();
    const H = (globalThis as unknown as { __herdr: Record<string, unknown> }).__herdr;
    const sets: unknown[] = [];
    let shown: unknown = consoleLayout("/e/engine.sh", "forge-local-control/a", "pilot", "chat", false, "a");
    H.layout = () => shown;
    H.run = (action: string, payload: { layout?: unknown }) => { if (action === "layout.set") { sets.push(payload.layout); shown = payload.layout; } return null; };
    const before = deferred();
    let readings = 0;
    h.state.engine = (action) => action === "pilot.messages" ? (++readings === 1 && read ? conversation("a", []) : before.promise) : { data: null };
    h.store.set("console.state", { pilotHost: "a" });
    const chat = h.view({ part: "pilot-chat", host: read ? "" : "a" }); // nothing read: only an alias names the host
    if (read) {
      h.act(chat, () => chat.readPilot(h.cx));
      await flush();
    }
    h.draw(chat);
    h.type(chat, "pilot", "Bonjour");
    h.draw(chat);
    h.act(chat, () => chat.sendToPilot("Bonjour", h.cx)); // 1: the reading before the send, on its way
    h.store.set("console.state", { pilotHost: "b" }); // 2: the page opens project B
    shown = consoleLayout("/e/engine.sh", "forge-local-control/b", "pilot", "chat", false, "b");
    sets.length = 0;
    await chat.close(); // Herdr closes A's chat
    await flush(); // the engine's request file is written before the program starts
    assert.equal(readings, read ? 2 : 1, "la lecture d’avant l’envoi est partie");
    before.resolve(failed); // 3: A's reading fails, late
    await flush();
    assert.deepEqual(sets, [], "la disposition n’est pas réinstallée pour A");
    assert.equal(((h.store.get("console.pilotFallback") ?? {}) as Record<string, boolean>).a, undefined, "le repli de A n’est pas touché");
    assert.equal(h.writes().length, 0);
  });
}

test("relecture 15 (R14 c): « Le reprendre » clicked after the new chat's first reading came back, before it is drawn: nothing moves to the conversation this copy never drew", async () => {
  const h = harness();
  let renamed = false;
  let first: ReturnType<typeof deferred> | undefined;
  h.state.engine = (action) => action === "pilot.messages" ? (first ? first.promise : conversation("a", [], renamed ? { conversation: C2 } : {}))
    : action === "missions.create" ? (renamed = true, opened2) : { data: null };
  const chat = h.view({ part: "pilot-chat", host: "a" });
  h.act(chat, () => chat.readPilot(h.cx));
  await flush();
  h.draw(chat);
  h.type(chat, "pilot", "Pour C1"); // 1
  const menu = menuOf(h);
  await h.click(menu, "pilot-fresh-T-2"); // 2, 3
  await h.click(menu, "pilot-fresh-yes-T-2"); // 4
  h.act(chat, () => chat.readPilot(h.cx, true)); // 5: the probe reads C2
  await flush();
  await chat.close(); // 6: Terminal, then Chat
  first = deferred();
  const fresh = h.view({ part: "pilot-chat", host: "a" });
  h.act(fresh, () => fresh.readPilot(h.cx)); // its first reading, on its way
  const tree = h.draw(fresh); // « Lecture de la conversation… », and the text of C1 with « Le reprendre »
  const take = find(tree, "pilot-old-take-0");
  assert.ok(take?.click, "« Le reprendre » est dessiné pendant la lecture");
  first.resolve(conversation("a", [], { conversation: C2 })); // 7: the first reading comes back: C2, not drawn yet
  await flush();
  h.act(fresh, () => take!.click!({}, h.cx)); // 8: the click, on the drawing made before it
  await flush();
  const typed = (h.store.get("console.typed") ?? {}) as Record<string, { text: string }>;
  assert.equal(typed[`pilot:a#pilot:${C2}`], undefined, "rien n’est rangé sous C2 avant que la copie l’ait dessinée");
  assert.equal(typed[`pilot:a#pilot:${C1}`]?.text, "Pour C1");
  assert.equal(h.writes().length, 0);
});

/**
 * Relecture 15 (abandon-tous): two answers of unknown result, of the same kind; the operator's link under ONE of them
 * releases that attempt only. `mutate` injects the defect the explorer's control mutation plays (every unsettled write
 * of the same kind lifted): the scenario must see it.
 */
async function abandonOne(twin: "request" | "host", mutate = false) {
  const h = harness();
  const page = developing(h, twin === "request" ? [ask4, ask5] : [ask4]);
  const onB = { ...developMission([ask4]), host: "b" };
  h.state.engine = (action, payload: any) => action === "requests.answer" ? unknownOutcome
    : action === "missions.show" ? { data: payload?.host === "b" ? onB : page.detail }
    : action === "issues.show" ? { data: { ...issue729, host: payload?.host ?? "a" } } : action.endsWith(".list") ? { data: [] } : failed;
  h.type(page, "reply", "mardi"); // 1: for request 4 of FG-729 on a
  h.draw(page);
  await h.click(page, "send");
  if (twin === "request") {
    await h.click(page, "request-5"); // 2: request 5 of the same ticket, same host
    h.draw(page);
    h.type(page, "reply", "14 h");
  } else {
    page.requestedHost = "b"; // 2: the ticket of the same name on host b
    page.detail = onB;
    h.draw(page);
    h.type(page, "reply", "jeudi");
  }
  h.draw(page);
  await h.click(page, "send");
  const mine = key("a", "answer", "FG-729#request:4");
  const other = twin === "request" ? key("a", "answer", "FG-729#request:5") : key("b", "answer", "FG-729#request:4");
  assert.equal(L().writeState(ledgerOf(h), mine, Date.now()), "unsettled");
  assert.equal(L().writeState(ledgerOf(h), other, Date.now()), "unsettled");
  // 3: back on request 4 of a, the link under its answer, as drawn
  if (twin === "request") await h.click(page, "request-4");
  else { page.requestedHost = "a"; page.detail = developMission([ask4]); }
  const tree = h.draw(page);
  const link = find(find(tree, "answer-way-out-4"), "abandon-answer");
  assert.ok(link?.click, "« Reprendre la main » est dessiné sous la réponse à la 4");
  const proto = Object.getPrototypeOf(page);
  const original = proto.abandonWrite;
  if (mutate) proto.abandonWrite = function (this: unknown, k: string | null, attempt: string) {
    const ledger = ledgerOf(h);
    const kind = k ? ledger.writes[k]?.kind : undefined;
    for (const [one, entry] of Object.entries(ledger.writes) as [string, any][]) if (one !== k && entry.kind === kind) original.call(this, one, entry.attempt);
    return original.call(this, k, attempt);
  };
  try {
    h.act(page, () => link!.click!({}, h.cx));
    await flush();
  } finally {
    proto.abandonWrite = original;
  }
  return { mine: L().writeState(ledgerOf(h), mine, Date.now()), other: L().writeState(ledgerOf(h), other, Date.now()) };
}

for (const twin of ["request", "host"] as const) {
  test(`relecture 15 (abandon-tous): two unknown answers (${twin === "request" ? "requests 4 and 5 of one host" : "FG-729 on hosts a and b"}), the link under one releases that attempt only`, async () => {
    assert.deepEqual(await abandonOne(twin), { mine: "free", other: "unsettled" });
    // The control: the defect « every write of the same kind lifted » is seen by this very scenario.
    assert.deepEqual(await abandonOne(twin, true), { mine: "free", other: "free" });
  });
}

// ---- relecture 16 ------------------------------------------------------------------------------------------------

test("relecture 16 (1): the PILOT tab drawn for A, clicked once the page published B: never B's header over A's terminal; nothing opens, the tab is drawn again", async () => {
  const h = harness();
  const H = (globalThis as unknown as { __herdr: Record<string, unknown> }).__herdr;
  const sets: any[] = [];
  H.terminals = () => [{ address: "a-control/t1", name: "agent", state: "live" }, { address: "b-control/t1", name: "agent", state: "live" }];
  H.run = (action: string, payload: { layout?: unknown }) => { if (action === "layout.set") sets.push(payload.layout); return null; };
  h.store.set("console.pilotModes", { b: "terminal" });
  h.store.set("console.state", { pilotHost: "a", pilotName: "Alpha", projects: [{}, {}] });
  const tabs = h.view({ part: "tabs" });
  const tree = h.draw(tabs);
  h.store.set("console.state", { pilotHost: "b", pilotName: "Bravo", projects: [{}, {}] }); // the page publishes B
  h.act(tabs, () => find(tree, "pilot-tab")!.click!({}, h.cx)); // the click on the drawing made for A
  // Whatever is installed holds one host: its terminal and its header agree.
  for (const layout of sets) assert.equal(pilotInLayout(layout)?.startsWith(`${hostInLayout(layout)}-control/`), true, "le terminal et l’en-tête sont du même projet");
  assert.deepEqual(sets, [], "rien n’est installé depuis un onglet dessiné pour un autre projet");
});

test("Pilote in the side menu: the page opens the Pilot of the project it shows, whatever the menu drew before", async () => {
  const h = harness();
  const H = (globalThis as unknown as { __herdr: Record<string, unknown> }).__herdr;
  const sets: any[] = [];
  H.terminals = () => [{ address: "a-control/t1", name: "agent", state: "live" }, { address: "b-control/t1", name: "agent", state: "live" }];
  H.run = (action: string, payload: { layout?: unknown }) => { if (action === "layout.set") sets.push(payload.layout); return null; };
  h.store.set("console.state", { pilotHost: "a", pilotName: "Alpha", projects: [{}, {}] }); // what the menu drew from
  const page = h.view({ part: "page" });
  page.project = "b";
  h.act(page, () => page.carryOut({ kind: "pilot" }, h.cx));
  assert.equal(sets.length, 1);
  assert.equal(pilotInLayout(sets[0]), "b-control/t1");
  assert.equal(h.store.get("console.tab"), "pilot");
});

/** Relecture 16: a chat whose reading before a send fails; `move` runs while that reading is on its way. */
async function failingBeforeSend(opts: { alias: string; published?: string; move?: (h: ReturnType<typeof harness>) => void }) {
  const h = harness();
  const H = (globalThis as unknown as { __herdr: Record<string, unknown> }).__herdr;
  const sets: unknown[] = [];
  let shown: unknown = consoleLayout("/e/engine.sh", "a-control/t1", "pilot", "chat", false, opts.published ?? "");
  H.layout = () => shown;
  H.terminals = () => [{ address: "a-control/t1", name: "agent", state: "live" }];
  H.run = (action: string, payload: { layout?: unknown }) => { if (action === "layout.set") { sets.push(payload.layout); shown = payload.layout; } return null; };
  const before = deferred();
  let readings = 0;
  h.state.engine = (action) => action === "pilot.messages" ? (++readings === 1 ? conversation("a", []) : before.promise) : { data: null };
  h.store.set("console.state", opts.published ? { pilotHost: opts.published } : {});
  const chat = h.view({ part: "pilot-chat", host: opts.alias });
  h.act(chat, () => chat.readPilot(h.cx)); // the chat reads A
  await flush();
  h.draw(chat);
  h.type(chat, "pilot", "Mardi");
  h.draw(chat);
  h.act(chat, () => chat.sendToPilot("Mardi", h.cx)); // the reading before the send, on its way
  opts.move?.(h);
  await flush(); // the engine's request file is written before the program starts
  assert.equal(readings, 2, "la lecture d’avant l’envoi est partie");
  before.resolve(failed); // it fails
  await flush();
  return { sets, fallback: ((h.store.get("console.pilotFallback") ?? {}) as Record<string, boolean>).a };
}

test("relecture 16 (4): at start, no project published yet, the chat without alias read A: a failing reading before the send puts A's terminal back as fallback", async () => {
  const { sets, fallback } = await failingBeforeSend({ alias: "" });
  assert.equal(fallback, true, "le repli de A est installé");
  assert.equal(sets.length, 1);
  assert.equal(pilotInLayout(sets[0]), "a-control/t1");
});

test("relecture 16 (3): A's chat hidden but still mounted (B chosen in the side menu, never closed): its late failing reading touches neither the layout nor A's fallback", async () => {
  const { sets, fallback } = await failingBeforeSend({ alias: "a", published: "a", move: (h) => h.store.set("console.state", { pilotHost: "b" }) });
  assert.deepEqual(sets, [], "la disposition n’est pas réinstallée pour A");
  assert.equal(fallback, undefined, "le repli de A n’est pas touché");
});

test("Close is offered on an open ticket only, and its success is the engine's null", () => {
  const { closedStatus, contractSuccess } = rest as {
    closedStatus: (status: string) => boolean;
    contractSuccess: (action: string, payload: unknown, data: unknown) => boolean;
  };
  for (const status of ["À faire", "Développement", "PR à fusionner", "Attend votre réponse"]) assert.equal(closedStatus(status), false, status);
  for (const status of ["Terminé", "Annulé"]) assert.equal(closedStatus(status), true, status);
  assert.equal(contractSuccess("tickets.cancel", { issueKey: "T-3" }, null), true);
  assert.equal(contractSuccess("tickets.cancel", { issueKey: "T-3" }, false), false);
});

test("a write's success may carry the runtime's warnings (a Pilot not told): it stays a success, never an unknown outcome", () => {
  const { successEnvelope } = rest as { successEnvelope: (action: string, reply: Record<string, unknown>) => boolean };
  const warnings = [{ code: "pilot-not-told", message: "T-3: the gesture is applied, but the Pilot was not told" }];
  assert.equal(successEnvelope("questions.validate", { data: {}, warnings }), true);
  assert.equal(successEnvelope("pilot.send", { data: null, warnings }), true);
  assert.equal(successEnvelope("requests.answer", { data: {}, warnings: [{ code: 1 }] }), false);
  assert.equal(successEnvelope("pilot.send", { data: null, problems: [] }), false);
});

// ---- the Inbox and the servers' rail ----------------------------------------
const inboxRules = await import(screen) as any;
inboxRules.useOneShotEngine(); // these journeys play their own engine, one action per call

test("the Inbox lists the tickets forge says wait for the human and those a problem stops, the most blocking first", () => {
  const { inboxItems, waitLabel } = inboxRules;
  const items = inboxItems([
    { key: "T-1", host: "a", title: "Un", status: "todo" },
    { key: "T-2", host: "a", title: "Deux", status: "À relire", waits: "review" },
    { key: "T-3", host: "b", title: "Trois", status: "x", waits: "answer", waitingSince: "2026-12-01T09:00:00.000Z" },
    { key: "T-4", host: "b", title: "Quatre", status: "x", problems: [{ text: "Aucun exécuteur" }] },
    { key: "T-5", host: "a", title: "Cinq", status: "x", waits: "held" },
  ]);
  assert.deepEqual(items.map((item: any) => item.issueKey), ["T-4", "T-5", "T-3", "T-2"]);
  assert.deepEqual(items[0].problems, ["Aucun exécuteur"]);
  assert.equal(items[2].since, "2026-12-01T09:00:00.000Z");
  assert.notEqual(items[1].id, items[2].id);
  // A word of a newer forge is shown as it is, never looked up on an object's prototype.
  assert.equal(waitLabel("a-newer-word").text, "a-newer-word");
  assert.equal(waitLabel("constructor").text, "constructor");
});

test("the Inbox groups its notifications by the day they arrived, in this computer's time, and knows a long wait", () => {
  const { waitsLong, inboxDays } = inboxRules;
  const now = new Date(2026, 11, 15, 15, 0).getTime();
  const at = (...parts: [number, number, number, number, number]) => new Date(...parts).toISOString();
  assert.equal(waitsLong(at(2026, 11, 13, 15, 0), now), false);
  assert.equal(waitsLong(at(2026, 11, 12, 15, 0), now), true);
  // One group per day met, those without a readable time first, then from the newest day; the Inbox's order inside each.
  const days = inboxDays([{ id: "week", since: at(2026, 11, 9, 9, 41) }, { id: "none" }, { id: "today", since: at(2026, 11, 15, 14, 32) }, { id: "week-2", since: at(2026, 11, 10, 8, 0) },
    { id: "midnight", since: at(2026, 11, 15, 0, 5) }, { id: "eve", since: at(2026, 11, 14, 23, 50) }, { id: "old", since: at(2026, 11, 8, 9, 41) }, { id: "unread", since: "not a date" }], now);
  assert.deepEqual(days.map((group: any) => group.items.map((item: any) => item.id)), [["none", "unread"], ["today", "midnight"], ["eve"], ["week", "week-2"], ["old"]]);
});

test("Suivi: a role's tools are the one it has and those the host can run; nothing read, nothing said", () => {
  const { memberFacts, forgeFacts, toolChoices } = inboxRules;
  const claude = { agent: "claude", model: null, effort: null };
  const agents = { host: "a", roles: { pilot: claude, dev: { agent: "codex", model: "gpt-x", effort: "high" }, qa: claude }, tickets: {}, credentials: {}, running: { "agent-control": claude } };
  // A role's tools: the one it has, those the host can run, those it cannot; a change leaves the model to its default.
  const choices = toolChoices({ ...agents, credentials: { claude: true, codex: true, opencode: false } }, "dev");
  assert.deepEqual(choices.map((one: any) => [one.tool, one.on, one.held]), [["claude", false, true], ["codex", true, true], ["opencode", false, true]]); // OpenCode runs without a login
  assert.deepEqual(choices[0].next, { agent: "claude", model: null, effort: "high" });
  // Nothing read: nothing said.
  assert.deepEqual(forgeFacts(undefined, undefined), []);
  assert.deepEqual(memberFacts({ name: "agent-executor-1", kind: "executor" }, undefined, undefined), []);
});

test("an Inbox line carries what forge says of the ticket: status, sub-tasks, who works on it, sprint", () => {
  const { inboxItems, subtasksDone } = inboxRules;
  const working = [{ subtask: "T-2.1", executor: "exec-1", kind: "dev" }];
  const [full, bare] = inboxItems([
    { key: "T-2", host: "a", title: "Deux", status: "x", waits: "answer", phase: "dev", subtasks: { ready: 1, inDev: 1, done: 1, cancelled: 2 }, working, sprint: { name: "Sprint 4", state: "active" } },
    { key: "T-3", host: "a", title: "Trois", status: "x", waits: "review" },
  ]);
  assert.equal(full.phase, "dev");
  assert.deepEqual(full.working, working);
  assert.equal(full.sprint, "Sprint 4");
  assert.match(subtasksDone(full.subtasks), /^1\/3 /); // those done over those not cancelled
  // Nothing forge did not say.
  assert.deepEqual(Object.keys(bare).sort(), ["host", "id", "issueKey", "problems", "title", "waits"]);
  assert.equal(subtasksDone(undefined), "");
  assert.equal(subtasksDone({ ready: 0, inDev: 0, done: 0, cancelled: 1 }), "");
});

test("the Plan's header: every executor of the forge with what it holds, from forge's team and nothing guessed", () => {
  const { planExecutors } = inboxRules;
  const member = (name: string, more: object = {}) => ({ name, kind: name === "agent-control" ? "control" : "executor", present: true, session: "idle", mission: null, ...more });
  const team = [member("agent-control"),
    member("agent-executor-1", { session: "working", mission: { kind: "dev", ticket: "T-12", subtask: "T-12.2" } }),
    member("agent-executor-2", { session: "blocked", mission: { kind: "dev", ticket: "T-12", subtask: "T-12.4" } }),
    member("agent-executor-3", { session: "working", mission: { kind: "qa", ticket: "T-7", subtask: "" } }),
    member("agent-executor-4"), member("agent-executor-5", { present: false })];
  const executors = planExecutors(team, "T-12");
  assert.deepEqual(executors.map((one: any) => [one.badge, one.name, one.tone]), [
    ["E1", "exec-1", "working"], ["E2", "exec-2", "human"], ["E3", "exec-3", "elsewhere"], ["E4", "exec-4", "free"], ["E5", "exec-5", "problem"]]);
  assert.deepEqual(executors.slice(0, 3).map((one: any) => one.doing), ["T-12.2", "T-12.4", "T-7"]); // its sub-task here, its ticket elsewhere
  // A QA of this ticket holds no sub-task: its kind is said. The Pilot is never an executor.
  assert.deepEqual(planExecutors([member("agent-executor-1", { session: "working", mission: { kind: "qa", ticket: "T-12", subtask: "" } })], "T-12")[0].doing, "qa");
  // The team not read yet, or unreadable: nothing is drawn from it.
  assert.deepEqual([planExecutors(null, "T-12"), planExecutors(undefined, "T-12")], [[], []]);
});

test("the rail: one per forge host by what tells it apart, its state and what waits there; no entry for all of them", () => {
  const { railModel, onServer } = inboxRules;
  const rail = railModel([{ host: "forge-ai-dev" }, { host: "forge-demo" }], "forge-demo", (host: string) => host === "forge-demo", [{ host: "forge-ai-dev" }, { host: "forge-ai-dev" }]);
  assert.deepEqual(rail.map((entry: any) => [entry.key, entry.on, entry.state, entry.badge]), [
    ["forge-ai-dev", false, "off", 2], ["forge-demo", true, "ok", 0]]);
  // None chosen, or one no longer offered: the first server is the one shown.
  assert.deepEqual(railModel([{ host: "forge-a" }, { host: "forge-b" }], "forge-gone", () => true, []).map((entry: any) => entry.on), [true, false]);
  assert.deepEqual(railModel([{ host: "forge-a" }, { host: "forge-b" }], null, () => true, []).map((entry: any) => entry.on), [true, false]);
  assert.deepEqual(railModel(null, null, () => true, []), []);
  assert.deepEqual([onServer(null, "a"), onServer("a", "a"), onServer("a", "b"), onServer("a", undefined)], [true, true, false, false]);
});

/** Two servers read whole: a waits for an answer on T-2, b has nothing. */
function twoServers(h: ReturnType<typeof harness>, part?: string) {
  const page = h.view(part ? { part } : {}) as any;
  page.projects = [{ host: "forge-a", name: "A", reachable: true }, { host: "forge-b", name: "B", reachable: true }];
  page.project = "forge-a";
  page.listsOf("forge-a").issues = [{ key: "T-1", host: "forge-a", title: "Un", status: "todo" }, { key: "T-2", host: "forge-a", title: "Deux", status: "x", waits: "answer" }];
  page.listsOf("forge-b").issues = [{ key: "T-9", host: "forge-b", title: "Neuf", status: "todo" }];
  page.listsOf("forge-a").missions = []; page.listsOf("forge-b").missions = [];
  page.missions = [];
  page.rebuild();
  return page;
}

test("the Inbox page: the waiting ticket with its reason, counted in the side menu and on the rail; one server at a time, the first until another is chosen", () => {
  const h = harness();
  h.state.engine = () => new Promise(() => {});
  const page = twoServers(h);
  page.page = "inbox";
  const drawn = h.draw(page);
  assert.ok(find(drawn, "console-rail") && find(drawn, "server-forge-a") && find(drawn, "server-forge-b"));
  assert.equal(find(drawn, "server-all"), undefined); // no entry for all of them
  assert.deepEqual([page.server, page.serverNow()], [null, "forge-a"]); // none chosen: the first is the one shown
  assert.match(textIn(find(drawn, "inbox")), /T-2/);
  assert.doesNotMatch(textIn(find(drawn, "inbox")), /T-1|T-9/);
  assert.match(textIn(find(drawn, "nav-inbox")), /^\s*1\s*$/); // a picto: its count only
  assert.match(textIn(find(drawn, "server-forge-a")), /1/);
  assert.ok(find(drawn, "project-0"));
  assert.equal(find(drawn, "project-1"), undefined); // the side menu shows the project of the server shown only
  h.click(page, "server-forge-b");
  assert.equal(page.server, "forge-b");
  assert.equal(page.project, "forge-b");
  const narrowed = h.draw(page);
  assert.equal(find(narrowed, "inbox"), undefined);
  assert.doesNotMatch(textIn(find(narrowed, "nav-inbox")), /1/);
  assert.equal(find(narrowed, "project-0"), undefined); // the side menu shows the chosen server's project only
  assert.match(textIn(find(narrowed, "server-forge-a")), /1/); // what waits on the other server stays counted on the rail
  h.click(page, "server-forge-a");
  assert.deepEqual([page.server, page.project], ["forge-a", "forge-a"]);
  assert.ok(find(h.draw(page), "inbox"));
});

test("the Inbox never says « rien » before the server shown answered: it loads, or says what it could not read", () => {
  const h = harness();
  h.state.engine = () => new Promise(() => {});
  const page = twoServers(h);
  page.page = "inbox";
  // A is the server shown: its list is not read yet, whatever B answered.
  page.listsOf("forge-a").issues = null;
  page.listsOf("forge-b").issues = [];
  page.rebuild();
  assert.match(textIn(h.draw(page)), /Chargement…/);
  assert.doesNotMatch(textIn(h.draw(page)), /Aucun ticket|Rien à traiter/);
  page.listsOf("forge-a").issuesError = "ssh refusé";
  let failed = textIn(h.draw(page));
  assert.match(failed, /ssh refusé/);
  assert.doesNotMatch(failed, /Aucun ticket|Rien à traiter/);
  // A answered an empty list: « rien » is said for A, the reading of a server not shown neither holds it nor is said.
  page.listsOf("forge-a").issuesError = ""; page.listsOf("forge-a").issues = [];
  page.listsOf("forge-b").issues = null; page.listsOf("forge-b").issuesError = "ssh refusé";
  page.rebuild();
  const whole = textIn(h.draw(page));
  assert.match(whole, /Rien à traiter/);
  assert.doesNotMatch(whole, /Chargement…|ssh refusé/);
  // B chosen on the rail: the same rules, for B.
  h.click(page, "server-forge-b");
  failed = textIn(h.draw(page));
  assert.match(failed, /ssh refusé/);
  assert.doesNotMatch(failed, /Aucun ticket|Rien à traiter/);
  page.listsOf("forge-b").issuesError = "";
  assert.match(textIn(h.draw(page)), /Chargement…/);
  assert.doesNotMatch(textIn(h.draw(page)), /Aucun ticket|Rien à traiter/);
});

test("the rail and the side menu are copies: they draw what the page told and send their gestures to it", () => {
  const h = harness();
  h.state.engine = () => new Promise(() => {});
  const page = twoServers(h, "page");
  h.draw(page);
  const told = h.store.get("console.state") as any;
  assert.deepEqual(told.inbox.map((item: any) => item.host), ["forge-a"]);
  assert.equal(told.server, null);
  const rail = h.view({ part: "rail" }) as any;
  const drawn = h.draw(rail);
  assert.match(textIn(find(drawn, "server-forge-a")), /1/);
  h.click(rail, "server-forge-b");
  assert.deepEqual((h.store.get("console.command") as any[]).map((one) => [one.kind, one.host]), [["server", "forge-b"]]);
  assert.equal(rail.server, null); // carried out by the page copy
  // A second gesture sent before the page took the first does not replace it: both are carried out, in order.
  const nav = h.view({ part: "nav" }) as any;
  h.click(nav, "nav-inbox");
  page.takeCommand(h.cx);
  assert.deepEqual([page.server, page.page], ["forge-b", "inbox"]);
  assert.equal(find(h.draw(page), "inbox"), undefined); // forge-b has nothing waiting: forge-a's ticket is not shown
  // A line of another server's project, sent by the menu drawn before the rail's choice was taken: nothing.
  page.page = "issues"; page.server = null; page.project = "forge-a";
  h.click(rail, "server-forge-b");
  h.act(nav, () => nav.navigate({ kind: "project", host: "forge-a", page: "issues" }, h.cx));
  page.takeCommand(h.cx);
  assert.deepEqual([page.server, page.project], ["forge-b", "forge-b"]);
  assert.doesNotMatch(textIn(find(h.draw(page), "issues")), /T-2/);
  // The rail's copy starts nothing of its own: no reading, no timer, no listening to the commands.
  (globalThis as any).consoleStarts = true;
  try {
    const before = h.calls.length;
    h.act(rail, () => rail.init({}, { spawn() { throw new Error("the rail spawned"); }, timer: { every() { throw new Error("the rail set a timer"); } } }));
    assert.equal(h.calls.length, before);
  } finally { delete (globalThis as any).consoleStarts; }
});

test("a server the fresh inventory no longer lists is no longer offered, shown nor counted: the first still offered takes its place", () => {
  const h = harness();
  h.state.engine = () => new Promise(() => {});
  const page = twoServers(h);
  page.server = "forge-a";
  page.freshHosts = ["forge-b"];
  assert.equal(page.serverNow(), "forge-b");
  assert.deepEqual(page.inbox(), []);
  assert.equal(find(h.draw(page), "server-forge-a"), undefined);
  h.click(page, "server-forge-b");
  // The circle of A, from a rail drawn before it left: refused, B stays the server shown and the project on screen.
  page.refused = false;
  page.carryOut({ kind: "server", host: "forge-a" }, { notify() {}, spawn() {} });
  assert.deepEqual([page.refused, page.server, page.serverNow(), page.project], [true, "forge-b", "forge-b", "forge-b"]);
});

test("the side menu: the project of the server shown with its tickets under way, the human's first; a project's line shows its own page, a ticket's line selects the ticket and not its project", async () => {
  const h = harness();
  h.state.engine = () => new Promise(() => {});
  const page = twoServers(h);
  page.missions = [
    { issueKey: "T-2", host: "forge-a", title: "Deux", stage: "develop", phase: "dev", working: [{ subtask: "T-2.1", executor: "agent-executor-1", kind: "dev" }] },
    { issueKey: "T-3", host: "forge-a", title: "Trois", stage: "validate", phase: "human-review", waits: "review" },
    { issueKey: "T-9", host: "forge-b", title: "Neuf", stage: "prepare", phase: "spec" },
  ];
  page.page = "inbox";
  const lit = (el: any) => el.bg === "#2A2B5E";
  let drawn = h.draw(page);
  // No Issues nor Development under a project any more: its tickets under way, the human's first. A is the server
  // shown: B's project and its ticket are not listed.
  assert.equal(find(drawn, "sub-0"), undefined);
  assert.equal(find(drawn, "nav-issues"), undefined);
  assert.deepEqual(textIn(find(drawn, "projects")).match(/T-\d(?![.\d])/g), ["T-3", "T-2"]);
  assert.deepEqual([find(drawn, "project-1"), find(drawn, "menu-mission-forge-b-T-9")], [undefined, undefined]);
  // B chosen on the rail: its project and its ticket, A's no longer.
  h.click(page, "server-forge-b");
  page.page = "inbox";
  drawn = h.draw(page);
  assert.deepEqual(textIn(find(drawn, "projects")).match(/T-\d(?![.\d])/g), ["T-9"]);
  assert.ok(find(drawn, "menu-mission-forge-b-T-9"));
  assert.equal(find(drawn, "project-0"), undefined);
  // A project's line: its own page, of that project; the project is the lit line, not a general entry.
  await h.click(page, "project-1");
  drawn = h.draw(page);
  assert.deepEqual([page.page, page.project, page.scope, lit(find(drawn, "project-1"))], ["issues", "forge-b", "project", true]);
  assert.doesNotMatch(textIn(find(drawn, "project-page")), /T-1|T-2/); // its tickets only
  // A ticket's line: the ticket is selected, its project no longer is.
  h.click(page, "server-forge-a");
  h.draw(page);
  await h.click(page, "menu-mission-forge-a-T-2");
  drawn = h.draw(page);
  assert.deepEqual([page.page, page.requestedHost, lit(find(drawn, "menu-mission-forge-a-T-2")), lit(find(drawn, "project-0")), find(drawn, "project-1")], ["request", "forge-a", true, false, undefined]);
  // From the menu's own copy, a project's line goes to the page copy with the project's page.
  const nav = twoServers(h, "nav");
  h.click(nav, "project-0");
  assert.deepEqual({ ...(h.store.get("console.command") as any[]).at(-1), seq: 0 }, { kind: "project", host: "forge-a", page: "issues", seq: 0 });
  // Suivi is a general entry (of the server shown); no project's line is lit over it.
  await h.click(page, "nav-development");
  drawn = h.draw(page);
  assert.deepEqual([page.page, page.scope, lit(find(drawn, "nav-development")), lit(find(drawn, "project-0"))], ["development", "all", true, false]);
  // A project's line from the Inbox puts its page on screen.
  page.page = "inbox"; page.opened = [];
  await h.click(page, "project-0");
  assert.deepEqual([page.page, page.project, page.scope], ["issues", "forge-a", "project"]);
});

test("who has a ticket in hand: the human first, then a problem, then an agent at work, then the Pilot's preparation, else nobody yet", () => {
  const situationOf = rest.situationOf as (t: Record<string, unknown>) => { tone: string; text: string; since?: string };
  const working = [{ subtask: "T-5.2", executor: "agent-executor-1", kind: "dev" as const }];
  const tone = (t: Record<string, unknown>) => situationOf(t).tone;
  assert.equal(tone({ waits: "review", problems: [{ text: "x" }], working }), "human");
  assert.equal(tone({ problems: [{ text: "x" }], working }), "problem");
  assert.equal(tone({ working, pilot: { state: "working", since: "2026-12-14T00:00:00Z" } }), "working");
  assert.equal(tone({ pilot: { state: "waiting", since: "2026-12-14T00:00:00Z" } }), "working");
  assert.equal(tone({ phase: "dev", working: [] }), "queued");
  // The time is forge's: the wait's for the human, the preparation's for the Pilot; none is made up for an agent.
  assert.equal(situationOf({ waits: "review", waitingSince: "2026-12-06T05:19:25Z" }).since, "2026-12-06T05:19:25Z");
  assert.equal(situationOf({ working }).since, undefined);
  // The proofs left to the human (T-27) ride on the line of a ticket that waits for them, and on no other.
  const text = (t: Record<string, unknown>) => situationOf(t).text;
  assert.notEqual(text({ waits: "review", proofsLeft: 2 }), text({ waits: "review" }));
  assert.notEqual(text({ waits: "review", proofsLeft: 2 }), text({ waits: "review", proofsLeft: 1 }));
  assert.equal(text({ working, proofsLeft: 2 }), text({ working }));
});

test("Suivi: the team of the forge shown, its Pilot first then each executor; one on a mission shows its ticket and opens it, a free one says so", async () => {
  const h = harness();
  h.state.engine = () => new Promise(() => {});
  const page = twoServers(h);
  page.listsOf("forge-a").issues = [
    { key: "T-5", host: "forge-a", title: "Cinq", status: "x", phase: "dev" },
    { key: "T-10", host: "forge-a", title: "Dix", status: "x", phase: "spec", pilot: { state: "working", on: "spec", since: "2026-12-14T00:00:00Z" } },
  ];
  page.listsOf("forge-a").team = [
    { name: "agent-control", kind: "control", present: true, session: "working", mission: null },
    { name: "agent-executor-1", kind: "executor", present: true, session: "working", mission: { kind: "dev", ticket: "T-5", subtask: "T-5.2" } },
    { name: "agent-executor-2", kind: "executor", present: true, session: "none", mission: null },
  ];
  page.page = "development"; page.scope = "all";
  let drawn = h.draw(page);
  assert.ok(find(drawn, "suivi-pilot-forge-a") && find(drawn, "suivi-work-forge-a-T-10")); // the Pilot's preparation, from the ticket
  assert.ok(find(drawn, "suivi-forge-a-agent-executor-1") && find(drawn, "suivi-work-forge-a-T-5"));
  assert.ok(find(drawn, "suivi-forge-a-agent-executor-2"));
  assert.equal(textIn(find(drawn, "suivi-forge-a-agent-executor-2")).includes("T-"), false); // free: no ticket
  // One forge at a time: B's is not drawn under A.
  assert.equal(find(drawn, "suivi-forge-forge-b"), undefined);
  // A ticket clicked: its page.
  await h.click(page, "suivi-work-forge-a-T-5");
  assert.deepEqual([page.page, page.requested, page.requestedHost], ["request", "T-5", "forge-a"]);
  // B chosen on the rail: its team, A's no longer. Not read yet: said, never drawn as an empty team.
  h.click(page, "server-forge-b");
  page.page = "development"; page.scope = "all";
  drawn = h.draw(page);
  assert.ok(find(drawn, "suivi-forge-forge-b"));
  assert.deepEqual([find(drawn, "suivi-forge-forge-a"), find(drawn, "suivi-pilot-forge-a"), find(drawn, "suivi-pilot-forge-b")], [undefined, undefined, undefined]);
  page.listsOf("forge-b").teamError = "ne répond pas";
  drawn = h.draw(page);
  assert.match(textIn(find(drawn, "suivi-forge-forge-b")), /ne répond pas/);
});

test("a project's page: what is under way, then what is to do, what waits for the human first in each", () => {
  const h = harness();
  h.state.engine = () => new Promise(() => {});
  const page = twoServers(h);
  page.listsOf("forge-a").issues = [
    { key: "T-1", host: "forge-a", title: "Un", status: "x", phase: "todo" },
    { key: "T-4", host: "forge-a", title: "Quatre", status: "x", phase: "spec", waits: "split-approval" },
    { key: "T-5", host: "forge-a", title: "Cinq", status: "x", phase: "dev", working: [{ subtask: "T-5.2", executor: "agent-executor-1", kind: "dev" }] },
    { key: "T-3", host: "forge-a", title: "Trois", status: "x", phase: "human-review", waits: "review" },
  ];
  page.rebuild();
  page.page = "issues"; page.scope = "project"; page.project = "forge-a";
  const drawn = h.draw(page);
  const order = (id: string) => textIn(find(drawn, id)).match(/T-\d(?![.\d])/g); // its key, not a sub-task's
  assert.deepEqual(order("project-going"), ["T-3", "T-5"]);
  assert.deepEqual(order("project-todo"), ["T-4", "T-1"]);
});

test("a server that left the fresh inventory is no longer aimed at: the ticket open on it, a gesture sent before, the last server", async () => {
  const h = harness();
  const page = twoServers(h);
  page.project = "forge-b";
  h.state.engine = () => new Promise(() => {});
  page.open("T-2", h.cx, "forge-a"); // a ticket of A, from the Inbox of all, while B is the project
  assert.equal(page.hostOnScreen(), "forge-a");
  h.state.engine = (action: string) => action === "projects.list" ? { data: [{ host: "forge-b", name: "B", reachable: true }] } : new Promise(() => {});
  page.loadProjects(h.cx);
  await flush();
  assert.deepEqual([page.page, page.project, page.hostOnScreen()], ["issues", "forge-b", "forge-b"]);
  // Gestures of a menu drawn before A left bring nothing back.
  page.carryOut({ kind: "project", host: "forge-a" }, h.cx);
  page.carryOut({ kind: "open", key: "T-2", host: "forge-a" }, h.cx);
  assert.deepEqual([page.page, page.project], ["issues", "forge-b"]);
  // The last server leaves: no project is kept on screen.
  h.state.engine = (action: string) => action === "projects.list" ? { data: [] } : new Promise(() => {});
  page.loadProjects(h.cx);
  await flush();
  assert.equal(page.project, undefined);
  assert.equal(find(h.draw(page), "server-forge-b"), undefined);
  assert.equal(page.hostOnScreen(), undefined); // Pilot aims at no alias only remembered
  // The next inventory fails: the alias remembered is not taken back.
  h.state.engine = (action: string) => action === "projects.list" ? { error: { code: "failed", message: "panne" } } : new Promise(() => {});
  page.loadProjects(h.cx);
  await flush();
  assert.deepEqual([page.project, page.hostOnScreen()], [undefined, undefined]);
  assert.doesNotMatch(textIn(h.draw(page)), /T-9|Neuf/);
});

test("the first server installed: what was read without an alias is dropped, a ticket is never counted twice nor kept once handled", async () => {
  const h = harness();
  const waiting = [{ key: "T-7", host: "forge-a", title: "Sept", status: "x", waits: "answer" }];
  let issues: unknown[] = waiting, projects: unknown[] = [];
  let late: ((reply: unknown) => void) | undefined;
  h.state.engine = (action: string, payload: any) => action === "projects.list" ? { data: projects } : action === "issues.list" ? { data: issues } : { data: [] };
  const page = h.view({}) as any;
  page.refresh(h.cx);
  await flush();
  page.refresh(h.cx); // the empty inventory is known: read without an alias
  await flush();
  assert.equal(page.issues.length, 1); // read, without an alias
  projects = [{ host: "forge-a", name: "A", reachable: true }];
  // A reading without an alias still in flight when the alias arrives is not kept either.
  h.state.engine = (action: string, payload: any) => action === "projects.list" ? { data: projects } : action === "issues.list" ? (payload.host ? { data: issues } : new Promise((resolve) => { late = resolve; })) : { data: [] };
  page.readIssues(undefined, h.cx);
  page.refresh(h.cx);
  await flush();
  page.refresh(h.cx);
  await flush();
  late?.({ data: waiting });
  await flush();
  assert.deepEqual(page.inbox().map((item: any) => item.id), [page.inbox()[0]?.id]);
  assert.equal(page.inbox().length, 1);
  issues = [];
  page.refresh(h.cx);
  await flush();
  assert.equal(page.inbox().length, 0);
});

test("the Pilot on screen of a server that left: the Pilot of the project now shown takes its place, nothing typed goes to the one that left", async () => {
  const h = harness();
  const H = (globalThis as unknown as { __herdr: Record<string, unknown> }).__herdr;
  let tree: unknown = null;
  const selects: any[] = [];
  H.terminals = () => [{ address: "forge-a-control/t1", name: "agent", state: "live" }, { address: "forge-b-control/t1", name: "agent", state: "live" }];
  H.layout = () => tree;
  H.run = (action: string, payload: any) => { if (action === "layout.set") tree = payload.layout; if (action === "layout.select") selects.push(payload); return null; };
  const page = twoServers(h, "page");
  h.act(page, () => page.carryOut({ kind: "pilot" }, h.cx));
  assert.deepEqual([pilotInLayout(tree), h.store.get("console.tab")], ["forge-a-control/t1", "pilot"]);
  // A leaves while its Pilot is on screen: B's terminal is the one mounted, with B's name and B as the target told.
  h.state.engine = (action: string) => action === "projects.list" ? { data: [{ host: "forge-b", name: "B", reachable: true }] } : new Promise(() => {});
  h.act(page, () => page.loadProjects(h.cx));
  await flush();
  assert.deepEqual([pilotInLayout(tree), page.hostOnScreen(), h.store.get("console.tab")], ["forge-b-control/t1", "forge-b", "pilot"]);
  // The name over Pilot's page changed with its terminal, before any drawing of the page: never B's terminal under A's name.
  assert.deepEqual([(h.store.get("console.state") as any).pilotHost, (h.store.get("console.state") as any).pilotName], ["forge-b", "B"]);
  // The mode switch still drawn for A, clicked now: A's terminal is not mounted again.
  const head = h.view({ part: "pilot-head" }) as any;
  h.act(head, () => head.setPilotMode("forge-a", "terminal"));
  assert.equal(pilotInLayout(tree), "forge-b-control/t1");
  // « Pilote » for B then a line of A's old menu, before the page took either: A is refused and Pilot stays in front.
  const nav = h.view({ part: "nav" }) as any;
  h.act(nav, () => { nav.navigate({ kind: "pilot" }, h.cx); nav.navigate({ kind: "project", host: "forge-a", page: "issues" }, h.cx); });
  selects.length = 0;
  h.act(page, () => page.takeCommand(h.cx));
  assert.deepEqual([page.project, h.store.get("console.tab"), selects.some((one) => one.child === "console-content")], ["forge-b", "pilot", false]);
  // The last server leaves: the console's page comes back, no Pilot stays in front.
  h.state.engine = (action: string) => action === "projects.list" ? { data: [] } : new Promise(() => {});
  h.act(page, () => page.loadProjects(h.cx));
  await flush();
  assert.equal(h.store.get("console.tab"), "console");
  assert.equal(selects.at(-1)?.child, "console-content");
  // No server is left: the tab strip names no project, and the old switch brings no Pilot back in front.
  h.act(page, () => h.draw(page));
  assert.deepEqual([(h.store.get("console.state") as any).pilotHost, (h.store.get("console.state") as any).pilotName], [undefined, ""]);
  const before = tree;
  h.act(head, () => head.setPilotMode("forge-b", "chat"));
  assert.equal(tree, before);
});

test("Pilote then Inbox, sent before the page took either: the Inbox is the page and the console is the tab in front", () => {
  const h = harness();
  const H = (globalThis as unknown as { __herdr: Record<string, unknown> }).__herdr;
  let tree: unknown = null;
  const runs: any[] = [];
  H.terminals = () => [{ address: "forge-a-control/t1", name: "agent", state: "live" }];
  H.layout = () => tree;
  H.run = (action: string, payload: any) => { if (action === "layout.set") tree = payload.layout; runs.push([action, payload?.child]); return null; };
  h.state.engine = () => new Promise(() => {});
  const page = twoServers(h, "page");
  h.act(page, () => h.draw(page));
  const nav = h.view({ part: "nav" }) as any;
  h.act(nav, () => { h.click(nav, "nav-pilot"); h.click(nav, "nav-inbox"); });
  h.act(page, () => page.takeCommand(h.cx));
  assert.deepEqual([page.page, h.store.get("console.tab")], ["inbox", "console"]);
  assert.deepEqual(runs.filter(([action]) => action === "layout.select").at(-1), ["layout.select", "console-content"]);
});

test("a line still drawn is not followed once its server left or another was chosen; the list of the server shown is honest while it is read", async () => {
  const h = harness();
  h.state.engine = () => new Promise(() => {});
  const page = twoServers(h);
  page.page = "issues";
  h.draw(page);
  // The row of A, clicked after B was chosen on the rail, then after A left the inventory.
  page.server = "forge-b"; page.project = "forge-b";
  page.open("T-2", h.cx, "forge-a");
  assert.deepEqual([page.page, page.hostOnScreen()], ["issues", "forge-b"]);
  page.server = null; page.freshHosts = ["forge-b"];
  page.open("T-2", h.cx, "forge-a");
  assert.equal(page.page, "issues");
  page.freshHosts = ["forge-a", "forge-b"]; page.project = "forge-a";
  // A, the server shown, has not answered while the other answered an empty list: neither « 0 » nor « aucune ».
  page.listsOf("forge-a").issues = null; page.listsOf("forge-b").issues = [];
  let drawn = textIn(h.draw(page));
  assert.match(drawn, /Chargement…/);
  assert.doesNotMatch(drawn, /Rien à faire|Aucun ticket en cours|0 à faire/);
  // Its reading failed: the error is said; the other server's rows are neither listed nor counted in its place.
  page.listsOf("forge-a").issuesError = "ne répond pas";
  page.listsOf("forge-b").issues = [{ key: "T-9", host: "forge-b", title: "Neuf", status: "todo" }];
  drawn = textIn(h.draw(page));
  assert.match(textIn(find(h.draw(page), "project-page")), /ne répond pas/);
  assert.doesNotMatch(drawn, /Chargement…|Rien à faire|Aucun ticket en cours|\d à faire|T-9/);
  // A reading that fails after one that succeeded: its older rows are no longer listed nor counted.
  page.listsOf("forge-a").issues = [{ key: "T-1", host: "forge-a", title: "Un", status: "todo" }];
  drawn = textIn(h.draw(page));
  assert.match(drawn, /ne répond pas/);
  assert.doesNotMatch(drawn, /1 à faire/);
  assert.doesNotMatch(textIn(find(h.draw(page), "project-page")), /T-1/);
  // A ticket opened from the list of B, once chosen: neither Development nor its project's line is lit over it.
  page.listsOf("forge-a").issuesError = "";
  page.carryOut({ kind: "server", host: "forge-b" }, h.cx);
  page.scope = "all";
  page.open("T-9", h.cx, "forge-b");
  const lit = (el: any) => el.bg === "#2A2B5E";
  const shown = h.draw(page);
  assert.deepEqual([page.page, lit(find(shown, "nav-development")), lit(find(shown, "project-1"))], ["request", false, false]); // the ticket's own line is
  // The last server left: the lists are empty, not loading for ever, and no project is named over them.
  page.page = "issues"; page.freshHosts = []; page.project = undefined;
  drawn = textIn(h.draw(page));
  assert.match(drawn, /Rien à faire/);
  assert.doesNotMatch(drawn, /Chargement…|^A /);
});

test("the lists of the server shown: its count waits for its own reading, its failure is said and never another server's; a line without an alias is not followed once the aliases are known", () => {
  const h = harness();
  h.state.engine = () => new Promise(() => {});
  const page = twoServers(h);
  page.missions = null;
  page.listsOf("forge-b").missions = [{ issueKey: "T-9", host: "forge-b", title: "Neuf", stage: "develop" }];
  // The issues of A, the server shown, answered, its list of missions still read: the page is whole, nothing loads.
  // B's ticket is not counted with A's.
  page.listsOf("forge-a").issues = [{ key: "T-1", host: "forge-a", title: "Un", status: "todo" }]; page.listsOf("forge-a").missions = null;
  page.page = "issues";
  let drawn = textIn(h.draw(page));
  assert.match(drawn, /1 à faire/);
  assert.doesNotMatch(drawn, /T-9/);
  assert.doesNotMatch(textIn(find(h.draw(page), "project-page")), /Chargement…/);
  // Each server failed on another list, the other readings on their way: A's failure is said, not « hôte injoignable »
  // nor B's.
  page.listsOf("forge-a").issues = null; page.listsOf("forge-a").issuesError = "panne A"; page.listsOf("forge-a").up = false;
  page.listsOf("forge-b").issues = null; page.listsOf("forge-b").missions = null; page.listsOf("forge-b").missionsError = "panne B"; page.listsOf("forge-b").up = false;
  drawn = textIn(find(h.draw(page), "project-page"));
  assert.match(drawn, /panne A/);
  assert.doesNotMatch(drawn, /injoignable|panne B|Rien à faire|Aucun ticket en cours/);
  // A line drawn by an engine without projects, clicked once the hosts are known by their alias: it could be another project's.
  page.open("T-8", h.cx);
  assert.equal(page.page, "issues");
});


test("Pilot opened for A from an older publication while the rail's choice of B was on its way: B's Pilot is the one mounted, under B's name", () => {
  const h = harness();
  const H = (globalThis as unknown as { __herdr: Record<string, unknown> }).__herdr;
  let tree: unknown = null;
  H.terminals = () => [{ address: "forge-a-control/t1", name: "agent", state: "live" }, { address: "forge-b-control/t1", name: "agent", state: "live" }];
  H.layout = () => tree;
  H.run = (action: string, payload: any) => { if (action === "layout.set") tree = payload.layout; return null; };
  h.state.engine = () => new Promise(() => {});
  const page = twoServers(h, "page");
  h.act(page, () => h.draw(page)); // A is published
  const rail = h.view({ part: "rail" }) as any;
  h.act(rail, () => h.click(rail, "server-forge-b")); // on its way to the page
  const tabs = h.view({ part: "tabs" }) as any;
  h.act(tabs, () => tabs.openPilot("forge-a-control/t1", "Pilot · A")); // the PILOT tab, from what was published
  assert.equal(pilotInLayout(tree), "forge-a-control/t1");
  h.act(page, () => page.takeCommand(h.cx));
  assert.deepEqual([page.project, pilotInLayout(tree), (h.store.get("console.state") as any).pilotHost, h.store.get("console.tab")], ["forge-b", "forge-b-control/t1", "forge-b", "pilot"]);
  // Stable afterwards: nothing brings A's back.
  h.act(page, () => { h.draw(page); page.leavePilot(); });
  assert.equal(pilotInLayout(tree), "forge-b-control/t1");
});

test("a ticket opened without an alias leaves the page once the hosts are known by theirs: nothing is written to another project's ticket of the same key", async () => {
  const h = harness();
  h.state.engine = () => new Promise(() => {});
  const page = h.view({}) as any;
  page.open("T-8", h.cx); // an engine without projects
  assert.deepEqual([page.page, page.requestedHost], ["request", undefined]);
  h.state.engine = (action: string) => action === "projects.list" ? { data: [{ host: "forge-b", name: "B", reachable: true }] } : new Promise(() => {});
  page.loadProjects(h.cx);
  await flush();
  assert.equal(page.page, "issues");
  // An old line of a mission of a server that left, after « Pilote »: refused, and said so to the queue.
  page.freshHosts = ["forge-b"];
  page.refused = false;
  page.carryOut({ kind: "open", key: "T-2", host: "forge-a" }, h.cx);
  assert.deepEqual([page.refused, page.page], [true, "issues"]);
  // One mission's page read while its list is not: the list stays unknown, never an empty one.
  page.listsOf("forge-b").missions = null;
  page.staged({ issueKey: "T-9", host: "forge-b", title: "Neuf", stage: "develop" }, 1);
  assert.equal(page.listsOf("forge-b").missions, null);
});

test("a ticket without an alias is left as soon as aliases are usable, saved ones included; a ticket's Pilot never stays under another project's name", async () => {
  const h = harness();
  const H = (globalThis as unknown as { __herdr: Record<string, unknown> }).__herdr;
  let tree: unknown = null;
  H.terminals = () => [{ address: "forge-a-control/t1", name: "agent", state: "live" }, { address: "forge-b-control/t1", name: "agent", state: "live" }];
  H.layout = () => tree;
  H.run = (action: string, payload: any) => { if (action === "layout.set") tree = payload.layout; return null; };
  h.state.engine = () => new Promise(() => {});
  const old = h.view({}) as any;
  old.open("T-8", h.cx);
  // The discovery fails and the engine serves the aliases it saved: enough to leave the implicit ticket.
  h.state.engine = (action: string) => action === "projects.list" ? { data: [{ host: "forge-b", name: "B", reachable: true }], stale: true } : new Promise(() => {});
  old.loadProjects(h.cx);
  await flush();
  assert.deepEqual([old.projectsStale, old.page], [true, "issues"]);
  // A's terminal mounted under B (the button of A's ticket, clicked after B was chosen): B's takes its place, in terminal mode too.
  h.state.engine = () => new Promise(() => {});
  const page = twoServers(h, "page");
  h.act(page, () => page.carryOut({ kind: "server", host: "forge-b" }, h.cx)); // B chosen on the rail
  assert.deepEqual([page.server, page.project], ["forge-b", "forge-b"]);
  h.act(page, () => { page.openPilot("forge-a-control/t1", "Pilot · A"); page.leavePilot(); });
  assert.equal(pilotInLayout(tree), "forge-b-control/t1");
  // B's Pilot is not seen and the terminal mounted is A's: the console's page comes back rather than A's terminal under B.
  H.terminals = () => [{ address: "forge-a-control/t1", name: "agent", state: "live" }];
  h.act(page, () => { page.openPilot("forge-a-control/t1", "Pilot · A"); page.leavePilot(); });
  assert.equal(h.store.get("console.tab"), "console");
  // Unfolding the project of the ticket on screen keeps that ticket.
  page.open("T-9", h.cx, "forge-b");
  page.opened = [];
  page.carryOut({ kind: "project", host: "forge-b", fold: true }, h.cx);
  assert.deepEqual([page.page, page.requested], ["request", "T-9"]);
});

test("the Valider column: the rebase is said only from forge's team; an executor's badge comes from its name", () => {
  const { rebaseHolder, executorBadge } = inboxRules;
  const member = (name: string, mission: object | null, more: object = {}) => ({ name, kind: name === "agent-control" ? "control" : "executor", present: true, session: "working", mission, ...more });
  const team = [member("agent-control", null), member("agent-executor-1", { kind: "dev", ticket: "T-3", subtask: "T-3.1" }),
    member("agent-executor-2", { kind: "rebase", ticket: "T-3", subtask: "" })];
  assert.equal(rebaseHolder(team, "T-3"), "exec-2");
  // Another ticket's rebase, an absent executor, a team not read: nothing is said.
  assert.deepEqual([rebaseHolder(team, "T-4"), rebaseHolder([member("agent-executor-2", { kind: "rebase", ticket: "T-3", subtask: "" }, { present: false })], "T-3"), rebaseHolder(null, "T-3")],
    [undefined, undefined, undefined]);
  assert.deepEqual(["exec-1", "agent-executor-12", "Pilote", undefined].map(executorBadge), ["E1", "E12", "E", "E"]);
});

test("the macro line: one group per repository, in the order they first appear; one group when forge names none", () => {
  const { macroGroups } = inboxRules;
  const ticket = (id: string, repository?: string) => ({ id, title: id, repository });
  assert.deepEqual(macroGroups([ticket("T-1.1", "acme/api"), ticket("T-1.2", "acme/web"), ticket("T-1.3", "acme/api")]),
    [{ key: "acme/api", name: "api", ids: ["T-1.1", "T-1.3"] }, { key: "acme/web", name: "web", ids: ["T-1.2"] }]);
  assert.deepEqual(macroGroups([ticket("1"), ticket("2")]).map((group: any) => [group.key, group.ids]), [["", ["1", "2"]]]);
  assert.deepEqual(macroGroups([]), []);
});

test("the Plan's lines: a sub-task is on the line of the executor holding it now, else on the first", () => {
  const { laneOf } = inboxRules;
  const atWork = [{ executor: "exec-1", ticketId: "T-1.3" }, { executor: "exec-2", ticketId: "T-1.4" }];
  assert.deepEqual(["T-1.1", "T-1.3", "T-1.4"].map((id) => laneOf(id, atWork)), [0, 0, 1]);
  assert.equal(laneOf("T-1.1", []), 0);
});

test("the rail: each server keeps the page it was left on, the ticket included; a first visit keeps the page shown", () => {
  const h = harness();
  h.state.engine = () => new Promise(() => {});
  const page = twoServers(h, "page");
  const go = (host: string) => h.act(page, () => page.carryOut({ kind: "server", host }, h.cx));
  go("forge-a");
  page.open("T-3", h.cx, "forge-a");
  // First visit of B from a ticket of A: the ticket belongs to A, B shows its project's page.
  go("forge-b");
  assert.deepEqual([page.server, page.page], ["forge-b", "issues"]);
  page.page = "inbox";
  // Back on A: its ticket again. Back on B: its Inbox again.
  go("forge-a");
  assert.deepEqual([page.server, page.page, page.requested, page.requestedHost], ["forge-a", "request", "T-3", "forge-a"]);
  go("forge-b");
  assert.deepEqual([page.server, page.page], ["forge-b", "inbox"]);
  // The server already shown, clicked again: nothing moves.
  go("forge-b");
  assert.deepEqual([page.server, page.page], ["forge-b", "inbox"]);
  // A general page left on A is found again too, and a first visit keeps the page shown.
  go("forge-a");
  page.page = "development";
  go("forge-b");
  go("forge-a");
  assert.equal(page.page, "development");
  page.left.clear();
  go("forge-b");
  assert.equal(page.page, "development");
});

test("A's terminal, alone connected and in terminal mode, does not stay under B once A left; Close names the host the ticket was read from", async () => {
  const h = harness();
  const H = (globalThis as unknown as { __herdr: Record<string, unknown> }).__herdr;
  let tree: unknown = null;
  H.terminals = () => [{ address: "forge-a-control/t1", name: "agent", state: "live" }]; // B has no terminal
  H.layout = () => tree;
  H.run = (action: string, payload: any) => { if (action === "layout.set") tree = payload.layout; return null; };
  h.state.engine = () => new Promise(() => {});
  const page = twoServers(h, "page");
  h.store.set("console.pilotModes", { "forge-a": "terminal" });
  h.act(page, () => page.carryOut({ kind: "pilot" }, h.cx));
  assert.deepEqual([pilotInLayout(tree), h.store.get("console.tab")], ["forge-a-control/t1", "pilot"]);
  h.state.engine = (action: string) => action === "projects.list" ? { data: [{ host: "forge-b", name: "B", reachable: true }] } : new Promise(() => {});
  h.act(page, () => page.loadProjects(h.cx));
  await flush();
  assert.deepEqual([page.hostOnScreen(), h.store.get("console.tab")], ["forge-b", "console"]);
  // Close from a page opened without an alias whose detail said A: the cancel names A, never left to the engine's choice.
  const sent: any[] = [];
  const old = h.view({}) as any;
  h.state.engine = (action: string, payload: any) => { if (action === "tickets.cancel") sent.push(payload); return new Promise(() => {}); };
  old.open("T-8", h.cx);
  old.detail = { issueKey: "T-8", host: "forge-a" };
  old.closing = { key: "T-8", host: "forge-a", phase: "confirm" }; // what the first click keeps: the detail's host
  old.closeTicket("T-8", undefined, h.cx);
  await flush();
  assert.deepEqual(sent, [{ issueKey: "T-8", host: "forge-a" }]);
});

test("Close stays with the project of its first click: void when a later reading names another, refused without any host unless the engine has no inventory", async () => {
  const h = harness();
  const sent: any[] = [];
  h.state.engine = (action: string, payload: any) => { if (action === "tickets.cancel") sent.push(payload); return new Promise(() => {}); };
  const view = h.view({}) as any;
  view.open("T-8", h.cx);
  view.detail = { issueKey: "T-8", host: "forge-a" };
  view.closing = { key: "T-8", host: "forge-a", phase: "confirm" }; // the first click, on A
  view.detail = { issueKey: "T-8", host: "forge-b" }; // a reading without an alias brought B's meanwhile
  view.closeTicket("T-8", undefined, h.cx);
  await flush();
  assert.deepEqual([sent, view.closing], [[], null]);
  // No host known and the inventory merely failed (not an engine without one): nothing is sent.
  view.detail = null; view.issue = null;
  view.projects = null; view.projectsError = "timeout";
  view.closing = { key: "T-8", host: undefined, phase: "confirm" };
  view.closeTicket("T-8", undefined, h.cx);
  await flush();
  assert.deepEqual(sent, []);
});

// T-56, rule 4 (a gesture that sets the QA going again): Replace asks first; without the confirmation, or after a no, nothing is sent.
test("Replace sends ticket.replace only once confirmed, to the project of its first click; a ticket not in review has no such control", async () => {
  const h = harness();
  const sent: any[] = [];
  h.state.engine = (action: string, payload: any) => { if (action === "tickets.replace") sent.push(payload); return new Promise(() => {}); };
  const view = h.view({}) as any;
  view.open("T-8", h.cx);
  view.detail = { issueKey: "T-8", host: "forge-a" };
  view.replaceTicket("T-8", undefined, h.cx); // not asked: nothing
  view.replacing = { key: "T-8", host: "forge-a", phase: "confirm" };
  view.replacing = null; // a no
  view.replaceTicket("T-8", undefined, h.cx);
  await flush();
  assert.deepEqual(sent, []);
  // Offered for a ticket in review, not for one in development.
  assert.equal(view.replaceControl("T-8", undefined, { key: "T-8", status: "En développement" }), undefined);
  assert.notEqual(view.replaceControl("T-8", undefined, { key: "T-8", status: "À relire" }), undefined);
  view.replacing = { key: "T-8", host: "forge-a", phase: "confirm" };
  view.replaceTicket("T-8", undefined, h.cx);
  await flush();
  assert.deepEqual(sent, [{ issueKey: "T-8", host: "forge-a" }]);
});

test("no gesture on a ticket whose readings name two projects, whose project is unknown by alias, or without a host after an empty inventory", async () => {
  const h = harness();
  const view = h.view({}) as any;
  view.open("T-8", h.cx);
  view.issue = { issueKey: "T-8", host: "forge-a" };
  view.detail = { issueKey: "T-8", host: "forge-b" };
  assert.equal(view.ticketProject(), false); // a new attempt is refused as long as they disagree
  view.detail = { issueKey: "T-8", host: "forge-a" };
  assert.equal(view.ticketProject(), "forge-a");
  view.projects = [{ host: "forge-b", name: "B", reachable: true }]; // an inventory from the cache, B alone
  assert.equal(view.ticketProject(), false);
  view.issue = null; view.detail = null; view.firstHost = undefined; // a ticket no reading ever named a project for
  view.projects = []; view.projectsError = "";
  assert.equal(view.ticketProject(), false); // an engine with an inventory, empty: never a cancel without a host
  view.projects = null; view.projectsError = "timeout";
  assert.equal(view.ticketProject(), false);
  view.projectsError = "Action inconnue.";
  assert.equal(view.ticketProject(), undefined); // the older engine keeps its Close
});

test("the first project named for an open ticket stays: a later reading of another one voids Close and the Pilot buttons already drawn", async () => {
  const h = harness();
  const sent: any[] = [];
  h.state.engine = (action: string, payload: any) => { if (action === "tickets.cancel") sent.push(payload); return new Promise(() => {}); };
  const view = h.view({}) as any;
  view.open("T-2", h.cx);
  view.issue = { issueKey: "T-2" }; // an older ticket, without an alias
  view.detail = { issueKey: "T-2", host: "forge-a" };
  const drawn = view.ticketProject();
  assert.equal(drawn, "forge-a");
  assert.equal(view.stillOn("T-2", drawn), true);
  view.detail = { issueKey: "T-2", host: "forge-b" }; // the periodic reading brought B's ticket of the same key
  assert.equal(view.ticketProject(), false);
  assert.equal(view.stillOn("T-2", drawn), false);
  view.closing = { key: "T-2", host: "forge-b", phase: "confirm" };
  view.closeTicket("T-2", undefined, h.cx);
  await flush();
  assert.deepEqual(sent, []);
  // Back on a list: a button drawn for the ticket no longer acts, whatever was read since.
  view.detail = { issueKey: "T-2", host: "forge-a" };
  view.page = "issues";
  assert.equal(view.stillOn("T-2", drawn), false);
  // Opening the ticket again starts from its new readings.
  view.page = "request";
  view.open("T-2", h.cx);
  view.detail = { issueKey: "T-2", host: "forge-b" };
  assert.equal(view.ticketProject(), "forge-b");
});

test("the first project is kept when its reading is accepted, on a tab that never asks for it: B's later reading voids Close", async () => {
  const h = harness();
  const sent: any[] = [];
  h.state.engine = (action: string, payload: any) => { if (action === "tickets.cancel") sent.push(payload); return new Promise(() => {}); };
  const view = h.view({}) as any;
  view.open("T-18", h.cx);
  view.issue = { issueKey: "T-18" }; // an older ticket, without an alias
  view.read({ issueKey: "T-18", host: "forge-a", stage: "request" }); // nothing drawn asks for the project meanwhile
  view.read({ issueKey: "T-18", host: "forge-b", stage: "request" }); // the periodic reading brings B's ticket of the same key
  assert.equal(view.firstHost, "forge-a");
  assert.equal(view.ticketProject(), false);
  view.closing = { key: "T-18", host: "forge-b", phase: "confirm" };
  view.closeTicket("T-18", undefined, h.cx);
  await flush();
  assert.deepEqual(sent, []);
});

test("an OpenCode conversation (ses_…) is named like a UUID: the chat sends to it", () => {
  const read = rest.readConversation as (data: { conversation?: unknown }) => string | null;
  assert.equal(read({ conversation: "ses_dae04f0dbffeGRmJjhXj1aqZ8U" }), "ses_dae04f0dbffegrmjjhxj1aqz8u");
  assert.equal(read({ conversation: "01A25094-A6FF-7CC0-8F20-29AFEC8AB18D" }), "01a25094-a6ff-7cc0-8f20-29afec8ab18d");
  assert.equal(read({ conversation: "ses_short" }), null);
});

// Pilot's field holds several lines: on Enter it may put a new line in itself, which the send takes back out.
test("a new line the field put in on Enter is told apart from any other change", () => {
  assert.equal(newLineAdded("Bonjour", "Bonjour\n"), true);
  assert.equal(newLineAdded("Bon jour", "Bon\n jour"), true);
  assert.equal(newLineAdded("Bonjour", "Bonjours"), false);
  assert.equal(newLineAdded("Bonjour", "Bonjour\n\n"), false);
  assert.equal(newLineAdded("", "\n"), true);
});

test("a thread at its end stays there when the field under it grows; one gone up in the history is left", () => {
  // The distance is the one of the last drawing, before the layout: what the content gains or loses meanwhile does not count.
  assert.equal(wasAtEnd(0, 600, 520), true);
  assert.equal(wasAtEnd(20, 600, 520.5), true); // the margin of the end, a height not rounded
  assert.equal(wasAtEnd(21, 600, 520), false);
  assert.equal(wasAtEnd(80, 600, 520), false); // 80 px up, whatever the content became (2,000 px, then 1,940)
  assert.equal(wasAtEnd(400, 600, 520), false);
  assert.equal(wasAtEnd(0, 520, 600), false); // the thread gains height: nothing to bring back
  assert.equal(wasAtEnd(0, 600, 600), false);
});

test("the thread's size changes: a thread at its end is brought back, a reader gone up is left, whatever the content does", () => {
  const h = harness();
  const cx = { notify() {} };
  const at = (n: number) => new Date(Date.UTC(2026, 0, 2, 3, 0, n)).toISOString();
  const start = (away: number, content = 2000) => {
    const chat = h.view({ part: "pilot-chat", host: "a" });
    chat.pilotTalk = { session: "idle", messages: Array.from({ length: 100 }, (_, n) => ({ who: n % 2 ? "pilot" : "human", at: at(n), text: `m${n}` })) };
    const g = { content, height: 600, top: content - 600 - away, moves: 0 };
    chat.chatScroll = { offset: () => ({ y: g.top }), viewport_size: () => ({ height: g.height }), content_size: () => ({ height: g.content }), scroll_to_item: () => { g.moves++; } };
    chat.chatResized({ width: 800, height: 600 }, cx); // the first size: nothing to compare
    h.draw(chat);
    const resize = (content: number, height: number) => { g.content = content; g.height = height; chat.chatResized({ width: 800, height }, cx); return g.moves; };
    return { chat, g, resize };
  };
  assert.equal(distanceFromEnd(start(80).chat.chatScroll), 80); // the stand-in handle reads as the real one
  // The field grows while the content changes: both end 100 px from the end, and are told apart by where they were.
  assert.equal(start(80).resize(1940, 520), 0);
  assert.equal(start(0).resize(2020, 520), 1);
  assert.equal(start(20).resize(2000, 520.5), 1);
  assert.equal(start(20.5).resize(2000, 520.5), 0);
  // A wheel up of 40 px, short of the button (no drawing), then the window shrinks: the reader is left there.
  const up = start(0);
  up.chat.chatWheel(40, cx);
  up.g.top -= 40;
  assert.equal(up.resize(2000, 520), 0);
  // A short thread stops at its top: 10 px of travel, whatever the wheel asked, is still at the end.
  const short = start(0, 610);
  short.chat.chatWheel(40, cx);
  short.g.top = 0;
  assert.equal(short.resize(610, 520), 1);
  // The same size again, more height, a first size: nothing moves; and a move is not made twice.
  const still = start(0);
  assert.equal(still.resize(2000, 600), 0);
  assert.equal(still.resize(2000, 680), 0);
  assert.equal(still.resize(2000, 600), 1);
  assert.equal(still.resize(2000, 600), 1);
});

test("Issues: the sprint under way first in backlog order, then the one to come, then the tickets outside any sprint", () => {
  const issueSections = more.issueSections as (issues: object[]) => { title: string | null; issues: { key: string }[] }[];
  // The sections' order and content; their headings' words are how the page looks.
  const keys = (sections: ReturnType<typeof issueSections>) => sections.map((s) => s.issues.map((i) => i.key));
  // No sprint anywhere: the list as forge gives it, without a heading.
  assert.equal(issueSections([{ key: "T-2" }, { key: "T-1" }])[0]!.title, null);
  assert.deepEqual(keys(issueSections([{ key: "T-2" }, { key: "T-1" }])), [["T-2", "T-1"]]);
  const active = { name: "S12", state: "active" }, next = { name: "S13", state: "planned" };
  assert.deepEqual(keys(issueSections([
    { key: "T-1" }, { key: "T-2", sprint: next, rank: "a" }, { key: "T-3", sprint: active, rank: "b" },
    { key: "T-4", sprint: active, rank: "B" }, { key: "T-5", sprint: active }, { key: "T-6" },
  ])), [["T-4", "T-3", "T-5"], ["T-2"], ["T-1", "T-6"]]);
  // Two projects: one sprint each.
  assert.deepEqual(keys(issueSections([{ key: "A-1", host: "a", sprint: active }, { key: "B-1", host: "b", sprint: active }])), [["A-1"], ["B-1"]]);
});

test("Briefs: a folder's main document and its title come from its files, its tickets and its state from forge's tickets alone", async () => {
  const { mainDocument, briefTitle, ticketsOfBrief, briefState } = inboxRules;
  const files = [
    { path: "maquette.html", bytes: 68458, text: true }, { path: "brief.md", bytes: 4959, text: true },
    { path: "maquette-phase.png", bytes: 238981, text: false }, { path: "plan.pdf", bytes: 10, text: false },
  ];
  // The Markdown file first, whatever the order; without one, the first text; none for images alone.
  assert.equal(mainDocument(files), "brief.md");
  assert.equal(mainDocument([files[0]!]), "maquette.html");
  assert.equal(mainDocument([files[2]!]), undefined);
  assert.equal(briefTitle("intro\n# Console : la page\n\n## Ce qu'on veut"), "Console : la page");
  assert.equal(briefTitle("## Pas de titre"), undefined);
  const tickets = [
    { key: "T-1", title: "a", status: "done", paths: ["shop/stories/1.md"] },
    { key: "T-2", title: "b", status: "dev", paths: ["shop/stories/2.md", "notes/x.md"] },
    { key: "T-3", title: "c", status: "cancelled", paths: ["old/a.md"] },
  ];
  assert.deepEqual(ticketsOfBrief("shop", tickets).map((t: { key: string }) => t.key), ["T-1", "T-2"]);
  assert.deepEqual(ticketsOfBrief("sho", tickets), []); // a name that only begins another's
  assert.equal(briefState("shop", tickets), "open");
  assert.equal(briefState("old", tickets), "done");
  assert.equal(briefState("nothing", tickets), "none");
});

test("Briefs: a ticket's briefs come from the list of tickets; a line of an older host, without the field, is counted and never read as no brief", async () => {
  const { briefTicketsOf } = await import("../workstation/console/engine/forge.ts");
  const line = (id: string, briefs?: unknown) => ({ id, title: id, status: "dev", ...(briefs === undefined ? {} : { briefs }) });
  const read = briefTicketsOf([line("T-1", ["shop/a.md", "../escape"]), line("T-2", []), line("T-3"), line("T-4", ["notes/b.md"])]);
  assert.deepEqual(read.tickets.map((one: any) => [one.key, one.paths]), [["T-1", ["shop/a.md"]], ["T-4", ["notes/b.md"]]]);
  assert.equal(read.unread, 1);
});

test("A title's pin makes its page a tab of the strip, a second click takes it away; the tab is lit on its page only", () => {
  const { togglePin, pinsOf, pinShown } = inboxRules;
  const inbox = { label: "INBOX", go: { kind: "show", page: "inbox" } }, ticket = { label: "T-3", go: { kind: "open", key: "T-3", host: "forge-local" } };
  assert.deepEqual(togglePin([], inbox), [inbox]);
  assert.deepEqual(togglePin([inbox, ticket], inbox), [ticket]);
  assert.deepEqual(togglePin([inbox], ticket), [inbox, ticket]);
  // What is kept is read back with care: another shape is left out, Pilot is never a pin.
  assert.deepEqual(pinsOf([inbox, { label: "x" }, null, { label: "P", go: { kind: "pilot" } }, "t"]), [inbox]);
  assert.deepEqual(pinsOf(undefined), []);
  const state = { page: "request", requested: "T-3", requestedHost: "forge-local", project: "forge-local" };
  assert.equal(pinShown(ticket, state), true);
  assert.equal(pinShown(ticket, { ...state, requestedHost: "forge-ai-dev" }), false);
  assert.equal(pinShown(inbox, state), false);
  assert.equal(pinShown(inbox, { ...state, page: "inbox" }), true);
  assert.equal(pinShown(inbox, undefined), false);
});

test("a ticket done or cancelled is read, never handed to Pilot: no Valider, and nothing is sent", async () => {
  const h = harness();
  h.state.engine = () => ({ data: [] });
  const page = h.view({ part: "page" });
  Object.assign(page, { page: "request", requested: "T-1", requestedHost: "a", opens: 1 });
  page.issue = { key: "T-1", host: "a", title: "Un", status: "À faire", description: "" };
  assert.ok(find(h.draw(page), "validate"), "un ticket à faire se valide");
  assert.ok(find(h.draw(page), "ticket-close"), "et se clôt");
  // Cancelled with a request left open: forge's own status closes it, whatever its label says; then the label alone (an older engine).
  for (const closed of [{ status: "Attend votre réponse", phase: "cancelled" }, { status: "Attend votre réponse", phase: "done" }, { status: "Annulé" }]) {
    page.issue = { key: "T-1", host: "a", title: "Un", description: "", ...closed };
    const drawn = h.draw(page);
    assert.equal(find(drawn, "validate"), undefined);
    assert.equal(find(drawn, "ticket-close"), undefined);
    h.act(page, () => page.validate(h.cx));
    await flush();
  }
  assert.deepEqual(h.calls.filter((call) => call.action === "missions.create"), []);
  // A précision typed before the ticket was closed stays in sight, to be copied.
  page.issue = { key: "T-1", host: "a", title: "Un", status: "À faire", description: "" };
  h.draw(page);
  h.type(page, "request", "Pour mardi");
  h.draw(page);
  page.issue = { ...page.issue, status: "Annulé", phase: "cancelled" };
  assert.match(textIn(h.draw(page)), /Pour mardi/);
});

test("a ticket cancelled while its opening is unknown keeps the two ways out, then says it is closed", async () => {
  const h = harness();
  const page = h.view({ part: "page" });
  Object.assign(page, { page: "request", requested: "T-1", requestedHost: "a" });
  page.issue = { key: "T-1", host: "a", title: "Un", status: "À faire", description: "" };
  h.state.engine = (action) => action === "missions.create" ? unknownOutcome : failed;
  await h.click(page, "validate");
  page.issue = { ...page.issue, status: "Attend votre réponse", phase: "cancelled" }; // read again, cancelled meanwhile
  const unsettled = h.draw(page);
  assert.ok(find(unsettled, "recheck-opening") && find(unsettled, "abandon-opening"));
  assert.equal(find(unsettled, "request-closed"), undefined);
  const reads = () => h.calls.filter((call) => call.action === "issues.show").length;
  const before = reads();
  await h.click(page, "recheck-opening"); // Relire reads the ticket again, closed or not
  assert.equal(reads(), before + 1);
  page.issue = { key: "T-1", host: "a", title: "Un", description: "", status: "Attend votre réponse", phase: "cancelled" };
  await h.click(page, "abandon-opening");
  const after = h.draw(page);
  assert.ok(find(after, "request-closed"));
  assert.equal(find(after, "validate"), undefined);
});

test("a brief folder open on a server gives way to the list once another server is chosen", () => {
  const h = harness();
  h.state.engine = () => new Promise(() => {});
  const page = twoServers(h);
  page.page = "briefs";
  page.server = "forge-a"; page.project = "forge-a";
  page.briefOpen = { host: "forge-a", set: "shop" };
  assert.ok(find(h.draw(page), "brief-doc"));
  h.act(page, () => page.carryOut({ kind: "server", host: "forge-b" }, h.cx));
  assert.equal(page.briefOpen, null);
  assert.equal(find(h.draw(page), "brief-doc"), undefined);
  assert.ok(find(h.draw(page), "briefs-list"));
  // The last server gone from the inventory: no folder of it stays on screen.
  page.briefOpen = { host: "forge-b", set: "shop" };
  assert.ok(find(h.draw(page), "brief-doc"));
  page.projects = [];
  assert.equal(find(h.draw(page), "brief-doc"), undefined);
});

test("the Plan's arrows ask the scroll for the column beside the one shown, in the copy that draws the page", async (t) => {
  const { planScrollFor } = inboxRules as unknown as { planScrollFor: (part: string | undefined) => unknown };
  const H = (globalThis as unknown as { __herdr: Record<string, unknown> }).__herdr;
  const h = harness();
  h.state.engine = () => ({ data: [] });
  const asked: number[] = [];
  H.scrollHandleNew = () => ({ scroll_to_item: (index: number) => asked.push(index) });
  t.after(() => { delete H.scrollHandleNew; });
  // The handle is made for the copy that draws the page, as `init` asks it; the menu and the strip have none.
  assert.deepEqual([planScrollFor("nav"), planScrollFor("tabs")], [null, null]);
  const page = developing(h, []);
  page.planScroll = planScrollFor("page");
  assert.equal(find(h.draw(page), "develop-board")?.scroll, page.planScroll, "le tableau du plan suit cette poignée"); // opened: the column the ticket stands at
  await h.click(page, "develop-right");
  await h.click(page, "develop-left");
  assert.deepEqual(asked, [1, 2, 1]);
});

// ---------------------------------------------------------------- the project's settings: the preview's launch list

type LaunchList = { setup: { name: string; dir?: string; run: string }[]; services: { name: string; dir?: string; run: string; url?: string; ports?: number[] }[] };
type LaunchForm = { setup: { name: string; dir: string; run: string }[]; services: { name: string; dir: string; run: string; url: string; ports: string }[] };
const { launchOfForm, formOfLaunch } = rest as {
  launchOfForm: (form: LaunchForm) => { launch: LaunchList } | { error: string };
  formOfLaunch: (list: LaunchList | null) => LaunchForm;
};
const LAUNCH: LaunchList = {
  setup: [{ name: "install", run: "pnpm install --frozen-lockfile" }],
  services: [{ name: "Web", dir: "apps/web", run: "pnpm dev", url: "http://localhost:3000/" }, { name: "Mailpit", run: "mailpit", ports: [8025, 1025] }],
};

// The project's two repositories, as host.size reads them, and an engine that answers the Prévisualisation tab: the list of
// each repository and its variables (none), `more` answering first for what a test watches.
const REPOSITORIES = ["web", "api"].map((name) => ({ name, repo: `o/${name}`, base: null, readable: true, deployKey: false }));
const SIZE = { executors: { count: 1, memory: null, cpu: null, kind: null, disk: null }, control: { memory: null }, vm: false, repositories: REPOSITORIES, packages: [] };
const previewEngine = (more?: (action: string, payload: any) => unknown) => (action: string, payload: any) => {
  const own = more?.(action, payload);
  if (own !== undefined) return own;
  if (action === "host.size") return { data: SIZE };
  if (action === "launch.read") return { data: { repository: payload.repository, launch: LAUNCH } };
  if (action === "preview-env.read") return { data: { repository: payload.repository, env: null, ignored: {} } };
  return new Promise(() => {});
};
// The Prévisualisation tab on screen, its repositories, list and variables read.
const previewOpen = async (h: ReturnType<typeof harness>, more?: (action: string, payload: any) => unknown) => {
  h.state.engine = previewEngine(more);
  const page = h.view({ part: "page" }) as any;
  page.page = "settings";
  page.project = "forge-a";
  h.act(page, () => page.readPreview("forge-a", h.cx));
  for (let i = 0; i < 4; i++) await flush();
  return page;
};

// What the page sends is the list the host's schema reads (launch.write): the fields of a list give it back as it was.
test("the launch list's fields give the list the host reads: empty lines dropped, empty fields left out, ports as numbers", () => {
  assert.deepEqual(launchOfForm(formOfLaunch(LAUNCH)), { launch: LAUNCH });
  const form = formOfLaunch(LAUNCH);
  form.setup.push({ name: " ", dir: "", run: "" });
  form.services[1]!.ports = " 8025,1025  ";
  form.services.push({ name: "", dir: "", run: "", url: "", ports: "" });
  assert.deepEqual(launchOfForm(form), { launch: LAUNCH });
  // A list without one: one service to fill in, which must be filled.
  assert.match((launchOfForm(formOfLaunch(null)) as { error: string }).error, /au moins un service/);
});

test("a line of the launch list without its name, its command or with a port out of range is refused, with where", () => {
  const form = () => formOfLaunch(LAUNCH);
  const noRun = form(); noRun.setup[0]!.run = "";
  assert.match((launchOfForm(noRun) as { error: string }).error, /Étape 1/);
  const noName = form(); noName.services[0]!.name = "";
  assert.match((launchOfForm(noName) as { error: string }).error, /Service 1/);
  for (const ports of ["80", "70000", "8025a"]) {
    const bad = form(); bad.services[1]!.ports = ports;
    assert.match((launchOfForm(bad) as { error: string }).error, /Service Mailpit/, ports);
  }
});

// Removing the list greys Voir for the whole team: the first click asks, Annuler writes nothing.
test("removing the launch list asks first: Annuler writes nothing, Supprimer writes null, for the repository shown", async () => {
  const h = harness();
  const sent: unknown[] = [];
  const page = await previewOpen(h, (action, payload) => action === "launch.write" ? (sent.push(payload), { data: { repository: payload.repository, launch: null } }) : undefined);
  await h.click(page, "launch-remove");
  assert.deepEqual(sent, []);
  await h.click(page, "launch-remove-no");
  assert.deepEqual(sent, []);
  assert.deepEqual(page.launchBy.get("forge-a\nweb").list, LAUNCH);
  await h.click(page, "launch-remove");
  await h.click(page, "launch-remove-yes");
  assert.deepEqual(sent, [{ host: "forge-a", repository: "web", launch: null }]);
  assert.equal(page.launchBy.get("forge-a\nweb").list, null);
  assert.deepEqual(page.launchBy.get("forge-a\napi"), undefined); // the other repository's list is never read nor touched
});

// ---------------------------------------------------------------- the preview's variables, repository by repository

const envRules = rest as unknown as {
  parseDotenv: (text: string) => { vars: { name: string; value: string }[]; skipped: number };
  mergeVars: (rows: { name: string; value: string }[], pasted: { name: string; value: string }[]) => { name: string; value: string }[];
  envOfForm: (form: unknown) => { env: unknown } | { error: string };
  unignoredPlaces: (env: unknown, ignored: Record<string, boolean>) => string[];
  previewState: (detail: unknown) => string;
};

// Raison 1 and 7: a pasted `.env` gives variables as text, never read into anything else; what the fields say is what is sent.
test("a pasted .env gives its variables as text: quotes and export dropped, $() and $NAME left alone, a line that is no variable counted", () => {
  const { vars, skipped } = envRules.parseDotenv("# a comment\nexport A=1\nB=\"x y\"\nC='${FORGE_PREVIEW_URL_4000}'\nD=$(id) $HOME\nE=v # c\nF=\"q\" # c\nnot a variable\n1BAD=2\n\n");
  assert.deepEqual(vars, [{ name: "A", value: "1" }, { name: "B", value: "x y" }, { name: "C", value: "${FORGE_PREVIEW_URL_4000}" }, { name: "D", value: "$(id) $HOME" }, { name: "E", value: "v" }, { name: "F", value: "q" }]);
  assert.equal(skipped, 2);
  assert.deepEqual(envRules.mergeVars([{ name: "A", value: "old" }, { name: "", value: "" }], [{ name: "A", value: "new" }, { name: "Z", value: "1" }]), [{ name: "A", value: "new" }, { name: "Z", value: "1" }]);
});

test("the variables the fields say: empty lines dropped, nothing at all is null, a value without a name or a file without a place is refused", () => {
  const row = (name: string, value: string) => ({ name, value });
  assert.deepEqual(envRules.envOfForm({ files: [{ path: " apps/api/.env ", vars: [row("A", " 1 "), row("", "")] }], vars: [row("B", "2")] }),
    { env: { files: [{ path: "apps/api/.env", vars: [{ name: "A", value: " 1 " }] }], vars: [{ name: "B", value: "2" }] } });
  assert.deepEqual(envRules.envOfForm({ files: [{ path: "", vars: [row("", "")] }], vars: [row("", "")] }), { env: null });
  for (const bad of [{ files: [], vars: [row("", "x")] }, { files: [], vars: [row("A", "1"), row("A", "2")] }, { files: [{ path: "", vars: [row("A", "1")] }], vars: [] },
    { files: [], vars: [row("1A", "x")] }, { files: [{ path: "a/.env", vars: [] }, { path: "a/.env", vars: [] }], vars: [] }]) {
    assert.ok("error" in envRules.envOfForm(bad), JSON.stringify(bad));
  }
});

// Raison 3: the screen's state after an addition, a paste and a removal, and what a save sends.
test("adding a file, a line, pasting a .env and removing a line change the draft, and Enregistrer sends what the fields say for the repository shown", async () => {
  const h = harness();
  const sent: any[] = [];
  const page = await previewOpen(h, (action, payload) => action === "preview-env.write" ? (sent.push(payload), { data: { repository: payload.repository, env: payload.env, ignored: {} } }) : undefined);
  await h.click(page, "env-write");
  assert.deepEqual(page.envFormOf(page.envEdit), { files: [], vars: [] });
  await h.click(page, "env-add-file");
  const file = page.envEdit.files[0];
  file.path.set_value("apps/api/.env");
  await h.click(page, "env-edit-file-0-add");
  file.vars[0].name.set_value("PORT");
  file.vars[0].value.set_value("4000");
  file.paste.set_value("export API_URL=\"${FORGE_PREVIEW_URL_4000}\"\nPORT=5000\nnot a variable\n");
  await h.click(page, "env-edit-file-0-paste-go");
  assert.deepEqual(page.envFormOf(page.envEdit).files[0].vars, [{ name: "PORT", value: "5000" }, { name: "API_URL", value: "${FORGE_PREVIEW_URL_4000}" }]);
  assert.equal(file.paste.value(), "");
  assert.notEqual(page.envEdit.error, ""); // the line that was no variable is said
  await h.click(page, "env-edit-file-0-var-0-remove");
  assert.deepEqual(page.envFormOf(page.envEdit).files[0].vars, [{ name: "API_URL", value: "${FORGE_PREVIEW_URL_4000}" }]);
  await h.click(page, "env-edit-free-add");
  page.envEdit.vars[0].name.set_value("MODE");
  page.envEdit.vars[0].value.set_value("test");
  await h.click(page, "env-save");
  assert.deepEqual(sent, [{ host: "forge-a", repository: "web", env: { files: [{ path: "apps/api/.env", vars: [{ name: "API_URL", value: "${FORGE_PREVIEW_URL_4000}" }] }], vars: [{ name: "MODE", value: "test" }] } }]);
  assert.equal(page.envEdit, null);
  assert.equal(page.envBy.get("forge-a\nweb").env.vars[0].name, "MODE");
  // Another repository is its own: choosing it reads its variables, and what is written goes to it.
  await h.click(page, "preview-repo-api");
  assert.deepEqual(h.calls.filter((c) => c.action === "preview-env.read").map((c) => c.payload.repository), ["web", "api"]);
  await h.click(page, "env-write");
  assert.equal(page.envEdit.repository, "api");
});

test("a variable the host would refuse never leaves the screen; the draft stays, with where", async () => {
  const h = harness();
  const sent: any[] = [];
  const page = await previewOpen(h, (action, payload) => action === "preview-env.write" ? (sent.push(payload), { data: { repository: "web", env: null, ignored: {} } }) : undefined);
  await h.click(page, "env-write");
  await h.click(page, "env-edit-free-add");
  page.envEdit.vars[0].name.set_value("1BAD");
  await h.click(page, "env-save");
  assert.deepEqual(sent, []);
  assert.notEqual(page.envEdit.error, "");
  assert.ok(page.envEdit);
});

// Raison 3: a place git does not ignore is a warning on that file alone, never a refusal; a file ignored carries none.
test("a file place that git does not ignore is warned about, the others are not, and nothing is refused", async () => {
  const h = harness();
  const env = { files: [{ path: "apps/api/.env", vars: [{ name: "A", value: "1" }] }, { path: ".env.local", vars: [{ name: "B", value: "2" }] }, { path: "x/.env", vars: [] }], vars: [] };
  const page = await previewOpen(h, (action, payload) => action === "preview-env.read" ? { data: { repository: payload.repository, env, ignored: { "apps/api/.env": true, ".env.local": false } } } : undefined);
  assert.deepEqual(envRules.unignoredPlaces(env, page.envBy.get("forge-a\nweb").ignored), [".env.local"]);
  const drawn = h.draw(page);
  assert.ok(find(drawn, "env-file-1-unignored"));
  assert.equal(find(drawn, "env-file-0-unignored"), undefined);
  assert.equal(find(drawn, "env-file-2-unignored"), undefined); // never checked: no warning invented
  assert.ok(find(drawn, "env-edit")); // still editable
  assert.ok(find(drawn, "env-warning")); // the test-values-only note stands where the values are shown
});

// Raison 3, and the old and the new: a host that does not know the verbs is an older forge; the variables are not written blind.
test("an older host that does not know the variables' verbs leaves them unread: no edit offered, the list still works", async () => {
  const h = harness();
  const page = await previewOpen(h, (action) => action === "preview-env.read" ? { error: { code: "host_outdated", message: "forge doit être mis à jour sur l’hôte" } } : undefined);
  const state = page.envBy.get("forge-a\nweb");
  assert.equal(state.read, false);
  assert.notEqual(state.error, "");
  const drawn = h.draw(page);
  assert.equal(find(drawn, "env-write"), undefined);
  assert.equal(find(drawn, "env-edit"), undefined);
  assert.ok(find(drawn, "launch-edit")); // the repository's list is read all the same
});

// Raison 3: what Voir says of a ticket's repository, and where it leads when that repository has no list.
test("Voir is ready with a list, says which repository lacks one, and leads to that repository's settings", async () => {
  const h = harness();
  assert.equal(envRules.previewState({ deliveryCommands: { fetch: [], ship: [], preview: ["p"], previewRepository: "web" } }), "ready");
  assert.equal(envRules.previewState({ deliveryCommands: { fetch: [], ship: [], previewRepository: "api" } }), "no-list");
  assert.equal(envRules.previewState({ deliveryCommands: { fetch: [], ship: [] } }), "none");
  h.state.engine = previewEngine();
  const page = twoServers(h);
  const detail = { host: "forge-a", issueKey: "T-1", deliveryCommands: { fetch: [], ship: [], previewRepository: "api" } };
  const nodes = page.previewNote(detail).map((el: any) => el.__node);
  const go = nodes.map((n: any) => find(n, "preview-open-settings")).find(Boolean);
  assert.ok(go);
  h.act(page, () => go.click({}, h.cx));
  assert.deepEqual([page.page, page.settingsTab, page.settingsOn(), page.previewChoice.get("forge-a")], ["settings", "preview", "forge-a", "api"]);
  assert.equal(page.previewNote({ host: "forge-a", deliveryCommands: { fetch: [], ship: [] } }).map((el: any) => find(el.__node, "preview-open-settings")).find(Boolean), undefined);
  for (let i = 0; i < 4; i++) await flush(); // the readings the gesture started end here, never in the next test
});

// The Paramètres page holds the preview and the models: each tab reads its own setting, of the one project the page shows.
test("the settings' tabs read the repository's list and variables, then the agents' models, of the same project", async () => {
  const h = harness();
  h.state.engine = previewEngine();
  const page = h.view({ part: "page" }) as any;
  page.page = "settings";
  page.project = "forge-a";
  h.act(page, () => page.refresh(h.cx));
  for (let i = 0; i < 4; i++) await flush();
  const read = () => h.calls.filter((c) => /^(launch|preview-env|agents)\.read$/.test(c.action)).map((c) => [c.action, c.payload.host, c.payload.repository]);
  assert.deepEqual(read(), [["launch.read", "forge-a", "web"], ["preview-env.read", "forge-a", "web"]]);
  await h.click(page, "settings-tab-models");
  assert.equal(page.settingsTab, "models");
  assert.deepEqual(read().at(-1), ["agents.read", "forge-a", undefined]);
});

// ---------------------------------------------------------------- the settings under the rail, and the two places that set the agents

const agentsView = (host: string, roles: Record<string, { agent: string; model: string | null; effort: string | null }>) => ({
  host, roles, tickets: {}, credentials: { claude: true, codex: true, opencode: false }, running: {},
});
const claude = { agent: "claude", model: null, effort: null }, codex = { agent: "codex", model: null, effort: null };
/** A list of choices drawn open: its trigger and its options are in the drawing, to be found and clicked. */
const openList = (id: string) => {
  const box = element().id(id);
  const list: any = { __node: box.__node, open: () => list, on_open_change: () => list, trigger: (el: unknown) => { box.child(el); return list; }, content: (el: unknown) => { box.child(el); return list; } };
  return list;
};

// The bug: Paramètres kept the project chosen on its page after another server was chosen on the rail, and wrote to it.
test("a server chosen on the rail takes Paramètres with it: nothing is written to the server chosen on the page before", async () => {
  const h = harness();
  const sent: any[] = [];
  h.state.engine = previewEngine((action, payload) => action === "launch.write" ? (sent.push(payload), { data: { repository: payload.repository, launch: null } }) : undefined);
  const page = twoServers(h);
  page.projects.push({ host: "forge-c", name: "C", reachable: true });
  h.act(page, () => page.carryOut({ kind: "show", page: "settings" }, h.cx));
  for (let i = 0; i < 4; i++) await flush();
  assert.equal(page.settingsOn(), "forge-a");
  await h.click(page, "settings-project-forge-b");
  for (let i = 0; i < 4; i++) await flush();
  assert.equal(page.settingsOn(), "forge-b");
  h.act(page, () => page.carryOut({ kind: "server", host: "forge-c" }, h.cx));
  for (let i = 0; i < 4; i++) await flush();
  assert.equal(page.settingsOn(), "forge-c");
  await h.click(page, "launch-remove");
  await h.click(page, "launch-remove-yes");
  assert.deepEqual(sent, [{ host: "forge-c", repository: "web", launch: null }]);
  // A project chosen on the page, then gone from the inventory: the page shows the server on screen, never its controls.
  await h.click(page, "settings-project-forge-b");
  page.projects = page.projects.filter((project: { host: string }) => project.host !== "forge-b");
  assert.equal(page.settingsOn(), "forge-c");
});

// The bug: Suivi kept the tool it had read, and a choice of effort there sent it back over the tool set in Paramètres.
test("a tool set in Paramètres is the one Suivi builds its next choice on", async () => {
  const h = harness();
  const sent: any[] = [];
  let roles = { pilot: claude, dev: claude, qa: claude };
  h.state.engine = (action: string, payload: any) => {
    if (action === "agents.set") { sent.push(payload); roles = { ...roles, [payload.target]: payload.profile }; return { data: agentsView("forge-a", roles) }; }
    return new Promise(() => {});
  };
  const page = twoServers(h);
  page.listsOf("forge-a").agents = agentsView("forge-a", roles); // what Suivi read
  page.agentsState("forge-a").view = agentsView("forge-a", roles); // what Paramètres read
  h.act(page, () => page.setAgent("forge-a", "dev", codex, h.cx));
  await flush();
  assert.equal(page.listsOf("forge-a").agents.roles.dev.agent, "codex");
  const now = page.listsOf("forge-a").agents.roles.dev;
  h.act(page, () => page.assign("forge-a", "dev", { ...now, effort: "low" }, h.cx));
  await flush();
  assert.deepEqual(sent.at(-1), { host: "forge-a", target: "dev", profile: { agent: "codex", model: null, effort: "low" } });
  // And the other way: what Suivi set is what Paramètres shows.
  assert.equal(page.agentsState("forge-a").view.roles.dev.effort, "low");
});

// The bugs: Pilot restarted from Paramètres was still offered its restart in Suivi, and a click there started it from
// nothing again; and a place that had said nothing yet did not offer the restart the other had asked for.
test("Pilot's restart is offered in Suivi and in Paramètres once its setting changed in either, and in neither once restarted", async (t) => {
  const h = harness();
  H.popover = openList;
  t.after(() => { delete H.popover; });
  let roles = { pilot: claude, dev: claude, qa: claude };
  h.state.engine = (action: string, payload: any) => {
    if (action === "agents.set") { roles = { ...roles, [payload.target]: payload.profile }; return { data: agentsView("forge-a", roles) }; }
    if (action === "agents.restartPilot") return { data: { working: false } };
    return new Promise(() => {});
  };
  const page = twoServers(h);
  page.listsOf("forge-a").team = [];
  page.listsOf("forge-a").agents = agentsView("forge-a", roles);
  page.agentsState("forge-a").view = agentsView("forge-a", roles);
  const restarts = () => h.calls.filter((call) => call.action === "agents.restartPilot").length;
  const suivi = () => { page.page = "development"; return h.draw(page); };
  const settings = () => { page.page = "settings"; page.settingsTab = "models"; return h.draw(page); };
  assert.equal(find(suivi(), "suivi-restart-pilot-forge-a"), undefined);
  assert.equal(find(settings(), "agents-restart-pilot"), undefined);
  // Set in Paramètres, on a forge Suivi said nothing about: Suivi offers the restart too.
  h.act(page, () => page.setAgent("forge-a", "pilot", codex, h.cx));
  await flush();
  assert.ok(find(settings(), "agents-restart-pilot"));
  assert.ok(find(suivi(), "suivi-restart-pilot-forge-a"));
  // Another role changed after: the restart is still owed.
  h.act(page, () => page.setAgent("forge-a", "dev", codex, h.cx));
  await flush();
  assert.ok(find(settings(), "agents-restart-pilot"));
  await h.click(page, "agents-restart-pilot");
  assert.equal(restarts(), 1);
  assert.equal(find(settings(), "agents-restart-pilot"), undefined);
  assert.equal(find(suivi(), "suivi-restart-pilot-forge-a"), undefined);
  // Set in Suivi, restarted from Suivi: Paramètres, which said nothing of it, offered it meanwhile and no longer does.
  h.act(page, () => page.assign("forge-a", "pilot", claude, h.cx));
  await flush();
  assert.ok(find(settings(), "agents-restart-pilot"));
  suivi();
  await h.click(page, "suivi-restart-pilot-forge-a");
  assert.equal(restarts(), 2);
  assert.equal(find(settings(), "agents-restart-pilot"), undefined);
});

// The bug: while one place wrote, the other still offered its choices, and a click there was dropped without a word.
test("while a setting is written from one place, the other sends nothing and offers no restart", async (t) => {
  const h = harness();
  H.popover = openList;
  t.after(() => { delete H.popover; });
  const roles = { pilot: claude, dev: claude, qa: claude };
  h.state.engine = () => new Promise(() => {}); // the write stays unanswered
  const page = twoServers(h);
  page.listsOf("forge-a").team = [];
  page.listsOf("forge-a").agents = agentsView("forge-a", roles);
  page.agentsState("forge-a").view = agentsView("forge-a", roles);
  page.pilotToRestart.add("forge-a");
  const sets = () => h.calls.filter((call) => call.action === "agents.set" || call.action === "agents.restartPilot").length;
  h.act(page, () => page.assign("forge-a", "dev", codex, h.cx)); // from Suivi
  assert.equal(page.agentsWriting("forge-a"), true);
  await flush();
  const before = sets();
  page.page = "settings"; page.settingsTab = "models";
  const locked = h.draw(page);
  const offer = find(locked, "agents-restart-pilot");
  assert.ok(offer, "la relance reste annoncée");
  assert.equal(offer.click, undefined, "mais grisée tant que l’écriture est en cours");
  // A real choice of Paramètres: Codex, in the tool's list of the role shown, is drawn without its click.
  const toolOptions = (find(locked, "agents-pilot-tool")?.kids ?? []).flatMap((kid: any) => [kid, ...kid.kids, ...kid.kids.flatMap((k: any) => k.kids)]).filter((node: any) => /-option-/.test(node.id ?? ""));
  assert.ok(toolOptions.length > 1, "les outils sont listés");
  assert.deepEqual(toolOptions.map((node: any) => node.click), toolOptions.map(() => undefined));
  h.act(page, () => page.setAgent("forge-a", "qa", codex, h.cx));
  await flush();
  assert.equal(sets(), before);
  // The other way: Paramètres writes, Suivi offers no restart.
  page.listsOf("forge-a").assigning = undefined;
  h.act(page, () => page.setAgent("forge-a", "qa", codex, h.cx));
  page.page = "development";
  const suivi = h.draw(page);
  assert.equal(find(suivi, "suivi-restart-pilot-forge-a"), undefined);
  // A real choice of Suivi: the Codex chip is drawn, without its click.
  const chip = find(suivi, "suivi-tool-forge-a-dev-codex");
  assert.ok(chip);
  assert.equal(chip.click, undefined);
  h.act(page, () => page.assign("forge-a", "dev", codex, h.cx));
  await flush();
  assert.equal(sets(), before + 1);
});

// The bug: a reading sent before a write came back after it and put the former tool back; the next choice wrote it again.
test("a reading of the agents sent before a write never brings the former profile back, in Paramètres as in Suivi", async () => {
  for (const place of ["settings", "suivi"] as const) {
    const h = harness();
    const sent: any[] = [];
    let roles = { pilot: claude, dev: claude, qa: claude };
    const late: (() => void)[] = [];
    const offered = { claude: [], codex: [{ name: "gpt", efforts: ["low"] }], opencode: [] };
    h.state.engine = (action: string, payload: any) => {
      if (action === "agents.set") { sent.push(payload); roles = { ...roles, [payload.target]: payload.profile }; return { data: agentsView("forge-a", roles) }; }
      // Each reading answers late, with what the host held when it was sent.
      if (action === "agents.read" || action === "host.size") { const held = roles; return new Promise((resolve) => late.push(() => resolve({ data: { ...agentsView("forge-a", held), models: offered } }))); }
      return new Promise(() => {});
    };
    const page = twoServers(h);
    const before = agentsView("forge-a", { pilot: claude, dev: claude, qa: claude });
    page.listsOf("forge-a").agents = before;
    page.agentsState("forge-a").view = before;
    h.act(page, () => place === "settings" ? page.readAgents("forge-a", h.cx) : page.readFacts("forge-a", h.cx, true)); // sent before the write
    h.act(page, () => page.setAgent("forge-a", "dev", codex, h.cx));
    await flush();
    for (let turn = 0; turn < 3 && late.length; turn++) { // every reading answers now, with what it read before the write
      for (const answer of late.splice(0)) answer();
      await flush();
    }
    for (const held of [page.listsOf("forge-a").agents, page.agentsState("forge-a").view]) assert.equal(held.roles.dev.agent, "codex", place);
    const now = page.listsOf("forge-a").agents.roles.dev;
    h.act(page, () => page.assign("forge-a", "dev", { ...now, effort: "low" }, h.cx));
    await flush();
    assert.deepEqual(sent.at(-1).profile, { agent: "codex", model: null, effort: "low" }, place);
  }
});

// The bugs: found again by the rail, a project's own page came back as the general one, its pin without its host;
// and a list being edited for the server chosen on the rail was dropped by that very click.
test("the rail brings a server's page back as it was left, a project's page included, and keeps a list edited for the server chosen", async () => {
  const h = harness();
  h.state.engine = previewEngine();
  const page = twoServers(h);
  h.act(page, () => page.carryOut({ kind: "show", page: "settings" }, h.cx)); // A: the general entry
  h.act(page, () => page.carryOut({ kind: "server", host: "forge-b" }, h.cx));
  h.act(page, () => page.carryOut({ kind: "project", host: "forge-b", page: "issues" }, h.cx)); // B: its project's page
  h.act(page, () => page.carryOut({ kind: "server", host: "forge-a" }, h.cx));
  assert.deepEqual([page.page, page.scope], ["settings", "all"]);
  h.act(page, () => page.carryOut({ kind: "server", host: "forge-b" }, h.cx));
  assert.deepEqual([page.page, page.scope], ["issues", "project"]);
  // The rail on A, B chosen in Paramètres and its list being edited: choosing B on the rail keeps what was typed.
  h.act(page, () => page.carryOut({ kind: "server", host: "forge-a" }, h.cx));
  h.act(page, () => page.carryOut({ kind: "show", page: "settings" }, h.cx));
  await flush();
  page.settingsHost = "forge-b";
  page.launchEdit = { host: "forge-b", repository: "web", error: "", setup: [], services: [] }; // as Modifier opens it
  h.act(page, () => page.carryOut({ kind: "server", host: "forge-b" }, h.cx));
  assert.equal(page.launchEdit?.host, "forge-b");
  h.act(page, () => page.carryOut({ kind: "server", host: "forge-a" }, h.cx)); // another server: the draft is B's, it goes
  assert.equal(page.launchEdit, null);
});

// The bug: an acknowledgement lost left the count of writes as it was, and a reading sent before the write, back after
// the reading that reconciled, put the former tool in both places; the next choice wrote it on the host.
test("after a write whose answer is lost, an older reading never replaces what was read back from the host", async () => {
  const h = harness();
  const sent: any[] = [];
  let roles = { pilot: claude, dev: claude, qa: claude };
  const offered = { claude: [], codex: [{ name: "gpt", efforts: ["low"] }], opencode: [] };
  const late: (() => void)[] = [];
  let lose = true;
  h.state.engine = (action: string, payload: any) => {
    if (action === "agents.set") { sent.push(payload); roles = { ...roles, [payload.target]: payload.profile }; if (lose) { lose = false; return unknownOutcome; } return { data: agentsView("forge-a", roles) }; }
    if (action === "host.size") return { data: {} };
    if (action === "agents.read") {
      const held = roles;
      // The catalogue (no `models: false`) is the slow one: it answers when the test lets it, with what it read then.
      if (payload.models === false) return { data: agentsView("forge-a", held) };
      return new Promise((resolve) => late.push(() => resolve({ data: { ...agentsView("forge-a", held), models: offered } })));
    }
    return new Promise(() => {});
  };
  const page = twoServers(h);
  h.act(page, () => page.readAgents("forge-a", h.cx)); // Paramètres: Claude shown, its catalogue still read
  h.act(page, () => page.readFacts("forge-a", h.cx, true)); // Suivi
  await flush();
  assert.equal(page.agentsState("forge-a").view.roles.dev.agent, "claude");
  h.act(page, () => page.assign("forge-a", "dev", codex, h.cx)); // applied on the host, its answer lost; Suivi reads again
  await flush();
  assert.equal(page.listsOf("forge-a").agents.roles.dev.agent, "codex");
  // The old catalogue answers, then those read again: at no moment is the former tool on screen, where a click would write it.
  for (let turn = 0; turn < 4 && late.length; turn++) {
    for (const answer of late.splice(0)) answer();
    await flush();
    for (const held of [page.listsOf("forge-a").agents, page.agentsState("forge-a").view]) assert.equal(held.roles.dev.agent, "codex", `tour ${turn}`);
  }
  assert.ok(page.agentsState("forge-a").view.models, "le catalogue tardif enrichit toujours les choix");
  const now = page.listsOf("forge-a").agents.roles.dev;
  h.act(page, () => page.assign("forge-a", "dev", { ...now, effort: "low" }, h.cx));
  await flush();
  assert.deepEqual(sent.at(-1).profile, { agent: "codex", model: null, effort: "low" });
});

// The bugs: the note beside the restart said the contrary of the button in the other place; a refused restart took the offer away.
test("the note about Pilot's restart follows the restart owed, in both places; a refused restart stays offered", async (t) => {
  const h = harness();
  H.popover = openList;
  t.after(() => { delete H.popover; });
  let roles = { pilot: claude, dev: claude, qa: claude };
  let restart: unknown = { data: { working: false } };
  h.state.engine = (action: string, payload: any) => {
    if (action === "agents.set") { roles = { ...roles, [payload.target]: payload.profile }; return { data: agentsView("forge-a", roles) }; }
    if (action === "agents.restartPilot") return restart;
    return new Promise(() => {});
  };
  const page = twoServers(h);
  page.listsOf("forge-a").team = [];
  page.listsOf("forge-a").agents = agentsView("forge-a", roles);
  page.agentsState("forge-a").view = agentsView("forge-a", roles);
  const suivi = () => { page.page = "development"; return h.draw(page); };
  const settings = () => { page.page = "settings"; page.settingsTab = "models"; return h.draw(page); };
  const owed = /garde sa session et son outil/, done = /a redémarré/;
  h.act(page, () => page.assign("forge-a", "pilot", codex, h.cx)); // set in Suivi
  await flush();
  assert.match(textIn(suivi()), owed);
  assert.match(textIn(settings()), owed);
  await h.click(page, "agents-restart-pilot"); // restarted from Paramètres
  assert.doesNotMatch(textIn(suivi()), owed);
  assert.match(textIn(settings()), done);
  h.act(page, () => page.assign("forge-a", "pilot", claude, h.cx)); // set again in Suivi: Paramètres no longer says it has restarted
  await flush();
  assert.match(textIn(settings()), owed);
  assert.doesNotMatch(textIn(settings()), done);
  // Refused: the reason is said and the restart stays offered, here and in Suivi.
  restart = { error: { code: "refused", message: "Le Pilote est occupé." } };
  await h.click(page, "agents-restart-pilot");
  assert.match(textIn(settings()), /Le Pilote est occupé/);
  assert.ok(find(settings(), "agents-restart-pilot")?.click);
  assert.ok(find(suivi(), "suivi-restart-pilot-forge-a"));
  assert.match(textIn(suivi()), /Le Pilote est occupé/);
  // Tried again from Suivi, with success: Paramètres no longer shows the refusal.
  restart = { data: { working: false } };
  await h.click(page, "suivi-restart-pilot-forge-a");
  assert.match(textIn(suivi()), done);
  assert.match(textIn(settings()), done);
  assert.doesNotMatch(textIn(settings()), /Le Pilote est occupé/);
  // A new setting, then a restart not confirmed, from Suivi: the offer goes, and both say to look at the terminal.
  h.act(page, () => page.setAgent("forge-a", "pilot", codex, h.cx));
  await flush();
  restart = unknownOutcome;
  suivi();
  await h.click(page, "suivi-restart-pilot-forge-a");
  assert.equal(find(suivi(), "suivi-restart-pilot-forge-a"), undefined);
  assert.match(textIn(suivi()), /regardez le terminal du Pilote/);
  assert.match(textIn(settings()), /regardez le terminal du Pilote/);
  assert.doesNotMatch(textIn(settings()), done);
});

// T-31 (rule 4): "Relancer le Pilote" is a "clear". When the Pilot works the host cuts nothing: the console says what a
// new conversation loses and asks; a no sends nothing more, a yes repeats the gesture with `cut`.
test("Relancer le Pilote on a working Pilot asks first: a no does nothing, a yes cuts", async (t) => {
  const h = harness();
  H.popover = openList;
  t.after(() => { delete H.popover; });
  const roles = { pilot: claude, dev: claude, qa: claude };
  h.state.engine = (action: string, payload: any) => {
    if (action === "agents.restartPilot") return { data: { working: payload.cut !== true } };
    return new Promise(() => {});
  };
  const page = twoServers(h);
  page.listsOf("forge-a").team = [];
  page.listsOf("forge-a").agents = agentsView("forge-a", roles);
  page.agentsState("forge-a").view = agentsView("forge-a", roles);
  page.pilotToRestart.add("forge-a");
  page.pilotRestartSaid.delete("forge-a");
  const sent = () => h.calls.filter((call) => call.action === "agents.restartPilot").map((call: any) => call.payload.cut === true);
  const settings = () => { page.page = "settings"; page.settingsTab = "models"; return h.draw(page); };
  settings();
  await h.click(page, "agents-restart-pilot");
  assert.deepEqual(sent(), [false], "first asked without cut");
  assert.match(textIn(settings()), /Le Pilote travaille/);
  await h.click(page, "agents-restart-pilot-cut-no");
  assert.deepEqual(sent(), [false], "a no sends nothing");
  assert.ok(find(settings(), "agents-restart-pilot"), "still offered");
  await h.click(page, "agents-restart-pilot");
  await h.click(page, "agents-restart-pilot-cut-yes");
  assert.deepEqual(sent(), [false, false, true]);
  assert.equal(find(settings(), "agents-restart-pilot"), undefined, "restarted: no longer owed");
});

// T-62 (rule 3): the update kept the Pilot on its old instructions. The host says so in what Suivi reads of the team
// (`pilotStale`): the console then offers the restart with no setting changed, and offers it no more once restarted.
test("a Pilot the host keeps on old instructions is offered its restart in Suivi and in Paramètres, until restarted", async (t) => {
  const h = harness();
  H.popover = openList;
  t.after(() => { delete H.popover; });
  const roles = { pilot: claude, dev: claude, qa: claude };
  let stale = true;
  const control = (extra: object) => ({ name: "agent-control", kind: "control", present: true, session: "idle", mission: null, ...extra });
  h.state.engine = (action: string) => {
    if (action === "team.list") return { data: [control(stale ? { pilotStale: true } : {})] };
    if (action === "agents.restartPilot") { stale = false; return { data: { working: false } }; }
    return new Promise(() => {});
  };
  const page = twoServers(h);
  page.listsOf("forge-a").agents = agentsView("forge-a", roles);
  page.agentsState("forge-a").view = agentsView("forge-a", roles);
  const suivi = () => { page.page = "development"; return h.draw(page); };
  const settings = () => { page.page = "settings"; page.settingsTab = "models"; return h.draw(page); };
  page.listsOf("forge-a").team = [];
  assert.equal(find(suivi(), "suivi-restart-pilot-forge-a"), undefined, "nothing said yet: nothing offered");
  h.act(page, () => page.readTeam("forge-a", h.cx));
  await flush();
  assert.ok(find(suivi(), "suivi-restart-pilot-forge-a"));
  assert.ok(find(settings(), "agents-restart-pilot"));
  await h.click(page, "agents-restart-pilot");
  assert.equal(h.calls.filter((call) => call.action === "agents.restartPilot").length, 1);
  assert.equal(find(suivi(), "suivi-restart-pilot-forge-a"), undefined);
  // The host no longer says it: the next reading offers nothing.
  h.act(page, () => page.readTeam("forge-a", h.cx));
  await flush();
  assert.equal(find(settings(), "agents-restart-pilot"), undefined);
});

// The bug: the reading promised after an answer lost was the one already in flight; when that one failed, nothing read
// the host again, and the next choice wrote the former tool over the one the host had taken.
test("a reading that fails after a write whose answer is lost is done again, in Paramètres as in Suivi", async () => {
  for (const place of ["settings", "suivi"] as const) {
    const h = harness();
    const sent: any[] = [];
    let roles = { pilot: claude, dev: claude, qa: claude };
    const late: ((reply: unknown) => void)[] = [];
    let hold = true, lose = true;
    h.state.engine = (action: string, payload: any) => {
      if (action === "agents.set") { sent.push(payload); roles = { ...roles, [payload.target]: payload.profile }; if (lose) { lose = false; return unknownOutcome; } return { data: agentsView("forge-a", roles) }; }
      if (action === "host.size") return hold ? new Promise((resolve) => late.push(resolve)) : { data: {} };
      if (action === "agents.read") return hold && (place === "suivi" || payload.models !== false) ? new Promise((resolve) => late.push(resolve)) : { data: agentsView("forge-a", roles) };
      return new Promise(() => {});
    };
    const page = twoServers(h);
    page.listsOf("forge-a").agents = agentsView("forge-a", roles);
    page.agentsState("forge-a").view = agentsView("forge-a", roles);
    h.act(page, () => place === "settings" ? page.readAgents("forge-a", h.cx) : page.readFacts("forge-a", h.cx, true)); // in flight
    await flush();
    h.act(page, () => place === "settings" ? page.setAgent("forge-a", "dev", codex, h.cx) : page.assign("forge-a", "dev", codex, h.cx)); // applied, answer lost
    await flush();
    hold = false; // the host answers again
    for (const answer of late.splice(0)) answer(failed); // the reading in flight fails
    await flush();
    const held = place === "settings" ? page.agentsState("forge-a").view : page.listsOf("forge-a").agents;
    assert.equal(held.roles.dev.agent, "codex", place);
    h.act(page, () => place === "settings" ? page.setAgent("forge-a", "dev", { ...held.roles.dev, effort: "low" }, h.cx) : page.assign("forge-a", "dev", { ...held.roles.dev, effort: "low" }, h.cx));
    await flush();
    assert.deepEqual(sent.at(-1).profile, { agent: "codex", model: null, effort: "low" }, place);
  }
});

test("Briefs: the page lists a set's entries; a flat set, a set with a folder, a host older than the tickets' briefs and a set that did not read each give their rows", async () => {
  const { briefRows, briefCount, briefFits } = inboxRules;
  const { entriesOf } = await import("../workstation/console/engine/forge.ts");
  const set = { set: "docs", files: 4, bytes: 10, modified: "2026-12-01", pilot: 0 };
  const file = (path: string) => ({ path, bytes: 1, text: true });
  const t = (key: string, status: string, ...paths: string[]) => ({ key, title: key, status, paths });
  const files = [file("a.md"), file("b.md"), file("mode/brief.md"), file("mode/design.md")];
  const tickets = [t("T-1", "done", "docs/a.md"), t("T-2", "dev", "docs/mode/design.md"), t("T-3", "dev", "docs/gone.md")];

  // A set with a folder: one row per entry, the state of each from its tickets (a path in the folder counts for the folder).
  const read = entriesOf("docs", files, tickets, 0);
  assert.deepEqual(read.entries.map((e: any) => [e.name, e.state, e.tickets.map((x: any) => x.key)]), [["a.md", "done", ["T-1"]], ["b.md", "none", []], ["mode", "open", ["T-2"]]]);
  assert.deepEqual(read.gone, [{ key: "T-3", entry: "gone.md" }]); // a ticket whose brief was renamed or removed is said
  const rows = briefRows(set, { entries: read.entries }, tickets);
  assert.deepEqual(rows.map((r: any) => [r.entry.name, r.state]), [["a.md", "done"], ["b.md", "none"], ["mode", "open"]]);
  assert.deepEqual(["all", "none", "open", "done"].map((f) => briefCount(rows, f)), [3, 1, 1, 1]);
  assert.deepEqual(rows.filter((r: any) => briefFits(r, "open")).map((r: any) => r.entry.name), ["mode"]);

  // A flat set: every file is its own entry.
  const flat = entriesOf("docs", [file("a.md"), file("b.md")], [], 0).entries;
  assert.deepEqual(flat.map((e: any) => [e.kind, e.state]), [["file", "none"], ["file", "none"]]);

  // "À rapatrier" is read by set: the set counts once, whatever its entries.
  assert.equal(briefCount(briefRows({ ...set, pilot: 2 }, { entries: read.entries }, tickets), "pull"), 1);

  // An older host (its tickets do not name their briefs): no state is told, so the set shows whole, as before the entries.
  const old = entriesOf("docs", files, [], 2);
  assert.deepEqual(old.entries.map((e: any) => e.state), [null, null, null]);
  assert.deepEqual(briefRows(set, { entries: old.entries }, tickets).map((r: any) => [r.entry, r.state]), [[null, "open"]]);
  // A set whose entries did not read, or not yet, or an empty one: the set whole.
  assert.equal(briefRows(set, { error: "x" }, tickets).length, 1);
  assert.equal(briefRows(set, undefined, []).length, 1);
  assert.equal(briefRows(set, { entries: [] }, []).length, 1);

  // A set of one entry keeps the set's name on its card; two sets of one `brief.md` each are told apart by it.
  const { briefCardName } = inboxRules;
  const one = (name: string) => briefRows({ ...set, set: name }, { entries: entriesOf(name, [file("brief.md")], [], 0).entries }, [])[0];
  assert.deepEqual(["alpha", "beta"].map((n) => briefCardName(one(n))), ["alpha", "beta"]);
  assert.deepEqual(rows.map((r: any) => briefCardName(r)), ["a.md", "b.md", "mode/"]); // several entries: the entries' names
});

test("Briefs: a ticket's title passes the safe text before the page shows it", async () => {
  const { entriesOf } = await import("../workstation/console/engine/forge.ts");
  const read = entriesOf("docs", [{ path: "a.md", bytes: 1, text: true }], [{ key: "T-1", title: "ok\u001b[2Jx", status: "dev", paths: ["docs/a.md"] }], 0);
  assert.equal(read.entries[0]!.tickets[0]!.title, "ok[2Jx");
});

test("Briefs: the entries are computed from the files and tickets the page already read, and a reading's mark holds until its answer", async () => {
  const h = harness();
  const set = { set: "docs", files: 1, bytes: 1, modified: "2026-12-01", pilot: 0 };
  const tickets = [{ key: "T-1", title: "t", status: "dev", paths: ["docs/a.md"] }];
  const seen: Record<string, any[]> = {};
  const held: ((reply: unknown) => void)[] = [];
  h.state.engine = (action: string, payload: any) => {
    (seen[action] ??= []).push(payload);
    if (action === "briefs.sets") return { data: { host: payload.host, sets: [set] } };
    if (action === "briefs.list") return { data: { host: payload.host, set: "docs", files: [{ path: "a.md", bytes: 1, text: true }] } };
    if (action === "briefs.tickets") return { data: { host: payload.host, tickets, unread: 0 } };
    if (action === "briefs.entries") return new Promise((resolve) => held.push(resolve));
    return failed;
  };
  const page = twoServers(h);
  h.act(page, () => page.readBriefs("forge-a", h.cx));
  await flush();
  // The engine is told what the page holds: it has nothing to read on the host.
  assert.equal(seen["briefs.entries"]!.length, 1);
  assert.deepEqual(seen["briefs.entries"]![0].files, [{ path: "a.md", bytes: 1, text: true }]);
  assert.deepEqual(seen["briefs.entries"]![0].tickets, tickets);
  assert.equal(seen["briefs.list"]!.length, 1);
  assert.equal(seen["briefs.tickets"]!.length, 1);
  // A second reading of the set while the first awaits its answer does not cross it: one call under way, one more after.
  h.act(page, () => page.readBriefFiles("forge-a", "docs", h.cx, true));
  await flush();
  assert.equal(seen["briefs.entries"]!.length, 1);
  held.shift()!({ data: { host: "forge-a", set: "docs", entries: [], gone: [] } });
  await flush();
  assert.equal(seen["briefs.entries"]!.length, 2);
  held.shift()!({ data: { host: "forge-a", set: "docs", entries: [], gone: [] } });
  await flush();
  assert.equal(seen["briefs.entries"]!.length, 2);
});

test("Briefs: a visit reads again the files of a folder the list says changed, once, and not those of an unchanged one", async () => {
  const h = harness();
  let set = { set: "docs", files: 1, bytes: 1, modified: "2026-12-01", pilot: 0 };
  let listed = [{ path: "a.md", bytes: 1, text: true }];
  const seen: Record<string, number> = {};
  h.state.engine = (action: string, payload: any) => {
    seen[action] = (seen[action] ?? 0) + 1;
    if (action === "briefs.sets") return { data: { host: payload.host, sets: [set] } };
    if (action === "briefs.list") return { data: { host: payload.host, set: "docs", files: listed } };
    if (action === "briefs.tickets") return { data: { host: payload.host, tickets: [], unread: 0 } };
    if (action === "briefs.entries") return { data: { host: payload.host, set: "docs", entries: [], gone: [] } };
    if (action === "briefs.file") return { data: { host: payload.host, path: payload.path, text: `text ${seen["briefs.file"]}`, bytes: 1 } };
    return failed;
  };
  const page = twoServers(h);
  const visit = async () => { h.act(page, () => page.readBriefs("forge-a", h.cx, true)); await flush(); };
  await visit();
  assert.equal(seen["briefs.list"], 1);
  // Unchanged: not read again.
  await visit();
  assert.equal(seen["briefs.list"], 1);
  // A file added on the host: read at the next visit, and the text read before falls.
  page.briefTexts.set("forge-a\ndocs/a.md", { text: "old", bytes: 1 });
  set = { ...set, files: 2, bytes: 3, modified: "2026-12-02" };
  listed = [...listed, { path: "b.md", bytes: 2, text: true }];
  await visit();
  assert.equal(seen["briefs.list"], 2);
  assert.deepEqual(page.briefFiles.get("forge-a\ndocs")!.files, listed);
  assert.notEqual(page.briefTexts.get("forge-a\ndocs/a.md")?.text, "old");
  // Once: the next visit finds it unchanged.
  await visit();
  assert.equal(seen["briefs.list"], 2);
});

test("Briefs: a visit sends briefs.file again for a changed single-document folder, never for an unchanged one", async () => {
  const h = harness();
  let set = { set: "docs", files: 1, bytes: 1, modified: "2026-12-01", pilot: 0 };
  const seen: Record<string, number> = {};
  h.state.engine = (action: string, payload: any) => {
    seen[action] = (seen[action] ?? 0) + 1;
    if (action === "briefs.sets") return { data: { host: payload.host, sets: [set] } };
    if (action === "briefs.list") return { data: { host: payload.host, set: "docs", files: [{ path: "a.md", bytes: 1, text: true }] } };
    if (action === "briefs.tickets") return { data: { host: payload.host, tickets: [], unread: 0 } };
    if (action === "briefs.entries") return { data: { host: payload.host, set: "docs", entries: [{ name: "a.md", main: "a.md" }], gone: [] } };
    if (action === "briefs.file") return { data: { host: payload.host, path: payload.path, text: "t", bytes: 1 } };
    return failed;
  };
  const page = twoServers(h);
  const visit = async () => { h.act(page, () => page.readBriefs("forge-a", h.cx, true)); await flush(); };
  await visit();
  assert.equal(seen["briefs.file"], 1);
  await visit();
  assert.equal(seen["briefs.file"], 1);
  set = { ...set, bytes: 2, modified: "2026-12-02" };
  await visit();
  assert.equal(seen["briefs.file"], 2);
});

// ---- T-38.5: fewer readings, nothing read for a page that is not on screen (rule 3) ----------------------------------

const mission729 = { issueKey: "T-1", host: "a", title: "Un", stage: "develop", crew: [] };
const issue1 = { key: "T-1", host: "a", title: "Un", status: "todo", description: "", missionStage: "develop" };
const known = { data: [{ host: "a", name: "A", reachable: true }] };

async function opened() {
  const h = harness();
  const page = h.view({ part: "page" });
  h.state.engine = (action) => action === "projects.list" ? known : action === "issues.show" ? { data: { ...issue1, mission: mission729 } } : failed;
  h.act(page, () => page.loadProjects(h.cx));
  await flush();
  return { h, page };
}

test("opening a ticket reads it once: one issues.show carries the mission, no missions.show follows", async () => {
  const { h, page } = await opened();
  h.calls.length = 0;
  h.act(page, () => page.open("T-1", h.cx, "a"));
  await flush();
  assert.equal(h.calls.filter((call) => call.action === "issues.show").length, 1);
  assert.equal(h.calls.filter((call) => call.action === "missions.show").length, 0);
  assert.equal(page.detail?.stage, "develop");
  assert.equal(page.provisionalAt, null);
});

test("a ticket opened again shows its last reading at once, marked as old, and starts from the reading alone", async () => {
  const { h, page } = await opened();
  h.act(page, () => page.open("T-1", h.cx, "a"));
  await flush();
  const slow = deferred();
  h.state.engine = (action) => action === "issues.show" ? slow.promise : failed;
  h.act(page, () => page.open("T-1", h.cx, "a"));
  assert.equal(page.issue?.key, "T-1"); // not an empty page
  assert.equal(typeof page.provisionalAt, "number");
  assert.equal(page.detail?.stage, "develop");
  slow.resolve({ data: { ...issue1, title: "Deux", mission: { ...mission729, title: "Deux" } } });
  await flush();
  assert.equal(page.provisionalAt, null);
  assert.equal(page.issue?.title, "Deux");
});

test("a page that is not in front reads nothing of its own; the menu's list alone goes on, slowly; back in front, it is read at once", async () => {
  const { h, page } = await opened();
  h.act(page, () => page.open("T-1", h.cx, "a"));
  await flush();
  h.state.engine = (action) => action === "projects.list" ? known : action === "issues.list" ? { data: [issue1] } : action === "missions.show" ? { data: mission729 } : { data: [] };
  h.store.set("console.tab", "pilot");
  h.calls.length = 0;
  for (let turn = 0; turn < 4; turn++) { h.act(page, () => page.readTurn(h.cx)); await flush(); }
  const asked = (action: string) => h.calls.filter((call) => call.action === action).length;
  assert.equal(asked("missions.show"), 0);
  assert.equal(asked("team.list"), 0);
  assert.equal(asked("missions.list"), 0);
  h.store.set("console.tab", "console");
  h.calls.length = 0;
  h.act(page, () => page.readTurn(h.cx));
  await flush();
  assert.equal(asked("missions.show"), 1);
  assert.equal(asked("issues.list"), 1);
});

test("a ticket held back says by which tickets, with their subjects; only a ticket nothing holds stays « en file »", () => {
  const situationOf = rest.situationOf as (t: Record<string, unknown>, issues?: unknown[]) => { tone: string; text: string; blockedBy?: { key: string; title?: string }[] };
  const list = [{ key: "T-1", host: "h", title: "Un titre" }, { key: "T-2", host: "h", title: "Deux" }, { key: "T-1", host: "other", title: "Autre" }];
  const held = (dependsOn: { key: string; satisfied: boolean }[], retained = true) => ({ host: "h", phase: "dev", retained, dependsOn });
  // One waited ticket: its subject (cleaned), from the list of its own host.
  assert.deepEqual(situationOf(held([{ key: "T-1", satisfied: false }]), list).blockedBy, [{ key: "T-1", title: "Un titre" }]);
  // Several: all named, in order; a satisfied one is not a blocker.
  assert.deepEqual(situationOf(held([{ key: "T-1", satisfied: false }, { key: "T-2", satisfied: false }, { key: "T-3", satisfied: true }]), list).blockedBy?.map((one) => one.key), ["T-1", "T-2"]);
  // Absent from the list (finished, cancelled): its number alone.
  assert.deepEqual(situationOf(held([{ key: "T-9", satisfied: false }]), list).blockedBy, [{ key: "T-9" }]);
  // Nothing holds it: queued for an executor, no blocker.
  assert.equal(situationOf({ host: "h", phase: "dev", dependsOn: [{ key: "T-1", satisfied: true }] }, list).blockedBy, undefined);
  assert.equal(situationOf({ host: "h", phase: "dev", retained: false }, list).blockedBy, undefined);
  // Only the mirror holds it (all satisfied): not a held-back ticket here.
  assert.equal(situationOf(held([{ key: "T-1", satisfied: true }]), list).blockedBy, undefined);
  // Someone at work, or waiting for the human, comes before it.
  assert.equal(situationOf({ ...held([{ key: "T-1", satisfied: false }]), waits: "review" }, list).tone, "human");
});

// The notebook's banner (T-113): the urgent entries, in the order the host sent them, and nothing when there is none.
test("the banner names the urgent entries of the notebook only, and counts them", () => {
  const { urgentEntries, bannerHeading } = inboxRules;
  const entry = (id: string, urgent: boolean) => ({ id, ticket: "T-1", event: "1", at: "2026-12-20T10:00:00.000Z", kind: urgent ? "vulnerability" : "idea", files: [], title: id, text: "", urgent, author: "qa" });
  assert.deepEqual(urgentEntries([entry("a", true), entry("b", false), entry("c", true)]).map((e: { id: string }) => e.id), ["a", "c"]);
  assert.deepEqual(urgentEntries(undefined), []);
  assert.equal(bannerHeading(1), "1 entrée urgente au carnet");
  assert.equal(bannerHeading(2), "2 entrées urgentes au carnet");
});

// The notebook's authors (T-113): the Pilot's entries, and the older `human-review` value, read as the Pilot's work from the human's review.
test("the notebook entry's author is labelled: the Pilot for its own entries and the old value, the others unchanged", () => {
  const { authorLabel } = inboxRules;
  assert.equal(authorLabel("pilot"), "Pilote, d’après votre revue");
  assert.equal(authorLabel("human-review"), authorLabel("pilot"));
  assert.equal(authorLabel("qa"), "QA");
  assert.equal(authorLabel("follow-up"), "proposition de suite convertie");
  assert.equal(authorLabel("other"), "other");
});
