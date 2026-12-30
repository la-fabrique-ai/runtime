// Le programme de la machine de l'humain, forge : argv vers une commande, et une seule place où les
// erreurs deviennent un message et un code de sortie. Les commandes de l'hôte sont celles de
// forge-host (host/src/forge-host.ts, plan des sous-projets, étape B).
import { parseArgs } from "node:util";
import type { Context } from "../../shared/src/system/context.ts";
import { createClackPrompt } from "./ui/clack-prompt.ts";
import { createContext, ForgeError } from "../../shared/src/system/context.ts";
import { runWithDiagnostic } from "./ui/diagnostic.ts";
import { UsageError } from "../../shared/src/workstation-api/envelope.ts";
import { cmdCompletion } from "./commands/completion.ts";
import { cmdInstall } from "./commands/machine/install.ts";
import { cmdUpdate, isUpdateAnswer, UPDATE_ANSWERS } from "./commands/machine/update.ts";
import { cmdAttach } from "./commands/machine/attach.ts";
import { cmdDetach } from "./commands/machine/detach.ts";
import { cmdRemove } from "./commands/machine/remove.ts";
import { cmdDestroy } from "./commands/machine/destroy.ts";
import { isTicketId } from "../../shared/src/ticket/model.ts";
import { cmdFetch } from "./commands/git/fetch.ts";
import { cmdPreview } from "./commands/git/preview.ts";
import { cmdPreviewForget } from "./commands/git/preview-forget.ts";
import { cmdComments } from "./commands/git/comments.ts";
import { cmdBriefs } from "./commands/briefs/index.ts";
import { cmdProject } from "./commands/project/project.ts";
import { cmdContributorApp } from "./commands/project/contributor-app.ts";
import { cmdPrepare } from "./commands/project/prepare.ts";
import { cmdInit } from "./commands/machine/init.ts";
import { cmdConsole } from "./commands/machine/console.ts";
import { cmdStart } from "./commands/machine/start.ts";
import { cmdConnect } from "./commands/project/connect-studio.ts";
import { cmdAdd } from "./commands/project/add.ts";
import { cmdAgents } from "./commands/project/agents.ts";
import { cmdConnection, openConnections } from "./commands/machine/connection.ts";
import { loadHosts } from "./services/host/state.ts";
import { cmdHosts } from "./commands/machine/hosts.ts";
import { cmdTickets } from "./commands/ticket/list.ts";
import { cmdTicket } from "./commands/ticket/show.ts";
import { cmdSync } from "./commands/git/sync.ts";
import { cmdReview } from "./commands/git/review.ts";
import { cmdReviewSetup } from "./commands/git/review-setup.ts";
import { cmdShip } from "./commands/git/ship.ts";
import { cmdTeamLaptop } from "./commands/team/index.ts";
import { cmdHcVia } from "./commands/team/hc-via.ts";
import { cmdCall } from "./commands/call.ts";
import { cmdVersion } from "./commands/machine/version.ts";
import { cmdPilotLaptop } from "./commands/pilot/open.ts";

import { cmdTicketPrs } from "./commands/ticket/prs.ts";
import { cmdTicketDepends } from "./commands/ticket/depends.ts";
import { cmdTicketPriority } from "./commands/ticket/priority.ts";
import { cmdTicketChain } from "./commands/ticket/chain.ts";
import { cmdTicketPass } from "./commands/ticket/pass.ts";
import { cmdTicketPause } from "./commands/ticket/pause.ts";
import { cmdTicketAccept } from "./commands/ticket/accept.ts";
import { cmdTicketRelaunch } from "./commands/ticket/relaunch.ts";
import { cmdTicketMerged } from "./commands/ticket/merged.ts";
import { cmdTicketLaunch } from "./commands/ticket/launch.ts";
import { cmdTicketOption } from "./commands/ticket/option.ts";
import { cmdTicketReplace } from "./commands/ticket/replace.ts";
import { help, usage } from "./ui/help.ts";
import { cmdGuide } from "./commands/guide/index.ts";
import { exitWhenWritten } from "../../shared/src/system/exit.ts";


