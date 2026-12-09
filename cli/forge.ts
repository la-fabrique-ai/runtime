// Point d'entrée : argv vers une commande, et une seule place où les erreurs
// deviennent un message et un code de sortie.
import { parseArgs } from "node:util";
import type { Context } from "./lib/context.ts";
import { createContext, ForgeError } from "./lib/context.ts";
import { runWithDiagnostic } from "./lib/diagnostic.ts";
import { UsageError } from "./lib/protocol/envelope.ts";
import { cmdSetup } from "./lib/commands/setup.ts";
import { cmdStop } from "./lib/commands/stop.ts";
import { cmdDelete } from "./lib/commands/delete.ts";
import { cmdList } from "./lib/commands/list.ts";
import { cmdEgress } from "./lib/commands/egress.ts";
import { cmdImage } from "./lib/commands/image-build.ts";
import { cmdUploadPack } from "./lib/commands/upload-pack.ts";
import { cmdCompletion } from "./lib/commands/completion.ts";
import { cmdCompletion as cmdLaptopCompletion } from "./lib/laptop/completion.ts";
import { cmdCloud } from "./lib/commands/cloud.ts";
import { cmdInstall } from "./lib/commands/install.ts";
import { cmdUpdate } from "./lib/commands/update.ts";
import { cmdRemove } from "./lib/commands/remove.ts";
import { cmdDestroy } from "./lib/commands/destroy.ts";
import { isTicketId } from "./lib/tickets/model.ts";
import { cmdFetch } from "./lib/commands/fetch.ts";
import { cmdPreview } from "./lib/commands/preview.ts";
import { cmdComments } from "./lib/commands/comments.ts";
import { cmdBriefs } from "./lib/commands/briefs/index.ts";
import { cmdProject } from "./lib/commands/project.ts";
import { cmdInit } from "./lib/commands/init.ts";
import { cmdStart } from "./lib/commands/start.ts";
import { cmdConnect } from "./lib/commands/connect.ts";
import { cmdAdd } from "./lib/commands/add.ts";
import { cmdAgents } from "./lib/commands/agents.ts";
import { cmdCancel } from "./lib/commands/cancel.ts";
import { cmdHosts } from "./lib/commands/hosts.ts";
import { cmdTickets } from "./lib/commands/ticket/list.ts";
import { cmdTicket } from "./lib/commands/ticket/show.ts";
import { cmdSync } from "./lib/commands/sync.ts";
import { cmdRetry } from "./lib/commands/retry.ts";
import { cmdAnswer } from "./lib/commands/answer.ts";
import { cmdTicketNew } from "./lib/commands/ticket/workflow/new.ts";
import { cmdPrepare } from "./lib/commands/ticket/workflow/prepare.ts";
import { cmdTicketNote } from "./lib/commands/ticket/workflow/note.ts";
import { cmdTell } from "./lib/commands/ticket/workflow/tell.ts";
import { cmdSpecRequest } from "./lib/commands/ticket/workflow/spec-request.ts";
import { cmdRequestChange } from "./lib/commands/ticket/workflow/request-change.ts";
import { cmdApprove } from "./lib/commands/ticket/workflow/approve.ts";
import { cmdShip } from "./lib/commands/ship.ts";
import { cmdRelay } from "./lib/commands/relay.ts";
import { cmdApi } from "./lib/commands/api.ts";
import { cmdNotify } from "./lib/commands/notify.ts";
import { cmdTeam } from "./lib/commands/team/index.ts";
import { cmdTeamLaptop } from "./lib/commands/team-laptop/index.ts";
import { cmdHcVia } from "./lib/commands/hc-via.ts";
import { cmdCall } from "./lib/commands/call.ts";
import { cmdPilotLaptop } from "./lib/commands/pilot.ts";
import { cmdPilotSend } from "./lib/commands/pilot/send.ts";
import { cmdPilot } from "./lib/commands/pilot-host.ts";
import { laptopPilotMessages } from "./lib/commands/pilot-messages.ts";

// forge pilot send and messages run on the human's machine; on the host, a screen sends pilot.send and
// pilot.messages to forge rpc.
const ON_THE_LAPTOP = (sub: string) => `forge pilot ${sub} runs on your computer; on the host, forge rpc takes pilot.${sub} (forge help internal)`;
import { cmdHcExec } from "./lib/commands/hc-exec.ts";
import { cmdTicketPrs } from "./lib/commands/ticket-prs.ts";
import { cmdRpc } from "./lib/rpc/server.ts";
import { currentSide, requireSide } from "./lib/side.ts";
import { help, helpFor } from "./lib/help.ts";

