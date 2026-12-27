// `brief.read` d'un jeu donne la date d'écriture de chaque fichier (T-196, capacité `briefs.dates`) : règle 2 (un champ qu'un autre
// programme lit, et la capacité qui l'annonce), règle 1 (un lien n'est ni suivi ni daté). Aucun mot.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { briefReadResult } from "../../shared/src/workstation-api/results.ts";
import { declaredCapabilities } from "../src/workstation-api/capabilities.ts";
import { HANDLERS } from "../src/workstation-api/handlers.ts";
import { loadConfig } from "../src/services/config/config.ts";
import { configPath } from "../src/services/config/paths.ts";
import { home, inControl, project, useHome } from "../../tests/lib/control-fixture.ts";

useHome();

const store = () => join(home, ".local", "share", "agent-forge", "briefs");

test("the capability briefs.dates is declared", async () => {
  assert.ok((await declaredCapabilities()).includes("briefs.dates"));
});

test("brief.read of a set dates an ordinary file and neither follows nor dates a link", async () => {
  mkdirSync(join(store(), "shop", "d"), { recursive: true });
  writeFileSync(join(store(), "shop", "story.md"), "x");
  writeFileSync(join(store(), "shop", "d", "n.md"), "y");
  const when = new Date("2026-12-01T10:00:00.000Z");
  utimesSync(join(store(), "shop", "story.md"), when, when);
  symlinkSync("/etc/hostname", join(store(), "shop", "link.md"));
  const p = project(inControl());
  const cfg = loadConfig(configPath()).project!;
  const r = await HANDLERS["brief.read"]!(p.ctx, cfg, { path: "shop" } as never, null, Date.now() + 30_000) as { files: { path: string; modified?: number }[] };
  assert.deepEqual(r.files.map((f) => f.path), ["d/n.md", "story.md"]);
  assert.equal(r.files.find((f) => f.path === "story.md")!.modified, when.getTime());
  assert.equal(typeof r.files.find((f) => f.path === "d/n.md")!.modified, "number");
  assert.equal(briefReadResult.safeParse(r).success, true);
});
