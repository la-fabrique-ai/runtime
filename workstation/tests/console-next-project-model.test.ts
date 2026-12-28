// T-205.3, the Project page as a model (rule 3: the page's state for what is missing and for a complete repository, the fold from four repositories, the preparation, a host without the
// settings) and a boundary (rule 1: a name, an identity and an output that are hostile come out cleaned and bounded). No wording is tested: ids, tones, gestures and numbers.
import assert from "node:assert/strict";
import { test } from "node:test";
import type { HostSize, PrepareOverview, TeamMember } from "../console/engine/contract.ts";
import { projectModel, type ProjectInput } from "../console/screen-next/project/project-model.ts";
import type { OutputState } from "../console/screen-next/project/types.ts";
import { arrived, LOADING, missed } from "../console/screen-next/state/loadable.ts";

const FP = "b606e3548f84" + "0".repeat(52);
const repo = (name: string, more: object = {}): HostSize["repositories"][number] =>
  ({ name, repo: `acme/${name}`, base: "main", readable: true, deployKey: true, clone: `~/Workspace/${name}`, ci: { command: "pnpm run check", timeoutSeconds: 1800 }, lfs: false, specDir: null, ...more });
const SETTINGS = { executors: { strict: false, egressExceptions: 0 }, tickets: { connector: "markdown" as const, prefix: "T", gitIdentity: null }, briefs: { dir: "~/briefs" } };
const size = (repositories: HostSize["repositories"], more: Partial<HostSize> = {}): HostSize =>
  ({ executors: { count: 3, memory: "8GiB", cpu: 4, kind: "vm", disk: "40GiB" }, control: { memory: "4GiB" }, machine: { memoryBytes: 64 * 2 ** 30, cpus: 16, reserveBytes: 8 * 2 ** 30 }, vm: true, repositories, packages: ["ansible-lint"],
    settings: SETTINGS, command: ["/bin/forge", "project", "--host", "h"], ...more });
const NO_OUTPUT: OutputState = { open: false, executor: null, reads: new Map() };
const input = (value: HostSize, more: Partial<ProjectInput> = {}): ProjectInput => ({ size: arrived(value), prepare: undefined, team: undefined, output: NO_OUTPUT, expanded: new Set(), project: "forge-runtime", ...more });
const rowOf = <T extends { id: string }>(rows: T[], id: string): T | undefined => rows.find((r) => r.id === id);
const overview = (more: Partial<PrepareOverview> = {}): PrepareOverview => ({ host: "h", supported: true, script: { fingerprint: FP, files: 2 }, executors: { present: 3, played: 2, failed: 1, redo: 0, rebuilding: [] }, local: { state: "read", repository: "web", fingerprint: FP, same: true }, ...more });

test("a complete repository has nothing missing: its key, its clone and its CI are there, every row in its normal tone", () => {
  const [card] = projectModel(input(size([repo("web")]))).repositories.cards;
  assert.deepEqual(card!.missing, []);
  assert.deepEqual(card!.rows.map((r) => r.tone), ["normal", "normal", "normal", "normal", "normal", "quiet"]);
  assert.equal(rowOf(card!.rows, "repo:web:ci")!.value, "pnpm run check");
  assert.equal(rowOf(card!.rows, "repo:web:clone")!.value, "~/Workspace/web");
});

test("what is missing is seen: no clone on this machine, no deployment key, no CI, a repository the host cannot read: each row is orange or says none, and the card names it", () => {
  const bare = { deployKey: false, readable: false, ci: undefined, clone: undefined };
  const { ci: _ci, clone: _clone, ...rest } = repo("api", bare);
  const [card] = projectModel(input(size([rest as HostSize["repositories"][number]]))).repositories.cards;
  assert.deepEqual(card!.missing, ["unreadable", "no-key", "no-clone", "no-ci"]);
  assert.deepEqual(card!.readable, { ok: false });
  assert.equal(rowOf(card!.rows, "repo:api:access")!.tone, "missing");
  assert.equal(rowOf(card!.rows, "repo:api:clone")!.tone, "missing");
  assert.equal(rowOf(card!.rows, "repo:api:ci")!.tone, "quiet");
  // The key is made in the terminal; the clone is chosen here, in the folder picker (T-206.3).
  assert.deepEqual(rowOf(card!.rows, "repo:api:access")!.gestures.map((g) => g.kind), ["terminal"]);
  assert.deepEqual(rowOf(card!.rows, "repo:api:clone")!.gestures.map((g) => g.id), ["clone-pick:api"]);
});

