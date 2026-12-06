// L'installeur de la console (herdr/console/install.ts) : il ajoute le layout
// console et ses mods au Herdr App de l'humain, n'écrase jamais un dossier ou
// un layout qui n'est pas le sien, et fait du layout console celui que l'app
// ouvre, sans perdre l'état des mods.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { consoleInstalled, installScreens, selectConsoleLayout } from "../herdr/console/install.ts";

test("the console joins the app's own layouts and mods, and becomes the layout it opens on, dark, on the Pilot", () => {
  const home = mkdtempSync(join(tmpdir(), "herdr-home-"));
  try {
    mkdirSync(join(home, "layouts"));
    writeFileSync(join(home, "layouts", "main.json"), "{}");
    writeFileSync(join(home, "shared.json"), JSON.stringify({ layout: "main", "console.tab": "pilot" }));
    assert.equal(consoleInstalled(home), false);
    installScreens(home);
    assert.ok(existsSync(join(home, "mods", "console", "main.js")));
    assert.ok(existsSync(join(home, "mods", "console-bar", "main.js")));
    assert.equal(readFileSync(join(home, "layouts", "main.json"), "utf8"), "{}");
    assert.equal(consoleInstalled(home), true);
    assert.deepEqual(JSON.parse(readFileSync(join(home, "shared.json"), "utf8")), { layout: "console", "console.tab": "pilot", "console.start": "pilot" });
    assert.equal(JSON.parse(readFileSync(join(home, "layouts", "console.json"), "utf8")).theme, "graphite");
    installScreens(home); // again, at each launch
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

test("a console mod or layout that is not ours is left alone", () => {
  const home = mkdtempSync(join(tmpdir(), "herdr-home-"));
  try {
    mkdirSync(join(home, "mods", "console"), { recursive: true });
    writeFileSync(join(home, "mods", "console", "main.js"), "theirs");
    assert.throws(() => installScreens(home), /is not the console's/);
    assert.equal(readFileSync(join(home, "mods", "console", "main.js"), "utf8"), "theirs");
    rmSync(join(home, "mods"), { recursive: true });
    mkdirSync(join(home, "layouts"));
    writeFileSync(join(home, "layouts", "console.json"), "{}");
    assert.throws(() => installScreens(home), /is not the console's/);
    assert.equal(readFileSync(join(home, "layouts", "console.json"), "utf8"), "{}");
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

test("a shared.json that does not parse is left for Herdr to set aside", () => {
  const home = mkdtempSync(join(tmpdir(), "herdr-home-"));
  try {
    writeFileSync(join(home, "shared.json"), "{not json");
    assert.equal(selectConsoleLayout(home), false);
    assert.equal(readFileSync(join(home, "shared.json"), "utf8"), "{not json");
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});
