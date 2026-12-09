// Le programme de l'hôte, forge-host (plan des sous-projets, étape B ; design §7.1) : argv vers une
// commande de l'hôte, et une seule place où les erreurs deviennent un message et un code de sortie.
// Sur l'hôte, /usr/local/bin/forge mène aussi ici. Les vérifications d'options sont celles de
// workstation/src/forge.ts, mot pour mot : une option donnée à la mauvaise commande dit la même chose des deux côtés.
import { existsSync } from "node:fs";
import { parseArgs } from "node:util";
import type { Context } from "../../shared/src/system/context.ts";
import { createContext, ForgeError } from "../../shared/src/system/context.ts";
import { diagnosticLine, readDiagnostic, UsageError, type FailureCode } from "../../shared/src/workstation-api/envelope.ts";
import { PilotClockUnreadable } from "../../shared/src/workstation-api/pilot-checks.ts";
import { cmdSetup } from "./commands/runtime/setup.ts";
import { cmdStop } from "./commands/runtime/stop.ts";
import { cmdDelete } from "./commands/runtime/delete.ts";
import { cmdList } from "./commands/runtime/list.ts";
import { cmdEgress } from "./commands/runtime/egress.ts";
import { cmdImage } from "./commands/runtime/image-build.ts";
import { cmdUploadPack } from "./commands/internal/upload-pack.ts";
import { cmdCompletion } from "./commands/completion.ts";
import { cmdApi } from "./commands/internal/api-serve.ts";
import { cmdNotify } from "./commands/internal/notify.ts";
import { cmdTeam } from "./commands/team/index.ts";
import { cmdHcExec } from "./commands/internal/hc-exec.ts";
import { cmdPilot } from "./commands/pilot.ts";
import { cmdRpc } from "./workstation-api/server.ts";
import { help } from "./services/help.ts";

// forge pilot send and messages run on the human's machine; on the host, a screen sends pilot.send and
// pilot.messages to forge rpc.
const ON_THE_LAPTOP = (sub: string) => `forge pilot ${sub} runs on your computer; on the host, forge rpc takes pilot.${sub} (forge help internal)`;

// The commands of the human's machine (workstation/src/forge.ts): typed here, each gets a line that says where it runs.
const LAPTOP_COMMANDS = ["init", "start", "connect", "add", "agents", "install", "update", "project", "remove", "destroy", "fetch", "preview", "ship", "comments", "briefs", "cancel", "tickets", "ticket", "answer", "prepare", "tell", "spec", "request-change", "approve", "sync", "retry", "cloud", "hc-via", "hosts", "call"] as const;

// L'aide de l'hôte (décision 71) : host/src/services/help.ts.
const usage = (): string => help("host");

type LaptopOptions = {
  remote?: string; host?: string; sshPersist?: string; askAgain?: boolean; fresh?: boolean; bypassPermissions?: boolean; conversation?: string; brief?: string; name?: string; file?: "spec" | "answers" | "split"; watch?: boolean; yes?: boolean;
  // The gestures of a screen (lot 4).
  by?: string; gesture?: string; revision?: string; accept?: boolean;
  // forge call.
  paramsFile?: string;
};
type RelayArgs = { title?: string; bodyFile?: string; json?: boolean; quick?: boolean; repository?: string; base?: string; model?: string; effort?: string };
type NoticeArgs = { pid?: string; rssKib?: string };

// The relay's client lives in contributor/, which only the dev VM's release holds (plan des sous-projets,
// étape 5, décision 13): loaded when forge relay is typed, and named where it runs when it is absent.
async function relayCommand(ctx: Context, sub: string | undefined, rest: string[], relay: RelayArgs): Promise<number> {
  if (!existsSync(new URL("../../contributor/src/commands/relay.ts", import.meta.url))) {
    throw new ForgeError("forge relay runs on the contributor's dev VM");
  }
  const { cmdRelay } = await import("../../contributor/src/commands/relay.ts");
  return cmdRelay(ctx, sub, rest, relay);
}

