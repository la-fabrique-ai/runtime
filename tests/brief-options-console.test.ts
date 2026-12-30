// T-251.1 : les options cochées dans la console (`briefs.options-set`) arrivent sur les tickets que « Créer les tickets » fait naître.
// Les deux côtés sont les vrais, et le fil entre eux aussi : ce que l'hôte écrit, ce que l'orchestrateur lit et redemande, ce que le
// verbe `brief-options-spent` de l'hôte retire, par un vrai socket. Un faux qui répond « retiré » ne reproduirait pas la panne
// (le verbe n'avait pas de lecture : l'hôte le prenait pour `status`, et le nombre retiré arrivait à 0).
import { test } from "node:test";
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { REQUEST_WINDOW_MS, writeBriefOptions } from "../host/src/services/briefs/options.ts";
import { create, file, optionsOf, store, T0, withForge } from "./lib/brief-options-forge.ts";

test("an option ticked in the console is on the ticket created from the brief, with its author and time", async () => {
  await withForge(async ({ d, base, logs, tick: tickOptions }) => {
    await tickOptions(["launch"]);
    const r = await create(d, "A");
    const t = await base.getTicket({ id: (r.tickets as string[])[0]! });
    assert.deepEqual([t.options?.launch?.by, Object.keys(t.options ?? {})], ["alice", ["launch"]], logs.join("\n"));
    assert.match(t.options!.launch!.at, /^\d{4}-/);
  });
});

test("the options of the request go to every ticket of it, in one call and in two", async () => {
  await withForge(async ({ d, base, now, tick: tickOptions }) => {
    await tickOptions(["approve-spec", "launch"]);
    assert.deepEqual(await optionsOf(base, await create(d, "A", "B")), [["approve-spec", "launch"], ["approve-spec", "launch"]]);
    now.at += 5 * 60_000;
    assert.deepEqual(await optionsOf(base, await create(d, "C")), [["approve-spec", "launch"]]);
    assert.equal(file()["mock.md"]!.spent, new Date(T0).toISOString());
  });
});

test("a ticket created after the request is over gets nothing, and the entry is gone", async () => {
  await withForge(async ({ d, base, now, tick: tickOptions }) => {
    await tickOptions(["launch"]);
    await create(d, "A");
    now.at += REQUEST_WINDOW_MS;
    assert.deepEqual(await optionsOf(base, await create(d, "B")), [[]]);
    assert.deepEqual(file(), {});
  });
});

test("a later call does not lengthen the request: the window runs from the first spend", async () => {
  await withForge(async ({ d, base, now, tick: tickOptions }) => {
    await tickOptions(["launch"]);
    await create(d, "A");
    now.at += REQUEST_WINDOW_MS - 1000;
    assert.deepEqual(await optionsOf(base, await create(d, "B")), [["launch"]]);
    now.at += 2000;
    assert.deepEqual(await optionsOf(base, await create(d, "C")), [[]]);
  });
});

test("a brief rewritten between the click and the creation gets no option", async () => {
  await withForge(async ({ d, base, logs, tick: tickOptions }) => {
    await tickOptions(["launch"]);
    writeFileSync(join(store(), "shop", "mock.md"), "mock, rewritten\n");
    assert.deepEqual(await optionsOf(base, await create(d, "A")), [[]]);
    assert.ok(logs.some((l) => l.includes("not the text that was sent")));
  });
});

test("an entry left on the host is no use to a new ticket once the request is over, and a new click starts again", async () => {
  await withForge(async ({ d, base, now, tick: tickOptions }) => {
    await tickOptions(["launch"]);
    await create(d, "A");
    now.at += 3 * REQUEST_WINDOW_MS;
    assert.deepEqual(await optionsOf(base, await create(d, "B")), [[]]);
    writeBriefOptions(store(), "shop", ["mock.md"], { by: "alice", options: ["launch"], request: true });
    assert.deepEqual(await optionsOf(base, await create(d, "C")), [["launch"]]);
  });
});

test("the options of a push keep their behaviour: spent at the first call, whatever the clock", async () => {
  await withForge(async ({ d, base, now }) => {
    writeBriefOptions(store(), "shop", ["mock.md"], { by: "bob", options: ["launch"] });
    assert.deepEqual(await optionsOf(base, await create(d, "A")), [["launch"]]);
    assert.deepEqual(file(), {});
    now.at += 1000;
    assert.deepEqual(await optionsOf(base, await create(d, "B")), [[]]);
  });
});
