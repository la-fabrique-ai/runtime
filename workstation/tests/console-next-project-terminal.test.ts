// T-205.2, a boundary (rule 1): the terminal of the Project page runs `forge project --host <alias>` and nothing else. The engine writes the argv (its own `forge`, the verb,
// the host's alias); the screen's two checks (terminal-argv.ts, then the store) let through only that exact shape, and no text of the host or of an agent is ever a word of it.
import assert from "node:assert/strict";
import { test } from "node:test";
import { fakeMarker } from "./console-next-marker-fake.ts";
import { DecideStore, type Launcher } from "../console/screen-next/store/decide-store.ts";
import { terminalArgv, terminalStart } from "../console/screen-next/ticket/terminal-argv.ts";
import { runtime } from "./console-fixture.ts";

const BIN = "/opt/forge/bin/forge";
const GOOD = [BIN, "project", "--host", "forge-dev"];

test("the engine writes the argv of the Project terminal: its forge, `project`, the host's alias", async (t) => {
  const r = runtime(t);
  const { data } = await r.action("host.size", {});
  assert.deepEqual(data.command, [r.path("bin", "forge"), "project", "--host", "forge-dev"]);
});

test("the argv that is run is exactly forge, project, --host and the alias: an argument more, another verb, a flag, or an alias that is not a plain one is refused", () => {
  assert.deepEqual(terminalArgv("project", GOOD, "", "forge-dev"), GOOD);
  for (const bad of [
    [...GOOD, "prepare"], [...GOOD, "--yes"], [BIN, "project", "prepare", "send", "--host", "forge-dev"], [BIN, "project", "--host"], [BIN, "project"],
    [BIN, "project", "--host", "forge-dev;rm"], [BIN, "project", "--host", "forge-other"], [BIN, "ship", "T-1", "--host", "forge-dev"],
    ["", "project", "--host", "forge-dev"], [`${BIN}\nx`, "project", "--host", "forge-dev"], [BIN, "project", "--host", "forge-dev", "agent/T-1.1"],
  ]) assert.equal(terminalArgv("project", bad, "", "forge-dev"), null, bad.join(" "));
  assert.equal(terminalArgv("project", undefined, "", "forge-dev"), null, "the host gave no command");
  for (const alias of ["-a", "a b", "a;b", "", "a/b"]) assert.equal(terminalArgv("project", [BIN, "project", "--host", alias], "", alias), null, `alias ${JSON.stringify(alias)}`);
  assert.equal(terminalArgv("ship", GOOD, "T-1", "forge-dev"), null, "each gesture has its own command: the Project one does not open a ship");
  assert.equal(terminalArgv("project", [BIN, "ship", "T-1", "--host", "forge-dev"], "T-1", "forge-dev"), null, "and a ship is not the Project command");
  const start = terminalStart("project", GOOD, "/h", "/m");
  assert.deepEqual(start.slice(-4), GOOD, "the argv goes as arguments after a fixed script, never joined into a line");
});

test("the store opens the Project terminal only for the checked argv; one that is alive comes back, never a second beside it; a refused argv starts nothing", async () => {
  const calls: string[][] = [], shown: string[] = [];
  let alive = false;
  const launcher: Launcher = { async start(args) { calls.push(args); return `term-${calls.length}`; }, alive: () => alive, show: (address) => { shown.push(address); } };
  const s = new DecideStore(launcher, fakeMarker().marker, () => "/home/x", () => {});
  assert.equal(await s.open("project", "forge-dev", "", "forge-dev", [...GOOD, "--yes"], "Projet"), "refused");
  assert.equal(calls.length, 0);
  assert.equal(await s.open("project", "forge-dev", "", "forge-dev", GOOD, "Projet"), "opened");
  assert.deepEqual(calls[0]!.slice(-4), GOOD);
  alive = true;
  assert.equal(await s.open("project", "forge-dev", "", "forge-dev", GOOD, "Projet"), "shown");
  assert.equal(calls.length, 1);
  assert.deepEqual(shown, ["term-1", "term-1"]);
});
