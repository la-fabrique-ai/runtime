// The probe's script and what the host reads of it (raison 1 : un contrôle échoué reste un échec, une voie par
// forme d'échec ; raison 2 : ce que la sonde écrit est lu par l'hôte, fermé ; raison 6 : une connexion au proxy
// sans réponse ne retient plus le script jusqu'à la coupure de l'hôte ; le conseil suit la cause).
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createServer } from "node:net";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fakeContext } from "../../tests/lib/fake-context.ts";
import { FakeIncus } from "../../tests/lib/fake-incus.ts";
import { proxyPlan } from "../../shared/src/system/ipv4.ts";
import { PROBE_SCRIPT, probeReach, readProbe, type Cause } from "../src/services/egress/passage-reach.ts";
import { adviceFor } from "../src/services/egress/passage.ts";

const NEEDS = [{ host: "api.anthropic.com", port: 443 }];
const lines = (...v: unknown[]) => v.map((x) => JSON.stringify(x)).join("\n") + "\n";
const ADDR = { step: "address", ok: true };
const PROXY = { step: "proxy", ok: true };
const TARGET = { step: "target", target: "api.anthropic.com:443", ok: true };
const DONE = { step: "done" };
const causes = (r: ReturnType<typeof readProbe>): (Cause | undefined)[] => r.ok ? [] : r.failures.map((f) => f.cause);

test("a complete answer with every step ok is the only pass", () => {
  assert.deepEqual(readProbe(lines(ADDR, PROXY, TARGET, DONE), NEEDS), { ok: true });
});

test("every other shape of answer is a failed check, and names the step that failed", () => {
  const no = (why: string, step: string) => ({ step, ok: false, why, what: "x" });
  assert.deepEqual(causes(readProbe(lines(no("none", "address"), DONE), NEEDS)), ["probe"]);
  assert.deepEqual(causes(readProbe(lines(ADDR, no("silent", "proxy"), DONE), NEEDS)), ["proxy"]);
  assert.deepEqual(causes(readProbe(lines(ADDR, no("refused", "proxy"), DONE), NEEDS)), ["proxy"]);
  assert.deepEqual(causes(readProbe(lines(ADDR, PROXY, { ...no("denied", "target"), target: "api.anthropic.com:443" }, DONE), NEEDS)), ["domain"]);
  assert.deepEqual(causes(readProbe(lines(ADDR, PROXY, { ...no("silent", "target"), target: "api.anthropic.com:443" }, DONE), NEEDS)), ["service"], "a silent service is not a silent proxy");
  assert.deepEqual(causes(readProbe(lines(ADDR, PROXY, { ...no("service", "target"), target: "api.anthropic.com:443" }, DONE), NEEDS)), ["service"]);
  // Missing, partial, unreadable: never a pass.
  assert.deepEqual(causes(readProbe("", NEEDS)), ["unreadable"]);
  assert.deepEqual(causes(readProbe("not json\n", NEEDS)), ["unreadable"]);
  assert.deepEqual(causes(readProbe(lines(ADDR, PROXY), NEEDS)), ["unreadable"]);
  assert.deepEqual(causes(readProbe(lines(ADDR, PROXY, TARGET), NEEDS)), ["unreadable"], "no done line: the script did not finish");
  assert.deepEqual(causes(readProbe(lines(ADDR, PROXY, DONE), NEEDS)), ["unreadable"], "a need not checked");
  assert.deepEqual(causes(readProbe(lines(ADDR, PROXY, TARGET, DONE, { step: "other" }), NEEDS)), ["unreadable"], "an unknown step is outside the closed form");
  assert.deepEqual(causes(readProbe(lines(ADDR, { step: "proxy", ok: false, why: "bogus" }, DONE), NEEDS)), ["unreadable"]);
  assert.equal(readProbe(lines(ADDR, PROXY, TARGET, TARGET, DONE), NEEDS).ok, false, "a step written twice");
});

test("the host's cut is said as such and keeps what the probe had written", () => {
  assert.deepEqual(causes(readProbe(lines(ADDR), NEEDS, true)), ["timeout"]);
  assert.deepEqual(causes(readProbe("", NEEDS, true)), ["timeout"]);
  assert.deepEqual(causes(readProbe(lines(ADDR, { step: "proxy", ok: false, why: "silent", what: "no answer" }), NEEDS, true)), ["proxy"]);
  assert.deepEqual(causes(readProbe(lines(ADDR, PROXY, TARGET, DONE), NEEDS, true)), ["timeout"], "a call the host cut is never a pass");
});

test("what the container wrote is bounded and cleaned", () => {
  const r = readProbe(lines(ADDR, { step: "proxy", ok: false, why: "other", what: `${"a".repeat(500)}\u001b[31m` }), NEEDS);
  assert.ok(!r.ok);
  if (!r.ok) {
    assert.ok(r.failures[0]!.what.length <= 120);
    assert.doesNotMatch(r.failures[0]!.what, /\u001b/);
  }
});

