import assert from "node:assert/strict";
import { execFile, execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, renameSync, symlinkSync, writeFileSync } from "node:fs";
import { test } from "node:test";
import { promisify } from "node:util";
import { runtime, subtask, whole } from "./console-fixture.ts";
import { sections } from "../herdr/console/engine/from-runtime.ts";
import { projects } from "../herdr/console/engine/forge.ts";

const line = (id: string, status: string) => ({ id, title: "Ticket " + id, status, priority: 0, waiting: 0, held: false, lastQa: null, prs: [], problems: [],
  subtasks: { ready: 0, inDev: 0, done: 0, cancelled: 0 } });

test("the issues are the runtime's tickets, each at the stage its status gives", async (t) => {
  const r = runtime(t);
  r.put("tickets", { version: 1, problems: [], tickets: [line("T-1", "todo"), line("T-2", "spec"), line("T-3", "dev"), line("T-4", "qa"), line("T-5", "pr-review")] });
  const { data } = await r.action("issues.list", {});
  assert.deepEqual(data.map((i: any) => [i.key, i.status, i.missionStage]),
    [["T-1", "À faire", undefined], ["T-2", "Préparation", "prepare"], ["T-3", "Développement", "develop"], ["T-4", "Test", "test"], ["T-5", "PR à fusionner", "validate"]]);
  assert.deepEqual((await r.action("missions.list", {})).data.map((m: any) => m.issueKey), ["T-2", "T-3", "T-4", "T-5"]);
  assert.deepEqual(r.calls().find((c) => c.args[0] === "tickets")!.args, ["tickets", "--json", "--host", "forge-dev"]);
});

test("a host that does not answer, a refusal and another version each say so, and never show data", async (t) => {
  const r = runtime(t);
  assert.match((await r.action("issues.show", { key: "T-9" })).error.message, /refusé/);
  r.put("tickets", { version: 2, tickets: [] });
  assert.match((await r.action("issues.list", {})).error.message, /mis à jour/);
  writeFileSync(r.path("offline"), "");
  assert.match((await r.action("issues.list", {})).error.message, /ne répond pas/);
  assert.match((await r.action("missions.show", { issueKey: "../x" })).error.message, /Ticket inconnu/);
});

test("validating the request hands the ticket to Pilot, and the mission is in preparation at once", async (t) => {
  const r = runtime(t);
  r.put("T-3", whole("todo"));
  assert.match((await r.action("missions.show")).error.message, /introuvable/);
  assert.match((await r.action("missions.create", { issueKey: "T-3", details: ["Sans les accents"] })).error.message, /précision/);
  assert.equal(r.calls().some((c) => c.args[0] === "pilot"), false);
  assert.deepEqual((await r.action("missions.create")).data, { issueKey: "T-3", title: "Recherche", stage: "prepare", host: "forge-dev" });
  assert.deepEqual(r.calls().find((c) => c.args[0] === "pilot")!.args, ["pilot", "T-3", "--bounded-pilot", "--host", "forge-dev"]);
  r.put("status", { members: [{ name: "agent-control", kind: "control", present: true, mission: null, session: "working" }] });
  const { data } = await r.action("missions.show");
  assert.equal(data.pilotBusy, "questions");
  assert.deepEqual(data.questions, []);
});

test("missions.create replaces Pilot's conversation only for an explicit fresh boolean on the selected host", async (t) => {
  const host = "forge-b", r = runtime(t, ["forge-a", host]);
  r.put(host + "/T-3", whole("todo"));
  const mission = { issueKey: "T-3", host, title: "Recherche", stage: "prepare" };
  for (const fresh of [true, false]) {
    assert.deepEqual(await r.action("missions.create", { host, issueKey: "T-3", fresh }), { data: mission });
  }
  for (const fresh of ["false", 1, null]) {
    assert.match((await r.action("missions.create", { host, issueKey: "T-3", fresh })).error?.message ?? "", /conversation/i);
  }
  assert.deepEqual(r.calls().filter(c => c.args[0] === "pilot").map(c => c.args),
    [["pilot", "T-3", "--fresh", "--bounded-pilot", "--host", host], ["pilot", "T-3", "--bounded-pilot", "--host", host]]);
});

test("a fresh Pilot whose ticket notice is unconfirmed is not restarted twice", async (t) => {
  const r = runtime(t), host = "forge-dev";
  r.put("pilot-unconfirmed", {});
  assert.equal((await r.action("missions.create", { host, issueKey: "T-3", fresh: true })).error.code, "outcome_unknown");
  assert.deepEqual(r.calls().map(c => c.args), [["pilot", "T-3", "--fresh", "--bounded-pilot", "--host", host]]);
});

test("an SSH cut or signal during an opening returns outcome_unknown without another opening", async (t) => {
  const r = runtime(t), host = "forge-dev";
  for (const code of [255, 143]) {
    r.put("pilot-unconfirmed", { code });
    assert.equal((await r.action("missions.create", { host, issueKey: "T-3", fresh: true })).error.code, "outcome_unknown");
  }
  assert.equal(r.calls().length, 2);
});

test("pilot.send sends text on stdin to the selected host, and preserves uncertain delivery", async (t) => {
  const host = "forge-b", r = runtime(t, ["forge-a", host]), text = "use the <Button> component";
  assert.deepEqual(await r.action("pilot.send", { host, text }), { data: null });
  r.put(host + "/pilot-unconfirmed", { code: 255 });
  assert.equal((await r.action("pilot.send", { host, text })).error.code, "outcome_unknown");
  assert.deepEqual(r.calls(), Array(2).fill({ args: ["pilot", "send", "--bounded-pilot", "--host", host], stdin: text }));
});

const conversation = "00000000-0000-4000-8000-000000000001";

test("pilot.messages exposes the verified UUID and pilot.send passes it to forge", async (t) => {
  const r = runtime(t), host = "forge-dev", text = "Pour T-1";
  r.put("pilot-messages", { version: 1, session: "idle", accepts: true, conversation, messages: [], truncated: false });
  assert.equal((await r.action("pilot.messages", { host })).data.conversation, conversation);
  assert.deepEqual(await r.action("pilot.send", { host, text, conversation }), { data: null });
  assert.deepEqual(r.calls().at(-1), { args: ["pilot", "send", "--conversation", conversation, "--bounded-pilot", "--host", host], stdin: text });
});

test("a stale conversation and a forge without conditional send are distinct definite refusals", async (t) => {
  const r = runtime(t), host = "forge-dev";
  for (const [stderr, code, message] of [
    ["Error: pilot_conversation_changed: private detail", "pilot_conversation_changed", /conversation.*chang/i],
    ["SSH banner\nError: Unknown option '--conversation'", "pilot_conversation_unavailable", /mettre à jour|à jour/i],
    ["pilot_conversation_unavailable: private detail", "pilot_conversation_unavailable", /mettre à jour|à jour/i],
  ] as const) {
    r.put("pilot-unconfirmed", { code: 1, stderr });
    const reply = await r.action("pilot.send", { host, text: "Bonjour", conversation });
    assert.equal(reply.error?.code, code);
    assert.match(reply.error.message, message);
    assert.doesNotMatch(reply.error.message, /private/);
  }
  assert.equal(r.calls().length, 3);
});

test("an invalid conversation condition cannot become an unguarded send", async (t) => {
  const r = runtime(t), host = "forge-dev";
  for (const invalid of ["", null, 3, "--help", conversation + "\n"]) {
    assert.equal((await r.action("pilot.send", { host, text: "Bonjour", conversation: invalid })).error?.code, "pilot_conversation_invalid");
  }
  assert.deepEqual(r.calls(), []);
  r.put("pilot-messages", { version: 1, session: "idle", accepts: true, conversation: 9, messages: [], truncated: false });
  assert.ok((await r.action("pilot.messages", { host })).error);
});

test("only an acknowledged silent forge send produces the exact engine success", async (t) => {
  const r = runtime(t), payload = { host: "forge-dev", text: "Bonjour" };
  for (const stdout of ["{}", '{"data":null}', " "]) {
    r.put("pilot-unconfirmed", { code: 0, stdout });
    const reply = await r.action("pilot.send", payload);
    assert.equal(reply.error?.code, "outcome_unknown");
    assert.ok(!("data" in reply));
  }
  r.put("pilot-unconfirmed", { code: 0 });
  assert.deepEqual(await r.action("pilot.send", payload), { data: null });
  assert.equal(r.calls().length, 4);
});

