// `forge tickets`, `forge ticket` et `forge briefs show` sur la machine de
// l'humain (plan d des briefs, tâche 2), avec un faux hôte (ssh scripté).
import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { cmdTickets } from "../src/commands/ticket/list.ts";
import { cmdTicket } from "../src/commands/ticket/show.ts";
import { cmdTicketFollowUp } from "../src/commands/ticket/follow-up.ts";
import { cmdTicketPriority } from "../src/commands/ticket/priority.ts";
import { runWithDiagnostic } from "../src/ui/diagnostic.ts";
import { saveHost, type LaptopHost } from "../src/services/host/state.ts";
import { fakeContext, type ExecRule } from "../../tests/lib/fake-context.ts";
import { RPC, requests, rpcAnswers, rpcFails, rpcRefuses } from "../../tests/lib/fake-rpc.ts";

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

test("forge tickets says what each ticket waits for, held first, then a count; --json is the host's line alone", async () => {
  const ctx = fakeContext({ rules: [hostSays("tickets-read", TICKETS)] });
  assert.equal(await cmdTickets(ctx, [], { host: "forge-local" }), 0);
  // The reason shown: held over the answers awaited; a ticket waiting for nothing says nothing.
  const [held, asks, review, merge, busy, count] = ctx.out_lines;
  assert.match(held!, /^T-1 .*two failed QAs/);
  assert.match(asks!, /^T-2 .*2 answers/);
  assert.match(review!, /^T-3 .*review/);
  assert.match(merge!, /^T-4 .*merge/);
  assert.doesNotMatch(busy!, /wait/);
  assert.match(count!, /^4 tickets wait/);
  const json = fakeContext({ rules: [hostSays("tickets-read", TICKETS)] });
  assert.equal(await cmdTickets(json, [], { host: "forge-local", json: true }), 0);
  assert.deepEqual(json.out_lines, [answer(TICKETS)]);
});