test("a gesture that opens the terminal is told from one that acts here; nothing on the page writes", () => {
  const m = projectModel(input(size([repo("web")]), { prepare: arrived(overview()) }));
  const all = [...m.executors.rows, ...m.tickets.rows, ...m.repositories.cards.flatMap((c) => [...c.rows, { id: c.id, gestures: c.gestures }])].flatMap((r) => r.gestures);
  assert.ok(all.some((g) => g.kind === "terminal") && all.some((g) => g.kind === "here"));
  // The preparation is the same version as the clone's folder: nothing to send, only the output to read; the clone, the CI (the host does not announce the verb: the terminal) and « Retirer ».
  assert.deepEqual(all.filter((g) => g.kind === "here").map((g) => g.id), ["output", "clone-pick:web", "remove:web"]);
  assert.deepEqual(m.command, ["/bin/forge", "project", "--host", "h"]);
});

test("from four repositories each one is a line (its name, its base, what it lacks) until it is opened; three stay open", () => {
  const three = projectModel(input(size(["a", "b", "c"].map((n) => repo(n))))).repositories;
  assert.equal(three.folded, false);
  assert.ok(three.cards.every((c) => !c.folded && c.rows.length > 0));
  const names = ["a", "b", "c", "d"];
  const four = projectModel(input(size(names.map((n) => repo(n, n === "b" ? { deployKey: false } : {}))), { expanded: new Set(["c"]) })).repositories;
  assert.equal(four.folded, true);
  assert.deepEqual(four.cards.map((c) => c.folded), [true, true, false, true]);
  assert.deepEqual(four.cards.map((c) => c.rows.length > 0), [false, false, true, false]);
  assert.deepEqual(four.cards[1]!.missing, ["no-key"]);
  assert.equal(four.cards[1]!.base, "main");
});

test("the preparation: played on n of N, the same version as the clone's folder or another one, a failed one counted; no script; an old host; a clone with nothing to compare", () => {
  const facts = (o: PrepareOverview) => rowOf(projectModel(input(size([repo("web")]), { prepare: arrived(o) })).executors.rows, "prepare")!;
  const same = facts(overview());
  assert.deepEqual(same.prepare, { version: "b606e35", played: 2, present: 3, local: "same" });
  assert.equal(same.detailTone, "missing", "one executor failed it");
  assert.deepEqual(same.gestures.map((g) => g.id), ["output"]);
  const other = facts(overview({ executors: { present: 3, played: 3, failed: 0, redo: 0, rebuilding: [] }, local: { state: "read", fingerprint: "a".repeat(64), same: false } }));
  assert.deepEqual([other.prepare!.played, other.prepare!.local, other.detailTone], [3, "other", "missing"]);
  assert.equal(facts(overview({ local: { state: "no-clone" } })).prepare!.local, "no-clone");
  assert.equal(facts(overview({ local: { state: "read", fingerprint: FP } })).prepare!.local, "unknown");
  const none = facts(overview({ script: null, executors: undefined, local: { state: "no-folder" } }));
  assert.deepEqual([none.prepare!.version, none.gestures], [null, []]);
  const old = facts({ host: "h", supported: false, script: null, local: { state: "no-clone" } });
  assert.deepEqual([old.prepare, old.gestures, old.tone], [undefined, [], "quiet"]);
  assert.equal(facts(overview({ executors: undefined })).prepare!.played, null, "the team could not be read: no count is made up");
});

test("a host without the settings: their lines are left out (the network exit, the briefs, the prefix, the identity, the CI and its neighbours), the page says it once, and nothing is invented", () => {
  const { ci: _ci, lfs: _lfs, specDir: _specDir, ...bare } = repo("web");
  const m = projectModel(input(size([bare], { settings: undefined })));
  assert.equal(m.omitted, true);
  assert.deepEqual(m.executors.rows.map((r) => r.id), ["size", "machine", "packages", "prepare"]);
  assert.deepEqual(m.tickets.rows, []);
  assert.deepEqual(m.repositories.cards[0]!.rows.map((r) => r.id.split(":").at(-1)), ["access", "mode", "base", "clone"]);
  assert.deepEqual(m.repositories.cards[0]!.missing, [], "an absent CI is not « no CI » when the host does not say");
  assert.equal(projectModel(input(size([repo("web")]))).omitted, false);
});

test("a Studio the project is connected to is shown from a host that gives no settings, since project.read says it; a Markdown connector shows its gesture to connect one", () => {
  const studio = { origin: "https://studio.example.org", backlog: "main", epic: null, organisation: "acme" };
  const old = projectModel(input(size([repo("web")], { settings: undefined, studio })));
  assert.deepEqual(old.tickets.rows.map((r) => r.id), ["connector"]);
  assert.equal(old.tickets.rows[0]!.value, "https://studio.example.org");
  const md = projectModel(input(size([repo("web")])));
  assert.deepEqual(md.tickets.rows.map((r) => r.id), ["connector", "briefs", "prefix", "identity"]);
  assert.deepEqual(md.tickets.rows[0]!.gestures.map((g) => g.kind), ["terminal"]);
  const connected = projectModel(input(size([repo("web")], { studio, settings: { ...SETTINGS, tickets: { connector: "studio", gitIdentity: { name: "Ada", email: "ada@example.org" } } } })));
  assert.equal(rowOf(connected.tickets.rows, "prefix")!.tone, "quiet", "the Studio gives the numbers");
});

