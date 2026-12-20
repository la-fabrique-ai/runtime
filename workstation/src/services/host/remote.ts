// Commands run on the forge host from the laptop, over the SSH alias forge
// wrote in ~/.ssh/config.d/agent-forge.config; and the admin's, by address,
// on a machine that has no alias (yet).
import { ForgeError, type Context, type ExecResult } from "../../../../shared/src/system/context.ts";
import { shellQuote } from "../../../../shared/src/safe-text/shell.ts";
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { sshOption } from "../install/ssh-config.ts";
import { sshDir } from "../install/paths.ts";
import { agentRefused, agentRefusedSentence } from "./agent-refused.ts";
import { passGate } from "./gate.ts";
import { knownHostsPath, type LaptopHost } from "./state.ts";

// A host that does not answer (ssh's 255, ansible-playbook's 4): the laptop
// command that meets it exits 2, as forge tickets does.
export class HostUnreachable extends ForgeError {}

// ssh's own failure (255, the host never answered) as HostUnreachable; any
// other result as it is.
export function answered<T extends { code: number; stderr?: string }>(host: { name: string; exposure?: string }, r: T): T {
  if (r.code === 255 && agentRefused(r.stderr ?? "")) throw new ForgeError(agentRefusedSentence(host.name));
  if (r.code === 255) throw new HostUnreachable(`${host.name} does not answer: ssh ${host.name} failed (exit code 255)${banHint(host, r.stderr ?? "")}`);
  return r;
}

export { agentRefused, agentRefusedSentence } from "./agent-refused.ts";

// ssh's text for a connection that got no answer at all (not a refusal): "Connection timed out",
// "Operation timed out".
export const connectionTimedOut = (stderr: string): boolean => /timed out/i.test(stderr);

// What a host that does not answer the connection may mean, by what ssh said, so that a healthy host
// does not pass for down and nobody keeps retrying into a block. Empty for any other failure.
// - refused, on a public host: fail2ban may have banned this machine's address (docs/troubleshooting.md).
// - timed out: the host's firewall drops, without answering, the new connections of an address beyond
//   10 a minute (public exposure only: the rate is not there otherwise), and keeps dropping them for a
//   minute after the last try. The line says to stop trying; elsewhere it only says the connection expired.
export function banHint(host: { name: string; exposure?: string }, stderr: string): string {
  if (connectionTimedOut(stderr)) {
    return host.exposure === "public"
      ? `\nThe connection to ${host.name} timed out: its firewall may be blocking this machine's address for too many connections. `
        + "The block lifts a minute after the last try: stop retrying (close the console, for one) and wait. "
        + "(see docs/troubleshooting.md, \"The host does not answer the connection\")."
      : `\nThe connection to ${host.name} timed out.`;
  }
  if (host.exposure !== "public" || !/connection refused/i.test(stderr)) return "";
  return `\n${host.name} is public and refused the connection: this machine's address may be banned by fail2ban. `
    + "From another address, as the admin account, run `fail2ban-client status sshd` as root to see the banned addresses, "
    + "then `fail2ban-client unban <address>` (see docs/troubleshooting.md, \"The host refuses the connection\").";
}

// ssh joins its arguments with spaces and hands them to the remote shell: each
// word is quoted so it arrives as one.
export const remoteCommand = (argv: string[]): string => argv.map(shellQuote).join(" ");

// The alias says ForwardAgent no (ssh-config.ts); the option stays explicit here, so a
// `Host *` of the developer's that says yes never reaches a command that must not forward.
const NO_AGENT = ["-o", "ForwardAgent=no"];

// A host older than this checkout answers a `forge team` verb it does not know
// with its whole usage (#233): one line instead, naming forge update. A
// current host prints its bare usage only for an unknown verb.
// A host from before forge-host (plan des sous-projets, tâche 3a.4): its shell finds no forge-host (127).
const withoutForgeHost = (host: { name: string }, argv: string[], code: number): string | null =>
  code === 127 && argv[0] === "forge-host" ? `${host.name} runs an older forge, without forge-host: forge update --host ${host.name}` : null;

