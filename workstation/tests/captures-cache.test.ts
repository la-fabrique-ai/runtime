// T-181.2 : le cache des captures de la QA, sur le poste. Règle 1 (une frontière : ce qu'un nom d'agent, un lien ou une image trop
// lourde ne peuvent pas faire du disque du poste), règle 3 (la machine à états : un tour remplace l'autre, un ticket fini est effacé)
// et règle 7 (la lecture de ce que l'hôte rend : l'image est celle qu'on a demandée, ou rien).
// Pas de test des mots ni de l'aspect.
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import { CACHE_BOUNDS, CapturesCache } from "../src/services/captures/cache.ts";
import { decodeCapture, readCapturesField, syncCaptures } from "../src/services/captures/sync.ts";
import { CAPTURE_BYTES_MAX } from "../../shared/src/container-api/qa-captures.ts";

let root = "";
beforeEach(() => { root = mkdtempSync(join(tmpdir(), "captures-cache-")); });
afterEach(() => rmSync(root, { recursive: true, force: true }));

const PNG_SIG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const png = (n = 20, fill = 1) => Buffer.concat([PNG_SIG, Buffer.alloc(n, fill)]);
const id = (n: number) => n.toString(16).padStart(24, "0");
const files = (dir: string): string[] => { try { return readdirSync(dir).sort(); } catch { return []; } };

test("a file of the cache is named after the host's identifier alone, in the folder of its ticket", () => {
  const cache = new CapturesCache(root);
  const path = cache.put("T-1", id(1), "png", png());
  assert.equal(path, join(root, "T-1", `${id(1)}.png`));
  assert.equal(cache.pathOf("T-1", id(1), "png"), path);
  assert.deepEqual(readFileSync(path!), png());
});

test("a name an agent could write is refused: a path, a wrong id, a ticket that is not one, a format that is not known", () => {
  const cache = new CapturesCache(root);
  for (const bad of ["../../x", `${id(1)}/../../x`, "A".repeat(24), id(1).slice(1), `${id(1)}.png`, ""]) assert.equal(cache.put("T-1", bad, "png", png()), null, bad);
  assert.equal(cache.put("../T-1", id(1), "png", png()), null);
  assert.equal(cache.put("T-1", id(1), "svg", png()), null);
  assert.equal(cache.put("T-1", id(1), "../png", png()), null);
  assert.deepEqual(files(root), []);
});

test("a link where a folder of the cache should be is not written through", () => {
  const outside = mkdtempSync(join(tmpdir(), "captures-outside-"));
  try {
    symlinkSync(outside, join(root, "T-1"));
    assert.equal(new CapturesCache(root).put("T-1", id(1), "png", png()), null);
    assert.deepEqual(files(outside), []);
  } finally { rmSync(outside, { recursive: true, force: true }); }
});

test("an image heavier than the guard's bound, or empty, does not enter", () => {
  const cache = new CapturesCache(root);
  assert.equal(cache.put("T-1", id(1), "png", Buffer.alloc(CAPTURE_BYTES_MAX + 1)), null);
  assert.equal(cache.put("T-1", id(1), "png", Buffer.alloc(0)), null);
});

test("the cache is bounded in number per ticket, in number and in weight overall, the oldest going first", () => {
  const cache = new CapturesCache(root, { perTicket: 2, files: 3, bytes: 1000 });
  cache.put("T-1", id(1), "png", png(20));
  cache.put("T-1", id(2), "png", png(20));
  cache.put("T-1", id(3), "png", png(20));
  assert.equal(files(join(root, "T-1")).length, 2);
  assert.ok(cache.pathOf("T-1", id(3), "png"), "the one that just came stays");
  cache.put("T-2", id(4), "png", png(20));
  cache.put("T-2", id(5), "png", png(20));
  assert.ok(files(join(root, "T-1")).length + files(join(root, "T-2")).length <= 3);
  const heavy = new CapturesCache(join(root, "heavy"), { perTicket: 12, files: 48, bytes: 100 });
  heavy.put("T-1", id(1), "png", png(40));
  heavy.put("T-1", id(2), "png", png(40));
  heavy.put("T-1", id(3), "png", png(40));
  assert.ok(files(join(root, "heavy", "T-1")).length <= 2);
  assert.ok(CACHE_BOUNDS.files >= 12 && CACHE_BOUNDS.bytes >= 8 * 1_048_576);
});

