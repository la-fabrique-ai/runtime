// forge connect studio, depuis la machine de l'humain : l'adresse et le jeton,
// le reste lu au Studio. Un faux Studio (fetch) et un faux hôte (project-read,
// studio-write).
import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fakeContext, type ExecRule, type FakeContext } from "../../tests/lib/fake-context.ts";
import { cmdConnect, originOf } from "../src/commands/project/connect-studio.ts";
import { saveHost, type LaptopHost } from "../src/services/host/state.ts";

let dir: string;
// hosts.json lives under XDG_CONFIG_HOME when it is set (the CI runner sets it): every test file gets its own.
const ENV = ["FORGE_HOME", "XDG_CONFIG_HOME", "XDG_DATA_HOME"];
const saved: Record<string, string | undefined> = {};
beforeEach(() => {
  for (const k of ENV) { saved[k] = process.env[k]; delete process.env[k]; }
  dir = mkdtempSync(join(tmpdir(), "forge-connect-"));
  process.env.FORGE_HOME = join(dir, "home");
  mkdirSync(process.env.FORGE_HOME);
  saveHost(HOST);
});
afterEach(() => {
  for (const k of ENV) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; }
  rmSync(dir, { recursive: true, force: true });
});

const HOST: LaptopHost = {
  name: "forge-test", kind: "remote", address: "203.0.113.10", port: 22, user: "alice", admin: "ubuntu",
  adminKey: "/keys/admin", exposure: "public", done: [],
};
const TOKEN = "jiroo_pat_SECRET";

// The Studio answers by path; any other token is refused.
function studio(over: Record<string, unknown> = {}): { send: typeof fetch; seen: string[] } {
  const seen: string[] = [];
  const pages: Record<string, unknown> = {
    "/api/v1/me": { user: { name: "Alice" }, token: { scope: "write" } },
    "/api/v1/backlogs": { backlogs: [{ key: "PLAN", name: "Plan", archivedAt: null }, { key: "OLD", name: "Old", archivedAt: "2026-01-01T00:00:00Z" }] },
    "/api/v1/items": { items: [
      { key: "PLAN-2", title: "Onboarding", status: { category: "in_progress" } },
      { key: "PLAN-5", title: "Shipped", status: { category: "done" } },
      { key: "PLAN-9", title: "Billing", status: { category: "todo" } },
    ], nextCursor: null },
    ...over,
  };
  const send = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input));
    seen.push(url.pathname + url.search);
    if ((init?.headers as Record<string, string>).authorization !== `Bearer ${TOKEN}`) return new Response(null, { status: 401 });
    return new Response(JSON.stringify(pages[url.pathname]), { status: 200 });
  }) as typeof fetch;
  return { send, seen };
}

const hello = (capabilities: string[]): ExecRule => ({ match: "'forge-host' 'rpc'", stdout: `${JSON.stringify({ v: 1, ok: true, data: { protocol: 1, commit: "a".repeat(40), verbs: [], capabilities } })}\n` });

function fakeHost(studioLink: unknown = null, capabilities: string[] = ["studio.write"]): { rules: ExecRule[]; written: unknown[] } {
  const written: unknown[] = [];
  const project = { repositories: { web: { repo: "o/web", deployKey: false, base: null } }, executors: { count: 1, memory: null }, control: { memory: null } };
  return {
    written,
    rules: [
      hello(capabilities),
      { match: "'project-read'", stdout: `${JSON.stringify({ version: 1, project, studio: studioLink })}\n` },
      { match: "'studio-write'", stdout: `${JSON.stringify({ version: 1, connected: true })}\n`, respond: (o) => { written.push(JSON.parse(o?.input ?? "null")); } },
    ],
  };
}
const run = (ctx: FakeContext, send: typeof fetch, ups: string[] = []) =>
  cmdConnect(ctx, ["studio"], { tty: true, fetch: send, teamUp: async (_c, h) => { ups.push(h.name); return 0; } });

test("the URL and the token are enough: one open backlog and one repository are taken, the epic is picked, the token goes on stdin", async () => {
  const h = fakeHost();
  const { send, seen } = studio();
  const ups: string[] = [];
  // a URL without https:// (a page of it), the token, the second open epic.
  const ctx = fakeContext({ rules: h.rules, answers: ["studio.example/backlogs/PLAN", TOKEN, 2] });
  assert.equal(await run(ctx, send, ups), 0);
  assert.deepEqual(h.written, [{ origin: "https://studio.example", backlog: "PLAN", epic: "PLAN-9", repository: "web", token: TOKEN }]);
  assert.ok(seen.some((s) => s.startsWith("/api/v1/items?backlog=PLAN&type=epic")));
  // The done epic is not offered; the token never shows in an argv or in what is said.
  const said = [...ctx.out_lines, ...ctx.err_lines].join("\n");
  assert.ok(said.includes("PLAN-2") && said.includes("PLAN-9") && !said.includes("PLAN-5"));
  assert.ok(!said.includes("SECRET") && !ctx.calls.flat().join(" ").includes("SECRET"));
  assert.deepEqual(ups, ["forge-test"]);
});

