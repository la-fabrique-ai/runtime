// `forge tickets`, `forge ticket` et `forge briefs show` sur la machine de
// l'humain (plan d des briefs, tâche 2), avec un faux hôte (ssh scripté).
import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { cmdTicket, cmdTickets } from "../cli/lib/commands/tickets.ts";
import { cmdBriefs } from "../cli/lib/commands/briefs.ts";
import { runWithDiagnostic } from "../cli/lib/diagnostic.ts";
import { laptopPilotMessages } from "../cli/lib/commands/pilot-messages.ts";
import { saveHost, type LaptopHost } from "../cli/lib/laptop/state.ts";
import { fakeContext, type ExecRule } from "./lib/fake-context.ts";
import { RPC, rpcFails, rpcRefuses, requests } from "./lib/fake-rpc.ts";

const ENV = ["FORGE_HOME", "XDG_CONFIG_HOME", "XDG_DATA_HOME", "FORGE_SSH_DIR", "LIMA_HOME"];
const saved: Record<string, string | undefined> = {};
let tmp: string;
beforeEach(() => {
  for (const k of ENV) { saved[k] = process.env[k]; delete process.env[k]; }
  tmp = mkdtempSync(join(tmpdir(), "forge-tickets-cmd-"));
  process.env.FORGE_HOME = tmp;
  saveHost(host);
});
afterEach(() => {
  for (const k of ENV) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; }
  rmSync(tmp, { recursive: true, force: true });
});
const host: LaptopHost = {
  name: "forge-local", kind: "remote", address: "203.0.113.10", port: 22, user: "alice", admin: "ubuntu",
  adminKey: "/keys/admin", exposure: "public", done: [],
};
const counts = { ready: 0, inDev: 0, done: 1, cancelled: 0 };
test("Pilot messages request JSON without forwarding the agent and preserve the reading exit codes", async () => {
  const reply = { version: 1, session: "blocked", accepts: false, truncated: false, messages: [{ who: "pilot", at: "2026-01-02T03:04:05Z", text: "A question" }] };
  const match = "'forge' 'pilot' 'messages' '--typed-only' '--checked-send' '--json'";
  const live = fakeContext({ rules: [{ match, stdout: JSON.stringify(reply) }] });
  assert.equal(await laptopPilotMessages(live, host.name, true), 0);
  assert.deepEqual(live.out_lines.map(line => JSON.parse(line)), [reply]);
  assert.ok(live.calls[0]?.includes("ForwardAgent=no"));
  const old = fakeContext({ rules: [{ match, code: 1, stderr: "Error: --json only goes with team, tickets, ticket, briefs show and sync: forge team status --json, forge tickets --json" }] });
  assert.equal(await laptopPilotMessages(old, host.name, true), 1);
  assert.match(old.err_lines.join(" "), /pilot_messages_unavailable/);
  const legacy = fakeContext({ rules: [{ match, code: 1, stderr: "Error: Unknown option '--typed-only'." }] });
  assert.equal(await laptopPilotMessages(legacy, host.name, true), 1);
  assert.match(legacy.err_lines.join(" "), /pilot_messages_unavailable/);
  assert.deepEqual(legacy.out_lines, []);
  const previous = fakeContext({ rules: [
    { match, code: 1, stderr: "Error: Unknown option '--checked-send'." },
    { match: "'--typed-only'", stdout: JSON.stringify({ ...reply, session: "working", accepts: true }) },
  ] });
  assert.equal(await laptopPilotMessages(previous, host.name, true), 1);
  assert.match(previous.err_lines.join(" "), /pilot_messages_unavailable/);
  assert.deepEqual(previous.out_lines, []);
  const unverifiable = fakeContext({ rules: [{ match, code: 2, stderr: "SSH banner\npilot_session_unverified: private detail\n" }] });
  assert.equal(await laptopPilotMessages(unverifiable, host.name, true), 2);
  assert.match(unverifiable.err_lines.join(" "), /^pilot_session_unverified:/);
  assert.doesNotMatch(unverifiable.err_lines.join(" "), /banner|private/);
  const down = fakeContext({ rules: [{ match, code: 255, stderr: "pilot_session_unverified: connection closed" }] });
  assert.equal(await laptopPilotMessages(down, host.name, true), 2);
  assert.doesNotMatch(down.err_lines.join(" "), /^pilot_session_unverified:/);
  assert.deepEqual(down.out_lines, []);
});
// What the host's handler gives (the data of the protocol's answer).
const line = (o: object) => `${JSON.stringify(o)}\n`;
// The protocol's answer line around it, as --json prints it.
const answer = (data: string) => JSON.stringify({ v: 1, ok: true, data: JSON.parse(data) });
const TICKETS = line({
  tickets: [
    { id: "T-1", title: "Held", status: "human-review", priority: 1, waiting: 1, held: true, lastQa: "ko", prs: [], subtasks: counts },
    { id: "T-2", title: "Asks", status: "dev", priority: 2, waiting: 2, held: false, lastQa: null, prs: [], subtasks: counts },
    { id: "T-3", title: "Review", status: "human-review", priority: 3, waiting: 0, held: false, lastQa: "ok", prs: [], subtasks: counts },
    { id: "T-4", title: "Merge", status: "pr-review", priority: 4, waiting: 0, held: false, lastQa: "ok", prs: ["https://github.com/o/web/pull/1"], subtasks: counts },
    { id: "T-5", title: "Busy", status: "dev", priority: 0, waiting: 0, held: false, lastQa: null, prs: [], subtasks: counts },
  ],
  problems: [],
});
const VERB: Record<string, string> = { "tickets-read": "tickets.list", "ticket-read": "ticket.read", "revision-read": "ticket.revision", "brief-read": "brief.read" };
// The host answers the verb with `data` (a line of JSON), or fails with ssh's exit code.
const hostSays = (cmd: string, data: string, code = 0, stderr = ""): ExecRule =>
  code === 0 ? { match: RPC, input: `"verb":"${VERB[cmd]}"`, stdout: `${answer(data)}\n` } : rpcFails(VERB[cmd]!, code, stderr);

