// T-181.2 : la lecture des captures de la QA par le canal de l'humain. Règle 2 (un contrat entre deux côtés : le champ facultatif de
// `ticket.read`, le verbe qui rend une image et ses codes d'erreur, la capacité) et règle 1 (une frontière de sécurité : aucun agent ne
// lit ni ne dépose par ce verbe, un identifiant mal formé est refusé, jamais pris pour un chemin).
// Pas de test des mots d'un message ni de la forme d'un écran.
import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { commitCaptures, storeCapture, sweepCaptures } from "../src/container-api/captures.ts";
import { parseMissionRequest } from "../src/container-api/missions.ts";
import { capturesFieldOf, readCapture } from "../src/workstation-api/captures.ts";
import { declaredCapabilities } from "../src/workstation-api/capabilities.ts";
import { HANDLERS } from "../src/workstation-api/handlers.ts";
import { RpcError } from "../../shared/src/workstation-api/envelope.ts";
import { VERBS } from "../../shared/src/workstation-api/verbs.ts";
import { ticketReadResult } from "../../shared/src/workstation-api/results.ts";
import { CAPTURE_BYTES_MAX } from "../../shared/src/container-api/qa-captures.ts";

let root = "";
beforeEach(() => { root = mkdtempSync(join(tmpdir(), "captures-read-")); });
afterEach(() => rmSync(root, { recursive: true, force: true }));

function png(width = 1280, height = 820, extra = 0): Buffer {
  const head = Buffer.alloc(33);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(head);
  head.writeUInt32BE(13, 8);
  head.write("IHDR", 12, "latin1");
  head.writeUInt32BE(width, 16);
  head.writeUInt32BE(height, 20);
  return Buffer.concat([head, Buffer.alloc(extra, 7)]);
}
const code = (fn: () => unknown): string | undefined => { try { fn(); } catch (e) { return e instanceof RpcError ? e.code : "other"; } return undefined; };

// Un tour de QA gardé : une image, sa légende, la sous-tâche qu'elle montre ; rend son identifiant.
function round(ticket: string, caption: string, subtask: string | null = null): string {
  const id = (storeCapture(root, ticket, { data: png(1280, 820, 100).toString("base64"), label: "shot.png", fresh: true }) as { id: string }).id;
  commitCaptures(root, ticket, { items: [{ id, caption, subtask }] }, new Date("2026-12-26T10:00:00Z"));
  return id;
}

test("the host announces the captures by a named capability", async () => {
  assert.ok((await declaredCapabilities()).includes("ticket.captures"));
});

test("ticket.read lists the captures of the last folder in an optional field, and a reading without it stays valid", () => {
  const id = round("T-1", "The list page", "T-1.1");
  const field = capturesFieldOf("T-1", root) as { round: number; items: Record<string, unknown>[]; none: unknown };
  assert.equal(field.round, 1);
  assert.deepEqual(field.items, [{ id, format: "png", caption: "The list page", subtask: "T-1.1", bytes: 133, width: 1280, height: 820 }]);
  assert.equal(field.none, null);
  // No QA kept anything for T-2: the field is null, never an invented list.
  assert.equal(capturesFieldOf("T-2", root), null);
  // An older console reads the same answer without the field (an older host sends none), and a newer field changes nothing else.
  const base = { ticket: { id: "T-1", title: "t", status: "qa" }, subtasks: [], requests: [], comments: [], actions: [] };
  assert.ok(ticketReadResult.safeParse(base).success);
  const parsed = ticketReadResult.parse({ ...base, captures: field });
  assert.deepEqual(parsed.ticket, base.ticket);
});

test("a folder without image carries the reason the QA gave", () => {
  commitCaptures(root, "T-3", { none: { reason: "no-interface", note: "only a CLI" } }, new Date());
  const field = capturesFieldOf("T-3", root) as { items: unknown[]; none: { reason: string; note: string } };
  assert.deepEqual(field.items, []);
  assert.equal(field.none.reason, "no-interface");
});

