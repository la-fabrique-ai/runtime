// The page of a deposited brief as a state machine (T-197.3): the file chosen kept through a refresh, « Ouvrir la préparation du suivant », the options card (a gesture per
// ticket after a « Oui », a « Non » sending nothing, a refusal in the middle), the removal, and the key the page keeps. A store over a stand-in engine.
import assert from "node:assert/strict";
import { test } from "node:test";
import { BriefPageStore, pageKeyOf, parsePageKey } from "../console/screen-next/store/brief-page-store.ts";
import { optionsCard, nextToPrepare, versionsCard, waitingForSpec } from "../../shared/src/console-engine/brief-page.ts";

const ticket = (key: string, over: Record<string, unknown> = {}) => ({ key, title: key, status: "todo", options: [], preparing: null, canPrepare: false, version: 2, changingBrief: false, links: [], ticketStage: "request", problems: [], ...over });
const FILES = [{ path: "e/brief.md", shown: "e/brief.md", bytes: 10, kind: "text" }, { path: "e/n.txt", shown: "e/n.txt", bytes: 20, kind: "text" }];
const pageOf = (tickets: any[], over: Record<string, unknown> = {}) => ({
  host: "a", set: "notes", entry: "e", kind: "folder", title: "T", main: "e/brief.md", version: 2, files: FILES, summary: {}, unread: 0, unreadTickets: 0, removable: true,
  tickets, options: optionsCard(tickets as any), next: nextToPrepare(tickets as any), waiting: waitingForSpec(tickets as any), versions: versionsCard(2, tickets as any), support: { images: true, options: true, protocol: true }, ...over,
});

/** A stand-in engine: what it answers to each action (a function sees the payload), and every call it got, in order. */
function engine(answers: Record<string, (payload: any) => unknown>) {
  const calls: { action: string; payload: any }[] = [];
  const reply = async (action: string, payload: unknown) => {
    calls.push({ action, payload });
    const make = answers[action];
    if (make === undefined) return { error: { code: "x", message: `no ${action}` } };
    const out = make(payload);
    return out instanceof Error ? { error: { code: (out as any).code ?? "refused", message: out.message } } : { data: out };
  };
  return { calls, read: reply, write: reply, sent: (action: string) => calls.filter((c) => c.action === action) };
}
const store = (e: ReturnType<typeof engine>, kept: (string | null)[] = [], left: string[] = []) => {
  let at = 0;
  return new BriefPageStore({ host: "a" } as any, e.read, e.write, () => (at += 100_000), () => {}, (k) => kept.push(k), () => left.push("left"));
};
const text = (path: string, bytes: number) => ({ kind: "text", host: "a", set: "notes", path, shown: path, bytes, text: `text of ${path}` });

test("the file chosen is kept by a refresh, and a file already read is read again only when its weight changed", async () => {
  let n = 10;
  const e = engine({ "briefs.page": () => pageOf([], { files: [{ ...FILES[0]!, bytes: n }, FILES[1]!] }), "briefs.pageFile": (p) => text(p.path, p.path === "e/brief.md" ? n : 20) });
  const s = store(e);
  s.openBrief("a", "notes", "e");
  await s.refresh(true);
  assert.equal(s.shown, "e/brief.md");
  s.chooseFile("e/n.txt");
  await s.refresh(true);
  assert.equal(s.shown, "e/n.txt");
  const reads = () => e.sent("briefs.pageFile").length;
  const before = reads();
  await s.refresh(true);
  assert.equal(reads(), before, "same weight: no new read");
  s.chooseFile("e/brief.md");
  await s.refresh(true);
  const afterMain = reads();
  n = 99;
  await s.refresh(true);
  s.chooseFile("e/brief.md");
  await s.refresh(true);
  assert.ok(reads() > afterMain, "a changed weight is read again");
  // The brief no longer holds the file chosen: the main text is shown instead, never a file that is gone.
  s.chooseFile("e/n.txt");
  (e as any).calls.length = 0;
  const gone = engine({ "briefs.page": () => pageOf([], { files: [FILES[0]!] }) });
  const t = store(gone);
  t.openBrief("a", "notes", "e"); await t.refresh(true); t.chooseFile("e/n.txt");
  assert.equal(t.shown, "e/brief.md");
});

test("« suivant » sends ticket.prepare for the ticket the page named; nothing is sent when it is off or when none is left", async () => {
  const run = async (tickets: any[]) => {
    const e = engine({ "briefs.page": () => pageOf(tickets), "tickets.prepare": (p) => ({ host: "a", ticket: p.issueKey, already: false, phase: "interview", pilot: "told" }) });
    const s = store(e);
    s.openBrief("a", "notes", "e"); await s.refresh(true);
    await s.prepareNext();
    return e.sent("tickets.prepare");
  };
  assert.deepEqual((await run([ticket("T-42", { canPrepare: true }), ticket("T-41", { canPrepare: true })])).map((c) => c.payload.issueKey), ["T-41"]);
  assert.equal((await run([ticket("T-41", { canPrepare: true }), ticket("T-42", { preparing: "spec-writing", ticketStage: "need" })])).length, 0);
  assert.equal((await run([ticket("T-41", { canPrepare: false })])).length, 0);
});

