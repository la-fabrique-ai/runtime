// T-181.1 : les captures qu'une QA dépose, gardées par l'hôte hors de git. Règle 1 (une frontière de sécurité : ce qu'un agent hostile ne
// doit pas pouvoir faire de l'hôte par une image ou une légende, une voie par cas), règle 3 (la machine à états : un tour remplace
// l'autre, un ticket fini est effacé après son délai) et règle 2 (le verdict ne dépend d'aucune image).
import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { commitCaptures, inspectImage, readCaptureImage, readCaptures, storeCapture, sweepCaptures } from "../host/src/container-api/captures.ts";
import { CAPTURE_CALLS_MAX } from "../host/src/container-api/captures.ts";
import { CAPTURES_MAX, CAPTURE_BYTES_MAX } from "../shared/src/container-api/qa-captures.ts";
import { FakeIncus } from "./lib/fake-incus.ts";
import { fakeContext } from "./lib/fake-context.ts";
import { parseConfig } from "../host/src/services/config/config.ts";
import { Journal } from "../host/src/container-api/journal.ts";
import { handleMission, MISSION_KEY, parseMissionRequest } from "../host/src/container-api/missions.ts";
import { CONTROL, executorName, projectMembers } from "../host/src/services/project/project.ts";

// Un PNG réduit à son en-tête (signature, bloc IHDR) : tout ce que l'hôte lit.
function png(width = 1440, height = 900, extra = 0): Buffer {
  const head = Buffer.alloc(33);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(head);
  head.writeUInt32BE(13, 8);
  head.write("IHDR", 12, "latin1");
  head.writeUInt32BE(width, 16);
  head.writeUInt32BE(height, 20);
  return Buffer.concat([head, Buffer.alloc(extra)]);
}
// Un JPEG réduit à SOI, un bloc APP0, puis SOF0 (hauteur, largeur).
function jpeg(width: number, height: number): Buffer {
  const sof = Buffer.from([0xff, 0xc0, 0x00, 0x11, 0x08, height >> 8, height & 255, width >> 8, width & 255, 0x03, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
  return Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x04, 0x4a, 0x46]), sof]);
}
const b64 = (b: Buffer) => b.toString("base64");

let root: string;
beforeEach(() => { root = mkdtempSync(join(tmpdir(), "forge-captures-")); });
afterEach(() => { rmSync(root, { recursive: true, force: true }); });
const send = (data: Buffer | string, label = "shot.png", fresh = false) => storeCapture(root, "T-1", { data: typeof data === "string" ? data : b64(data), label, fresh });

test("an image is judged by its content: text named .png is refused, a PNG named .txt is kept", () => {
  const text = send(Buffer.from("not an image at all, only a name that says png"), "evil.png");
  assert.equal(text.ok, false);
  assert.match((text as { reason: string }).reason, /not a PNG or JPEG/);
  assert.equal(send(Buffer.from("MZ\x90\x00 an executable"), "tool.jpg").ok, false);
  assert.equal(send(png(), "notes.txt").ok, true);
  assert.equal(send(jpeg(800, 600), "photo.bin").ok, true);
  assert.deepEqual(inspectImage(jpeg(800, 600)), { format: "jpeg", width: 800, height: 600 });
});

test("too heavy, too large, and too many are refused by the host", () => {
  assert.match((send(png(10, 10, CAPTURE_BYTES_MAX)) as { reason: string }).reason, /heavier than/);
  // Without being decoded: a base64 text far past the bound is judged by its length.
  assert.match((send("A".repeat(CAPTURE_BYTES_MAX * 2)) as { reason: string }).reason, /heavier than/);
  assert.match((send(png(5000, 10)) as { reason: string }).reason, /larger than 4096 px/);
  assert.match((send(jpeg(10, 9000)) as { reason: string }).reason, /larger than 4096 px/);
  assert.equal(send(png(0, 10)).ok, false);
  for (let i = 0; i < CAPTURES_MAX; i++) assert.equal(send(png(), `s${i}.png`, i === 0).ok, true, `image ${i}`);
  assert.match((send(png()) as { reason: string }).reason, /more than 12 images/);
});