test("pilot.send returns a stable, localised reason for each refusal, including an ambiguous comparison", async (t) => {
  const r = runtime(t), host = "forge-dev";
  for (const [code, meaning] of [
    ["pilot_message_too_long", /4.096|4096/], ["pilot_message_markup", /balise.*espaces/i],
    ["pilot_message_command", /commande/i], ["pilot_message_control", /contrôle/i],
    ["pilot_message_reserved", /\[forge\]/], ["pilot_message_empty", /message/i],
    ["pilot_busy", /réessayez dans un instant/i], ["pilot_lock_error", /api\/pilot\.lock/],
    ["pilot_send_timeout", /réessayez/i], ["pilot_session_blocked", /terminal/i], ["pilot_session_absent", /session/i], ["pilot_session_unavailable", /session/i],
  ] as const) {
    const message = code + ": private host message";
    for (const stderr of ["Error: " + message, diagnostic("failed", message)]) {
      r.put("pilot-unconfirmed", { code: 1, stderr });
      const { error } = await r.action("pilot.send", { host, text: "if x<y and z>w then stop" });
      assert.equal(error.code, code);
      assert.match(error.message, meaning);
      assert.doesNotMatch(error.message, /private/);
    }
  }
  for (const [text, code] of [["  ", "pilot_message_empty"], [" ".repeat(4097), "pilot_message_too_long"], ["\r", "pilot_message_control"]]) {
    r.put("pilot-unconfirmed", { code: 1, stderr: "SSH banner\nError: " + code + ": private" });
    assert.equal((await r.action("pilot.send", { host, text })).error.code, code);
  }
  for (const [exit, stderr, expected] of [[1, "other: private", "failed"], [255, "pilot_session_blocked: private", "outcome_unknown"]]) {
    r.put("pilot-unconfirmed", { code: exit, stderr });
    assert.equal((await r.action("pilot.send", { host, text: "ok" })).error.code, expected);
  }
});

test("pilot.messages distinguishes a permission dialog and unverifiable session from an offline host", async (t) => {
  const host = "forge-dev", r = runtime(t);
  const blocked = { session: "blocked", accepts: false, truncated: false, messages: [] };
  r.put("pilot-messages", { version: 1, ...blocked });
  assert.deepEqual(await r.action("pilot.messages", { host }), { data: { host, ...blocked } });
  r.put("pilot-read-error", { stderr: "SSH banner\npilot_session_unverified: private" });
  const result = await r.action("pilot.messages", { host });
  assert.equal(result.error.code, "pilot_session_unverified");
  assert.doesNotMatch(result.error.message, /private|ne répond pas/);
});

test("a Pilot draft can take the full hc wait plus identity checks before delivery", async (t) => {
  const r = runtime(t);
  r.put("draft-ms", { ms: 75_000 });
  assert.deepEqual(await r.action("pilot.send", { host: "forge-dev", text: "Bonjour" }), { data: null });
});

test("briefs.push carries a missed Pilot notice with a successful deposit", async (t) => {
  const r = runtime(t), host = "forge-dev";
  r.put("missed-notice", {});
  assert.deepEqual(await r.action("briefs.push", { host, folder: r.path("bin") }),
    { data: { host, set: "bin", pilotNotified: false } });
});

test("briefs.push sends a folder as one argument to the selected host and returns forge's effective set name", async (t) => {
  const host = "forge-b", r = runtime(t, ["forge-a", host]);
  const folder = r.path("Notes & annexes (v2)");
  mkdirSync(folder);
  mkdirSync(r.path("Checkout-V2"));
  assert.deepEqual(await r.action("briefs.push", { host, folder, name: "notes-v2" }), { data: { host, set: "notes-v2" } });
  assert.deepEqual(await r.action("briefs.push", { host, folder: "Checkout-V2" }), { data: { host, set: "checkout-v2" } });
  assert.deepEqual(r.calls().map(c => c.args), [
    ["briefs", "push", folder, "--name", "notes-v2", "--host", host],
    ["briefs", "push", r.path("Checkout-V2"), "--host", host],
  ]);
});

test("briefs.push rejects missing folders, files, directory links and invalid set names before running forge", async (t) => {
  const host = "forge-dev", r = runtime(t);
  symlinkSync(r.path("bin"), r.path("linked-folder"));
  for (const folder of ["", r.path("absent"), r.path("settings.json"), r.path("linked-folder"), null]) {
    assert.match((await r.action("briefs.push", { host, folder })).error?.message ?? "", /dossier/i);
  }
  for (const name of ["--host", "jeu/fichier", "Jeu", null]) {
    assert.match((await r.action("briefs.push", { host, folder: r.path("bin"), name })).error?.message ?? "", /nom/i);
  }
  mkdirSync(r.path("Mes notes"));
  assert.equal((await r.action("briefs.push", { host, folder: r.path("Mes notes") })).error?.code, "invalid_brief_set_name");
  assert.deepEqual(r.calls(), []);
});

test("briefs.push reports an unconfirmed deposit once and points back to the brief set", async (t) => {
  const r = runtime(t);
  r.expireAt("after-briefs");
  const result = await r.action("briefs.push", { host: "forge-dev", folder: r.path("bin") });
  assert.equal(result.error?.code, "outcome_unknown");
  assert.match(result.error.message, /jeu de briefs/i);
  assert.equal(r.calls().length, 1);
});

test("briefs.push reads the set after exit 1 and distinguishes a confirmed deposit from an older set", async (t) => {
  const host = "forge-dev", set = "notes", r = runtime(t);
  const payload = { host, folder: r.path("bin"), name: set };
  const failedReceipt = { message: "Error: brief_receipt_failed: host accepted the set" };
  r.put("push-error", failedReceipt);
  assert.equal((await r.action("briefs.push", payload)).error.code, "outcome_unknown");
  r.put("brief-notes", { version: 1, set, files: [] });
  assert.deepEqual(await r.action("briefs.push", payload), { data: { host, set } });
  r.put("push-error", { message: "transfer failed" });
  assert.equal((await r.action("briefs.push", payload)).error.code, "outcome_unknown");
  assert.deepEqual(r.calls().map(c => c.args), Array(3).fill([
    ["briefs", "push", r.path("bin"), "--name", set, "--host", host],
    ["briefs", "show", set, "--json", "--host", host],
  ]).flat());
  r.put("push-error", { message: "Error: brief_push_refused: folder exceeds the file limit" });
  assert.equal((await r.action("briefs.push", payload)).error.code, "failed");
  assert.equal(r.calls().at(-1)?.args[1], "push");

});

test("briefs.list reads the selected set's JSON files and distinguishes an empty set from unavailable discovery", async (t) => {
  const host = "forge-b", r = runtime(t, ["forge-a", host]), set = "checkout-v2";
  const files = [{ path: "notes/plan.md", bytes: 42, text: true }, { path: "assets/logo.png", bytes: 256, text: false }];
  const inventory = await r.action("briefs.list", { host });
  assert.equal(inventory.error?.code, "brief_inventory_unavailable");
  assert.deepEqual(r.calls(), []);
  for (const entries of [files, []]) {
    r.put(host + "/brief-" + set, { version: 1, set, files: entries });
    assert.deepEqual(await r.action("briefs.list", { host, set }), { data: { host, set, files: entries } });
  }
  assert.deepEqual(r.calls().map(c => c.args), Array(2).fill(["briefs", "show", set, "--json", "--host", host]));
});

test("briefs.list validates the set argument and the version, identity and file metadata of forge's reply", async (t) => {
  const r = runtime(t), host = "forge-dev", set = "checkout";
  for (const invalid of ["../checkout", "checkout/story.md", "--host", "", null]) {
    assert.match((await r.action("briefs.list", { host, set: invalid })).error?.message ?? "", /nom/i);
  }
  assert.deepEqual(r.calls(), []);
  assert.match((await r.action("briefs.list", { host, set })).error.message, /refusé|introuvable/i);
  for (const malformed of [
    { version: 2, set, files: [] }, { version: 1, set: "other", files: [] }, { version: 1, path: "file", bytes: 0, text: "" },
    { version: 1, set, files: [null] }, { version: 1, set, files: [{ path: "plan.md", bytes: -1, text: true }] },
    { version: 1, set, files: [{ path: "plan.md", bytes: 0, text: "oui" }] },
  ]) {
    r.put("brief-" + set, malformed);
    assert.ok((await r.action("briefs.list", { host, set })).error);
  }
});

test("pilot.messages reads the selected host and distinguishes an old forge, an offline host and an empty session", async (t) => {
  const host = "forge-b", r = runtime(t, ["forge-a", host]);
  const reply = { version: 1, session: "working", accepts: true, truncated: true, messages: [{ who: "human", at: "2026-01-02T03:04:05Z", text: "Bonjour" }] };
  r.put(host + "/pilot-messages", reply);
  assert.deepEqual(await r.action("pilot.messages", { host }), { data: { host, session: reply.session, accepts: true, truncated: true, messages: reply.messages } });
  r.put(host + "/pilot-messages", { version: 1, session: "none", accepts: false, truncated: false, messages: [] });
  assert.deepEqual((await r.action("pilot.messages", { host })).data, { host, session: "none", accepts: false, truncated: false, messages: [] });
  r.put(host + "/pilot-messages", { ...reply, messages: [{ who: "thinking", at: reply.messages[0]!.at, text: "internal" }] });
  assert.ok((await r.action("pilot.messages", { host })).error);
  r.put(host + "/pilot-messages", { version: 1, session: "idle", messages: [] });
  assert.equal((await r.action("pilot.messages", { host })).error.code, "pilot_messages_unavailable");
  assert.equal((await r.action("pilot.messages", { host: "forge-a" })).error.code, "pilot_messages_unavailable");
  writeFileSync(r.path(host, "offline"), "");
  const down = await r.action("pilot.messages", { host });
  assert.equal(down.error.code, "failed");
  assert.deepEqual(r.calls().map(c => c.args), [host, host, host, host, "forge-a", host].map(h => ["pilot", "messages", "--typed-only", "--checked-send", "--json", "--host", h]));
});

