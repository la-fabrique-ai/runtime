// T-251.2 : une option cochée sur un brief qui n'a pas pu être posée sur un ticket créé depuis lui s'écrit dans le journal du ticket
// (une note de l'orchestrateur : quelle option, quelle raison de la liste fermée) ; un ticket sans option cochée, ou dont les options
// sont posées, n'a aucune ligne. Même banc que `brief-options-console.test.ts` : les deux côtés réels, une horloge donnée.
import { test } from "node:test";
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { REQUEST_WINDOW_MS, writeBriefOptions } from "../host/src/services/briefs/options.ts";
import { parseNotApplied } from "../shared/src/ticket/brief-options-note.ts";
import type { openMarkdownBase } from "../containers/control/src/tickets/markdown-base.ts";
import { create, store, withForge, type Reply } from "./lib/brief-options-forge.ts";

type Base = ReturnType<typeof openMarkdownBase>;
// Les lignes d'options non posées du journal d'un ticket, lues comme la console les lit.
const lines = async (base: Base, r: Reply) =>
  Promise.all((r.tickets as string[]).map(async (ticket) =>
    (await base.listComments({ ticket })).comments.flatMap((c) => (c.author === "orchestrator" && c.kind === "note" ? [parseNotApplied(c.text)] : [])).filter((x) => x !== null)));

test("a brief rewritten since the click: the ticket says the option and that the text changed", async () => {
  await withForge(async ({ d, base, tick }) => {
    await tick(["approve-spec", "launch"]);
    writeFileSync(join(store(), "shop", "mock.md"), "mock, rewritten\n");
    assert.deepEqual(await lines(base, await create(d, "A")), [[{ options: ["approve-spec", "launch"], reason: "rewritten" }]]);
  });
});

test("an option spent by another request: every ticket says it, with the reason", async () => {
  await withForge(async ({ d, base, now, tick }) => {
    await tick(["launch"]);
    assert.deepEqual(await lines(base, await create(d, "A")), [[]]);
    now.at += REQUEST_WINDOW_MS;
    assert.deepEqual(await lines(base, await create(d, "B", "C")), [[{ options: ["launch"], reason: "spent" }], [{ options: ["launch"], reason: "spent" }]]);
  });
});

test("the host cannot retire the entry: nothing is applied and the line says so, without the host's words", async () => {
  await withForge(async ({ d, base, tick }) => {
    await tick(["launch"]);
    d.host = { ...d.host!, spendOptions: async () => { throw new Error("the host says: SECRET-WORDS"); } };
    const r = await create(d, "A");
    assert.deepEqual(await lines(base, r), [[{ options: ["launch"], reason: "not-retired" }]]);
    const id = (r.tickets as string[])[0]!;
    assert.deepEqual(Object.keys((await base.getTicket({ id })).options ?? {}), []);
    assert.ok(!(await base.listComments({ ticket: id })).comments.some((c) => c.text.includes("SECRET-WORDS")));
  });
});

test("a ticket base that keeps no options: the line says so", async () => {
  await withForge(async ({ d, base, tick }) => {
    await tick(["approve-plan"]);
    d.tickets = { ...d.tickets, setTicketOptions: undefined };
    assert.deepEqual(await lines(base, await create(d, "A")), [[{ options: ["approve-plan"], reason: "not-kept" }]]);
  });
});

test("options applied, or none ticked: no line", async () => {
  await withForge(async ({ d, base, tick }) => {
    assert.deepEqual(await lines(base, await create(d, "A")), [[]]);
    await tick(["launch"]);
    assert.deepEqual(await lines(base, await create(d, "B")), [[]]);
    writeBriefOptions(store(), "shop", ["mock.md"], { by: "bob", options: ["launch"] });
    assert.deepEqual(await lines(base, await create(d, "C")), [[]]);
  });
});
