// Les briefs par le protocole (T-160), côté hôte : le retrait, l'accusé de réception et la lecture des numéros. Règle 1 (ce que
// le poste ne doit pas pouvoir : un nom qui sort du dossier, un contenu hors borne, le jeu du Studio, un jeu dont vient un ticket
// en cours), règle 2 (la forme des verbes, leurs codes, la capacité), règle 5 (un cas nominal et un échec par verbe). Aucun mot.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { join } from "node:path";
import { VERBS } from "../../shared/src/workstation-api/verbs.ts";
import { BRIEF_BOUNDS } from "../../shared/src/workstation-api/briefs-archive.ts";
import { readLinks, readPilotMarks, writeLinks, writePilotMarks } from "../../shared/src/ticket/brief-links.ts";
import { declaredCapabilities } from "../src/workstation-api/capabilities.ts";
import { HANDLERS } from "../src/workstation-api/handlers.ts";
import { loadConfig } from "../src/services/config/config.ts";
import { configPath } from "../src/services/config/paths.ts";
import { readVersions } from "../src/services/briefs/versions.ts";
import { home, inControl, project, useHome } from "../../tests/lib/control-fixture.ts";
import type { ExecRule } from "../../tests/lib/fake-context.ts";
import type { ProjectConfig } from "../../shared/src/config/project-config.ts";

useHome();

const store = () => join(home, ".local", "share", "agent-forge", "briefs");
const put = (set: string, path: string, text = "x") => {
  mkdirSync(join(store(), set, path, ".."), { recursive: true });
  writeFileSync(join(store(), set, path), text);
};
const cfg = (): ProjectConfig => loadConfig(configPath()).project!;
const sha = (t: string) => createHash("sha256").update(t).digest("hex");
const TICKET = (id: string, status: string) => ({ id, title: "t", status, priority: 1, waiting: 0, held: false, lastQa: null, prs: [], subtasks: { ready: 0, inDev: 0, done: 0, cancelled: 0 } });
const tickets = (...t: ReturnType<typeof TICKET>[]): ExecRule => ({ match: "--json --full", stdout: JSON.stringify({ tickets: t, problems: [] }) });
const remove = (params: Record<string, unknown>, rules: ExecRule[] = [], p: ProjectConfig = cfg()) => {
  const f = project(inControl(), rules);
  return HANDLERS["briefs.remove"]!(f.ctx, p, VERBS["briefs.remove"].params.parse(params), null, Date.now() + 30_000);
};
const code = (e: unknown) => (e as { code?: string }).code;

test("the capability is declared, and the verbs are in the table with the codes the commands refuse with", async () => {
  assert.ok((await declaredCapabilities()).includes("briefs.protocol"));
  for (const v of ["briefs.remove", "briefs.sent", "briefs.versions"] as const) assert.ok(HANDLERS[v], v);
  assert.deepEqual(["briefs.remove", "briefs.sent", "briefs.versions"].map((v) => VERBS[v as "briefs.remove"].kind), ["write", "write", "read"]);
  assert.ok(VERBS["briefs.remove"].errors.includes("refused") && VERBS["briefs.remove"].errors.includes("not-found"));
});

test("a set name or a brief that leaves the folder is refused by the schema, before the host looks at it", () => {
  const ok = VERBS["briefs.remove"].params;
  assert.equal(ok.safeParse({ set: "shop" }).success, true);
  assert.equal(ok.safeParse({ set: "shop", brief: "story.md" }).success, true);
  assert.equal(ok.safeParse({ set: "shop", brief: "d" }).success, true);
  for (const bad of [{ set: "../x" }, { set: "Shop" }, { set: "shop/a" }, { set: "" }, { set: "shop", brief: ".." }, { set: "shop", brief: "../a.md" }, { set: "shop", brief: "d/x.md" },
    { set: "shop", brief: "/etc" }, { set: "shop", brief: ".forge" }, { set: "shop", brief: "" }, { set: "shop", extra: 1 }, {}]) {
    assert.equal(ok.safeParse(bad).success, false, JSON.stringify(bad));
  }
  assert.equal(VERBS["briefs.versions"].params.safeParse({ set: "../x" }).success, false);
  assert.equal(VERBS["briefs.sent"].params.safeParse({ set: "../x", files: [] }).success, false);
});

test("briefs.remove: the host checks the names again, whatever the schema let through", async () => {
  put("shop", "a.md");
  const p = project(inControl());
  const raw = (params: unknown) => HANDLERS["briefs.remove"]!(p.ctx, cfg(), params as never, null, Date.now() + 30_000);
  for (const bad of [{ set: "../shop", brief: undefined }, { set: "shop", brief: "d/x.md" }, { set: "shop", brief: "../a.md" }, { set: "shop", brief: ".forge/versions" }]) {
    await assert.rejects(raw(bad), (e) => code(e) === "usage", JSON.stringify(bad));
  }
  assert.ok(existsSync(join(store(), "shop", "a.md")));
});

test("briefs.remove: a set goes with its Pilot marks, a finished ticket keeps its links; a missing set or brief is not-found", async () => {
  put("other", "story.md");
  writePilotMarks(store(), "other", { "note.md": "h" });
  writeLinks(store(), "T-5", [{ path: "other/story.md", hash: null }]);
  const r = await remove({ set: "other" }, [tickets(TICKET("T-3", "dev"))]);
  assert.deepEqual(r, { set: "other", removed: true, tickets: ["T-5"] });
  assert.ok(!existsSync(join(store(), "other")));
  assert.deepEqual(readPilotMarks(store(), "other"), {});
  assert.deepEqual(readLinks(store(), "T-5"), [{ path: "other/story.md", hash: null }]);
  await assert.rejects(remove({ set: "other" }), (e) => code(e) === "not-found");
  put("shop", "a.md");
  await assert.rejects(remove({ set: "shop", brief: "nope.md" }), (e) => code(e) === "not-found");
});