test("the spec, then the split, show as Pilot writes them", async (t) => {
  const r = runtime(t);
  r.put("T-3", whole("spec", { mission: { spec: "# Recherche\n\nIntention.\n\n## Choix\n\nSans accents.\n\nInsensible à la casse.", answers: "…", split: null } }));
  let { data } = await r.action("missions.show");
  assert.equal(data.spec.validated, undefined);
  assert.deepEqual(data.spec.sections.map((s: any) => [s.title, s.passages.map((p: any) => p.text)]),
    [["Recherche", ["Intention."]], ["Choix", ["Sans accents.", "Insensible à la casse."]]]);
  assert.equal(data.plan, undefined);
  r.put("T-3", whole("spec", { mission: { spec: "Texte", answers: null, split: "…" }, subtasks: [subtask("T-3.1", "ready"), subtask("T-3.2", "ready"), subtask("T-3.3", "cancelled")] }));
  ({ data } = await r.action("missions.show"));
  assert.equal(data.spec.validated, true);
  assert.equal(data.plan.launched, true);
  assert.deepEqual(data.plan.tickets.map((x: any) => [x.id, x.title, x.change, x.after]),
    [["T-3.1", "Recherche T-3.1", "Filtrer les fiches.", []], ["T-3.2", "Recherche T-3.2", "Filtrer les fiches.", ["T-3.1"]]]);
  assert.equal(data.development, undefined);
  assert.deepEqual(sections("Sans titre", "Pilot"), [{ title: "", passages: [{ text: "Sans titre", source: "Pilot" }] }]);
});

test("the development follows the sub-tasks, with the times this machine saw them change", async (t) => {
  const r = runtime(t);
  r.put("T-3", whole("dev", { mission: { spec: "Texte", answers: null, split: "…" }, subtasks: [subtask("T-3.1", "in-dev"), subtask("T-3.2", "ready")] }));
  let { data } = await r.action("missions.show");
  assert.equal(data.stage, "develop");
  assert.deepEqual(data.plan.tickets.map((s: any) => [s.status, s.kind, s.fixes]), [
    ["in-dev", "implementation", undefined], ["ready", "implementation", undefined],
  ]);
  const [first] = data.development.tickets;
  assert.equal(data.development.tickets.length, 1);
  assert.deepEqual([first.id, first.branch, first.steps.length, first.steps[0].kind, first.steps[0].endedAt], ["T-3.1", "agent/T-3.1", 1, "build", undefined]);
  r.put("T-3", whole("dev", { mission: { spec: "Texte", answers: null, split: "…" },
    subtasks: [subtask("T-3.1", "done", { pr: "https://github.com/o/web/pull/12" }),
      subtask("T-3.2", "in-dev", { kind: "fix", fixes: "T-3.1", branch: "agent/T-3.1", pr: "https://github.com/o/web/pull/12" })] }));
  ({ data } = await r.action("missions.show"));
  const [done, fix] = data.development.tickets;
  assert.equal(done.steps[0].startedAt, first.steps[0].startedAt); // the first time seen is kept
  assert.deepEqual(done.steps.map((s: any) => [s.kind, Boolean(s.endedAt), s.accepted]), [["build", true, undefined]]);
  assert.deepEqual(done.pr, { number: 12, url: "https://github.com/o/web/pull/12" });
  assert.equal(fix.steps[0].kind, "fix");
  assert.equal(fix.branch, done.branch);
  assert.equal(fix.pr, undefined);
  assert.deepEqual(data.plan.tickets[1].after, ["T-3.1"]);
});

test("an executor's question is a request answered from the screen; a question without a sub-task is one of Pilot's", async (t) => {
  const r = runtime(t);
  const requests = [{ id: "1", subtask: "T-3.1", text: "Quel index ?", recommended: "Un index trigram", answer: null },
    { id: "2", subtask: null, text: "Avec les accents ?", recommended: "Non", answer: null }];
  r.put("T-3", whole("dev", { subtasks: [subtask("T-3.1", "in-dev")], requests }));
  let { data } = await r.action("missions.show");
  assert.deepEqual(data.development.requests, [{ id: "1", from: "dev", ticketId: "T-3.1", text: "Quel index ?", context: "", choices: ["Un index trigram"] }]);
  assert.deepEqual(data.questions, [{ id: "2", text: "Avec les accents ?", context: "", proposals: ["Non"], replies: [] }]);
  ({ data } = await r.action("requests.answer", { issueKey: "T-3", requestId: "1", text: "GIN" }));
  assert.equal(data.development.requests[0].answer, "GIN");
  assert.deepEqual(r.calls().find((c) => c.args[0] === "answer"), { args: ["answer", "T-3", "1", "--host", "forge-dev"], stdin: "GIN" });
  ({ data } = await r.action("questions.validate", { issueKey: "T-3", questionId: "2" }));
  assert.equal(data.questions[0].answer, "Non");
  assert.match((await r.action("requests.answer", { issueKey: "T-3", requestId: "1", text: "encore" })).error.message, /refusé/);
  assert.match((await r.action("requests.answer", { issueKey: "T-3", requestId: "1", text: " " })).error.message, /vide/);
});

test("what the runtime has no command for is refused with where to do it, and the agents' callbacks are closed", async (t) => {
  const r = runtime(t);
  r.put("T-3", whole("spec"));
  for (const action of ["pilot.tell", "spec.write", "spec.change", "spec.validate", "plan.team", "plan.launch"]) {
    assert.match((await r.action(action)).error.message, /terminal de Pilot/, action);
  }
  for (const action of ["pilot.questions", "lead.build", "dev.done", "review.verdict", "request.ask"]) {
    assert.match((await r.action(action)).error.message, /pas autorisée/, action);
  }
  assert.equal(r.calls().length, 0);
});

test("an accepted answer survives an unreadable refresh in each answering action", async (t) => {
  for (const [action, payload, answer] of [
    ["requests.answer", { requestId: "1", text: "GIN" }, "GIN"],
    ["questions.reply", { questionId: "2", text: "Oui" }, "Oui"],
    ["questions.validate", { questionId: "2" }, "Non"],
  ] as const) {
    const r = runtime(t);
    r.put("T-3", whole("dev", { subtasks: [subtask("T-3.1", "in-dev")], requests: [
      { id: "1", subtask: "T-3.1", text: "Quel index ?", recommended: null, answer: null },
      { id: "2", subtask: null, text: "Avec les accents ?", recommended: "Non", answer: null },
    ] }));
    const { data: expected } = await r.action("missions.show");
    expected.stale = true;
    const target = action === "requests.answer" ? expected.development.requests[0] : expected.questions[0];
    target.answer = answer;
    writeFileSync(r.path("offline-after-answer"), "");
    assert.deepEqual(await r.action(action, { issueKey: "T-3", ...payload }), { data: expected }, action);
    assert.deepEqual(r.calls().filter(c => c.args[0] === "answer"),
      [{ args: ["answer", "T-3", target.id, "--host", "forge-dev"], stdin: answer }]);
  }
});

test("an expired answer is read back once, whether forge recorded it or the request is still open", async (t) => {
  for (const point of ["after-answer", "before-answer"]) {
    const r = runtime(t);
    r.put("T-3", whole("dev", { subtasks: [subtask("T-3.1", "in-dev")], requests: [
      { id: "1", subtask: "T-3.1", text: "Quel index ?", recommended: null, answer: null },
    ] }));
    r.expireAt(point);
    const result = await r.action("requests.answer", { host: "forge-dev", issueKey: "T-3", requestId: "1", text: "GIN" });
    if (point === "after-answer") {
      assert.equal(result.data?.development.requests[0].answer, "GIN");
      assert.equal(result.data.stale, undefined);
    } else {
      assert.equal(result.error?.code, "outcome_unknown");
      assert.doesNotMatch(result.error.message, /envoyé|ouverte/i);
      assert.equal(result.data, undefined);
    }
    assert.deepEqual(r.calls().map(c => c.args[0]), ["ticket", "team", "answer", "ticket", "team"]);
  }
});

test("an answer exiting 2 is reconciled once and remains unknown when its request cannot be found", async (t) => {
  for (const observation of ["answered", "open", "missing", "malformed"]) {
    const r = runtime(t);
    r.put("answer-exit", { observation });
    r.put("T-3", whole("dev", { subtasks: [subtask("T-3.1", "in-dev")], requests: [
      { id: "1", subtask: "T-3.1", text: "Quel index ?", recommended: null, answer: null },
    ] }));
    const result = await r.action("requests.answer", { host: "forge-dev", issueKey: "T-3", requestId: "1", text: "GIN" });
    if (observation === "answered") assert.equal(result.data?.development.requests[0].answer, "GIN");
    else assert.equal(result.error?.code, "outcome_unknown");
    assert.equal(r.calls().filter(c => c.args[0] === "answer").length, 1);
    assert.equal(r.calls().filter(c => c.args[0] === "ticket").length, 2);
  }
});