function dispatch(
  ctx: Context, positionals: string[], force: boolean, laptop: LaptopOptions, relay: RelayArgs, notice: NoticeArgs,
): Promise<number> {
  const [cmd, a, b] = positionals;
  switch (cmd) {
    case "setup": return cmdSetup(ctx);
    case "stop": return cmdStop(ctx, a, force);
    case "delete": return cmdDelete(ctx, a, force);
    case "list": return cmdList(ctx);
    case "egress": return cmdEgress(ctx, a, b);
    case "upload-pack": return cmdUploadPack(ctx, a, undefined, b);
    case "relay": return relayCommand(ctx, a, positionals.slice(2), relay);
    case "team": return cmdTeam(ctx, positionals.slice(1), { json: relay.json, quick: relay.quick, repository: relay.repository, base: relay.base });
    case "api": return cmdApi(ctx, a);
    case "rpc":
      if (a !== undefined) throw new UsageError("usage: forge rpc < request.json (one request of the protocol on stdin, one answer line)");
      return cmdRpc(ctx);
    case "notify": return cmdNotify(ctx, a, b, notice);
    case "hc-exec": return cmdHcExec(ctx, a, b);
    case "pilot":
      if (a === "send") {
        if (b !== undefined || laptop.fresh || laptop.bypassPermissions) throw new UsageError("usage: forge pilot send [--conversation <uuid>] [--host <name>] < message");
        throw new UsageError(ON_THE_LAPTOP("send"));
      }
      if (a === "messages") {
        if (b !== undefined || laptop.fresh || laptop.bypassPermissions) throw new UsageError("usage: forge pilot messages [--json] [--host <name>]");
        throw new UsageError(ON_THE_LAPTOP("messages"));
      }
      return cmdPilot(ctx, positionals.slice(1), { fresh: laptop.fresh, bypassPermissions: laptop.bypassPermissions, brief: laptop.brief });
    case "image": return cmdImage(ctx, a, b);
    case "completion": return cmdCompletion(ctx, a);
    case "help": {
      // forge help [laptop|host|internal] : la liste de la machine, ou une autre.
      if (a !== undefined && a !== "laptop" && a !== "host" && a !== "internal") {
        throw new UsageError(`forge help takes laptop, host or internal: forge help internal\n${usage()}`);
      }
      ctx.out(a === undefined ? usage() : help(a));
      return Promise.resolve(0);
    }
    default: throw new UsageError(`unknown command '${cmd}'\n${usage()}`);
  }
}

// A laptop command typed here with --json (one on the protocol, docs/reading.md) answers by a line of
// the protocol, as it did when one program served both machines.
// The commands on the protocol (docs/reading.md): with --json, every answer is a line of the protocol,
// a wrong command line included.
const ON_PROTOCOL = ["tickets", "answer", "cancel", "retry", "agents", "prepare", "tell", "spec", "request-change", "approve"];
// The words of the command, without its options: the positionals of the parsed command line.
function onProtocol(words: string[]): boolean {
  const [cmd, sub] = words;
  if (cmd === "ticket") return words[2] !== "prs";
  if (cmd === "briefs") return sub === "show";
  if (cmd === "pilot") return sub === "messages";
  return ON_PROTOCOL.includes(cmd ?? "");
}

// The host's runner (decision 3): `Error: <message>` and exit 1, exit 2 when the Pilot's boot clock
// cannot be read; with --json, the diagnostic line of protocol/envelope.ts ends stderr.
function failureOf(e: unknown): { code: FailureCode; message: string } {
  const message = e instanceof Error ? e.message : String(e);
  if (e instanceof UsageError) return { code: "usage", message };
  if (e instanceof PilotClockUnreadable) return { code: "unreachable", message };
  // Not a ForgeError: forge did not expect it, a bug.
  if (!(e instanceof ForgeError)) return { code: "internal", message };
  return { code: "failed", message };
}

function protocolFailure(e: unknown): { line: string; exit: number } {
  const message = e instanceof Error ? e.message : String(e);
  const code = e instanceof UsageError ? "usage" : e instanceof PilotClockUnreadable ? "unreachable" : e instanceof ForgeError ? "refused" : "internal";
  return { line: JSON.stringify({ v: 1, ok: false, error: { code, message } }), exit: code === "unreachable" || code === "internal" ? 2 : 1 };
}

async function run(ctx: Context, json: boolean, cmd: (ctx: Context) => Promise<number>, protocol: () => boolean): Promise<number> {
  let lastErr: string | null = null;
  // The last line, not the last block: a relayed stderr comes as one block.
  const tracked: Context = { ...ctx, err: (l: string) => { lastErr = l.replace(/\n+$/, "").split("\n").at(-1) ?? l; ctx.err(l); } };
  try {
    const code = await cmd(json ? tracked : ctx);
    // A command that said why on stderr and returned its code: that last line.
    if (json && !protocol() && code !== 0 && !(lastErr !== null && readDiagnostic(lastErr))) {
      ctx.err(diagnosticLine({ code: code === 2 ? "unreachable" : "failed", message: lastErr ?? `exit code ${code}` }));
    }
    return code;
  } catch (e) {
    if (protocol()) {
      const f = protocolFailure(e);
      ctx.out(f.line);
      return f.exit;
    }
    if (json) ctx.err(diagnosticLine(failureOf(e)));
    else ctx.err(`Error: ${e instanceof Error ? e.message : String(e)}`);
    return e instanceof PilotClockUnreadable ? 2 : 1;
  }
}

