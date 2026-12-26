// T-181.3 : forge ship et les captures de la QA, avec un faux hôte et un faux gh (il n'y a pas de gh dans un exécuteur : la recette réelle
// est celle du mainteneur). Ce qui est protégé : un geste vers l'extérieur ne part qu'après la question et un oui ; un non, un gh ancien
// ou une panne livrent sans image ; la section « Captures » est ajoutée par le programme après les contrôles du texte, et une légende n'y
// devient jamais du Markdown actif ; chaque capture va vers SA pull request, celle sans sous-tâche vers le sommet.
import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { cmdShip } from "../src/commands/git/ship.ts";
import { fetchAgents } from "../src/commands/git/fetch.ts";
import { saveHost } from "../src/services/host/state.ts";
import { AUTHOR_LINE } from "../../shared/src/safe-text/pr-text.ts";
import type { ExecRule, FakeContext } from "../../tests/lib/fake-context.ts";
import { createLayout, git, hybridContext, type Layout } from "../../tests/lib/git-layout.ts";
import { fakeGh, readsImages, readsTicket, idOf, type Shot } from "./captures-fixture.ts";

const T = "web", OR = "acme/widgets";
const ENV = ["FORGE_HOME", "XDG_CONFIG_HOME", "XDG_DATA_HOME", "FORGE_SSH_DIR", "LIMA_HOME"];
const saved: Record<string, string | undefined> = {};
let tmp: string;
let layout: Layout;
beforeEach(() => {
  for (const k of ENV) { saved[k] = process.env[k]; delete process.env[k]; }
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), "forge-ship-captures-"));
  process.env.FORGE_HOME = tmp;
  saveHost({ name: "forge-local", kind: "remote", address: "203.0.113.10", port: 22, user: "alice", admin: "ubuntu", adminKey: "/keys/admin", exposure: "public", done: [] });
  layout = createLayout(T, OR);
  let below = "main";
  for (const [task, file] of [["T-1.1", "a.txt"], ["T-1.2", "b.txt"]] as const) {
    git(layout.container, "branch", `agent/${task}`, below);
    layout.commit(layout.container, `agent/${task}`, file);
    below = `agent/${task}`;
  }
});
afterEach(() => {
  for (const k of ENV) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; }
  fs.rmSync(tmp, { recursive: true, force: true });
  layout.cleanup();
});

const url = (n: number) => `https://github.com/${OR}/pull/${n}`;
const ticket = (proposals: object[] = []): ExecRule => ({
  match: "'forge-host' 'team' 'ticket' 'T-1'",
  stdout: JSON.stringify({
    id: "T-1", title: "Paginate", status: "human-review",
    stacks: [{ repository: T, base: "origin/main", specDir: null, previewed: null, subtasks: ["The API", "The list"].map((text, i) => ({ id: `T-1.${i + 1}`, branch: `agent/T-1.${i + 1}`, text, pr: null })) }],
    fixes: 0, unfinished: [], spec: null, answers: null, lastQa: null, prProposals: proposals.map((p) => ({ comment: "c", at: "2026-12-26T10:00:00Z", ...p })),
  }),
});
const base: ExecRule[] = [
  { match: "'forge-host' 'team' 'for-repo'", stdout: "web\n" }, { match: "'forge-host' 'team' 'task-base'", stdout: "" },
  { match: "'forge-host' 'team' 'repositories'", stdout: `${JSON.stringify({ version: 1, repositories: [{ name: "web", repo: OR, deployKey: false, base: "main" }] })}\n` },
];

// Answers, in order: the question about the captures (when it is asked), then the signing question. The text questions are auto-answered.
function context(rules: ExecRule[], answers: number[], tty = true): FakeContext {
  const ctx = hybridContext({ rules: [...base, ...rules], answers, tty });
  const pick = ctx.prompt.pick.bind(ctx.prompt);
  ctx.prompt.pick = (label, items, initial) => label.startsWith("Text of ") ? (ctx.err_lines.push(`${label}> auto`), Promise.resolve(1)) : pick(label, items, initial);
  return ctx;
}
const SHOTS: Shot[] = [{ n: 1, caption: "The list at 1280", subtask: "T-1.1" }, { n: 2, caption: "The empty state", subtask: null }];
const urls = { "agent/T-1.1": url(1), "agent/T-1.2": url(2) };
async function ship(ctx: FakeContext, captures?: "yes" | "no") {
  await fetchAgents(hybridContext({ rules: base }), { cwd: layout.clone });
  return cmdShip(ctx, "T-1", { cwd: layout.clone, sign: false, ...(captures === undefined ? {} : { captures }) });
}
const question = (ctx: FakeContext) => ctx.err_lines.filter((l) => l.startsWith("Upload "));
const edits = (ctx: FakeContext) => ctx.calls.filter((c) => c[0] === "gh" && c[1] === "pr" && c[2] === "edit");
const shipped = (ctx: FakeContext) => ctx.calls.some((c) => c.join(" ").includes("'forge-host' 'team' 'shipped' 'T-1'"));

