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
export type Failure = { name: string; what: string };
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

// Runs in the probe with node: `node -e SCRIPT <proxy host> <proxy port> <host:port>...`. Prints one JSON line.
export const PROBE_SCRIPT = `
const http = require("http"), tls = require("tls"), net = require("net");
const [phost, pport, ...targets] = process.argv.slice(1);
const limit = (promise) => new Promise((resolve) => {
  const timer = setTimeout(() => resolve({ ok: false, what: "no answer in 20 s" }), 20000);
  promise.then((r) => { clearTimeout(timer); resolve(r); }, (e) => { clearTimeout(timer); resolve({ ok: false, what: String(e && e.code || e) }); });
});
const proxyAnswers = () => new Promise((resolve, reject) => {
  const s = net.connect(Number(pport), phost, () => s.write("GET / HTTP/1.0\\r\\n\\r\\n"));
  let buf = "";
  s.on("data", (d) => { buf += d; if (/^HTTP\\//.test(buf)) { s.destroy(); resolve({ ok: true }); } else if (buf.length > 4096) { s.destroy(); resolve({ ok: false, what: "not an HTTP proxy" }); } });
  s.on("error", reject);
  s.on("close", () => resolve({ ok: false, what: "closed without an answer" }));
});
const refusedByProxy = (res) => res.statusCode === 403 && res.headers["x-squid-error"] !== undefined;
const reach = (host, port) => new Promise((resolve, reject) => {
  if (port === "80") {
    const rq = http.request({ host: phost, port: Number(pport), method: "HEAD", path: "http://" + host + "/", headers: { Host: host } }, (res) => {
      res.resume();
      resolve(refusedByProxy(res) ? { ok: false, what: "refused by the proxy (403)" } : { ok: true });
    });
    rq.on("error", reject);
    rq.end();
    return;
  }
  const rq = http.request({ host: phost, port: Number(pport), method: "CONNECT", path: host + ":" + port });
  rq.on("connect", (res, socket) => {
    if (res.statusCode !== 200) { socket.destroy(); resolve({ ok: false, what: "refused by the proxy (" + res.statusCode + ")" }); return; }
    // No credential is sent and nothing is trusted from the answer: a certificate error does not matter here.
    const s = tls.connect({ socket, servername: host, rejectUnauthorized: false }, () => s.write("HEAD / HTTP/1.1\\r\\nHost: " + host + "\\r\\nConnection: close\\r\\n\\r\\n"));
    let buf = "";
    s.on("data", (d) => { buf += d; if (/^HTTP\\/1\\.[01] \\d{3}/.test(buf)) { s.destroy(); resolve({ ok: true }); } else if (buf.length > 4096) { s.destroy(); resolve({ ok: false, what: "not an HTTP answer" }); } });
    s.on("error", (e) => resolve({ ok: false, what: "the service did not answer (" + (e.code || e.message) + ")" }));
    s.on("close", () => resolve({ ok: false, what: "the service closed without an answer" }));
  });
  rq.on("error", reject);
  rq.end();
});
(async () => {
  const proxy = await limit(proxyAnswers());
  const results = proxy.ok ? await Promise.all(targets.map(async (t) => { const [h, p] = t.split(":"); return { target: t, ...(await limit(reach(h, p))) }; })) : [];
  console.log(JSON.stringify({ proxy, results }));
})();
`;

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

// The probe's one line, read closed: anything else is a failed check.
export function readProbe(stdout: string, needs: Need[]): Reach {
  let seen: unknown;
  try { seen = JSON.parse(stdout.trim().split("\n").pop() ?? ""); } catch { seen = null; }
  if (!isObject(seen) || !isObject(seen.proxy) || !Array.isArray(seen.results)) {
    return { ok: false, failures: [{ name: "the check", what: "the probe's answer could not be read" }] };
  }
  const say = (v: unknown): string => printableText(typeof v === "string" ? v.slice(0, 120) : "failed");
  if (seen.proxy.ok !== true) return { ok: false, failures: [{ name: "the proxy", what: say(seen.proxy.what) }] };
  const failures: Failure[] = [];
  for (const need of needs) {
    const target = `${need.host}:${need.port}`;
    const r = seen.results.find((x) => isObject(x) && x.target === target);
    if (!isObject(r) || r.ok !== true) failures.push({ name: need.host, what: isObject(r) ? say(r.what) : "not checked" });
  }
  return failures.length === 0 ? { ok: true } : { ok: false, failures };
}

// The probe: made, asked, removed, whatever happens in between. Never leaves one behind for the next run.
export async function probeReach(ctx: Context, plan: ProxyPlan, needs: Need[]): Promise<Reach> {
  const fail = (what: string): Reach => ({ ok: false, failures: [{ name: "the check", what }] });
  try {
    if (await instanceExists(ctx, PROBE)) await deleteInstance(ctx, PROBE);
    const launched = await ctx.exec(incus("launch", BASE_IMAGE, PROBE, "--profile", PROFILE,
      "-c", "user.forge.role=probe", "-c", "boot.autostart=false", "-c", "limits.memory=128MiB",
      ...strictLaunchArgs(plan, egressNames(forgeProject()))));
    if (launched.code !== 0) return fail(`the probe could not be launched: ${answerText(launched.stderr) || `exit code ${launched.code}`}`);
    await waitReady(ctx, PROBE, { attempts: 30 });
    const r = await instanceCall(ctx, PROBE, ["exec", PROBE, "--", "node", "-e", PROBE_SCRIPT,
      plan.proxyAddress, String(PROXY_PORT), ...needs.map((n) => `${n.host}:${n.port}`)], { timeoutMs: PROBE_CALL_MS });
    if (r.timedOut) return fail("the probe did not answer in time");
    if (r.code !== 0) return fail(`the probe failed: ${answerText(r.stderr) || `exit code ${r.code}`}`);
    return readProbe(r.stdout, needs);
  } catch (e) {
    return fail(e instanceof ForgeError ? e.message : `the probe failed: ${(e as Error).message}`);
  } finally {
    await deleteInstance(ctx, PROBE).catch(() => undefined);
  }
}
