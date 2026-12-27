// `forge briefs pull` et les colonnes d'une base du Studio (règle 6) : elles ne montent aucune version ; une ligne modifiée
// ici ne cache pas les valeurs neuves des autres.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { hashFile, writeArchive } from "../../shared/src/workstation-api/briefs-archive.ts";
import { hybridContext } from "../../tests/lib/git-layout.ts";
import { cmdBriefs } from "../src/commands/briefs/index.ts";
import { readRecord, writeRecord } from "../src/services/briefs/local.ts";
import { saveHost } from "../src/services/host/state.ts";

const ENV = ["FORGE_HOME", "XDG_CONFIG_HOME", "XDG_DATA_HOME"];

test("the column values of rows not edited here come back; the edited row and the version seen stay", async (t) => {
  const tmp = realpathSync(mkdtempSync(join(tmpdir(), "forge-pull-columns-")));
  // Sans quoi l'hôte de ce test s'écrirait dans la config commune des autres fichiers, là où la CI pose XDG_CONFIG_HOME.
  const saved = ENV.map((k) => [k, process.env[k]] as const);
  for (const k of ENV) delete process.env[k];
  t.after(() => {
    for (const [k, v] of saved) if (v === undefined) delete process.env[k]; else process.env[k] = v;
    rmSync(tmp, { recursive: true, force: true });
  });
  process.env.FORGE_HOME = tmp;
  saveHost({ name: "forge-local", kind: "remote", address: "203.0.113.10", port: 22, user: "alice", admin: "ubuntu", adminKey: "/keys/admin", exposure: "public", done: [] });
  const [dir, theirs] = [join(tmp, "specs"), join(tmp, "theirs")];
  for (const d of [dir, theirs]) mkdirSync(join(d, "Needs"), { recursive: true });
  const paths = ["Needs/A.md", "Needs/B.md"];
  const put = (d: string, p: string, text: string) => writeFileSync(join(d, p), text);
  for (const p of paths) put(dir, p, "Status: Draft\n");
  writeRecord(dir, { set: "specs", host: "forge-local", files: Object.fromEntries(paths.map((p) => [p, hashFile(join(dir, p))])), versions: { Needs: 1 } });
  put(dir, "Needs/B.md", "Status: Draft\nmine\n");
  put(theirs, "Needs/A.md", "Status: Blocked\n");
  put(theirs, "Needs/B.md", "Status: Draft\n");
  const entries = { Needs: { version: 1, files: Object.fromEntries(paths.map((p) => [p, hashFile(join(theirs, p))])) } };
  const ctx = hybridContext({ rules: [
    { match: "'briefs-versions' 'specs'", stdout: `${JSON.stringify({ entries })}\n` },
    { match: "'briefs-send' 'specs'", respond: (o) => writeArchive(o!.stdoutFile!, theirs, paths) },
  ] });
  assert.equal(await cmdBriefs(ctx, ["pull", dir], { host: "forge-local" }), 0);
  assert.deepEqual(paths.map((p) => readFileSync(join(dir, p), "utf8")), ["Status: Blocked\n", "Status: Draft\nmine\n"]);
  const record = readRecord(dir, "forge-local", "specs")!;
  assert.deepEqual([record.versions, record.files["Needs/A.md"], record.files["Needs/B.md"]], [{ Needs: 1 }, hashFile(join(theirs, "Needs/A.md")), hashFile(join(theirs, "Needs/B.md"))]);
});