function olderHost(host: { name: string }, argv: string[], r: ExecResult): ExecResult {
  const outdated = withoutForgeHost(host, argv, r.code);
  if (outdated !== null) return { ...r, stderr: `${outdated}\n` };
  if (r.code === 0 || argv[0] !== "forge-host" || argv[1] !== "team" || !/^(Error: )?Usage: forge(-host)? team /.test(r.stderr.trimStart())) return r;
  return { ...r, stderr: `${host.name} runs an older forge, which does not know forge team ${argv[2] ?? ""}: forge update --host ${host.name}\n` };
}

// Never prompts (BatchMode): a missing key fails instead of hanging.
// `timeoutMs`: a display that polls the host never waits for it longer than that
// (the result then has code 124 and `timedOut`).
export async function remoteExec(ctx: Context, host: LaptopHost, argv: string[], input?: string, timeoutMs?: number): Promise<ExecResult> {
  const shut = await passGate(ctx, host, { waitMs: timeoutMs });
  if (shut !== null) return shut;
  const cmd = ["ssh", "-o", "BatchMode=yes", ...NO_AGENT, host.name, "--", remoteCommand(argv)];
  // Stdin, never argv: a secret must not show in a process list.
  if (input === undefined && timeoutMs === undefined) return olderHost(host, argv, await ctx.exec(cmd));
  return olderHost(host, argv, await ctx.exec(cmd, { ...(input === undefined ? {} : { input }), ...(timeoutMs === undefined ? {} : { timeoutMs }) }));
}

// The argv of a session (forge-host rpc --session): the same options as remoteExec, never the agent.
export const remoteSessionArgv = (host: LaptopHost, argv: string[]): string[] =>
  ["ssh", "-o", "BatchMode=yes", ...NO_AGENT, host.name, "--", remoteCommand(argv)];

// Bytes rather than text: the archive of a brief set read from `inputFile` as
// the command's stdin, or its stdout written to `stdoutFile`.
export async function remoteExecFiles(ctx: Context, host: LaptopHost, argv: string[], files: { inputFile?: string; stdoutFile?: string }): Promise<ExecResult> {
  const shut = await passGate(ctx, host);
  if (shut !== null) return shut;
  return olderHost(host, argv, await ctx.exec(["ssh", "-o", "BatchMode=yes", ...NO_AGENT, host.name, "--", remoteCommand(argv)], files));
}

// An attached command's output is already on the terminal: a host without forge-host gets the update
// sentence after the shell's own line.
function sayOutdated(ctx: Context, host: { name: string }, argv: string[], code: number): number {
  const outdated = withoutForgeHost(host, argv, code);
  if (outdated !== null) ctx.err(outdated);
  return code;
}

// Inherits the terminal; `tty` for a command that asks the user something.
export async function remoteAttach(ctx: Context, host: LaptopHost, argv: string[], tty = false): Promise<number> {
  const shut = await passGate(ctx, host);
  if (shut !== null) { ctx.err(shut.stderr.trimEnd()); return shut.code; }
  return sayOutdated(ctx, host, argv, await ctx.attach(["ssh", ...NO_AGENT, ...(tty ? ["-t"] : []), host.name, "--", remoteCommand(argv)]));
}

// The agent forwarded, for the host commands that reach GitHub with it (the
// team's origin mirror): `forge team up` and `forge team sync`.
// Outside the shared connection (ControlPath=none): OpenSSH forwards the agent
// to a multiplexed session only if the master connection does, and the master
// is opened by forge without it (services/host/connection.ts). This costs one key touch
// per command, which suits a deliberate gesture.
export function remoteAttachForwarding(ctx: Context, host: LaptopHost, argv: string[]): Promise<number> {
  return ctx.attach(["ssh", "-A", "-o", "ControlPath=none", host.name, "--", remoteCommand(argv)]).then((code) => sayOutdated(ctx, host, argv, code));
}

