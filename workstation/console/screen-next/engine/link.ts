// One copy's link to the console's engine, for the new console: the same protocol as the old screen's (engine/protocol.ts), written
// again because a module imports nothing from outside its folder. It asks the engine to start, writes a request file and waits for the answer
// file, beats while the console is open, and says whether its own code is older than the clone's. A write whose engine died after taking it
// is `lost`: its outcome is unknown, and the caller reads it back before the next (engine/writes.ts).
import { ALIVE_FILE, ALIVE_STALE_MS, BEAT_MS, beatFile, request, reqFile, resFile } from "./protocol.ts";

export type LinkIO = {
  exec(command: string, args: string[], timeout: number): Promise<void>;
  read(path: string): Promise<string | null>;
  write(path: string, text: string, expected: string | null): Promise<void>;
  now(): number;
  sleep(ms: number): Promise<void>;
};
/** What an ask came to: the engine's reply; no answer in time; lost with the engine (a write may have happened); or never sent. */
export type Asked = { reply: unknown } | { timedOut: true } | { lost: true } | { down: true };
export type CodeVerdict = "current" | "screen" | "engine" | "both";
type Wait = { reply: unknown } | { timedOut: true } | { died: true; taken: boolean };

const LINK = { pollMs: 30, startWaitMs: 8_000, retryAfterFailureMs: 10_000, checkEvery: 10 };
export { BEAT_MS };

const jsonOf = (text: string | null): Record<string, unknown> | null => {
  try {
    const v: unknown = text === null ? null : JSON.parse(text);
    return typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
  } catch { return null; }
};

/** Which of the two codes is older than the clone's: the engine says its own stamp (`code`) and the clone's (`now`); the screen knows the one it was installed with. A side that cannot say is taken as current. */
export function codeVerdict(screen: string | null, alive: { code?: unknown; now?: unknown } | null): CodeVerdict {
  if (alive === null || typeof alive.now !== "string") return "current";
  const screenOld = screen !== null && screen !== alive.now;
  const engineOld = typeof alive.code === "string" && alive.code !== alive.now;
  return screenOld && engineOld ? "both" : screenOld ? "screen" : engineOld ? "engine" : "current";
}

export class EngineLink {
  state: "closed" | "starting" | "open" | "dead" = "closed";
  token: string | null = null;
  private launching: Promise<boolean> | null = null;
  private failedAt = -Infinity;
  private counter = 0;
  private beaten: string | null = null;
  /** This screen's installed stamp (undefined: not read yet; null: none). */
  private stamp: string | null | undefined = undefined;

  private readonly io: LinkIO;
  private readonly dir: string;
  private readonly engine: string;
  readonly view: string;
  /** The file `install.ts` wrote the code's stamp into, for this module; null: no comparison. */
  private readonly stampFile: string | null;

  constructor(io: LinkIO, dir: string, engine: string, view: string, stampFile: string | null = null) {
    this.io = io;
    this.dir = dir;
    this.engine = engine;
    this.view = view;
    this.stampFile = stampFile;
  }

  private file = (name: string) => `${this.dir}/${name}`;

  /** The token of the engine that is up, or null. */
  private async look(): Promise<string | null> {
    const alive = jsonOf(await this.io.read(this.file(ALIVE_FILE)).catch(() => null));
    const fresh = alive !== null && typeof alive.token === "string" && typeof alive.at === "number" && this.io.now() - alive.at <= ALIVE_STALE_MS;
    if (!fresh) {
      if (this.state === "open") this.state = "dead";
      return null;
    }
    this.token = alive.token as string;
    this.state = "open";
    return this.token;
  }

  /** The code of this module against the clone's, as it stands; null when no engine is up or nothing can be compared. Starts nothing. */
  async codeStatus(): Promise<CodeVerdict | null> {
    if (this.stampFile === null) return null;
    const alive = jsonOf(await this.io.read(this.file(ALIVE_FILE)).catch(() => null));
    if (alive === null || typeof alive.at !== "number" || this.io.now() - alive.at > ALIVE_STALE_MS) return null;
    if (this.stamp === undefined) this.stamp = (jsonOf(await this.io.read(this.stampFile).catch(() => null))?.stamp as string | undefined) ?? null;
    return codeVerdict(this.stamp, alive);
  }

  /** The engine is up (started if it was not): false when it could not be, and is not tried again for a while. */
  async ensure(): Promise<boolean> {
    if (await this.look() !== null) return true;
    if (this.io.now() - this.failedAt < LINK.retryAfterFailureMs) return false;
    this.launching ??= this.launch().finally(() => { this.launching = null; });
    return this.launching;
  }

  /** Two starts are harmless (the second engine sees the first alive and leaves); only the copy that draws the page asks for one. */
  private async launch(): Promise<boolean> {
    this.state = "starting";
    try { await this.io.exec("sh", [this.engine, "serve", this.dir], 15_000); } catch { /* seen below: it is up or it is not */ }
    const until = this.io.now() + LINK.startWaitMs;
    while (this.io.now() < until) {
      if (await this.look() !== null) return true;
      await this.io.sleep(50);
    }
    this.state = "dead";
    this.failedAt = this.io.now();
    return false;
  }

  private async wait(id: string, token: string, deadline: number): Promise<Wait> {
    const reply = async () => {
      const res = jsonOf(await this.io.read(this.file(resFile(id))).catch(() => null));
      return res !== null && res.id === id && "reply" in res ? { reply: res.reply } : null;
    };
    for (let n = 1; ; n++) {
      const got = await reply();
      if (got !== null) return got;
      if (this.io.now() >= deadline) return { timedOut: true };
      if (n % LINK.checkEvery === 0 && await this.look() !== token) {
        // The engine this request was for is gone (or replaced): its last word first, then whether it ever took the request.
        const late = await reply();
        if (late !== null) return late;
        return { died: true, taken: await this.io.read(this.file(reqFile(id))).catch(() => null) === null };
      }
      await this.io.sleep(LINK.pollMs);
    }
  }

  /** One request, several may be in flight. A read whose engine dies is sent again once; a write the dead engine had taken is `lost`, one it never took is sent again. */
  async ask(action: string, payload: unknown, opts: { write: boolean; timeoutMs: number }): Promise<Asked> {
    const deadline = this.io.now() + opts.timeoutMs;
    for (let attempt = 0; attempt < 2; attempt++) {
      if (!await this.ensure()) return { down: true };
      const token = this.token!;
      const id = `${this.view}-${++this.counter}`;
      try {
        await this.io.write(this.file(reqFile(id)), request(id, token, action, payload), null);
      } catch { return { down: true }; } // nothing was written: the request was never sent
      const out = await this.wait(id, token, deadline);
      if ("reply" in out || "timedOut" in out) return out;
      if (opts.write && out.taken) return { lost: true };
    }
    return { lost: true };
  }

  /** This copy's heartbeat: while one is fresh the engine stays; each copy has its own file, so none ever disputes another's. */
  async beat(): Promise<void> {
    const text = String(this.io.now());
    try {
      await this.io.write(this.file(beatFile(this.view)), text, this.beaten);
      this.beaten = text;
    } catch {
      this.beaten = await this.io.read(this.file(beatFile(this.view))).catch(() => null); // the next beat writes over what is there
    }
  }
}