test("an expired write without an observable outcome is neither refused nor repeated", async (t) => {
  for (const [action, cmd] of [["questions.reply", "answer"], ["tickets.retry", "retry"], ["missions.create", "pilot"]] as const) {
    const r = runtime(t);
    const payload = { host: "forge-dev", issueKey: "T-3", questionId: "1", text: "Oui" };
    r.put("T-3", whole(cmd === "answer" ? "spec" : "todo", { requests: [
      { id: "1", subtask: null, text: "Avec les accents ?", recommended: null, answer: null },
    ] }));
    writeFileSync(r.path("offline-after-answer"), "");
    r.expireAt("after-" + cmd);
    const result = await r.action(action, payload);
    assert.equal(result.error?.code, "outcome_unknown", JSON.stringify(result));
    assert.doesNotMatch(result.error.message, /refusé|ne répond pas/i);
    assert.deepEqual(r.calls().map(c => c.args[0]), cmd === "answer" ? ["ticket", "team", "answer", "ticket"] : [cmd]);
    if (cmd === "pilot") assert.match((await r.action("missions.show", payload)).error.message, /introuvable/);
  }
});

test("QA runs keep the full report and verdict note in ticket order, even when either is missing", async (t) => {
  const r = runtime(t);
  const report = "Commande avec des espaces :\n  npm test\n\nDéfaut trouvé.\n";
  const ko = "[forge qa] ko event 7: fixes\nSub-tasks done when decided: 2.\n\nRan:\n- npm test\n";
  const ok = "[forge qa] ok event 9: to human review\nSub-tasks done when decided: 3.\n";
  const at = (n: number) => `2026-12-01T10:00:0${n}Z`;
  const comment = (n: number, author: string, kind: string, text: string) =>
    ({ id: String(n).padStart(6, "0"), author, kind, at: at(n), text });
  r.put("T-3", whole("qa", { comments: [
    comment(1, "agent-executor-1", "qa-report", report),
    comment(2, "agent-executor-1", "note", ok),
    comment(3, "orchestrator", "note", ko),
    comment(4, "orchestrator", "note", ok),
    comment(5, "agent-executor-2", "qa-report", "Nouveau passage, verdict à venir."),
  ] }));
  const { data } = await r.action("missions.show");
  assert.deepEqual(data.qaRuns, [
    { at: at(3), verdict: "ko", report, note: ko },
    { at: at(4), verdict: "ok", note: ok },
    { at: at(5), report: "Nouveau passage, verdict à venir." },
  ]);
});

test("delivery distinguishes human review, a QA hold and open PRs awaiting merge", async (t) => {
  const r = runtime(t);
  for (const [status, held, delivery] of [
    ["human-review", false, "human-review"], ["human-review", true, "held"],
    ["pr-review", false, "pr-review"], ["done", false, undefined],
  ] as const) {
    r.put("T-3", whole(status, { held }));
    const { data } = await r.action("missions.show");
    assert.equal(data.delivery, delivery, status);
    assert.equal(Boolean(data.deliveryCommands), Boolean(delivery), status);
  }
});

test("review and shipping are separate terminal commands for the displayed ticket and host", async (t) => {
  const r = runtime(t, ["forge-dev", "forge-local"]);
  const bin = r.path("forge console");
  renameSync(r.path("bin", "forge"), bin);
  r.put("settings", { forge: bin });
  for (const host of ["forge-dev", "forge-local"]) {
    r.put(host + "/T-3", whole("human-review"));
    const { data } = await r.action("missions.show", { issueKey: "T-3", host });
    assert.deepEqual(data.deliveryCommands, {
      fetch: [bin, "fetch", "T-3", "--host", host],
      ship: [bin, "ship", "T-3", "--host", host],
    });
  }
  const other = whole("human-review");
  other.ticket.id = "T-4";
  r.put("forge-dev/T-3", other);
  assert.ok((await r.action("missions.show", { issueKey: "T-3", host: "forge-dev" })).error);
  assert.equal(r.calls().some(c => ["fetch", "ship"].includes(c.args[0]!)), false);
});

test("both lists name the source of identical diagnostics on different hosts, even for empty lists", async (t) => {
  const hosts = ["forge-local", "forge-cloud"];
  const r = runtime(t, hosts);
  const problems = ["T-4: illisible", "T-5: illisible"];
  for (const host of hosts) {
    const tickets = host === "forge-local" ? [line("T-3", "dev")] : [];
    r.put(host + "/tickets", { version: 1, tickets, problems: [...problems, " "] });
    for (const action of ["issues.list", "missions.list"]) {
      const reply = await r.action(action, { host });
      assert.equal(reply.data.length, tickets.length);
      assert.deepEqual(reply.problems, problems.map((p) => host + ": " + p), action);
    }
  }
});

test("the terminal receives the engine's absolute executable even with a relative or PATH setting", async (t) => {
  const r = runtime(t);
  r.put("T-3", whole("human-review"));
  for (const forge of ["bin/forge", "forge"]) {
    r.put("settings", { forge });
    const { data } = await r.action("missions.show");
    assert.equal(data.deliveryCommands.fetch[0], r.path("bin", "forge"));
    assert.equal(data.deliveryCommands.ship[0], r.path("bin", "forge"));
  }
});

test("the list and the mission carry only the ticket's structured problems, including unscheduled ones", async (t) => {
  const r = runtime(t);
  const problems = [{ text: "T-3: assign refused", retryAt: "2026-12-01T10:05:00Z" }, { text: "Base absente.", retryAt: null }];
  r.put("tickets", { version: 1, problems: ["T-4: global diagnostic"], tickets: [
    { ...line("T-3", "dev"), problems }, line("T-4", "qa"), { ...line("T-5", "dev"), problems: undefined },
  ] });
  r.put("T-3", whole("dev", { problems }));
  const { data: issues } = await r.action("issues.list", {});
  assert.deepEqual(issues[0].problems, problems);
  assert.deepEqual(issues[1].problems, []);
  assert.equal(issues[2].problems, undefined);
  assert.deepEqual((await r.action("missions.show")).data.problems, problems);
  assert.deepEqual((await r.action("issues.show", { key: "T-3" })).data.problems, problems);
  r.put("T-3", whole("dev"));
  assert.deepEqual((await r.action("missions.show")).data.problems, []);
  r.put("T-3", whole("dev", { problems: undefined })); // older host
  assert.equal((await r.action("missions.show")).data.problems, undefined);
});

test("retry targets the selected ticket once, even before a mission exists", async (t) => {
  const r = runtime(t);
  assert.match((await r.action("tickets.retry", { issueKey: "../x" })).error.message, /Ticket inconnu/);
  const start = r.calls().length;
  assert.deepEqual(await r.action("tickets.retry", { issueKey: "T-7", host: "forge-dev" }), { data: null });
  assert.deepEqual(r.calls().slice(start), [{ args: ["retry", "T-7", "--host", "forge-dev"], stdin: "" }]);
  writeFileSync(r.path("refuse-retry"), "");
  assert.match((await r.action("tickets.retry")).error.message, /refusé/);
});

test("Close cancels the selected ticket once with forge cancel --yes, the screen having asked", async (t) => {
  const r = runtime(t);
  assert.match((await r.action("tickets.cancel", { issueKey: "../x" })).error.message, /Ticket inconnu/);
  const start = r.calls().length;
  assert.deepEqual(await r.action("tickets.cancel", { issueKey: "T-7", host: "forge-dev" }), { data: null });
  assert.deepEqual(r.calls().slice(start), [{ args: ["cancel", "T-7", "--yes", "--host", "forge-dev"], stdin: "" }]);
  writeFileSync(r.path("refuse-cancel"), "");
  assert.match((await r.action("tickets.cancel", { issueKey: "T-7", host: "forge-dev" })).error.message, /refusé/);
});

test("the mission locates Pilot and matches each active sub-task to its current executor", async (t) => {
  const r = runtime(t, "forge-local");
  r.put("T-3", whole("dev", { subtasks: [
    subtask("T-3.1", "in-dev"), subtask("T-3.2", "in-dev"), subtask("T-3.3", "done"),
  ] }));
  const executor = (n: number, subtask: string) => ({ kind: "executor", name: `agent-executor-${n}`, present: true,
    session: "working", mission: { ticket: "T-3", kind: "dev", subtask } });
  r.put("status", { members: [
    executor(3, "T-3.2"), { kind: "control", name: "agent-control", present: true, session: "blocked", mission: null },
    executor(2, "T-3.1"), executor(1, "T-3.3"),
  ] });
  const { data } = await r.action("missions.show");
  assert.deepEqual(data.development.tickets.map((s: any) => [s.id, s.executor]),
    [["T-3.1", "agent-executor-2"], ["T-3.2", "agent-executor-3"], ["T-3.3", undefined]]);
  assert.deepEqual(data.pilotTerminal, { machine: "forge-local-control", name: "agent" });
  assert.deepEqual(r.calls().filter((c) => c.args[1] === "status").map((c) => c.args),
    [["team", "status", "--quick", "--json", "--host", "forge-local"]]);
  r.put("status", { members: [{ kind: "control", name: "agent-control", present: false, session: "none", mission: null }] });
  const next = (await r.action("missions.show")).data;
  assert.equal(next.pilotTerminal, undefined);
  assert.equal(next.development.tickets[0].executor, undefined);
});

