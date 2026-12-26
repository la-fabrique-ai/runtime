// T-181.2 : les captures de la QA dans la page d'un ticket de la console. Le moteur lit le champ de `ticket.read`, met les images au
// cache du poste et rend une forme fermée (règle 3 : l'état de l'écran selon le dossier, la raison sans capture) ; l'écran la dessine
// sans rien recalculer (le modèle de vue). Les textes d'agents (légende, note) sont nettoyés par le moteur (règle 1).
// Pas de test des mots ni de la mise en page.
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { registerHooks } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import { capturesOf } from "../console/engine/captures-view.ts";
import { CapturesCache } from "../src/services/captures/cache.ts";

const STAND_IN = "export class View {}; const H = (globalThis.__herdr ??= {});"
  + " const none = (name) => (...args) => { if (H[name]) return H[name](...args); throw new Error('not in Herdr App'); };"
  + " export const div = none('div'), image = none('image'), svg = none('svg'), v_flex = none('v_flex'), h_flex = none('h_flex'), exec = none('exec'), notify = none('notify'), props = none('props'), run = none('run'), terminals = none('terminals'), pickFolder = none('pickFolder'), layout = none('layout'), nextCommand = none('nextCommand'), setShared = none('setShared'), shared = none('shared'), hc = none('hc'), home = none('home'), openOverlay = none('openOverlay'), closeOverlay = none('closeOverlay'), appHome = none('appHome'), readTextFile = none('readTextFile'), writeTextFile = none('writeTextFile'), settings = none('settings'), window = none('window'), checking = () => true;"
  + " export const TextView = { markdown: (...args) => none('markdown')(...args) }, Input = { new: (...args) => none('input')(...args) }, InputState = {}, Textarea = { new: (...args) => none('input')(...args) }, TextareaState = {}, ScrollHandle = {}, Scrollbar = { horizontal: (...args) => none('div')(...args) }, Popover = { new: (...args) => none('popover')(...args) };";
registerHooks({
  resolve(specifier, context, next) {
    if (["gpui-kit", "gpui-base", "herdr"].includes(specifier)) return { url: `data:text/javascript,${encodeURIComponent(STAND_IN)}`, shortCircuit: true };
    return next(specifier, context);
  },
});
const { capturesBlock } = await import(new URL("../console/screen/main.ts", import.meta.url).href) as Record<string, any>;

let app = "";
beforeEach(() => { app = mkdtempSync(join(tmpdir(), "console-captures-")); });
afterEach(() => rmSync(app, { recursive: true, force: true }));

const id = (n: number) => n.toString(16).padStart(24, "0");
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(20)]);
const item = (n: number, caption = `shot ${n}`, subtask: string | null = null) => ({ id: id(n), format: "png", caption, subtask, bytes: 28, width: 1280, height: 820 });
const field = (more: object = {}) => ({ round: 1, at: "2026-12-26T10:00:00Z", items: [item(1), item(2, "phone", "T-3.2")], refused: [], none: null, ...more });
const read = (reading: unknown, more: object = {}) => capturesOf({
  ticket: "T-3", status: "qa", qaPasses: 1, reading, announced: async () => true, cache: new CapturesCache(join(app, "captures", "h")), appRoot: app,
  fetchImage: async () => ({ format: "png", bytes: PNG }), ...more,
});

test("the engine shows the images of the folder from the cache, each at a path under the app's folder named after the host's identifier", async () => {
  const got = await read(field());
  assert.equal(got?.state, "shown");
  if (got?.state !== "shown") return;
  assert.deepEqual(got.items.map((i) => i.image), [`captures/h/T-3/${id(1)}.png`, `captures/h/T-3/${id(2)}.png`]);
  assert.equal(got.missing, 0);
  assert.equal(got.items[1]!.subtask, "T-3.2");
});

test("without capture the folder says why, in the host's closed word, and a word it does not know says nothing the QA did not", async () => {
  const none = await read(field({ items: [], none: { reason: "no-tool", note: "no screen here" } }));
  assert.deepEqual(none, { state: "none", reason: "no-tool", note: "no screen here", refused: [] });
  const odd = await read(field({ items: [], none: { reason: "something newer", note: "" } }));
  assert.equal(odd?.state === "none" && odd.reason, "not-given");
  // A QA that deposited nothing at all (null): never a silence while a QA has run.
  assert.equal((await read(null))?.state === "none", true);
  // No QA yet, no folder: nothing to say.
  assert.equal(await read(null, { qaPasses: 0 }), undefined);
});

test("a host that does not announce the capability, or a field that cannot be read, is said as such, never guessed", async () => {
  assert.deepEqual(await read(undefined, { announced: async () => false }), { state: "unread", why: "old-host" });
  assert.deepEqual(await read({ round: "x" }), { state: "unread", why: "unreadable" });
  assert.deepEqual(await read(undefined), { state: "unread", why: "unreadable" });
});

test("an agent's text is cleaned and cut by the engine: control characters, invisible ones, length", async () => {
  const got = await read(field({ items: [item(1, `\u0007a\u200bb\n${"x".repeat(500)}`)], refused: [{ label: "\u001b[31mred", reason: "too heavy" }] }));
  assert.equal(got?.state, "shown");
  if (got?.state !== "shown") return;
  assert.ok(!/[\u0007\u001b\u200b\n]/.test(got.items[0]!.caption));
  assert.ok(got.items[0]!.caption.length <= 120);
  assert.ok(!/\u001b/.test(got.refused[0]!.label));
});

test("a finished or cancelled ticket erases its images from the cache", async () => {
  await read(field());
  assert.equal(existsSync(join(app, "captures", "h", "T-3", `${id(1)}.png`)), true);
  assert.equal(await read(field(), { status: "done" }), undefined);
  assert.equal(existsSync(join(app, "captures", "h", "T-3")), false);
});

test("a new round keeps only its own images in the cache", async () => {
  await read(field());
  await read(field({ round: 2, items: [item(3)] }));
  assert.equal(existsSync(join(app, "captures", "h", "T-3", `${id(1)}.png`)), false);
  assert.equal(existsSync(join(app, "captures", "h", "T-3", `${id(3)}.png`)), true);
});

test("the screen's model draws one thumbnail per capture with its caption, and the reason when there is none", async () => {
  const shown = capturesBlock({ captures: await read(field()) });
  assert.equal(shown.state, "shown");
  assert.deepEqual(shown.thumbs.map((t: any) => [t.id, t.caption, t.image !== null]), [[id(1), "shot 1", true], [id(2), "phone", true]]);
  assert.equal(capturesBlock({}), null);
  for (const reason of ["no-interface", "no-tool", "failed", "not-given"]) {
    const block = capturesBlock({ captures: { state: "none", reason, note: "", refused: [] } });
    assert.equal(block.state, "none");
    assert.ok(block.text.length > 0, reason);
  }
  assert.equal(capturesBlock({ captures: { state: "unread", why: "old-host" } }).state, "none");
  // A capture not in the cache yet is a placeholder, and the page says how many are missing.
  const partial = capturesBlock({ captures: await read(field(), { cache: new CapturesCache(join(app, "empty")), fetchImage: async () => { throw new Error("x"); } }) });
  assert.deepEqual(partial.thumbs.map((t: any) => t.image), [null, null]);
  assert.equal(partial.notes.length, 1);
});
