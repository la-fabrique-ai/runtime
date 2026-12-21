// Le contrat entre l'hôte et le canal du contrôle (règle 2) : chaque geste de
// GESTURE_OPS, joué contre le vrai canal (une vraie base de tickets) et passé par le
// vrai code de l'hôte, répond dans la forme que le schéma de son verbe promet.
// Né d'un bug (règle 6) : `depends-add` et `depends-remove` répondaient `{ok, dependsOn}`.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openMarkdownBase } from "../containers/control/src/tickets/markdown-base.ts";
import { handleChannel, type ChannelDeps } from "../containers/control/src/orchestrator/channel.ts";
import type { HostApi } from "../containers/control/src/orchestrator/host-client.ts";
import { HANDLERS } from "../host/src/workstation-api/handlers.ts";
import { GESTURE_OPS } from "../host/src/workstation-api/ticket-workflow.ts";
import { HUMAN_CLIENT } from "../host/src/services/project/provision.ts";
import { VERBS, type VerbName } from "../shared/src/workstation-api/verbs.ts";
import { proposedText } from "../shared/src/ticket/follow-up.ts";
import { fakeContext } from "./lib/fake-context.ts";
import type { ProjectConfig } from "../shared/src/config/project-config.ts";

const VERB_OF: Record<(typeof GESTURE_OPS)[number], VerbName> = {
  prepare: "ticket.prepare", note: "ticket.note", answer: "request.answer", tell: "ticket.tell", "spec-request": "ticket.spec-request",
  "request-change": "ticket.request-change", approve: "ticket.approve", new: "ticket.new", cancel: "ticket.cancel", "cancel-subtask": "ticket.cancel-subtask", priority: "ticket.priority",
  retry: "ticket.retry", replace: "ticket.replace", "depends-add": "ticket.depends-add", "depends-remove": "ticket.depends-remove",
  "follow-up-accept": "ticket.follow-up-accept", "follow-up-refuse": "ticket.follow-up-refuse",
};

const QUESTIONS = [{ text: "How many rows?", context: "None in the brief.", recommended: "20" }];
const ITEMS = [{ repository: "web", title: "The pager", text: "Add the pager.", covers: ["20 rows"] }, { repository: "web", title: "The sort", text: "Add the sort.", covers: ["20 rows"] }];

test("every gesture's real answer from the channel, through the host's code, passes its verb's schema", async () => {
  const tickets = openMarkdownBase(mkdtempSync(join(tmpdir(), "forge-gesture-contract-")));
  for (const title of ["one", "two"]) await tickets.createTicket({ title, description: "d", repositories: [{ name: "web", base: "main" }] });
  const host = { base: async () => ({ base: "main", present: true }), inBase: async () => ({ kind: "current", onto: "a".repeat(40) }), status: async () => [], release: async () => {} } as unknown as HostApi;
  const d: ChannelDeps = { tickets, problems: () => [], log: () => {}, host, retry: () => 0 };
  const pilot = async (req: object) => assert.equal(((await handleChannel(d, JSON.stringify(req))) as { ok: boolean }).ok, true);

  // L'hôte : le vrai `gesture`, dont l'appel au contrôle (incus exec) est servi par le vrai canal.
  const ctx = fakeContext();
  ctx.exec = async (argv, o) => {
    if (argv.includes(HUMAN_CLIENT)) {
      const reply = await handleChannel(d, o!.input!, "human") as { ok: boolean };
      return { code: reply.ok ? 0 : 1, stdout: JSON.stringify(reply) + "\n", stderr: "" };
    }
    // Pas d'orchestrateur dans la liste : le contrôle n'est pas scellé, le repli par `incus exec` sert (T-112 f).
    if (argv.includes("list")) return { code: 0, stdout: "[]", stderr: "" };
    if (argv.includes("-u") || argv.includes("-g")) return { code: 0, stdout: "1001\n", stderr: "" };
    return { code: 1, stdout: "", stderr: "" };
  };
  const project = { repositories: { web: {} } } as unknown as ProjectConfig;
  const seen = new Set<string>();
  const play = async (op: (typeof GESTURE_OPS)[number], params: Record<string, unknown>) => {
    const verb = VERB_OF[op];
    assert.equal(VERBS[verb].params.safeParse(params).success, true, `${op}: params`);
    const data = await HANDLERS[verb]!(ctx, project, params as never, "Ada", Date.now() + 60_000);
    const r = VERBS[verb].result.safeParse(data);
    assert.equal(r.success, true, `${op}: ${JSON.stringify(data)} ${r.success ? "" : r.error.message}`);
    seen.add(op);
    return data;
  };

  await play("new", { title: "Cart", text: "The cart.", gesture: "g-new" });
  await play("priority", { id: "T-1", priority: 2 });
  // Deux fois la même attente : la seconde est `already`, pas une erreur.
  assert.equal(((await play("depends-add", { id: "T-2", on: "T-1" })) as { already: boolean }).already, false);
  assert.equal(((await play("depends-add", { id: "T-2", on: "T-1" })) as { already: boolean }).already, true);
  assert.equal(((await play("depends-remove", { id: "T-2", on: "T-1" })) as { already: boolean }).already, false);
  assert.equal(((await play("depends-remove", { id: "T-2", on: "T-1" })) as { already: boolean }).already, true);
  await play("retry", { id: "T-1" });
  await play("prepare", { id: "T-1" });
  await pilot({ op: "ask", id: "T-1", questions: QUESTIONS });
  await play("answer", { id: "T-1", request: 1, accept: true, revision: 0 } as never);
  await pilot({ op: "end-interview", id: "T-1" });
  await play("spec-request", { id: "T-1" });
  await play("note", { id: "T-1", text: "A note.", gesture: "g-note" });
  await play("tell", { id: "T-1", text: "Hello.", gesture: "g-tell" });
  await pilot({ op: "propose-spec", id: "T-1", text: "# Spec\n\nv1\n", note: "n" });
  await play("request-change", { id: "T-1", file: "spec", revision: 1, text: "Say 25.", gesture: "g-change" });
  await pilot({ op: "propose-spec", id: "T-1", text: "# Spec\n\nv2\n", note: "n" });
  await play("approve", { id: "T-1", file: "spec", revision: 2 });
  await pilot({ op: "propose-split", id: "T-1", subtasks: ITEMS, note: "One step." });
  await play("approve", { id: "T-1", file: "split", revision: 1 });
  await play("cancel-subtask", { id: "T-1", subtask: "T-1.1", reason: "Nothing to change.", confirm: true });
  // La proposition de suite de la QA (T-52) : acceptée, puis une autre refusée.
  const f = { title: "Tidy", priority: 3, why: "same files", addTo: null, points: [{ file: "a.ts", text: "rename" }] };
  const one = await tickets.addComment({ ticket: "T-1", author: "orchestrator", kind: "note", text: proposedText("1", f) });
  await play("follow-up-accept", { id: "T-1", proposal: one.id });
  const two = await tickets.addComment({ ticket: "T-1", author: "orchestrator", kind: "note", text: proposedText("2", f) });
  await play("follow-up-refuse", { id: "T-1", proposal: two.id });
  await play("cancel", { id: "T-2" });
  // T-56: a ticket in review goes back to the QA path on the human's request.
  await tickets.setTicketStatus({ id: "T-1", status: "human-review" });
  await play("replace", { id: "T-1" });

  assert.deepEqual([...seen].sort(), [...GESTURE_OPS].sort());
});