// The same, its output captured (forge sync --json keeps stdout for its own
// lines). BatchMode: nothing to type; an agent key that wants a touch still asks for it.
// `input` and `timeoutMs` as remoteExec takes them (forge call).
export function remoteExecForwarding(ctx: Context, host: LaptopHost, argv: string[], input?: string, timeoutMs?: number): Promise<ExecResult> {
  const cmd = ["ssh", "-A", "-o", "ControlPath=none", "-o", "BatchMode=yes", host.name, "--", remoteCommand(argv)];
  if (input === undefined && timeoutMs === undefined) return ctx.exec(cmd).then((r) => olderHost(host, argv, r));
  return ctx.exec(cmd, { ...(input === undefined ? {} : { input }), ...(timeoutMs === undefined ? {} : { timeoutMs }) }).then((r) => olderHost(host, argv, r));
}

// The admin's `ssh … <command>` to `address`, with forge's known_hosts and one
// key. By address, not by an alias whose ForwardAgent no would apply: a Host *
// of ~/.ssh/config must not forward the agent to the admin account. `command` is
// ssh's last arguments, as they are.
//
// The admin's connection forge opened once for an install (services/host/admin-connection.ts)
// is reused when its socket is there: one touch for the whole install, not one per command.
export function adminSsh(host: LaptopHost, address: string, options: string[] = [], command: string[] = ["true"]): string[] {
  const control = adminControlPath(host, address);
  const argv = ["ssh", "-o", sshOption("UserKnownHostsFile", knownHostsPath()), "-o", "IdentitiesOnly=yes",
    ...(existsSync(control) ? ["-o", sshOption("ControlPath", control), "-o", "ControlMaster=no"] : []), ...options];
  // Never the agent to the admin account, whatever a Host * says.
  argv.push("-o", "ForwardAgent=no");
  if (host.identityAgent) argv.push("-o", sshOption("IdentityAgent", host.identityAgent));
  argv.push("-i", host.adminKey, `${host.admin}@${address}`, ...command);
  return argv;
}

// The socket of the admin's connection to `address`: a hash keeps it short (a socket's path has a
// length limit), in the private directory of the alias's sockets.
export function adminControlPath(host: LaptopHost, address: string): string {
  const h = createHash("sha256").update(`${host.admin}@${address}:${host.port}`).digest("hex").slice(0, 12);
  return join(sshDir(), "forge-cm", `admin-${h}`);
}

// remoteExec, as the admin, by address.
export function adminExec(ctx: Context, host: LaptopHost, address: string, argv: string[], input?: string): Promise<ExecResult> {
  const cmd = adminSsh(host, address, ["-o", "BatchMode=yes"], ["--", remoteCommand(argv)]);
  return input === undefined ? ctx.exec(cmd) : ctx.exec(cmd, { input });
}

// ---------------------------------------------------------------- forge team, from the human's machine
// Its usage, its options and a relayed host answer: read by each sub-command (commands/team-laptop/).
export const TEAM_USAGE = `Usage: forge team up [--host <name>]
       forge team assign <executor> <sub-task> [--repository <name>] [--base <ref>] [--host <name>]   (the instruction is read from stdin)
       forge team release <executor> [--host <name>]
       forge team pause <executor> [--host <name>]   (waits until it rests, then stops it; nothing is lost)
       forge team resume <executor> [--host <name>]   (starts it again, its agent back in its conversation)
       forge team abandon <executor> <branch> [--repository <name>] [--host <name>]   (drop a clone's branch the team mirror does not have; says what, asks first)
       forge team remove <executor> [--host <name>]   (an executor left after their number went down; asks first)
       forge team status [--json | --watch] [--host <name>]
       forge team sync <repository> [--host <name>]
       forge team summary --json   (every installed host's executors, one line of JSON: read by the Herdr App bar)`;

export type TeamLaptopOptions = {
  host?: string; json?: boolean; quick?: boolean; watch?: boolean; stop?: AbortSignal; tty?: boolean; repository?: string; base?: string; stdin?: () => Promise<string>;
};

// The host command's own output and status, as they are.
export function relayed(ctx: Context, r: ExecResult): number {
  if (r.stdout !== "") ctx.out(r.stdout.replace(/\n$/, ""));
  if (r.stderr !== "") ctx.err(r.stderr.replace(/\n$/, ""));
  return r.code;
}