// L'aide de la machine où l'on est (décision 71) : cli/lib/help.ts.
const usage = (): string => helpFor(currentSide());

type LaptopOptions = {
  remote?: string; host?: string; sshPersist?: string; askAgain?: boolean; fresh?: boolean; bypassPermissions?: boolean; conversation?: string; brief?: string; name?: string; file?: "spec" | "answers" | "split"; watch?: boolean; yes?: boolean;
  // The gestures of a screen (lot 4).
  by?: string; gesture?: string; revision?: string; accept?: boolean;
  // forge call.
  paramsFile?: string;
};
type RelayArgs = { title?: string; bodyFile?: string; json?: boolean; quick?: boolean; repository?: string; base?: string; model?: string; effort?: string };
type NoticeArgs = { pid?: string; rssKib?: string };

const gestureOpts = (laptop: LaptopOptions, relay: RelayArgs) => ({
  host: laptop.host, json: relay.json, by: laptop.by, gesture: laptop.gesture, revision: laptop.revision, bodyFile: relay.bodyFile, accept: laptop.accept,
});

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
    case "relay": return cmdRelay(ctx, a, positionals.slice(2), relay);
    case "team": return currentSide() === "laptop"
      ? cmdTeamLaptop(ctx, positionals.slice(1), { host: laptop.host, json: relay.json, quick: relay.quick, repository: relay.repository, base: relay.base })
      : cmdTeam(ctx, positionals.slice(1), { json: relay.json, quick: relay.quick, repository: relay.repository, base: relay.base });
    case "api": return cmdApi(ctx, a);
    case "rpc":
      if (a !== undefined) throw new UsageError("usage: forge rpc < request.json (one request of the protocol on stdin, one answer line)");
      return cmdRpc(ctx);
    case "call":
      if (b !== undefined) throw new UsageError("usage: forge call <verb> [--params-file <file|->] [--by <name>] [--host <name>]");
      return cmdCall(ctx, a, { host: laptop.host, paramsFile: laptop.paramsFile, by: laptop.by });
    case "notify": return cmdNotify(ctx, a, b, notice);
    case "hc-via": return cmdHcVia(ctx, a, b, positionals[3]);
    case "hc-exec": return cmdHcExec(ctx, a, b);
    case "pilot":
      if (a === "send") {
        if (b !== undefined || laptop.fresh || laptop.bypassPermissions) throw new UsageError("usage: forge pilot send [--conversation <uuid>] [--host <name>] < message");
        if (currentSide() !== "laptop") throw new UsageError(ON_THE_LAPTOP("send"));
        return cmdPilotSend(ctx, laptop.host, undefined, laptop.conversation);
      }
      if (a === "messages") {
        if (b !== undefined || laptop.fresh || laptop.bypassPermissions) throw new UsageError("usage: forge pilot messages [--json] [--host <name>]");
        if (currentSide() !== "laptop") throw new UsageError(ON_THE_LAPTOP("messages"));
        return laptopPilotMessages(ctx, laptop.host, relay.json === true);
      }
      return currentSide() === "laptop"
        ? cmdPilotLaptop(ctx, positionals.slice(1), { host: laptop.host, fresh: laptop.fresh, bypassPermissions: laptop.bypassPermissions, brief: laptop.brief })
        : cmdPilot(ctx, positionals.slice(1), { fresh: laptop.fresh, bypassPermissions: laptop.bypassPermissions, brief: laptop.brief });
    case "image": return cmdImage(ctx, a, b);
    case "completion": return currentSide() === "laptop" ? cmdLaptopCompletion(ctx, a) : cmdCompletion(ctx, a);
    case "install": return cmdInstall(ctx, laptop);
    case "update": return cmdUpdate(ctx, { host: laptop.host });
    case "remove": return cmdRemove(ctx, { host: laptop.host, force });
    case "destroy": return cmdDestroy(ctx, { force });
    case "cloud": return cmdCloud(ctx, a, { host: laptop.host });
    case "fetch": {
      // Without an argument, every branch; with one, a ticket's stack.
      if (a !== undefined && !isTicketId(a)) throw new UsageError(`forge fetch takes a ticket id, such as T-3: forge fetch [<ticket>]\n${usage()}`);
      if (relay.json && a === undefined) throw new UsageError("forge fetch --json needs a ticket: forge fetch <ticket> --json");
      return cmdFetch(ctx, { host: laptop.host, json: relay.json, ...(a === undefined ? {} : { ticket: a }) });
    }
    case "ship": return cmdShip(ctx, a, { host: laptop.host });
    case "preview": return cmdPreview(ctx, a, { host: laptop.host, yes: laptop.yes });
    case "comments": return cmdComments(ctx, a, { host: laptop.host });
    case "project": return cmdProject(ctx, { host: laptop.host, json: relay.json });
    case "init": return cmdInit(ctx, { host: laptop.host, json: relay.json });
    case "start": return cmdStart(ctx, { host: laptop.host, fresh: laptop.fresh, bypassPermissions: laptop.bypassPermissions });
    case "connect": return cmdConnect(ctx, positionals.slice(1), { host: laptop.host });
    case "add": return cmdAdd(ctx, positionals.slice(1), { host: laptop.host });
    case "agents": return cmdAgents(ctx, positionals.slice(1), { host: laptop.host, json: relay.json, model: relay.model, effort: relay.effort });
    case "briefs": return cmdBriefs(ctx, positionals.slice(1), { host: laptop.host, name: laptop.name, json: relay.json });
    case "tickets": return cmdTickets(ctx, positionals.slice(1), { host: laptop.host, json: relay.json });
    case "ticket": {
      // forge ticket new and forge ticket note <ticket> (gestures), forge ticket <id> revision <spec|split> <n>,
      // forge ticket <id> prs (lot 5), or one ticket whole.
      if (a === "new") {
        return cmdTicketNew(ctx, positionals.slice(2), { ...gestureOpts(laptop, relay), title: relay.title, repository: relay.repository, base: relay.base });
      }
      if (a === "note") return cmdTicketNote(ctx, positionals.slice(2), gestureOpts(laptop, relay));
      if (b === "revision") {
        if (positionals.length !== 5) throw new UsageError("forge ticket <id> revision <spec|split> <n> [--json]");
        return cmdTicket(ctx, a, { host: laptop.host, json: relay.json, revision: { file: positionals[3]!, n: positionals[4]! } });
      }
      if (b === "prs") {
        if (positionals.length !== 3) throw new UsageError("forge ticket <id> prs [--json] [--host <name>]");
        return cmdTicketPrs(ctx, a, { host: laptop.host, json: relay.json });
      }
      if (b !== undefined) throw new UsageError(`forge ticket takes one ticket id: forge ticket <id>\n${usage()}`);
      return cmdTicket(ctx, a, { host: laptop.host, json: relay.json, file: laptop.file });
    }
    case "answer": return cmdAnswer(ctx, a, b, {
      host: laptop.host, json: relay.json, accept: laptop.accept, revision: laptop.revision, by: laptop.by,
      ...(relay.bodyFile === undefined ? {} : { bodyFile: relay.bodyFile }),
    });
    case "prepare": return cmdPrepare(ctx, positionals.slice(1), gestureOpts(laptop, relay));
    case "tell": return cmdTell(ctx, positionals.slice(1), gestureOpts(laptop, relay));
    case "request-change": return cmdRequestChange(ctx, positionals.slice(1), gestureOpts(laptop, relay));
    case "approve": return cmdApprove(ctx, positionals.slice(1), gestureOpts(laptop, relay));
    case "spec": {
      if (a !== "request") throw new UsageError(`forge spec takes request: forge spec request <ticket>\n${usage()}`);
      return cmdSpecRequest(ctx, positionals.slice(2), gestureOpts(laptop, relay));
    }
    case "retry": return cmdRetry(ctx, a, { host: laptop.host, json: relay.json, by: laptop.by });
    case "sync": return cmdSync(ctx, positionals.slice(1), { host: laptop.host, json: relay.json, watch: laptop.watch });
    case "cancel": return cmdCancel(ctx, a, { host: laptop.host, yes: laptop.yes, json: relay.json, by: laptop.by });
    case "hosts": return cmdHosts(ctx, { json: relay.json });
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

async function main(): Promise<number> {
  const ctx = createContext();
  // With --json, a failure ends stderr with one diagnostic line (diagnostic.ts),
  // a usage error included: read from the raw arguments, before they parse. A
  // command on the protocol prints a line of the protocol instead: decided from the
  // parsed command line, or, for a line that does not parse, from the raw words.
  const args = process.argv.slice(2);
  const json = args.includes("--json");
  let words = args.filter((a) => !a.startsWith("-"));
  return runWithDiagnostic(ctx, json, (c) => command(c, (w) => { words = w; }), () => json && onProtocol(words));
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
  // Chaque commande a son côté : la mauvaise machine reçoit une ligne qui dit où aller.
  requireSide(cmd, currentSide());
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