test("the mission remains readable when the team cannot be read, and clears the warning after a successful poll", async (t) => {
  const r = runtime(t);
  r.put("T-3", whole("dev", { subtasks: [subtask("T-3.1", "in-dev")] }));
  r.put("status", { members: null });
  const unavailable = (await r.action("missions.show")).data;
  assert.equal(unavailable.team, "unavailable");
  assert.equal(unavailable.development.tickets[0].id, "T-3.1");
  assert.equal(unavailable.development.tickets[0].executor, undefined);
  r.put("status", { members: [] });
  const available = (await r.action("missions.show")).data;
  assert.equal(available.team, undefined);
  assert.equal(available.development.tickets[0].executor, undefined);
});

test("the fake forge can read tickets with stdin left open and handle an empty answer stream", async (t) => {
  const r = runtime(t);
  const bin = r.path("bin", "forge");
  const { stdout } = await promisify(execFile)(bin, ["tickets", "--json", "--host", "forge-dev"], { timeout: 2000 });
  assert.deepEqual(JSON.parse(stdout).tickets, []);
  r.put("T-3", whole("dev", { requests: [{ id: "1", subtask: "T-3.1", text: "Quel index ?", recommended: null, answer: null }] }));
  execFileSync(bin, ["answer", "T-3", "1", "--host", "forge-dev"], { input: "" });
  assert.equal(r.calls().at(-1)?.stdin, "");
});

test("Pilot is addressable on the configured host or the only installed host", async (t) => {
  for (const host of ["forge-dev", null]) {
    const r = runtime(t, host);
    r.put("T-3", whole("spec"));
    assert.deepEqual((await r.action("missions.show")).data.pilotTerminal, { machine: (host ?? "forge-local") + "-control", name: "agent" });
  }
});

test("projects list installed hosts, label them from console settings and keep a healthy host usable", async (t) => {
  const r = runtime(t, ["forge-dev", "forge-local"]);
  r.put("settings", { forge: r.path("bin", "forge"), hosts: [{ host: "forge-local", name: "Atelier" }] });
  writeFileSync(r.path("forge-dev", "offline"), "");
  const local = { host: "forge-local" };
  r.put("forge-local/tickets", { version: 1, problems: [], tickets: [line("T-3", "dev")] });
  assert.deepEqual((await r.action("projects.list", {})).data, [
    { host: "forge-dev", name: "forge-dev", reachable: true, error: "no answer" }, { ...local, name: "Atelier", reachable: true },
  ]);
  assert.deepEqual(r.calls()[0]!.args, ["team", "summary", "--json"]);
  assert.equal((await r.action("issues.list", local)).data[0].host, local.host);
  assert.match((await r.action("issues.list", { host: "forge-dev" })).error.message, /ne répond pas/);
  assert.deepEqual((await r.action("missions.list", local)).data, [
    { ...local, issueKey: "T-3", title: "Ticket T-3", stage: "develop" },
  ]);
});

test("two hosts can use the same ticket key without sharing its opened state or its actions", async (t) => {
  const r = runtime(t, ["forge-local", "forge-dev"]);
  const local = { host: "forge-local", issueKey: "T-3" }, remote = { host: "forge-dev", issueKey: "T-3" };
  for (const host of [local.host, remote.host]) {
    const t = whole("todo");
    t.ticket.title = host;
    r.put(host + "/T-3", t);
    r.put(host + "/tickets", { version: 1, problems: [], tickets: [line("T-3", "todo")] });
  }
  assert.equal((await r.action("issues.show", { host: remote.host, key: "T-3" })).data.title, remote.host);
  assert.equal((await r.action("missions.create", local)).data.host, local.host);
  assert.equal((await r.action("missions.show", local)).data.title, local.host);
  assert.match((await r.action("missions.show", remote)).error.message, /introuvable/);
  assert.equal((await r.action("missions.list", { host: local.host })).data[0].host, local.host);
  assert.deepEqual((await r.action("missions.list", { host: remote.host })).data, []);
  assert.deepEqual(await r.action("tickets.retry", remote), { data: null });
  assert.deepEqual(r.calls().filter(c => ["pilot", "retry"].includes(c.args[0]!)).map(c => c.args),
    [["pilot", "T-3", "--bounded-pilot", "--host", "forge-local"], ["retry", "T-3", "--host", "forge-dev"]]);
});

test("the engine rejects ambiguous or malformed hosts, and forge decides whether a valid alias exists", async (t) => {
  const r = runtime(t, ["forge-local", "forge-dev"]);
  assert.match((await r.action("unknown.action", {})).error.message, /Action inconnue/);
  assert.equal(r.calls().length, 0);
  assert.match((await r.action("tickets.retry")).error.message, /Choisissez/);
  r.put("settings", { runtimeHost: "forge-dev", forge: r.path("bin", "forge") });
  assert.match((await r.action("tickets.retry")).error.message, /Choisissez/);
  for (const host of ["../settings", "--host", "ai-dev", "forge-UPPER", 4]) {
    assert.match((await r.action("tickets.retry", { host, issueKey: "T-3" })).error.message, /Hôte inconnu/);
  }
  assert.equal(r.calls().some(c => c.args.includes("--host") || c.args[0] === "retry"), false);
  const start = r.calls().length;
  assert.match((await r.action("tickets.retry", { host: "forge-unknown", issueKey: "T-3" })).error.message, /refusé/);
  assert.deepEqual(r.calls().slice(start).map(c => c.args), [["retry", "T-3", "--host", "forge-unknown"]]);
  const empty = runtime(t, []);
  assert.deepEqual((await empty.action("projects.list", {})).data, []);
});

test("show and answer contact only the selected host while another installed host is offline", async (t) => {
  const host = "forge-local";
  const r = runtime(t, [host, "forge-cloud"]);
  writeFileSync(r.path("forge-cloud", "offline"), "");
  r.put(host + "/T-3", whole("dev", { subtasks: [subtask("T-3.1", "in-dev")], requests: [
    { id: "1", subtask: "T-3.1", text: "Quel index ?", recommended: null, answer: null },
  ] }));
  const readTicket = ["ticket", "T-3", "--json", "--host", host];
  const readTeam = ["team", "status", "--quick", "--json", "--host", host];
  assert.equal((await r.action("missions.show", { host, issueKey: "T-3" })).data.host, host);
  assert.deepEqual(r.calls().map(c => c.args), [readTicket, readTeam]);
  const start = r.calls().length;
  const { data } = await r.action("requests.answer", { host, issueKey: "T-3", requestId: "1", text: "GIN" });
  assert.equal(data.development.requests[0].answer, "GIN");
  assert.equal(data.stale, undefined);
  assert.deepEqual(r.calls().slice(start).map(c => c.args),
    [readTicket, readTeam, ["answer", "T-3", "1", "--host", host], readTicket, readTeam]);
});

test("a team summary error leaves the project's tickets readable and reports forge's reason", async (t) => {
  const host = "forge-cloud";
  const r = runtime(t, [host, "forge-local"]);
  const reason = "an older forge replied: update the host";
  writeFileSync(r.path(host, "team-error"), reason);
  r.put(host + "/tickets", { version: 1, problems: [], tickets: [line("T-3", "dev")] });
  const { data } = await r.action("projects.list", {});
  const project = data.find((p: any) => p.host === host);
  assert.equal(project.reachable, true);
  assert.equal(project.error, reason);
  assert.equal((await r.action("issues.list", { host })).data[0].key, "T-3");
});

test("a refused inventory is reported in context and an explicit host stays usable", async (t) => {
  const r = runtime(t, "forge-local");
  writeFileSync(r.path("refuse-summary"), "");
  assert.match((await r.action("projects.list", {})).error.message, /liste des hôtes/);
  assert.match((await r.action("issues.list", {})).error.message, /liste des hôtes/);
  assert.deepEqual((await r.action("issues.list", { host: "forge-local" })).data, []);
});

test("an expired or refused inventory returns the last aliases and the healthy host is read directly", async (t) => {
  const hosts = ["forge-a", "forge-b", "forge-c", "forge-local"];
  const r = runtime(t, hosts);
  for (const host of hosts.slice(0, 3)) writeFileSync(r.path(host, "offline"), "");
  r.put("forge-local/tickets", { version: 1, problems: [], tickets: [line("T-3", "dev")] });
  assert.equal((await r.action("projects.list", {})).data.length, 4);
  r.put("settings", { forge: r.path("bin", "forge"), hosts: [{ host: "forge-local", name: "Atelier" }] });
  const cached = { data: hosts.map(host => ({ host, name: host === "forge-local" ? "Atelier" : host, reachable: true })), stale: true };
  r.expireAt("inventory");
  assert.deepEqual(await r.action("projects.list", {}), cached);
  assert.equal((await r.action("issues.list", { host: "forge-local" })).data[0].key, "T-3");
  assert.deepEqual(r.calls().at(-1)?.args, ["tickets", "--json", "--host", "forge-local"]);
  renameSync(r.path("expire-at"), r.path("refuse-summary"));
  assert.deepEqual(await r.action("projects.list", {}), cached);
  renameSync(r.path("refuse-summary"), r.path("inventory-restored"));
  assert.equal((await r.action("projects.list", {})).stale, undefined);
});

