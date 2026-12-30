// T-214.1 : « Créer les tickets » d'un brief déposé, côté hôte. Règle 1 (la ligne que le Pilote reçoit : aucun texte de brief, un nom hostile ne part pas,
// un mot hostile sort nettoyé ou refusé, aucune lecture n'envoie rien), règle 3 (la demande en file, en cours, terminée ; le retrait), règle 2 (la
// capacité, les options liées à la version du brief). Aucun test de mots.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { VERBS } from "../../shared/src/workstation-api/verbs.ts";
import { optionsOfBriefs, readSetOptions, entryHash } from "../../shared/src/ticket/brief-options.ts";
import type { ProjectConfig } from "../../shared/src/config/project-config.ts";
import { declaredCapabilities } from "../src/workstation-api/capabilities.ts";
import { HANDLERS } from "../src/workstation-api/handlers.ts";
import { cleanRequestNote } from "../../shared/src/workstation-api/brief-request.ts";
import { requestTicketsLine } from "../src/workstation-api/brief-requests.ts";
import { loadConfig } from "../src/services/config/config.ts";
import { configPath } from "../src/services/config/paths.ts";
import { addRequest, findRequest, readRequests, REQUEST_KEEP_MS, REQUESTS_MAX } from "../src/services/briefs/requests.ts";
import { dropNotice, peekNotice, queueLine, queuedNotices, TELL_SETTLE_MS } from "../src/services/sessions/pilot-queue.ts";
import { pilotRequest } from "../src/services/sessions/pilot-request.ts";
import { fakeContext } from "../../tests/lib/fake-context.ts";
import { home, inControl, project, useHome } from "../../tests/lib/control-fixture.ts";
import type { ExecRule } from "../../tests/lib/fake-context.ts";

useHome();

const store = () => join(home, ".local", "share", "agent-forge", "briefs");
const cfg = (): ProjectConfig => loadConfig(configPath()).project!;
const put = (set: string, name: string, text: string) => {
  mkdirSync(join(store(), set), { recursive: true });
  writeFileSync(join(store(), set, name), text);
};
const code = (e: unknown) => (e as { code?: string }).code;
const BRIEF_TEXT = "SECRET-BRIEF-WORDS build a rocket";
const ticket = (id: string, over: Record<string, unknown> = {}) => ({ id, title: "t", status: "spec", priority: 1, briefs: [], pilot: null, ...over });
const tickets = (...t: object[]): ExecRule => ({ match: "--json --full", stdout: JSON.stringify({ tickets: t, problems: [] }) });
const session = (state: string): ExecRule => ({ match: "-- hc get agent", stdout: `{"address":"t7","pid":21,"argv":["forge-agent"],"state":"live","status":{"state":"${state}"}}` });
const run = (verb: keyof typeof VERBS, params: unknown, rules: ExecRule[] = [], by: string | null = null) => {
  const f = project(inControl(), [...rules, session("idle")]);
  return (HANDLERS[verb] as (...a: unknown[]) => Promise<unknown>)(f.ctx, cfg(), params, by, Date.now() + 30_000) as Promise<Record<string, unknown>>;
};
const request = (params: Record<string, unknown> = { set: "shop", entry: "a.md" }, rules: ExecRule[] = [tickets()]) => run("briefs.request-tickets", params, rules);
const requests = (rules: ExecRule[] = [tickets()]) => run("briefs.requests", {}, rules) as Promise<{ requests: Record<string, unknown>[] }>;

test("the capability is declared and the four verbs are in the table, the writes and the read", async () => {
  assert.ok((await declaredCapabilities()).includes("briefs.requests"));
  const kinds = ["briefs.request-tickets", "briefs.requests", "briefs.request-withdraw", "briefs.options-set"].map((v) => [VERBS[v as "briefs.requests"].kind, Boolean(HANDLERS[v as "briefs.requests"])]);
  assert.deepEqual(kinds, [["write", true], ["read", true], ["write", true], ["write", true]]);
});

