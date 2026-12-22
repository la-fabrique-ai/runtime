// Le client du protocole d'un écran (docs/superpowers/specs/2026-12-06-host-rpc-design.md,
// §3) : une requête sur l'entrée de `forge rpc` sur l'hôte, par SSH, et sa ligne de
// réponse. Ce que seul un client peut dire a ses propres codes.
import { pilotConversation } from "../../../../shared/src/workstation-api/pilot-reading.ts";
import { answerText, type Context } from "../../../../shared/src/system/context.ts";
import { parseAnswer, PROTOCOL, type ErrorCode } from "../../../../shared/src/workstation-api/envelope.ts";
import { VERBS, type Params, type Result, type VerbName } from "../../../../shared/src/workstation-api/verbs.ts";
import { printableText } from "../../../../shared/src/safe-text/printable.ts";
import { banHint, remoteExec, remoteExecForwarding } from "./remote.ts";
import { closeSession, sessionExec } from "./rpc-session.ts";
import type { LaptopHost } from "./state.ts";
import { awaitingHuman } from "./human-wait.ts";
import { askHello, lacking, ownStamp, stampText } from "./capability.ts";

// L'hôte n'a pas répondu (une lecture), ne dit pas si l'écriture a eu lieu, ou parle
// autre chose que ce protocole.
// `awaiting-human`: a signature was asked of the human and not given; forge asks no more until a gesture of theirs
// (human-wait.ts). Nothing was sent: neither "the host does not answer" nor an unknown outcome.
export type ClientCode = "unreachable" | "outcome-unknown" | "host-outdated" | "awaiting-human";
export type Called<V extends VerbName> =
  | { ok: true; data: Result<V> }
  | { ok: false; error: { code: ErrorCode | ClientCode; message: string; current?: number } };

// Ce que SSH ajoute au budget du verbe, que l'hôte tient.
export const SSH_MARGIN_MS = 15_000;

const RPC = ["forge-host", "rpc"];

