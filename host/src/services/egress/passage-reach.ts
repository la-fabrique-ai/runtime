// Before the rule of a container changes, the passage checks that the proxy answers and lets through what that
// container needs (its tool's provider, the Studio for the orchestrator). A container still on the old direct rule
// cannot reach the proxy at all (that rule rejects every private range, and the proxy is on the bridge, in one:
// the bridge must lie in PRIVATE_RANGES), so the check starts from a probe: a throwaway container of the base
// image, launched on the destination rule (the proxy and DHCP, nothing else), removed at once. It carries no
// credential and no direct way out. One probe serves every container of a kind; a probe that cannot be made
// or read is a failed check, never a pass.
//
// "Reach" : the proxy accepts the connection to the name and the port, and the service answers (any code,
// no credential sent). A refusal by the proxy itself (403 with squid's error header) is a failure.
import { ForgeError, answerText, type Context } from "../../../../shared/src/system/context.ts";
import { printableText } from "../../../../shared/src/safe-text/printable.ts";
import type { ProjectConfig } from "../../../../shared/src/config/project-config.ts";
import type { ProxyPlan } from "../../../../shared/src/system/ipv4.ts";
import { BASE_IMAGE } from "../incus/containers.ts";
import { deleteInstance, forgeProject, incus, instanceCall, instanceExists, waitReady } from "../incus/incus.ts";
import { PROFILE, PROXY_PORT, egressNames } from "../incus/objects.ts";
import { forgeNeedsOf } from "./effective-list.ts";
import { strictLaunchArgs } from "./strict.ts";

export type Kind = "executor" | "orchestrator" | "control" | "preview";
export type Need = { host: string; port: number };
// `cause`: what the probe saw, which the advice follows. "domain": the proxy refused a name. "proxy": the proxy
// did not answer, refused the connection or is not an HTTP proxy. "service": a service behind the proxy did not
// answer. "probe": the probe could not be made, or has no address. "timeout": the host cut the call.
// "unreadable": no usable answer.
export type Cause = "domain" | "proxy" | "service" | "probe" | "timeout" | "unreadable";
export type Failure = { name: string; what: string; cause?: Cause };
export type Reach = { ok: true } | { ok: false; failures: Failure[] };

export const PROBE = "forge-probe";
const PROBE_CALL_MS = 90_000;

// What each kind needs the proxy to let through. The preview needs nothing of its own (only the proxy).
// Third-party connector domains are not known to forge: `unverifiable` says so.
export function needsFor(kind: Kind, p: ProjectConfig): { needs: Need[]; unverifiable: string[] } {
  const forge = forgeNeedsOf(p);
  let studio: Need | null = null;
  if (p.tickets.studio) {
    const u = new URL(p.tickets.studio.origin);
    studio = { host: u.hostname.toLowerCase(), port: Number(u.port) || (u.protocol === "http:" ? 80 : 443) };
  }
  const providers = Object.keys(forge).filter((h) => h !== studio?.host).map((host) => ({ host, port: 443 }));
  switch (kind) {
    case "executor":
    case "control":
      return { needs: providers, unverifiable: [] };
    case "orchestrator":
      return {
        needs: studio ? [studio] : [],
        unverifiable: p.tickets.adapter === null ? [] : ["the external ticket connector (a third-party program): the domains it reaches cannot be checked"],
      };
    case "preview":
      return { needs: [], unverifiable: [] };
  }
}