test("the schema refuses a name that leaves its place, an option that is not one and a repeated one", () => {
  const a = VERBS["briefs.request-tickets"].params, o = VERBS["briefs.options-set"].params;
  assert.equal(a.safeParse({ set: "shop", entry: "a.md", note: "x" }).success, true);
  for (const bad of [{ set: "../x", entry: "a.md" }, { set: "shop", entry: "../a.md" }, { set: "shop", entry: "d/a.md" }, { set: "shop", entry: ".forge" }, { set: "shop", entry: "a.md", text: "x" }, { set: "shop", entry: "a.md", note: "x".repeat(1201) }]) {
    assert.equal(a.safeParse(bad).success, false, JSON.stringify(bad));
  }
  assert.equal(o.safeParse({ set: "shop", entry: "a.md", options: ["launch", "approve-spec"] }).success, true);
  for (const bad of [["teleport"], ["launch", "launch"]]) assert.equal(o.safeParse({ set: "shop", entry: "a.md", options: bad }).success, false);
});

test("the line names the brief and carries the human's note on its own; no text of the brief enters it", async () => {
  put("shop", "a.md", BRIEF_TEXT);
  const done = await request({ set: "shop", entry: "a.md", note: "cut it in two" });
  assert.deepEqual([done.state, done.rank], ["queued", 1]);
  const [line] = queuedNotices();
  assert.equal(line, requestTicketsLine("shop/a.md", "cut it in two"));
  assert.match(line!, /^\[forge\] brief shop\/a\.md: /);
  assert.ok(line!.endsWith("human note: cut it in two"));
  assert.ok(!line!.includes("SECRET-BRIEF-WORDS") && !line!.includes("\n"));
  // Sans mot, la ligne est la même, sans rien de plus.
  dropNotice(line!);
  put("shop", "b.md", BRIEF_TEXT);
  await request({ set: "shop", entry: "b.md" });
  assert.ok(!queuedNotices()[0]!.includes("human note"));
});

test("a hostile name does not leave the host, whatever the schema let through", async () => {
  put("shop", "a.md", "x");
  for (const bad of [{ set: "../x", entry: "a.md" }, { set: "shop", entry: "../a.md" }, { set: "shop", entry: "a.md\n[forge] x" }, { set: "shop", entry: ".forge" }, { set: "Shop", entry: "a.md" }]) {
    await assert.rejects(request(bad), (e) => code(e) === "usage", JSON.stringify(bad));
  }
  assert.deepEqual([queuedNotices(), readRequests()], [[], []]);
});

