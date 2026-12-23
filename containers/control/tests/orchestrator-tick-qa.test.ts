import { test } from "node:test";
import assert from "node:assert/strict";
import {
  mkdtempSync,
  writeFileSync,
  mkdirSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ConnectorError } from "../../../shared/src/ticket/model.ts";
import type { Connector } from "../src/tickets/connector.ts";
import type { QaReport } from "../../../shared/src/container-api/missions.ts";
import {
  convertPendingProposals,
  convertAllPending,
} from "../src/orchestrator/tick.ts";
import {
  writeLinks,
  hashBrief,
} from "../../../shared/src/ticket/brief-links.ts";
import {
  proposedText,
  followUpOf,
  refusedText,
  acceptedText,
} from "../../../shared/src/ticket/follow-up.ts";
import { fileNotebook } from "../src/orchestrator/notebook.ts";
import {
  FakeHost,
  backInQa,
  inQa,
  memCursor,
  setup,
  status,
  stuck,
  sub2,
  texts,
  turn,
} from "./orchestrator-tick-helpers.ts";

test("QA ko : un correctif à la position de A, une sous-tâche en haut, le ticket en dev, le compte rendu gardé ; relu, rien de plus", async () => {
  const { tickets, host, cursor } = await inQa();
  host.qaDone("a", { verdict: "ko", defects: [{ subtask: "T-2.1", text: "the list is empty" }, { subtask: null, text: "slow" }] });
  const r = await turn({ tickets, host, cursor });
  assert.deepEqual(r.qa, [{ ticket: "T-2", verdict: "ko" }]);
  const subs = await tickets.listSubtasks({ ticket: "T-2" });
  assert.deepEqual(subs.slice(2).map((s) => [s.kind, s.fixes, s.position, s.text.trimEnd()]), [
    ["fix", "T-2.1", 1, "Defects to fix:\n\n1.\n  the list is empty"],
    ["implementation", null, 3, "Defects to fix:\n\n1.\n  slow"],
  ]);
  assert.equal((await tickets.getTicket({ id: "T-2" })).status, "dev");
  const { comments } = await tickets.listComments({ ticket: "T-2" });
  assert.deepEqual(comments.map((c) => [c.kind, c.author, c.text]), [
    // #240 : la sous-tâche testée, les correctifs créés et les défauts, lisibles par forge ticket --json.
    ["qa-report", "a", "ran the checks"], ["note", "orchestrator",
      `[forge qa] ko event 1: fixes\nSub-tasks done when decided: 2.\nTested: T-2.2.\nFixes: T-2.3, T-2.4.\nReport: ${comments[0].id}.\n\nDefects:\n- T-2.1: the list is empty\n- (transverse): slow\n`],
  ]);
  // #240, lot 3 : le compte rendu et le verdict parlent de la sous-tâche testée.
  assert.deepEqual(comments.map((c) => c.subtask), ["T-2.2", "T-2.2"]);
  assert.ok(host.calls.includes("release a"));
  cursor.value = 0;
  await turn({ tickets, host, cursor });
  assert.equal((await tickets.listSubtasks({ ticket: "T-2" })).length, 4);
  assert.equal((await tickets.listComments({ ticket: "T-2" })).comments.length, 2);
});

// T-52 (règle 3) : un constat prouvé de la relecture de la pile, ou d'une relecture exigée par le
// dépôt, suit le chemin d'un défaut : un correctif à la sous-tâche qui l'a introduite, le ticket en dev.
test("QA ko : un constat de la relecture de la pile, sans défaut lancé, crée un correctif comme un défaut", async () => {
  const { tickets, host, cursor } = await inQa();
  const sha = "a".repeat(40);
  host.qaDone("a", {
    verdict: "ko", defects: [],
    review: { commit: sha, findings: [{ subtask: "T-2.1", file: "src/a.ts", line: 12, text: "the promise has no code behind it" }], notRead: [], deduced: ["a race, not proven"] },
    required: [{ name: "security", commit: sha, verdict: "ko", findings: [{ subtask: null, file: "src/b.ts", line: 3, text: "a secret is logged" }] }],
  });
  const r = await turn({ tickets, host, cursor });
  assert.deepEqual(r.qa, [{ ticket: "T-2", verdict: "ko" }]);
  const subs = await tickets.listSubtasks({ ticket: "T-2" });
  assert.deepEqual(subs.slice(2).map((s) => [s.kind, s.fixes, s.text.trimEnd()]), [
    ["fix", "T-2.1", "Defects to fix:\n\n1.\n  src/a.ts:12: the promise has no code behind it"],
    ["implementation", null, "Defects to fix:\n\n1.\n  src/b.ts:3: a secret is logged"],
  ]);
  assert.equal((await tickets.getTicket({ id: "T-2" })).status, "dev");
});