test("the question comes first, names how many go and where, and a yes puts each image in ITS pull request, the one without a sub-task in the top's", async () => {
  const gh = fakeGh({ ownerRepo: OR, urls });
  const ctx = context([readsTicket("T-1", SHOTS), readsImages(), ticket(), ...gh.rules], [1, 1]);
  assert.equal(await ship(ctx), 0);
  assert.deepEqual(question(ctx), ["Upload 2 images to acme/widgets?> [yes | no]"]);
  assert.ok(ctx.out_lines.some((l) => l === "  agent/T-1.1: 1 image") && ctx.out_lines.some((l) => l === "  agent/T-1.2: 1 image"), ctx.out_lines.join("\n"));
  // The question precedes the signing question and every push.
  const at = (f: (l: string) => boolean) => ctx.err_lines.findIndex(f);
  assert.ok(at((l) => l.startsWith("Upload ")) < at((l) => l.startsWith("Sign and push ")));
  assert.equal(edits(ctx).length, 2);
  const forPr = (u: string) => edits(ctx).find((e) => e[3] === u)!;
  assert.deepEqual(forPr(url(1)).filter((a, i, all) => all[i - 1] === "--attach"), [`./${idOf(1)}.png`]);
  assert.deepEqual(forPr(url(2)).filter((a, i, all) => all[i - 1] === "--attach"), [`./${idOf(2)}.png`]);
  // gh runs where the cache keeps the files, never in the clone: nothing of the image touches git.
  assert.equal(git(layout.clone, "status", "--porcelain"), "");
  assert.ok(shipped(ctx));
});

