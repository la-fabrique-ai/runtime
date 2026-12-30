// A stand-in engine and the data of « À vous » for the tests of the new console (T-170.3): tickets with a reason and a date, the detail the host gives of a
// ticket (offers, versions), and the stores wired over them. No Herdr in it.
import { ShellStore, type Reader } from "../console/screen-next/store/shell-store.ts";
import { YouStore } from "../console/screen-next/store/you-store.ts";

export const T0 = Date.parse("2026-12-25T12:00:00.000Z");
export const hoursAgo = (h: number): string => new Date(T0 - h * 3_600_000).toISOString();

export const issue = (key: string, code: string | null, hours: number | null, extra: Record<string, unknown> = {}) => ({
  key, title: `title of ${key}`, status: "x", host: "a", ticketStage: "plan", ticketState: code === null ? "running" : "you",
  ...(code === null ? {} : { stateReason: { code } }), ...(hours === null ? {} : { stateSince: hoursAgo(hours) }), ...extra,
});

/** The detail `issues.show` gives: offers of the host, plan and spec versions, a question. */
export const detail = (key: string, mission: Record<string, unknown> = {}, extra: Record<string, unknown> = {}): any => ({
  ...issue(key, "launch", 1), description: "", url: "", mission: { issueKey: key, title: "t", stage: "develop", details: [], questions: [], ...mission }, ...extra,
});

type Out = unknown | Error | { __error: { code: string; message: string } };
export type Handler = (payload: any) => Out | Promise<Out>;

export function engine(handlers: Record<string, Handler>) {
  const calls: { action: string; payload: any }[] = [];
  const reader: Reader = async (action, payload) => {
    calls.push({ action, payload });
    const out = await handlers[action]?.(payload);
    if (out instanceof Error) return { error: { code: "failed", message: out.message } };
    if (typeof out === "object" && out !== null && "__error" in out) return { error: (out as any).__error };
    // T-247.2: a write that reads the ticket back replies with `read` beside its data.
    if (typeof out === "object" && out !== null && "__reply" in out) return (out as any).__reply;
    return { data: out };
  };
  return { reader, calls, count: (action: string) => calls.filter((c) => c.action === action).length };
}

/** A reply that carries what the engine read back after a write (`read`, the ticket as `issues.show` gives it). */
export const written = (data: unknown, read: unknown) => ({ __reply: { data, read } });
export const refused = (code: string, message = code) => ({ __error: { code, message } });

/** The shell and « À vous » stores over a stand-in engine, one host `a`, a clock the test moves. */
export function make(handlers: Record<string, Handler>) {
  const e = engine({ "projects.list": () => [{ host: "a", name: "A", reachable: true }], ...handlers });
  let now = T0;
  const shell = new ShellStore(e.reader, () => now, () => {}, null);
  const you = new YouStore(shell, e.reader, e.reader, () => now, () => {});
  return { ...e, shell, you, advance: (ms: number) => { now += ms; }, now: () => now };
}

/** A member of a host's team, as `team.list` gives it. */
export const member = (name: string, over: Record<string, unknown> = {}) => ({ name, kind: name === "control" ? "control" : "executor", present: true, session: "idle", mission: null, ...over });
