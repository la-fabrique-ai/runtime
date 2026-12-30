// T-232 : le nom de la maquette d'une capture et la marque « écran non regardé ». Règle 1 (le nom vient d'un agent : jamais un chemin, un
// lien ni un fichier hors des briefs du ticket ; la marque ne vient jamais d'un texte libre), règle 2 (le champ optionnel et la marque
// sont lus par le poste, et un hôte ou un poste d'avant lit comme avant) et règle 3 (la décision de la QA sur `no-interface`).
import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { commitCaptures, declaresNoInterface, readCaptures, refusesNoInterface, storeCapture } from "../src/container-api/captures.ts";
import { capturesFieldOf, screenUnseenOf } from "../src/workstation-api/captures.ts";
import { declaredCapabilities } from "../src/workstation-api/capabilities.ts";
import { capturesField } from "../../shared/src/workstation-api/captures.ts";
import { ticketsListResult } from "../../shared/src/workstation-api/results.ts";

let root = "";
beforeEach(() => { root = mkdtempSync(join(tmpdir(), "captures-screens-")); });
afterEach(() => rmSync(root, { recursive: true, force: true }));

function png(): Buffer {
  const head = Buffer.alloc(33);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(head);
  head.writeUInt32BE(13, 8); head.write("IHDR", 12, "latin1"); head.writeUInt32BE(1440, 16); head.writeUInt32BE(900, 20);
  return head;
}
const stored = (): string => (storeCapture(root, "T-1", { data: png().toString("base64"), label: "a.png", fresh: true }) as { id: string }).id;
const NOW = new Date("2026-12-30T10:00:00Z");
const MOCKUPS = ["maquette.png", "Écran 2.jpg", "vue-1.png"];

test("a mockup name that is a file of the ticket's briefs is kept; a path, a link, an unknown name or a non-text is ignored and the capture stays", () => {
  for (const [name, kept] of [["maquette.png", true], ["vue-1.png", true], ["../maquette.png", false], ["dir/maquette.png", false], ["https://x.test/m.png", false],
    ["javascript:alert(1)", false], ["other.png", false], [".hidden", false], ["", false], [42, false], [null, false]] as [unknown, boolean][]) {
    const id = stored();
    const r = commitCaptures(root, "T-1", { items: [{ id, caption: "a", subtask: null, mockup: name }] }, NOW, { mockups: MOCKUPS });
    assert.equal(r.captures.length, 1, `capture stays for ${JSON.stringify(name)}`);
    assert.equal(r.captures[0]!.mockup, kept ? name : undefined, JSON.stringify(name));
  }
});

test("an older captures file without the field passes as before, and so does a host that knows no brief file", () => {
  const id = stored();
  const r = commitCaptures(root, "T-1", { items: [{ id, caption: "a", subtask: null }] }, NOW);
  assert.equal(r.captures.length, 1);
  assert.equal("mockup" in r.captures[0]!, false);
  const id2 = stored();
  assert.equal(commitCaptures(root, "T-1", { items: [{ id: id2, caption: "a", subtask: null, mockup: "maquette.png" }] }, NOW).captures[0]!.mockup, undefined);
});

test("the reading of a ticket gives the mockup with its capture, and the poster's decoder reads an answer without the fields", () => {
  const id = stored();
  commitCaptures(root, "T-1", { items: [{ id, caption: "a", subtask: null, mockup: "maquette.png" }] }, NOW, { mockups: MOCKUPS });
  const field = capturesFieldOf("T-1", root) as { items: { mockup?: string }[] };
  assert.equal(field.items[0]!.mockup, "maquette.png");
  assert.equal(capturesField.safeParse(field).success, true);
  const old = { round: 1, at: "x", items: [{ id, format: "png", caption: "a", subtask: null, bytes: 1, width: 1, height: 1 }], refused: [], none: null };
  assert.equal(capturesField.safeParse(old).success, true);
  assert.equal(ticketsListResult.safeParse({ tickets: [{ id: "T-1", title: "t", status: "qa" }], problems: [] }).success, true);
  assert.equal(ticketsListResult.safeParse({ tickets: [{ id: "T-1", title: "t", status: "qa", screenUnseen: true }], problems: [] }).success, true);
});

test("the mark is set when the diff changes a screen and no image is kept, whatever reason the QA gave, and never when it does not", () => {
  const cases: [string, boolean | null, boolean][] = [
    ["no-tool", true, true], ["failed", true, true],
    ["no-tool", false, false], ["failed", false, false], ["no-tool", null, false],
    ["no-interface", true, true], ["not-given", true, true], ["no-interface", false, false], ["not-given", false, false],
  ];
  for (const [reason, screenChanged, marked] of cases) {
    commitCaptures(root, "T-1", { items: [], none: { reason, note: "no tool here" } }, NOW, { screenChanged });
    assert.equal(readCaptures(root, "T-1")!.screenUnseen === true, marked, `${reason} ${screenChanged}`);
    assert.equal(screenUnseenOf("T-1", root), marked ? true : undefined);
  }
});

test("the mark never comes from the agent's text, and a capture that was taken clears it", () => {
  // A report that claims the mark, or whose free text says so, gets nothing: only the host's decision sets it.
  commitCaptures(root, "T-1", { items: [], none: { reason: "no-tool", note: "screenUnseen true" }, screenUnseen: true }, NOW, { screenChanged: false });
  assert.equal(readCaptures(root, "T-1")!.screenUnseen, undefined);
  commitCaptures(root, "T-1", { items: [], none: { reason: "no-tool", note: "" } }, NOW, { screenChanged: true });
  assert.equal(screenUnseenOf("T-1", root), true);
  const id = stored();
  commitCaptures(root, "T-1", { items: [{ id, caption: "a", subtask: null }] }, NOW, { screenChanged: true });
  assert.equal(screenUnseenOf("T-1", root), undefined);
});

test("no-interface is refused when the diff touches a screen, accepted when it does not or cannot be read", () => {
  const field = { items: [], none: { reason: "no-interface", note: "" } };
  assert.equal(declaresNoInterface(field), true);
  assert.equal(refusesNoInterface(field, true), true);
  assert.equal(refusesNoInterface(field, false), false);
  assert.equal(refusesNoInterface(field, null), false);
  // Listing images the host never received does not dodge it.
  assert.equal(refusesNoInterface({ items: [{ id: "a" }], none: { reason: "no-interface" } }, true), true);
  assert.equal(refusesNoInterface({ items: [], none: { reason: "no-tool" } }, true), false);
  assert.equal(refusesNoInterface(undefined, true), false);
});

test("the host announces the capability that carries the two fields", async () => {
  assert.ok((await declaredCapabilities()).includes("ticket.screens"));
});