// The host's commands (forge-host, host/src/forge-host.ts): typed here, each says where it runs, and what
// does it from here when something does.
const HOST_COMMANDS = [
  "setup", "stop", "delete", "list", "egress", "upload-pack", "image", "hc-exec", "api", "notify", "rpc",
] as const;
const FROM_HERE: Record<string, string> = {
  setup: "forge install and forge update run it from here",
  image: "forge install builds the image from here",
  "upload-pack": "forge fetch calls it from here",
  api: "the forge-api service runs it",
  notify: "the memory watchdog runs it",
  "hc-exec": "Herdr App's machines call it, through forge hc-via",
  rpc: "forge call reaches it from here",
};

type LaptopOptions = {
  remote?: string; host?: string; sshPersist?: string; askAgain?: boolean; reinstall?: boolean; fingerprint?: boolean; fresh?: boolean; bypassPermissions?: boolean; brief?: string; name?: string; file?: "spec" | "answers" | "split"; watch?: boolean; yes?: boolean; main?: boolean;
  // forge update and forge install: the steps file (T-241), and forge update's answers given in advance.
  stepsFile?: string; answers?: string[];
  // forge init.
  agent?: string;
  // forge call.
  by?: string; paramsFile?: string;
  // forge briefs push (T-133): the options of the tickets that come from the briefs sent.
  approveSpec?: boolean; approvePlan?: boolean; launch?: boolean; chain?: boolean; expect?: string;
};
type CommandArgs = { json?: boolean; quick?: boolean; repository?: string; base?: string; model?: string; effort?: string; smallModel?: string; appId?: string; branch?: string; captures?: boolean; noCaptures?: boolean };
type NoticeArgs = { pid?: string; rssKib?: string; count?: string; limitKib?: string; peakKib?: string };

// The commands that reach a forge host: the shared connection is opened first, once, without the
// agent (services/host/connection.ts), so that what follows reuses it instead of each opening its own.
const REACHES_HOST = ["start", "connect", "add", "agents", "project", "fetch", "ship", "review", "comments", "briefs", "tickets", "ticket", "sync", "team", "pilot", "preview", "call"];

// The host is the --host one or the only one installed; with several and no --host the command
// asks which, and the connection then opens as its first ssh does. A failure here is the command's
// own to report: it meets the same host.
async function openFirst(ctx: Context, cmd: string | undefined, host: string | undefined): Promise<void> {
  if (cmd === undefined || !REACHES_HOST.includes(cmd)) return;
  const wanted = host ?? (loadHosts().length === 1 ? loadHosts()[0].name : undefined);
  if (wanted === undefined) return;
  try { await openConnections(ctx, wanted); } catch { /* the command reports it */ }
}

