// Le client du protocole d'un écran (docs/superpowers/specs/2026-12-06-host-rpc-design.md,
// §3) : une requête sur l'entrée de `forge rpc` sur l'hôte, par SSH, et sa ligne de
// réponse. Ce que seul un client peut dire a ses propres codes.
import { pilotConversation } from "../../../../shared/src/workstation-api/pilot-reading.ts";
import { ForgeError, type Context } from "../../../../shared/src/system/context.ts";
import { parseAnswer, PROTOCOL, type ErrorCode } from "../../../../shared/src/workstation-api/envelope.ts";
import { VERBS, type Params, type Result, type VerbName } from "../../../../shared/src/workstation-api/verbs.ts";
import { printableText } from "../../../../shared/src/safe-text/printable.ts";
import { banHint, remoteExec, remoteExecForwarding } from "./remote.ts";
import type { LaptopHost } from "./state.ts";

// L'hôte n'a pas répondu (une lecture), ne dit pas si l'écriture a eu lieu, ou parle
// autre chose que ce protocole.
export type ClientCode = "unreachable" | "outcome-unknown" | "host-outdated";
export type Called<V extends VerbName> =
  | { ok: true; data: Result<V> }
  | { ok: false; error: { code: ErrorCode | ClientCode; message: string; current?: number } };

// Ce que SSH ajoute au budget du verbe, que l'hôte tient.
export const SSH_MARGIN_MS = 15_000;

const RPC = ["forge-host", "rpc"];

export async function callHost<V extends VerbName>(
  ctx: Context, host: LaptopHost, verb: V, params: Params<V>, opts: { by?: string } = {},
): Promise<Called<V>> {
  const spec = VERBS[verb];
  const input = JSON.stringify({ v: PROTOCOL, verb, params, ...(opts.by === undefined ? {} : { by: opts.by }) });
  const timeoutMs = spec.budgetMs + SSH_MARGIN_MS;
  let r;
  if ("forwardAgent" in spec && spec.forwardAgent) {
    try {
      r = await remoteExecForwarding(ctx, host, RPC, input, timeoutMs);
    } catch (e) {
      if (!(e instanceof ForgeError)) throw e;
      return { ok: false, error: { code: "refused", message: e.message } };
    }
  } else {
    r = await remoteExec(ctx, host, RPC, input, timeoutMs);
  }
  const line = r.stdout.trimEnd().split("\n").at(-1) ?? "";
  const a = r.timedOut ? null : parseAnswer(line);
  if (a !== null) {
    // A verb this host's forge does not know: an older forge, which the human updates.
    if (!a.ok && a.error.code === "unknown-verb") {
      return { ok: false, error: { code: "host-outdated", message: `${host.name} runs an older forge that does not know ${verb}: update forge on both sides (forge update --host ${host.name})` } };
    }
    if (!a.ok) return { ok: false, error: a.error };
    const data = spec.result.safeParse(a.data);
    if (!data.success) {
      return { ok: false, error: { code: "host-outdated", message: `${host.name} answered ${verb} in another shape: update forge on both sides (forge update --host ${host.name})` } };
    }
    return { ok: true, data: (verb === "pilot.messages" ? checkedActions(data.data) : data.data) as Result<V> };
  }
  // 127: the shell found no forge-host, a host from before it (plan des sous-projets, étape B).
  if (r.code === 127) {
    return { ok: false, error: { code: "host-outdated", message: `${host.name} runs an older forge, without forge-host: forge update --host ${host.name}` } };
  }
  if (r.code === 1 && /unknown command ['"]rpc['"]/.test(r.stderr)) {
    return { ok: false, error: { code: "host-outdated", message: `${host.name} runs a forge without the protocol: forge update --host ${host.name}` } };
  }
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