test("only live discovery can report no hosts, and a cached sole alias never selects a write target", async (t) => {
  const empty = runtime(t, []);
  assert.deepEqual(await empty.action("projects.list", {}), { data: [] });
  writeFileSync(empty.path("refuse-summary"), "");
  assert.ok((await empty.action("projects.list", {})).error);

  const r = runtime(t);
  assert.deepEqual((await r.action("issues.list", {})).data, []); // an implicit inventory also saw the alias
  writeFileSync(r.path("refuse-summary"), "");
  assert.deepEqual(await r.action("projects.list", {}), { data: [{ host: "forge-dev", name: "forge-dev", reachable: true }], stale: true });
  assert.match((await r.action("tickets.retry")).error.message, /liste des hôtes/);
  assert.equal(r.calls().some(c => c.args[0] === "retry"), false);
});

test("project discovery has a finite deadline", async (t) => {
  const r = runtime(t);
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const inventory = projects(r.path("bin", "forge"), new Map());
  t.mock.timers.tick(60_000);
  await assert.rejects(inventory, /délai|ne répond pas/);
});

test("an implicit selection respects the legacy host while an explicit selection takes precedence", async (t) => {
  const r = runtime(t, "forge-local");
  r.put("settings", { runtimeHost: "ai-dev", forge: r.path("bin", "forge") });
  assert.match((await r.action("issues.list", {})).error.message, /hôte configuré/i);
  assert.deepEqual((await r.action("issues.list", { host: "forge-local" })).data, []);
});

test("ticket QA never assigns sub-task verdicts, a fix targets its implementation, and the list shows what waits for the human", async (t) => {
  const r = runtime(t);
  const subtasks = [subtask("T-3.1", "done"), subtask("T-3.2", "done"), { ...subtask("T-3.3", "ready", { kind: "fix", fixes: "T-3.1" }), position: 1, rank: 2 }];
  r.put("T-3", whole("dev", { lastQa: "ko", subtasks }));
  let { data } = await r.action("missions.show");
  assert.deepEqual(data.plan.tickets.map((x: any) => [x.id, x.after]), [["T-3.1", []], ["T-3.3", ["T-3.1"]], ["T-3.2", ["T-3.1"]]]);
  assert.deepEqual(data.plan.tickets.map((s: any) => [s.status, s.kind, s.fixes]), [
    ["done", "implementation", undefined], ["ready", "fix", "T-3.1"], ["done", "implementation", undefined],
  ]);
  assert.deepEqual(data.development.tickets.map((s: any) => s.steps.map((step: any) => step.kind)), [["build"], ["build"]]);
  r.put("T-3", whole("human-review", { lastQa: "ok", subtasks: subtasks.map((s) => ({ ...s, status: "done" })) }));
  ({ data } = await r.action("missions.show"));
  assert.deepEqual(data.plan.tickets.map((s: any) => s.status), ["done", "done", "done"]);
  assert.deepEqual(data.development.tickets.map((s: any) => s.steps.map((step: any) => step.kind)), [["build"], ["fix"], ["build"]]);
  const base = { title: "Ticket", priority: 0, lastQa: null, prs: [], subtasks: { ready: 0, inDev: 0, done: 0, cancelled: 0 } };
  r.put("tickets", { version: 1, problems: [], tickets: [{ ...base, id: "T-1", status: "dev", waiting: 1, held: false },
    { ...base, id: "T-2", status: "human-review", waiting: 0, held: true }, { ...base, id: "../../settings", status: "todo", waiting: 0, held: false }] });
  ({ data } = await r.action("issues.list", {}));
  assert.deepEqual(data.map((i: any) => [i.key, i.status, i.missionStage]),
    [["T-1", "Attend votre réponse", "develop"], ["T-2", "Retenu : le test a échoué", "validate"], ["../../settings", "À faire", undefined]]);
});

test("a busy fresh opening exposes the retryable lock refusal", async (t) => {
  const r = runtime(t);
  r.put("pilot-unconfirmed", { code: 1, stderr: "Error: pilot_busy: private" });
  const reply = await r.action("missions.create", { host: "forge-dev", issueKey: "T-3", fresh: true });
  assert.equal(reply.error?.code, "pilot_busy");
  assert.match(reply.error.message, /réessayez dans un instant/i);
  assert.match(reply.error.message, /pilot\.lock\/owner/);
  assert.match(reply.error.message, /PID/);
  assert.equal(r.calls().length, 1);
});

test("pilot.send reserves time for the host to release its lock before the engine gives up", async t => {
  const r = runtime(t);
  r.put("record-deadline", {});
  const start = Number(process.hrtime.bigint() / 1_000_000n);
  assert.deepEqual(await r.action("pilot.send", { host: "forge-dev", text: "Bonjour" }), { data: null });
  const end = Number(readFileSync(r.path("deadline-ms"), "utf8"));
  assert.ok(end > start && end <= Number(process.hrtime.bigint() / 1_000_000n) + 295_000);
});

test("a fresh opening gives the host an earlier deadline than the engine", async t => {
  const r = runtime(t);
  r.put("record-deadline", {});
  r.put("T-3", whole("todo"));
  const start = Number(process.hrtime.bigint() / 1_000_000n);
  assert.ok((await r.action("missions.create", { host: "forge-dev", issueKey: "T-3", fresh: true })).data);
  const end = Number(readFileSync(r.path("deadline-ms"), "utf8"));
  assert.ok(end > start && end <= Number(process.hrtime.bigint() / 1_000_000n) + 175_000);
});

test("an older workstation or host refuses a bounded Pilot action before any retry", async t => {
  const r = runtime(t);
  r.put("pilot-unconfirmed", { code: 1, stderr: "Error: Unknown option '--bounded-pilot'. Check the command." });
  for (const [action, payload] of [
    ["pilot.send", { host: "forge-dev", text: "Bonjour" }],
    ["missions.create", { host: "forge-dev", issueKey: "T-3", fresh: true }],
  ] as const) {
    const reply = await r.action(action, payload);
    assert.equal(reply.error?.code, "pilot_deadline_unavailable");
    assert.match(reply.error.message, /à jour/);
  }
  assert.equal(r.calls().length, 2);
  assert.ok(r.calls().every(c => c.args.includes("--bounded-pilot")));
});

test("a failed Pilot clock probe shows an unreachable host for send and fresh", async t => {
  const r = runtime(t), host = "forge-dev";
  for (const [action, payload] of [
    ["pilot.send", { host, text: "Bonjour" }],
    ["missions.create", { host, issueKey: "T-3", fresh: true }],
  ] as const) {
    for (const [code, stdout, expected] of [[2, "", "failed"], [2, "partial", "outcome_unknown"], [255, "", "outcome_unknown"]] as const) {
      r.put("pilot-unconfirmed", { code, stdout, stderr: "Error: pilot_host_unreachable: private" });
      const reply = await r.action(action, payload);
      assert.equal(reply.error?.code, expected);
      if (expected === "failed") assert.equal(reply.error?.message, "L’hôte du runtime ne répond pas.");
      assert.doesNotMatch(reply.error.message, /private/);
      assert.equal(reply.data, undefined);
    }
  }
  assert.equal(r.calls().length, 6);
});

function diagnostic(code: string, message: string): string {
  return JSON.stringify({ version: 1, error: { code, message } });
}

test("the last v1 diagnostic distinguishes Pilot capabilities, session identity and transport", async t => {
  const r = runtime(t), host = "forge-dev";
  for (const [exit, stderr, expected, meaning] of [
    [2, diagnostic("unreachable", "pilot_session_unverified: private"), "pilot_session_unverified", /vérifier/],
    [2, diagnostic("unreachable", "SSH failed: private"), "failed", /ne répond pas/],
    [1, diagnostic("usage", "Unknown option '--checked-send'."), "pilot_messages_unavailable", /terminal/],
    [1, diagnostic("usage", "Unknown option '--typed-only'."), "pilot_messages_unavailable", /terminal/],
    [1, diagnostic("failed", "pilot_messages_unavailable: private"), "pilot_messages_unavailable", /terminal/],
    [1, diagnostic("usage", "Unknown option '--other'."), "failed", /refusé/],
    [1, "Error: Unknown option '--typed-only'.", "pilot_messages_unavailable", /terminal/],
    [1, diagnostic("version-mismatch", "private"), "failed", /mis à jour/],
    [1, diagnostic("internal", "private"), "failed", /erreur/i],
    [1, diagnostic("future-code", "private"), "failed", /refusé/],
  ] as const) {
    r.put("forge-error", { command: "pilot", code: exit, stderr: "SSH banner\n" + stderr });
    const reply = await r.action("pilot.messages", { host });
    assert.equal(reply.error?.code, expected, stderr);
    assert.match(reply.error.message, meaning);
    assert.doesNotMatch(reply.error.message, /private|SSH banner/);
    assert.ok(!("data" in reply));
  }
});