test("the ticket weighs at most 8 MiB of images in a round", () => {
  const big = png(100, 100, CAPTURE_BYTES_MAX - 100);
  for (let i = 0; i < 8; i++) assert.equal(send(big, "x.png", i === 0).ok, true, `image ${i}`);
  assert.match((send(big) as { reason: string }).reason, /weigh more than/);
});

test("the kept name is the host's, never the agent's: no path in a label is followed or kept", () => {
  const out = send(png(), "../../../etc/cron.d/evil.png");
  assert.equal(out.ok, true);
  const id = (out as { id: string }).id;
  assert.match(id, /^[0-9a-f]{24}$/);
  assert.deepEqual(readdirSync(join(root, "T-1", "pending")), [`${id}.png`]);
  assert.deepEqual(readdirSync(root), ["T-1"]);
  commitCaptures(root, "T-1", { items: [{ id, caption: "home", subtask: "T-1.1" }] }, new Date());
  assert.deepEqual(readdirSync(join(root, "T-1", "current")).sort(), [`${id}.png`, "index.json"]);
  // Reading goes by the id the host drew, never by a path: an id that is a path finds nothing.
  assert.equal(readCaptureImage(root, "T-1", id)?.format, "png");
  for (const bad of ["../index.json", `${id}/../${id}`, "index", ""]) assert.equal(readCaptureImage(root, "T-1", bad), null, bad);
  assert.throws(() => storeCapture(root, "../T-1", { data: b64(png()), label: "x", fresh: false }), /ticket id/);
});