test("briefs.remove: one brief goes, its number rises, its Pilot marks go with it", async () => {
  put("shop", "d/x.md");
  put("shop", "a.md");
  writePilotMarks(store(), "shop", { "d/x.md": "h", "a.md": "h2" });
  const r = await remove({ set: "shop", brief: "d" });
  assert.deepEqual(r, { set: "shop", brief: "d", removed: true, tickets: [] });
  assert.ok(!existsSync(join(store(), "shop", "d")) && existsSync(join(store(), "shop", "a.md")));
  assert.deepEqual(readPilotMarks(store(), "shop"), { "a.md": "h2" });
  assert.equal(readVersions(store(), "shop").d, 1);
});

test("briefs.remove: the Studio's set, a set a ticket under way comes from, and a set whose tickets cannot be read are refused, nothing removed", async () => {
  put("studio-specs", "a.md");
  put("shop", "story.md");
  writeLinks(store(), "T-3", [{ path: "shop/story.md", hash: null }]);
  const p = cfg();
  await assert.rejects(remove({ set: "studio-specs" }, [], { ...p, briefs: { ...p.briefs, studio: { folder: "", set: "studio-specs" } } }), (e) => code(e) === "refused");
  await assert.rejects(remove({ set: "shop" }, [tickets(TICKET("T-3", "dev"))]), (e) => code(e) === "refused" && /T-3/.test((e as Error).message));
  await assert.rejects(remove({ set: "shop", brief: "story.md" }, [tickets(TICKET("T-3", "qa"))]), (e) => code(e) === "refused");
  // The control is stopped: the tickets cannot be read.
  await assert.rejects(remove({ set: "shop" }), (e) => code(e) === "refused");
  for (const f of [["studio-specs", "a.md"], ["shop", "story.md"]]) assert.ok(existsSync(join(store(), f[0]!, f[1]!)), f.join("/"));
});

test("briefs.list offers the removal on every set but the Studio's", async () => {
  put("shop", "a.md");
  put("studio-specs", "a.md");
  const p = cfg();
  const { readBriefSets } = await import("../src/workstation-api/reads.ts");
  const sets = readBriefSets({ ...p, briefs: { ...p.briefs, studio: { folder: "", set: "studio-specs" } } }).sets;
  assert.deepEqual(sets.map((s) => [s.set, s.actions]), [["shop", [{ verb: "briefs.remove", params: { set: "shop" } }]], ["studio-specs", []]]);
});

test("briefs.sent: the Pilot's marks that match what the machine wrote are cleared, the others stay; a missing set is not-found", async () => {
  put("shop", "a.md", "A");
  put("shop", "b.md", "B");
  writePilotMarks(store(), "shop", { "a.md": sha("A"), "b.md": sha("old") });
  const params = VERBS["briefs.sent"].params.parse({ set: "shop", files: [{ path: "a.md", hash: sha("A") }, { path: "b.md", hash: sha("B") }] });
  const r = HANDLERS["briefs.sent"]!(project(inControl()).ctx, cfg(), params, null, Date.now() + 30_000);
  assert.deepEqual(await r, { set: "shop", files: 2 });
  assert.deepEqual(readPilotMarks(store(), "shop"), { "b.md": sha("old") });
  await assert.rejects(Promise.resolve().then(() => HANDLERS["briefs.sent"]!(project(inControl()).ctx, cfg(), { set: "ghost", files: [] }, null, Date.now() + 30_000)), (e) => code(e) === "not-found");
});

test("briefs.sent: a path that leaves the set, a hash that is not one, an unknown field and too many lines are refused", () => {
  const ok = VERBS["briefs.sent"].params;
  const line = { path: "a.md", hash: sha("A") };
  assert.equal(ok.safeParse({ set: "shop", files: [line] }).success, true);
  for (const bad of [{ path: "../a.md", hash: sha("A") }, { path: "/a.md", hash: sha("A") }, { path: ".forge/x", hash: sha("A") }, { path: "a.md", hash: "zz" }, { path: "a.md", hash: sha("A"), x: 1 },
    { path: "a".repeat(BRIEF_BOUNDS.pathBytes + 1), hash: sha("A") }]) {
    assert.equal(ok.safeParse({ set: "shop", files: [bad] }).success, false, JSON.stringify(bad));
  }
  assert.equal(ok.safeParse({ set: "shop", files: Array.from({ length: BRIEF_BOUNDS.files }, () => line) }).success, true);
  assert.equal(ok.safeParse({ set: "shop", files: Array.from({ length: BRIEF_BOUNDS.files + 1 }, () => line) }).success, false);
});

test("briefs.versions: the number and hashes of each brief; a set that is not there has none", async () => {
  put("shop", "a.md", "A");
  put("shop", "d/x.md", "X");
  const { ctx } = project(inControl());
  const got = JSON.parse(JSON.stringify(await HANDLERS["briefs.versions"]!(ctx, cfg(), { set: "shop" }, null, Date.now() + 30_000)));
  assert.equal(VERBS["briefs.versions"].result.safeParse(got).success, true);
  assert.deepEqual(got, { entries: { "a.md": { version: 0, files: { "a.md": sha("A") } }, d: { version: 0, files: { "d/x.md": sha("X") } } } });
  assert.deepEqual(await HANDLERS["briefs.versions"]!(ctx, cfg(), { set: "ghost" }, null, Date.now() + 30_000), { entries: {} });
});