test("ticket reads distinguish a structured version mismatch from a refusal", async t => {
  const r = runtime(t);
  r.put("forge-error", { command: "tickets", code: 1, stderr: diagnostic("version-mismatch", "private") });
  const reply = await r.action("issues.list", { host: "forge-dev" });
  assert.equal(reply.error?.code, "failed");
  assert.match(reply.error.message, /mis à jour/);
  assert.doesNotMatch(reply.error.message, /private/);
});

test("Pilot writes preserve structured refusals and require an unambiguous receipt", async t => {
  const r = runtime(t), host = "forge-dev";
  for (const [action, payload] of [
    ["pilot.send", { host, conversation, text: "Bonjour" }], ["missions.create", { host, issueKey: "T-3", fresh: true }],
  ] as const) {
    const cases = [
      [1, "failed", "pilot_busy: private", "", "pilot_busy"],
      [1, "usage", "Unknown option '--bounded-pilot'.", "", "pilot_deadline_unavailable"],
      [2, "unreachable", "pilot_host_unreachable: private", "", "failed"],
      [2, "unreachable", "pilot_host_unreachable: private", "partial", "outcome_unknown"],
      [2, "unreachable", "private", "", "outcome_unknown"],
      [1, "internal", "private", "", "outcome_unknown"],
      [1, "failed", "pilot_busy: private", "partial", "outcome_unknown"],
    ] as const;
    for (const [code, category, message, stdout, expected] of cases) {
      r.put("forge-error", { command: "pilot", code, stderr: "SSH banner\n" + diagnostic(category, message), stdout });
      const reply = await r.action(action, payload);
      assert.equal(reply.error?.code, expected, message);
      if (expected === "failed") assert.match(reply.error.message, /ne répond pas/);
      assert.doesNotMatch(reply.error.message, /private/);
    }
  }
  assert.equal(r.calls().length, 14);
});

test("a structured conditional-send refusal never causes an unguarded retry", async t => {
  const r = runtime(t);
  for (const [category, message, code] of [
    ["usage", "Unknown option '--conversation'.", "pilot_conversation_unavailable"],
    ["failed", "pilot_conversation_changed: private", "pilot_conversation_changed"],
    ["failed", "pilot_session_blocked: private", "pilot_session_blocked"],
  ] as const) {
    r.put("forge-error", { command: "pilot", code: 1, stderr: diagnostic(category, message) });
    const reply = await r.action("pilot.send", { host: "forge-dev", text: "Bonjour", conversation });
    assert.equal(reply.error?.code, code);
  }
  assert.equal(r.calls().length, 3);
  assert.ok(r.calls().every(c => c.args.includes(conversation)));
});

test("a retry with a lost or unreadable receipt can already have cleared the waits", async t => {
  const r = runtime(t);
  for (const [code, stderr] of [
    [1, "Error: forge-dev answered something unreadable to retry"],
    [1, diagnostic("internal", "private")],
    [2, diagnostic("unreachable", "lost receipt")],
    [255, "SSH disconnected"],
  ] as const) {
    r.put("forge-error", { command: "retry", code, stderr });
    assert.equal((await r.action("tickets.retry", { host: "forge-dev", issueKey: "T-3" })).error?.code, "outcome_unknown");
  }
  assert.equal(r.calls().length, 4);
});

test("brief receipts and pre-transfer refusals survive a structured diagnostic", async t => {
  const r = runtime(t), payload = { host: "forge-dev", folder: r.path("bin"), name: "notes" };
  r.put("brief-notes", { version: 1, set: "notes", files: [] });
  r.put("push-error", { message: diagnostic("failed", "brief_push_refused: private") });
  assert.equal((await r.action("briefs.push", payload)).error?.code, "failed");
  assert.deepEqual(r.calls().map(c => c.args[1]), ["push"]);
  r.put("push-error", { message: "pilot_notice_unconfirmed: private\n" + diagnostic("failed", "brief_receipt_failed: private") });
  assert.deepEqual(await r.action("briefs.push", payload), { data: { host: "forge-dev", set: "notes", pilotNotified: false } });
  assert.deepEqual(r.calls().map(c => c.args[1]), ["push", "push", "show"]);
});

test("current and older tickets keep the screen's problem, title and description fields", async t => {
  const r = runtime(t), host = "forge-dev";
  const problem = { text: "Base absente.", retryAt: null };
  const problems = [{ code: "branch-missing", ...problem }];
  r.put("tickets", { version: 1, problems: [], tickets: [{ ...line("T-3", "dev"), problems, updatedAt: null, waitingSince: null }] });
  assert.deepEqual((await r.action("issues.list", { host })).data[0].problems, [problem]);
  r.put("T-3", whole("dev", { subtasks: [
    subtask("T-3.1", "ready", { title: "Titre publié", text: "Première ligne\n\nSeconde ligne.", runs: [] }),
    subtask("T-3.2", "ready", { title: null, text: "Description historique" }),
    subtask("T-3.3", "ready"),
  ], problems }));
  const detail = (await r.action("missions.show", { host, issueKey: "T-3" })).data;
  assert.deepEqual(detail.problems, [problem]);
  assert.deepEqual((await r.action("issues.show", { host, key: "T-3" })).data.problems, [problem]);
  assert.deepEqual(detail.plan.tickets.map(({ title, change }: any) => [title, change]), [
    ["Titre publié", "Première ligne\n\nSeconde ligne."], ["T-3.2", "Description historique"], ["Recherche T-3.3", "Filtrer les fiches."],
  ]);
});

test("QA uses reportId when supplied, including an explicit absence of report", async t => {
  const r = runtime(t);
  const at = (n: number) => `2026-12-01T10:00:0${n}Z`;
  const ko = "[forge qa] ko event 7: fixes", ok = "[forge qa] ok event 8: to human review";
  r.put("T-3", whole("qa", {
    comments: [
      { id: "000001", at: at(1), kind: "qa-report", author: "qa", subtask: "T-3.1", text: "Premier" },
      { id: "000002", at: at(2), kind: "qa-report", author: "qa", subtask: null, text: "Second" },
      { id: "000003", at: at(3), kind: "note", author: "orchestrator", subtask: null, text: ko },
      { id: "000004", at: at(4), kind: "note", author: "orchestrator", text: ok },
    ],
    qa: [
      { event: 7, verdict: "ko", outcome: "fixes", at: at(3), subtask: null, ran: [], defects: [], fixes: [], reportId: null },
      { event: 8, verdict: "ok", outcome: "to human review", at: at(4), subtask: "T-3.1", ran: [], defects: [], fixes: [], reportId: "000001" },
      null, { event: 7, reportId: [] }, { event: 8, reportId: false }, { event: 8 },
    ],
  }));
  assert.deepEqual((await r.action("missions.show")).data.qaRuns, [
    { at: at(2), report: "Second" }, { at: at(3), verdict: "ko", note: ko },
    { at: at(4), verdict: "ok", note: ok, report: "Premier" },
  ]);
});

test("an adapter can store an answer before its reply fails, in either diagnostic format", async t => {
  for (const reason of ["Error: adapter tracker: output is not valid JSON", "adapter tracker: invalid result for answerRequest: expected an object", "internal error", "adapter tracker: receipt verification interrupted"]) {
    for (const stderr of ["Error: " + reason, diagnostic("failed", reason)]) {
      for (const observation of ["answered", "offline"]) {
        const r = runtime(t);
        r.put("T-3", whole("spec", { requests: [{ id: "1", subtask: null, text: "Continuer ?", recommended: null, answer: null }] }));
        r.put("answer-exit", { code: 1, stderr, observation });
        const reply = await r.action("questions.reply", { host: "forge-dev", issueKey: "T-3", questionId: "1", text: "Oui" });
        if (observation === "answered") assert.equal(reply.data?.questions[0].answer, "Oui", stderr);
        else assert.equal(reply.error?.code, "outcome_unknown", stderr);
        assert.equal(r.calls().filter(c => c.args[0] === "answer").length, 1);
        assert.equal(r.calls().filter(c => c.args[0] === "ticket").length, 2);
      }
    }
  }
});

test("an adapter that exits 1 before writing leaves the request open and reports failure", async t => {
  const r = runtime(t);
  r.put("T-3", whole("dev", { subtasks: [subtask("T-3.1", "in-dev")], requests: [
    { id: "1", subtask: "T-3.1", text: "Quel index ?", recommended: null, answer: null },
    { id: "2", subtask: "T-3.1", text: "Quel type ?", recommended: null, answer: "GIN" },
  ] }));
  for (const stderr of ["Error: adapter tracker: exit code 1", diagnostic("failed", "adapter tracker: timed out")]) {
    r.put("answer-exit", { code: 1, stderr, observation: "open" });
    const start = r.calls().length;
    const reply = await r.action("requests.answer", { host: "forge-dev", issueKey: "T-3", requestId: "1", text: "GIN" });
    assert.equal(reply.error?.code, "failed", JSON.stringify(reply));
    assert.doesNotMatch(reply.error.message, /envoyé|ouverte/i);
    assert.deepEqual(r.calls().slice(start).map(c => c.args[0]), ["ticket", "team", "answer", "ticket", "team"]);
  }
});