// Runs in the probe with node: `node -e SCRIPT <proxy host> <proxy port> <host:port>...`. Prints one JSON line per
// step, as the step ends (address, proxy, then each target), and a last line `{"step":"done"}`; then it exits by
// itself, whatever connection is still pending (a step that gets no answer is cut at its limit, and a socket left
// open must never keep the script alive until the host cuts the call). A line says `ok` and, when it is false,
// `why`: "none" (no address), "silent" (no answer), "refused" (the connection was refused), "denied" (the proxy
// refused the name), "service" (the service did not answer), "other".
export const PROBE_SCRIPT = `
const http = require("http"), tls = require("tls"), net = require("net"), os = require("os");
const [phost, pport, ...targets] = process.argv.slice(1);
const STEP_MS = Number(process.env.PROBE_STEP_MS) || 20000;
const say = (o) => process.stdout.write(JSON.stringify(o) + "\\n");
const limit = (promise) => new Promise((resolve) => {
  const timer = setTimeout(() => resolve({ ok: false, why: "silent", what: "no answer in " + STEP_MS / 1000 + " s" }), STEP_MS);
  promise.then((r) => { clearTimeout(timer); resolve(r); }, (e) => { clearTimeout(timer); resolve({ ok: false, why: e && e.code === "ECONNREFUSED" ? "refused" : "other", what: String(e && e.code || e) }); });
});
const hasAddress = () => Object.values(os.networkInterfaces()).some((l) => (l || []).some((a) => a.family === "IPv4" && !a.internal));
const address = () => new Promise((resolve) => {
  const start = Date.now();
  const look = () => {
    if (hasAddress()) resolve({ ok: true });
    else if (Date.now() - start >= STEP_MS) resolve({ ok: false, why: "none", what: "no IPv4 address after " + STEP_MS / 1000 + " s" });
    else setTimeout(look, 250);
  };
  look();
});
const proxyAnswers = () => new Promise((resolve, reject) => {
  const s = net.connect(Number(pport), phost, () => s.write("GET / HTTP/1.0\\r\\n\\r\\n"));
  let buf = "";
  s.on("data", (d) => { buf += d; if (/^HTTP\\//.test(buf)) { s.destroy(); resolve({ ok: true }); } else if (buf.length > 4096) { s.destroy(); resolve({ ok: false, why: "other", what: "not an HTTP proxy" }); } });
  s.on("error", reject);
  s.on("close", () => resolve({ ok: false, why: "other", what: "closed without an answer" }));
});
const refusedByProxy = (res) => res.statusCode === 403 && res.headers["x-squid-error"] !== undefined;
const reach = (host, port) => new Promise((resolve, reject) => {
  if (port === "80") {
    const rq = http.request({ host: phost, port: Number(pport), method: "HEAD", path: "http://" + host + "/", headers: { Host: host } }, (res) => {
      res.resume();
      resolve(refusedByProxy(res) ? { ok: false, why: "denied", what: "refused by the proxy (403)" } : { ok: true });
    });
    rq.on("error", reject);
    rq.end();
    return;
  }
  const rq = http.request({ host: phost, port: Number(pport), method: "CONNECT", path: host + ":" + port });
  rq.on("connect", (res, socket) => {
    // Only a 403 is the proxy refusing the name; a 502, 503 or 504 is the proxy failing to reach the service.
    if (res.statusCode !== 200) { socket.destroy(); resolve(res.statusCode === 403 ? { ok: false, why: "denied", what: "refused by the proxy (403)" } : { ok: false, why: "service", what: "the proxy could not reach the service (" + res.statusCode + ")" }); return; }
    // No credential is sent and nothing is trusted from the answer: a certificate error does not matter here.
    const s = tls.connect({ socket, servername: host, rejectUnauthorized: false }, () => s.write("HEAD / HTTP/1.1\\r\\nHost: " + host + "\\r\\nConnection: close\\r\\n\\r\\n"));
    let buf = "";
    s.on("data", (d) => { buf += d; if (/^HTTP\\/1\\.[01] \\d{3}/.test(buf)) { s.destroy(); resolve({ ok: true }); } else if (buf.length > 4096) { s.destroy(); resolve({ ok: false, why: "service", what: "not an HTTP answer" }); } });
    s.on("error", (e) => resolve({ ok: false, why: "service", what: "the service did not answer (" + (e.code || e.message) + ")" }));
    s.on("close", () => resolve({ ok: false, why: "service", what: "the service closed without an answer" }));
  });
  rq.on("error", reject);
  rq.end();
});
(async () => {
  const addr = await address();
  say({ step: "address", ...addr });
  if (addr.ok) {
    const proxy = await limit(proxyAnswers());
    say({ step: "proxy", ...proxy });
    if (proxy.ok) {
      await Promise.all(targets.map(async (t) => { const [h, p] = t.split(":"); say({ step: "target", target: t, ...(await limit(reach(h, p))) }); }));
    }
  }
  // The exit is the script's own, once the lines are out: nothing pending can hold it.
  process.stdout.write(JSON.stringify({ step: "done" }) + "\\n", () => process.exit(0));
})();
`;

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const WHY = new Set(["none", "silent", "refused", "denied", "service", "other"]);
const OF_WHY: Record<string, Cause> = { none: "probe", silent: "proxy", refused: "proxy", other: "proxy", denied: "domain", service: "service" };