test("« suivant »: the host that no longer offers it gives its sentence, and the page is read again", async () => {
  const e = engine({ "briefs.page": () => pageOf([ticket("T-41", { canPrepare: true })]), "tickets.prepare": () => Object.assign(new Error("L’hôte n’offre plus ce geste."), { code: "stale" }) });
  const s = store(e);
  s.openBrief("a", "notes", "e"); await s.refresh(true);
  const reads = e.sent("briefs.page").length;
  await s.prepareNext();
  assert.equal(s.said?.lines[0]?.text, "L’hôte n’offre plus ce geste.");
  assert.ok(e.sent("briefs.page").length > reads);
  assert.equal(s.busy, null);
});

const three = () => [ticket("T-1", { options: ["approve-spec"] }), ticket("T-2", { options: [] }), ticket("T-3", { options: [] })];

test("an option: the box asks first naming the tickets, a « Non » sends nothing, a « Oui » applies it ticket by ticket", async () => {
  const e = engine({ "briefs.page": () => pageOf(three()), "plan.option": () => ({}) });
  const s = store(e);
  s.openBrief("a", "notes", "e"); await s.refresh(true);
  s.askOption("approve-spec", true);
  assert.deepEqual(s.confirm && s.confirm.kind === "option" && s.confirm.tickets, ["T-2", "T-3"]);
  s.decline();
  assert.equal(s.confirm, null);
  assert.equal(e.sent("plan.option").length, 0);
  s.askOption("approve-spec", true);
  await s.accept();
  assert.deepEqual(e.sent("plan.option").map((c) => [c.payload.issueKey, c.payload.option, c.payload.on]), [["T-2", "approve-spec", true], ["T-3", "approve-spec", true]]);
  assert.equal(s.confirm, null);
  // Clearing a box that is ticked on every ticket sends `on: false` to each.
  const all = engine({ "briefs.page": () => pageOf([ticket("T-1", { options: ["launch"] }), ticket("T-2", { options: ["launch"] })]), "plan.option": () => ({}) });
  const t = store(all);
  t.openBrief("a", "notes", "e"); await t.refresh(true);
  t.askOption("launch", false); await t.accept();
  assert.deepEqual(all.sent("plan.option").map((c) => [c.payload.issueKey, c.payload.on]), [["T-1", false], ["T-2", false]]);
});

test("an option the host refuses on one ticket says its sentence for that ticket and leaves the others done", async () => {
  const e = engine({ "briefs.page": () => pageOf(three()), "plan.option": (p) => (p.issueKey === "T-2" ? Object.assign(new Error("T-2 est déjà lancé."), { code: "refused" }) : {}) });
  const s = store(e);
  s.openBrief("a", "notes", "e"); await s.refresh(true);
  s.askOption("approve-spec", true); await s.accept();
  assert.equal(e.sent("plan.option").length, 2, "the one after the refusal is still sent");
  const lines = s.said?.lines ?? [];
  assert.ok(lines.some((l) => !l.ok && l.text.includes("T-2") && l.text.includes("T-2 est déjà lancé.")));
  assert.ok(lines.some((l) => l.ok));
});

test("an option is not asked when no ticket needs it, and nothing is asked while a gesture is under way", async () => {
  const e = engine({ "briefs.page": () => pageOf([ticket("T-1", { options: ["approve-spec", "approve-plan", "launch"] })]), "plan.option": () => ({}) });
  const s = store(e);
  s.openBrief("a", "notes", "e"); await s.refresh(true);
  s.askOption("launch", true);
  assert.equal(s.confirm, null, "every ticket has it already: there is nothing to apply");
  s.busy = "option";
  s.askOption("launch", false);
  assert.equal(s.confirm, null);
});

test("the removal asks first; « Non » does nothing; the host's refusal is shown as it came and the page stays; a removal leaves the page", async () => {
  let refuse = true;
  const e = engine({ "briefs.page": () => pageOf([]), "briefs.remove": () => (refuse ? Object.assign(new Error("T-5 n’est pas fini : le brief reste."), { code: "refused" }) : { removed: true }) });
  const kept: (string | null)[] = [], left: string[] = [];
  const s = store(e, kept, left);
  s.openBrief("a", "notes", "e"); await s.refresh(true);
  assert.equal(kept.at(-1), pageKeyOf("notes", "e"));
  s.askRemove(); s.decline();
  assert.equal(e.sent("briefs.remove").length, 0);
  s.askRemove(); await s.accept();
  assert.equal(s.refusal, "T-5 n’est pas fini : le brief reste.");
  assert.notEqual(s.open, null);
  assert.deepEqual(e.sent("briefs.remove")[0]!.payload, { host: "a", set: "notes", brief: "e" });
  refuse = false;
  s.askRemove(); await s.accept();
  assert.equal(s.open, null);
  assert.equal(kept.at(-1), null);
  assert.deepEqual(left, ["left"]);
});

test("the removal is not asked when the host does not offer it", async () => {
  const e = engine({ "briefs.page": () => pageOf([], { removable: false }) });
  const s = store(e);
  s.openBrief("a", "notes", "e"); await s.refresh(true);
  s.askRemove();
  assert.equal(s.confirm, null);
});

test("the kept page key names a brief of a set's root and nothing else", () => {
  assert.deepEqual(parsePageKey(pageKeyOf("notes", "exports")), { set: "notes", entry: "exports" });
  for (const bad of ["briefs", "brief:notes", "brief:/x", "brief:notes/..", "brief:notes/.forge", "brief:../x", "brief:notes/a/b", "brief:notes/a\u0000b", 5, null]) assert.equal(parsePageKey(bad), null, String(bad));
});
