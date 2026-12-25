// The engine of the test console: the reads the page makes at its start, answered from the sample tickets (data.ts), and a fixed
// refusal for everything else. It is what `herdr-app shot` looks at in an executor: no forge, no SSH, no host, no token.
// It imports serve() and the pure functions of the real engine, never engine.ts, forge.ts or rpc.ts (those reach the host);
// tests/console-sample-engine.test.ts keeps it so.
import { readFileSync, unlinkSync } from "node:fs";
import { serve } from "../engine/daemon.ts";
import type { Action, AgentsView, HostSize, Reply } from "../engine/contract.ts";
import { issueOf, missionOf, observe, stageOf } from "../engine/from-runtime.ts";
import { consoleTicketText } from "../engine/ticket-text.ts";
import { HOST, LINES, PROJECT, TEAM, WHOLES } from "./data.ts";

/** What every action that is not a read answers: nothing is written, nothing runs. */
export const REFUSED = "Console d’essai : ce geste n’agit pas, les tickets sont des exemples.";

const SIZE: HostSize = { executors: { count: 2, memory: "4GiB", cpu: 2, kind: "vm", disk: "20GiB" }, control: { memory: "2GiB" }, vm: false, repositories: [{ name: "web", repo: "example-org/web", base: "main", readable: true, deployKey: false }], packages: [] };
const profile = { agent: "claude" as const, model: null, effort: null };
const AGENTS: AgentsView = { host: HOST, roles: { pilot: profile, dev: profile, qa: profile }, tickets: {}, credentials: { claude: false, codex: false, opencode: false }, running: {} };

const crew = TEAM.map(({ name, kind, present, session, mission, orchestrator }) => ({ name, kind, present, session,
  mission: mission ? { kind: mission.kind, ticket: mission.ticket, subtask: mission.subtask } : null, ...(orchestrator ? { orchestrator } : {}) }));

function mission(key: string) {
  const whole = WHOLES[key];
  if (whole === undefined) return undefined;
  const stage = stageOf(whole.ticket.status);
  if (stage === undefined) return undefined;
  return missionOf({ ...whole, status: whole.ticket.status } as never, stage, observe({}, whole.subtasks, "2026-01-02T10:00:00Z"), TEAM, HOST);
}

const issues = () => LINES.map((line) => ({ ...issueOf(line), host: HOST }));

/** One action, as `engine.sh <action> <json>` prints it: the sample's answer, or the fixed refusal. */
export async function command(action: string, json = "{}"): Promise<Reply<Action>> {
  let payload: { key?: string; issueKey?: string } = {};
  try { payload = JSON.parse(json) ?? {}; } catch { /* a read that needs none */ }
  switch (action) {
    case "projects.list": return { data: [{ host: HOST, name: PROJECT, reachable: true, connection: "connected" }] };
    case "issues.list": return { data: issues(), problems: [] };
    case "missions.list": return { data: LINES.flatMap((line) => { const i = issueOf(line); return i.missionStage ? [{ issueKey: i.key, title: i.title, stage: i.missionStage, host: HOST, phase: i.phase }] : []; }), problems: [] } as Reply<Action>;
    case "issues.show": {
      const line = LINES.find((l) => l.id === payload.key), whole = line && WHOLES[line.id];
      if (!line || !whole) return { error: { code: "failed", message: "Ticket inconnu." } };
      const m = mission(line.id);
      return { data: { ...issueOf(line), host: HOST, description: consoleTicketText(whole.ticket.description, undefined as never), url: "", ...(m ? { mission: m } : {}) } };
    }
    case "missions.show": {
      const m = payload.issueKey === undefined ? undefined : mission(payload.issueKey);
      return m ? { data: m } : { error: { code: "failed", message: "Mission introuvable." } };
    }
    case "team.list": return { data: crew };
    case "host.size": return { data: SIZE };
    case "agents.read": return { data: AGENTS };
    case "notebook.read": return { data: { host: HOST, entries: [], truncated: false } };
    case "pilot.messages": return { data: { host: HOST, session: "idle", accepts: true, truncated: false, messages: [] } };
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