test("a reading fills the page in its place: reading, failed with nothing before, and a failed one that keeps the page before, marked old", () => {
  assert.equal(projectModel({ ...input(size([])), size: undefined }).phase, "reading");
  assert.equal(projectModel({ ...input(size([])), size: LOADING }).phase, "reading");
  const failed = projectModel({ ...input(size([])), size: missed(undefined, "no host") });
  assert.deepEqual([failed.phase, failed.error], ["failed", "no host"]);
  const old = projectModel({ ...input(size([repo("web")])), size: missed(arrived(size([repo("web")])), "late") });
  assert.deepEqual([old.phase, old.stale, old.repositories.count], ["ready", "late", 1]);
  assert.equal(rowOf(projectModel({ ...input(size([])), prepare: LOADING }).executors.rows, "prepare")!.reading, true);
});

test("« Voir la sortie » shows one executor at a time: the failed one first, the one chosen, the end of its output only", () => {
  const member = (name: string, state: "prepared" | "failed"): TeamMember => ({ name, kind: "executor", present: true, session: "idle", mission: null, prepare: { state, fingerprint: FP, at: "2026-12-26T11:00:00Z", seconds: 30 } });
  const team = arrived([member("e1", "prepared"), member("e2", "failed"), { ...member("e3", "prepared"), present: false }, { name: "control", kind: "control", present: true, session: "idle", mission: null }]);
  const text = Array.from({ length: 300 }, (_, i) => `line ${i}`).join("\n");
  const read = arrived({ host: "h", executor: "e2", state: "failed" as const, fingerprint: FP, at: null, seconds: 30, text, bytes: text.length });
  const m = projectModel(input(size([repo("web")]), { team, output: { open: true, executor: null, reads: new Map([["e2", read]]) } })).executors.output!;
  assert.deepEqual(m.executors.map((e) => [e.name, e.selected]), [["e1", false], ["e2", true]]);
  assert.equal(m.body.kind, "text");
  if (m.body.kind === "text") assert.deepEqual([m.body.lines.length, m.body.lines.at(-1), m.body.clipped], [200, "line 299", 100]);
  const chosen = projectModel(input(size([repo("web")]), { team, output: { open: true, executor: "e1", reads: new Map() } })).executors.output!;
  assert.deepEqual([chosen.selected, chosen.body.kind], ["e1", "reading"]);
  assert.equal(projectModel(input(size([repo("web")]), { team: arrived([]), output: { open: true, executor: null, reads: new Map() } })).executors.output!.body.kind, "none");
  assert.equal(projectModel(input(size([repo("web")]), { team, output: NO_OUTPUT })).executors.output, null);
});

// eslint-disable-next-line no-control-regex
const DIRTY = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]/;
test("hostile texts come out cleaned and bounded: a repository name, an identity, a connector's folder, a CI command and an output carry no control, invisible or bidirectional character, and are cut", () => {
  const evil = (text: string) => `${text}\u001b[2J\u202e\u200b\u0007${"z".repeat(2000)}`;
  const s = size([repo(evil("web"), { clone: evil("/tmp/clone"), ci: { command: evil("pnpm") } })], { settings: { ...SETTINGS, tickets: { connector: "markdown", gitIdentity: { name: evil("Ada"), email: evil("a@b") } }, briefs: { dir: evil("/b") } } });
  const member: TeamMember = { name: "e1", kind: "executor", present: true, session: "idle", mission: null, prepare: { state: "failed", fingerprint: FP, at: "x", seconds: 1 } };
  const out = `ok\n${evil("boom")}\n\u001b]0;pwned\u0007done\r\n`;
  const read = arrived({ host: "h", executor: "e1", state: "failed" as const, fingerprint: FP, at: null, seconds: 1, text: out, bytes: out.length });
  const m = projectModel(input(s, { team: arrived([member]), output: { open: true, executor: "e1", reads: new Map([["e1", read]]) } }));
  const texts = [
    ...m.repositories.cards.flatMap((c) => [c.name, c.repo, ...c.rows.flatMap((r) => [r.value, r.detail ?? ""])]),
    ...m.tickets.rows.flatMap((r) => [r.value, r.detail ?? ""]),
    ...(m.executors.output!.body.kind === "text" ? m.executors.output!.body.lines : []),
  ];
  for (const text of texts) assert.ok(!DIRTY.test(text), JSON.stringify(text.slice(0, 40)));
  const card = m.repositories.cards[0]!;
  assert.ok([...card.name].length <= 40);
  assert.ok([...rowOf(card.rows, "repo:" + card.name + ":ci")!.value].length <= 1000);
  assert.ok([...rowOf(card.rows, "repo:" + card.name + ":clone")!.value].length <= 300);
  assert.ok([...rowOf(m.tickets.rows, "identity")!.value].length <= 100 + 3 + 200);
  assert.ok(texts.every((text) => [...text].length <= 1100));
});
