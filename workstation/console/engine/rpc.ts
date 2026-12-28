// The engine's transport (runtime docs/superpowers/specs/2026-12-06-host-rpc-design.md, §5):
// one request of the protocol per call, `forge rpc` on the host over its SSH alias, through
// the same client as `forge call` (workstation/src/services/host/rpc-client.ts). Each code the screen can
// meet becomes a fixed French sentence; nothing is guessed from an exit code or a stderr text.
import { createContext } from "../../../shared/src/system/context.ts";
import { callHost, type ClientCode } from "../../src/services/host/rpc-client.ts";
import { loadHosts } from "../../src/services/host/state.ts";
import { sessionOpen } from "../../src/services/host/rpc-session.ts";
import { openMaster } from "../../src/services/host/connection.ts";
import { awaitingHuman, liftHumanWait } from "../../src/services/host/human-wait.ts";
import { HostGate } from "../../src/services/host/backoff.ts";
import type { ErrorCode as ProtocolCode, Warning } from "../../../shared/src/workstation-api/envelope.ts";
import { VERBS, type Params, type Result, type VerbName } from "../../../shared/src/workstation-api/verbs.ts";
import { type PilotSendRefusal } from "../../../shared/src/workstation-api/pilot-diagnostics.ts";
import { CommandError, type ErrorCode } from "./contract.ts";

export const UNREACHABLE = "L’hôte du runtime ne répond pas.";
export const REFUSED = "Le runtime a refusé cette action.";
export const OUTDATED = "forge doit être mis à jour, sur cette machine ou sur l’hôte.";
/** A host that answers another forge: `host_outdated`, which the screen says in the projects list as on every page. */
export const outdated = (message = OUTDATED): CommandError => new CommandError(message, "host_outdated");
export const UNKNOWN = "Forge n’a pas confirmé l’action. Vérifiez le ticket avant de réessayer.";
export const PILOT_UNKNOWN = "Vérifiez la conversation du Pilote avant de réessayer. Forge n’a pas confirmé l’envoi.";

/** The Pilot's refusals, as the screen has always shown them, keyed by the protocol's code (`_` written `-`). */
export const SEND_REFUSED: Partial<Record<PilotSendRefusal, string>> = {
  pilot_message_empty: "Écrivez un message au Pilote.",
  pilot_message_too_long: "Raccourcissez le message à 4 096 caractères au maximum.",
  pilot_message_control: "Retirez les caractères de contrôle du message.",
  pilot_message_command: "Saisissez les commandes qui commencent par / ou ! dans le terminal du Pilote.",
  pilot_message_reserved: "Le préfixe [forge] est réservé aux notifications de Forge.",
  pilot_message_markup: "Une partie du message ressemble à une balise. Pour une comparaison, ajoutez des espaces autour de < et >. Pour envoyer une balise, utilisez le terminal du Pilote.",
  pilot_conversation_changed: "La conversation du Pilote a changé. Relisez-la avant d’envoyer votre message.",
  pilot_conversation_invalid: "L’identifiant de conversation est invalide. Rouvrez la conversation du Pilote.",
  pilot_busy: "Le Pilote est occupé. Réessayez dans un instant. Si le Pilote reste occupé, vérifiez sur l’hôte le PID indiqué dans agent-forge/api/pilot.lock/owner sous XDG_DATA_HOME (par défaut ~/.local/share).",
  pilot_lock_error: "Vérifiez le fichier owner et les permissions du verrou agent-forge/api/pilot.lock sur l’hôte (sous XDG_DATA_HOME, par défaut ~/.local/share).",
  pilot_send_timeout: "Le délai d’envoi a expiré avant la saisie du message. Réessayez dans un instant.",
  pilot_session_absent: "La session du Pilote est absente ou terminée. Ouvrez-la avant d’envoyer le message.",
  pilot_session_blocked: "Le Pilote attend une réponse dans son terminal. Répondez-y avant d’envoyer le message.",
  pilot_session_unavailable: "La session du Pilote ne peut pas recevoir ce message. Vérifiez son terminal.",
};

// An outcome the host could not establish (§3): the gesture may have taken effect.
const UNKNOWN_OUTCOMES = new Set<string>(["outcome-unknown", "timeout", "connector", "internal",
  "pilot-send-unconfirmed", "pilot-start-unconfirmed", "pilot-open-unconfirmed"]);

