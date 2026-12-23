import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import type { ExecOptions, ExecResult } from "../../../shared/src/system/context.ts";
import { execAdapter, OPS, serveLine } from "../src/tickets/adapter-protocol.ts";
import { openMarkdownBase } from "../src/tickets/markdown-base.ts";
import { fakeContext } from "../../../tests/lib/fake-context.ts";

type Exec = (argv: string[], o?: ExecOptions) => Promise<ExecResult>;

function client(exec: Exec, opts: { credentialFile?: string } = {}) {
  const ctx = fakeContext();
  ctx.exec = exec;
  return execAdapter(ctx, { argv: ["my-adapter", "--x"], ...opts });
}

const fixed = (stdout: string, code = 0): Exec => async () => ({ code, stdout, stderr: "" });

test("un aller-retour createTicket puis getTicket à travers l'adaptateur", async () => {
  const base = openMarkdownBase(mkdtempSync(join(tmpdir(), "proto-")));
  const c = client(async (_a, o) => ({ code: 0, stdout: (await serveLine(base, o!.input!)) + "\n", stderr: "" }));
  const t = await c.createTicket({ title: "a", description: "d", repositories: [{ name: "api", base: "main" }] });
  assert.deepEqual(await c.getTicket({ id: t.id }), t);
  assert.equal((await c.listTickets({})).tickets.length, 1);
});

test("serveLine refuse les lignes et les opérations invalides, sans pile", async () => {
  const base = openMarkdownBase(mkdtempSync(join(tmpdir(), "proto-")));
  for (const line of ['{"op":"constructor","args":{}}', '{"op":"__proto__","args":{}}', '{"op":"getTicket","args":[]}', "not json"]) {
    const r = JSON.parse(await serveLine(base, line));
    assert.equal(r.ok, false);
    assert.doesNotMatch(r.error, /\n\s+at /);
  }
  assert.ok(OPS.includes("getTicket") && OPS.length === 29);
});

test("une erreur inattendue ne donne que internal error", async () => {
  const base = openMarkdownBase(mkdtempSync(join(tmpdir(), "proto-")));
  base.getTicket = async () => { throw new Error("secret /home/x"); };
  assert.deepEqual(JSON.parse(await serveLine(base, '{"op":"getTicket","args":{"id":"T-1"}}')), { ok: false, error: "internal error" });
});

const bogus = '{"ok":true,"result":{"id":"T-1","title":"a","description":"","status":"bogus","priority":1,"repositories":[]}}';
for (const [name, exec] of [
  ["code 1", fixed("", 1)],
  ["timeout", async () => ({ code: 124, stdout: "", stderr: "", timedOut: true })],
  ["objet vide", fixed("{}")],
  ["deux lignes", fixed('{"ok":true,"result":1}\n{"ok":true,"result":2}\n')],
  ["résultat invalide", fixed(bogus)],
] as [string, Exec][]) {
  test(`un adaptateur en échec : ${name}`, async () => {
    await assert.rejects(client(exec).getTicket({ id: "T-1" }), (e: Error) => e.message.startsWith("adapter my-adapter:"));
  });
}

test("le message d'erreur de l'adaptateur est borné et nettoyé", async () => {
  const line = JSON.stringify({ ok: false, error: "bad\u001b[31m" + "x".repeat(900) });
  await assert.rejects(client(fixed(line)).getTicket({ id: "T-1" }), (e: Error) => e.message.length < 600 && !e.message.includes("\u001b"));
});

test("le fichier d'identifiants passe par l'environnement, pas par la requête", async () => {
  let seen: ExecOptions | undefined;
  const c = client(async (_a, o) => { seen = o; return { code: 0, stdout: '{"ok":true,"result":{"tickets":[],"problems":[]}}', stderr: "" }; }, { credentialFile: "/run/cred" });
  await c.listTickets({});
  assert.equal(seen!.env!.FORGE_ADAPTER_CREDENTIAL_FILE, "/run/cred");
  assert.ok(!seen!.input!.includes("/run/cred"));
  assert.equal(seen!.timeoutMs, 30_000);
});

