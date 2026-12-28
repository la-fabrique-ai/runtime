// The page of a deposited brief as data (T-197.3): the file shown and the cards (« suivant », options, versions) the model gives the screen, from a page the engine read. A view
// model: the state the page is in, not its words nor its layout.
import assert from "node:assert/strict";
import { test } from "node:test";
import { briefPageModel, type Input, type ReadyModel } from "../console/screen-next/briefs/brief-page-model.ts";
import { optionsCard, nextToPrepare, versionsCard, waitingForSpec } from "../../shared/src/console-engine/brief-page.ts";
import { arrived, LOADING, missed } from "../console/screen-next/state/loadable.ts";

const ticket = (key: string, over: Record<string, unknown> = {}) => ({ key, title: `title ${key}`, status: "todo", options: [], preparing: null, canPrepare: false, version: 2, changingBrief: false, links: [], ticketStage: "request", problems: [], ...over });
const pageOf = (tickets: any[], over: Record<string, unknown> = {}) => ({
  host: "a", set: "notes", entry: "exports", kind: "folder", title: "T", main: "exports/brief.md", version: 2, summary: {}, unread: 0, unreadTickets: 0, removable: true,
  files: [{ path: "exports/brief.md", shown: "exports/brief.md", bytes: 10, kind: "text" }, { path: "exports/a.png", shown: "exports/a.png", bytes: 20, kind: "image" }, { path: "exports/x.pdf", shown: "exports/x.pdf", bytes: 30, kind: "other" }],
  tickets, options: optionsCard(tickets as any), next: nextToPrepare(tickets as any), waiting: waitingForSpec(tickets as any), versions: versionsCard(2, tickets as any), support: { images: true, options: true, protocol: true }, ...over,
}) as any;
const input = (page: any, over: Partial<Input> = {}): Input => ({ page: arrived(page), shown: "exports/brief.md", read: undefined, card: null, busy: null, confirm: null, said: null, refusal: null, now: 0, ...over });
const ready = (page: any, over: Partial<Input> = {}): ReadyModel => { const m = briefPageModel(input(page, over)); assert.equal(m.state, "ready"); return m as ReadyModel; };

test("the file shown: a Markdown file is a document, another text file one block of code read whole, an image a bounded picture, another kind a name and a weight", () => {
  const md = ready(pageOf([]), { read: arrived({ kind: "text", path: "exports/brief.md", shown: "exports/brief.md", bytes: 10, text: "# T\n\n- a\n" } as any) });
  assert.ok(md.file.kind === "blocks" && md.file.blocks.some((b) => b.kind === "heading"));
  const raw = ready(pageOf([]), { shown: "exports/n.toml", read: arrived({ kind: "text", path: "exports/n.toml", shown: "x", bytes: 5, text: "# not a heading\n- not a list" } as any) });
  assert.deepEqual(raw.file.kind === "blocks" && raw.file.blocks, [{ kind: "code", text: "# not a heading\n- not a list" }]);
  const img = ready(pageOf([]), { read: arrived({ kind: "image", path: "exports/a.png", shown: "exports/a.png", bytes: 20, image: "briefs/a/x.png", format: "png", width: 100, height: 50 } as any) });
  assert.ok(img.file.kind === "image" && img.file.path === "briefs/a/x.png");
  const other = ready(pageOf([]), { read: arrived({ kind: "other", path: "exports/x.pdf", shown: "exports/x.pdf", bytes: 30, why: "not-text" } as any) });
  assert.equal(other.file.kind, "other");
  assert.equal(ready(pageOf([])).file.kind, "loading");
  assert.equal(ready(pageOf([]), { read: missed(undefined, "down") }).file.kind, "failed");
});

test("the file list is only for a folder, « n sur N » follows the file shown, and a page not read yet holds its place", () => {
  const m = ready(pageOf([]), { shown: "exports/a.png" });
  assert.deepEqual(m.files?.list.map((f) => f.path), ["exports/brief.md", "exports/a.png", "exports/x.pdf"]);
  assert.equal(m.files?.index, 1);
  assert.equal(ready(pageOf([], { kind: "file", entry: "n.md", files: [{ path: "n.md", shown: "n.md", bytes: 1, kind: "text" }] }), { shown: "n.md" }).files, null);
  assert.equal(briefPageModel({ ...input(pageOf([])), page: LOADING }).state, "loading");
  assert.equal(briefPageModel({ ...input(pageOf([])), page: missed(undefined, "down") }).state, "failed");
});

