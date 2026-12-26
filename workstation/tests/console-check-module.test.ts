// The module check (workstation/console/check-module.sh): its plumbing, with a fake herdr-app in the PATH.
// The real check is the one run where the app is present; the script's exit code is a contract (0 passed or
// not run, 1 failed), and "non lancée" must never read as a pass.
import assert from "node:assert/strict";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";

const script = join(import.meta.dirname, "..", "console", "check-module.sh");

// A herdr-app that loads nothing: it records its call, and fails like the app on a relative import with no file.
const FAKE = `#!/bin/sh
echo "$HERDR_APP_HOME|$2" >> "$(dirname "$0")/calls"
[ "$1" = check ] || exit 2
for f in "$2"/*.js; do
  for spec in $(grep -o 'from "\\./[^"]*"' "$f" | sed 's/from "//; s/"$//'); do
    [ -f "$2/$spec" ] || { echo "import cassé : $f importe $spec" >&2; exit 1; }
  done
done
`;

function run(opts: { fake: boolean; screen?: string }) {
  const dir = mkdtempSync(join(tmpdir(), "console-check-"));
  const bin = join(dir, "bin");
  mkdirSync(bin);
  if (opts.fake) { writeFileSync(join(bin, "herdr-app"), FAKE); chmodSync(join(bin, "herdr-app"), 0o755); }
  const r = spawnSync("sh", [script, ...(opts.screen ? [opts.screen] : [])], {
    encoding: "utf8", input: "", timeout: 60_000,
    env: { ...process.env, PATH: `${bin}:${dirname(process.execPath)}:/usr/bin:/bin`, HERDR_APP_BIN: opts.fake ? "" : "herdr-app-absent", HERDR_APP_HOME: join(dir, "someones-own-home") },
  });
  let calls: string[] = [];
  try { calls = readFileSync(join(bin, "calls"), "utf8").trim().split("\n"); } catch { /* no call */ }
  return { ...r, calls, dir };
}

test("without herdr-app: says it did not run, never says ok, exits 0", () => {
  const r = run({ fake: false });
  try {
    assert.equal(r.status, 0);
    assert.match(r.stdout.split("\n")[0]!, /^non lancée : herdr-app est absent$/);
    assert.doesNotMatch(r.stdout + r.stderr, /\bok\b|passé|chargé/i);
  } finally { rmSync(r.dir, { recursive: true, force: true }); }
});

test("with herdr-app: checks the screen, the bar and the new console of the clone in a throwaway home, never the person's", () => {
  const r = run({ fake: true });
  try {
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.calls.length, 3);
    assert.deepEqual(r.calls.map((c) => c.split("|")[1]!.replace(/\/$/, "").split("/").pop()).sort(), ["console", "console-bar", "console-next"]);
    for (const c of r.calls) assert.ok(!c.startsWith(join(r.dir, "someones-own-home")), c);
  } finally { rmSync(r.dir, { recursive: true, force: true }); }
});

test("a broken import fails the check with the app's cause", () => {
  const dir = mkdtempSync(join(tmpdir(), "console-broken-"));
  try {
    mkdirSync(join(dir, "bar"));
    writeFileSync(join(dir, "mod.json"), "{}");
    writeFileSync(join(dir, "main.ts"), 'import { gone } from "./missing.ts";\nexport default gone;\n');
    writeFileSync(join(dir, "bar", "main.ts"), "export default 1;\n");
    writeFileSync(join(dir, "bar", "mod.json"), "{}");
    mkdirSync(join(dir, "icons"));
    const r = run({ fake: true, screen: dir });
    try {
      assert.equal(r.status, 1);
      assert.match(r.stderr, /importe \.\/missing\.js/);
      assert.doesNotMatch(r.stdout, /console : chargé/);
    } finally { rmSync(r.dir, { recursive: true, force: true }); }
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
