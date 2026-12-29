// L'accueil de la boucle de forge : ce qui attend l'humain d'abord, puis les entrées fixes ; et le
// Pilote, dont l'envoi est lié à la conversation qui vient d'être lue (plan de la petite CLI, tâche 4).
import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { waitingTickets } from "../src/commands/guide/home.ts";
import { cmdGuide } from "../src/commands/guide/index.ts";
import type { TicketLine } from "../src/services/host/reading.ts";
import { saveHost, type LaptopHost } from "../src/services/host/state.ts";
import { fakeContext } from "../../tests/lib/fake-context.ts";
import { requests, rpcAnswers, rpcFails, rpcRefuses } from "../../tests/lib/fake-rpc.ts";

const ENV = ["FORGE_HOME", "XDG_CONFIG_HOME", "XDG_DATA_HOME", "FORGE_SSH_DIR", "LIMA_HOME"];
const saved: Record<string, string | undefined> = {};
let tmp: string;
const HOST: LaptopHost = {
  name: "forge-local", kind: "remote", address: "203.0.113.10", port: 22, user: "u", admin: "ubuntu", adminKey: "/k", exposure: "public", done: [],
};
beforeEach(() => {
  for (const k of ENV) { saved[k] = process.env[k]; delete process.env[k]; }
  tmp = mkdtempSync(join(tmpdir(), "forge-guide-"));
  process.env.FORGE_HOME = tmp;
  saveHost(HOST);
});
afterEach(() => {
  for (const k of ENV) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; }
  rmSync(tmp, { recursive: true, force: true });
});

const t = (id: string, more: object) => ({ id, title: id, status: "dev", problems: [], ...more });
// A line of tickets.list as the host gives it.
const line = (id: string, status: string, more: object = {}) => ({
  id, title: `Ticket ${id}`, status, priority: 2, waiting: 0, held: false, lastQa: null, prs: [],
  subtasks: { ready: 0, inDev: 0, done: 0, cancelled: 0 }, ...more,
});
const whole = (status: string, actions: object[]) => ({
  ticket: { id: "T-18", title: "Review", description: "x", status, priority: 2, repositories: [{ name: "web", base: "main" }] },
  held: false, lastQa: null, briefs: [], subtasks: [], requests: [], comments: [], problems: [],
  mission: { spec: null, answers: null, split: null }, actions,
});

test("what waits first, the oldest first, the stuck ones after", () => {
  const got = waitingTickets([
    t("T-4", {}),
    t("T-3", { problems: [{ text: "no free executor", retryAt: null }] }),
    t("T-2", { awaits: "answer", waitingSince: "2026-12-08T10:00:00.000Z" }),
    t("T-1", { awaits: "review", waitingSince: "2026-12-01T10:00:00.000Z" }),
    t("T-10", { awaits: "merge", waitingSince: null }),
    t("T-9", { awaits: "merge", waitingSince: null }),
  ] as unknown as TicketLine[], Date.parse("2026-12-09T10:00:00.000Z"));
  assert.deepEqual(got.map((w) => w.id), ["T-1", "T-2", "T-9", "T-10", "T-3"]);
  assert.match(got[4]!.why, /no free executor/);
  assert.match(got[0]!.why, /8 days/);
});

test("an awaits this checkout does not know is shown as it is", () => {
  assert.match(waitingTickets([t("T-1", { awaits: "moon-phase", waitingSince: null })] as unknown as TicketLine[])[0]!.why, /moon-phase/);
});

test("an older host: nothing waits", () => {
  assert.deepEqual(waitingTickets([{ id: "T-1", title: "x", status: "dev" }] as unknown as TicketLine[]), []);
});

test("home, a ticket, a gesture, back, quit", async () => {
  const ctx = fakeContext({
    rules: [
      rpcAnswers("tickets.list", { tickets: [line("T-18", "human-review", { awaits: "review", waitingSince: "2026-12-01T10:00:00.000Z" })], problems: [] }),
      rpcAnswers("ticket.read", whole("human-review", [{ verb: "ticket.cancel", params: {} }])),
      rpcAnswers("ticket.cancel", { ticket: "T-18", already: false, phase: null, pilot: null }),
    ],
    // T-18; Cancel the ticket; yes; Back; Quit.
    answers: [1, 2, true, 7, 8],
  });
  assert.equal(await cmdGuide(ctx, { host: "forge-local" }), 0);
  assert.deepEqual(requests(ctx).map((r) => r.verb), ["tickets.list", "hello", "ticket.read", "ticket.cancel", "hello", "ticket.read", "tickets.list"]);
});

