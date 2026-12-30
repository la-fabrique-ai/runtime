// The test console's installation and its capture command: the engine the layout names, the refusal to install in a home that is
// not marked, and a capture that is never "taken" when a program is missing. The real capture needs Herdr App and a display.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { installScreens, MARKER } from "../console/install.ts";

const console_ = join(import.meta.dirname, "..", "console");
const tmp = () => mkdtempSync(join(tmpdir(), "console-shot-"));
const engines = (home: string): Set<string> => {
  const found = new Set<string>();
  const walk = (node: any): void => { if (node?.content?.props?.engine) found.add(node.content.props.engine); (node?.children ?? []).forEach(walk); };
  walk(JSON.parse(readFileSync(join(home, "layouts", "console.json"), "utf8")));
  return found;
};

test("the layout names the engine it is given; without one, engine.sh as always", () => {
  const home = tmp();
  try {
    writeFileSync(join(home, MARKER), "");
    installScreens(home);
    assert.deepEqual([...engines(home)], [join(console_, "engine.sh")]);
    installScreens(home, { engine: join(console_, "sample", "sample.sh") });
    assert.deepEqual([...engines(home)], [join(console_, "sample", "sample.sh")]);
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

test("the test console installs only in a marked home", () => {
  const home = tmp();
  try {
    const r = spawnSync(process.execPath, [join(console_, "sample", "install-sample.ts"), home, "issues"], { encoding: "utf8", env: { PATH: dirname(process.execPath), NODE_NO_WARNINGS: "1" } });
    assert.notEqual(r.status, 0);
    assert.throws(() => readFileSync(join(home, "shared.json")), "nothing was written");
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

test("a capture is not taken, and no path is printed, when herdr-app or a display is missing", () => {
  const run = (env: Record<string, string>, args = ["console", "issues"]) =>
    spawnSync("/bin/sh", [join(console_, "shot.sh"), ...args], { encoding: "utf8", input: "", env: { PATH: "/usr/bin:/bin", ...env } });
  const noApp = run({ HERDR_APP_BIN: "herdr-app-absent" });
  assert.equal(noApp.status, 2);
  assert.match(noApp.stdout, /^non prise : issues 1440 : herdr-app est absent/);
  assert.doesNotMatch(noApp.stdout, /\.png/);
  const bin = tmp();
  try {
    writeFileSync(join(bin, "herdr-app"), "#!/bin/sh\nexit 0\n", { mode: 0o755 });
    // The script reads the list of states first (node, grep, tr); the display is what is missing.
    for (const tool of ["grep", "tr"]) symlinkSync(`/usr/bin/${tool}`, join(bin, tool));
    symlinkSync(process.execPath, join(bin, "node"));
    const noDisplay = run({ PATH: `${bin}:/nonexistent`, HERDR_APP_BIN: join(bin, "herdr-app") });
    assert.equal(noDisplay.status, 2, noDisplay.stderr);
    assert.match(noDisplay.stdout, /^non prise/);
  } finally {
    rmSync(bin, { recursive: true, force: true });
  }
  assert.equal(run({}, ["bar", "issues"]).status, 1, "only the console screen is named");
});
