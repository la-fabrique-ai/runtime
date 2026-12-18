// The engine that stays open (T-54.2). One per console: the screen starts it with `engine.sh serve <dir>` and
// talks to it through files (spool.ts). It outlives the `exec` that started it and the console itself, so it
// stops on its own: when no screen has beaten for IDLE_MS. A live engine is reused, never doubled; a pid file left by
// a dead process, or whose number another program took, is recognised and replaced.
import { execFileSync } from "node:child_process";
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, renameSync, statSync, unlinkSync, watch, writeFileSync } from "node:fs";
import { join } from "node:path";
import { cloneRoot, codeStamp } from "./code-stamp.ts";
import {
  ALIVE_MS, CODE_CHECK_MS, FILES, IDLE_MS, KEEP_MS, RETIRE_AFTER_MS, REQ_NAME, V, judge, parseAlive, parsePid, parseRequest, reqFile, resFile, runFile,
  type PidFile, type Probe, type Request,
} from "./spool.ts";

export type Handler = (action: string, json: string) => Promise<unknown>;
export type Host = Probe & {
  now(): number; sleep(ms: number): Promise<void>; pid: number; token: string; kill(pid: number): void;
  /** The stamp of the clone's code (code-stamp.ts); absent: the engine does not watch its code. */
  stamp?(): string;
};

const UNREADABLE = { error: { code: "failed", message: "Le moteur n’a pas pu lire la demande." } };
const OTHER = { error: { code: "failed", message: "Cette demande était pour un autre moteur : elle n’a pas été lancée." } };
/** After claiming the folder, the time a rival that wrote its pid file at the same moment has to show itself. */
export const CONFIRM_MS = 150;

export class Daemon {
  /** The last time a screen spoke (a beat, a request): the engine stops IDLE_MS after it. */
  lastTalk: number;
  private lastTick: number;
  private stopped = false;
  private inflight = 0;
  private readonly codeAtStart: string | null;
  private codeNow: string | null;
  private lastCodeCheck: number;
  /** When this engine found its code older than the clone's; it retires RETIRE_AFTER_MS later, once idle. */
  private staleSince: number | null = null;
  private readonly taken = new Set<string>();

  readonly dir: string;
  private readonly handle: Handler;
  private readonly host: Host;

  constructor(dir: string, handle: Handler, host: Host) {
    this.dir = dir;
    this.handle = handle;
    this.host = host;
    this.lastTalk = this.lastTick = this.lastCodeCheck = host.now();
    this.codeAtStart = this.codeNow = host.stamp?.() ?? null;
  }

  private path = (name: string) => join(this.dir, name);
  private readPid(): PidFile | null {
    try { return parsePid(readFileSync(this.path(FILES.pid), "utf8")); } catch { return null; }
  }
  private write(name: string, value: unknown): void {
    const tmp = this.path(`${name}.${this.host.pid}.tmp`);
    writeFileSync(tmp, JSON.stringify(value) + "\n", { mode: 0o600 });
    renameSync(tmp, this.path(name));
  }

