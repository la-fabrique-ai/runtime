// The engine of the test console: the reads the page makes at its start, answered from the sample tickets (data.ts), and a fixed
// refusal for everything else. It is what `herdr-app shot` looks at in an executor: no forge, no SSH, no host, no token.
// It imports serve() and the pure functions of the real engine, never engine.ts, forge.ts or rpc.ts (those reach the host);
// tests/console-sample-engine.test.ts keeps it so.
import { readFileSync, unlinkSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { serve } from "../engine/daemon.ts";
import type { Action, AgentsView, HostSize, HostsState, PrepareOverview, Reply } from "../engine/contract.ts";
import { issueOf, missionOf, notebookOf, observe, stageOf } from "../engine/from-runtime.ts";
import { capturesOf } from "../engine/captures-view.ts";
import { CapturesCache } from "../../src/services/captures/cache.ts";
import { IMAGES, T2_CAPTURES } from "./captures.ts";
import { consoleTicketText, qaSummaryOf } from "../engine/ticket-text.ts";
import { searchTickets } from "../engine/ticket-search.ts";
import type { FilterId } from "../../../shared/src/console-engine/ticket-category.ts";
import { sampleFetch, sampleRead } from "./code-diff.ts";
import { crewMore, HOST, LINES, PROJECT, TEAM, WHOLES } from "./data.ts";
import { searchNotebook } from "../engine/notebook-search.ts";
import { searchBriefs } from "../engine/briefs-search.ts";
import { DEPOSITED, DIFF, LOCAL } from "./briefs.ts";
import { samplePage, samplePageFile } from "./briefs-page.ts";

// The sample notebook (T-212.2): two subjects drawn from five observations, three observations waiting, two set aside, a consolidation asked and waiting. It goes through the engine's own cleaning.
const OBS = (id: string, ticket: string, at: string, kind: string, title: string, urgent = false, author = "qa") => ({ id, ticket, event: "1", at, kind, files: ["web/src/cache.ts"], title, text: `Observation ${id}.`, urgent, author });
const NOTEBOOK = {
  entries: [
    OBS("qa-5-0", "T-31", "2026-12-27T10:00:00.000Z", "vulnerability", "Un jeton reste dans les journaux", true),
    OBS("qa-4-0", "T-30", "2026-12-26T10:00:00.000Z", "improvement", "Le cache n’est jamais vidé"),
    OBS("qa-3-1", "T-29", "2026-12-25T10:00:00.000Z", "idea", "Montrer l’âge de la lecture", false, "pilot"),
    OBS("qa-2-0", "T-28", "2026-12-24T10:00:00.000Z", "old-defect", "Un test attend une seconde réelle"),
    OBS("qa-1-0", "T-27", "2026-12-23T10:00:00.000Z", "old-defect", "Un test attend une seconde réelle"),
  ],
  truncated: false, notReturned: 0, pending: ["qa-5-0", "qa-4-0", "qa-3-1"],
  subjects: [
    { id: "sj-1", title: "Un test attend une seconde réelle", kind: "old-defect", files: ["web/tests/wait.test.ts"], text: "Deux tickets ont vu le même test attendre une vraie seconde.", importance: "high", urgent: false, state: "open", event: "1", observations: ["qa-2-0", "qa-1-0"], at: "2026-12-24T12:00:00.000Z" },
    { id: "sj-2", title: "Un jeton dans les journaux", kind: "vulnerability", files: ["web/src/log.ts"], text: "Un jeton écrit par erreur.", importance: "medium", urgent: true, state: "open", event: "1", observations: [], at: "2026-12-22T12:00:00.000Z" },
  ],
  setAside: [
    { observation: "qa-0-0", reason: "covered", ref: "T-26", event: "1", at: "2026-12-21T12:00:00.000Z" },
    { observation: "qa-9-0", reason: "vague", ref: null, event: "1", at: "2026-12-21T12:00:00.000Z" },
  ],
  consolidation: { requested: true, running: false, failures: 0, stopped: false },
};

/** What every action that is not a read answers: nothing is written, nothing runs. */
export const REFUSED = "Console d’essai : ce geste n’agit pas, les tickets sont des exemples.";

// The sample project (T-205.3): two repositories, one complete and one that lacks its key, its clone and its CI, so the Project page shows both; its settings, a preparation played on 2 of 3 executors.
const SIZE: HostSize = {
  executors: { count: 3, memory: "8GiB", cpu: 4, kind: "vm", disk: "40GiB" }, control: { memory: "4GiB" }, machine: { memoryBytes: 64 * 2 ** 30, cpus: 16, reserveBytes: 8 * 2 ** 30 }, vm: true, ciWrite: true,
  repositories: [
    { name: "web", repo: "example-org/web", base: "main", readable: true, deployKey: true, clone: "~/Workspace/web", ci: { command: "pnpm run check", timeoutSeconds: 1800 }, lfs: false, specDir: null },
    { name: "docs", repo: "example-org/docs", base: "main", readable: true, deployKey: false, lfs: false, specDir: null },
  ],
  packages: ["ansible-lint", "chromium"],
  settings: { executors: { strict: false, egressExceptions: 0 }, tickets: { connector: "markdown", prefix: "T", gitIdentity: null }, briefs: { dir: "~/briefs" } },
  command: ["forge", "project", "--host", HOST],
};
const FINGERPRINT = "b606e3548f84" + "0".repeat(52);
const PREPARE: PrepareOverview = { host: HOST, supported: true, script: { fingerprint: FINGERPRINT, files: 2 }, executors: { present: 3, played: 2, failed: 1, redo: 0, rebuilding: [] }, local: { state: "read", repository: "web", fingerprint: FINGERPRINT, same: true } };
// T-210.2: the Hosts page's reads: three hosts (one behind with what its update left, a Lima VM that does not answer, an attached one) and this machine. Nothing is read or run.
const cmds = (host: string) => ({ update: ["forge", "update", "--host", host], install: ["forge", "install", "--host", host], remove: ["forge", "remove", "--host", host] });
const HOSTS: HostsState = {
  hosts: [
    { host: HOST, kind: "remote", attached: false, deployed: "9f3c2ab", playbookAt: "2026-12-20T09:30:00.000Z", briefs: { folder: "~/briefs", set: "notes" }, repositories: ["web", "docs"],
      lastRead: { at: "2026-12-28T08:00:00.000Z", version: "9f3c2ab (2026-12-20)", commit: "9f3c2ab".padEnd(40, "0"), project: { repositories: ["web", "docs"], executors: 3, mode: "supervised" } }, lag: { state: "behind", count: 4 }, commands: cmds(HOST),
      update: { state: "read", at: "2026-12-20T09:41:00.000Z", from: "7a1d0ee", to: "9f3c2ab",
        redo: [{ todo: "Replay the whole playbook", command: "forge install --host " + HOST, why: ["the system role changed"], canWait: true }],
        left: [{ name: "exec-3", reason: "waiting for a restart" }], output: ["updating…", "exec-3: restart pending", "done"] } },
    { host: "forge-local", kind: "lima", attached: false, repositories: ["web"], lastRead: { at: "2026-12-27T18:10:00.000Z", version: "9f3c2ab (2026-12-20)", commit: "9f3c2ab".padEnd(40, "0") }, lag: { state: "different" }, update: { state: "unknown" }, vm: "stopped", vmName: "forge-local", commands: cmds("forge-local") },
    { host: "forge-attached", kind: "remote", attached: true, repositories: [], lastRead: null, lag: null, update: { state: "unknown" }, commands: {} },
  ],
  station: { folder: "~/forge", version: "b3c4d5e (2026-12-28)", origin: { state: "behind", count: 2 }, dependencies: "installed", screen: null },
  commands: { attach: ["forge", "attach"], install: ["forge", "install"] },
};
const prepared = (state: "prepared" | "failed") => ({ state, fingerprint: FINGERPRINT, at: "2026-12-26T11:04:08Z", seconds: 41 });
const EXECUTORS = [{ name: "exec-1", state: "prepared" as const }, { name: "exec-2", state: "prepared" as const }, { name: "exec-3", state: "failed" as const }];
const profile = { agent: "claude" as const, model: null, effort: null };
// A conversation of the Pilot that shows every mark a message can take: a bold title, a list, code (inline and a wide block), ticket keys (known T-1, T-2; an unknown one, a sub-task and an address stay text).
const PILOT_CODE = "forge ticket T-2 accept --host sample --keep-going --message \"a very long line of a command that does not fit in the bubble\"";
const PILOT_MESSAGES = [
  { who: "human" as const, at: "2026-12-30T09:00:00Z", text: "Où en sont T-1 et T-2 ? **Merci**" },
  { who: "pilot" as const, at: "2026-12-30T09:01:00Z", text: `**Point sur la file**\n\n- T-1 est en développement, \`T-1.2\` attend la QA\n- *T-2* attend ta relecture\n- T-9999 n’existe pas ici\n\nPour l’accepter :\n\n\`\`\`\n${PILOT_CODE}\n\`\`\`\n\nDétails : https://example.com/une/adresse/tres/longue/qui/reste/du/texte/sans/espace` },
].map((m) => ({ ...m, shown: m.text }));

const AGENTS: AgentsView = { host: HOST, roles: { pilot: profile, dev: profile, qa: profile }, tickets: {}, credentials: { claude: false, codex: false, opencode: false }, running: {} };

const crew = [...TEAM.map(({ name, kind, present, session, mission, orchestrator }) => ({ name, kind, present, session,
  mission: mission ? { kind: mission.kind, ticket: mission.ticket, subtask: mission.subtask } : null, ...(orchestrator ? { orchestrator } : {}) })),
  ...EXECUTORS.map((e) => ({ name: e.name, kind: "executor", present: true, session: "idle", mission: null, prepare: prepared(e.state) }))];
{
  const more = crewMore();
  for (const m of crew as Record<string, unknown>[]) if (m.name === more.prepared.name) m.prepare = more.prepared.prepare;
  (crew as unknown[]).push(...more.members);
}

// The QA's captures of T-2, through the real engine's own function and cache (in the test console's folder); the images are drawn in captures.ts.
async function captures(key: string) {
  if (key !== "T-2") return undefined;
  const appRoot = process.env.HERDR_APP_HOME ?? null;
  const home = process.env.FORGE_CONSOLE_HOME ?? process.env.MISSION_CONTROL_HOME ?? join(homedir(), ".config", "agent-forge", "console");
  return capturesOf({ ticket: key, status: "human-review", qaPasses: 1, briefs: ["notes/exports/brief.md", "notes/exports/mockup.png"], reading: T2_CAPTURES, announced: async () => true, cache: new CapturesCache(join(appRoot ?? home, "captures", HOST)), appRoot,
    fetchImage: async (id) => ({ format: "png", bytes: IMAGES[id]! }) });
}

async function mission(key: string) {
  const whole = WHOLES[key];
  if (whole === undefined) return undefined;
  const stage = stageOf(whole.ticket.status);
  if (stage === undefined) return undefined;
  const shown = await captures(key);
  const detail = missionOf({ ...whole, status: whole.ticket.status } as never, stage, observe({}, whole.subtasks, "2026-01-02T10:00:00Z"), TEAM, HOST);
  return shown === undefined ? detail : { ...detail, captures: shown };
}

/** Like the host's list: the done and the cancelled only when every status is asked for (`all`). */
const issues = (all = false) => LINES.filter((line) => all || (line.status !== "done" && line.status !== "cancelled")).map((line) => ({ ...issueOf(line), host: HOST }));

/** One action, as `engine.sh <action> <json>` prints it: the sample's answer, or the fixed refusal. */
export async function command(action: string, json = "{}"): Promise<Reply<Action>> {
  let payload: { key?: string; issueKey?: string; all?: boolean; text?: string; filter?: FilterId; brief?: string | null; repository?: string; subtask?: string; files?: string[]; kind?: string; importance?: string } = {};
  try { payload = JSON.parse(json) ?? {}; } catch { /* a read that needs none */ }
  switch (action) {
    // T-210.3: three hosts, so the page « Hôtes » shows its states (answering, a Lima VM that does not answer, one whose connection is closed). The other reads answer for the sample host only.
    case "projects.list": return { data: [
      { host: HOST, name: PROJECT, reachable: true, connection: "connected", forge: { workstation: "b3c4d5e (2026-12-28)", host: "9f3c2ab (2026-12-20)", hostCommit: "9f3c2ab".padEnd(40, "0") } },
      { host: "forge-local", name: "forge-local", reachable: false, connection: "unreachable" },
      { host: "forge-attached", name: "forge-attached", reachable: true, connection: "awaiting-human" },
    ] };
    case "issues.list": return { data: issues(payload.all === true), problems: [] };
    // The same search as the real engine's, over the sample's whole list.
    case "issues.search": return { data: searchTickets(issues(true), { text: String(payload.text ?? ""), ...(payload.filter === undefined ? {} : { filter: payload.filter }), ...(payload.brief === undefined ? {} : { brief: payload.brief }) }) };
    // The sample host creates nothing: a creation is refused in the host's own manner, so the form's refusal can be seen.
    case "tickets.new": return { error: { code: "failed", message: "L’hôte d’exemple ne crée aucun ticket." } };
    case "missions.list": return { data: LINES.filter((line) => line.status !== "done" && line.status !== "cancelled").flatMap((line) => { const i = issueOf(line); return i.missionStage ? [{ issueKey: i.key, title: i.title, stage: i.missionStage, host: HOST, phase: i.phase }] : []; }), problems: [] } as Reply<Action>;
    case "issues.show": {
      // The detail of « T-9 » comes late, so the page of a ticket can be seen while it loads.
      if (payload.key === "T-9") await new Promise((done) => setTimeout(done, 60_000));
      const line = LINES.find((l) => l.id === payload.key), whole = line && WHOLES[line.id];
      if (!line || !whole) return { error: { code: "failed", message: "Ticket inconnu." } };
      const m = await mission(line.id);
      return { data: { ...issueOf(line), host: HOST, description: consoleTicketText(whole.ticket.description, undefined as never), ...qaSummaryOf(whole.dossier), url: "", ...(m ? { mission: m } : {}), ...(whole.tour?.sensitivity ? { sensitivity: whole.tour.sensitivity } : {}) } };
    }
    case "missions.show": {
      const m = payload.issueKey === undefined ? undefined : await mission(payload.issueKey);
      return m ? { data: m } : { error: { code: "failed", message: "Mission introuvable." } };
    }
    // The code of the sample tickets (T-180.3): T-2's branches are in the clone, the others have no clone set. Nothing is run, nothing is fetched.
    case "code.fetch": return { data: sampleFetch(payload.issueKey ?? "", payload.repository ?? "web") } as Reply<Action>;
    case "code.read": return { data: sampleRead(payload.issueKey ?? "", payload.repository ?? "web", payload.subtask ?? "", payload.files) } as Reply<Action>;
    // T-196: the briefs of the sample folder and host; « Déposer » stays refused (nothing runs).
    case "briefs.local": return { data: LOCAL };
    case "briefs.deposited": return { data: { host: HOST, entries: DEPOSITED, sets: ["notes"], failed: [], unread: 0, versions: true, citations: "computed" } };
    case "briefs.search": return { data: searchBriefs(LOCAL, DEPOSITED, { text: String(payload.text ?? "") }) };
    case "briefs.diff": return { data: DIFF };
    // T-197: the page of a deposited brief and its files, from the sample (briefs-page.ts); « Ouvrir la préparation » stays refused (nothing runs).
    case "briefs.page": case "briefs.pageFile": {
      try {
        const p = payload as { set?: unknown; entry?: unknown; path?: unknown };
        return { data: action === "briefs.page" ? samplePage(p.set, p.entry) : samplePageFile(p.set, p.entry, p.path) } as Reply<Action>;
      } catch (error) { return { error: { code: (error as { code?: string }).code ?? "failed", message: (error as Error).message } } as Reply<Action>; }
    }
    case "team.list": return { data: crew };
    case "host.size": return { data: SIZE };
    case "prepare.state": return { data: PREPARE };
    case "hosts.state": return { data: HOSTS };
    // T-211.1: the picker of a host's briefs folder shows two sample folders; choosing and detaching write nothing and run nothing (the sample machine has no inventory).
    case "briefs-folder.list": return { data: { host: HOST, path: "/home/sample", shown: "~", parent: null, entries: [{ name: "briefs", briefs: 4, markdown: 1 }, { name: "notes", briefs: 0, markdown: 0 }], truncated: false } };
    case "briefs-folder.choose": return { error: { code: "failed", message: REFUSED } };
    case "hosts.detach": return { error: { code: "failed", message: REFUSED } };
    case "prepare.output": {
      const one = EXECUTORS.find((e) => e.name === (payload as { executor?: string }).executor);
      if (one === undefined) return { error: { code: "failed", message: "Exécuteur inconnu." } };
      const text = one.state === "failed" ? "+ apt-get install -y chromium\nE: Unable to locate package chromium\nprepare.sh: exit 100\n" : "+ apt-get install -y chromium\nSetting up chromium\ndone\n";
      return { data: { host: HOST, executor: one.name, state: one.state, fingerprint: FINGERPRINT, at: "2026-12-26T11:04:08Z", seconds: 41, text, bytes: text.length } };
    }
    case "agents.read": return { data: AGENTS };
    case "notebook.search": return { data: { host: HOST, ...searchNotebook({ host: HOST, canPage: true, ...notebookOf(NOTEBOOK) }, { text: String(payload.text ?? ""), kind: typeof payload.kind === "string" ? payload.kind : null, importance: typeof payload.importance === "string" ? payload.importance : null }) } };
    case "notebook.read": return { data: { host: HOST, canPage: true, ...notebookOf(NOTEBOOK) } };
    case "pilot.messages": return { data: { host: HOST, session: "idle", accepts: true, truncated: false, messages: PILOT_MESSAGES } };
    default: return { error: { code: "failed", message: REFUSED } };
  }
}

if (process.argv[1] !== undefined && import.meta.filename === process.argv[1]) {
  if (process.argv[2] === "serve") await serve(process.argv[3]!, (action, json) => command(action, json));
  else {
    // The payload comes as the real engine's one-shot has it: `@<file>` (read once, removed) or stdin.
    const source = process.argv[3];
    let json: string;
    if (source?.startsWith("@")) { json = readFileSync(source.slice(1), "utf8"); try { unlinkSync(source.slice(1)); } catch { /* gone */ } }
    else json = readFileSync(0, "utf8");
    const reply = await command(process.argv[2] ?? "", json);
    console.log(JSON.stringify(reply));
    if ("error" in reply) process.exitCode = 1;
  }
}
