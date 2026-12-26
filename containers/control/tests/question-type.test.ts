// Le type d'une question (T-133) : fonctionnel, technique ou sécurité, une valeur d'une liste fermée donnée par celui qui
// pose la question (le Pilote par `ask`, un exécuteur par `forge-team ask`), jamais un texte libre. Règle 1 (une valeur
// hors liste est refusée à chaque voie d'entrée), règle 2 (les lectures le rendent ; une question sans type et un
// adaptateur qui ne connaît pas le type continuent de marcher).
import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:net";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openMarkdownBase } from "../src/tickets/markdown-base.ts";
import type { Connector } from "../src/tickets/connector.ts";
import { HostError, socketHost, type HostApi } from "../src/orchestrator/host-client.ts";
import { handleChannel, type ChannelDeps } from "../src/orchestrator/channel.ts";
import { parseRequest } from "../../../shared/src/ticket/model.ts";
import { answersText, questionsOf } from "../../../shared/src/ticket/preparation.ts";
import { FakeHost, memCursor, setup as setupTick, turn } from "./orchestrator-tick-helpers.ts";

type Reply = { ok: boolean; error?: string; [k: string]: unknown };

const host = { base: async () => ({ base: "main", present: true }) } as unknown as HostApi;

async function setup(): Promise<{ d: ChannelDeps; tickets: Connector }> {
  const tickets = openMarkdownBase(mkdtempSync(join(tmpdir(), "forge-qtype-")));
  await tickets.createTicket({ title: "Paginate", description: "Page the list.", repositories: [{ name: "web", base: "main" }] });
  return { d: { tickets, problems: () => [], log: () => {}, host }, tickets };
}
const pilot = async (d: ChannelDeps, req: object) => (await handleChannel(d, JSON.stringify(req))) as Reply;
const ask = (d: ChannelDeps, questions: object[]) => pilot(d, { op: "ask", id: "T-1", questions });
const Q = (over: object = {}) => ({ text: "How many rows?", context: "The brief names no size.", recommended: "20", ...over });

test("the Pilot's ask keeps the type of a question, and a question without a type stays without one", async () => {
  const { d, tickets } = await setup();
  await pilot(d, { op: "open", id: "T-1" });
  const r = await ask(d, [Q({ type: "security" }), Q({ text: "Keep the page in the URL?" })]);
  assert.equal(r.ok, true, JSON.stringify(r));
  const [typed, bare] = await tickets.listRequests({ ticket: "T-1" });
  assert.equal(typed.type, "security");
  assert.equal(bare.type, undefined);
  // The reading says it (null without a type): the Pilot's inbox, and the preparation's questions.
  const inbox = await pilot(d, { op: "inbox", id: "T-1" }) as unknown as { questions: { type: string | null }[] };
  assert.deepEqual(inbox.questions.map((q) => q.type), ["security", null]);
});

test("a type outside the list is refused by the Pilot's ask, whatever it is, and nothing is opened", async () => {
  const { d, tickets } = await setup();
  await pilot(d, { op: "open", id: "T-1" });
  for (const type of ["legal", "Security", "", "functional; rm -rf /", 3]) {
    const r = await ask(d, [Q({ type })]);
    assert.equal(r.ok, false, JSON.stringify(type));
    assert.match(String(r.error), /type must be one of functional, technical, security/);
  }
  assert.deepEqual(await tickets.listRequests({ ticket: "T-1" }), []);
});

test("a developer's ask carries its type to the request", async () => {
  const { tickets } = await setupTick();
  const hostApi = new FakeHost(["a", "b", "c"]);
  const cursor = memCursor();
  await turn({ tickets, host: hostApi, cursor });
  const holder = hostApi.executors.find((e) => e.mission !== null)!;
  const ticket = holder.mission!.ticket;
  hostApi.ask(holder.name, "Is the export signed?", null, "security");
  await turn({ tickets, host: hostApi, cursor });
  const [asked] = await tickets.listRequests({ ticket, open: true });
  assert.equal(asked.type, "security");
});

test("a request read from a record has a type only from the closed list; an adapter that gives none gives a question without type", () => {
  const raw = { id: "1", ticket: "T-1", subtask: null, text: "q", recommended: null, answer: null, at: "2026-12-23T08:00:00.000Z",
    context: null, revision: 0, answeredAt: null, answeredBy: null };
  assert.equal("type" in parseRequest(raw), false);
  assert.equal("type" in parseRequest({ ...raw, type: null }), false);
  assert.equal(parseRequest({ ...raw, type: "technical" }).type, "technical");
  assert.throws(() => parseRequest({ ...raw, type: "legal" }));
  // The answers file a mission reads says the type, when there is one.
  const typed = parseRequest({ ...raw, type: "technical", answer: "a" });
  assert.match(answersText(questionsOf([typed])), /Type: technical/);
  assert.doesNotMatch(answersText(questionsOf([parseRequest({ ...raw, answer: "a" })])), /Type:/);
});

// Le contrat entre l'hôte et l'orchestrateur : l'évènement `ask` porte le type, facultatif, d'une liste fermée.
test("the host's ask event is read with its type, without one, and refused with a type outside the list", async () => {
  const ask = { id: 4, kind: "ask", executor: "e", ticket: "T-1", subtask: "T-1.1", text: "Which limit?", recommended: null, mission: "dev" };
  const events = async (e: object) => {
    const dir = mkdtempSync(join(tmpdir(), "forge-qtype-host-"));
    const path = join(dir, "host.sock");
    const server = createServer((s) => {
      s.on("data", () => s.end(`${JSON.stringify({ ok: true, events: [e], last: 4 })}\n`));
      s.on("error", () => {});
    });
    await new Promise<void>((r) => server.listen(path, r));
    try {
      return await socketHost(path).events(0);
    } finally {
      await new Promise((r) => server.close(r));
      rmSync(dir, { recursive: true, force: true });
    }
  };
  assert.deepEqual(await events({ ...ask, type: "technical" }), { events: [{ ...ask, type: "technical" }], last: 4 });
  assert.deepEqual(await events(ask), { events: [ask], last: 4 });
  await assert.rejects(events({ ...ask, type: "legal" }), HostError);
});