test("reconciliation reports a different recorded answer for every unconfirmed receipt", async t => {
  for (const [receipt, code, submitted, recordedAnswer] of [
    ["adapter refusal", 1, "Oui", "Non"],
    ["transport interruption", 2, "Oui ", "Oui"],
    ["local timeout", 2, "A\r\nB", "A\nB"],
  ] as const) {
    await t.test(receipt, async t => {
      const r = runtime(t);
      r.put("T-3", whole("spec", { requests: [{ id: "1", subtask: null, text: "Continuer ?", recommended: submitted, answer: null }] }));
      r.put("answer-exit", { code, stderr: "adapter linear: Request is closed", recordedAnswer });
      if (receipt === "local timeout") r.expireAt("after-answer");
      const reply = await r.action("questions.validate", { host: "forge-dev", issueKey: "T-3", questionId: "1" });
      assert.deepEqual(reply, { error: { code: "failed", message: "Une autre réponse est enregistrée pour cette demande." } });
      assert.deepEqual(r.calls().map(c => c.args[0]), ["ticket", "team", "answer", "ticket", "team"]);
      assert.equal(r.calls()[2]?.stdin, submitted);
    });
  }
});

test("reconciliation recognizes the submitted answer after the host strips only trailing CR and LF", async t => {
  const r = runtime(t);
  r.put("T-3", whole("spec", { requests: [{ id: "1", subtask: null, text: "Continuer ?", recommended: null, answer: null }] }));
  r.put("answer-exit", { code: 1, stderr: "adapter tracker: receipt lost" });
  const text = "  Oui\r\navec réserves \t";
  const reply = await r.action("questions.reply", { host: "forge-dev", issueKey: "T-3", questionId: "1", text: text + "\r\n\n" });
  assert.equal(reply.data?.questions[0].answer, text);
  assert.deepEqual(r.calls().map(c => c.args[0]), ["ticket", "team", "answer", "ticket", "team"]);
});

test("explicit answer refusals are final even when another operator could have answered", async t => {
  const r = runtime(t);
  r.put("T-3", whole("spec", { requests: [{ id: "1", subtask: null, text: "Continuer ?", recommended: "Oui", answer: null }] }));
  for (const stderr of [
    "Error: Error: adapter tracker: request 1 is already answered",
    diagnostic("failed", "request not found: 1"),
    'Error: adapter tracker: unknown op "answerRequest"',
    "Error: answer is not a verb of the channel",
    "Error: ticket not found: T-3",
    "Error: answer: text is longer than 65536 bytes",
    "Error: the request is longer than 2097152 bytes",
  ]) {
    r.put("forge-error", { command: "answer", code: 1, stderr });
    const start = r.calls().length;
    const reply = await r.action("questions.validate", { host: "forge-dev", issueKey: "T-3", questionId: "1" });
    assert.equal(reply.error?.code, "failed", stderr);
    assert.deepEqual(r.calls().slice(start).map(c => c.args[0]), ["ticket", "team", "answer"]);
  }
});

test("a host refusing an oversized answer before delivery stays a failure even if it then goes offline", async t => {
  const r = runtime(t);
  r.put("T-3", whole("spec", { requests: [{ id: "1", subtask: null, text: "Continuer ?", recommended: null, answer: null }] }));
  r.put("answer-exit", { code: 1, stderr: "Error: Error: the instruction is longer than 65536 bytes.", observation: "open" });
  writeFileSync(r.path("offline-after-answer"), "");
  const reply = await r.action("questions.reply", { host: "forge-dev", issueKey: "T-3", questionId: "1", text: "x".repeat(65_537) });
  assert.equal(reply.error?.code, "failed");
  assert.deepEqual(r.calls().map(c => c.args[0]), ["ticket", "team", "answer"]);
});

test("an unknown diagnostic version gives an update message on reads and leaves writes unconfirmed", async t => {
  const r = runtime(t), host = "forge-dev";
  const failure = (command: string, code: number, message: string) => r.put("forge-error", {
    command, code, stderr: message + "\n" + JSON.stringify({ version: 2, error: { code: "failed", message } }),
  });
  failure("pilot", 2, "pilot_session_unverified: private");
  const read = await r.action("pilot.messages", { host });
  assert.equal(read.error?.code, "failed");
  assert.match(read.error.message, /mis à jour/);
  failure("pilot", 1, "pilot_busy: private");
  assert.equal((await r.action("pilot.send", { host, text: "Oui" })).error?.code, "outcome_unknown");
  failure("briefs", 1, "brief_push_refused: private");
  assert.equal((await r.action("briefs.push", { host, folder: r.path("bin") })).error?.code, "outcome_unknown");
  assert.deepEqual(r.calls().map(c => c.args[1]), ["messages", "send", "push"]);
});

test("malformed optional QA metadata still allows a mission to pair its report and verdict from comments", async t => {
  const r = runtime(t), at = "2026-12-01T10:00:00Z", note = "[forge qa] ok event 8: to human review";
  for (const qa of [{}, "unknown", null, [null], [{ event: 8, reportId: 7 }], [{ event: 8, reportId: "invalid" }]]) {
    r.put("T-3", whole("qa", { qa, comments: [
      { id: "000001", at, author: "qa", kind: "qa-report", text: "Tests réussis." },
      { id: "000002", at, author: "orchestrator", kind: "note", text: note },
    ] }));
    const reply = await r.action("missions.show", { host: "forge-dev", issueKey: "T-3" });
    assert.equal(reply.data?.issueKey, "T-3", JSON.stringify(reply));
    assert.deepEqual(reply.data.qaRuns, [{ at, verdict: "ok", note, report: "Tests réussis." }]);
  }
});

test("what a ticket waits for is forge's own word: held first, then `awaits`; an older host says it by its answers and its status", async () => {
  const { issueOf, waitsOf } = await import("../herdr/console/engine/from-runtime.ts");
  assert.equal(waitsOf({ status: "in-dev", held: true, awaits: "answer" }), "held");
  assert.equal(waitsOf({ status: "spec", awaits: "spec-approval" }), "spec-approval");
  assert.equal(waitsOf({ status: "in-dev", awaits: "a-newer-word" }), "a-newer-word"); // kept as it is
  // forge's precedence when its fields disagree: the answers awaited, then the status, whatever `awaits` says of them.
  assert.equal(waitsOf({ status: "human-review", awaits: null }), "review");
  assert.equal(waitsOf({ status: "human-review", waiting: 1, awaits: "review" }), "answer");
  assert.equal(waitsOf({ status: "in-dev", waiting: 0, awaits: "answer" }), undefined);
  // forge's time belongs to its own `awaits`: not given to another reason.
  const mixed = issueOf({ id: "T-5", title: "Cinq", status: "human-review", waiting: 1, awaits: "review", waitingSince: "2026-12-01T09:00:00.000Z" } as any);
  assert.deepEqual([mixed.waits, mixed.waitingSince], ["answer", undefined]);
  assert.equal(waitsOf({ status: "in-dev", waiting: 2 }), "answer");
  assert.equal(waitsOf({ status: "human-review" }), "review");
  assert.equal(waitsOf({ status: "pr-review" }), "merge");
  assert.equal(waitsOf({ status: "in-dev", waiting: 0 }), undefined);
  const waiting = issueOf({ id: "T-1", title: "Un", status: "in-dev", waiting: 1, awaits: "answer", waitingSince: "2026-12-01T09:00:00.000Z" } as any);
  assert.deepEqual([waiting.waits, waiting.waitingSince], ["answer", "2026-12-01T09:00:00.000Z"]);
  const quiet = issueOf({ id: "T-2", title: "Deux", status: "in-dev", waitingSince: "2026-12-01T09:00:00.000Z" } as any);
  assert.equal("waits" in quiet || "waitingSince" in quiet, false);
});

test("the detail of a ticket says what it waits for as its list does", async (t) => {
  const r = runtime(t);
  const since = "2026-12-01T09:00:00.000Z";
  r.put("tickets", { version: 1, problems: [], tickets: [{ ...line("T-3", "spec"), awaits: "spec-approval", waitingSince: since }] });
  r.put("T-3", { ...whole("spec"), awaits: "spec-approval", waitingSince: since });
  const { data: [listed] } = await r.action("issues.list", {});
  const { data: shown } = await r.action("issues.show", { key: "T-3" });
  assert.deepEqual([listed.waits, listed.waitingSince], ["spec-approval", since]);
  assert.deepEqual([shown.waits, shown.waitingSince], ["spec-approval", since]);
  // A request tied to no sub-task (reserved for Pilot's questions) is not a developer's: the detail counts as the list.
  r.put("tickets", { version: 1, problems: [], tickets: [line("T-3", "spec")] });
  const quiet = whole("spec");
  r.put("T-3", { ...quiet, requests: [{ id: "r1", subtask: null, question: "?", answer: null, at: since }] });
  const again = await r.action("issues.show", { key: "T-3" });
  assert.equal(again.data?.key, "T-3", JSON.stringify(again)); // read, not an error
  assert.deepEqual([again.data.waits, (await r.action("issues.list", {})).data[0].waits], [undefined, undefined]);
});