// What the probe wrote, read closed (one JSON line per step, then `done`): anything else is a failed check. A
// failing step is named whatever else is missing; a pass needs the address, the proxy, every need and `done`.
// What the container wrote is text: bounded, printable, shown as data. `hostCut`: the host cut the call.
export function readProbe(stdout: string, needs: Need[], hostCut = false): Reach {
  const say = (v: unknown): string => printableText(typeof v === "string" ? v.slice(0, 120) : "failed");
  const lines = stdout.split("\n").map((l) => l.trim()).filter((l) => l !== "");
  const seen = new Map<string, Record<string, unknown>>();
  let done = false;
  let unreadable = false;
  for (const line of lines.slice(0, 64)) {
    let v: unknown;
    try { v = JSON.parse(line); } catch { v = null; }
    if (!isObject(v) || typeof v.step !== "string") { unreadable = true; continue; }
    if (v.step === "done") { done = true; continue; }
    const key = v.step === "target" ? `target ${String(v.target)}` : v.step;
    const valid = (v.step === "address" || v.step === "proxy" || (v.step === "target" && typeof v.target === "string"))
      && typeof v.ok === "boolean" && (v.ok || WHY.has(v.why as string)) && !seen.has(key);
    if (!valid) { unreadable = true; continue; }
    seen.set(key, v);
  }
  const cut = (what: string): Failure => ({ name: "the check", what, cause: hostCut ? "timeout" : "unreadable" });
  const failures: Failure[] = [];
  const fail = (v: Record<string, unknown>, name: string) => {
    // On a target the proxy has answered already: a silence or an error there is the service's, not the proxy's.
    const cause = OF_WHY[v.why as string] ?? "proxy";
    failures.push({ name, what: say(v.what), cause: v.step === "target" && cause === "proxy" ? "service" : cause });
  };
  const address = seen.get("address");
  const proxy = seen.get("proxy");
  if (address?.ok === false) fail(address, "the probe");
  else if (proxy?.ok === false) fail(proxy, "the proxy");
  else if (address === undefined || proxy === undefined) {
    failures.push(cut(hostCut
      ? `the host cut the call before the probe finished (last step written: ${address === undefined ? "none" : "the address"})`
      : "the probe's answer could not be read"));
  } else {
    for (const need of needs) {
      const r = seen.get(`target ${need.host}:${need.port}`);
      if (r === undefined) failures.push({ ...cut("not checked"), name: need.host });
      else if (r.ok !== true) fail(r, need.host);
    }
  }
  // A call the host cut is never a pass, whatever was written before the cut.
  if (failures.length === 0 && (hostCut || !done || unreadable)) {
    failures.push(cut(hostCut ? "the host cut the call before the probe finished" : "the probe's answer could not be read"));
  }
  return failures.length === 0 ? { ok: true } : { ok: false, failures };
}

// The probe: made, asked, removed, whatever happens in between. Never leaves one behind for the next run.
export async function probeReach(ctx: Context, plan: ProxyPlan, needs: Need[]): Promise<Reach> {
  const fail = (what: string): Reach => ({ ok: false, failures: [{ name: "the check", what, cause: "probe" }] });
  try {
    if (await instanceExists(ctx, PROBE)) await deleteInstance(ctx, PROBE);
    const launched = await ctx.exec(incus("launch", BASE_IMAGE, PROBE, "--profile", PROFILE,
      "-c", "user.forge.role=probe", "-c", "boot.autostart=false", "-c", "limits.memory=128MiB",
      ...strictLaunchArgs(plan, egressNames(forgeProject()))));
    if (launched.code !== 0) return fail(`the probe could not be launched: ${answerText(launched.stderr) || `exit code ${launched.code}`}`);
    await waitReady(ctx, PROBE, { attempts: 30 });
    const r = await instanceCall(ctx, PROBE, ["exec", PROBE, "--", "node", "-e", PROBE_SCRIPT,
      plan.proxyAddress, String(PROXY_PORT), ...needs.map((n) => `${n.host}:${n.port}`)], { timeoutMs: PROBE_CALL_MS });
    // The host's cut keeps what the probe had written. A probe that did not start (node missing, exec refused)
    // wrote nothing and says why. Whatever the exit, only a complete answer with no failing step is a pass.
    if (r.timedOut) return readProbe(r.stdout, needs, true);
    if (r.code !== 0) {
      const read = readProbe(r.stdout, needs);
      if (!read.ok && read.failures.some((f) => f.cause !== "unreadable")) return read;
      return fail(`the probe did not start or failed: ${answerText(r.stderr) || `exit code ${r.code}`}`);
    }
    return readProbe(r.stdout, needs);
  } catch (e) {
    return fail(e instanceof ForgeError ? e.message : `the probe failed: ${(e as Error).message}`);
  } finally {
    await deleteInstance(ctx, PROBE).catch(() => undefined);
  }
}