  /**
   * Take the folder: `claimed`, or `reused` when an engine that is up already holds it. The pid file is created
   * whole and never replaced, so two starters cannot both keep it; one that took over a stale file looks again after
   * CONFIRM_MS, and leaves if another engine wrote it in the meantime.
   */
  async claim(): Promise<"claimed" | "reused"> {
    const mine: PidFile = { pid: this.host.pid, token: this.host.token, at: this.host.now() };
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        writeFileSync(this.path(FILES.pid), JSON.stringify(mine) + "\n", { flag: "wx", mode: 0o600 });
        await this.host.sleep(CONFIRM_MS);
        return this.readPid()?.token === mine.token ? "claimed" : "reused";
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e;
      }
      const held = this.readPid();
      let alive = null;
      try { alive = parseAlive(readFileSync(this.path(FILES.alive), "utf8")); } catch { /* none */ }
      const verdict = judge(held, alive, this.host, this.host.now());
      if (verdict === "live") return "reused";
      if (verdict === "hung" && held !== null) this.host.kill(held.pid); // our own program, silent: stopped, then replaced
      try { unlinkSync(this.path(FILES.pid)); } catch { /* another starter removed it */ }
    }
    return "reused"; // a rival keeps winning the folder: it holds it
  }

  /** Takes each request written for this engine, and answers it. Several run together. */
  scan(): void {
    if (this.stopped) return;
    let names: string[];
    try { names = readdirSync(this.dir); } catch { return; }
    for (const name of names) {
      const id = REQ_NAME.exec(name)?.[1];
      if (id === undefined || this.taken.has(id)) continue;
      this.taken.add(id);
      // The rename is the claim: from here the request is `run-`, and a write may have happened.
      try { renameSync(this.path(name), this.path(runFile(id))); } catch { continue; }
      this.lastTalk = this.host.now();
      let request: Request | null = null;
      try { request = parseRequest(name, readFileSync(this.path(runFile(id)), "utf8")); } catch { /* unreadable */ }
      if (request === null) this.answer(id, UNREADABLE);
      else if (request.engine !== this.host.token) this.answer(id, OTHER);
      else void this.run(request);
    }
  }

  private async run({ id, action, payload }: Request): Promise<void> {
    let reply: unknown;
    this.inflight += 1;
    try { reply = await this.handle(action, JSON.stringify(payload)); } catch {
      reply = { error: { code: "failed", message: "Le moteur a rencontré une erreur." } };
    }
    this.inflight -= 1;
    this.lastTalk = this.host.now();
    this.answer(id, reply);
  }

  private answer(id: string, reply: unknown): void {
    try {
      this.write(resFile(id), { v: V, id, reply });
      unlinkSync(this.path(runFile(id)));
    } catch { /* the folder is gone: the screen will find the engine dead */ }
  }

  /** Every ALIVE_MS: the engine's own heartbeat, the cleaning, and the stop when the console is silent. */
  tick(): "running" | "stopped" {
    if (this.stopped) return "stopped";
    const now = this.host.now();
    // Asleep (a closed laptop): the screens could not beat either, so the silence is not a console that closed.
    if (now - this.lastTick > 3 * ALIVE_MS) this.lastTalk = now;
    this.lastTick = now;
    if (this.readPid()?.token !== this.host.token) { this.stop(); return "stopped"; } // another engine replaced this one
    let names: string[];
    try { names = readdirSync(this.dir); } catch { this.stop(); return "stopped"; } // the folder is gone: nobody can talk to this engine
    for (const name of names) {
      if (!/^(beat|res)-/.test(name)) continue;
      let at: number;
      try {
        // A beat says its own time (the screen writes `Date.now()`), a spent answer is dated by its file.
        const said = name.startsWith("beat-") ? Number(readFileSync(this.path(name), "utf8")) : NaN;
        at = Number.isFinite(said) ? said : statSync(this.path(name)).mtimeMs;
      } catch { continue; }
      if (name.startsWith("beat-") && at > this.lastTalk) this.lastTalk = at;
      if (now - at > KEEP_MS) { try { unlinkSync(this.path(name)); } catch { /* gone already */ } }
    }
    if (now - this.lastTalk > IDLE_MS) { this.stop(); return "stopped"; }
    if (this.host.stamp !== undefined && now - this.lastCodeCheck >= CODE_CHECK_MS) {
      this.lastCodeCheck = now;
      this.codeNow = this.host.stamp();
      this.staleSince = this.codeNow === this.codeAtStart ? null : this.staleSince ?? now;
    }
    // Older than the clone: the screens were told through the heartbeat; with nothing in flight, the engine leaves its place and
    // the next request starts one that runs the new code (a request that finds none waiting is sent again by the screen).
    if (this.staleSince !== null && now - this.staleSince >= RETIRE_AFTER_MS && this.inflight === 0) { this.stop(); return "stopped"; }
    this.write(FILES.alive, { token: this.host.token, at: now, ...(this.codeAtStart === null ? {} : { code: this.codeAtStart, now: this.codeNow }) });
    return "running";
  }

  stop(): void {
    if (this.stopped) return;
    this.stopped = true;
    if (this.readPid()?.token === this.host.token) for (const f of [FILES.pid, FILES.alive]) { try { unlinkSync(this.path(f)); } catch { /* gone */ } }
  }
}

/** The real probes: signal 0 for the process, `ps` for its command line. */
export const systemProbe: Probe & { kill(pid: number): void } = {
  alive(pid) {
    try { process.kill(pid, 0); return true; } catch (e) { return (e as NodeJS.ErrnoException).code === "EPERM"; }
  },
  command(pid) {
    try { return execFileSync("ps", ["-o", "command=", "-p", String(pid)], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim(); } catch { return null; }
  },
  kill(pid) { try { process.kill(pid, "SIGTERM"); } catch { /* gone */ } },
};

/** The folder is ours alone: a real folder (no link), owned by this user, closed to the others. */
export function privateFolder(dir: string): void {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const s = lstatSync(dir);
  if (!s.isDirectory() || s.uid !== process.getuid!() || (s.mode & 0o077) !== 0) throw new Error(`${dir} is not a private folder of this user`);
}

/** `engine.sh serve <dir>`: runs until the console is silent. Resolves once stopped. */
export async function serve(dir: string, handle: Handler): Promise<void> {
  privateFolder(dir);
  const token = `${process.pid}-${Date.now().toString(36)}`;
  const daemon = new Daemon(dir, handle, { ...systemProbe, now: Date.now, sleep: (ms) => new Promise((r) => setTimeout(r, ms)), pid: process.pid, token, stamp: () => codeStamp(cloneRoot(import.meta.dirname)) });
  if (await daemon.claim() === "reused") return;
  console.log(`${new Date().toISOString()} engine ${token} up`);
  const watcher = existsSync(dir) ? watch(dir, () => daemon.scan()) : null;
  daemon.tick();
  daemon.scan();
  // A stop asked from outside (a new engine finding this one silent): the folder is freed first.
  process.once("SIGTERM", () => { daemon.stop(); process.exit(0); });
  await new Promise<void>((done) => {
    const timer = setInterval(() => {
      daemon.scan(); // the watch can miss one; this is its net
      if (daemon.tick() === "stopped") { clearInterval(timer); done(); }
    }, ALIVE_MS);
  });
  watcher?.close();
  console.log(`${new Date().toISOString()} engine ${token} stopped`);
}