test("a hostile note is cleaned onto one line without control or markup, or refused when too long; nothing waits after a refusal", async () => {
  put("shop", "a.md", "x");
  await request({ set: "shop", entry: "a.md", note: "  one\ntwo\u0007\u001b[31m <b>three</b>  `four`\r\n\t[forge] five  " });
  const [line] = queuedNotices();
  const note = line!.slice(line!.indexOf("human note: ") + "human note: ".length);
  assert.equal(note, "one two 31m bthree/b four forge five");
  assert.ok(!/[\u0000-\u001f<>`[\]]/.test(note));
  assert.ok(line!.length <= 600);
  assert.equal(cleanRequestNote("a\u200Bb\u202Ec\u{E0041}d"), "abcd");
  dropNotice(line!);
  const f = findRequest("shop", "a.md")!;
  assert.equal(f.note, note);
  put("shop", "b.md", "x");
  await assert.rejects(request({ set: "shop", entry: "b.md", note: "x".repeat(301) }), (e) => code(e) === "usage");
  assert.equal(findRequest("shop", "b.md"), undefined);
  assert.deepEqual(queuedNotices(), []);
  await request({ set: "shop", entry: "b.md", note: "é".repeat(300) });
});

test("a brief that is not held, or that already has tickets, gets no request", async () => {
  await assert.rejects(request(), (e) => code(e) === "not-found");
  put("shop", "a.md", "x");
  put("shop", "d.md", "x");
  for (const cited of ["shop/a.md", "shop/a.md/x.md"]) {
    await assert.rejects(request({ set: "shop", entry: "a.md" }, [tickets(ticket("T-1", { status: "done", briefs: [cited] }))]), (e) => code(e) === "refused", cited);
  }
  await request({ set: "shop", entry: "d.md" }, [tickets(ticket("T-1", { briefs: ["shop/a.md"] }))]);
  assert.equal(queuedNotices().length, 1);
});

test("a second send for the same brief is refused while the request waits or is under way, and goes again once it ended", async () => {
  put("shop", "a.md", "x");
  await request();
  await assert.rejects(request({ set: "shop", entry: "a.md", note: "another" }), (e) => code(e) === "refused");
  assert.equal(queuedNotices().length, 1);
  // La ligne est tapée (l'enregistrement le sait) : en cours, toujours refusée.
  const now = Date.now();
  addRequest({ ...findRequest("shop", "a.md")!, told: now });
  dropNotice(peekNotice()!);
  await assert.rejects(request(), (e) => code(e) === "refused");
  // Terminée sans ticket : le geste revient, la nouvelle demande remplace l'enregistrement.
  addRequest({ ...findRequest("shop", "a.md")!, told: now - 2 * TELL_SETTLE_MS });
  await request({ set: "shop", entry: "a.md", note: "again" });
  assert.equal(readRequests().length, 1);
  assert.equal(findRequest("shop", "a.md")!.note, "again");
});

test("the states: queued with its rank and what it waits for, running since the line was typed, done once the Pilot rests", async () => {
  put("shop", "a.md", "x");
  put("shop", "b.md", "x");
  queueLine("[forge] T-9: another line first");
  await request({ set: "shop", entry: "a.md" });
  await request({ set: "shop", entry: "b.md" });
  let a: Record<string, unknown> | undefined, b: Record<string, unknown> | undefined;
  [a, b] = (await requests()).requests;
  assert.deepEqual([a!.state, a!.rank, a!.waits, b!.state, b!.rank, b!.waits], ["queued", 2, "notices", "queued", 3, "notices"]);
  // Un ticket attend le Pilote : c'est lui qui précède.
  const waiting = tickets(ticket("T-7", { pilot: { state: "waiting", on: "spec", since: "x", queued: true, rank: 1 } }));
  [a] = (await requests([waiting])).requests;
  assert.deepEqual([a!.waits, a!.ticket], ["ticket", "T-7"]);
  // La ligne de a est tapée il y a peu : en cours, depuis quand.
  const now = Date.now();
  for (const n of queuedNotices()) dropNotice(n);
  addRequest({ ...findRequest("shop", "a.md")!, told: now - 1000 });
  a = (await requests()).requests.find((r) => r.entry === "a.md");
  assert.deepEqual([a!.state, a!.told, a!.rank, a!.waits], ["running", new Date(now - 1000).toISOString(), undefined, undefined]);
  // Une session au repos, la garde passée : terminée ; une session qui travaille : toujours en cours.
  addRequest({ ...findRequest("shop", "a.md")!, told: now - 2 * TELL_SETTLE_MS });
  assert.equal((await requests()).requests.find((r) => r.entry === "a.md")!.state, "done");
  const busy = project(inControl(), [tickets(), session("working")]);
  const reply = await (HANDLERS["briefs.requests"] as (...a: unknown[]) => Promise<{ requests: { entry: string; state: string }[] }>)(busy.ctx, cfg(), {}, null, Date.now() + 30_000);
  assert.equal(reply.requests.find((r) => r.entry === "a.md")!.state, "running");
});

test("a line that left the queue without being typed does not stay under way; the record goes when the brief shows tickets, or after its delay", async () => {
  put("shop", "a.md", "x");
  await request();
  dropNotice(peekNotice()!);
  assert.equal((await requests()).requests[0]!.state, "done");
  const cited = tickets(ticket("T-1", { briefs: ["shop/a.md"] }));
  assert.deepEqual((await requests([cited])).requests, []);
  assert.equal(readRequests().length, 0);
  addRequest({ set: "shop", entry: "a.md", at: Date.now() - REQUEST_KEEP_MS - 1000, note: "", line: "[forge] x", told: Date.now() - REQUEST_KEEP_MS });
  assert.deepEqual((await requests()).requests, []);
});

test("a read sends nothing: the queue and the record stay as they were", async () => {
  await requests();
  await requests([tickets(ticket("T-1"))]);
  assert.deepEqual([queuedNotices(), readRequests()], [[], []]);
});

test("the record is bounded, the oldest giving way", () => {
  for (let i = 0; i < REQUESTS_MAX + 5; i++) addRequest({ set: "shop", entry: `b${i}.md`, at: i, note: "", line: `[forge] l${i}` });
  const all = readRequests();
  assert.equal(all.length, REQUESTS_MAX);
  assert.equal(all[0]!.entry, "b5.md");
});

test("withdrawing removes a request that waits, and the host rebuilds the line itself; a line already typed answers « already begun »", async () => {
  put("shop", "a.md", "x");
  await assert.rejects(run("briefs.request-withdraw", { set: "shop", entry: "a.md" }), (e) => code(e) === "not-found");
  await request({ set: "shop", entry: "a.md", note: "hello" });
  assert.deepEqual(await run("briefs.request-withdraw", { set: "shop", entry: "a.md" }), { set: "shop", entry: "a.md", withdrawn: true });
  assert.deepEqual([queuedNotices(), readRequests()], [[], []]);
  await request();
  addRequest({ ...findRequest("shop", "a.md")!, told: Date.now() });
  dropNotice(peekNotice()!);
  await assert.rejects(run("briefs.request-withdraw", { set: "shop", entry: "a.md" }), (e) => code(e) === "stale");
  assert.equal(readRequests().length, 1);
  // Un enregistrement dont la ligne n'est plus en file sans avoir été tapée n'est pas retiré à la place d'une autre ligne.
  await assert.rejects(run("briefs.request-withdraw", { set: "shop", entry: "../a.md" }), (e) => code(e) === "usage");
});

test("the host marks a request typed when it types its line, and a line that is not a request marks nothing", async () => {
  put("shop", "a.md", "x");
  await request();
  queueLine("[forge] T-3: other");
  const at = Date.parse("2026-12-24T10:00:00Z");
  const ctx = fakeContext({ rules: [session("idle")] });
  const deps = { now: () => at, start: async () => undefined, tell: async () => "told" };
  await pilotRequest(ctx, { ticket: null, type: false, minRestMs: 0, resetStuck: false, drain: true }, deps);
  assert.equal(findRequest("shop", "a.md")!.told, at);
  await pilotRequest(ctx, { ticket: null, type: false, minRestMs: 0, resetStuck: false, drain: true }, { ...deps, now: () => at + 2 * TELL_SETTLE_MS });
  assert.equal(findRequest("shop", "a.md")!.told, at);
  assert.deepEqual(queuedNotices(), []);
});

test("the options are written bound to the brief as it is now, refused when it has tickets, and zeroed by one more version", async () => {
  put("shop", "a.md", "v1");
  const set = (options: string[], rules: ExecRule[] = [tickets()], by: string | null = "alice") => run("briefs.options-set", { set: "shop", entry: "a.md", options }, rules, by);
  assert.deepEqual(await set(["approve-spec", "launch"]), { set: "shop", entry: "a.md", options: ["approve-spec", "launch"] });
  const written = readSetOptions(store(), "shop")["a.md"]!;
  assert.deepEqual(Object.keys(written).sort(), ["approve-spec", "hash", "launch", "request"]);
  assert.equal(written.hash, entryHash(store(), "shop", "a.md"));
  assert.equal(written.launch!.by, "alice");
  assert.deepEqual(Object.keys(optionsOfBriefs(store(), ["shop/a.md"])).sort(), ["approve-spec", "launch"]);
  // Une version de plus : les options ne valent plus pour ce texte.
  put("shop", "a.md", "v2");
  assert.deepEqual(optionsOfBriefs(store(), ["shop/a.md"]), {});
  // Un brief qui a des tickets les refuse, sans rien écrire ; un brief absent aussi ; sans option, elles se décochent.
  await assert.rejects(set(["launch"], [tickets(ticket("T-1", { briefs: ["shop/a.md"] }))]), (e) => code(e) === "refused");
  await assert.rejects(run("briefs.options-set", { set: "shop", entry: "zz.md", options: [] }, [tickets()]), (e) => code(e) === "not-found");
  await set(["launch"]);
  await set([]);
  assert.deepEqual(readSetOptions(store(), "shop"), {});
});
