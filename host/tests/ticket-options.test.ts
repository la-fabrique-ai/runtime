// Les options d'un ticket et d'un brief, côté hôte et protocole (T-133). Règle 2 : le verbe, sa capacité, les champs des
// lectures, ce que `briefs-push` accepte ; règle 1 : le nom réservé n'est jamais donné par le poste.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { declaredCapabilities } from "../src/workstation-api/capabilities.ts";
import { parsePushOptions, writeBriefOptions } from "../src/services/briefs/options.ts";
import { briefOptionsPath, optionsOfBriefs, readSetOptions } from "../../shared/src/ticket/brief-options.ts";
import { requestSchema } from "../../shared/src/workstation-api/envelope.ts";
import { VERBS } from "../../shared/src/workstation-api/verbs.ts";
import { AUTO_APPROVER, AUTO_APPROVAL_NOTICE, approvalLine, approvalOf } from "../../shared/src/ticket/approval.ts";
import { preparationReading } from "../../shared/src/ticket/preparation.ts";
import type { Preparation, Revision } from "../../shared/src/ticket/model.ts";
import { parseRevision, parseTicket } from "../../shared/src/ticket/model.ts";

test("the options verb takes a ticket, one of the three options and a boolean; the host announces its capability, and the pushes theirs", async () => {
  const p = VERBS["ticket.option"].params;
  assert.equal(p.safeParse({ id: "T-1", option: "approve-spec", on: true }).success, true);
  assert.equal(p.safeParse({ id: "T-1", option: "approve-everything", on: true }).success, false);
  assert.equal(p.safeParse({ id: "T-1", option: "launch" }).success, false);
  assert.equal(p.safeParse({ id: "T-1", option: "launch", on: true, by: "x" }).success, false);
  const caps = await declaredCapabilities();
  assert.ok(caps.includes("ticket.options") && caps.includes("briefs.options"));
});

test("the poste cannot give the reserved name of the automatic approval", () => {
  assert.equal(requestSchema.safeParse({ v: 1, verb: "ticket.approve", params: {}, by: AUTO_APPROVER }).success, false);
  assert.equal(requestSchema.safeParse({ v: 1, verb: "ticket.approve", params: {}, by: "alice" }).success, true);
});

test("a push takes its options as a parameter: a known list, each once, a name for the sender that is not the reserved one", () => {
  assert.deepEqual(parsePushOptions('{"by":"human","options":["approve-spec","launch"]}'), { by: "human", options: ["approve-spec", "launch"] });
  for (const bad of ["{", '{"by":"h","options":["nothing"]}', '{"by":"h","options":["launch","launch"]}', '{"by":"h"}', '{"options":[]}',
    `{"by":"${AUTO_APPROVER}","options":["launch"]}`, '{"by":"h","options":[],"extra":1}']) {
    assert.throws(() => parsePushOptions(bad), /./, bad);
  }
});

test("a push gives exactly the options of the briefs it sends: the others keep theirs, a push without options clears them", () => {
  const store = mkdtempSync(join(tmpdir(), "forge-push-options-"));
  mkdirSync(join(store, "shop"), { recursive: true });
  for (const n of ["a.md", "b"]) writeFileSync(join(store, "shop", n), n);
  writeBriefOptions(store, "shop", ["a.md"], null);
  assert.equal(existsSync(briefOptionsPath(store, "shop")), false, "nothing to say, nothing written");
  writeBriefOptions(store, "shop", ["a.md", "b"], { by: "alice", options: ["launch"] }, () => "2026-12-23T08:00:00.000Z");
  writeBriefOptions(store, "shop", ["b"], { by: "bob", options: ["approve-plan"] }, () => "2026-12-23T09:00:00.000Z");
  const kept = Object.fromEntries(Object.entries(readSetOptions(store, "shop")).map(([k, { hash, ...rest }]) => [k, (assert.match(hash!, /^[0-9a-f]{64}$/), rest)]));
  assert.deepEqual(kept, {
    "a.md": { launch: { by: "alice", at: "2026-12-23T08:00:00.000Z" } },
    b: { "approve-plan": { by: "bob", at: "2026-12-23T09:00:00.000Z" } },
  });
  writeBriefOptions(store, "shop", ["a.md"], { by: "alice", options: [] });
  assert.deepEqual(Object.keys(readSetOptions(store, "shop")), ["b"]);
  assert.equal(readFileSync(briefOptionsPath(store, "shop"), "utf8").endsWith("\n"), true);
});

