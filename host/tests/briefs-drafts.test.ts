// Le brouillon d'un brief (T-262.1) : stocké sous `.forge/drafts/`, hors de tout jeu. Règles 1 (frontière : un
// agent ne choisit ni identifiant ni chemin, un secret refuse), 3 (machine à états, révision, dépôt rejoué) et 4 (déposer
// ne se défait pas : jamais d'écrasement). Un dossier de briefs temporaire par test, l'horloge est donnée.
import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readPilotMarks } from "../../shared/src/ticket/brief-links.ts";
import {
  briefNameOf, createDraft, deleteDraft, depositDraft, DRAFTS_MAX, listDrafts, markDraft, readDraft, writeDraft,
} from "../src/services/briefs/drafts.ts";
import { listSets, listVersions } from "../src/services/briefs/receive.ts";
import { setLinksOnHost } from "../src/services/briefs/write.ts";

let root: string;
let store: string;
beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), "forge-drafts-")));
  store = join(root, "store");
  mkdirSync(store, { mode: 0o700 });
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

const at = (s: number) => new Date(Date.UTC(2026, 11, 30, 10, 0, s));
const input = { title: "Checkout v2", text: "# Checkout\n\nPay in one click.\n" };

test("the state machine: writing, asking, ready, back to writing on a write, then the ends", () => {
  const d = createDraft(store, input, at(0));
  assert.deepEqual([d.state, d.revision, d.createdAt], ["writing", 1, at(0).toISOString()]);
  assert.equal(markDraft(store, d.id, "asking", at(1)).state, "asking");
  const ready = markDraft(store, d.id, "ready", at(2));
  assert.deepEqual([ready.state, ready.revision, ready.updatedAt], ["ready", 1, at(2).toISOString()]);
  const again = writeDraft(store, d.id, { title: "Checkout v2", text: "# Checkout\n\nPay in two clicks.\n" }, at(3));
  assert.deepEqual([again.state, again.revision], ["writing", 2]);
  // Le même texte récrit sur un brouillon prêt le remet à writing sans monter la révision.
  markDraft(store, d.id, "ready", at(4));
  const same = writeDraft(store, d.id, { title: again.title, text: again.text }, at(5));
  assert.deepEqual([same.state, same.revision], ["writing", 2]);
  assert.equal(writeDraft(store, d.id, { title: "Checkout v3", text: again.text }, at(6)).revision, 3);
  // Les fins : plus de brouillon.
  assert.equal(deleteDraft(store, d.id), true);
  assert.equal(readDraft(store, d.id), null);
  assert.equal(deleteDraft(store, d.id), false);
});

test("the list says when each draft was last written and never drops one", () => {
  const a = createDraft(store, input, at(0));
  const b = createDraft(store, { ...input, title: "Other" }, at(9));
  assert.deepEqual(listDrafts(store).map((d) => d.id), [b.id, a.id]);
  assert.equal(listDrafts(store)[1]!.updatedAt, at(0).toISOString());
  assert.ok(!("text" in listDrafts(store)[0]!));
  // Un an plus tard, rien n'a été retiré.
  assert.equal(listDrafts(store).length, 2);
});

test("the host draws the identifier; a hostile identifier or title never leaves .forge/drafts", () => {
  const d = createDraft(store, { title: "../../../etc/passwd", text: "x" }, at(0));
  assert.match(d.id, /^[0-9a-f-]{36}$/);
  assert.equal(briefNameOf("../../../etc/passwd"), "etc-passwd.md");
  for (const id of ["../x", "..", ".", "a/b", `${d.id}/../..`, ""]) {
    assert.throws(() => readDraft(store, id), /draft identifier/);
    assert.throws(() => writeDraft(store, id, input, at(1)), /draft identifier/);
    assert.throws(() => deleteDraft(store, id), /draft identifier/);
  }
  assert.deepEqual(readdirSync(store).sort(), [".forge"]);
  assert.deepEqual(readdirSync(join(store, ".forge")), ["drafts"]);
  assert.deepEqual(readdirSync(join(store, ".forge", "drafts", d.id)).sort(), ["attachments", "draft.json"]);
  assert.deepEqual(readDraft(store, d.id)!.attachments, []);
});

test("a secret or an escape sequence refuses the write, naming the kind and never the value", () => {
  const token = `ghp_${"a1B2".repeat(10)}`;
  assert.throws(() => createDraft(store, { title: "t", text: `key ${token}` }, at(0)), (e: Error) => /GitHub token/.test(e.message) && !e.message.includes(token));
  assert.throws(() => createDraft(store, { title: "t", text: "hi \u001b[2J" }, at(0)), /control characters/);
  assert.throws(() => createDraft(store, { title: "a\nb", text: "x" }, at(0)), /one line/);
  assert.throws(() => createDraft(store, { title: `password: ${"x".repeat(12)}`, text: "x" }, at(0)), /secret/);
  assert.throws(() => createDraft(store, { title: "t", text: " " }, at(0)), /non-empty/);
  assert.throws(() => createDraft(store, { title: "t", text: "x".repeat(1_048_577) }, at(0)), /longer/);
  const d = createDraft(store, input, at(0));
  assert.throws(() => writeDraft(store, d.id, { title: "t", text: token }, at(1)), /secret/);
  assert.equal(readDraft(store, d.id)!.revision, 1);
  assert.equal(listDrafts(store).length, 1);
});