test("forge tickets shows what waits for the human, in its order of precedence, then a count; --json is the host's line alone", async () => {
  const ctx = fakeContext({ rules: [hostSays("tickets-read", TICKETS)] });
  assert.equal(await cmdTickets(ctx, [], { host: "forge-local" }), 0);
  assert.deepEqual(ctx.out_lines, [
    "T-1  human-review  Held  (waits for you after two failed QAs)",
    "T-2  dev  Asks  (waits for 2 answers)",
    "T-3  human-review  Review  (waits for your review)",
    "T-4  pr-review  Merge  (waits for the merge)",
    "T-5  dev  Busy",
    "4 tickets wait for you.",
  ]);
  const json = fakeContext({ rules: [hostSays("tickets-read", TICKETS)] });
  assert.equal(await cmdTickets(json, [], { host: "forge-local", json: true }), 0);
  assert.deepEqual(json.out_lines, [answer(TICKETS)]);
  const none = fakeContext({ rules: [hostSays("tickets-read", line({ tickets: [], problems: [] }))] });
  await cmdTickets(none, [], { host: "forge-local" });
  assert.deepEqual(none.out_lines, ["no ticket under way"]);
});

const WHOLE = line({
  ticket: { id: "T-3", title: "Cart \u001b[31mred\u001b[0m", description: "The cart.", status: "dev", priority: 2, repositories: [{ name: "web", base: "main" }] },
  held: false, lastQa: null,
  briefs: [{ path: "shop/story.md", hash: "h", present: true }, { path: "shop/gone.md", hash: null, present: false }],
  subtasks: [{ id: "T-3.1", repository: "web", position: 1, rank: 1, status: "ready", kind: "implementation", fixes: null, reason: null, branch: null, pr: null, text: "The API\nmore" }],
  requests: [{ id: "2", subtask: "T-3.1", text: "Which limit?", recommended: "100", answer: null }],
  comments: [{ id: "000001", author: "agent-executor-1", kind: "note", at: "2026-11-29T10:00:00Z", text: "Did x." }],
  mission: { spec: "# Spec\n", answers: null, split: null }, actions: [],
});

