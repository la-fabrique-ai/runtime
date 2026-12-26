// `forge briefs pull` et l'accusé de réception (T-160) : la réception d'un jeu reste l'archive par SSH (`briefs-send`), jamais un verbe ;
// l'accusé passe par `briefs.sent` quand l'hôte l'annonce, par `briefs-sent` sinon. Le refus de l'hôte à l'accusé échoue la commande.
import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { cmdBriefs } from "../workstation/src/commands/briefs/index.ts";
import { writeArchive } from "../shared/src/workstation-api/briefs-archive.ts";
import { saveHost, type LaptopHost } from "../workstation/src/services/host/state.ts";
import type { ExecOptions } from "../shared/src/system/context.ts";
import { hybridContext } from "./lib/git-layout.ts";
import { requests, rpcAnswers, rpcRefuses } from "./lib/fake-rpc.ts";

let tmp: string;
beforeEach(() => {
  tmp = realpathSync(mkdtempSync(join(tmpdir(), "forge-briefs-pull-protocol-")));
  process.env.FORGE_HOME = tmp;
  delete process.env.XDG_CONFIG_HOME;
  delete process.env.XDG_DATA_HOME;
  saveHost({ name: "forge-local", kind: "remote", address: "203.0.113.10", port: 22, user: "alice", admin: "ubuntu", adminKey: "/keys/admin", exposure: "public", done: [] } satisfies LaptopHost);
});
afterEach(() => {
  rmSync(tmp, { recursive: true, force: true });
  delete process.env.FORGE_HOME;
});

const files = (dir: string, f: Record<string, string>) => {
  mkdirSync(dir, { recursive: true });
  for (const [p, t] of Object.entries(f)) writeFileSync(join(dir, p), t);
};
const hello = (verbs: string[], capabilities: string[]) => rpcAnswers("hello", { protocol: 1, commit: "a".repeat(40), verbs, capabilities });
const archive = (pilot: string) => ({ match: "'briefs-send' 'specs'", respond: (o: ExecOptions | undefined) => writeArchive(o!.stdoutFile!, pilot, ["new.md"]) });

test("pull: the acknowledgement is the verb briefs.sent on a host that lists it, with the files written; the archive still comes by briefs-send", async () => {
  const dir = join(tmp, "specs");
  files(dir, {});
  const pilot = join(tmp, "pilot");
  files(pilot, { "new.md": "new" });
  const ctx = hybridContext({ rules: [hello(["hello", "briefs.sent"], ["briefs.protocol"]), archive(pilot), rpcAnswers("briefs.sent", { set: "specs", files: 1 })] });
  assert.equal(await cmdBriefs(ctx, ["pull", dir], { host: "forge-local" }), 0);
  const sent = requests(ctx).filter((r) => r.verb === "briefs.sent");
  assert.deepEqual(sent.map((r) => [(r.params as { set: string }).set, (r.params as { files: { path: string }[] }).files.map((f) => f.path)]), [["specs", ["new.md"]]]);
  const calls = ctx.calls.map((c) => c.join(" "));
  assert.ok(calls.some((c) => c.includes("'briefs-send' 'specs'")));
  assert.ok(!calls.some((c) => c.includes("'briefs-sent'")));
});

test("pull: a host without the capability gets briefs-sent on stdin, as before; a refusal of the verb fails the command, the files being written", async () => {
  const dir = join(tmp, "specs");
  files(dir, {});
  const pilot = join(tmp, "pilot");
  files(pilot, { "new.md": "new" });
  const old = hybridContext({ rules: [hello(["hello"], []), archive(pilot), { match: "'briefs-sent' 'specs'" }] });
  assert.equal(await cmdBriefs(old, ["pull", dir], { host: "forge-local" }), 0);
  assert.ok(old.calls.some((c) => c.join(" ").includes("'briefs-sent' 'specs'")));
  assert.deepEqual(requests(old).filter((r) => r.verb === "briefs.sent"), []);
  const refused = hybridContext({ rules: [hello(["hello", "briefs.sent"], ["briefs.protocol"]), archive(pilot), rpcRefuses("briefs.sent", "not-found", "no brief set specs")] });
  await assert.rejects(cmdBriefs(refused, ["pull", dir], { host: "forge-local" }), /did not record it/);
});
