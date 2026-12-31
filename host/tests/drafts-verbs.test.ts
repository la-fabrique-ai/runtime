// T-262.3 : les verbes de l'humain sur un brouillon de brief. Règle 1 (aucune voie d'un agent n'atteint ces verbes ; un nom hostile ne sort pas
// de `.forge/drafts/` ni du jeu), règle 2 (les verbes, leurs refus, la capacité, un hôte ancien), règle 3 (stale, nom pris, rejeu),
// règle 4 (la suppression en deux temps : un non ne change rien). Un dossier de briefs jetable par test, l'horloge donnée. Aucun mot.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { VERBS } from "../../shared/src/workstation-api/verbs.ts";
import { helloResult } from "../../shared/src/workstation-api/results.ts";
import type { ProjectConfig } from "../../shared/src/config/project-config.ts";
import { declaredCapabilities } from "../src/workstation-api/capabilities.ts";
import { HANDLERS, helloData } from "../src/workstation-api/handlers.ts";
import { clock } from "../src/workstation-api/drafts.ts";
import { createDraft, listDrafts, readDraft, writeDraft } from "../src/services/briefs/drafts.ts";
import { loadConfig } from "../src/services/config/config.ts";
import { configPath } from "../src/services/config/paths.ts";
import { home, inControl, project, useHome } from "../../tests/lib/control-fixture.ts";

useHome();

const NOW = new Date("2026-12-30T10:00:00Z");
clock.now = () => new Date(NOW.getTime() + 90_000);
const store = () => join(home, ".local", "share", "agent-forge", "briefs");
const cfg = (): ProjectConfig => loadConfig(configPath()).project!;
const code = (e: unknown) => (e as { code?: string }).code;
const run = (verb: keyof typeof VERBS, params: unknown) => {
  const f = project(inControl());
  return (HANDLERS[verb] as (...a: unknown[]) => Promise<Record<string, any>>)(f.ctx, cfg(), VERBS[verb].params.parse(params), null, Date.now() + 30_000);
};
const mk = (title = "A brief", text = "# One\n") => { cfg(); return createDraft(store(), { title, text }, NOW); };
const setsOf = () => readdirSync(store()).filter((n) => n !== ".forge" && !n.startsWith("."));

test("the capability and the four verbs: declared, in the table, a host without them is an old host", async () => {
  assert.ok((await declaredCapabilities()).includes("briefs.drafts"));
  const verbs = ["drafts.list", "drafts.read", "drafts.deposit", "drafts.delete"] as const;
  assert.deepEqual(verbs.map((v) => VERBS[v].kind), ["read", "read", "write", "write"]);
  for (const v of verbs) assert.ok(HANDLERS[v], v);
  // hello announces both; an older hello (no verbs, no capabilities) still parses and offers nothing.
  const hello = await helloData(null);
  assert.ok(hello.capabilities.includes("briefs.drafts") && verbs.every((v) => hello.verbs.includes(v)));
  const old = helloResult.parse({ protocol: 1, commit: null, verbs: ["hello"] });
  assert.equal(old.capabilities, undefined);
  assert.equal(old.verbs.includes("drafts.list"), false);
});

test("an identifier that is not one the host drew, or a set name that leaves the store, is refused by the schema", () => {
  for (const bad of ["../x", "a/b", ".forge", "", "not-a-uuid", "00000000-0000-0000-0000-00000000000g"]) {
    assert.equal(VERBS["drafts.read"].params.safeParse({ id: bad }).success, false, bad);
    assert.equal(VERBS["drafts.delete"].params.safeParse({ id: bad }).success, false, bad);
  }
  const id = "00000000-0000-4000-8000-000000000000";
  assert.equal(VERBS["drafts.deposit"].params.safeParse({ id, revision: 1, set: "../x" }).success, false);
  assert.equal(VERBS["drafts.deposit"].params.safeParse({ id, revision: 0 }).success, false);
  assert.equal(VERBS["drafts.deposit"].params.safeParse({ id, revision: 1, extra: 1 }).success, false);
});

test("drafts.list and drafts.read: the summary without the text, the text with the revision, and how long since the last write", async () => {
  const a = mk("First", "# A\n");
  const listed = await run("drafts.list", {});
  assert.deepEqual(listed.drafts.map((d: any) => [d.id, d.title, d.state, d.revision, d.idleSeconds, d.attachments]), [[a.id, "First", "writing", 1, 90, 0]]);
  assert.equal("text" in listed.drafts[0], false);
  const read = await run("drafts.read", { id: a.id });
  assert.deepEqual([read.draft.text, read.draft.revision, read.draft.attachments, read.draft.idleSeconds], ["# A\n", 1, [], 90]);
  await assert.rejects(run("drafts.read", { id: "00000000-0000-4000-8000-000000000000" }), (e) => code(e) === "not-found");
});