test("« suivant »: the lowest ticket at « demande » that the host offers; off while a preparation has not given its spec; gone when none is left to prepare", () => {
  const go = ready(pageOf([ticket("T-43", { canPrepare: true }), ticket("T-41", { canPrepare: true }), ticket("T-40", { status: "dev", ticketStage: "development" })]));
  assert.deepEqual(go.tickets.next, { kind: "ready", key: "T-41" });
  const wait = ready(pageOf([ticket("T-41", { canPrepare: true }), ticket("T-42", { preparing: "interview", ticketStage: "need" })]));
  assert.ok(wait.tickets.next.kind === "off" && wait.tickets.next.key === "T-42");
  // Once the spec is given (phase past the interview) the button is on again.
  assert.equal(ready(pageOf([ticket("T-41", { canPrepare: true }), ticket("T-42", { preparing: "spec-review", ticketStage: "spec" })])).tickets.next.kind, "ready");
  assert.equal(ready(pageOf([ticket("T-41", { canPrepare: false }), ticket("T-42", { status: "dev", ticketStage: "development" })])).tickets.next.kind, "none");
  assert.equal(ready(pageOf([])).tickets.next.kind, "none");
});

test("the options card: all, none, some, nothing left to tick, no ticket, and a host that does not say", () => {
  const view = (tickets: any[]) => ready(pageOf(tickets)).options.view;
  const all = view([ticket("T-1", { options: ["launch"] }), ticket("T-2", { options: ["launch"] })]);
  assert.ok(all.kind === "ready");
  assert.deepEqual(all.boxes.map((b) => [b.option, b.check]), [["approve-spec", "none"], ["approve-plan", "none"], ["launch", "all"]]);
  const some = view([ticket("T-1", { options: ["approve-spec"] }), ticket("T-2", { options: [] })]);
  assert.ok(some.kind === "ready" && some.boxes[0]!.check === "some" && some.boxes[0]!.on === 1 && some.boxes[0]!.total === 2);
  assert.equal(view([ticket("T-1", { status: "dev", ticketStage: "development" })]).kind, "empty");
  assert.equal(view([]).kind, "empty");
  assert.equal(view([ticket("T-1", { options: null })]).kind, "unknown");
  // A ticket that can no longer take an option is said apart and never counted in the boxes.
  const apart = view([ticket("T-1", { options: [] }), ticket("T-2", { status: "dev", ticketStage: "development", options: ["launch"] })]);
  assert.ok(apart.kind === "ready" && apart.apart !== null && apart.boxes[2]!.total === 1);
});

test("the options card says the version its tickets were created from, not the brief's current one", () => {
  const view = (tickets: any[]) => ready(pageOf(tickets)).options.view;
  const old = view([ticket("T-1", { version: 1 })]);
  assert.ok(old.kind === "ready" && old.version === 1 && old.scope.includes("version 1") && !old.scope.includes("version 2"));
  const mixed = view([ticket("T-1", { version: 1 }), ticket("T-2", { version: 2 })]);
  assert.ok(mixed.kind === "ready" && mixed.version === null && mixed.scope.includes("versions 1 et 2"));
});

test("the versions card: the current one, the versions the tickets come from when they differ (with the open change of brief), the alert of this machine", () => {
  const m = ready(pageOf([ticket("T-1", { version: 1, changingBrief: true }), ticket("T-2", { version: 2 }), ticket("T-3", { version: null })], { local: "modified" }));
  assert.equal(m.versions.view.current, 2);
  assert.equal(m.versions.view.older.length, 1);
  assert.notEqual(m.versions.view.older[0]!.changing, null);
  assert.notEqual(m.versions.view.unknown, null);
  assert.equal(m.versions.view.modified, true);
  for (const local of [undefined, "current", "behind", "absent"]) assert.equal(ready(pageOf([], local === undefined ? {} : { local })).versions.view.modified, false);
  assert.equal(ready(pageOf([ticket("T-1", { version: 2 })])).versions.view.older.length, 0);
});

test("the removal is offered only when the host offers it", () => {
  assert.equal(ready(pageOf([], { removable: true })).removable, true);
  assert.equal(ready(pageOf([], { removable: false })).removable, false);
  assert.equal(ready(pageOf([], { removable: null })).removable, false);
});
