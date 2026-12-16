// Le service de la console (workstation/src/services/herdr/console.ts) selon la
// plateforme : sur macOS le bundle Herdr.app, sur Linux le binaire herdr-app.
import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fakeContext } from "../../tests/lib/fake-context.ts";
import { appBinaryIn, consoleReady, consoleSupported, herdrAppHint, herdrAppSource, setUpConsole } from "../src/services/herdr/console.ts";

const ENV = ["FORGE_HOME", "CONSOLE_INSTALL", "PATH"];
const saved: Record<string, string | undefined> = {};
let dir: string;
beforeEach(() => {
  for (const k of ENV) { saved[k] = process.env[k]; delete process.env[k]; }
  dir = mkdtempSync(join(tmpdir(), "forge-console-"));
  process.env.FORGE_HOME = join(dir, "home");
  process.env.CONSOLE_INSTALL = join(dir, ".mc1");
  mkdirSync(process.env.FORGE_HOME, { recursive: true });
});
afterEach(() => {
  for (const k of ENV) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; }
  rmSync(dir, { recursive: true, force: true });
});

test("the console is supported on macOS and Linux only", () => {
  assert.deepEqual((["darwin", "linux", "win32"] as NodeJS.Platform[]).filter(consoleSupported), ["darwin", "linux"]);
});

test("the separate installation's binary: Herdr.app on macOS, herdr-app on Linux", () => {
  assert.equal(appBinaryIn("/i", "darwin"), "/i/Herdr.app/Contents/MacOS/Herdr");
  assert.equal(appBinaryIn("/i", "linux"), "/i/herdr-app");
});

test("consoleReady checks the binary of the platform, env.sh and the marked home", () => {
  const install = process.env.CONSOLE_INSTALL!;
  mkdirSync(install, { recursive: true });
  const home = join(install, "home");
  assert.equal(consoleReady(install, "linux"), false);
  writeFileSync(join(install, "herdr-app"), "");
  assert.equal(consoleReady(install, "linux"), false);
  writeFileSync(join(install, "env.sh"), "export HERDR_APP_HOME=...\n");
  assert.equal(consoleReady(install, "linux"), false);
  mkdirSync(home);
  writeFileSync(join(home, ".mission-control"), "");
  assert.equal(consoleReady(install, "linux"), true);
  // Sur macOS le même dossier n'est pas prêt : le binaire attendu est le .app.
  assert.equal(consoleReady(install, "darwin"), false);
  mkdirSync(join(install, "Herdr.app", "Contents", "MacOS"), { recursive: true });
  writeFileSync(join(install, "Herdr.app", "Contents", "MacOS", "Herdr"), "");
  assert.equal(consoleReady(install, "darwin"), true);
});

test("herdrAppSource on Linux: ~/.local/bin/herdr-app, then the PATH", () => {
  assert.equal(herdrAppSource("linux"), null);
  const bin = join(process.env.FORGE_HOME!, ".local", "bin");
  mkdirSync(bin, { recursive: true });
  writeFileSync(join(bin, "herdr-app"), "");
  assert.equal(herdrAppSource("linux"), join(bin, "herdr-app"));
  // Un binaire ailleurs sur le PATH est trouvé quand ~/.local/bin n'en a pas.
  rmSync(bin, { recursive: true, force: true });
  const other = join(dir, "bin");
  mkdirSync(other);
  writeFileSync(join(other, "herdr-app"), "");
  process.env.PATH = `${join(dir, "empty")}:${other}`;
  assert.equal(herdrAppSource("linux"), join(other, "herdr-app"));
  // macOS ne regarde pas le PATH.
  assert.equal(herdrAppSource("darwin"), null);
});

test("the hint names where to install Herdr App, per platform", () => {
  assert.match(herdrAppHint("darwin"), /\/Applications/);
  assert.match(herdrAppHint("linux"), /~\/\.local\/bin/);
});

test("setUpConsole on Linux copies the herdr-app binary, writes env.sh, the marker and the screens", async () => {
  const source = join(dir, "herdr-app");
  writeFileSync(source, "binary");
  const ctx = fakeContext();
  await setUpConsole(ctx, source, process.env.CONSOLE_INSTALL, "linux");
  const dest = join(process.env.CONSOLE_INSTALL!, "herdr-app");
  assert.deepEqual(ctx.calls[0], ["cp", source, dest]);
  assert.deepEqual(ctx.calls[1], ["chmod", "755", dest]);
  assert.ok(existsSync(join(process.env.CONSOLE_INSTALL!, "env.sh")));
  assert.ok(existsSync(join(process.env.CONSOLE_INSTALL!, "home", ".mission-control")));
  assert.ok(existsSync(join(process.env.CONSOLE_INSTALL!, "home", "mods", "console", "main.js")));
  assert.ok(existsSync(join(process.env.CONSOLE_INSTALL!, "home", "layouts", "console.json")));
  // Un deuxième passage ne recopie pas le binaire (le vrai cp l'a déposé).
  writeFileSync(dest, "binary");
  const again = fakeContext();
  await setUpConsole(again, source, process.env.CONSOLE_INSTALL, "linux");
  assert.equal(again.calls.some((c) => c[0] === "cp"), false);
});

test("setUpConsole on macOS copies the Herdr.app bundle with ditto", async () => {
  const source = join(dir, "Herdr.app");
  mkdirSync(join(source, "Contents", "MacOS"), { recursive: true });
  writeFileSync(join(source, "Contents", "MacOS", "Herdr"), "");
  const ctx = fakeContext();
  await setUpConsole(ctx, source, process.env.CONSOLE_INSTALL, "darwin");
  assert.deepEqual(ctx.calls[0], ["ditto", source, join(process.env.CONSOLE_INSTALL!, "Herdr.app")]);
  assert.ok(existsSync(join(process.env.CONSOLE_INSTALL!, "home", "mods", "console", "main.js")));
});
