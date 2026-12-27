// `brief-file` de bout en bout : le client de l'orchestrateur, une socket, la lecture de la requête par l'hôte et l'écriture.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { socketHost } from "../containers/control/src/orchestrator/host-client.ts";
import { Journal } from "../host/src/container-api/journal.ts";
import { REQUEST_MAX } from "../host/src/container-api/limits.ts";
import { handleMission, type ApiDeps } from "../host/src/container-api/missions.ts";
import { parseConfig } from "../host/src/services/config/config.ts";
import { CONTROL, executorName, projectMembers } from "../host/src/services/project/project.ts";
import { BRIEF_FILE_MAX } from "../shared/src/ticket/brief-files.ts";
import { fakeContext } from "./lib/fake-context.ts";

async function serve(t: TestContext) {
  const home = mkdtempSync(join(tmpdir(), "brief-file-verb-"));
  const before = process.env.FORGE_HOME;
  process.env.FORGE_HOME = home;
  const cfg = parseConfig("/c.json", { project: { repositories: { web: { repo: "o/web" } }, executors: { count: 1 }, tickets: { base: "~/tickets" } } });
  const d: ApiDeps = { ctx: fakeContext(), cfg, journal: Journal.open(join(home, "journal.jsonl")), secrets: [], now: () => new Date("2026-12-27T10:00:00Z") };
  const member = (name: string) => projectMembers(cfg.project!).find((m) => m.name === name)!;
  const lines: number[] = [];
  const server = createServer((s) => {
    let buf = "";
    s.setEncoding("utf8");
    s.on("data", (c) => {
      buf += c;
      if (!buf.endsWith("\n")) return;
      lines.push(Buffer.byteLength(buf));
      void handleMission(d, member(CONTROL), buf.trimEnd()).then((r) => s.end(`${JSON.stringify(r)}\n`));
    });
  });
  const path = join(home, "api.sock");
  await new Promise<void>((r) => server.listen(path, r));
  t.after(async () => {
    await new Promise((r) => server.close(r));
    if (before === undefined) delete process.env.FORGE_HOME;
    else process.env.FORGE_HOME = before;
    rmSync(home, { recursive: true, force: true });
  });
  return { d, member, lines, host: socketHost(path), file: join(home, ".local", "share", "agent-forge", "briefs", "shop", "x.png") };
}

test("the largest file crosses in requests under the bound of the API, and leaves one line in the journal", async (t) => {
  const { d, lines, host, file } = await serve(t);
  const bytes = Buffer.alloc(BRIEF_FILE_MAX, 1);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(bytes);
  const sha256 = createHash("sha256").update(bytes).digest("hex");
  assert.deepEqual(await host.syncBriefFile("shop", "x.png", { bytes, sha256 }, null), { outcome: "written", hash: sha256, change: null });
  assert.ok(readFileSync(file).equals(bytes));
  assert.ok(lines.length === 4 && lines.every((n) => n <= REQUEST_MAX), String(lines));
  assert.equal(d.journal.entries().filter((e) => e.op === "brief-file").length, 1);
  assert.equal((await host.syncBriefFile("shop", "x.png", null, sha256)).outcome, "written");
  assert.ok(!existsSync(file));
});

test("an executor cannot write a brief file", async (t) => {
  const { d, member } = await serve(t);
  const r = await handleMission(d, member(executorName(1)), JSON.stringify({ op: "brief-file", set: "shop", path: "x.png", expect: null, sha256: null, size: null, offset: null, data: null }));
  assert.equal(r.ok, false);
});
