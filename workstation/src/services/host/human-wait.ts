// "Waiting for the human" (T-130): a background open of a host's shared connection asked the SSH agent for a
// signature, and none came (refused, missed, or no answer). From then on NO background process of this machine
// asks again for that host: each request is a prompt the human finds in the agent when they come back, and a
// connection that the host's firewall and fail2ban count. Only a gesture of the human lifts it (a command by hand
// in a terminal, `forge connection open`, and, from the console, the reconnect button or a gesture aimed at
// that host): it makes ONE request, and if that fails the same way the wait starts again.
//
// A file next to the sockets (~/.ssh/forge-cm/<host>.waiting, 0600 in a 0700 directory, like the ladder and the
// lock), not memory: the processes that reopen together are separate ones, and the state survives a restart of
// any of them. No secret in it. Time, a wake of the machine and the return of the network never lift it.
//
// A file that is there but unreadable or odd STAYS a wait (see `awaitingHuman`): the human lifts it with the
// next gesture, whereas treating it as absent would reopen the loop of requests this exists to end.
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { sshDir } from "../install/paths.ts";

export type WaitReason = "refused" | "unanswered";
export type HumanWait = { since: number; why: WaitReason };

export const waitPath = (host: { name: string }): string => join(sshDir(), "forge-cm", `${host.name}.waiting`);

/** True when a wait is recorded for the host. Present but unreadable counts as a wait; only absence is "not waiting". */
export function awaitingHuman(host: { name: string }): boolean {
  return existsSync(waitPath(host));
}

/** What the file says, or null when there is no wait, or it says something odd (the wait stands all the same). */
export function humanWait(host: { name: string }): HumanWait | null {
  try {
    const v = JSON.parse(readFileSync(waitPath(host), "utf8")) as { since?: unknown; why?: unknown };
    if (typeof v.since !== "number" || !Number.isFinite(v.since)) return null;
    return { since: v.since, why: v.why === "unanswered" ? "unanswered" : "refused" };
  } catch { return null; }
}

/** A background open asked for a signature and got none: record it, once (the first time stays). */
export function awaitHuman(host: { name: string }, why: WaitReason, now: () => number = Date.now): void {
  if (awaitingHuman(host)) return;
  // A file that cannot be written must not hide the failure that led here: the caller's error stays the one said.
  try {
    mkdirSync(join(sshDir(), "forge-cm"), { recursive: true, mode: 0o700 });
    const path = waitPath(host);
    const tmp = `${path}.tmp-${process.pid}`;
    writeFileSync(tmp, JSON.stringify({ since: now(), why }), { mode: 0o600 });
    renameSync(tmp, path);
  } catch { /* the ladder-free loop this would stop is then the same as before this file existed */ }
}

/** The human's gesture: the wait is over, one request may be made. The function the console's engine calls. */
export function liftHumanWait(host: { name: string }): void {
  rmSync(waitPath(host), { force: true });
}

export const waitingSentence = (name: string): string =>
  `the shared connection to ${name} waits for you: a signature was asked of your SSH agent and not given, so forge does not ask again by itself. `
  + "Run forge connection open in a terminal (answer the agent's prompt when it comes) to try again.";