test("une liste dont un ticket est invalide est refusée", async () => {
  const line = '{"ok":true,"result":{"tickets":[{}],"problems":[]}}';
  await assert.rejects(client(fixed(line)).listTickets({}), (e: Error) => e.message.startsWith("adapter "));
});

test("an adapter killed for an output past the cap says so", async () => {
  await assert.rejects(client(async () => ({ code: 137, stdout: "", stderr: "", tooLarge: true })).getTicket({ id: "T-1" }),
    /larger than 16 MiB/);
});

// T-15 : la priorité change par une opération facultative.
test("setTicketPriority: sent as such; an adapter that does not know it gives undefined, any other failure throws", async () => {
  let sent = "";
  const ticket = await openMarkdownBase(mkdtempSync(join(tmpdir(), "proto-"))).createTicket({
    title: "t", description: "", priority: 2, repositories: [{ name: "api", base: "main" }],
  });
  const ok = await client(async (_a, o) => { sent = o?.input ?? ""; return { code: 0, stdout: JSON.stringify({ ok: true, result: ticket }) + "\n", stderr: "" }; })
    .setTicketPriority!({ id: "T-1", priority: 2 });
  assert.deepEqual(JSON.parse(sent), { op: "setTicketPriority", args: { id: "T-1", priority: 2 } });
  assert.equal(ok.priority, 2);
  assert.equal(await client(fixed('{"ok":false,"error":"unknown op \\"setTicketPriority\\""}')).setTicketPriority!({ id: "T-1", priority: 2 }), undefined);
  await assert.rejects(client(fixed('{"ok":false,"error":"the tool is down"}')).setTicketPriority!({ id: "T-1", priority: 2 }), /the tool is down/);
});

// Plan b des briefs, tâche 3 : l'opération facultative briefWritten.
test("briefWritten: sent with its set, path and text; an adapter that does not know it is not an error", async () => {
  let sent = "";
  await client(async (_a, o) => { sent = o!.input!; return { code: 0, stdout: '{"ok":true,"result":null}', stderr: "" }; })
    .briefWritten!({ set: "shop", path: "notes/a.md", text: "# A\n" });
  assert.deepEqual(JSON.parse(sent), { op: "briefWritten", args: { set: "shop", path: "notes/a.md", text: "# A\n" } });
  await client(fixed('{"ok":false,"error":"unknown op \\"briefWritten\\""}')).briefWritten!({ set: "shop", path: "a.md", text: "x" });
  await assert.rejects(client(fixed('{"ok":false,"error":"the tool is down"}')).briefWritten!({ set: "shop", path: "a.md", text: "x" }),
    /adapter my-adapter: the tool is down/);
  // The Markdown base has no briefWritten: served, it answers unknown op.
  const base = openMarkdownBase(mkdtempSync(join(tmpdir(), "forge-proto-")));
  assert.equal(base.briefWritten, undefined);
  assert.deepEqual(JSON.parse(await serveLine(base, JSON.stringify({ op: "briefWritten", args: { set: "s", path: "a.md", text: "x" } }))),
    { ok: false, error: 'unknown op "briefWritten"' });
});

// #240, lot 4 : la préparation et les versions passent par le protocole.
test("the preparation's five operations are in the protocol; a phase outside the vocabulary is refused, null is no preparation", async () => {
  for (const op of ["getPreparation", "setPreparation", "addRevision", "listRevisions", "approveRevision"]) assert.ok((OPS as string[]).includes(op), op);
  const prep = { ticket: "T-1", phase: "interview", at: "2026-12-04T09:00:00.000Z", openedBy: null, interviewEndedAt: null, pilotReadAt: null, pilotWroteAt: null };
  assert.deepEqual(await client(fixed(JSON.stringify({ ok: true, result: prep }))).getPreparation({ ticket: "T-1" }), prep);
  assert.equal(await client(fixed('{"ok":true,"result":null}')).getPreparation({ ticket: "T-1" }), null);
  await assert.rejects(client(fixed(JSON.stringify({ ok: true, result: { ...prep, phase: "drafting" } }))).getPreparation({ ticket: "T-1" }),
    (e: Error) => e.message.startsWith("adapter my-adapter: invalid result for getPreparation"));
});
