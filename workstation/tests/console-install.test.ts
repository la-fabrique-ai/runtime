// L'installeur de la console (workstation/console/install.ts) : il n'écrit que dans
// un home marqué, et fait du layout console celui que l'app ouvre, sans perdre
// l'état des mods.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { installScreens, MARKER, selectConsoleLayout } from "../console/install.ts";

test("the screens go only into a marked home, and the console becomes the layout the app opens on, dark, on the Pilot", () => {
  const home = mkdtempSync(join(tmpdir(), "console-home-"));
  try {
    assert.throws(() => installScreens(home), /holds no \.mission-control file/);
    assert.equal(existsSync(join(home, "layouts")), false);
    writeFileSync(join(home, MARKER), "");
    writeFileSync(join(home, "shared.json"), JSON.stringify({ layout: "main", "console.tab": "pilot" }));
    installScreens(home);
    assert.ok(existsSync(join(home, "mods", "console", "main.js")));
    assert.ok(existsSync(join(home, "layouts", "console.json")));
    assert.deepEqual(JSON.parse(readFileSync(join(home, "shared.json"), "utf8")), { layout: "console", "console.tab": "pilot", "console.start": "pilot" });
    assert.equal(JSON.parse(readFileSync(join(home, "layouts", "console.json"), "utf8")).theme, "graphite");
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

test("a shared.json that does not parse is left for Herdr to set aside", () => {
  const home = mkdtempSync(join(tmpdir(), "console-home-"));
  try {
    writeFileSync(join(home, "shared.json"), "{not json");
    assert.equal(selectConsoleLayout(home), false);
    assert.equal(readFileSync(join(home, "shared.json"), "utf8"), "{not json");
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});