// T-113 (règles 2 et 5) : une QA dépose au carnet à l'acceptation de son rapport, quel que soit le verdict ; rien n'entre
// dans la base des tickets (ni commentaire, ni ticket, ni rapport de revue) : le carnet est un dossier que seul l'orchestrateur écrit.
const OBS = [
  { kind: "vulnerability" as const, title: "Old token check", files: ["src/auth.ts"], text: "The token check compares with ==.\nIt predates the ticket.", urgent: true },
  { kind: "idea" as const, title: "Cache the list", files: [], text: "The list is rebuilt on every call.", urgent: false },
];

const aNotebook = () => fileNotebook(join(mkdtempSync(join(tmpdir(), "forge-notebook-")), "notebook"));

for (const verdict of ["ok", "ko"] as const) {
  test(`QA ${verdict} avec observations : écrites au carnet une fois, rien dans le ticket ; rejouée, rien de plus`, async () => {
    const { tickets, host, cursor } = await inQa();
    const notebook = aNotebook();
    host.qaDone("a", verdict === "ok" ? { verdict, defects: [], observations: OBS } : { ...KO("empty list"), observations: OBS });
    await turn({ tickets, host, cursor, notebook });
    const entries = notebook.list("T-2");
    assert.deepEqual(entries.map((e) => [e.id, e.kind, e.urgent, e.author, e.event]), [
      ["qa-1-0", "vulnerability", true, "qa", "1"],
      ["qa-1-1", "idea", false, "qa", "1"],
    ]);
    assert.deepEqual(entries[0]!.files, ["src/auth.ts"]);
    // Rien du carnet dans la base des tickets : ni note, ni compte rendu de revue, ni ticket de suite.
    const { comments } = await tickets.listComments({ ticket: "T-2" });
    assert.ok(!comments.some((c) => c.text.includes("Old token check") || c.text.includes("Cache the list")));
    assert.equal((await tickets.listTickets({})).tickets.length, 2);
    // Rejouée (curseur perdu) : les mêmes identifiants, rien de plus.
    cursor.value = 0;
    await turn({ tickets, host, cursor, notebook });
    assert.equal(notebook.list().length, 2);
  });
}

test("QA ok sans observation : le carnet reste vide ; un rapport refusé (ok sans texte de PR) n'écrit rien", async () => {
  const { tickets, host, cursor } = await inQa();
  const notebook = aNotebook();
  host.qaDone("a", { verdict: "ok", defects: [] });
  await turn({ tickets, host, cursor, notebook });
  assert.deepEqual(notebook.list(), []);
  const refused = await inQa();
  refused.host.qaDone("a", { verdict: "ok", defects: [], prs: [], observations: OBS });
  await turn({ ...refused, notebook });
  assert.equal((await refused.tickets.getTicket({ id: "T-2" })).status, "qa", "the report was refused");
  assert.deepEqual(notebook.list(), []);
});

test("une observation hors bornes dans un évènement journalisé est sautée, sans retenir le tour", async () => {
  const { tickets, host, cursor } = await inQa();
  const notebook = aNotebook();
  host.qaDone("a", { verdict: "ok", defects: [], observations: [{ ...OBS[1]!, title: "x".repeat(400) }, { ...OBS[1]!, urgent: true }, OBS[1]!] });
  const r = await turn({ tickets, host, cursor, notebook });
  assert.deepEqual(notebook.list().map((e) => e.id), ["qa-1-2"]);
  assert.equal((await tickets.getTicket({ id: "T-2" })).status, "human-review");
  assert.equal(r.problems.filter((x) => x.code !== "notice").length, 0, "two notices, no problem");
});