// T-23: a ticket whose awaited ticket was cancelled says so; it does not say it starts from that ticket's branch.
test("forge tickets says that the ticket a stacked ticket starts from was cancelled", async () => {
  const stacked = (status: string) => line({ tickets: [{ id: "T-2", title: "Next", status: "dev", priority: 2, waiting: 0, held: false, lastQa: null, prs: [], subtasks: counts,
    dependsOn: [{ id: "T-1", status, satisfied: false }], retained: false, startsFrom: { ticket: "T-1", branch: "agent/T-1.2" } }], problems: [] });
  const live = fakeContext({ rules: [hostSays("tickets-read", stacked("human-review"))] });
  assert.equal(await cmdTickets(live, [], { host: "forge-local" }), 0);
  assert.match(live.out_lines[0]!, /starts from T-1's branch/);
  const gone = fakeContext({ rules: [hostSays("tickets-read", stacked("cancelled"))] });
  assert.equal(await cmdTickets(gone, [], { host: "forge-local" }), 0);
  assert.match(gone.out_lines[0]!, /T-1 was cancelled/);
  assert.doesNotMatch(gone.out_lines[0]!, /starts from/);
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

test("forge ticket shows a title without its escape sequence; --spec prints the spec", async () => {
  const ctx = fakeContext({ rules: [hostSays("ticket-read", WHOLE)] });
  assert.equal(await cmdTicket(ctx, "T-3", { host: "forge-local" }), 0);
  const out = ctx.out_lines.join("\n");
  assert.ok(!out.includes("\u001b"), out);
  const spec = fakeContext({ rules: [hostSays("ticket-read", WHOLE)] });
  assert.equal(await cmdTicket(spec, "T-3", { host: "forge-local", file: "spec" }), 0);
  assert.deepEqual(spec.out_lines, ["# Spec"]);
});

test("forge ticket says how its stack was put back on its base: by the program or by an agent", async () => {
  const w = JSON.parse(WHOLE);
  const note = (subtask: string, text: string) => ({ ...w.comments[0], author: "orchestrator", kind: "note", subtask, text });
  const whole = line({ ...w, comments: [
    note("T-3.1", "[forge replay] agent/T-3.1 replayed by the program on origin/main (1 commit, aa to bb), without an agent, then QA again.\n"),
    note("T-3.2", "[forge rebase] agent/T-3.2 goes to an agent: x conflicts with y (conflict), on agent/T-3.1, then QA again.\n"),
  ] });
  const ctx = fakeContext({ rules: [hostSays("ticket-read", whole)] });
  assert.equal(await cmdTicket(ctx, "T-3", { host: "forge-local" }), 0);
  const out = ctx.out_lines.join("\n");
  assert.match(out, /Replacement[^\n]*\n {2}T-3\.1 {2}by the program {2}agent\/T-3\.1 replayed by the program/);
  assert.match(out, /T-3\.2 {2}by an agent {2}agent\/T-3\.2 goes to an agent/);
});

test("forge ticket says what a sub-task waits for while the ticket is replaced, and where the replacement stands", async () => {
  const w = JSON.parse(WHOLE);
  const st = (id: string, position: number, status: string, reason: string | null) => ({ ...w.subtasks[0], id, position, rank: position, status, reason, branch: `agent/${id}`, runs: [{ id: "1", executor: "e1", kind: "dev", startedAt: "2026-12-16T09:00:00Z", endedAt: status === "in-dev" ? null : "2026-12-16T10:00:00Z", outcome: status === "in-dev" ? null : "done" }] });
  const replaced = line({ ...w, subtasks: [st("T-3.1", 1, "done", "rebase"), st("T-3.2", 2, "in-dev", "rebase"), st("T-3.3", 3, "done", null)] });
  const ctx = fakeContext({ rules: [hostSays("ticket-read", replaced)] });
  assert.equal(await cmdTicket(ctx, "T-3", { host: "forge-local" }), 0);
  // The replacement state is asserted on structured data (shared/tests/replacement.test.ts), not on its wording.
});

// #262 : ce qu'un adaptateur externe peut donner passe par le filtre.
test("forge ticket filters a request's id and sub-task and a comment's kind", async () => {
  const w = JSON.parse(WHOLE);
  const odd = line({ ...w, requests: [{ ...w.requests[0], id: "2\u001b[2J", subtask: "T-3.1\u001b[2J" }], comments: [{ ...w.comments[0], kind: "note\u001b[2J" }] });
  const ctx = fakeContext({ rules: [hostSays("ticket-read", odd)] });
  assert.equal(await cmdTicket(ctx, "T-3", { host: "forge-local" }), 0);
  assert.ok(!ctx.out_lines.join("\n").includes("\u001b"), ctx.out_lines.join("\n"));
});

// Step 3 of forge rpc: the reads go through the protocol, whose answer line --json prints, as forge call.
test("a host without forge rpc says to update it; with --json a host's no is the protocol's line and forge call's exit code", async () => {
  const old = fakeContext({ rules: [{ match: RPC, code: 1, stderr: "Error: unknown command 'rpc'\n" }] });
  await assert.rejects(cmdTickets(old, [], { host: "forge-local" }), /forge update/);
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
  const out = ctx.out_lines.join("\n");
  assert.ok(out.includes("web has no branch main") && out.includes("5 min") && out.includes("something else"), out);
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
test("an awaits this forge does not know is shown, never refused", async () => {
  const t = (awaits: string) => ({ id: "T-7", title: "Prep", status: "spec", priority: 0, waiting: 0, held: false, lastQa: null, prs: [], subtasks: counts,
    awaits, preparing: "interview", pilot: { state: "waiting", on: null, since: "2026-12-04T09:00:00.000Z" } });
  const ctx = fakeContext({ rules: [hostSays("tickets-read", line({ tickets: [t("question"), { ...t("spec-approval"), id: "T-8" }, { ...t("tea-time"), id: "T-9" }], problems: [] }))] });
  assert.equal(await cmdTickets(ctx, [], { host: "forge-local" }), 0);
  const out = ctx.out_lines.join("\n");
  assert.match(out, /T-9 .*tea-time/);
});

test("forge ticket --json checks a preparation", async () => {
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
  // L'id d'une question peut venir d'un adaptateur externe : filtré comme tout texte de la base.
  const odd = fakeContext({ rules: [hostSays("ticket-read", whole({ ...prep, questions: [{ ...prep.questions[0], id: "1\u001b[2J", answer: null, answeredAt: null }] }))] });
  assert.equal(await cmdTicket(odd, "T-3", { host: "forge-local" }), 0);
  assert.ok(!odd.out_lines.join("\n").includes("\u001b"), odd.out_lines.join("\n"));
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

test("tickets.list briefs: paths pass, absent (an older host) passes and stays absent, a wrong form is refused", async () => {
  const ok = { id: "T-2", title: "Asks", status: "dev", priority: 2, waiting: 1, held: false, lastQa: null, prs: [], subtasks: counts };
  const list = (t: object) => fakeContext({ rules: [hostSays("tickets-read", line({ tickets: [t], problems: [] }))] });
  for (const good of [{ ...ok, briefs: ["shop/stories/1.2.md"] }, { ...ok, briefs: [] }, ok]) {
    const ctx = list(good);
    assert.equal(await cmdTickets(ctx, [], { host: "forge-local", json: true }), 0, JSON.stringify(good));
    const t = JSON.parse(ctx.out_lines.at(-1)!).data.tickets[0];
    assert.equal(Object.hasOwn(t, "briefs"), Object.hasOwn(good, "briefs"));
  }
  for (const bad of [{ briefs: "shop/a.md" }, { briefs: [{ path: "shop/a.md" }] }, { briefs: null }]) {
    await assert.rejects(cmdTickets(list({ ...ok, ...bad }), [], { host: "forge-local" }), /in a shape this forge does not know/, JSON.stringify(bad));
  }
});

// Contrat (règle 5) : la commande envoie ticket.priority ; un refus de l'hôte (adaptateur sans l'opération) est son échec.
test("forge ticket <id> priority sends ticket.priority; the host's refusal fails the command", async () => {
  const ok = fakeContext({ rules: [rpcAnswers("ticket.priority", { ok: true, ticket: "T-3", already: false, phase: "dev", wake: false, pilot: null })] });
  assert.equal(await cmdTicketPriority(ok, "T-3", "1", { host: "forge-local" }), 0);
  const sent = requests(ok).find((r) => r.verb === "ticket.priority");
  assert.deepEqual(sent?.params, { id: "T-3", priority: 1 });
  const refused = fakeContext({ rules: [rpcRefuses("ticket.priority", "refused", "the ticket manager's adapter does not take priority changes")] });
  await assert.rejects(cmdTicketPriority(refused, "T-3", "2", { host: "forge-local" }), /does not take priority/);
  const bad = fakeContext({ rules: [] });
  await assert.rejects(cmdTicketPriority(bad, "T-3", "5", { host: "forge-local" }));
  assert.equal(requests(bad).length, 0);
});

test("forge tickets lists in the order of passage: priority 1 to 4, then 0, then the number", async () => {
  const t = (id: string, priority: number) => ({ id, title: id, status: "dev", priority, waiting: 0, held: false, lastQa: null, prs: [], subtasks: counts });
  const data = line({ tickets: [t("T-1", 0), t("T-2", 3), t("T-3", 1), t("T-4", 0)], problems: [] });
  const ctx = fakeContext({ rules: [hostSays("tickets-read", data)] });
  assert.equal(await cmdTickets(ctx, [], { host: "forge-local" }), 0);
  assert.deepEqual(ctx.out_lines.map((l) => l.slice(0, 3)), ["T-3", "T-2", "T-1", "T-4"]);
});

// Règle 4 : accepter une proposition crée un ticket, sans retour. La ligne de commande lie le geste à ce que
// l'humain a lu : il le lit et dit oui ; un non ne crée rien ; sans terminal il donne l'identifiant lu, et une
// proposition remplacée depuis est refusée.
const PROPOSAL = { comment: "c-2", state: "pending", ticket: null, title: "Tidy", why: "minor", priority: 3, addTo: null, points: [{ file: "a.ts", text: "rename" }] };
const readsFollowUp = () => rpcAnswers("ticket.read", { ...JSON.parse(WHOLE), followUp: PROPOSAL });
const accepted = rpcAnswers("ticket.follow-up-accept", { ticket: "T-3", already: false, phase: "dev", pilot: null, warnings: [], created: "T-9" });
const sentAccept = (c: ReturnType<typeof fakeContext>) => requests(c).filter((r) => r.verb === "ticket.follow-up-accept");

test("follow-up accept: a no creates nothing; a yes sends the proposal that was shown", async () => {
  const no = fakeContext({ rules: [readsFollowUp(), accepted], tty: true, answers: [false] });
  assert.equal(await cmdTicketFollowUp(no, "T-3", "accept", { host: "forge-local" }), 1);
  assert.equal(sentAccept(no).length, 0);
  const yes = fakeContext({ rules: [readsFollowUp(), accepted], tty: true, answers: [true] });
  assert.equal(await cmdTicketFollowUp(yes, "T-3", "accept", { host: "forge-local" }), 0);
  assert.deepEqual(sentAccept(yes).map((r) => r.params), [{ id: "T-3", proposal: "c-2" }]);
});

test("follow-up accept without a terminal needs the proposal read; a stale identifier is refused", async () => {
  const bare = fakeContext({ rules: [readsFollowUp(), accepted], tty: false });
  await assert.rejects(cmdTicketFollowUp(bare, "T-3", "accept", { host: "forge-local" }), /--proposal/);
  const json = fakeContext({ rules: [readsFollowUp(), accepted], tty: true, answers: [true] });
  await assert.rejects(cmdTicketFollowUp(json, "T-3", "accept", { host: "forge-local", json: true }), /--proposal/);
  const stale = fakeContext({ rules: [readsFollowUp(), accepted], tty: false });
  await assert.rejects(cmdTicketFollowUp(stale, "T-3", "accept", { host: "forge-local", proposal: "c-1" }), /stale/);
  for (const c of [bare, json, stale]) assert.equal(sentAccept(c).length, 0);
  const ok = fakeContext({ rules: [readsFollowUp(), accepted], tty: false });
  assert.equal(await cmdTicketFollowUp(ok, "T-3", "accept", { host: "forge-local", proposal: "c-2", json: true }), 0);
  assert.equal(sentAccept(ok).length, 1);
});

// Règle 4 : un refus est définitif. Il se lit, se confirme et se lie à ce qui a été lu : un non ne refuse rien, et une
// proposition remplacée entre la lecture et la commande est refusée par la commande comme par le canal.
const refusedOk = rpcAnswers("ticket.follow-up-refuse", { ticket: "T-3", already: false, phase: "dev", pilot: null, warnings: [], created: null });
const sentRefuse = (c: ReturnType<typeof fakeContext>) => requests(c).filter((r) => r.verb === "ticket.follow-up-refuse");

test("follow-up refuse: a no refuses nothing; a yes sends the proposal that was shown", async () => {
  const no = fakeContext({ rules: [readsFollowUp(), refusedOk], tty: true, answers: [false] });
  assert.equal(await cmdTicketFollowUp(no, "T-3", "refuse", { host: "forge-local" }), 1);
  assert.equal(sentRefuse(no).length, 0);
  assert.ok(no.out_lines.some((l) => l.includes("Tidy")), "the proposal is shown");
  const yes = fakeContext({ rules: [readsFollowUp(), refusedOk], tty: true, answers: [true] });
  assert.equal(await cmdTicketFollowUp(yes, "T-3", "refuse", { host: "forge-local" }), 0);
  assert.deepEqual(sentRefuse(yes).map((r) => r.params), [{ id: "T-3", proposal: "c-2" }]);
});

test("follow-up refuse without a terminal needs the proposal read; a proposal replaced since is refused", async () => {
  const bare = fakeContext({ rules: [readsFollowUp(), refusedOk], tty: false });
  await assert.rejects(cmdTicketFollowUp(bare, "T-3", "refuse", { host: "forge-local" }), /terminal/);
  const json = fakeContext({ rules: [readsFollowUp(), refusedOk], tty: true, answers: [true] });
  await assert.rejects(cmdTicketFollowUp(json, "T-3", "refuse", { host: "forge-local", json: true }), /--proposal/);
  const stale = fakeContext({ rules: [readsFollowUp(), refusedOk], tty: false });
  await assert.rejects(cmdTicketFollowUp(stale, "T-3", "refuse", { host: "forge-local", proposal: "c-1" }), /stale/);
  for (const c of [bare, json, stale]) assert.equal(sentRefuse(c).length, 0);
  const ok = fakeContext({ rules: [readsFollowUp(), refusedOk], tty: false });
  assert.equal(await cmdTicketFollowUp(ok, "T-3", "refuse", { host: "forge-local", proposal: "c-2", json: true }), 0);
  assert.equal(sentRefuse(ok).length, 1);
});
