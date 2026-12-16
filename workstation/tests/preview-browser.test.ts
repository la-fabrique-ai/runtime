// Le navigateur de l'aperçu (spec 2026-12-14-host-preview-design.md, §8) : un profil neuf, privé, jetable.
import { test } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromeArgs, findChrome, openIsolated, sweepProfiles } from "../src/services/preview/browser.ts";

// Raison 1 : la page des agents s'ouvre dans un profil à elle, dans un dossier neuf et privé, sans
// extension ni synchronisation ni trousseau de l'humain ; fermé, le navigateur s'arrête et le profil s'efface.
test("the preview's page opens in a fresh private profile, which closing ends and deletes", async () => {
  const dir = mkdtempSync(join(tmpdir(), "forge-fake-chrome-"));
  try {
    const out = join(dir, "args");
    const chrome = join(dir, "chrome");
    writeFileSync(chrome, `#!/bin/sh\nprintf '%s\\n' "$@" > "${out}"\nexec sleep 30\n`);
    chmodSync(chrome, 0o755);
    const b = openIsolated("http://localhost:49213/app", () => {}, chrome)!;
    while (!existsSync(out) || readFileSync(out, "utf8") === "") await new Promise((r) => setTimeout(r, 10));
    const args = readFileSync(out, "utf8").trim().split("\n");
    assert.equal(args[0], `--user-data-dir=${b.profile}`);
    assert.equal(statSync(b.profile).mode & 0o777, 0o700);
    for (const a of ["--disable-extensions", "--disable-sync", "--deny-permission-prompts"]) assert.ok(args.includes(a), a);
    assert.equal(args.at(-1), "http://localhost:49213/app");
    // Les téléchargements restent dans le profil jetable, et demandent.
    const prefs = JSON.parse(readFileSync(join(b.profile, "Default", "Preferences"), "utf8"));
    assert.deepEqual([prefs.download.default_directory, prefs.download.prompt_for_download], [join(b.profile, "Downloads"), true]);
    await b.close();
    assert.equal(existsSync(b.profile), false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// Raison 1 : sur le Mac, le trousseau de l'humain n'est jamais ouvert par le profil jetable.
test("on macOS the throwaway profile does not use the human's keychain", () => {
  assert.ok(chromeArgs("/p", "http://localhost:1/", "darwin").includes("--use-mock-keychain"));
  assert.ok(chromeArgs("/p", "http://localhost:1/", "linux").includes("--password-store=basic"));
});

// Raison 7 : le premier navigateur de la famille Chromium trouvé, dans les Applications du Mac ou le PATH ;
// aucun, rien ne s'ouvre et l'humain sait quoi faire.
test("findChrome picks a Chromium-family browser, and without one nothing opens", () => {
  const brave = "/Applications/Brave Browser.app/Contents/MacOS/Brave Browser";
  assert.equal(findChrome({ HOME: "/h" }, "darwin", (p) => p === brave), brave);
  assert.equal(findChrome({ PATH: "/a:/b" }, "linux", (p) => p === "/b/chromium"), "/b/chromium");
  assert.equal(findChrome({ PATH: "/a" }, "linux", () => false), null);
  // Un dossier relatif du PATH n'est jamais cherché.
  assert.equal(findChrome({ PATH: ".:bin" }, "linux", () => true), null);
  const said: string[] = [];
  assert.equal(openIsolated("http://localhost:1/", (l) => said.push(l), null), null);
  assert.match(said[0]!, /private window/);
});

// Raison 1 : un profil laissé par un aperçu qui n'a pas fini proprement s'efface au suivant ; celui d'un aperçu
// qui tourne encore reste.
test("a profile left by a preview that is gone is deleted, one of a running preview stays", () => {
  const dir = mkdtempSync(join(tmpdir(), "forge-sweep-"));
  try {
    for (const n of ["forge-preview-browser-111-a", "forge-preview-browser-222-b", "other-111-c"]) mkdirSync(join(dir, n));
    sweepProfiles(dir, (pid) => pid === 222);
    assert.deepEqual(readdirSync(dir).sort(), ["forge-preview-browser-222-b", "other-111-c"]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