/**
 * The fixed sentence and the screen's code of a protocol (or client) code. `pilot`: the gesture was the
 * Pilot's. `write`: a control that does not answer a write leaves its outcome unknown (§3).
 */
export function says(code: ProtocolCode | ClientCode, message: string, pilot = false, write = false): CommandError {
  const refusal = code.replaceAll("-", "_") as PilotSendRefusal;
  if (Object.hasOwn(SEND_REFUSED, refusal)) return new CommandError(SEND_REFUSED[refusal]!, refusal as ErrorCode);
  if (code === "control-unreachable" && write) return new CommandError(UNREACHABLE, "outcome_unknown");
  if (code === "awaiting-human") return new CommandError("Forge attend un geste de votre part : une signature a été demandée à votre agent SSH et n’est pas venue. Cliquez sur Se reconnecter.", "awaiting_human");
  if (code === "unreachable" || code === "control-unreachable") return new CommandError(UNREACHABLE);
  if (code === "host-outdated" || code === "unknown-verb" || code === "version") {
    return outdated("forge doit être mis à jour sur l’hôte : lancez forge update --host depuis cette machine.");
  }
  if (UNKNOWN_OUTCOMES.has(code)) return new CommandError(pilot ? PILOT_UNKNOWN : UNKNOWN, "outcome_unknown");
  if (code === "pilot-session-unverified") {
    return new CommandError("Forge n’a pas pu vérifier la conversation du Pilote. Consultez son terminal.", "pilot_session_unverified");
  }
  // What the human repairs: the host's sentence names the command (forge add …) or the file.
  if (code === "pilot-agent-credential") return new CommandError(`L’outil du Pilote n’a pas de connexion sur l’hôte. ${message}`);
  if (code === "agent-settings") return new CommandError(`Les réglages des agents sont illisibles sur l’hôte. ${message}`);
  return new CommandError(REFUSED);
}

/** A verb's data, and the warnings its answer carried (not shown by the screen yet). */
export type Called<V extends VerbName> = { data: Result<V>; warnings: Warning[] };

// A host that did not answer is not read again at once, and a host's reads do not start in the same second: the
// screen's ticks read every 3 s, and each failed ssh counts against this machine's address on a public host
// (fail2ban). Writes are the human's gestures: they always go out.
let gate = new HostGate();
let sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/**
 * The tests' door (tests/console-engine-host.ts), and only theirs: a fresh gate, with the spacing and the sleep the test wants.
 * Nothing in the engine's entry points (cli.ts, one-shot.ts, daemon.ts) calls it, and it reads no environment, no argument and
 * no answer: a process the console starts always keeps SPACING_MS (tests/console-engine-host.test.ts).
 */
export function useGateForTests(spacingMs: number, wait: (ms: number) => Promise<void>): void {
  gate = new HostGate(Date.now, spacingMs);
  sleep = wait;
}

// T-209.2. The reads under way, and only they: the key is the host, the verb, the parameters (keys sorted) and `pilot`. A second
// identical read, asked while the first has not come back, gets the first's promise and sends nothing. The entry goes when the read
// arrives, answer or error: this is a table of what is in flight, not a cache. Per process.
const inFlight = new Map<string, Promise<Called<VerbName>>>();

/** The tests' door, and `forgetEngineState()`'s: the reads under way are forgotten (their promises still settle for those who hold them). */
export function forgetReadsInFlight(): void {
  inFlight.clear();
}

/** Keys sorted at every depth, so that two equal parameters give one text whatever the order they were written in. */
function stable(value: unknown): string {
  return JSON.stringify(value, (_key, v: unknown) => v !== null && typeof v === "object" && !Array.isArray(v)
    ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) : v);
}

/** An error of one asker's own: the same message and fields as the one the read raised, never the same object. */
function ownError(e: unknown): unknown {
  if (!(e instanceof CommandError)) return e;
  const own = new CommandError(e.message, e.code);
  const { protocol, hostMessage: said } = e as { protocol?: string; hostMessage?: string };
  if (protocol !== undefined) Object.assign(own, { protocol });
  if (said !== undefined) Object.assign(own, { hostMessage: said });
  return own;
}