async function dispatch(
  ctx: Context, positionals: string[], force: boolean, laptop: LaptopOptions, args: CommandArgs, notice: NoticeArgs,
): Promise<number> {
  const [cmd, a, b] = positionals;
  await openFirst(ctx, cmd, laptop.host);
  switch (cmd) {
    case "team": return cmdTeamLaptop(ctx, positionals.slice(1), { host: laptop.host, json: args.json, quick: args.quick, watch: laptop.watch, repository: args.repository, base: args.base });
    case "call":
      if (b !== undefined) throw new UsageError("usage: forge call <verb> [--params-file <file|->] [--by <name>] [--host <name>]");
      return cmdCall(ctx, a, { host: laptop.host, paramsFile: laptop.paramsFile, by: laptop.by });
    case "hc-via": return cmdHcVia(ctx, a, b, positionals[3]);
    case "pilot":
      return cmdPilotLaptop(ctx, positionals.slice(1), { host: laptop.host, fresh: laptop.fresh, yes: laptop.yes, bypassPermissions: laptop.bypassPermissions, brief: laptop.brief });
    case "completion": return cmdCompletion(ctx, a);
    case "install": return cmdInstall(ctx, laptop);
    case "update": return cmdUpdate(ctx, { host: laptop.host, force, stepsFile: laptop.stepsFile, answers: laptop.answers });
    case "attach": return cmdAttach(ctx, a);
    case "detach": return cmdDetach(ctx, a);
    case "remove": return cmdRemove(ctx, { host: laptop.host, force });
    case "destroy": return cmdDestroy(ctx, { force });
    case "fetch": {
      // Without an argument, every branch; with one, a ticket's stack.
      if (a !== undefined && !isTicketId(a)) throw new UsageError(`forge fetch takes a ticket id, such as T-3: forge fetch [<ticket>]\n${usage()}`);
      if (args.json && a === undefined) throw new UsageError("forge fetch --json needs a ticket: forge fetch <ticket> --json");
      return cmdFetch(ctx, { host: laptop.host, json: args.json, ...(a === undefined ? {} : { ticket: a }) });
    }
    case "ship": {
      if (args.captures && args.noCaptures) throw new UsageError(`forge ship takes --captures or --no-captures, not both\n${usage()}`);
      return cmdShip(ctx, a, { host: laptop.host, ...(args.captures ? { captures: "yes" as const } : args.noCaptures ? { captures: "no" as const } : {}) });
    }
    case "review":
      if (a === "setup" && b === undefined) return cmdReviewSetup(ctx);
      if (a === undefined || !isTicketId(a) || b !== undefined) throw new UsageError(`forge review takes a ticket id, such as T-3, or setup: forge review <ticket>, forge review setup\n${usage()}`);
      return cmdReview(ctx, a, { host: laptop.host });
    case "preview":
      if (a === "forget") return cmdPreviewForget(ctx, b, { host: laptop.host, yes: laptop.yes });
      return cmdPreview(ctx, a, { host: laptop.host, yes: laptop.yes, main: laptop.main });
    case "comments": return cmdComments(ctx, a, { host: laptop.host });
    case "project":
      if (a === "prepare") return cmdPrepare(ctx, positionals.slice(2), { host: laptop.host, json: args.json, yes: laptop.yes });
      if (a === "app-link" || a === "app-key" || a === "app-check" || a === "contributor" || a === "app-remove") {
        return cmdContributorApp(ctx, a, positionals.slice(2), { host: laptop.host, json: args.json, appId: args.appId, branch: args.branch, yes: laptop.yes });
      }
      return cmdProject(ctx, { host: laptop.host, json: args.json });
    case "init": return cmdInit(ctx, { host: laptop.host, json: args.json, agent: laptop.agent });
    case "start": return cmdStart(ctx, { host: laptop.host, fresh: laptop.fresh, yes: laptop.yes, bypassPermissions: laptop.bypassPermissions });
    case "console":
      if (a !== undefined) throw new UsageError(`forge console takes nothing: forge console\n${usage()}`);
      return cmdConsole(ctx);
    case "connect": return cmdConnect(ctx, positionals.slice(1), { host: laptop.host });
    case "add": return cmdAdd(ctx, positionals.slice(1), { host: laptop.host });
    case "agents": return cmdAgents(ctx, positionals.slice(1), { host: laptop.host, json: args.json, model: args.model, effort: args.effort, smallModel: args.smallModel });
    case "briefs": return cmdBriefs(ctx, positionals.slice(1), { host: laptop.host, name: laptop.name, json: args.json, brief: laptop.brief, force, approveSpec: laptop.approveSpec, approvePlan: laptop.approvePlan, launch: laptop.launch, chain: laptop.chain, expect: laptop.expect });
    case "tickets": return cmdTickets(ctx, positionals.slice(1), { host: laptop.host, json: args.json, watch: laptop.watch });
    case "ticket": {
      // forge ticket <id> prs (lot 5), or one ticket whole.
      if (b === "prs") {
        if (positionals.length !== 3) throw new UsageError("forge ticket <id> prs [--json] [--host <name>]");
        return cmdTicketPrs(ctx, a, { host: laptop.host, json: args.json });
      }
      // forge ticket <id> depend|undepend <ticket> (T-12): a ticket it waits for, added or removed.
      if (b === "depend" || b === "undepend") {
        if (positionals.length !== 4) throw new UsageError(`forge ticket <id> ${b} <ticket> [--json] [--host <name>]`);
        return cmdTicketDepends(ctx, a, b, positionals[3], { host: laptop.host, json: args.json });
      }
      if (b === "launch") {
        if (positionals.length !== 3) throw new UsageError("forge ticket <id> launch [--json] [--host <name>]");
        return cmdTicketLaunch(ctx, a, { host: laptop.host, json: args.json });
      }
      if (b === "option") {
        if (positionals.length !== 5) throw new UsageError("forge ticket <id> option <approve-spec|approve-plan|launch> <on|off> [--json] [--host <name>]");
        return cmdTicketOption(ctx, a, positionals[3], positionals[4], { host: laptop.host, json: args.json });
      }
      if (b === "replace") {
        if (positionals.length !== 3) throw new UsageError("forge ticket <id> replace [--json] [--host <name>]");
        return cmdTicketReplace(ctx, a, { host: laptop.host, json: args.json });
      }
      if (b === "priority") {
        if (positionals.length !== 4) throw new UsageError("forge ticket <id> priority <urgent|high|normal|low|none | 0-4> [--json] [--host <name>]");
        return cmdTicketPriority(ctx, a, positionals[3], { host: laptop.host, json: args.json });
      }
      if (b === "chain") {
        if (positionals.length !== 4) throw new UsageError("forge ticket <id> chain on|off [--host <name>]");
        return cmdTicketChain(ctx, a, positionals[3], { host: laptop.host });
      }
      if (b === "pass") {
        if (positionals.length !== 4) throw new UsageError("forge ticket <id> pass on|off [--host <name>]");
        return cmdTicketPass(ctx, a, positionals[3], { host: laptop.host });
      }
      if (b === "pause" || b === "resume") {
        if (positionals.length !== 3) throw new UsageError(`forge ticket <id> ${b} [--host <name>]`);
        return cmdTicketPause(ctx, a, b === "pause", { host: laptop.host });
      }
      if (b === "accept") {
        if (positionals.length !== 3) throw new UsageError("forge ticket <id> accept [--host <name>]");
        return cmdTicketAccept(ctx, a, { host: laptop.host });
      }
      if (b === "relaunch") {
        if (positionals.length !== 3) throw new UsageError("forge ticket <id> relaunch [--host <name>]   (the instruction on stdin)");
        return cmdTicketRelaunch(ctx, a, { host: laptop.host });
      }
      if (b === "merged") {
        if (positionals.length !== 3) throw new UsageError("forge ticket <id> merged [--host <name>]");
        return cmdTicketMerged(ctx, a, { host: laptop.host });
      }
      if (b !== undefined) throw new UsageError(`forge ticket takes one ticket id: forge ticket <id>\n${usage()}`);
      return cmdTicket(ctx, a, { host: laptop.host, json: args.json, file: laptop.file });
    }
    case "sync": return cmdSync(ctx, positionals.slice(1), { host: laptop.host, json: args.json, watch: laptop.watch });
    case "connection": return cmdConnection(ctx, positionals.slice(1), { host: laptop.host });
    case "hosts": return cmdHosts(ctx, { json: args.json, fingerprint: laptop.fingerprint, name: a });
    case "help": {
      // forge help [all|host|internal] : l'aide courte, toutes les commandes de la machine, ou une autre liste.
      if (a !== undefined && a !== "all" && a !== "host" && a !== "internal") {
        throw new UsageError(`forge help takes all, host or internal: forge help all\n${usage()}`);
      }
      ctx.out(a === undefined ? usage() : help(a));
      return Promise.resolve(0);
    }
    default: throw new UsageError(`unknown command '${cmd}'\n${usage()}`);
  }
}

