// The ticket's stack as the host answers it: checked by hand, its branch names
// and its base become git arguments.
import { test } from "node:test";
import assert from "node:assert/strict";
import { parseTicket } from "../src/services/host/stack.ts";

export const REPLY = {
  id: "T-3", title: "Paginate", status: "human-review",
  stacks: [{ repository: "web", base: "origin/main", specDir: null, subtasks: [
    { id: "T-3.1", branch: "agent/T-3.1", text: "The API", pr: null },
    { id: "T-3.2", branch: "agent/T-3.2", text: "The list", pr: null },
  ] }],
  fixes: 0, unfinished: [], spec: "# Spec\n", answers: null, lastQa: null,
};

test("parseTicket picks the stack of the clone's repository", () => {
  const t = parseTicket(REPLY, "web", "forge-local");
  assert.deepEqual([t.id, t.repository, t.base, t.subtasks.map((s) => s.branch)], ["T-3", "web", "origin/main", ["agent/T-3.1", "agent/T-3.2"]]);
});

test("parseTicket refuses a branch that would be an option, a base that is a range, and names the ticket's repository elsewhere", () => {
  const evil = structuredClone(REPLY);
  evil.stacks[0]!.subtasks[1]!.branch = "--upload-pack=x";
  assert.throws(() => parseTicket(evil, "web", "forge-local"), /not a ticket/);
  const range = structuredClone(REPLY);
  range.stacks[0]!.base = "origin/main..HEAD";
  assert.throws(() => parseTicket(range, "web", "forge-local"), /not a ticket/);
  assert.throws(() => parseTicket(REPLY, "api", "forge-local"), /no sub-task in api/);
});

// Relecture de la PR 212 : le dernier verdict absent ou inconnu est illisible,
// jamais « aucune QA » (forge ship livrerait un ko sans demander).
test("parseTicket refuses a reply whose last QA is missing or unknown", () => {
  const { lastQa: _l, ...missing } = REPLY;
  for (const bad of [missing, { ...REPLY, lastQa: "KO" }, { ...REPLY, lastQa: 1 }]) {
    assert.throws(() => parseTicket(bad, "web", "forge-local"), /not a ticket/);
  }
  assert.equal(parseTicket({ ...REPLY, lastQa: "ko" }, "web", "forge-local").lastQa, "ko");
});

// Raison 2 : le commit vu en aperçu devient un argument de git : 40 hexadécimaux ou rien ; et c'est celui de la
// pile du dépôt du clone, jamais celui d'un autre dépôt du ticket.
test("parseTicket reads the commit previewed in the clone's repository only, refuses one that is not a full commit id, and reads an older host as none", () => {
  const withPreviewed = (web: unknown, api?: unknown) => ({ ...REPLY, launch: true, stacks: [
    { ...REPLY.stacks[0]!, previewed: web },
    ...(api === undefined ? [] : [{ repository: "api", base: "origin/main", specDir: null, previewed: api,
      subtasks: [{ id: "T-3.3", branch: "agent/T-3.3", text: "The server", pr: null }] }]),
  ] });
  for (const bad of [withPreviewed("--all"), withPreviewed("abc"), { ...REPLY, launch: "yes" }]) {
    assert.throws(() => parseTicket(bad, "web", "forge-local"), /not a ticket/);
  }
  const A = "a".repeat(40);
  assert.equal(parseTicket(withPreviewed(null, A), "web", "forge-local").previewed, null);
  assert.equal(parseTicket(withPreviewed(null, A), "api", "forge-local").previewed, A);
  const t = parseTicket(REPLY, "web", "forge-local");
  assert.deepEqual([t.previewed, t.launch], [null, false]);
});

// Raison 3 : forge ship demande avant de livrer un commit non vu quand le dépôt du clone a une liste de lancement : la
// liste de ce dépôt, pas celle d'un autre dépôt du ticket ; un hôte d'avant, qui n'en dit qu'une pour le projet, vaut pour tous.
test("parseTicket reads whether the clone's own repository has a launch list, an older host's one answer for all", () => {
  const other = { repository: "api", base: "origin/main", specDir: null, previewed: null, launch: true,
    subtasks: [{ id: "T-3.3", branch: "agent/T-3.3", text: "The server", pr: null }] };
  const reply = { ...REPLY, launch: true, stacks: [{ ...REPLY.stacks[0]!, previewed: null, launch: false }, other] };
  assert.equal(parseTicket(reply, "web", "forge-local").launch, false);
  assert.equal(parseTicket(reply, "api", "forge-local").launch, true);
  assert.equal(parseTicket({ ...REPLY, launch: true }, "web", "forge-local").launch, true);
});