test("a token the Studio refuses writes nothing and runs no converge", async () => {
  const h = fakeHost();
  const ups: string[] = [];
  const ctx = fakeContext({ rules: h.rules, answers: ["https://studio.example", "jiroo_pat_WRONG"] });
  await assert.rejects(run(ctx, studio().send, ups), /refused this token/);
  assert.deepEqual(h.written, []);
  assert.deepEqual(ups, []);
});

test("connected already, disconnect sends the removal and converges", async () => {
  const h = fakeHost({ origin: "https://studio.example", backlog: "PLAN", epic: "PLAN-2", repository: "web" });
  const ups: string[] = [];
  const ctx = fakeContext({ rules: h.rules, answers: [2] });
  assert.equal(await run(ctx, studio().send, ups), 0);
  assert.deepEqual(h.written, [{ remove: true }]);
  assert.deepEqual(ups, ["forge-test"]);
});

// GET /me of a Studio with organisations.
const ORG_ME = (slug: string) => ({ "/api/v1/me": { user: { name: "Alice" }, token: { scope: "write" }, organisation: { id: "o", slug, name: "Acme Corp" } } });

test("the token's organisation is said and written with the bridge", async () => {
  const h = fakeHost();
  const ctx = fakeContext({ rules: h.rules, answers: ["https://studio.example", TOKEN, 1] });
  assert.equal(await run(ctx, studio(ORG_ME("acme")).send), 0);
  assert.ok(ctx.out_lines.some((l) => l.includes("Acme Corp")));
  assert.deepEqual(h.written, [{ origin: "https://studio.example", backlog: "PLAN", epic: "PLAN-2", repository: "web", organisation: "acme", token: TOKEN }]);
});

test("a Studio from before organisations connects as before, with no organisation written", async () => {
  const h = fakeHost();
  const ctx = fakeContext({ rules: h.rules, answers: ["https://studio.example", TOKEN, 1] });
  assert.equal(await run(ctx, studio().send), 0);
  assert.equal("organisation" in (h.written[0] as object), false);
});

test("an older host that refuses the organisation gets the bridge without it, and the human is told", async () => {
  const h = fakeHost();
  // The exact refusal of a host from before organisations (released, so frozen).
  const older = { match: "'studio-write'", input: '"organisation"', code: 1,
    stderr: "forge team studio-write reads {origin, backlog, epic, repository, token} or {remove: true} as JSON on stdin\n" };
  const ctx = fakeContext({ rules: [older, ...h.rules], answers: ["https://studio.example", TOKEN, 1] });
  assert.equal(await run(ctx, studio(ORG_ME("acme")).send), 0);
  assert.deepEqual(h.written, [{ origin: "https://studio.example", backlog: "PLAN", epic: "PLAN-2", repository: "web", token: TOKEN }]);
  assert.ok(ctx.err_lines.some((l) => l.includes("forge update")));
});

test("changing the token of a bridge to one of another organisation of the same Studio is refused, nothing written", async () => {
  const h = fakeHost({ origin: "https://studio.example", backlog: "PLAN", epic: "PLAN-2", repository: "web", organisation: "acme" });
  const ups: string[] = [];
  const ctx = fakeContext({ rules: h.rules, answers: [1, "https://studio.example", TOKEN] });
  await assert.rejects(run(ctx, studio(ORG_ME("autre")).send, ups), /organisation autre, not acme/);
  assert.deepEqual(h.written, []);
  assert.deepEqual(ups, []);
});

test("only an HTTPS origin is kept from what is pasted", () => {
  assert.equal(originOf(" https://Studio.example/backlogs/PLAN?x=1 "), "https://studio.example");
  assert.equal(originOf("http://studio.example"), null);
  assert.equal(originOf("https://u:p@studio.example"), null);
});

test("a host without the capability is refused before any question, and nothing is written (rule 5)", async () => {
  for (const capabilities of [[], ["something.else"]]) {
    const h = fakeHost(null, capabilities);
    const ups: string[] = [];
    const ctx = fakeContext({ rules: h.rules, answers: [] });
    await assert.rejects(run(ctx, studio().send, ups), /does not have the Studio bridge.*forge update/);
    assert.deepEqual(h.written, []);
    assert.deepEqual(ups, []);
  }
});
