// The door in front of every ssh that goes through the alias (remote.ts, the engine's session, the
// console's reads): when the shared connection (the alias's ControlMaster) is gone, ONE connection
// reopens it, the others wait and then reuse it, and after a failure the next tries follow the ladder
// of T-6, shared between processes (connection-ladder.ts).
//
// Why: without it, every session that finds the master gone opens a connection of its own, and all of
// them reconnect together. On a public host the firewall drops the new connections of an address beyond
// 10 a minute, and keeps dropping them for a minute after the last try: a client that retries keeps
// the host out of reach.
//
// T-10 holds: reopening the master can ask for a gesture on a hardware key (a touch, a PIN), which only
// someone at the keyboard may be asked for. A caller with no terminal (the engine, a Herdr App machine,
// the bar) opens it itself only when the agent holds no such key; otherwise it waits for the open
// that a command, or `forge connection open`, does at the keyboard, and says so.
import type { Context, ExecResult } from "../../../../shared/src/system/context.ts";
import { connectionBlockedFor, connectionLockExists, connectionOpen, LOCK_WAIT_MS, openMaster, type OpenOptions } from "./connection.ts";
import { awaitingHuman, liftHumanWait, waitingSentence } from "./human-wait.ts";
import type { LaptopHost } from "./state.ts";

const POLL_MS = 200;
const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

// The failure a caller of ssh sees when the door stays shut: ssh's own 255, with the reason as its stderr.
export const failedGate = (message: string): ExecResult => ({ code: 255, stdout: "", stderr: `${message}\n` });

// The agent holds a key that asks for a gesture: a security key (sk-…) or a card (cardno:…).
// No agent, or no key, is not a gesture.
export async function agentAsksGesture(ctx: Context, host: LaptopHost): Promise<boolean> {
  const r = await ctx.exec(["ssh-add", "-L"], host.identityAgent ? { env: { SSH_AUTH_SOCK: host.identityAgent } } : undefined);
  return r.code === 0 && r.stdout.split("\n").some((l) => /^sk-/.test(l) || /cardno:/i.test(l));
}

/** null: the connection is there, go on with ssh. Otherwise the result to give instead of running ssh. */
export async function passGate(ctx: Context, host: LaptopHost, o: OpenOptions = {}): Promise<ExecResult | null> {
  if (await connectionOpen(ctx, host)) {
    // Someone opened it by hand: nothing waits for the human any more.
    if (awaitingHuman(host)) liftHumanWait(host);
    return null;
  }
  const interactive = o.interactive ?? Boolean(process.stdin.isTTY);
  // T-130: a request for a signature that got no answer is not followed by another, whatever the ladder says.
  if (!interactive && awaitingHuman(host)) return failedGate(waitingSentence(host.name));
  const wait = interactive ? 0 : connectionBlockedFor(host, o.now);
  if (wait > 0) {
    return failedGate(`the shared connection to ${host.name} is closed and the last try to open it failed: forge does not try again for ${Math.ceil(wait / 1000)} s`);
  }
  if (!interactive && await agentAsksGesture(ctx, host)) {
    // Someone at the keyboard opens it (a touch is asked there); a lock says it is on its way.
    const deadline = Date.now() + Math.min(o.waitMs ?? LOCK_WAIT_MS, LOCK_WAIT_MS);
    while (connectionLockExists(host) && Date.now() < deadline) {
      await sleep(POLL_MS);
      if (await connectionOpen(ctx, host)) return null;
    }
    if (await connectionOpen(ctx, host)) return null;
    return failedGate(`the shared connection to ${host.name} is closed, and opening it asks for a touch of your hardware key, which a background session never asks: run forge connection open`);
  }
  try {
    await openMaster(ctx, host, { ...o, interactive });
    return null;
  } catch (e) {
    // `answered` (remote.ts) tells a refusal of the agent from a host that does not answer, by this text.
    return failedGate((e as Error).message);
  }
}