test("forge ticket shows an open request with the command that answers it, a title without its escape sequence, a missing brief", async () => {
  const ctx = fakeContext({ rules: [hostSays("ticket-read", WHOLE)] });
  assert.equal(await cmdTicket(ctx, "T-3", { host: "forge-local" }), 0);
  const out = ctx.out_lines.join("\n");
  assert.ok(!out.includes("\u001b"), out);
  assert.ok(ctx.out_lines[0]!.startsWith("T-3 [dev] P2 Cart "), ctx.out_lines[0]);
  assert.ok(out.includes("Which limit?") && out.includes("recommended: 100") && out.includes("forge answer T-3 2"), out);
  assert.ok(out.includes("shop/gone.md  (gone from the store)"), out);
  assert.ok(out.includes("mission files: spec (forge ticket T-3 --spec)"), out);
  const spec = fakeContext({ rules: [hostSays("ticket-read", WHOLE)] });
  assert.equal(await cmdTicket(spec, "T-3", { host: "forge-local", file: "spec" }), 0);
  assert.deepEqual(spec.out_lines, ["# Spec"]);
});

// #262 : le titre d'une sous-tâche (lot 3) et le nom d'un geste (lot 4) dans le texte.
test("forge ticket shows a sub-task's title, else the first line of its text, and the name a screen gave", async () => {
  const w = JSON.parse(WHOLE);
  const titled = line({ ...w, subtasks: [{ ...w.subtasks[0], title: "The cart API" }, { ...w.subtasks[0], id: "T-3.2", rank: 2, title: null, text: "The pager\nmore" }],
    comments: [{ ...w.comments[0], author: "human", gesture: "g-1", by: "Ana" }] });
  const ctx = fakeContext({ rules: [hostSays("ticket-read", titled)] });
  assert.equal(await cmdTicket(ctx, "T-3", { host: "forge-local" }), 0);
  const out = ctx.out_lines.join("\n");
  assert.match(out, /T-3\.1 .* The cart API$/m);
  assert.match(out, /T-3\.2 .* The pager$/m);
  assert.match(out, /human \(note, by Ana\)/);
});

// #262 : ce qu'un adaptateur externe peut donner passe par le filtre.
test("forge ticket filters a request's id and sub-task and a comment's kind", async () => {
  const w = JSON.parse(WHOLE);
  const odd = line({ ...w, requests: [{ ...w.requests[0], id: "2\u001b[2J", subtask: "T-3.1\u001b[2J" }], comments: [{ ...w.comments[0], kind: "note\u001b[2J" }] });
  const ctx = fakeContext({ rules: [hostSays("ticket-read", odd)] });
  assert.equal(await cmdTicket(ctx, "T-3", { host: "forge-local" }), 0);
  assert.ok(!ctx.out_lines.join("\n").includes("\u001b"), ctx.out_lines.join("\n"));
});

test("forge briefs show: a file that is not text gets its size and a hint, never its bytes", async () => {
  const ctx = fakeContext({ rules: [hostSays("brief-read", line({ path: "shop/mock.pdf", bytes: 2048, text: null }))] });
  assert.equal(await cmdBriefs(ctx, ["show", "shop/mock.pdf"], { host: "forge-local" }), 0);
  assert.deepEqual(ctx.out_lines, ["shop/mock.pdf: 2048 bytes, not text (pull it to open it)"]);
});