/**
 * One call of a verb on a host of this checkout's hosts.json; a failure is a CommandError. A read already under way for the same
 * host, verb, parameters and `pilot` is joined, not sent again; each asker has its own copy of the data and its own error.
 * `fresh`: this read is the human's check before or after a gesture: it starts its own and never joins another, so that no
 * read started earlier decides a gesture. A write, and a verb that forwards the agent, are never joined.
 */
export async function call<V extends VerbName>(host: string, verb: V, params: Params<V>, opts: { pilot?: boolean; fresh?: boolean } = {}): Promise<Called<V>> {
  const def: { kind: "read" | "write"; forwardAgent?: true } = VERBS[verb];
  if (def.kind !== "read" || def.forwardAgent === true || opts.fresh === true) return callOnce(host, verb, params, opts);
  const key = stable([host, verb, params, opts.pilot === true]);
  let shared = inFlight.get(key) as Promise<Called<V>> | undefined;
  if (shared === undefined) {
    const own: Promise<Called<V>> = callOnce(host, verb, params, opts).finally(() => { if (inFlight.get(key) === own) inFlight.delete(key); });
    inFlight.set(key, own as Promise<Called<VerbName>>);
    shared = own;
  }
  try {
    return structuredClone(await shared);
  } catch (e) {
    throw ownError(e);
  }
}

async function callOnce<V extends VerbName>(host: string, verb: V, params: Params<V>, opts: { pilot?: boolean } = {}): Promise<Called<V>> {
  const known = loadHosts().find((h) => h.name === host);
  if (!known) throw new CommandError("Hôte inconnu.");
  const read = VERBS[verb].kind !== "write";
  // T-130. A write is the human's gesture aimed at this host: the wait for the human is over, one request goes out (if the
  // signature is not given the wait starts again). A read is a background one: for a host that waits, no ssh at all, unless
  // the console's own session is open (it asks nothing).
  if (!read) liftHumanWait(known);
  else if (!sessionOpen(host) && awaitingHuman(known)) throw Object.assign(says("awaiting-human", "", opts.pilot), { protocol: "awaiting-human" });
  if (read) {
    if (gate.blockedFor(host) > 0) throw says("unreachable", "", opts.pilot);
    // The spacing is for connections: a read that goes over the open session starts none, and waits for nothing.
    const wait = sessionOpen(host) ? 0 : gate.reserve(host);
    if (wait > 0) await sleep(wait);
    if (gate.blockedFor(host) > 0) throw says("unreachable", "", opts.pilot); // it failed while this read waited
  }
  const a = await callHost(createContext(), known, verb, params);
  if (read) {
    if (a.ok || a.error.code !== "unreachable") gate.succeeded(host);
    else gate.failed(host);
  }
  if (!a.ok) {
    const e = says(a.error.code, a.error.message, opts.pilot, VERBS[verb].kind === "write");
    // The protocol's code and the host's sentence travel with the error, for the engine's own decisions.
    Object.assign(e, { protocol: a.error.code, hostMessage: a.error.message });
    throw e;
  }
  const { warnings = [], ...data } = a.data as Result<V> & { warnings?: Warning[] };
  return { data: data as Result<V>, warnings };
}

/** The protocol's code of an error thrown by `call`, if it came from an answer. */
export const protocolCode = (e: unknown): string | undefined => (e as { protocol?: string } | null)?.protocol;
/** The host's own sentence of an error thrown by `call`. */
export const hostMessage = (e: unknown): string | undefined => (e as { hostMessage?: string } | null)?.hostMessage;

/**
 * The button "Se reconnecter" (T-130): the human's gesture. The wait of the host is lifted and ONE open is made, the way
 * `forge connection open` does it (no ladder, no wait for another's open); a signature not given starts the wait again.
 * What the connection is afterwards.
 */
export async function reconnect(host: string): Promise<"connected" | "unreachable" | "awaiting-human"> {
  const known = loadHosts().find((h) => h.name === host);
  if (!known) throw new CommandError("Hôte inconnu.");
  try {
    liftHumanWait(known);
    await openMaster(createContext(), known, { interactive: false, lift: true });
  } catch {
    // The wait file says which failure it was: a signature not given sets it again, a host that does not answer does not.
    return awaitingHuman(known) ? "awaiting-human" : "unreachable";
  }
  gate.succeeded(host);
  return "connected";
}
