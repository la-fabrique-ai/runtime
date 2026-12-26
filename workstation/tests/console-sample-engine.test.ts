// The test console's sample engine (console/sample/): a boundary (it reaches nothing of the host and writes nothing),
// and the shape of what it answers at the page's start. Its data carry no personal value.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { command } from "../console/sample/sample-engine.ts";

const sample = join(import.meta.dirname, "..", "console", "sample");
const files = readdirSync(sample).filter((f) => f.endsWith(".ts"));

// Every import and re-export of a file, `import type` apart (erased: it loads nothing).
const specifiers = (source: string): string[] =>
  [...source.matchAll(/^\s*(?:import|export)\s+(?!type\b)[^;]*?\bfrom\s+["']([^"']+)["']|^\s*import\s+["']([^"']+)["']|\bimport\(\s*["']([^"']+)["']\s*\)/gm)].map((m) => (m[1] ?? m[2] ?? m[3])!);

test("the sample engine loads nothing of the host: not engine.ts, forge.ts, rpc.ts, nor the host's services", () => {
  const all = files.flatMap((f) => specifiers(readFileSync(join(sample, f), "utf8")));
  assert.ok(all.includes("../engine/daemon.ts") && all.includes("../engine/from-runtime.ts"), "the scan sees the imports it is about");
  for (const spec of all) {
    assert.doesNotMatch(spec, /(^|\/)(engine|forge|rpc)\.ts$/, spec);
    assert.doesNotMatch(spec, /services\/host\/(?!reading)/, spec); // ssh, state (hosts.json), rpc sessions
    assert.doesNotMatch(spec, /^node:(child_process|net|http|https|tls|dns)$/, spec);
  }
});

// In this process (a program per question would cost seconds); one test below runs the real entry point.
const ask = async (action: string, payload: object = {}): Promise<any> => command(action, JSON.stringify(payload));

test("it answers the reads of the page's start with data, and a fixed refusal to every write, writing nothing", async () => {
  const home = mkdtempSync(join(tmpdir(), "sample-engine-"));
  try {
    const env = { HOME: home, FORGE_CONSOLE_HOME: home, MISSION_CONTROL_HOME: home };
    Object.assign(process.env, env); // the engine of a real console would read them; this one must not
    for (const read of ["projects.list", "issues.list", "team.list", "host.size", "agents.read", "notebook.read", "pilot.messages", "missions.list"]) {
      const reply = await ask(read);
      assert.ok("data" in reply && !("error" in reply), read);
    }
    const [first] = (await ask("issues.list")).data;
    assert.ok((await ask("issues.show", { key: first.key })).data.mission, "an open ticket brings its mission");
    const refusals = await Promise.all(["briefs.push", "pilot.send", "plan.start", "tickets.cancel", "tickets.priority", "spec.validate", "agents.set", "launch.write", "preview-env.write", "tickets.comment", "no.such.action"]
      .map(async (write) => JSON.stringify(await ask(write, { issueKey: "T-1", text: "x" }))));
    assert.equal(new Set(refusals).size, 1, "the same refusal, whatever the action");
    assert.equal(JSON.parse(refusals[0]!).error.code, "failed");
    assert.deepEqual(readdirSync(home), [], "nothing was written in the console's home");
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

test("the real entry point answers one action as engine.sh does: a reply line on stdout, payload on stdin", () => {
  const out = execFileSync(process.execPath, [join(sample, "sample-engine.ts"), "projects.list"], { input: "{}", encoding: "utf8", env: { PATH: "/usr/bin:/bin", NODE_NO_WARNINGS: "1" } });
  assert.equal(JSON.parse(out).data[0].host, "sample");
});

test("the sample data carry no personal value: no address, no host, no path, no mail", async () => {
  const text = readFileSync(join(sample, "data.ts"), "utf8") + JSON.stringify((await ask("host.size")).data);
  assert.doesNotMatch(text, /@|:\/\/|\/home\/|\/Users\/|\b\d{1,3}(\.\d{1,3}){3}\b|\bssh\b/i);
  assert.doesNotMatch(text, /\b[a-z0-9-]+\.(com|net|org|io|dev|fr|local)\b/i);
});
