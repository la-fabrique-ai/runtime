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
import { fakeContext } from "./lib/fake-context.ts";
import type { ProjectConfig } from "../shared/src/config/project-config.ts";

const VERB_OF: Record<(typeof GESTURE_OPS)[number], VerbName> = {
  prepare: "ticket.prepare", note: "ticket.note", answer: "request.answer", tell: "ticket.tell", "spec-request": "ticket.spec-request",
  "request-change": "ticket.request-change", "withdraw-change": "ticket.withdraw-change", "decide-brief": "ticket.decide-brief", "resume-cancelled": "ticket.resume-cancelled", approve: "ticket.approve", launch: "ticket.launch", option: "ticket.option", new: "ticket.new", cancel: "ticket.cancel", "cancel-subtask": "ticket.cancel-subtask", priority: "ticket.priority",
  retry: "ticket.retry", "comment-ticket": "ticket.comment", "pause-ticket": "ticket.pause", "resume-ticket": "ticket.resume", "chain-ticket": "ticket.chain", "pass-ticket": "ticket.pass", "merge-ticket": "ticket.merged", replace: "ticket.replace", "depends-add": "ticket.depends-add", "depends-remove": "ticket.depends-remove",
};

const QUESTIONS = [{ text: "How many rows?", context: "None in the brief.", recommended: "20" }];
const ITEMS = [{ repository: "web", title: "The pager", text: "Add the pager.", covers: ["20 rows"] }, { repository: "web", title: "The sort", text: "Add the sort.", covers: ["20 rows"] }];

test("every gesture's real answer from the channel, through the host's code, passes its verb's schema", async () => {
  const tickets = openMarkdownBase(mkdtempSync(join(tmpdir(), "forge-gesture-contract-")));
  for (const title of ["one", "two"]) await tickets.createTicket({ title, description: "d", repositories: [{ name: "web", base: "main" }] });
  let inBaseKind = "current";
  const host = { base: async () => ({ base: "main", present: true }), inBase: async () => ({ kind: inBaseKind, onto: "a".repeat(40) }), status: async () => [], release: async () => {} } as unknown as HostApi;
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
  await play("option", { id: "T-1", option: "approve-plan", on: true });
  await play("option", { id: "T-1", option: "approve-plan", on: false });
  await pilot({ op: "ask", id: "T-1", questions: QUESTIONS });
  await play("answer", { id: "T-1", request: 1, accept: true, revision: 0 } as never);
  await pilot({ op: "end-interview", id: "T-1" });
  await play("spec-request", { id: "T-1" });
  await play("note", { id: "T-1", text: "A note.", gesture: "g-note" });
  await play("tell", { id: "T-1", text: "Hello.", gesture: "g-tell" });
  await play("comment-ticket", { id: "T-1", text: "A comment.", gesture: "g-comment" });
  await pilot({ op: "propose-spec", id: "T-1", text: "# Spec\n\nv1\n", note: "n" });
  await play("request-change", { id: "T-1", file: "spec", revision: 1, text: "Say 25.", gesture: "g-change" });
  await pilot({ op: "propose-spec", id: "T-1", text: "# Spec\n\nv2\n", note: "n" });
  await play("approve", { id: "T-1", file: "spec", revision: 2 });
  await pilot({ op: "propose-split", id: "T-1", subtasks: ITEMS, note: "One step." });
  await play("approve", { id: "T-1", file: "split", revision: 1 });
  await play("launch", { id: "T-1" });
  // T-146: after the launch a change is asked (the transitions are held), then withdrawn.
  await play("request-change", { id: "T-1", file: "split", revision: 1, text: "One more step.", gesture: "g-change-late" });
  await play("withdraw-change", { id: "T-1" });
  // T-146: a changed brief opens a change; the human decides to go on.
  assert.equal(((await handleChannel(d, JSON.stringify({ op: "brief-changed", id: "T-1", change: 1, paths: ["shop/a.md"] }), "human")) as unknown as { outcome: string }).outcome, "held");
  await play("decide-brief", { id: "T-1", decision: "continue" });
  await play("cancel-subtask", { id: "T-1", subtask: "T-1.1", reason: "Nothing to change.", confirm: true });
  await play("cancel", { id: "T-2" });
  // T-146: a cancelled ticket is resumed as a new ticket.
  await play("resume-cancelled", { id: "T-2", gesture: "g-resume" });
  // T-56: a ticket in review goes back to the QA path on the human's request.
  await tickets.setTicketStatus({ id: "T-1", status: "human-review" });
  await play("replace", { id: "T-1" });
  // T-151: the pause and the resume, the second time of each already done.
  assert.equal(((await play("pause-ticket", { id: "T-1" })) as { already: boolean }).already, false);
  assert.equal(((await play("pause-ticket", { id: "T-1" })) as { already: boolean }).already, true);
  assert.equal(((await play("resume-ticket", { id: "T-1" })) as { already: boolean }).already, false);
  assert.equal(((await play("resume-ticket", { id: "T-1" })) as { already: boolean }).already, true);

  // T-160: the three two-step gestures, the read first (nothing written), then the write.
  assert.equal(((await play("chain-ticket", { id: "T-1", on: true })) as { confirmed: boolean }).confirmed, false);
  assert.equal(((await play("chain-ticket", { id: "T-1", on: true, confirm: true })) as { confirmed: boolean }).confirmed, true);
  assert.equal(((await play("pass-ticket", { id: "T-1", on: true })) as { confirmed: boolean }).confirmed, false);
  assert.equal(((await play("pass-ticket", { id: "T-1", on: true, confirm: true })) as { confirmed: boolean }).confirmed, true);
  // Closing as merged: the host reads each branch itself ("no-object": its tip is in the base).
  inBaseKind = "no-object";
  assert.equal(((await play("merge-ticket", { id: "T-1" })) as { confirmed: boolean }).confirmed, false);
  assert.equal(((await play("merge-ticket", { id: "T-1", confirm: true })) as { confirmed: boolean }).confirmed, true);

  assert.deepEqual([...seen].sort(), [...GESTURE_OPS].sort());
});
