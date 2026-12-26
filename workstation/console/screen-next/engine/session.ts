// The link of this copy of the module to the engine, built on what Herdr gives a module (exec, files, timers). Nothing here runs at load:
// `openEngine` is called from `init()`, after `checking()`. Only the copy that draws the page asks the engine to start (`start`).
import { appHome, exec, props, readTextFile, writeTextFile } from "herdr";
import { BEAT_MS, EngineLink, type CodeVerdict, type LinkIO } from "./link.ts";
import type { Reply } from "./writes.ts";

type Timers = { every(ms: number, handler: () => void): unknown; after(ms: number, handler: () => void): unknown };
let link: EngineLink | null = null;
let timer: Timers | null = null;

export const MODULE = "console-next";
const READ_MS = 45_000;

function engineLink(): EngineLink {
  if (link === null) {
    const io: LinkIO = {
      exec: async (command, args, timeout) => { await exec(command, args, { timeout }); },
      read: (path) => readTextFile(path),
      write: async (path, text, expected) => { await writeTextFile(path, text, expected); },
      now: () => Date.now(),
      sleep: (ms) => new Promise<void>((resolve) => { if (timer) timer.after(ms, () => resolve()); else void exec("/bin/sleep", [String(ms / 1000)]).then(() => resolve(), () => resolve()); }),
    };
    const { engine } = props() as { engine: string };
    link = new EngineLink(io, `${appHome()}/engine`, engine, Math.random().toString(36).slice(2, 10), `${appHome()}/mods/${MODULE}/code.json`);
  }
  return link;
}

/** From `init()`: gives the link its timer, beats while the console is open, and (the page's copy) asks the engine to start. */
export function openEngine(cx: { timer: Timers }, drawsPage: boolean): EngineLink {
  timer = cx.timer;
  const l = engineLink();
  cx.timer.every(BEAT_MS, () => { void l.beat(); });
  void l.beat();
  if (drawsPage) void l.ensure(); // the first read does not wait for the engine to start
  return l;
}

/** One action of the engine, as a reply; a link that is down, late or lost is an error the caller reads. */
export async function call(action: string, payload: unknown, write: boolean): Promise<Reply> {
  const asked = await engineLink().ask(action, payload, { write, timeoutMs: READ_MS });
  if ("reply" in asked) {
    const r = asked.reply as Reply;
    return typeof r === "object" && r !== null && ("data" in r || "error" in r) ? r : { error: { code: write ? "outcome_unknown" : "failed", message: "Réponse illisible du moteur." } };
  }
  if ("down" in asked) return { error: { code: "failed", message: "Le moteur n’a pas pu démarrer." } };
  return { error: { code: write ? "outcome_unknown" : "failed", message: "Le moteur n’a pas répondu à temps." } };
}