test("a new round replaces the old one, and a finished or absent ticket is erased with its images", () => {
  const cache = new CapturesCache(root);
  cache.put("T-1", id(1), "png", png());
  cache.put("T-1", id(2), "png", png());
  cache.put("T-2", id(3), "png", png());
  cache.keep("T-1", new Set([id(2)]));
  assert.deepEqual(files(join(root, "T-1")), [`${id(2)}.png`]);
  cache.prune(new Set(["T-2"]));
  assert.equal(existsSync(join(root, "T-1")), false);
  assert.ok(cache.pathOf("T-2", id(3), "png"));
  cache.forget("T-2");
  assert.equal(existsSync(join(root, "T-2")), false);
  // Names that are not tickets, in the folder, are left alone.
  mkdirSync(join(root, "notes"));
  cache.prune(new Set());
  assert.equal(existsSync(join(root, "notes")), true);
});

test("an answer of the host is the image that was asked for, of the weight it says, with the signature of its format, or nothing", () => {
  const bytes = png();
  const answer = { id: id(1), format: "png", bytes: bytes.length, data: bytes.toString("base64") };
  assert.deepEqual(decodeCapture(answer, id(1))?.bytes, bytes);
  assert.equal(decodeCapture(answer, id(2)), null, "another image than the one asked for");
  assert.equal(decodeCapture({ ...answer, bytes: bytes.length + 1 }, id(1)), null, "not the weight it says");
  assert.equal(decodeCapture({ ...answer, format: "jpeg" }, id(1)), null, "not the signature of its format");
  assert.equal(decodeCapture({ ...answer, format: "gif" }, id(1)), null);
  assert.equal(decodeCapture({ ...answer, data: "not base64 !!" }, id(1)), null);
  const text = Buffer.from("<svg onload=alert(1)>");
  assert.equal(decodeCapture({ id: id(1), format: "png", bytes: text.length, data: text.toString("base64") }, id(1)), null, "a text under the name of an image");
});

test("a capture that does not come stops nothing: it is counted, the others are kept, and what is in the cache is not asked again", async () => {
  const cache = new CapturesCache(root);
  const item = (n: number) => ({ id: id(n), format: "png", caption: `c${n}`, subtask: null, bytes: 28, width: 10, height: 10 });
  const field = { round: 1, at: "2026-12-26T10:00:00Z", items: [item(1), item(2), item(3)], refused: [], none: null };
  const asked: string[] = [];
  const fetchImage = async (want: string) => { asked.push(want); if (want === id(2)) throw new Error("the host refused"); return { format: "png" as const, bytes: png() }; };
  const first = await syncCaptures({ cache, ticket: "T-1", field, fetchImage });
  assert.equal(first.missing, 1);
  assert.deepEqual(first.items.map((i) => i.path !== null), [true, false, true]);
  asked.length = 0;
  const second = await syncCaptures({ cache, ticket: "T-1", field, fetchImage });
  assert.deepEqual(asked, [id(2)]);
  assert.equal(second.missing, 1);
  // An image of another format than the list announced is not kept (it would sit under a name nobody looks for).
  const jpegLie = await syncCaptures({ cache: new CapturesCache(join(root, "lie")), ticket: "T-1", field: { ...field, items: [{ ...item(1), format: "jpeg" }] }, fetchImage });
  assert.equal(jpegLie.items[0]!.path, null);
  // A budget spent starts no further download: the rest comes at the next reading.
  const late = await syncCaptures({ cache: new CapturesCache(join(root, "late")), ticket: "T-1", field, fetchImage, budgetMs: 0, now: () => 5 });
  assert.equal(late.missing, 3);
});

test("the field `captures` is read as absent, null, unreadable or a list, and a hostile shape is unreadable", () => {
  assert.equal(readCapturesField(undefined).state, "absent");
  assert.equal(readCapturesField(null).state, "null");
  assert.equal(readCapturesField({ round: "one" }).state, "unreadable");
  const bad = { round: 1, at: "x", items: [{ id: "../../etc/passwd", format: "png", caption: "c", subtask: null, bytes: 1, width: 1, height: 1 }], refused: [], none: null };
  assert.equal(readCapturesField(bad).state, "unreadable");
  assert.equal(readCapturesField({ round: 1, at: "x", items: [], refused: [], none: { reason: "failed", note: "" } }).state, "field");
});