// The commands on the protocol (docs/reading.md): with --json, every answer is a line of the protocol,
// a wrong command line included.
const ON_PROTOCOL = ["tickets", "agents"];
// The words of the command, without its options: the positionals of the parsed command line.
function onProtocol(words: string[]): boolean {
  const [cmd, sub] = words;
  if (cmd === "ticket") return words[2] !== "prs";
  if (cmd === "briefs") return sub === "show";
  return ON_PROTOCOL.includes(cmd ?? "");
}

async function main(): Promise<number> {
  // The workstation's questions are clack's (plan de la petite CLI, tâche 1).
  const ctx = { ...createContext(), prompt: createClackPrompt() };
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
      force: { type: "boolean" }, "steps-file": { type: "string" }, answer: { type: "string", multiple: true },
      remote: { type: "string" }, host: { type: "string" }, "ssh-persist": { type: "string" },
      json: { type: "boolean" }, quick: { type: "boolean" }, repository: { type: "string" }, base: { type: "string" },
      pid: { type: "string" }, "rss-kib": { type: "string" }, count: { type: "string" }, "limit-kib": { type: "string" }, "peak-kib": { type: "string" }, fresh: { type: "boolean" }, "bypass-permissions": { type: "boolean" }, brief: { type: "string" }, name: { type: "string" },
      spec: { type: "boolean" }, answers: { type: "boolean" }, split: { type: "boolean" }, watch: { type: "boolean" },
      "bounded-pilot": { type: "boolean" }, captures: { type: "boolean" }, "no-captures": { type: "boolean" },
      "approve-spec": { type: "boolean" }, "approve-plan": { type: "boolean" }, launch: { type: "boolean" }, chain: { type: "boolean" }, expect: { type: "string" },
      "ask-again": { type: "boolean" }, reinstall: { type: "boolean" }, fingerprint: { type: "boolean" }, yes: { type: "boolean" }, main: { type: "boolean" },
      agent: { type: "string" },
      by: { type: "string" },
      model: { type: "string" }, effort: { type: "string" }, "small-model": { type: "string" },
      "app-id": { type: "string" }, branch: { type: "string" },
      "params-file": { type: "string" },
      help: { type: "boolean", short: "h" },
      version: { type: "boolean" },
    },
    allowPositionals: true,
  });
  parsedWords(positionals);
  // forge alone (plan de la petite CLI, tâche 5): the loop at a terminal, the short help otherwise; nothing
  // is ever asked without a terminal on stdin.
  if (values.help) {
    ctx.out(usage());
    return 0;
  }
  if (values.version) return () => cmdVersion(ctx, { host: values.host });
  if (positionals.length === 0) {
    if (process.stdin.isTTY) return () => cmdGuide(ctx, { host: values.host });
    ctx.out(usage());
    return 0;
  }
  const cmd = positionals[0];
  // Une commande de l'hôte, tapée ici : une ligne qui dit où elle tourne.
  if ((HOST_COMMANDS as readonly string[]).includes(cmd)) {
    throw new ForgeError(`forge ${cmd} runs on the host (${FROM_HERE[cmd] ?? `nothing does it from here: ssh <host> forge-host ${cmd}`})`);
  }
  // forge cloud created a VM at one provider and started, stopped and rebuilt it. It is gone, and a host it created is
  // an ordinary remote host: said before the options are checked, so that `forge cloud start --host <name>` gets this line.
  if (cmd === "cloud") {
    throw new ForgeError("forge cloud no longer exists: forge does not create, start, stop, rebuild or destroy a VM at a provider. " +
      "A host it created is an ordinary remote host: do these at your provider, and forge install --host <name> updates it.");
  }
  // De même pour les options des commandes du laptop.
  if (values.remote !== undefined && cmd !== "install") {
    throw new ForgeError("--remote only goes with install: forge install --remote <address>");
  }
  if ((values.model !== undefined || values.effort !== undefined || values["small-model"] !== undefined) && cmd !== "agents") {
    throw new ForgeError("--model, --effort and --small-model only go with agents set: forge agents set dev codex --model <name> --effort high");
  }
  if (values.host !== undefined && !["install", "update", "remove", "init", "start", "connect", "add", "agents", "project", "fetch", "ship", "review", "comments", "briefs", "tickets", "ticket", "sync", "team", "pilot", "preview", "call", "connection"].includes(cmd)) {
    throw new ForgeError("--host only goes with forge alone (the loop), install, update, remove, init, project, fetch, preview, ship, comments, briefs, tickets, ticket, sync, team and pilot: forge install --host <name>, " +
      "forge fetch --host <name>, forge ship <ticket> --host <name>");
  }
  if (values["bounded-pilot"] && (cmd !== "pilot" || !process.env.FORGE_PILOT_DEADLINE_MS)) {
    throw new UsageError("--bounded-pilot requires a Pilot action and a deadline from the console");
  }
  if (values.fresh && cmd !== "pilot" && cmd !== "start") throw new ForgeError("--fresh only goes with pilot and start: forge pilot <ticket> --fresh, forge start --fresh");
  if (values["bypass-permissions"] && ((cmd !== "pilot" && cmd !== "start") || !values.fresh)) {
    throw new ForgeError("--bypass-permissions only goes with pilot --fresh and start --fresh: forge start --fresh --bypass-permissions");
  }
  if (values.brief !== undefined && cmd !== "pilot" && cmd !== "briefs") throw new ForgeError("--brief only goes with pilot and briefs push: forge pilot --brief <set>/<path>, forge briefs push --brief <brief>");
  if (values.name !== undefined && cmd !== "briefs") throw new ForgeError("--name only goes with briefs: forge briefs push <folder> --name <set>");
  if (values.expect !== undefined && !(cmd === "briefs" && positionals[1] === "set-columns")) throw new ForgeError("--expect only goes with briefs set-columns");
  if ((values["approve-spec"] || values["approve-plan"] || values.launch || values.chain) && !(cmd === "briefs" && positionals[1] === "push")) {
    throw new ForgeError("--approve-spec, --approve-plan, --launch and --chain only go with briefs push: forge briefs push --approve-spec --approve-plan --launch --chain");
  }
  const checking = cmd === "project" && positionals[1] === "app-check";
  if ((values["app-id"] !== undefined || values.branch !== undefined) && !checking && !(cmd === "project" && positionals[1] === "contributor" && values.branch === undefined)) {
    throw new ForgeError("--app-id and --branch only go with project app-check (--app-id also with project contributor): forge project app-check <owner>/<name> --app-id <number>");
  }
  if (values.by !== undefined && cmd !== "call") throw new ForgeError("--by only goes with call: forge call <verb> --by <name>");
  if (values["params-file"] !== undefined && cmd !== "call") throw new ForgeError("--params-file only goes with call: forge call ticket.read --params-file <file|->");
  if (values.quick && cmd !== "team") throw new ForgeError("--quick only goes with team status: forge team status --quick");
  if ((values.repository !== undefined || values.base !== undefined) && cmd !== "team") {
    throw new ForgeError("--repository and --base only go with team assign (--repository also with team abandon): forge team assign <executor> <sub-task> --repository <name>");
  }
  if (values.json && !["team", "agents", "tickets", "ticket", "briefs", "sync", "project", "init", "hosts", "fetch"].includes(cmd)) {
    throw new ForgeError("--json only goes with team, tickets, ticket, briefs show, sync, project, init, hosts and fetch: forge team status --json, forge tickets --json");
  }
  if (values.yes && !(cmd === "preview" || ((cmd === "pilot" || cmd === "start") && values.fresh) || (cmd === "project" && (positionals[1] === "app-remove" || (positionals[1] === "prepare" && positionals[2] === "remove"))))) throw new ForgeError("--yes only goes with preview (and preview forget), pilot --fresh, start --fresh, project app-remove and project prepare remove: forge preview <ticket> --yes, forge pilot --fresh --yes, forge project app-remove --yes, forge project prepare remove --yes");
  if (values.main && cmd !== "preview") throw new ForgeError("--main only goes with preview: forge preview --main [--yes] [--host <name>]");
  if (values.watch && !["sync", "tickets", "team"].includes(cmd)) throw new ForgeError("--watch only goes with sync, tickets and team status: forge sync --watch 10, forge tickets --watch, forge team status --watch");
  const picked = (["spec", "answers", "split"] as const).filter((k) => values[k] === true);
  if (picked.length > 0 && cmd !== "ticket") throw new ForgeError("--spec, --answers and --split only go with ticket: forge ticket <id> --spec");
  if (picked.length > 1) throw new ForgeError("forge ticket prints one mission file: --spec, --answers or --split");
  if ((values.pid !== undefined || values["rss-kib"] !== undefined || values.count !== undefined || values["limit-kib"] !== undefined || values["peak-kib"] !== undefined) && cmd !== "notify") {
    throw new ForgeError("--pid, --rss-kib, --count, --limit-kib and --peak-kib only go with notify");
  }
  if (values["steps-file"] !== undefined && cmd !== "install" && cmd !== "update") {
    throw new ForgeError("--steps-file only goes with install and update: forge update --host <name> --steps-file /path/steps.log");
  }
  if (values.answer !== undefined && cmd !== "update") {
    throw new ForgeError("--answer only goes with update: forge update --host <name> --answer go-back-or-diverge");
  }
  for (const a of values.answer ?? []) {
    if (!isUpdateAnswer(a)) throw new ForgeError(`--answer takes one of ${UPDATE_ANSWERS.join(", ")}, not ${a.slice(0, 60)}`);
  }
  if (values["ask-again"] && cmd !== "install") throw new ForgeError("--ask-again only goes with install: forge install --ask-again");
  if (values.agent !== undefined && cmd !== "init") throw new ForgeError("--agent only goes with init: forge init --agent <claude|codex|opencode>");
  if (values["ssh-persist"] !== undefined && cmd !== "install") {
    throw new ForgeError("--ssh-persist only goes with install: forge install --ssh-persist 2h");
  }
  if (values.reinstall && cmd !== "install") throw new ForgeError("--reinstall only goes with install: forge install --remote <address> --reinstall");
  if (values.fingerprint && cmd !== "hosts") throw new ForgeError("--fingerprint only goes with hosts: forge hosts --fingerprint <name>");
  const laptop = {
    reinstall: values.reinstall === true, fingerprint: values.fingerprint === true,
    stepsFile: values["steps-file"], answers: values.answer,
    remote: values.remote, host: values.host, sshPersist: values["ssh-persist"], fresh: values.fresh === true, bypassPermissions: values["bypass-permissions"] === true, brief: values.brief, name: values.name, file: picked[0],
    watch: values.watch === true, askAgain: values["ask-again"] === true, yes: values.yes === true, agent: values.agent, main: values.main === true,
    by: values.by, paramsFile: values["params-file"],
    approveSpec: values["approve-spec"] === true, approvePlan: values["approve-plan"] === true, launch: values.launch === true, chain: values.chain === true, expect: values.expect,
  };
  return () => dispatch(ctx, positionals, values.force === true, laptop,
    { json: values.json, quick: values.quick, repository: values.repository, base: values.base, model: values.model, effort: values.effort, smallModel: values["small-model"], appId: values["app-id"], branch: values.branch, captures: values.captures, noCaptures: values["no-captures"] },
    { pid: values.pid, rssKib: values["rss-kib"], count: values.count, limitKib: values["limit-kib"], peakKib: values["peak-kib"] });
}

await exitWhenWritten(await main());
