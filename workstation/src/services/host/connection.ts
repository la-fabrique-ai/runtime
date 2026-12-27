// The shared SSH connection to a host (the alias's ControlMaster), opened by forge
// itself, once, before anything else reaches the host, and without the SSH agent.
//
// Why: every new connection signs, and a hardware key asks for a touch at each
// signature. OpenSSH does not serialise two opens of the same master: the one that
// loses the race on the socket says "ControlSocket … already exists, disabling
// multiplexing" and goes on with a connection of its own (its own touch). So forge
// takes a lock (a directory next to the sockets, shared by every forge process of
// this machine), checks the master, opens it if it is not there, and lets go.
//
// The master is opened with ForwardAgent=no: a multiplexed session never gets the
// agent when its master was opened without it, whatever the session asks.
// The commands that want the agent (remoteAttachForwarding, remoteExecForwarding)
// keep a connection of their own.
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { answerText, ForgeError, type Context } from "../../../../shared/src/system/context.ts";
import { sshDir } from "../install/paths.ts";
import { ConnectionLadder } from "./connection-ladder.ts";
import { agentRefused, agentRefusedSentence, permissionDenied, permissionDeniedSentence, SignatureMissed } from "./agent-refused.ts";
import { awaitHuman, awaitingHuman, liftHumanWait, waitingSentence } from "./human-wait.ts";
import { probeHost } from "./probe.ts";
import { banHint, connectionTimedOut } from "./ssh-failure.ts";
import type { LaptopHost } from "./state.ts";

// A touch can take a while to come: another forge waits this long for the one that opens.
export const LOCK_WAIT_MS = 120_000;
const POLL_MS = 200;

const opening = new Map<string, Promise<void>>();

// For the tests: no opening in flight is remembered.
export const forgetOpenings = (): void => opening.clear();

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

// ssh's own check of the master: 0 when it answers.
export async function connectionOpen(ctx: Context, host: LaptopHost): Promise<boolean> {
  return (await ctx.exec(["ssh", "-O", "check", host.name])).code === 0;
}

function alive(pid: number): boolean {
  try { process.kill(pid, 0); return true; } catch (e) { return (e as NodeJS.ErrnoException).code === "EPERM"; }
}

// The lock is a directory (mkdir is atomic) holding the pid of its owner, so a
// forge that died with it does not block the others.
function lockPath(host: LaptopHost): string {
  return join(sshDir(), "forge-cm", `${host.name}.lock`);
}

function tryLock(path: string): boolean {
  try {
    mkdirSync(path, { mode: 0o700 });
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e;
    let pid = NaN;
    try { pid = Number(readFileSync(join(path, "pid"), "utf8")); } catch { /* being written */ }
    if (Number.isInteger(pid) && pid > 0 && !alive(pid)) {
      // Renamed away first (atomic): of two processes that see the same dead owner, one wins the
      // rename, the other finds nothing to remove and loses nothing it just took.
      const stale = `${path}.stale-${process.pid}`;
      try { renameSync(path, stale); rmSync(stale, { recursive: true, force: true }); } catch { /* the other one did */ }
      return tryLock(path);
    }
    return false;
  }
  writeFileSync(join(path, "pid"), String(process.pid));
  return true;
}

// Opens a master with `argv` (an ssh command that ends in -fN) and says why it did not open. The
// output is captured, so that "agent refused operation" can be told from a host that never answered;
// a PIN or a host-key question is still asked in the terminal (ssh reads /dev/tty), and what ssh
// printed is shown, cleaned. `failure` makes the error of an ssh that failed for another reason.
export async function spawnMaster(ctx: Context, argv: string[], name: string, failure: (code: number, stderr: string) => Error): Promise<void> {
  const r = await ctx.exec(argv);
  if (r.stderr.trim() !== "") ctx.err(answerText(r.stderr));
  if (r.code === 255 && agentRefused(r.stderr)) throw new SignatureMissed(agentRefusedSentence(name));
  if (r.code !== 0) throw failure(r.code, r.stderr);
}

// An open that the ladder forbids for now: the previous one failed, and ssh is not asked again before its rung.
export class ConnectionBlocked extends ForgeError {}

// An open that a background process does not make: a signature was asked of the human and not given, so none is
// asked again before a gesture of theirs (human-wait.ts).
export class AwaitingHuman extends ForgeError {}

// `waitMs`: the longest this call waits for another process's open (a caller with a timeout of its own).
// `lift`: a gesture of the human (forge connection open): the wait for the human and the ladder do not hold this open
// back, and it makes the one request. By default, whoever has a terminal.
export type OpenOptions = { now?: () => number; interactive?: boolean; waitMs?: number; lift?: boolean };