test("Ctrl-C or Esc in a ticket's menu goes back to the home; at the home, it quits", async () => {
  const ctx = fakeContext({
    rules: [
      rpcAnswers("tickets.list", { tickets: [line("T-18", "human-review", { awaits: "review" })], problems: [] }),
      rpcAnswers("ticket.read", whole("human-review", [])),
    ],
    // T-18; Ctrl-C in its menu; Ctrl-C at the home.
    answers: [1, null, null],
  });
  assert.equal(await cmdGuide(ctx, { host: "forge-local" }), 0);
  assert.deepEqual(requests(ctx).map((r) => r.verb), ["tickets.list", "hello", "ticket.read", "tickets.list"]);
});

test("the Pilot: a send is bound to the conversation just read", async () => {
  const conversation = "0f8fad5b-d9cb-469f-a165-70867728950e";
  const ctx = fakeContext({
    rules: [
      rpcAnswers("tickets.list", { tickets: [], problems: [] }),
      rpcAnswers("pilot.messages", { session: "idle", conversation, accepts: true, truncated: false, messages: [{ who: "pilot", at: "2026-12-09T10:00:00Z", text: "Hello" }] }),
      rpcAnswers("pilot.send", { warnings: [] }),
    ],
    // Pilot; Write to the Pilot; the text; Back; Quit.
    answers: [4, 1, "What next?", 3, 7],
  });
  assert.equal(await cmdGuide(ctx, { host: "forge-local" }), 0);
  assert.deepEqual(requests(ctx).map((r) => r.verb), ["tickets.list", "hello", "pilot.messages", "pilot.send", "pilot.messages", "tickets.list"]);
  assert.deepEqual(requests(ctx)[3]!.params, { text: "What next?", conversation });
});

test("a failed reading of the tickets is said, and not followed by nothing waits", async () => {
  const ctx = fakeContext({
    rules: [rpcFails("tickets.list", 255, "ssh: connect to host 203.0.113.10: Connection refused")],
    // Quit.
    answers: [7],
  });
  assert.equal(await cmdGuide(ctx, { host: "forge-local" }), 0);
  assert.match(ctx.err_lines.join("\n"), /Connection refused/);
  assert.doesNotMatch(ctx.out_lines.join("\n"), /Nothing waits for you/);
});

// New ticket on a host whose project this machine never read: the host asks for the repository (usage),
// the loop asks it as a text and sends the same ticket once more, with the same gesture.
const SEVERAL = "the project has several repositories: say which one with the repository parameter (lfs, todo)";
const CREATED = { ticket: "T-4", already: false, phase: null, pilot: null };

test("New ticket refused for its repository: the repository typed, the same ticket sent again", async () => {
  const ctx = fakeContext({
    rules: [
      rpcAnswers("tickets.list", { tickets: [], problems: [] }),
      { ...rpcAnswers("ticket.new", CREATED), input: '"repository":"todo"' },
      rpcRefuses("ticket.new", "usage", SEVERAL),
    ],
    // New ticket; the title; the text; the repository; Quit.
    answers: [2, "Fix the login", "The form drops the email", "todo", 7],
  });
  assert.equal(await cmdGuide(ctx, { host: "forge-local" }), 0);
  const sent = requests(ctx).filter((r) => r.verb === "ticket.new");
  assert.equal(sent.length, 2);
  assert.equal(sent[0]!.params.repository, undefined);
  assert.deepEqual({ ...sent[1]!.params }, { ...sent[0]!.params, repository: "todo" });
});

test("New ticket refused for its repository, then Ctrl-C: nothing sent again", async () => {
  const ctx = fakeContext({
    rules: [rpcAnswers("tickets.list", { tickets: [], problems: [] }), rpcRefuses("ticket.new", "usage", SEVERAL)],
    // New ticket; the title; the text; Ctrl-C at the repository; Quit.
    answers: [2, "Fix the login", "The form drops the email", null, 7],
  });
  assert.equal(await cmdGuide(ctx, { host: "forge-local" }), 0);
  assert.equal(requests(ctx).filter((r) => r.verb === "ticket.new").length, 1);
});