test("a damaged options file ticks nothing", () => {
  const store = mkdtempSync(join(tmpdir(), "forge-push-options-"));
  mkdirSync(join(store, "shop"), { recursive: true });
  writeFileSync(join(store, "shop", "a.md"), "a");
  writeBriefOptions(store, "shop", ["a.md"], { by: "alice", options: ["launch"] });
  const path = briefOptionsPath(store, "shop");
  for (const text of ["{", "[]", '{"a.md":{"launch":{"by":"x"}}}', '{"a.md":{"teleport":{"by":"x","at":"2026-12-23T08:00:00.000Z"}}}']) {
    writeFileSync(path, text);
    assert.deepEqual(optionsOfBriefs(store, ["shop/a.md"]), {}, text);
  }
});

// ---- ce que les lectures rendent

const rev = (file: "spec" | "split", over: Partial<Revision>): Revision => parseRevision({
  ticket: "T-1", file, revision: 1, text: file === "spec" ? "s" : null, items: file === "split" ? [{ repository: "web", title: "t", text: "x", covers: [] }] : null,
  note: "n", at: "2026-12-23T08:00:00.000Z", approvedAt: null, approvedBy: null, ...over,
});
const prep: Preparation = { ticket: "T-1", phase: "split-review", at: "2026-12-23T08:00:00.000Z", openedBy: null, interviewEndedAt: null, pilotReadAt: null, pilotWroteAt: null };

test("a version reads how it was approved: a gesture says who and when, an option says the reserved name, who ticked it, and that nobody read it", () => {
  const byHand = rev("spec", { approvedAt: "2026-12-23T09:00:00.000Z", approvedBy: "alice" });
  const byOption = rev("split", { approvedAt: "2026-12-23T10:00:00.000Z", approvedBy: AUTO_APPROVER, optionBy: "bob" });
  assert.deepEqual(approvalOf(byHand), { kind: "gesture", by: "alice", at: "2026-12-23T09:00:00.000Z" });
  assert.deepEqual(approvalOf(byOption), { kind: "automatic", by: AUTO_APPROVER, at: "2026-12-23T10:00:00.000Z", optionBy: "bob" });
  assert.equal(approvalOf(rev("spec", {})), null);
  const r = preparationReading(prep, [], [byHand, byOption], []);
  assert.equal(r.spec.revisions[0]!.approval?.kind, "gesture");
  assert.equal(r.spec.revisions[0]!.notice, undefined);
  assert.equal(r.split.revisions[0]!.approval?.kind, "automatic");
  assert.equal(r.split.revisions[0]!.notice, AUTO_APPROVAL_NOTICE);
  assert.match(approvalLine("split", 1, byOption)!, /no person read it.*option ticked by bob/);
});

test("a ticket and a version from a manager that does not know the options read as before", () => {
  const t = parseTicket({ id: "T-1", title: "t", description: "d", status: "todo", priority: 0, repositories: [{ name: "web", base: "main" }], updatedAt: "2026-12-23T08:00:00.000Z", gesture: null, createdBy: null });
  assert.equal(t.options, undefined);
  assert.equal("optionBy" in rev("spec", { approvedAt: "2026-12-23T09:00:00.000Z", approvedBy: "alice" }), false);
  assert.throws(() => parseTicket({ ...t, options: { teleport: { by: "x", at: "2026-12-23T08:00:00.000Z" } } }), /unknown option/);
});