test("the advice follows the cause the probe saw", () => {
  const f = (cause: Cause) => [{ name: "n", what: "w", cause }];
  const allow = (c: Cause) => /allowlist/.test(adviceFor(f(c)));
  const log = (c: Cause) => /forge-host egress log/.test(adviceFor(f(c)));
  assert.equal(allow("domain"), true);
  for (const c of ["proxy", "probe", "service", "timeout", "unreadable"] as Cause[]) assert.equal(allow(c), false, c);
  assert.equal(log("proxy"), true);
  assert.equal(log("domain"), false);
  assert.doesNotMatch(adviceFor(f("proxy")), /forge egress log/);
  assert.equal(adviceFor([{ name: "n", what: "w" }]), "", "no cause seen, no advice invented");
});

for (const [name, reply] of [
  ["not started (node missing)", { code: 127, stderr: "node: not found" }],
  ["the host's cut with nothing written", { code: 124, timedOut: true }],
  ["an exit that wrote a complete pass", { code: 1, stdout: lines(ADDR, PROXY, TARGET, DONE) }],
  ["an unreadable answer", { code: 0, stdout: "garbage\n" }],
  ["a partial answer", { code: 0, stdout: lines(ADDR, PROXY) }],
] as const) {
  test(`a probe that is ${name} leaves the container on its rule`, async () => {
    const fake = FakeIncus.withRuntime({ commit: "X", proxy: true });
    const ctx = fakeContext({ incus: fake, rules: [{ match: "forge-probe -- node -e", ...reply }] });
    const r = await probeReach(ctx, proxyPlan("10.77.0.1/24", 0), NEEDS);
    assert.equal(r.ok, false);
    assert.equal(fake.instances.get("agent-forge")!.has("forge-probe"), false);
  });
}

// The script itself, run with node against a local listener: a few hundred milliseconds of real time, the step limit.
const preload = (dir: string) => {
  // The probe's address comes from the machine: the test gives it one, whatever the machine has.
  const f = join(dir, "addr.cjs");
  writeFileSync(f, 'require("os").networkInterfaces = () => ({ eth0: [{ family: "IPv4", internal: false, address: "10.0.0.2" }] });\n');
  return f;
};
function runScript(port: number, extra: string[] = []): Promise<{ lines: Record<string, unknown>[]; exited: boolean }> {
  const dir = mkdtempSync(join(tmpdir(), "fpp-"));
  return new Promise((resolve) => {
    const child = spawn(process.execPath, ["-r", preload(dir), "-e", PROBE_SCRIPT, "127.0.0.1", String(port), ...extra],
      { env: { ...process.env, PROBE_STEP_MS: "300" }, stdio: ["ignore", "pipe", "ignore"] });
    let out = "";
    child.stdout.on("data", (d) => { out += d; });
    // Safety only: without the fix the script lives on, and this is what ends the test.
    const guard = setTimeout(() => child.kill("SIGKILL"), 8000);
    child.on("close", (code, signal) => {
      clearTimeout(guard);
      rmSync(dir, { recursive: true, force: true });
      resolve({ lines: out.split("\n").filter(Boolean).map((l) => JSON.parse(l)), exited: signal === null && code === 0 });
    });
  });
}

test("a connection to the proxy that gets no answer ends the script by itself, and the result says the proxy is silent", async () => {
  const sockets: import("node:net").Socket[] = [];
  const server = createServer((s) => { sockets.push(s); });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  try {
    const { lines: got, exited } = await runScript((server.address() as { port: number }).port, ["api.anthropic.com:443"]);
    assert.equal(exited, true, "the script exits on its own");
    assert.deepEqual(got.map((l) => l.step), ["address", "proxy", "done"]);
    assert.equal(got[1]!.why, "silent");
    assert.deepEqual(causes(readProbe(got.map((l) => JSON.stringify(l)).join("\n"), NEEDS)), ["proxy"]);
  } finally {
    sockets.forEach((s) => s.destroy());
    server.close();
  }
});

test("a proxy that refuses the connection is said refused, and the script exits", async () => {
  const server = createServer();
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const port = (server.address() as { port: number }).port;
  await new Promise((r) => server.close(r));
  const { lines: got, exited } = await runScript(port);
  assert.equal(exited, true);
  assert.equal(got[1]!.why, "refused");
});

// A fake proxy: any request line gets a plain answer, a CONNECT gets `status`.
async function connectStatus(status: number): Promise<Record<string, unknown>> {
  const server = createServer((s) => {
    s.on("data", (d) => { s.end(String(d).startsWith("CONNECT") ? `HTTP/1.1 ${status} X\r\n\r\n` : "HTTP/1.0 400 Bad\r\n\r\n"); });
    s.on("error", () => {});
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  try {
    const { lines: got, exited } = await runScript((server.address() as { port: number }).port, ["api.anthropic.com:443"]);
    assert.equal(exited, true);
    return got.find((l) => l.step === "target")!;
  } finally {
    server.close();
  }
}

test("a CONNECT answered 503 is the service's, not a refusal of the name; a 403 is the proxy's refusal", async () => {
  assert.equal((await connectStatus(503)).why, "service");
  assert.equal((await connectStatus(502)).why, "service");
  assert.equal((await connectStatus(403)).why, "denied");
});
