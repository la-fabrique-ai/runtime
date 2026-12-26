// `forge team briefs-push` et les options (T-133) : les options du jeu sont gardées par l'hôte pour les tickets qui en
// viennent ; un argument qui n'est pas connu refuse tout, rien n'est écrit.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { cmdTeam } from "../src/commands/team/index.ts";
import { home, project, useHome } from "../../tests/lib/control-fixture.ts";
import { writeArchive } from "../../shared/src/workstation-api/briefs-archive.ts";
import { readSetOptions } from "../../shared/src/ticket/brief-options.ts";

useHome();
const store = () => join(home, ".local", "share", "agent-forge", "briefs");

function archive(): Buffer {
  const src = join(home, "src");
  mkdirSync(src, { recursive: true });
  writeFileSync(join(src, "a.md"), "a");
  const tar = join(home, "a.tar");
  writeArchive(tar, src, ["a.md"]);
  return readFileSync(tar);
}

test("a push with options keeps them for the brief it sends, and a push after it without options clears them", async () => {
  const tar = archive();
  const stdinBytes = async () => tar;
  assert.equal(await cmdTeam(project().ctx, ["briefs-push", "shop", '{"a.md":null}', 'options={"by":"human","options":["launch"]}'], { stdinBytes }), 0);
  assert.deepEqual(Object.keys(readSetOptions(store(), "shop")["a.md"]!).sort(), ["hash", "launch"]);
  assert.equal(readSetOptions(store(), "shop")["a.md"]!.launch!.by, "human");
  assert.equal(await cmdTeam(project().ctx, ["briefs-push", "shop", '{"a.md":1}'], { stdinBytes }), 0);
  assert.deepEqual(readSetOptions(store(), "shop"), {});
});

test("a push with an option that is not one, or a word that is not known, is refused and writes no option", async () => {
  const tar = archive();
  const stdinBytes = async () => tar;
  for (const arg of ['options={"by":"human","options":["teleport"]}', "options=", "options={", "forced"]) {
    await assert.rejects(cmdTeam(project().ctx, ["briefs-push", "shop", '{"a.md":null}', arg], { stdinBytes }), /./, arg);
  }
  assert.deepEqual(readSetOptions(store(), "shop"), {});
});