test("capture.read gives one image, bounded, by its identifier", () => {
  const id = round("T-1", "x");
  const got = readCapture({ id: "T-1", capture: id }, root);
  assert.equal(got.id, id);
  assert.equal(got.format, "png");
  assert.equal(got.bytes, 133);
  assert.deepEqual(Buffer.from(got.data, "base64"), png(1280, 820, 100));
  assert.ok(got.bytes <= CAPTURE_BYTES_MAX);
});

test("capture.read has a stable code for an unknown image, an image too heavy for the channel and a ticket erased", () => {
  const id = round("T-1", "x");
  assert.equal(code(() => readCapture({ id: "T-1", capture: "0".repeat(24) }, root)), "capture-unknown");
  assert.equal(code(() => readCapture({ id: "T-9", capture: id }, root)), "capture-unknown");
  // A kept file that grew past the guard's bound is not read, whatever its index says.
  writeFileSync(join(root, "T-1", "current", `${id}.png`), Buffer.alloc(CAPTURE_BYTES_MAX + 1));
  assert.equal(code(() => readCapture({ id: "T-1", capture: id }, root)), "capture-too-large");
  // The ticket finishes: after the delay the sweep erases its images, and the reading says so instead of « unknown ».
  const day = 24 * 3_600_000;
  const t0 = new Date("2026-12-26T10:00:00Z");
  sweepCaptures(root, new Set(["T-1"]), t0);
  sweepCaptures(root, new Set(["T-1"]), new Date(t0.getTime() + 8 * day));
  assert.equal(code(() => readCapture({ id: "T-1", capture: id }, root)), "capture-erased");
  assert.equal(capturesFieldOf("T-1", root), null);
});

test("a link in the place of an image is never followed", () => {
  const id = round("T-1", "x");
  const outside = join(root, "secret.png");
  writeFileSync(outside, png());
  rmSync(join(root, "T-1", "current", `${id}.png`));
  symlinkSync(outside, join(root, "T-1", "current", `${id}.png`));
  assert.equal(code(() => readCapture({ id: "T-1", capture: id }, root)), "capture-unknown");
});

test("an identifier that is not the host's own form is refused by the verb, never taken for a path", () => {
  const ok = (capture: unknown, id: unknown = "T-1") => VERBS["capture.read"].params.safeParse({ id, capture }).success;
  assert.equal(ok("a1b2c3d4e5f60718293a4b5c"), true);
  for (const bad of ["../../etc/passwd", "a1b2c3d4e5f60718293a4b5c.png", "A1B2C3D4E5F60718293A4B5C", "a1b2c3d4e5f60718293a4b5", "a1b2c3d4e5f60718293a4b5c/", "", 12])
    assert.equal(ok(bad), false, String(bad));
  assert.equal(ok("a1b2c3d4e5f60718293a4b5c", "../T-1"), false);
  // Strict: a read that takes nothing else, so nothing travels to the host by it.
  assert.equal(VERBS["capture.read"].params.safeParse({ id: "T-1", capture: "a1b2c3d4e5f60718293a4b5c", data: "AAAA" }).success, false);
  assert.equal(VERBS["capture.read"].kind, "read");
});

test("no agent reaches the reading: not by the container API, not by the control, not by the host's own handler without the human's channel", async () => {
  // The container API of an executor and of the control: neither has an op that reads (or lists) the captures.
  for (const kind of ["executor", "control"] as const) {
    for (const op of ["capture.read", "capture-read", "captures", "read-capture", "ticket.read"]) {
      assert.throws(() => parseMissionRequest(JSON.stringify({ op, ticket: "T-1", capture: "a1b2c3d4e5f60718293a4b5c" }), kind, []), /not a verb/, `${kind} ${op}`);
    }
  }
  // The verb is a handler of the protocol the human's SSH reaches (`forge-host rpc`), and it consults no container: with no control, no
  // orchestrator and no Pilot socket at all it still answers from the host's own files.
  assert.equal(typeof HANDLERS["capture.read"], "function");
  mkdirSync(join(root, "T-1"), { recursive: true });
  assert.equal(code(() => readCapture({ id: "T-1", capture: "a1b2c3d4e5f60718293a4b5c" }, root)), "capture-unknown");
});