async function main(): Promise<number> {
  const ctx = createContext();
  const args = process.argv.slice(2);
  const json = args.includes("--json");
  let words = args.filter((a) => !a.startsWith("-"));
  return run(ctx, json, (c) => command(c, (w) => { words = w; }), () => json && onProtocol(words));
}

async function command(ctx: Context, parsedWords: (words: string[]) => void): Promise<number> {
  let parsed;
  try {
    parsed = parseCommandLine(ctx, parsedWords);
  } catch (e) {
    throw e instanceof UsageError || !(e instanceof Error) ? e : new UsageError(e.message);
  }
  return typeof parsed === "number" ? parsed : parsed();
}

// The command line, checked; a number when it is all done (the help printed),
// else the command to run.
function parseCommandLine(ctx: Context, parsedWords: (words: string[]) => void): number | (() => Promise<number>) {
  const { values, positionals } = parseArgs({
    args: process.argv.slice(2),
    options: {
      force: { type: "boolean" },
      remote: { type: "string" }, host: { type: "string" }, "ssh-persist": { type: "string" },
      title: { type: "string" }, "body-file": { type: "string" },
      json: { type: "boolean" }, quick: { type: "boolean" }, repository: { type: "string" }, base: { type: "string" },
      pid: { type: "string" }, "rss-kib": { type: "string" }, fresh: { type: "boolean" }, "bypass-permissions": { type: "boolean" }, conversation: { type: "string" }, brief: { type: "string" }, name: { type: "string" },
      spec: { type: "boolean" }, answers: { type: "boolean" }, split: { type: "boolean" }, watch: { type: "boolean" },
      "bounded-pilot": { type: "boolean" },
      "ask-again": { type: "boolean" }, yes: { type: "boolean" },
      by: { type: "string" }, gesture: { type: "string" }, revision: { type: "string" }, accept: { type: "boolean" },
      model: { type: "string" }, effort: { type: "string" },
      "params-file": { type: "string" },
      help: { type: "boolean", short: "h" },
    },
    allowPositionals: true,
  });
  parsedWords(positionals);
  if (values.help || positionals.length === 0) {
    ctx.out(usage());
    return 0;
  }
  const cmd = positionals[0];
  // Une commande de la machine de l'humain, tapée ici : une ligne qui dit où aller.
  if ((LAPTOP_COMMANDS as readonly string[]).includes(cmd)) throw new ForgeError(`forge ${cmd} runs on your laptop, in the agent-forge checkout.`);
  // De même pour les options des commandes du laptop.
  if (values.remote !== undefined && cmd !== "install") {
    throw new ForgeError("--remote only goes with install: forge install --remote <address>");
  }
  if ((values.model !== undefined || values.effort !== undefined) && cmd !== "agents") {
    throw new ForgeError("--model and --effort only go with agents set: forge agents set dev codex --model <name> --effort high");
  }
  if (values.host !== undefined && !["install", "update", "remove", "init", "start", "connect", "add", "agents", "project", "fetch", "ship", "comments", "briefs", "cancel", "tickets", "ticket", "answer", "sync", "retry", "cloud", "team", "pilot", "prepare", "tell", "spec", "request-change", "approve", "preview", "call"].includes(cmd)) {
    throw new ForgeError("--host only goes with install, update, remove, init, project, fetch, preview, ship, comments, briefs, cancel, tickets, ticket, answer, sync, retry, cloud, team and pilot: forge install --host <name>, " +
      "forge fetch --host <name>, forge ship <ticket> --host <name>, forge cloud start --host <name>");
  }
  const pilotMessages = cmd === "pilot" && positionals[1] === "messages";
  const pilotSend = cmd === "pilot" && positionals[1] === "send";
  if (values["bounded-pilot"] && (cmd !== "pilot" || pilotMessages || pilotSend || !process.env.FORGE_PILOT_DEADLINE_MS)) {
    throw new UsageError("--bounded-pilot requires a Pilot action and a deadline from the console");
  }
  if (values.conversation !== undefined && !pilotSend) throw new UsageError("--conversation only goes with pilot send");
  if (values.brief !== undefined && (pilotMessages || pilotSend)) {
    throw new UsageError(`--brief starts the Pilot with a brief and cannot be used with pilot ${positionals[1]}`);
  }
  if (values.fresh && cmd !== "pilot" && cmd !== "start") throw new ForgeError("--fresh only goes with pilot and start: forge pilot <ticket> --fresh, forge start --fresh");
  if (values["bypass-permissions"] && ((cmd !== "pilot" && cmd !== "start") || !values.fresh)) {
    throw new ForgeError("--bypass-permissions only goes with pilot --fresh and start --fresh: forge start --fresh --bypass-permissions");
  }
  if (values.brief !== undefined && cmd !== "pilot") throw new ForgeError("--brief only goes with pilot: forge pilot --brief <set>/<path>");
  if (values.name !== undefined && cmd !== "briefs") throw new ForgeError("--name only goes with briefs: forge briefs push <folder> --name <set>");
  if (values.title !== undefined && cmd !== "relay" && cmd !== "ticket") {
    throw new ForgeError("--title only goes with relay and ticket new: forge ticket new --title <text> --body-file <file> --gesture <id>");
  }
  if (values["body-file"] !== undefined && !["relay", "answer", "tell", "request-change", "ticket"].includes(cmd)) {
    throw new ForgeError("--body-file only goes with relay, answer, tell, request-change, ticket new and ticket note: forge tell <ticket> --body-file <file> --gesture <id>");
  }
  // The gestures of a screen (lot 4): their options with them only.
  if (values.gesture !== undefined && !["tell", "request-change", "ticket"].includes(cmd)) throw new ForgeError("--gesture only goes with tell, request-change, ticket new and ticket note");
  if (values.revision !== undefined && !["answer", "request-change", "approve"].includes(cmd)) throw new ForgeError("--revision only goes with answer, request-change and approve");
  if (values.accept && cmd !== "answer") throw new ForgeError("--accept only goes with answer: forge answer <ticket> <n> --accept --revision <r>");
  if (values.by !== undefined && !["answer", "ticket", "prepare", "tell", "spec", "request-change", "approve", "cancel", "retry", "call"].includes(cmd)) {
    throw new ForgeError("--by only goes with call and the gestures of a screen: ticket new, prepare, ticket note, answer, tell, spec request, request-change, approve, cancel and retry");
  }
  if (values["params-file"] !== undefined && cmd !== "call") throw new ForgeError("--params-file only goes with call: forge call ticket.read --params-file <file|->");
  if (values.quick && cmd !== "team") throw new ForgeError("--quick only goes with team status: forge team status --quick");
  if ((values.repository !== undefined || values.base !== undefined) && cmd !== "team" && cmd !== "ticket") {
    throw new ForgeError("--repository and --base only go with team assign and ticket new: forge ticket new --title <text> --body-file <file> --gesture <id> --repository <name>");
  }
  if (values.json && !pilotMessages && !["team", "agents", "tickets", "ticket", "briefs", "sync", "project", "init", "hosts", "fetch", "answer", "prepare", "tell", "spec", "request-change", "approve", "cancel", "retry"].includes(cmd)) {
    throw new ForgeError("--json only goes with team, tickets, ticket, briefs show, pilot messages, sync, project, init, hosts, fetch, answer, cancel, retry and the gestures of a screen: forge team status --json, forge tickets --json");
  }
  if (values.yes && cmd !== "cancel" && cmd !== "preview") throw new ForgeError("--yes only goes with cancel and preview: forge cancel <ticket> --yes, forge preview <ticket> --yes");
  if (values.watch && cmd !== "sync") throw new ForgeError("--watch only goes with sync: forge sync --watch 10");
  const picked = (["spec", "answers", "split"] as const).filter((k) => values[k] === true);
  if (picked.length > 0 && cmd !== "ticket") throw new ForgeError("--spec, --answers and --split only go with ticket: forge ticket <id> --spec");
  if (picked.length > 1) throw new ForgeError("forge ticket prints one mission file: --spec, --answers or --split");
  if ((values.pid !== undefined || values["rss-kib"] !== undefined) && cmd !== "notify") {
    throw new ForgeError("--pid and --rss-kib only go with notify");
  }
  if (values["ask-again"] && cmd !== "install") throw new ForgeError("--ask-again only goes with install: forge install --ask-again");
  if (values["ssh-persist"] !== undefined && cmd !== "install") {
    throw new ForgeError("--ssh-persist only goes with install: forge install --ssh-persist 2h");
  }
  const laptop = {
    remote: values.remote, host: values.host, sshPersist: values["ssh-persist"], fresh: values.fresh === true, bypassPermissions: values["bypass-permissions"] === true, brief: values.brief, conversation: values.conversation, name: values.name, file: picked[0],
    watch: values.watch === true, askAgain: values["ask-again"] === true, yes: values.yes === true,
    by: values.by, gesture: values.gesture, revision: values.revision, accept: values.accept === true, paramsFile: values["params-file"],
  };
  return () => dispatch(ctx, positionals, values.force === true, laptop,
    { title: values.title, bodyFile: values["body-file"], json: values.json, quick: values.quick, repository: values.repository, base: values.base, model: values.model, effort: values.effort },
    { pid: values.pid, rssKib: values["rss-kib"] });
}

process.exit(await main());