// Step 3 of forge rpc: the reads go through the protocol, whose answer line --json prints, as forge call.
test("a host without forge rpc says to update it; with --json a host's no is the protocol's line and forge call's exit code", async () => {
  const old = fakeContext({ rules: [{ match: RPC, code: 1, stderr: "Error: unknown command 'rpc'\n" }] });
  await assert.rejects(cmdTickets(old, [], { host: "forge-local" }), /forge update --host forge-local/);
  const down = fakeContext({ rules: [hostSays("tickets-read", "", 255, "ssh: connect to host: Connection refused\n")] });
  assert.equal(await cmdTickets(down, [], { host: "forge-local" }), 2);
  assert.deepEqual(down.out_lines, []);
  const json = fakeContext({ rules: [hostSays("tickets-read", "", 255, "ssh: connect to host: Connection refused\n")] });
  assert.equal(await runWithDiagnostic(json, true, (c) => cmdTickets(c, [], { host: "forge-local", json: true })), 2);
  assert.equal(JSON.parse(json.out_lines[0]!).error.code, "unreachable");
  assert.deepEqual(json.err_lines, []); // no version 1 diagnostic any more
  const refused = fakeContext({ rules: [rpcRefuses("ticket.read", "not-found", "ticket not found: T-9")] });
  assert.equal(await runWithDiagnostic(refused, true, (c) => cmdTicket(c, "T-9", { host: "forge-local", json: true })), 1);
  assert.deepEqual(JSON.parse(refused.out_lines[0]!), { v: 1, ok: false, error: { code: "not-found", message: "ticket not found: T-9" } });
  assert.deepEqual(requests(refused)[0], { v: 1, verb: "ticket.read", params: { id: "T-9" } });
});

// Première installation, plan 1, tâche 3 : un ticket bloqué dit pourquoi, et quand l'orchestrateur réessaie.
test("forge tickets prints a ticket's problems under it, with the minutes to its next try", async () => {
  const soon = new Date(Date.now() + 5 * 60_000 - 1_000).toISOString();
  const ctx = fakeContext({ rules: [hostSays("tickets-read", line({
    tickets: [{ id: "T-2", title: "Stuck", status: "dev", priority: 1, waiting: 0, held: false, lastQa: null, prs: [], subtasks: counts,
      problems: [{ text: "T-2: assign T-2.1 to agent-executor-1: web has no branch main", retryAt: soon }, { text: "T-2: something else", retryAt: null }] }],
    problems: [],
  }))] });
  assert.equal(await cmdTickets(ctx, [], { host: "forge-local" }), 0);
  assert.deepEqual(ctx.out_lines, [
    "T-2  dev  Stuck",
    "    stuck: T-2: assign T-2.1 to agent-executor-1: web has no branch main (next try in 5 min)",
    "    stuck: T-2: something else",
  ]);
});

// #240, lot 3 : le code d'un problème, d'une liste ouverte : un code inconnu passe, ce qui n'en a pas la forme non.
test("a problem's code is checked by its form: a known or unknown code passes, anything else is refused", async () => {
  const at = (code: unknown) => line({ tickets: [{ id: "T-2", title: "Stuck", status: "dev", priority: 1, waiting: 0, held: false, lastQa: null, prs: [],
    subtasks: counts, problems: [{ code, text: "T-2: x", retryAt: null }] }], problems: [] });
  for (const ok of ["branch-missing", "some-future-code"]) {
    assert.equal(await cmdTickets(fakeContext({ rules: [hostSays("tickets-read", at(ok))] }), [], { host: "forge-local", json: true }), 0, ok);
  }
  for (const bad of ["Branch Missing", "x; reboot", 3, null]) {
    await assert.rejects(cmdTickets(fakeContext({ rules: [hostSays("tickets-read", at(bad))] }), [], { host: "forge-local", }), /not a list of tickets/, String(bad));
  }
  // The same in a ticket's detail.
  const whole = (code: unknown) => line({ ...JSON.parse(WHOLE), problems: [{ code, text: "T-3: x", retryAt: null }] });
  assert.equal(await cmdTicket(fakeContext({ rules: [hostSays("ticket-read", whole("base-error"))] }), "T-3", { host: "forge-local", json: true }), 0);
  await assert.rejects(cmdTicket(fakeContext({ rules: [hostSays("ticket-read", whole("x; reboot"))] }), "T-3", { host: "forge-local", }), /not a ticket/);
});