test("a caption is cleaned: no link, no image, no mention, no reference, no code, bounded", () => {
  const a = send(png(), "a.png", true) as { id: string };
  const caption = "[click here](http://evil.example) ![x](http://evil/p.png) <a href=x>@maintainer</a> `rm -rf` www.evil.example #12 https://evil.example/x " + "z".repeat(300);
  const rec = commitCaptures(root, "T-1", { items: [{ id: a.id, caption, subtask: "T-1.1" }] }, new Date());
  const cleaned = rec.captures[0]!.caption;
  assert.doesNotMatch(cleaned, /[[\]()<>!@#`*_:|\\&~]/);
  assert.doesNotMatch(cleaned, /www\./i);
  assert.ok([...cleaned].length <= 120, String(cleaned.length));
  assert.match(cleaned, /click here/);
  // A caption that would open a list or a heading in a renderer starts with a letter.
  const lead = send(png(), "l.png", true) as { id: string };
  assert.match(commitCaptures(root, "T-1", { items: [{ id: lead.id, caption: "- 1. === item", subtask: null }] }, new Date()).captures[0]!.caption, /^item$/);
  // A label is cleaned the same way, and a sub-task of another ticket is not kept.
  const b = send(png(), "[x](http://evil)@y.png", true) as { id: string };
  const refused = send("AAAA", "[x](http://evil)@y.png", false) as { ok: false };
  assert.equal(refused.ok, false);
  const rec2 = commitCaptures(root, "T-1", { items: [{ id: b.id, caption: "ok", subtask: "T-2.1" }] }, new Date());
  assert.equal(rec2.captures[0]!.subtask, null);
  for (const r of rec2.refused) assert.doesNotMatch(r.label, /[[\]()<>@:]/);
});

test("a new round replaces the images of the one before, and a round without any says why", () => {
  const a = send(png(), "a.png", true) as { id: string };
  const first = commitCaptures(root, "T-1", { items: [{ id: a.id, caption: "one", subtask: null }] }, new Date("2026-12-26T10:00:00Z"));
  assert.deepEqual([first.round, first.captures.length, first.none], [1, 1, null]);
  const b = send(png(800, 600), "b.png", true) as { id: string };
  const second = commitCaptures(root, "T-1", { items: [{ id: b.id, caption: "two", subtask: null }] }, new Date("2026-12-26T11:00:00Z"));
  assert.deepEqual([second.round, second.captures.map((c) => c.id)], [2, [b.id]]);
  assert.equal(readCaptureImage(root, "T-1", a.id), null);
  assert.deepEqual(readdirSync(join(root, "T-1")).sort(), ["current"]);
  // No captures, nothing said: the folder says so (never a silence); a given reason is kept, from the closed list only.
  assert.deepEqual(commitCaptures(root, "T-1", undefined, new Date()).none, { reason: "not-given", note: "" });
  const none = commitCaptures(root, "T-1", { items: [], none: { reason: "no-interface", note: "the change has no screen [x](http://evil)" } }, new Date());
  assert.deepEqual(none.none, { reason: "no-interface", note: "the change has no screen x http //evil" });
  assert.equal(commitCaptures(root, "T-1", { none: { reason: "because I say so" } }, new Date()).none?.reason, "not-given");
  assert.equal(readCaptures(root, "T-1")?.round, 5);
});

test("an image listed but never received, and one the agent never lists, never enter the folder", () => {
  const sent = send(png(), "kept.png", true) as { id: string };
  send(png(), "unlisted.png");
  const rec = commitCaptures(root, "T-1", { items: [{ id: sent.id, caption: "a", subtask: null }, { id: "f".repeat(24), caption: "ghost", subtask: null }, { id: "../../x", caption: "path", subtask: null }] }, new Date());
  assert.equal(rec.captures.length, 1);
  assert.equal(rec.refused.filter((r) => /never received/.test(r.reason)).length, 2);
  assert.deepEqual(readdirSync(join(root, "T-1", "current")).length, 2);
});

test("the images of a finished or cancelled ticket are erased after their delay, and a reopened ticket keeps them", () => {
  for (const t of ["T-1", "T-2"]) { storeCapture(root, t, { data: b64(png()), label: "a", fresh: true }); commitCaptures(root, t, {}, new Date()); }
  const day = 24 * 3_600_000;
  const t0 = new Date("2026-12-26T10:00:00Z");
  assert.deepEqual(sweepCaptures(root, new Set(["T-1"]), t0), []);
  assert.ok(existsSync(join(root, "T-1", "finished-since")));
  assert.deepEqual(sweepCaptures(root, new Set(["T-1"]), new Date(t0.getTime() + 6 * day)), []);
  // T-1 reopens: its mark goes, the delay starts again.
  sweepCaptures(root, new Set(), new Date(t0.getTime() + 6 * day));
  assert.equal(existsSync(join(root, "T-1", "finished-since")), false);
  sweepCaptures(root, new Set(["T-1"]), new Date(t0.getTime() + 7 * day));
  assert.deepEqual(sweepCaptures(root, new Set(["T-1"]), new Date(t0.getTime() + 13 * day)), []);
  assert.deepEqual(sweepCaptures(root, new Set(["T-1"]), new Date(t0.getTime() + 14 * day)), ["T-1"]);
  // Only a stone is left of it (the reading says « erased with its ticket »), and a later sweep leaves it alone.
  assert.deepEqual(readdirSync(join(root, "T-1")), ["erased"]);
  assert.deepEqual(sweepCaptures(root, new Set(["T-1"]), new Date(t0.getTime() + 30 * day)), []);
  // A corrupted mark does not keep the images for ever.
  writeFileSync(join(root, "T-2", "finished-since"), "garbage\n");
  assert.deepEqual(sweepCaptures(root, new Set(["T-2"]), t0), ["T-2"]);
});

// ---- le verdict, par l'API

const cfg = parseConfig("/c.json", { limits: { memory: "64MiB" }, project: { repositories: { web: { repo: "o/web" } }, executors: { count: 1 }, tickets: { base: "~/tickets" } } });
const E1 = executorName(1);
const member = (name: string) => projectMembers(cfg.project!).find((m) => m.name === name)!;
const QA = { kind: "qa", ticket: "T-1", subtask: "T-1.2", repository: "web", branch: "agent/T-1.2", base: "agent/T-1.1" };
const KO = { ticket: "T-1", verdict: "ko", defects: [{ subtask: "T-1.1", text: "empty" }] };

function api() {
  const fake = FakeIncus.withRuntime();
  for (const name of [CONTROL, E1]) fake.addInstance("agent-forge", name, { status: "Running" });
  fake.instances.get("agent-forge")!.get(E1)!.config[MISSION_KEY] = JSON.stringify(QA);
  const home = mkdtempSync(join(tmpdir(), "forge-captures-api-"));
  const ctx = fakeContext({ incus: fake });
  const d = { ctx, cfg, journal: Journal.open(join(home, "journal.jsonl")), secrets: [], now: () => new Date("2026-12-26T10:00:00Z"), captures: root, hostMemory: 2 ** 40 };
  return { call: (req: Record<string, unknown>) => handleMission(d, member(E1), JSON.stringify(req)), hold: (m: object) => { fake.instances.get("agent-forge")!.get(E1)!.config[MISSION_KEY] = JSON.stringify(m); }, home };
}

test("a verdict passes whether the images are accepted, refused or absent; the folder says which, and why", async () => {
  const { call, home } = api();
  const kept = await call({ op: "capture", data: b64(png()), label: "console.png", fresh: true });
  assert.equal(kept.ok, true);
  const refused = await call({ op: "capture", data: b64(Buffer.from("just text")), label: "fake.png" });
  assert.deepEqual([refused.ok, (refused as { error: string }).error.startsWith("image refused:")], [false, true]);
  const done = await call({ op: "done", report: "ran it", qa: KO, captures: {
    items: [{ id: (kept as unknown as { capture: string }).capture, caption: "the console", subtask: "T-1.1" }], refused: [{ label: "link.png", reason: "not-a-regular-file" }, { label: "x", reason: "invented" }],
  } });
  assert.equal(done.ok, true);
  const rec = readCaptures(root, "T-1")!;
  assert.deepEqual(rec.captures.map((c) => [c.caption, c.subtask]), [["the console", "T-1.1"]]);
  assert.deepEqual(rec.refused.map((r) => r.label).sort(), ["fake.png", "link.png"]);
  // Nothing readable as captures at all (the field is not an object): the verdict still passes.
  assert.equal((await call({ op: "done", report: "again", qa: KO, captures: "garbage" })).ok, true);
  assert.deepEqual(readCaptures(root, "T-1")?.none, { reason: "not-given", note: "" });
  // And with no field at all, as an executor of before sends it.
  assert.equal((await call({ op: "done", report: "again", qa: KO })).ok, true);
  assert.equal(readCaptures(root, "T-1")?.round, 3);
  rmSync(home, { recursive: true, force: true });
});

test("only a QA mission deposits images, and a development mission cannot", async () => {
  const { call, hold, home } = api();
  hold({ ...QA, kind: "dev", branch: "agent/T-1.2", base: "origin/main" });
  const r = await call({ op: "capture", data: b64(png()), label: "a.png", fresh: true });
  assert.equal(r.ok, false);
  assert.match((r as { error: string }).error, /QA mission only/);
  assert.equal(existsSync(join(root, "T-1")), false);
  rmSync(home, { recursive: true, force: true });
});

test("the control cannot deposit an image, and a round has a bound on the calls it makes, refused ones included", () => {
  assert.throws(() => parseMissionRequest(JSON.stringify({ op: "capture", data: "AAAA", label: "a", fresh: true }), "control", []), /capture/);
  assert.equal(send("AAAA", "a", true).ok, false);
  for (let i = 1; i < CAPTURE_CALLS_MAX; i++) send("AAAA", "a");
  assert.match((send(png()) as { reason: string }).reason, /images sent in a round/);
  // A fresh start begins the count again.
  assert.equal(send(png(), "b", true).ok, true);
});
