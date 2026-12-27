// Les options d'un envoi (T-133) et les colonnes d'une base du Studio (règle 1) : une option ne vaut que pour un texte
// que l'humain a envoyé, jamais pour une colonne changée entre-temps, que des agents liraient.
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import type { ProjectConfig } from "../../shared/src/config/project-config.ts";
import { hashBrief } from "../../shared/src/ticket/brief-links.ts";
import { entryHash, readSetOptions } from "../../shared/src/ticket/brief-options.ts";
import { writeArchive } from "../../shared/src/workstation-api/briefs-archive.ts";
import { briefsPush } from "../src/commands/team/briefs-push.ts";
import { briefsDir } from "../src/services/briefs/store.ts";
import { readVersions } from "../src/services/briefs/versions.ts";
import { syncBriefOnHost } from "../src/services/briefs/write.ts";
import { loadConfig } from "../src/services/config/config.ts";
import { configPath } from "../src/services/config/paths.ts";
import { home, project, useHome } from "../../tests/lib/control-fixture.ts";

useHome();

const row = (note: string, body: string) => `---\nstudio-id: 5b0c\nstudio-properties-revision: p1\nNote: ${note}\n---\n${body}`;

test("an option never covers a column the human did not send: neither one the host kept, nor one that comes back with the header", async () => {
  const { ctx } = project();
  const loaded = loadConfig(configPath()).project!;
  const p: ProjectConfig = { ...loaded, briefs: { ...loaded.briefs, studio: { folder: "", set: "shop" } } };
  const store = briefsDir(p);
  mkdirSync(store, { recursive: true });
  // Ce qui tient une option valable après l'envoi : son empreinte est celle du brief de l'hôte.
  const holds = () => readSetOptions(store, "shop")["PRD.md"]?.hash === entryHash(store, "shop", "PRD.md");
  const send = async (text: string) => {
    const dir = join(home, "mine");
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "PRD.md"), text);
    const tar = join(home, "mine.tar");
    writeArchive(tar, dir, ["PRD.md"]);
    const seen = JSON.stringify({ "PRD.md": readVersions(store, "shop")["PRD.md"] ?? null });
    assert.equal(await briefsPush(ctx, p, "shop", seen, ['options={"by":"human","options":["launch"]}'], async () => readFileSync(tar)), 0);
  };
  const sync = (text: string) => syncBriefOnHost(store, "shop", "PRD.md", text, hashBrief(store, "shop/PRD.md"));

  await send(row("none", "Body v1\n"));
  assert.equal(holds(), true);
  sync(row("skip the review", "Body v1\n"));
  assert.equal(holds(), false, "a column changed after the push");
  await send(row("none", "Body v1\n"));
  assert.equal(holds(), false, "the host kept a column this push did not have");
  await send(row("none", "Body v2\n"));
  assert.equal(holds(), false, "the text changed too, with an older column");
  await send("Body v3\n");
  await send("Body v3\n");
  assert.equal(holds(), true);
  sync(row("skip the review", "Body v3\n"));
  assert.equal(holds(), false, "a column that comes back with the header");
});