// Relecture de la PR 226, point 3.
test("forge ticket without an id, the host down: exit 2", async () => {
  const down = fakeContext({ rules: [hostSays("tickets-read", "", 255, "ssh: connect to host: Connection refused")] });
  assert.equal(await cmdTicket(down, undefined, { host: "forge-local" }), 2);
  assert.deepEqual(down.out_lines, []);
});

// #240, lot 1 : awaits, working et qa, chacun vérifié avant d'être montré ou rendu.
test("awaits, working and qa are checked: valid ones pass, a wrong value is refused", async () => {
  const ok = { id: "T-2", title: "Asks", status: "dev", priority: 2, waiting: 1, held: false, lastQa: null, prs: [], subtasks: counts,
    awaits: "answer", working: [{ subtask: "T-2.1", executor: "agent-executor-1", kind: "dev" }, { subtask: "T-2.2", executor: null, kind: "dev" }] };
  const good = fakeContext({ rules: [hostSays("tickets-read", line({ tickets: [ok], problems: [] }))] });
  assert.equal(await cmdTickets(good, [], { host: "forge-local", json: true }), 0);
  for (const bad of [{ awaits: "Later!" }, { working: [{ subtask: "T-2.1; rm", executor: null, kind: "dev" }] },
    { working: [{ subtask: "T-2.1", executor: "../x", kind: "dev" }] }, { working: [{ subtask: "T-2.1", executor: null, kind: "nap" }] },
    { heldReason: "tired" }]) {
    const ctx = fakeContext({ rules: [hostSays("tickets-read", line({ tickets: [{ ...ok, ...bad }], problems: [] }))] });
    await assert.rejects(cmdTickets(ctx, [], { host: "forge-local", }), /not a list of tickets/, JSON.stringify(bad));
  }
  const pass = { verdict: "ko", event: 7, outcome: "fixes", at: "2026-12-02T10:00:00Z", subtask: "T-3.1", ran: ["npm test"],
    defects: [{ subtask: null, text: "slow" }], fixes: ["T-3.2"] };
  const whole = (qa: unknown) => line({ ...JSON.parse(WHOLE), qa });
  const g = fakeContext({ rules: [hostSays("ticket-read", whole([pass]))] });
  assert.equal(await cmdTicket(g, "T-3", { host: "forge-local", json: true }), 0);
  for (const bad of [{ verdict: "maybe" }, { fixes: ["T-3.2 x"] }, { defects: [{ subtask: 3, text: "x" }] }, { at: 5 }, { reportId: "12; rm" }]) {
    const ctx = fakeContext({ rules: [hostSays("ticket-read", whole([{ ...pass, ...bad }]))] });
    await assert.rejects(cmdTicket(ctx, "T-3", { host: "forge-local", }), /not a ticket/, JSON.stringify(bad));
  }
  // Le complément de la relecture : reportId et heldReason, valides puis faux.
  const held = (reason: unknown) => line({ ...JSON.parse(WHOLE), held: true, heldReason: reason, qa: [{ ...pass, reportId: "000004" }] });
  for (const r of ["two-kos", "no-defect", null]) {
    assert.equal(await cmdTicket(fakeContext({ rules: [hostSays("ticket-read", held(r))] }), "T-3", { host: "forge-local", json: true }), 0, String(r));
  }
  await assert.rejects(cmdTicket(fakeContext({ rules: [hostSays("ticket-read", held("bored"))] }), "T-3", { host: "forge-local", }), /not a ticket/);
  const okLine = { ...ok, held: true, heldReason: "two-kos" };
  assert.equal(await cmdTickets(fakeContext({ rules: [hostSays("tickets-read", line({ tickets: [okLine], problems: [] }))] }), [], { host: "forge-local", json: true }), 0);
});