// T-113 (règle 1, sécurité) : la QA du ticket reçoit les entrées de CE ticket, jamais celles d'un autre, comme information.
test("la mission de QA reçoit les entrées déjà déposées de son ticket, et d'aucun autre", async () => {
  const { tickets } = await setup();
  await tickets.setSubtaskStatus({ id: "T-1.1", status: "done" });
  await tickets.setTicketStatus({ id: "T-1", status: "qa" });
  const notebook = aNotebook();
  const base = { event: "7", at: "2026-12-03T10:00:00.000Z", files: [], urgent: false, author: "qa" as const, kind: "idea" as const };
  notebook.add({ ...base, id: "qa-7-0", ticket: "T-1", title: "Mine", text: "TEXT-OF-AN-ENTRY a flaw", files: ["secret/FILE-OF-AN-ENTRY.ts"] });
  notebook.add({ ...base, id: "qa-8-0", ticket: "T-2", title: "Other", text: "of another ticket" });
  const host = new FakeHost(["a"]);
  await turn({ tickets, host, cursor: memCursor(), notebook });
  const [m] = host.assigned;
  assert.match(m!.mission.instruction, /## Earlier notebook entries of this ticket\n[^\n]*\n- idea: "Mine"/);
  assert.ok(!m!.mission.instruction.includes("Other"));
  assert.ok(!m!.mission.instruction.includes("TEXT-OF-AN-ENTRY") && !m!.mission.instruction.includes("FILE-OF-AN-ENTRY"), "kind and title only");
});

// T-113 : le texte d'une entrée ne sort vers aucun agent : pas dans une mission de développement.
test("une mission de développement ne reçoit rien du carnet", async () => {
  const { tickets } = await setup();
  const notebook = aNotebook();
  notebook.add({ event: "7", at: "2026-12-03T10:00:00.000Z", files: ["secret/FILE-OF-AN-ENTRY.ts"], urgent: false, author: "qa", kind: "idea", id: "qa-7-0", ticket: "T-1", title: "Mine", text: "TEXT-OF-AN-ENTRY" });
  const host = new FakeHost(["a"]);
  await turn({ tickets, host, cursor: memCursor(), notebook });
  const [m] = host.assigned;
  assert.ok(m, "a mission was assigned");
  const all = JSON.stringify(m!.mission);
  assert.ok(!all.includes("TEXT-OF-AN-ENTRY") && !all.includes("FILE-OF-AN-ENTRY") && !all.includes("Mine"));
});

// T-113 (règle 3) : une proposition en attente à la mise à jour devient des entrées, une par point, une seule fois ;
// une proposition acceptée ou refusée ne bouge pas.
const FOLLOW = { title: "Minor points", priority: 3, why: "one place", addTo: null, points: [{ file: "docs/a.md", text: "align" }, { file: "docs/b.md", text: "rename" }] };

test("une proposition en attente devient des entrées du carnet, une par point, une seule fois, même rejouée", async () => {
  const { tickets } = await inQa();
  const notebook = aNotebook();
  await tickets.addComment({ ticket: "T-2", author: "orchestrator", kind: "note", text: proposedText("7", FOLLOW) });
  const pending = followUpOf((await tickets.listComments({ ticket: "T-2" })).comments)!;
  assert.equal(await convertPendingProposals(tickets, notebook, "T-2", "2026-12-21T00:00:00.000Z"), 2);
  assert.deepEqual(notebook.list("T-2").map((e) => [e.id, e.files[0], e.author]).sort(), [[`fu-${pending.comment}-0`, "docs/a.md", "follow-up"], [`fu-${pending.comment}-1`, "docs/b.md", "follow-up"]]);
  const { comments } = await tickets.listComments({ ticket: "T-2" });
  assert.equal(followUpOf(comments)?.state, "withdrawn", "closed, no longer acceptable");
  assert.equal(comments.filter((c) => c.text.startsWith("[forge follow-up] dropped")).length, 1);
  assert.equal(await convertPendingProposals(tickets, notebook, "T-2", "2026-12-21T00:00:00.000Z"), 0);
  assert.equal(notebook.list().length, 2);
  assert.equal((await tickets.listComments({ ticket: "T-2" })).comments.filter((c) => c.text.startsWith("[forge follow-up] dropped")).length, 1);
});

test("un arrêt entre les entrées et la note de fermeture se rejoue sans doublon", async () => {
  const { tickets } = await inQa();
  const notebook = aNotebook();
  await tickets.addComment({ ticket: "T-2", author: "orchestrator", kind: "note", text: proposedText("7", FOLLOW) });
  const failing: Connector = Object.create(tickets, { addComment: { value: async () => { throw new Error("stopped"); } } });
  await assert.rejects(convertPendingProposals(failing, notebook, "T-2", "2026-12-21T00:00:00.000Z"), /stopped/);
  assert.equal(notebook.list().length, 2);
  assert.equal(followUpOf((await tickets.listComments({ ticket: "T-2" })).comments)?.state, "pending");
  await convertPendingProposals(tickets, notebook, "T-2", "2026-12-21T00:00:00.000Z");
  assert.equal(notebook.list().length, 2);
  assert.equal(followUpOf((await tickets.listComments({ ticket: "T-2" })).comments)?.state, "withdrawn");
});

test("une proposition acceptée ou refusée ne bouge pas à la mise à jour", async () => {
  for (const decision of ["refused", "accepted"]) {
    const { tickets } = await inQa();
    const notebook = aNotebook();
    await tickets.addComment({ ticket: "T-2", author: "orchestrator", kind: "note", text: proposedText("7", FOLLOW) });
    const first = followUpOf((await tickets.listComments({ ticket: "T-2" })).comments)!;
    await tickets.addComment({ ticket: "T-2", author: "orchestrator", kind: "note", text: decision === "refused" ? refusedText(first.comment) : acceptedText(first.comment, "T-9") });
    assert.equal(await convertAllPending(tickets, notebook), 0);
    assert.deepEqual(notebook.list(), []);
    const { comments } = await tickets.listComments({ ticket: "T-2" });
    assert.equal(followUpOf(comments)?.state, decision);
    assert.equal(comments.filter((c) => c.text.startsWith("[forge follow-up] dropped")).length, 0);
  }
});

test("QA ok : le ticket en human-review ; un done de QA pour un ticket en dev ne change rien", async () => {
  const { tickets, host, cursor } = await inQa();
  host.qaDone("a", { verdict: "ok", defects: [] });
  const r = await turn({ tickets, host, cursor });
  assert.deepEqual(r.qa, [{ ticket: "T-2", verdict: "ok" }]);
  assert.equal((await tickets.getTicket({ id: "T-2" })).status, "human-review");

  const other = await inQa();
  await other.tickets.setSubtaskStatus({ id: "T-2.2", status: "ready" });
  await other.tickets.setTicketStatus({ id: "T-2", status: "dev" });
  other.host.qaDone("a", { verdict: "ko", defects: [{ subtask: null, text: "x" }] });
  const r2 = await turn(other);
  assert.deepEqual(r2.qa, []);
  assert.equal((await other.tickets.listSubtasks({ ticket: "T-2" })).length, 2);
  assert.equal((await other.tickets.listComments({ ticket: "T-2" })).comments.length, 0);
});

test("QA ko : une base qui échoue au deuxième correctif ne perd pas le suivant ; le tour d'après le crée, sans refaire le premier", async () => {
  const { tickets, host, cursor } = await inQa();
  let fail = 1;
  const flaky: Connector = {
    ...tickets,
    createSubtask: async (a) => {
      if ((await tickets.listSubtasks({ ticket: a.ticket })).length === 3 && fail-- > 0) throw new ConnectorError("disk full");
      return tickets.createSubtask(a);
    },
  };
  host.qaDone("a", { verdict: "ko", defects: [{ subtask: "T-2.1", text: "d1" }, { subtask: "T-2.1", text: "d2" }, { subtask: null, text: "d3" }] });
  await turn({ tickets: flaky, host, cursor });
  assert.equal((await tickets.getTicket({ id: "T-2" })).status, "qa");
  await turn({ tickets: flaky, host, cursor });
  assert.deepEqual((await tickets.listSubtasks({ ticket: "T-2" })).slice(2).map((s) => s.text.trimEnd()), ["Defects to fix:\n\n1.\n  d1\n\n2.\n  d2", "Defects to fix:\n\n1.\n  d3"]);
  assert.equal((await tickets.getTicket({ id: "T-2" })).status, "dev");
});

test("une QA dont la session est perdue repasse par la pile : sur une pile périmée, le rebase d'abord", async () => {
  const lost = await inQa();
  lost.host.executors[0].session = "exited";
  lost.host.stackStates.set("agent/T-2.2", { current: false, builtOn: null });
  await lost.tickets.setTicketStatus({ id: "T-1", status: "todo" });
  await turn(lost);
  assert.ok(!lost.host.assigned.some((x) => x.mission.kind === "qa"));
  assert.equal((await sub2(lost.tickets, "T-2.2")).reason, "rebase");
});

const brokenDone = (host: FakeHost, ticket: string): void => {
  host.events_.push({
    id: host.events_.length + 1, kind: "done", executor: "z", ticket, subtask: `${ticket}.1`, branch: `agent/${ticket}.1`,
    report: null, mission: "dev", qa: null,
  });
};

test("une QA ko relue derrière un évènement en échec ne recrée pas ses correctifs et ne libère pas la QA suivante", async () => {
  const { tickets, host, cursor } = await inQa();
  const base = stuck(tickets, "T-1");
  brokenDone(host, "T-1");
  host.qaDone("a", { verdict: "ko", defects: [{ subtask: "T-2.1", text: "the list is empty" }] });
  await turn({ tickets: base, host, cursor });
  assert.equal((await tickets.getTicket({ id: "T-2" })).status, "dev");
  const fix = (await tickets.listSubtasks({ ticket: "T-2" }))[2];
  assert.equal(fix.kind, "fix");
  // Le correctif fait, le ticket revient en qa et `a` tient sa nouvelle QA.
  await tickets.setSubtaskStatus({ id: fix.id, status: "done" });
  await tickets.setTicketStatus({ id: "T-2", status: "qa" });
  host.executors[0].mission = { kind: "qa", ticket: "T-2", subtask: "T-2.2", repository: "web", branch: "agent/T-2.2", base: "agent/T-2.1" };
  host.executors[0].session = "working";
  host.calls = [];
  await turn({ tickets: base, host, cursor });
  assert.equal((await tickets.listSubtasks({ ticket: "T-2" })).length, 3);
  assert.equal((await tickets.getTicket({ id: "T-2" })).status, "qa");
  assert.ok(!host.calls.includes("release a"), host.calls.join(","));
});

test("le done d'une sous-tâche relu derrière un évènement en échec ne la passe pas done pendant son rebase", async () => {
  const { tickets } = await setup();
  const host = new FakeHost(["a", "b"]);
  const cursor = memCursor();
  await tickets.setTicketStatus({ id: "T-1", status: "todo" });
  await turn({ tickets, host, cursor });
  assert.equal(host.executors[0].mission?.subtask, "T-2.1");
  const base = stuck(tickets, "T-1");
  brokenDone(host, "T-1");
  host.finish("a");
  await turn({ tickets: base, host, cursor });
  assert.equal(await status(tickets, "T-2.1"), "done");
  // Plus tard, T-2.1 est rebasée par b.
  await tickets.setSubtaskStatus({ id: "T-2.1", status: "in-dev", reason: "rebase" });
  host.executors[1].mission = { kind: "rebase", ticket: "T-2", subtask: "T-2.1", repository: "web", branch: "agent/T-2.1", base: "origin/main" };
  host.executors[1].session = "working";
  await turn({ tickets: base, host, cursor });
  assert.equal(await status(tickets, "T-2.1"), "in-dev");
});

test("une QA qui pose une question : la demande sur le haut de la pile, l'exécuteur libéré, le ticket en qa qui attend ; la QA repart avec la réponse", async () => {
  const { tickets, host, cursor } = await inQa();
  await tickets.setTicketStatus({ id: "T-1", status: "todo" });
  host.ask("a", "Does an empty name greet the world?");
  const r = await turn({ tickets, host, cursor });
  assert.deepEqual(texts(r), []);
  const [req] = await tickets.listRequests({ ticket: "T-2", open: true });
  assert.deepEqual([req.subtask, req.text], ["T-2.2", "Does an empty name greet the world?"]);
  assert.ok(host.calls.includes("release a"));
  assert.equal(await status(tickets, "T-2.2"), "done");
  assert.equal((await tickets.getTicket({ id: "T-2" })).status, "qa");
  assert.equal(host.assigned.length, 0);

  await tickets.answerRequest({ ticket: "T-2", id: req.id, text: "yes" });
  const r2 = await turn({ tickets, host, cursor });
  assert.deepEqual(r2.qa, [{ ticket: "T-2", verdict: "started" }]);
  const m = host.assigned.at(-1)!.mission;
  assert.equal(m.kind, "qa");
  assert.ok(m.instruction.includes("Does an empty name greet the world?\nAnswer:\nyes"), m.instruction);
});

// Recette de la PR 199 : une revue qui change la spec (un code de sortie 3 au
// lieu de 1) passe par un correctif ; la QA d'après ne doit pas le défaire.
test("la mission de QA liste les correctifs du ticket avec leur texte, et dit qu'ils ne sont jamais des défauts", async () => {
  const { tickets, host, cursor } = await inQa();
  host.executors[0].mission = null;
  host.executors[0].session = "none";
  await tickets.setTicketStatus({ id: "T-1", status: "todo" });
  const fix = await tickets.createSubtask({
    ticket: "T-2", repository: "web", position: 1, rank: 3, kind: "fix", fixes: "T-2.1",
    title: "A sub-task", text: "Exit with code 3 on a bad flag, not 1.\nThe human asked for it in the review.",
  });
  await tickets.setSubtaskStatus({ id: fix.id, status: "done" });
  await turn({ tickets, host, cursor });
  const m = host.assigned.at(-1)!.mission;
  assert.equal(m.kind, "qa");
  assert.ok(m.instruction.includes(`${fix.id}, a fix of T-2.1:\nExit with code 3 on a bad flag, not 1.\nThe human asked for it in the review.`), m.instruction);
  assert.ok(m.instruction.includes("What a fix asks for is never a defect"), m.instruction);
});

// Un évènement dont le ticket n'est plus dans la base (supprimé à la main, une
// autre base) : signalé et consommé, comme une sous-tâche inconnue. Un ticket
// présent mais illisible garde son évènement en échec, relu au tour suivant.
test("a done and a QA done of a ticket absent from the base are consumed: the cursor moves on, one problem line each", async () => {
  const { tickets } = await setup();
  const host = new FakeHost(["a"]);
  const cursor = memCursor();
  await tickets.setTicketStatus({ id: "T-1", status: "todo" });
  await tickets.setTicketStatus({ id: "T-2", status: "todo" });
  brokenDone(host, "T-9");
  host.events_.push({
    id: host.events_.length + 1, kind: "done", executor: "a", ticket: "T-8", subtask: "T-8.1", branch: "agent/T-8.1",
    report: null, mission: "qa", qa: { verdict: "ok", defects: [], ran: ["npm start"] },
  });
  const r = await turn({ tickets, host, cursor });
  assert.equal(cursor.value, 2);
  assert.ok(texts(r).some((p) => p.startsWith("T-9: event 1 (T-9.1): ticket not found")), texts(r).join("\n"));
  assert.ok(texts(r).some((p) => p.startsWith("T-8: event 2 (T-8.1): ticket not found")), texts(r).join("\n"));
});

test("an event of a ticket present but unreadable stays failed: the cursor does not move", async () => {
  const { dir, tickets } = await setup();
  const host = new FakeHost(["a"]);
  const cursor = memCursor();
  await tickets.setTicketStatus({ id: "T-2", status: "todo" });
  brokenDone(host, "T-1");
  writeFileSync(join(dir, "T-1", "subtasks", "1.md"), "not a header\n\nx");
  await turn({ tickets, host, cursor });
  assert.equal(cursor.value, 0);
});

const KO = (text: string) => ({ verdict: "ko" as const, defects: [{ subtask: "T-2.1", text }, { subtask: null, text: `${text}, again` }] });

const verdicts = async (tickets: Connector) =>
  (await tickets.listComments({ ticket: "T-2" })).comments.filter((c) => c.author === "orchestrator" && c.text.startsWith("[forge qa]")).map((c) => c.text.split("\n")[0]);

test("QA bound: the first two kos create their fixes; a third ko in a row creates none, keeps its defects and sends the ticket to human-review", async () => {
  const { tickets, host, cursor } = await inQa();
  await tickets.setTicketStatus({ id: "T-1", status: "todo" });
  host.qaDone("a", KO("empty list"));
  await turn({ tickets, host, cursor });
  assert.equal((await tickets.getTicket({ id: "T-2" })).status, "dev");
  assert.equal((await tickets.listSubtasks({ ticket: "T-2" })).length, 4);
  assert.deepEqual(await verdicts(tickets), ["[forge qa] ko event 1: fixes"]);

  await backInQa(tickets, host);
  host.qaDone("a", KO("still empty"));
  await turn({ tickets, host, cursor });
  assert.equal((await tickets.getTicket({ id: "T-2" })).status, "dev", "a second ko still creates fixes");
  assert.equal((await tickets.listSubtasks({ ticket: "T-2" })).length, 6);

  await backInQa(tickets, host);
  host.qaDone("a", KO("empty again"));
  const r = await turn({ tickets, host, cursor });
  assert.equal((await tickets.getTicket({ id: "T-2" })).status, "human-review");
  assert.equal((await tickets.listSubtasks({ ticket: "T-2" })).length, 6, "no fix created");
  assert.deepEqual(await verdicts(tickets), ["[forge qa] ko event 1: fixes", "[forge qa] ko event 2: fixes", "[forge qa] ko event 3: held for the human"]);
  // Each defect kept with its sub-task, readable by the Pilot.
  const held = (await tickets.listComments({ ticket: "T-2" })).comments.filter((c) => c.author === "orchestrator" && c.text.startsWith("[forge qa]")).at(-1)!.text;
  assert.ok(held.includes("- T-2.1: empty again") && held.includes("- (transverse): empty again, again"), held);
  assert.deepEqual(r.qa, [{ ticket: "T-2", verdict: "ko" }]);
  assert.ok(host.calls.includes("release a"));
});

test("QA bound: after fixes created in a review, the next ko creates fixes again", async () => {
  const { tickets, host, cursor } = await inQa();
  await tickets.setTicketStatus({ id: "T-1", status: "todo" });
  for (const text of ["one", "two", "three"]) {
    host.qaDone("a", KO(text));
    await turn({ tickets, host, cursor });
    if (text !== "three") await backInQa(tickets, host);
  }
  assert.equal((await tickets.getTicket({ id: "T-2" })).status, "human-review");
  // The human's review creates fixes (the channel's create-fixes): the ticket goes back to dev, then qa.
  await tickets.createSubtask({ ticket: "T-2", repository: "web", position: 1, rank: 9, kind: "fix", fixes: "T-2.1", title: "A sub-task", text: "from the review" });
  await tickets.setTicketStatus({ id: "T-2", status: "dev" });
  await backInQa(tickets, host);
  const before = (await tickets.listSubtasks({ ticket: "T-2" })).length;
  host.qaDone("a", KO("three"));
  await turn({ tickets, host, cursor });
  assert.equal((await tickets.getTicket({ id: "T-2" })).status, "dev");
  assert.ok((await tickets.listSubtasks({ ticket: "T-2" })).length > before, "fixes created again");
});

test("QA bound: a verdict read again does not count twice", async () => {
  const { tickets, host, cursor } = await inQa();
  await tickets.setTicketStatus({ id: "T-1", status: "todo" });
  host.qaDone("a", KO("one"));
  await turn({ tickets, host, cursor });
  await backInQa(tickets, host);
  // The cursor lost: event 1 is read again while the ticket is in qa once more.
  cursor.value = 0;
  cursor.seen = [];
  await turn({ tickets, host, cursor });
  assert.equal((await tickets.getTicket({ id: "T-2" })).status, "qa", "the old verdict is not applied again");
  assert.deepEqual(await verdicts(tickets), ["[forge qa] ko event 1: fixes"]);
  // The next ko is the second in a row, not the third: it still creates fixes.
  host.qaDone("a", KO("two"));
  await turn({ tickets, host, cursor });
  assert.deepEqual(await verdicts(tickets), ["[forge qa] ko event 1: fixes", "[forge qa] ko event 2: fixes"]);
});

// Relecture de la PR 212 : le marqueur écrit, le statut échoue ; relu au tour
// suivant, l'évènement reprend l'issue du marqueur, change le statut et libère
// l'exécuteur, sans compter le verdict deux fois ni recréer de correctif.
function failStatusOnce(tickets: Connector, to: string): Connector {
  let failed = false;
  return new Proxy(tickets, {
    get(target, key, recv) {
      if (key === "setTicketStatus") {
        return async (a: { id: string; status: string }) => {
          if (!failed && a.id === "T-2" && a.status === to) {
            failed = true;
            throw new ConnectorError("the base is busy");
          }
          return target.setTicketStatus(a as Parameters<Connector["setTicketStatus"]>[0]);
        };
      }
      const v = Reflect.get(target, key, recv);
      return typeof v === "function" ? v.bind(target) : v;
    },
  });
}

for (const [name, first, second, status, verdict] of [
  ["fixes", null, KO("empty list"), "dev", "[forge qa] ko event 1: fixes"],
  ["held for the human", [KO("one"), KO("two")], KO("three"), "human-review", "[forge qa] ko event 3: held for the human"],
  ["to human review", null, { verdict: "ok" as const, defects: [] as QaReport["defects"] }, "human-review", "[forge qa] ok event 1: to human review"],
] as const) {
  test(`QA bound: a verdict whose status failed (${name}) finishes on the next turn, from its marker`, async () => {
    const { tickets: base, host, cursor } = await inQa();
    await base.setTicketStatus({ id: "T-1", status: "todo" });
    for (const ko of first === null ? [] : Array.isArray(first) ? first : [first]) {
      host.qaDone("a", ko);
      await turn({ tickets: base, host, cursor });
      await backInQa(base, host);
    }
    const before = await verdicts(base);
    const releases = () => host.calls.filter((c) => c === "release a").length;
    const released = releases();
    const tickets = failStatusOnce(base, status);
    host.qaDone("a", second);
    const r1 = await turn({ tickets, host, cursor });
    assert.ok(texts(r1).some((p) => p.includes("the base is busy")), texts(r1).join("\n"));
    assert.equal((await base.getTicket({ id: "T-2" })).status, "qa");
    assert.equal(releases(), released, "not released yet");
    const subtasks = (await base.listSubtasks({ ticket: "T-2" })).length;
    await turn({ tickets, host, cursor });
    assert.equal((await base.getTicket({ id: "T-2" })).status, status);
    assert.deepEqual(await verdicts(base), [...before, verdict], "counted once");
    assert.equal((await base.listSubtasks({ ticket: "T-2" })).length, subtasks, "no fix created twice");
    assert.equal(releases(), released + 1, host.calls.join("\n"));
  });
}

test("QA bound: a ko without a defect creates nothing and goes to the human", async () => {
  const { tickets, host, cursor } = await inQa();
  await tickets.setTicketStatus({ id: "T-1", status: "todo" });
  host.qaDone("a", { verdict: "ko", defects: [] });
  await turn({ tickets, host, cursor });
  assert.equal((await tickets.getTicket({ id: "T-2" })).status, "human-review");
  assert.equal((await tickets.listSubtasks({ ticket: "T-2" })).length, 2);
  assert.deepEqual(await verdicts(tickets), ["[forge qa] ko event 1: held for the human"]);
});

// Plan b des briefs, tâche 4 : les fichiers de brief d'un ticket dans sa mission.
test("a dev mission of a ticket with two linked files carries their paths and lists them in its instruction; a ticket without links: none", async () => {
  const { tickets } = await setup();
  const store = mkdtempSync(join(tmpdir(), "forge-tick-briefs-"));
  mkdirSync(join(store, "shop", "mocks"), { recursive: true });
  writeFileSync(join(store, "shop", "story.md"), "s");
  writeFileSync(join(store, "shop", "mocks", "cart page.pdf"), "%PDF");
  writeLinks(store, "T-2", [
    { path: "shop/story.md", hash: hashBrief(store, "shop/story.md") }, { path: "shop/mocks/cart page.pdf", hash: hashBrief(store, "shop/mocks/cart page.pdf") },
    { path: "shop/gone.md", hash: null },
  ]);
  const host = new FakeHost(["b", "a"]);
  await turn({ tickets, host, cursor: memCursor(), briefs: store });
  const byTicket = Object.fromEntries(host.assigned.map((a) => [a.mission.ticket, a.mission]));
  assert.deepEqual(byTicket["T-2"]!.briefs, ["shop/story.md", "shop/mocks/cart page.pdf"]);
  for (const p of ["shop/story.md", "shop/mocks/cart page.pdf"]) {
    assert.ok(byTicket["T-2"]!.instruction.includes(`/etc/forge/mission/briefs/${p}`), byTicket["T-2"]!.instruction);
  }
  assert.deepEqual(byTicket["T-1"]!.briefs, []);
  assert.ok(!byTicket["T-1"]!.instruction.includes("/etc/forge/mission/briefs/"));
});
