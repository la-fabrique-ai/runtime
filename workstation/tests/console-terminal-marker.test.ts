// T-246.1: the marker of a terminal gesture, a contract between the fixed script of the terminal (which writes it) and the engine (which reads it), and a boundary (rule 1): the console reads a
// few bytes, takes nothing but an integer, names the file by a token it drew, and never reads the terminal's text.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { beginMarker, readMarker, readMarkerFile, setMarkerAddress } from "../console/engine/terminal-marker.ts";
import { terminalStart } from "../console/screen-next/ticket/terminal-argv.ts";

const home = () => mkdtempSync(join(tmpdir(), "marker-"));

test("a marker file reads running, finished with its code, or unknown: too long, not an integer, out of bounds or a directory are unknown, never a code", () => {
  const dir = home();
  const read = (text: string) => { const f = join(dir, `f${Math.random()}`.replace(".", "")); writeFileSync(f, text); return readMarkerFile(f); };
  assert.deepEqual(read("start\n"), { state: "running" });
  assert.deepEqual(read("exit 0\n"), { state: "finished", exit: 0 });
  assert.deepEqual(read("exit 255\n"), { state: "finished", exit: 255 });
  for (const bad of ["", "exit 256\n", "exit -1\n", "exit 1.5\n", "exit abc\n", "exit 01\n", "exit 1", "start", "exit 1\nexit 0\n", `exit ${"9".repeat(1000)}\n`, "start\n".repeat(50), "ssh-rsa AAAA\n"]) assert.equal(read(bad).state, "unknown", JSON.stringify(bad.slice(0, 30)));
  assert.equal(readMarkerFile(dir).state, "unknown", "a folder is not a marker");
  assert.equal(readMarkerFile(join(dir, "absent")).state, "none");
});

test("a launch draws a token, in a folder 0700, and the marker the real script writes is read back: start, then the exit code, the shell left open after", () => {
  const h = home();
  const { path } = beginMarker(h, "ship|a/T-1");
  assert.match(path, /\/terminal-markers\/[0-9a-f]{32}$/);
  assert.equal(statSync(join(h, "terminal-markers")).mode & 0o777, 0o700);
  assert.equal(readMarker(h, "ship|a/T-1").state, "none", "nothing launched yet, nothing running");
  const argv = ["/bin/sh", "-c", "exit 7"];
  // The shell the script leaves open is `true` here: it returns at once.
  const start = terminalStart("ship", argv, h, path);
  const run = spawnSync("/bin/sh", start.slice(start.indexOf("-c")), { env: { SHELL: "/bin/true", PATH: process.env.PATH }, stdio: "ignore" });
  assert.equal(run.status, 0);
  assert.deepEqual(readMarker(h, "ship|a/T-1"), { state: "finished", exit: 7 });
  assert.equal(statSync(path).mode & 0o777, 0o600);
  assert.deepEqual(readdirSync(join(h, "terminal-markers")).filter((n) => n.endsWith(".tmp")), []);
});

test("a new launch of the same slot removes the old marker and draws another token; the address is kept and read after a restart", () => {
  const h = home();
  const first = beginMarker(h, "update|a").path;
  writeFileSync(first, "exit 0\n");
  setMarkerAddress(h, "update|a", "term-1");
  assert.deepEqual(readMarker(h, "update|a"), { state: "finished", exit: 0, address: "term-1" });
  const second = beginMarker(h, "update|a").path;
  assert.notEqual(first, second);
  assert.throws(() => statSync(first), "the old marker is gone");
  assert.equal(readMarker(h, "update|a").state, "none");
  setMarkerAddress(h, "update|a", "term-2");
  assert.deepEqual(readMarker(h, "update|a"), { state: "unknown", address: "term-2" }, "a terminal and no marker: unknown");
});

test("a slot or an address that is not the closed shape is refused, and no word of it enters a file name", () => {
  const h = home();
  for (const slot of ["../x|a", "ship", "SHIP|a", "ship|a b", "", 4, "ship|" + "a".repeat(200)]) assert.throws(() => beginMarker(h, slot), String(slot).slice(0, 20));
  beginMarker(h, "ship|a/T-1");
  for (const address of ["a b", "a\nb", "", "x".repeat(300), 3]) assert.throws(() => setMarkerAddress(h, "ship|a/T-1", address), String(address).slice(0, 10));
  assert.ok(readdirSync(join(h, "terminal-markers")).every((n) => /^([0-9a-f]{32}|index\.json)$/.test(n)));
});