// One open under the lock: the master is checked, the ladder consulted, then ssh asked, once.
export async function openMaster(ctx: Context, host: LaptopHost, o: OpenOptions = {}): Promise<void> {
  const lock = lockPath(host);
  const ladder = new ConnectionLadder(host, o.now);
  mkdirSync(join(sshDir(), "forge-cm"), { recursive: true, mode: 0o700 });
  const deadline = Date.now() + Math.min(o.waitMs ?? LOCK_WAIT_MS, LOCK_WAIT_MS);
  const interactive = o.interactive ?? Boolean(process.stdin.isTTY);
  const lift = o.lift ?? interactive;
  while (!tryLock(lock)) {
    // The other forge opens it: when it lets go, the master is there.
    if (Date.now() > deadline) {
      // Only the holder knows why it is slow: a signature asked (it sets the wait itself when ssh says so), or a
      // host that does not answer (the ladder takes over). A caller that merely gave up waiting for the lock asked
      // nothing, so it records nothing: the host would else be shown as waiting for the human, and never probed again.
      throw new ForgeError(`another forge has been opening the connection to ${host.name} for longer than this call may wait: check that its prompt (a PIN, a touch) was answered.`);
    }
    await sleep(POLL_MS);
  }
  try {
    if (await connectionOpen(ctx, host)) { ladder.succeeded(); liftHumanWait(host); return; }
    if (!lift) {
      // Checked under the lock: of two processes that passed the door together, the second finds the wait the first set.
      if (awaitingHuman(host)) throw new AwaitingHuman(waitingSentence(host.name));
      // The previous open failed (maybe in another process): not before its rung. Each connection counts
      // against this machine's address on a public host.
      // A person at the keyboard (forge connection open, after a PIN or a touch missed) is not held back by it.
      const wait = ladder.blockedFor();
      if (wait > 0) throw new ConnectionBlocked(`the last try to open the connection to ${host.name} failed: forge does not try again for ${Math.ceil(wait / 1000)} s`);
      // The host did not answer the last time, so no signature was asked: before one is, find out without authenticating
      // whether it answers now. Only then the one open that signs.
      if (ladder.failing()) {
        const p = await probeHost(ctx, host);
        if (!p.answers) {
          ladder.failed();
          throw new ForgeError(`could not reach ${host.name} (ssh exit code ${p.code}): the host does not answer${connectionTimedOut(p.stderr) ? ": connection timed out" + banHint(host, p.stderr) : ""}`);
        }
      }
    }
    try {
      // The terminal is inherited: a PIN or a touch is asked there. -fN: authenticated, then
      // in the background (the alias's ControlPersist says for how long); -M: this one is the master.
      // With no terminal on stdin (the console's engine) nothing can be typed: BatchMode.
      const batch = interactive ? [] : ["-o", "BatchMode=yes"];
      await spawnMaster(ctx, ["ssh", ...batch, "-o", "ForwardAgent=no", "-o", "ControlMaster=yes", "-fN", host.name], host.name,
        // ssh's own words for a connection that got no answer ride along: `answered` (remote.ts) reads them.
        (code, stderr) => permissionDenied(stderr) ? new SignatureMissed(permissionDeniedSentence(host.name, stderr)) : new ForgeError(`could not open the connection to ${host.name} (ssh exit code ${code})${connectionTimedOut(stderr) ? ": connection timed out" : ""}${connectionTimedOut(stderr) ? banHint(host, stderr) : ""}`));
      if (!(await connectionOpen(ctx, host))) throw new ForgeError(`the connection to ${host.name} opened but does not answer: ssh -O check ${host.name} fails`);
    } catch (e) {
      if (e instanceof SignatureMissed) {
        // The host answered and a signature was asked: not an unreachable host (the ladder starts over), and no
        // other request before the human's gesture. After a gesture that failed the same way, the wait starts again.
        ladder.succeeded();
        awaitHuman(host, "refused", o.now);
      } else {
        // The host did not answer: no signature was asked, the ladder and the probe take over. A gesture that met
        // an unreachable host leaves nothing to wait for.
        ladder.failed();
        if (lift) liftHumanWait(host);
      }
      throw e;
    }
    ladder.succeeded();
    liftHumanWait(host);
  } finally {
    rmSync(lock, { recursive: true, force: true });
  }
}

/** Milliseconds the ladder still forbids an open of `host`'s connection (0: allowed). */
export const connectionBlockedFor = (host: LaptopHost, now?: () => number): number => new ConnectionLadder(host, now).blockedFor();

// The connection to `host`, open when this returns; one open per host and process, and
// one across processes (the lock). An open that failed is tried again by the next call.
export function ensureConnection(ctx: Context, host: LaptopHost, o: OpenOptions = {}): Promise<void> {
  const known = opening.get(host.name);
  if (known) return known;
  const p = openMaster(ctx, host, o).catch((e) => { opening.delete(host.name); throw e; });
  opening.set(host.name, p);
  return p;
}

// Closes the master (ssh -O exit); nothing to close is not an error.
export async function closeConnection(ctx: Context, host: LaptopHost): Promise<void> {
  opening.delete(host.name);
  await ctx.exec(["ssh", "-O", "exit", host.name]);
}

export const connectionLockExists = (host: LaptopHost): boolean => existsSync(lockPath(host));
