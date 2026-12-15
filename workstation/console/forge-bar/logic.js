// The forge mod's logic: plain functions, no import of the app's view library,
// so that `node --test` runs them. main.js only calls these and the app's own API.

export const POLL_EVERY_MS = 30000;

// Control characters (C0, DEL, C1): a text from a host must not move the
// cursor or ring a bell in the bar.
const clean = (text) => String(text).replace(/[\x00-\x1f\x7f-\x9f]/g, "");

// "forge: 2 working · 1 idle · 1 free", an orchestrator that is not active and
// an unreachable host named.
export function barText(report) {
  const ok = report.hosts.filter((h) => h.error === null);
  const down = report.hosts.filter((h) => h.error !== null).map((h) => clean(h.host));
  const sum = (key) => ok.reduce((n, h) => n + (h.executors?.[key] ?? 0), 0);
  const parts = [];
  for (const key of ["working", "idle", "free"]) {
    const n = sum(key);
    if (n > 0) parts.push(`${n} ${key}`);
  }
  for (const h of ok) {
    if (h.orchestrator !== null && h.orchestrator !== "active") parts.push(`${clean(h.host)}: orchestrator ${clean(h.orchestrator)}`);
  }
  if (down.length > 0) parts.push(`${down.join(", ")} unreachable`);
  if (report.hosts.length === 0) parts.push("no host");
  return `forge: ${parts.length === 0 ? "quiet" : parts.join(" · ")}`;
}

// The two "workspace" spaces a machine shows become one named after the agent:
// a space on the Herdr machine `<host>-<member>` that nobody named is renamed
// `<member>`. Only the machine and `named` are read, never the space's id.
export function spaceRenames(spaces, hosts) {
  const byLength = [...hosts].sort((a, b) => b.length - a.length);
  const renames = [];
  for (const space of spaces) {
    if (space.named || typeof space.machine !== "string") continue;
    const host = byLength.find((h) => space.machine.startsWith(`${h}-`) && space.machine.length > h.length + 1);
    if (host !== undefined) renames.push({ id: space.id, name: space.machine.slice(host.length + 1) });
  }
  return renames;
}

// The wait after the n-th poll in a row where a host did not answer: 2 s, 5 s, 15 s, 60 s, then 60 s (the same
// ladder as workstation/src/services/host/backoff.ts; the mod is installed alone, so it keeps its own copy,
// which workstation/tests/host-backoff.test.ts compares with that one).
export const RETRY_LADDER_MS = [2000, 5000, 15000, 60000];
export function retryDelayMs(failures) {
  return failures <= 0 ? 0 : RETRY_LADDER_MS[Math.min(failures, RETRY_LADDER_MS.length) - 1];
}

// Whether a report says a host did not answer.
export const hasFailure = (report) => report.hosts.some((h) => h.error !== null);

// Never while a call is running, and at most every 30 s: a slow host must not
// pile up SSH sessions. After `failures` polls in a row that found a host down,
// never sooner than the retry ladder says either.
export function shouldPoll(inFlight, lastStartMs, nowMs, failures = 0) {
  if (inFlight) return false;
  if (lastStartMs === null) return true;
  return nowMs - lastStartMs >= Math.max(POLL_EVERY_MS, retryDelayMs(failures));
}