test("the section is added by the program after the checks: the agent's remote image is a link, ours stays an image, the author line stays last", async () => {
  const gh = fakeGh({ ownerRepo: OR, urls });
  const proposal = { subtask: "T-1.1", title: "The API", body: "Before ![x](https://evil.example/pixel.png)" };
  const ctx = context([readsTicket("T-1", SHOTS), readsImages(), ticket([proposal]), ...gh.rules], [1, 1]);
  assert.equal(await ship(ctx), 0);
  const body = gh.bodies.get(url(1))!;
  assert.ok(!body.includes("![x](https://evil.example"), body);
  assert.match(body, /!\[capture 1\]\(https:\/\/github\.com\/user-attachments\/assets\/[0-9a-f]+\)/);
  assert.match(body, /### Captures/);
  assert.ok(body.trimEnd().endsWith(AUTHOR_LINE), body);
  assert.ok(body.indexOf("### Captures") < body.indexOf(AUTHOR_LINE));
});

test("a legend is a text of an agent: it comes out as plain letters in a code span, never a link, an image, a mention or a reference", async () => {
  const hostile = "[click](http://evil.example) ![i](https://evil.example/i.png) @maintainer closes #12 <img src=x> `code` https://evil.example/a javascript:alert(1)";
  const gh = fakeGh({ ownerRepo: OR, urls });
  const ctx = context([readsTicket("T-1", [{ n: 1, caption: hostile, subtask: null }]), readsImages(), ticket(), ...gh.rules], [1, 1]);
  assert.equal(await ship(ctx), 0);
  const body = gh.bodies.get(url(2))!;
  const legendLine = body.split("\n").find((l) => l.startsWith("`") && l.endsWith("`"))!;
  assert.ok(legendLine !== undefined, body);
  const inner = legendLine.slice(1, -1);
  assert.doesNotMatch(inner, /[\[\]()<>!@#*_`\\]|:\/\//);
  // Only the one image of ours is in the section.
  assert.equal([...body.matchAll(/!\[/g)].length, 1);
});

test("a no ships without images: nothing is uploaded, gh is not asked to attach, the pull requests are open and the ticket is shipped", async () => {
  const gh = fakeGh({ ownerRepo: OR, urls });
  const ctx = context([readsTicket("T-1", SHOTS), readsImages(), ticket(), ...gh.rules], [2, 1]);
  assert.equal(await ship(ctx), 0);
  assert.equal(edits(ctx).length, 0);
  assert.ok(!ctx.calls.some((c) => c.includes("--attach")));
  assert.ok(!gh.bodies.get(url(1))!.includes("Captures"));
  assert.ok(shipped(ctx));
});

test("without a terminal, no question can be answered: nothing goes unless the command said so (--captures), and --no-captures reads nothing", async () => {
  const ghA = fakeGh({ ownerRepo: OR, urls });
  const quiet = context([readsTicket("T-1", SHOTS), readsImages(), ticket(), ...ghA.rules], [], false);
  // Signing cannot be asked either: the ship stops there, and the captures were said not to go.
  await assert.rejects(ship(quiet));
  assert.equal(edits(quiet).length, 0);
  assert.ok(quiet.out_lines.some((l) => l.includes("not asked (no terminal)")), quiet.out_lines.join("\n"));
  const ghB = fakeGh({ ownerRepo: OR, urls });
  const said = context([readsTicket("T-1", SHOTS), readsImages(), ticket(), ...ghB.rules], [1]);
  assert.equal(await ship(said, "yes"), 0);
  assert.deepEqual(question(said), []);
  assert.equal(edits(said).length, 2);
  const ghC = fakeGh({ ownerRepo: OR, urls });
  const none = context([readsTicket("T-1", SHOTS), readsImages(), ticket(), ...ghC.rules], [1]);
  assert.equal(await ship(none, "no"), 0);
  assert.ok(!none.calls.some((c) => c.join(" ").includes('"verb":"ticket.read"') || c.join(" ").includes("capture.read")), "nothing is even read");
  assert.equal(edits(none).length, 0);
});

test("an upload that fails does not stop the delivery: the pull request is open without the image, its text is put back, and the report says which and why", async () => {
  const gh = fakeGh({ ownerRepo: OR, urls, attach: "fails" });
  const ctx = context([readsTicket("T-1", SHOTS), readsImages(), ticket(), ...gh.rules], [1, 1]);
  assert.equal(await ship(ctx), 0);
  assert.ok(shipped(ctx));
  assert.ok(!gh.bodies.get(url(1))!.includes("Captures") && !gh.bodies.get(url(2))!.includes("Captures"));
  const said = ctx.out_lines.filter((l) => l.includes("not uploaded to"));
  assert.equal(said.length, 2);
  assert.ok(said.every((l) => l.includes("upload refused") && l.includes("without them")) && said[0]!.includes('"The list at 1280"'), said.join("\n"));
});

for (const attach of ["leaves-path", "foreign-address"] as const) {
  test(`a gh that ${attach === "leaves-path" ? "leaves a local path in the text" : "gives an address that is not GitHub's"} is not trusted: the text of before is put back`, async () => {
    const gh = fakeGh({ ownerRepo: OR, urls, attach });
    const ctx = context([readsTicket("T-1", SHOTS), readsImages(), ticket(), ...gh.rules], [1, 1]);
    assert.equal(await ship(ctx), 0);
    for (const u of [url(1), url(2)]) assert.ok(!gh.bodies.get(u)!.includes("Captures") && !gh.bodies.get(u)!.includes("./"), String(gh.bodies.get(u)));
    assert.equal(ctx.out_lines.filter((l) => l.includes("not uploaded to")).length, 2);
    assert.ok(shipped(ctx));
  });
}

test("a gh older than 2.99 ships without captures, says so, asks nothing and attaches nothing", async () => {
  const gh = fakeGh({ ownerRepo: OR, urls, version: "2.80.0" });
  const ctx = context([readsTicket("T-1", SHOTS), readsImages(), ticket(), ...gh.rules], [1]);
  assert.equal(await ship(ctx), 0);
  assert.deepEqual(question(ctx), []);
  assert.equal(edits(ctx).length, 0);
  assert.ok(ctx.out_lines.some((l) => l.includes("gh 2.80.0 cannot attach images")), ctx.out_lines.join("\n"));
  assert.ok(shipped(ctx));
});

test("a host that cannot read the captures, or a read that fails, ships without them and says so", async () => {
  for (const reading of [readsTicket("T-1", undefined), readsTicket("T-1", null)]) {
    const gh = fakeGh({ ownerRepo: OR, urls });
    const ctx = context([reading, ticket(), ...gh.rules], [1]);
    assert.equal(await ship(ctx), 0);
    assert.deepEqual(question(ctx), []);
    assert.equal(edits(ctx).length, 0);
    assert.ok(shipped(ctx));
    git(layout.github, "branch", "-q", "-D", "agent/T-1.1");
    git(layout.github, "branch", "-q", "-D", "agent/T-1.2");
  }
});

test("a proposed text that carries the marker of the section is not trusted: nothing is uploaded to that pull request, and the delivery goes on", async () => {
  const gh = fakeGh({ ownerRepo: OR, urls });
  const proposal = { subtask: "T-1.2", title: "The list", body: "```\n<!-- /forge:captures -->\n```" };
  const ctx = context([readsTicket("T-1", [{ n: 2, caption: "The empty state", subtask: null }]), readsImages(), ticket([proposal]), ...gh.rules], [1, 1]);
  assert.equal(await ship(ctx), 0);
  assert.equal(edits(ctx).length, 0, JSON.stringify([edits(ctx), gh.bodies.get(url(2))]));
  assert.ok(ctx.out_lines.some((l) => l.includes("not uploaded to") && l.includes("marker")), ctx.out_lines.join("\n"));
  assert.ok(shipped(ctx));
});