export async function callHost<V extends VerbName>(
  ctx: Context, host: LaptopHost, verb: V, params: Params<V>, opts: { by?: string; fresh?: boolean } = {},
): Promise<Called<V>> {
  const spec = VERBS[verb];
  const request = { v: PROTOCOL, verb, params, ...(opts.by === undefined ? {} : { by: opts.by }) };
  const input = JSON.stringify(request);
  const timeoutMs = spec.budgetMs + SSH_MARGIN_MS;
  let r;
  let viaSession = false;
  // The late repositories this machine could not push, said in the answer's warnings.
  const late: { code: string; message: string }[] = [];
  if ("forwardAgent" in spec && spec.forwardAgent) {
    // A verb that reads the mirrors: this machine pushes the ones it can first (level 2, no agent), within
    // half of the verb's budget so that the pushes never eat the verb's own; the agent is forwarded only
    // when a repository has no other way.
    // Loaded here: the mirror levels read the host through reading.ts, which imports this client.
    const { prepareMirrors, staleMessage } = await import("../git/mirror-levels.ts");
    const prepared = await prepareMirrors(ctx, host, undefined, spec.budgetMs / 2);
    for (const l of prepared.late) late.push({ code: "pilot-mirror-stale", message: staleMessage(l) });
    r = prepared.needAgent
      ? await remoteExecForwarding(ctx, host, RPC, input, timeoutMs)
      : await remoteExec(ctx, host, RPC, input, timeoutMs);
  } else {
    // A read goes over the host's session when there is one (rpc-session.ts), else as a request of its own.
    const served = spec.kind === "read" && opts.fresh !== true ? await sessionExec(ctx, host, request, timeoutMs) : null;
    r = served ?? await remoteExec(ctx, host, RPC, input, timeoutMs);
    viaSession = served !== null;
  }
  const line = r.stdout.trimEnd().split("\n").at(-1) ?? "";
  const a = r.timedOut ? null : parseAnswer(line);
  if (a !== null) {
    // A verb this host's forge does not know: an older forge, which the human updates.
    // An answer of a session that was open before `forge update --host` is the old forge's: the session is closed and the read
    // goes again on a request of its own, which runs the host's new program. Only that one's word counts.
    const old = viaSession && (a.ok ? !spec.result.safeParse(a.data).success : a.error.code === "unknown-verb" || a.error.code === "version");
    if (old) {
      closeSession(host.name);
      return callHost(ctx, host, verb, params, { ...opts, fresh: true });
    }
    if (!a.ok && a.error.code === "unknown-verb") {
      return { ok: false, error: { code: "host-outdated", message: await unknownVerbMessage(ctx, host, verb) } };
    }
    if (!a.ok) return { ok: false, error: a.error };
    const data = spec.result.safeParse(a.data);
    if (!data.success) {
      return { ok: false, error: { code: "host-outdated", message: await shapeMessage(ctx, host, spec.kind, verb) } };
    }
    const ok = (verb === "pilot.messages" ? checkedActions(data.data) : data.data) as Result<V>;
    if (late.length === 0) return { ok: true, data: ok };
    const warned = (ok as { warnings?: unknown[] }).warnings ?? [];
    return { ok: true, data: { ...ok, warnings: [...late, ...warned] } as Result<V> };
  }
  // 127: the shell found no forge-host, a host from before it (plan des sous-projets, étape B).
  if (r.code === 127) {
    return { ok: false, error: { code: "host-outdated", message: lacking({ host: host.name, commit: null, date: null }, "forge-host") } };
  }
  if (r.code === 1 && /unknown command ['"]rpc['"]/.test(r.stderr)) {
    return { ok: false, error: { code: "host-outdated", message: lacking({ host: host.name, commit: null, date: null }, "the protocol") } };
  }
  if (r.code === 255 && awaitingHuman(host)) return { ok: false, error: { code: "awaiting-human", message: answerText(r.stderr) } };
  const how = r.timedOut ? `no answer in ${Math.round(timeoutMs / 1000)} s` : r.code === 255 ? "ssh failed (exit code 255)" : `exit code ${r.code}, no answer line`;
  const said = printableText(r.stderr.trim().split("\n").at(-1) ?? "");
  const message = `${host.name} did not answer ${verb}: ${how}${said ? ` (${said})` : ""}${banHint(host, r.stderr)}`;
  return spec.kind === "read"
    ? { ok: false, error: { code: "unreachable", message } }
    : { ok: false, error: { code: "outcome-unknown", message: `${message}; whether it was applied is unknown: read the ticket again before retrying` } };
}

// What the Pilot did with its tools is checked again by whoever receives it (docs/reading.md): the actions stay only
// as the reading's own validator gives them (a verified conversation, kinds and plain relative paths); otherwise the
// field is left whole, and the messages stay. Done here: the protocol's schemas depend on nothing of forge.
function checkedActions(data: unknown): unknown {
  if (typeof data !== "object" || data === null || !("actions" in data)) return data;
  const { actions: _sent, ...reading } = data as Record<string, unknown>;
  const actions = pilotConversation({ version: 1, ...data })?.actions;
  return actions ? { ...reading, actions } : reading;
}

// A verb the host does not know: its commit and date come from `hello` (the common check), the one
// message of a refusal. The host that cannot say is named without them.
async function unknownVerbMessage(ctx: Context, host: LaptopHost, verb: VerbName): Promise<string> {
  const read = await askHello(ctx, host);
  const stamp = read.state === "answered" ? read.stamp : { commit: null, date: null };
  return lacking({ host: host.name, ...stamp }, `the verb ${verb}`);
}

// The host answered ok, in a shape this client does not know. Two versions that differ: an older
// forge on one side, which the human updates. The same version: a defect of forge, nothing the human
// did, and a write may have happened. The host's commit is asked by `hello` (only on this path).
async function shapeMessage(ctx: Context, host: LaptopHost, kind: "read" | "write", verb: VerbName): Promise<string> {
  const base = `${host.name} answered ${verb} in a shape this forge does not know`;
  const mine = (await ownStamp(ctx)).commit;
  const read = await askHello(ctx, host);
  const theirs = read.state === "answered" ? read.stamp : null;
  if (mine !== null && theirs?.commit && mine !== theirs.commit) return `${base}: update forge on both sides (forge update --host ${host.name}); the host is at ${stampText(theirs)}`;
  if (mine !== null && theirs?.commit) {
    const wrote = kind === "write" ? "; the change may have been applied: read the ticket again before retrying" : "";
    return `${base}, and both sides run the same version: this is a defect of forge, not something you did${wrote}`;
  }
  return `${base}: the versions of the two sides could not be compared; update forge on both sides (forge update --host ${host.name}), and if it stays, this is a defect of forge${kind === "write" ? "; the change may have been applied: read the ticket again before retrying" : ""}`;
}