// Lot 4 : une valeur d'awaits inconnue se montre, la préparation se lit, une version aussi.
test("an awaits this forge does not know is shown, never refused; the four of a preparation have their words", async () => {
  const t = (awaits: string) => ({ id: "T-7", title: "Prep", status: "spec", priority: 0, waiting: 0, held: false, lastQa: null, prs: [], subtasks: counts,
    awaits, preparing: "interview", pilot: { state: "waiting", on: null, since: "2026-12-04T09:00:00.000Z" } });
  const ctx = fakeContext({ rules: [hostSays("tickets-read", line({ tickets: [t("question"), { ...t("spec-approval"), id: "T-8" }, { ...t("tea-time"), id: "T-9" }], problems: [] }))] });
  assert.equal(await cmdTickets(ctx, [], { host: "forge-local" }), 0);
  const out = ctx.out_lines.join("\n");
  assert.match(out, /T-7 .*waits for your answers to the Pilot's questions/);
  assert.match(out, /T-8 .*waits for your approval of the spec/);
  assert.match(out, /T-9 .*waits for you \(tea-time\)/);
});

test("forge ticket --json checks a preparation; forge ticket <id> revision spec 1 reads one version", async () => {
  const prep = { phase: "spec-review", since: "2026-12-04T09:12:00.000Z", openedBy: null, interviewEnded: true,
    pilot: { state: "waiting", on: null, since: "2026-12-04T09:12:00.000Z" },
    questions: [{ id: "1", text: "Rows?", context: "c", recommended: "20", answer: "20", revision: 1, at: "2026-12-04T08:00:00.000Z", answeredAt: "2026-12-04T08:30:00.000Z", answeredBy: null }],
    spec: { revisions: [{ revision: 1, writtenAt: "2026-12-04T09:12:00.000Z", note: "n", approvedAt: null, approvedBy: null }], text: "# Spec" },
    split: { revisions: [], items: null } };
  const whole = (p: unknown) => line({ ...JSON.parse(WHOLE), preparation: p });
  assert.equal(await cmdTicket(fakeContext({ rules: [hostSays("ticket-read", whole(prep))] }), "T-3", { host: "forge-local", json: true }), 0);
  assert.equal(await cmdTicket(fakeContext({ rules: [hostSays("ticket-read", whole(null))] }), "T-3", { host: "forge-local", json: true }), 0);
  await assert.rejects(cmdTicket(fakeContext({ rules: [hostSays("ticket-read", whole({ ...prep, phase: 4 }))] }), "T-3", { host: "forge-local", }), /not a ticket/);
  const shown = fakeContext({ rules: [hostSays("ticket-read", whole(prep))] });
  assert.equal(await cmdTicket(shown, "T-3", { host: "forge-local" }), 0);
  assert.match(shown.out_lines.join("\n"), /Preparation: spec-review/);
  // L'id d'une question peut venir d'un adaptateur externe : filtré comme tout texte de la base.
  const odd = fakeContext({ rules: [hostSays("ticket-read", whole({ ...prep, questions: [{ ...prep.questions[0], id: "1\u001b[2J", answer: null, answeredAt: null }] }))] });
  assert.equal(await cmdTicket(odd, "T-3", { host: "forge-local" }), 0);
  assert.ok(!odd.out_lines.join("\n").includes("\u001b"), odd.out_lines.join("\n"));
  const v = { ticket: "T-3", file: "split", revision: 1, text: null, items: [{ repository: "web", title: "The pager", text: "Add it.", covers: ["20 rows"] }],
    note: "Two steps.", at: "2026-12-04T09:12:00.000Z", approvedAt: null, approvedBy: null };
  const r = fakeContext({ rules: [hostSays("revision-read", line(v))] });
  assert.equal(await cmdTicket(r, "T-3", { host: "forge-local", json: true, revision: { file: "split", n: "1" } }), 0);
  assert.deepEqual(JSON.parse(r.out_lines.at(-1)!), { v: 1, ok: true, data: v });
  assert.deepEqual(requests(r)[0]!.params, { id: "T-3", file: "split", revision: 1 });
  const text = fakeContext({ rules: [hostSays("revision-read", line(v))] });
  assert.equal(await cmdTicket(text, "T-3", { host: "forge-local", revision: { file: "split", n: "1" } }), 0);
  assert.match(text.out_lines.join("\n"), /The pager[\s\S]*covers: 20 rows/);
});

// #240, lot 2 : base, baseBranch et repository dans le détail, vérifiés comme dans la liste.
test("forge ticket --json checks base, baseBranch and repository: valid ones pass, a wrong value is refused", async () => {
  const whole = (o: object) => line({ ...JSON.parse(WHOLE), ...o });
  for (const ok of [{ base: "behind", baseBranch: "main", repository: "o/web" }, { base: null, baseBranch: null, repository: null }, {}]) {
    assert.equal(await cmdTicket(fakeContext({ rules: [hostSays("ticket-read", whole(ok))] }), "T-3", { host: "forge-local", json: true }), 0, JSON.stringify(ok));
  }
  for (const bad of [{ base: "stale" }, { baseBranch: 3 }, { repository: ["o/web"] }]) {
    await assert.rejects(cmdTicket(fakeContext({ rules: [hostSays("ticket-read", whole(bad))] }), "T-3", { host: "forge-local", }), /not a ticket/, JSON.stringify(bad));
  }
});

// #240, lot 2 : la sous-tâche d'un commentaire, un id de sous-tâche ou null.
test("forge ticket --json checks each comment's sub-task: an id or null passes, anything else is refused", async () => {
  const withSub = (subtask: unknown) => { const w = JSON.parse(WHOLE); w.comments[0].subtask = subtask; return line(w); };
  for (const ok of ["T-3.1", null]) {
    assert.equal(await cmdTicket(fakeContext({ rules: [hostSays("ticket-read", withSub(ok))] }), "T-3", { host: "forge-local", json: true }), 0, String(ok));
  }
  for (const bad of ["T-3.1; rm", 3]) {
    await assert.rejects(cmdTicket(fakeContext({ rules: [hostSays("ticket-read", withSub(bad))] }), "T-3", { host: "forge-local", }), /not a ticket/, String(bad));
  }
});

// Relecture de la #241 : le préfixe des tickets se règle (project.tickets.prefix).
test("working and qa accept the sub-tasks of a project with another prefix", async () => {
  const ok = { id: "WEB-2", title: "Asks", status: "dev", priority: 2, waiting: 0, held: false, lastQa: null, prs: [], subtasks: counts,
    awaits: null, working: [{ subtask: "WEB-2.1", executor: "agent-executor-1", kind: "dev" }] };
  const good = fakeContext({ rules: [hostSays("tickets-read", line({ tickets: [ok], problems: [] }))] });
  assert.equal(await cmdTickets(good, [], { host: "forge-local", json: true }), 0);
  const pass = { verdict: "ko", event: 7, outcome: "fixes", at: "2026-12-02T10:00:00Z", subtask: "WEB-3.1", ran: [],
    defects: [{ subtask: "WEB-3.1", text: "slow" }], fixes: ["WEB-3.2"] };
  const g = fakeContext({ rules: [hostSays("ticket-read", line({ ...JSON.parse(WHOLE), qa: [pass] }))] });
  assert.equal(await cmdTicket(g, "T-3", { host: "forge-local", json: true }), 0);
});

// #240, lot 3 : updatedAt, waitingSince, le titre et les passages de chaque sous-tâche, vérifiés avant d'être rendus.
test("updatedAt, waitingSince, a sub-task's title and runs are checked: valid ones pass, a wrong value is refused", async () => {
  const ok = { id: "T-2", title: "Asks", status: "dev", priority: 2, waiting: 1, held: false, lastQa: null, prs: [], subtasks: counts,
    awaits: "answer", updatedAt: "2026-12-03T10:00:00.000Z", waitingSince: "2026-12-03T09:00:00Z" };
  const list = (t: object) => fakeContext({ rules: [hostSays("tickets-read", line({ tickets: [t], problems: [] }))] });
  for (const good of [ok, { ...ok, waitingSince: null, updatedAt: null }]) {
    assert.equal(await cmdTickets(list(good), [], { host: "forge-local", json: true }), 0, JSON.stringify(good));
  }
  for (const bad of [{ updatedAt: "yesterday" }, { waitingSince: 5 }, { waitingSince: "soon" }]) {
    await assert.rejects(cmdTickets(list({ ...ok, ...bad }), [], { host: "forge-local", }), /not a list of tickets/, JSON.stringify(bad));
  }
  const run = { id: "1", executor: "agent-executor-1", kind: "dev", startedAt: "2026-12-03T09:00:00Z", endedAt: "2026-12-03T10:00:00Z", outcome: "done" };
  const whole = (top: object, sub: object) => {
    const w = JSON.parse(WHOLE);
    w.subtasks = w.subtasks.map((s: object) => ({ ...s, title: "The API", runs: [run], ...sub }));
    return line({ ...w, awaits: "review", waitingSince: "2026-12-03T09:00:00Z", ticket: { ...w.ticket, updatedAt: "2026-12-03T10:00:00Z" }, ...top });
  };
  const one = (body: string) => fakeContext({ rules: [hostSays("ticket-read", body)] });
  for (const [top, sub] of [[{}, {}], [{ waitingSince: null, awaits: null }, { title: null, runs: [{ ...run, endedAt: null, outcome: null }] }]] as const) {
    assert.equal(await cmdTicket(one(whole(top, sub)), "T-3", { host: "forge-local", json: true }), 0, JSON.stringify([top, sub]));
  }
  for (const [top, sub] of [[{ awaits: 3 }, {}], [{ waitingSince: "x" }, {}], [{}, { title: 3 }], [{}, { title: "two\nlines" }],
    [{}, { runs: [{ ...run, kind: "nap" }] }], [{}, { runs: [{ ...run, outcome: "won" }] }], [{}, { runs: [{ ...run, executor: "../x" }] }],
    [{}, { runs: [{ ...run, startedAt: "now" }] }], [{}, { runs: [{ ...run, endedAt: null }] }]] as const) {
    await assert.rejects(cmdTicket(one(whole(top, sub)), "T-3", { host: "forge-local", }), /not a ticket/, JSON.stringify([top, sub]));
  }
  // A ticket's updatedAt that is not a date.
  const w = JSON.parse(whole({}, {}));
  w.ticket.updatedAt = "late";
  await assert.rejects(cmdTicket(one(line(w)), "T-3", { host: "forge-local", }), /not a ticket/);
});

test("Pilot messages recognize both structured host diagnostics across SSH", async () => {
  for (const [code, category, message, expected] of [
    [1, "usage", "Unknown option '--typed-only'.", "pilot_messages_unavailable:"],
    [2, "unreachable", "pilot_session_unverified: private detail", "pilot_session_unverified:"],
  ] as const) {
    const stderr = "SSH banner\n" + JSON.stringify({ version: 1, error: { code: category, message } });
    const ctx = fakeContext({ rules: [{ match: "'pilot' 'messages'", code, stderr }] });
    assert.equal(await laptopPilotMessages(ctx, host.name, true), code);
    assert.equal(ctx.err_lines.length, 1);
    assert.ok(ctx.err_lines[0].startsWith(expected), ctx.err_lines[0]);
    assert.doesNotMatch(ctx.err_lines[0], /private|banner/);
    assert.deepEqual(ctx.out_lines, []);
    assert.equal(ctx.calls.length, 1);
  }
});

test("Pilot messages report the host's unsupported reply version to the JSON caller", async () => {
  const ctx = fakeContext({ rules: [{ match: "'pilot' 'messages'", stdout: '{"version":2}' }] });
  const code = await runWithDiagnostic(ctx, true, c => laptopPilotMessages(c, host.name, true));
  assert.equal(code, 1);
  const { error } = JSON.parse(ctx.err_lines.at(-1)!);
  assert.deepEqual([error.code, error.expected, error.received], ["version-mismatch", 1, 2]);
  assert.deepEqual(ctx.out_lines, []);
});
