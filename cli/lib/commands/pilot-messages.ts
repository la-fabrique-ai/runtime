import { readFileSync } from "node:fs";
import { ForgeError, type Context } from "../context.ts";
import { readDiagnostic, VersionMismatch } from "../diagnostic.ts";
import { sessionInfo } from "../hc-session.ts";
import { execAsAgentArgv, instanceStatus } from "../incus.ts";
import { remoteExec } from "../laptop/remote.ts";
import { selectHost } from "../laptop/state.ts";
import { acceptsPilotInput, lacksPilotMessages, legacyPilotConversation, PILOT_MESSAGES_UNAVAILABLE, pilotSessionAbsent, type SessionState } from "../pilot-conversation.ts";
import { pilotDiagnosticCode, PILOT_SESSION_UNVERIFIED } from "../pilot-diagnostics.ts";
import { pilotConversation } from "../pilot-reading.ts";
import { isConversationId } from "../pilot-transcript.ts";
import { printableText } from "../printable.ts";
import { CONTROL } from "../project.ts";

const READ_MS = 7_000;
const HOST_READ_MS = 25_000; // two session lookups and one transcript read, plus the Incus and SSH round trips

function display(ctx: Context, value: unknown, json: boolean): number {
  if (value !== null && typeof value === "object") {
    const version = "version" in value ? value.version : null;
    if (version !== 1) throw new VersionMismatch("unsupported Pilot conversation version: update forge on the machine and host", 1, version);
  }
  const reply = pilotConversation(value);
  if (!reply) throw new ForgeError("unreadable Pilot conversation or unsupported version: update forge on the machine and host");
  if (json) ctx.out(JSON.stringify(reply));
  else {
    ctx.out(`Pilot: ${reply.session}`);
    for (const m of reply.messages) ctx.out(`${m.at}  ${m.who}: ${printableText(m.text)}`);
  }
  return 0;
}

export async function hostPilotMessages(ctx: Context, json: boolean): Promise<number> {
  if (await instanceStatus(ctx, CONTROL) !== "Running") {
    ctx.err(`${CONTROL} is not running: forge team up`);
    return 2;
  }
  const lookup = () => sessionInfo(ctx, CONTROL, READ_MS);
  const empty = (session: SessionState) => display(ctx, { version: 1, session, accepts: false, truncated: false, messages: [] }, json);
  const unreadable = (session: SessionState) => {
    if (session === "blocked") return empty(session);
    ctx.err(`${PILOT_SESSION_UNVERIFIED}: ${CONTROL} could not read the Pilot session`);
    return 2;
  };
  const initial = await lookup();
  if (pilotSessionAbsent(initial.state)) return empty(initial.state);
  if (initial.state === "unknown" || initial.pid === undefined) return unreadable(initial.state);

  const reader = readFileSync(new URL("../pilot-transcript.ts", import.meta.url), "utf8");
  const script = reader + "\nconsole.log(JSON.stringify(readPilotTranscript(Number(process.argv[1]))));";
  const result = await execAsAgentArgv(ctx, CONTROL, ["node", "--input-type=module-typescript", "-e", script, String(initial.pid)], { timeoutMs: READ_MS });
  const latest = await lookup();
  if (pilotSessionAbsent(latest.state)) return empty(latest.state);
  if (latest.state === "unknown" || latest.pid === undefined || result.code !== 0 || result.timedOut) return unreadable(latest.state);
  if (latest.pid !== initial.pid || latest.address !== initial.address) return empty(latest.state);
  let transcript;
  try { transcript = JSON.parse(result.stdout); } catch { return unreadable(latest.state); }
  if (transcript?.current !== true || !isConversationId(transcript.conversation)) return unreadable(latest.state);
  const accepts = acceptsPilotInput(latest.state) && latest.address !== undefined;
  // `display` projects the reader's actions again (`pilotConversation`): only kinds and plain relative paths go on.
  return display(ctx, { version: 1, session: latest.state, conversation: transcript.conversation, accepts, truncated: transcript.truncated, messages: transcript.messages, actions: transcript.actions }, json);
}

export async function laptopPilotMessages(ctx: Context, alias: string | undefined, json: boolean): Promise<number> {
  const host = await selectHost(ctx, alias);
  const result = await remoteExec(ctx, host, ["forge", "pilot", "messages", "--typed-only", "--checked-send", "--json"], undefined, HOST_READ_MS);
  if (result.code !== 0) {
    const lastLine = result.stderr.trimEnd().split("\n").at(-1) ?? "";
    const diagnostic = readDiagnostic(lastLine);
    const message = diagnostic?.message ?? result.stderr.trim();
    if (result.code === 1 && lacksPilotMessages(message)) ctx.err(`${PILOT_MESSAGES_UNAVAILABLE}: update forge on ${host.name}`);
    else if (result.code === 2 && pilotDiagnosticCode(message) === PILOT_SESSION_UNVERIFIED) {
      ctx.err(`${PILOT_SESSION_UNVERIFIED}: could not verify the Pilot session on ${host.name}`);
    } else if (result.code !== 1 && result.code !== 2) ctx.err(`${host.name}: could not read the Pilot conversation (exit ${result.code})`);
    else ctx.err(printableText(json && diagnostic ? lastLine : message) || `${host.name}: could not read the Pilot conversation`);
    return result.code === 1 ? 1 : 2;
  }
  let value: unknown;
  try { value = JSON.parse(result.stdout); } catch { throw new ForgeError("unreadable Pilot conversation"); }
  if (legacyPilotConversation(value)) { ctx.err(`${PILOT_MESSAGES_UNAVAILABLE}: update forge on ${host.name}`); return 1; }
  return display(ctx, value, json);
}