test("drafts.deposit: the brief is an ordinary entry of the set, the draft goes, a replay duplicates nothing", async () => {
  const d = mk("My Brief", "# Body\n");
  const r = await run("drafts.deposit", { id: d.id, revision: 1 });
  assert.deepEqual([r.outcome, r.set, r.brief, r.replayed, r.draftKept], ["deposited", "briefs", "my-brief.md", false, false]);
  assert.equal(readFileSync(join(store(), "briefs", "my-brief.md"), "utf8"), "# Body\n");
  assert.equal(readDraft(store(), d.id), null);
  // Not a Pilot brief: no mark. No option either.
  assert.equal(existsSync(join(store(), ".forge", "pilot", "briefs.json")), false);
  assert.equal(existsSync(join(store(), ".forge", "options")), false);
  // After a cut between the brief and the disappearance of the draft: the draft is back, the replay writes nothing new.
  const back = mk("My Brief", "# Body\n");
  const again = await run("drafts.deposit", { id: back.id, revision: 1 });
  assert.deepEqual([again.outcome, again.replayed], ["deposited", true]);
  assert.deepEqual(readdirSync(join(store(), "briefs")), ["my-brief.md"]);
});

test("drafts.deposit: a revision that moved is stale, nothing is written, the new version comes back", async () => {
  const d = mk();
  writeDraft(store(), d.id, { title: "A brief", text: "# Two\n" }, NOW);
  const r = await run("drafts.deposit", { id: d.id, revision: 1, set: "notes" });
  assert.deepEqual([r.outcome, r.draft.revision, r.draft.text], ["stale", 2, "# Two\n"]);
  assert.deepEqual(setsOf(), []);
  assert.notEqual(readDraft(store(), d.id), null);
});

test("drafts.deposit: a name already taken by another text is refused, never overwritten", async () => {
  mkdirSync(join(store(), "briefs"), { recursive: true });
  writeFileSync(join(store(), "briefs", "a-brief.md"), "# Mine, the human's\n");
  const d = mk();
  await assert.rejects(run("drafts.deposit", { id: d.id, revision: 1 }), (e) => code(e) === "refused" && /already holds/.test((e as Error).message));
  assert.equal(readFileSync(join(store(), "briefs", "a-brief.md"), "utf8"), "# Mine, the human's\n");
  assert.notEqual(readDraft(store(), d.id), null);
});

test("drafts.deposit: a title that tries to leave the set names the brief from letters only, and an unknown draft is not-found", async () => {
  const d = mk("../../etc/passwd", "# x\n");
  const r = await run("drafts.deposit", { id: d.id, revision: 1 });
  assert.equal(r.brief, "etc-passwd.md");
  assert.deepEqual(readdirSync(join(store(), "briefs")), ["etc-passwd.md"]);
  await assert.rejects(run("drafts.deposit", { id: "00000000-0000-4000-8000-000000000000", revision: 1 }), (e) => code(e) === "not-found");
});

test("drafts.delete: the first step reads and changes nothing, the second writes, a replay sends once", async () => {
  const d = mk("Doomed");
  const first = await run("drafts.delete", { id: d.id });
  assert.deepEqual([first.confirmed, first.already, first.draft.title], [false, false, "Doomed"]);
  assert.notEqual(readDraft(store(), d.id), null);
  const second = await run("drafts.delete", { id: d.id, confirm: true });
  assert.deepEqual([second.confirmed, second.already], [true, false]);
  assert.equal(readDraft(store(), d.id), null);
  const replay = await run("drafts.delete", { id: d.id, confirm: true });
  assert.deepEqual([replay.confirmed, replay.already], [true, true]);
  await assert.rejects(run("drafts.delete", { id: d.id }), (e) => code(e) === "not-found");
  assert.deepEqual(listDrafts(store()), []);
});

test("a damaged draft is read by the first step without failing and can still be deleted", async () => {
  const d = mk();
  writeFileSync(join(store(), ".forge", "drafts", d.id, "draft.json"), "{");
  const first = await run("drafts.delete", { id: d.id });
  assert.deepEqual([first.confirmed, first.draft], [false, null]);
  assert.equal((await run("drafts.delete", { id: d.id, confirm: true })).already, false);
});