test("at most 50 drafts: the 51st is refused with a way out", () => {
  for (let i = 0; i < DRAFTS_MAX; i++) createDraft(store, { title: `d${i}`, text: "x" }, at(0));
  assert.throws(() => createDraft(store, input, at(1)), /deposit or delete a draft/);
  deleteDraft(store, listDrafts(store)[0]!.id);
  createDraft(store, input, at(2));
});

test("a draft is not a brief: no list, no version, no link counts it", () => {
  const d = createDraft(store, input, at(0));
  assert.deepEqual(listSets(store), []);
  assert.deepEqual(listVersions(store, "drafts"), {});
  assert.throws(() => listVersions(store, ".forge"), /not a brief set name/);
  assert.throws(() => setLinksOnHost(store, "T-1", [`.forge/drafts/${d.id}/draft.json`]), /not a file of the brief store/);
});

test("deposit: one brief at the root of the set, not marked as the Pilot's, with no option; the draft is gone", () => {
  const d = createDraft(store, input, at(0));
  const r = depositDraft(store, d.id, 1, "deposited");
  assert.deepEqual(r, { outcome: "deposited", set: "deposited", brief: "checkout-v2.md", version: 1, replayed: false, draftKept: false });
  assert.equal(readFileSync(join(store, "deposited", "checkout-v2.md"), "utf8"), input.text);
  assert.deepEqual(readPilotMarks(store, "deposited"), {});
  assert.equal(existsSync(join(store, ".forge", "options")), false);
  assert.equal(readDraft(store, d.id), null);
  assert.deepEqual(listSets(store).map((s) => [s.set, s.files, s.pilot]), [["deposited", 1, 0]]);
});

test("deposit of a revision that has moved is stale: nothing is written and the new version comes back", () => {
  const d = createDraft(store, input, at(0));
  writeDraft(store, d.id, { title: input.title, text: "changed" }, at(1));
  const r = depositDraft(store, d.id, 1, "deposited");
  assert.equal(r.outcome, "stale");
  assert.equal(r.outcome === "stale" && r.draft.text, "changed");
  assert.equal(r.outcome === "stale" && r.draft.revision, 2);
  assert.equal(existsSync(join(store, "deposited")), false);
  assert.ok(readDraft(store, d.id));
});

test("deposit replayed after a cut between the brief and the draft's removal duplicates nothing", () => {
  const d = createDraft(store, input, at(0));
  // La coupure : le brief est écrit à la même empreinte, le brouillon est encore là.
  mkdirSync(join(store, "deposited"));
  writeFileSync(join(store, "deposited", "checkout-v2.md"), input.text);
  const r = depositDraft(store, d.id, 1, "deposited");
  assert.deepEqual([r.outcome, r.outcome === "deposited" && r.replayed], ["deposited", true]);
  assert.equal(readDraft(store, d.id), null);
  assert.deepEqual(listVersions(store, "deposited")["checkout-v2.md"]?.version, 0);
});

test("a name already taken by another text refuses the deposit and overwrites nothing", () => {
  mkdirSync(join(store, "deposited"));
  writeFileSync(join(store, "deposited", "checkout-v2.md"), "the human's brief");
  const d = createDraft(store, input, at(0));
  assert.throws(() => depositDraft(store, d.id, 1, "deposited"), /already holds a brief named checkout-v2.md/);
  assert.equal(readFileSync(join(store, "deposited", "checkout-v2.md"), "utf8"), "the human's brief");
  assert.ok(readDraft(store, d.id));
});

test("the deposit names the brief from the title only, and a bad set or a title with no letter is refused", () => {
  assert.equal(briefNameOf("  Été: Plan B / checkout!  "), "ete-plan-b-checkout.md");
  assert.ok(briefNameOf("x".repeat(500)).length <= 63);
  assert.throws(() => briefNameOf("!!!"), /no letter or digit/);
  const d = createDraft(store, input, at(0));
  for (const set of [".forge", "../x", "A b", ""]) assert.throws(() => depositDraft(store, d.id, 1, set), /set name/);
});

test("a deposit refuses a draft whose text a newer rule would refuse (checks apply at the deposit too)", () => {
  const d = createDraft(store, input, at(0));
  const file = join(store, ".forge", "drafts", d.id, "draft.json");
  const v = JSON.parse(readFileSync(file, "utf8"));
  writeFileSync(file, JSON.stringify({ ...v, text: `token ghp_${"a1B2".repeat(10)}` }));
  assert.throws(() => depositDraft(store, d.id, 1, "deposited"), /secret/);
  assert.equal(existsSync(join(store, "deposited")), false);
});
