// Point d'entrée : argv vers une commande, et une seule place où les erreurs
// deviennent un message et un code de sortie.
import { parseArgs } from "node:util";
import type { Context } from "./lib/context.ts";
import { createContext, ForgeError } from "./lib/context.ts";
import { cmdSetup } from "./lib/commands/setup.ts";
import { cmdStop } from "./lib/commands/stop.ts";
import { cmdDelete } from "./lib/commands/delete.ts";
import { cmdList } from "./lib/commands/list.ts";
import { cmdEgress } from "./lib/commands/egress.ts";
import { cmdImage } from "./lib/commands/image.ts";
import { cmdUploadPack } from "./lib/commands/upload-pack.ts";
import { cmdCompletion } from "./lib/commands/completion.ts";
import { cmdCloud } from "./lib/commands/cloud.ts";
import { cmdInstall } from "./lib/commands/install.ts";
import { cmdUpdate } from "./lib/commands/update.ts";
import { cmdRemove } from "./lib/commands/remove.ts";
import { cmdDestroy } from "./lib/commands/destroy.ts";
import { isTicketId } from "./lib/tickets/model.ts";
import { cmdFetch } from "./lib/commands/fetch.ts";
import { cmdComments } from "./lib/commands/comments.ts";
import { cmdBriefs } from "./lib/commands/briefs.ts";
import { cmdCancel } from "./lib/commands/cancel.ts";
import { cmdTicket, cmdTickets } from "./lib/commands/tickets.ts";
import { cmdSync } from "./lib/commands/sync.ts";
import { cmdRetry } from "./lib/commands/retry.ts";
import { cmdAnswer } from "./lib/commands/answer.ts";
import { cmdShip } from "./lib/commands/ship.ts";
import { cmdRelay } from "./lib/commands/relay.ts";
import { cmdApi } from "./lib/commands/api.ts";
import { cmdNotify } from "./lib/commands/notify.ts";
import { cmdTeam } from "./lib/commands/team.ts";
import { cmdTeamLaptop } from "./lib/commands/team-laptop.ts";
import { cmdHcVia } from "./lib/commands/hc-via.ts";
import { cmdPilot, cmdPilotLaptop } from "./lib/commands/pilot.ts";
import { cmdHcExec } from "./lib/commands/hc-exec.ts";
import { currentSide, requireSide } from "./lib/side.ts";
import { HostUnreachable } from "./lib/laptop/remote.ts";

const USAGE = `Usage: forge <command> [args]

On the forge host:
  setup                             Create or update forge's Incus project, bridge, ACLs and profiles,
                                    the egress proxy (forge-proxy) and its allowlist
  stop [<owner/repo>] [--force]     Stop a container (blocked on dirty/unpushed WIP unless --force)
  delete [<owner/repo>] [--force]   Delete a container (blocked on dirty/unpushed WIP unless --force; --force also skips
                                    the "no forge metadata" confirmation)
  list                              Show all containers: repo, mode, egress, state, build
  egress [<owner/repo>] [strict|open]
                                    Show or switch a stopped container's egress
  egress log [<owner/repo>]         Show the proxy's recent requests (old lines may name the
                                    wrong container: addresses are reused)
  upload-pack <container> [<path>]  Serve a container's repository to git fetch (see docs/tickets.md, "Get the work back")
  team converge                     Create or update the project's containers (the control container and its
                                    orchestrator, the executors and their clones), the repositories' mirrors
  team status [--json]              Each container: its mission, its session, the orchestrator's state
  team assign <executor> <sub-task> [--repository <name>] [--base <ref>]
                                    The human's hand: give an executor a sub-task, the instruction read from stdin
                                    (a fresh session), without the orchestrator
  team release <executor>           Free an executor (its branch and clone stay)
  team sync <repository>            Refresh a repository's origin mirror (needs the forwarded SSH agent)
  relay publish [<task>]            On the contributor's dev VM: publish agent/<task> through the relay
  relay pr <task> --title <text> --body-file <file|->
                                    Open the task's pull request (the body from a file, or stdin with -)
  relay comment <pr> --body-file <file|->
  relay reply <pr> <comment-id> --body-file <file|->
                                    Comment on a pull request, or reply to one of its comments
  relay read <number>               Read an issue or pull request thread (trusted accounts only)
  relay ci <pr> [<job-id>]          List a pull request's CI runs, or print one job's log
  notify <container> memory-kill --pid <n> --rss-kib <n>
                                    Tell an executor's session that the memory watchdog killed one of its
                                    processes (the watchdog runs it; the agents have no such verb)
  api serve                         Answer the project containers' requests (the forge-api user service runs it)
  image build                       Build the agent-base image (Ansible, through Incus)
  image commit                      Print the commit agent-base was built from (nothing if no image)
  completion bash                   Print a bash completion function (eval it in ~/.bashrc)
  completion repos                  List managed owner/repo, one per line (machine-readable)

On your laptop:
  install [--remote <address>] [--host <name>] [--ssh-persist <duration>] [--ask-again]
                                    Install or update a forge host: the local Lima VM by default, a new
                                    remote VM with --remote, an installed host with --host; the shared
                                    SSH connection lasts 8h after its last use, or --ssh-persist (30m, 2d);
                                    --ask-again asks the questions answered no before
  update [--host <name>]            Deploy this checkout's forge on an installed host, run forge setup, then
                                    what team up does (forge install also updates the system)
  remove [--host <name>] [--force]  Uninstall a machine from this computer (asks first; refused while work was
                                    not fetched): a local VM is deleted, a remote one is left as it is
  destroy [--force]                 Uninstall forge from this computer: each machine as remove does, then what
                                    forge put here (asks first); the tools and this checkout stay
  cloud create [--host <name>]      Create the dev VM and its relay on AWS and install them (or resume
                                    that install)
  cloud start|stop|rebuild [--host <name>]
                                    Start the VMs and open herdr, stop them (disks kept), or replace
                                    the dev VM with a new one (its disk is lost)
  cloud rebuild-relay [--host <name>]
                                    Replace the relay with a new one: a new bot token, push key and
                                    signing key
  fetch [<ticket>] [--host <name>]  Fetch the agents' branches into this clone and list the sub-tasks (with a ticket, its stack)
  team up [--host <name>]           Converge the project on the host, then add each container as a Herdr App machine
                                    (team assign, release, status and sync also work from here, over SSH)
  team summary --json               Every installed host's executors, as one line of JSON (read by the Herdr App bar)
  pilot <ticket> [--fresh] [--host <name>]   Open a ticket with the Pilot: refresh the mirrors, then tell the Pilot (--fresh: in a new session)
  ship <ticket> [--host <name>]     Re-sign a ticket's stack, push its branches bottom first, one PR per
                                    sub-task linked as a stack (gh-stack, optional), the ticket in pr-review
  comments <ticket> [--host <name>] Hand the members' new comments on its PRs to the Pilot; all merged: done
  tickets [<status>…] [--json] [--host <name>]
                                    The tickets under way, and what waits for you
  ticket <id> [--json] [--spec|--answers|--split] [--host <name>]
                                    One ticket whole: briefs, sub-tasks, requests, comments
  retry <ticket> [--host <name>]    The orchestrator tries a stuck ticket again at its next turn (forge tickets says why it is stuck)
  sync [--watch [<minutes>]] [--json] [--host <name>]
                                    Refresh the host's mirrors (those without a deploy key, through
                                    your SSH agent) and tell it which pull requests are merged; --watch
                                    repeats it every 5 minutes (or <minutes>, 1 to 60)
  answer <ticket> <n> [--host <name>]
                                    Answer a request (the answer on stdin, or typed at the terminal)
  cancel <ticket> [--host <name>]   Cancel a ticket (asks first): its executor is released, its branches stay
  briefs [--host <name>]            The brief sets on the host
  briefs show <set>[/<path>] [--json] [--host <name>]
                                    A set's files, or one text file
  briefs push <folder> [--name <set>] [--host <name>]
                                    Deposit a folder as a brief set (without .git nor what .gitignore ignores)
  briefs pull <folder> [--name <set>] [--host <name>]
                                    Bring back the briefs the Pilot wrote, never over a file you changed

A bracketed argument is asked for when you leave it out, as a numbered menu.
With no terminal on stdin (scripts, CI) nothing is asked and the command
exits with this usage instead.`;

type LaptopOptions = {
  remote?: string; host?: string; sshPersist?: string; askAgain?: boolean; fresh?: boolean; name?: string; file?: "spec" | "answers" | "split"; watch?: boolean;
};
type RelayArgs = { title?: string; bodyFile?: string; json?: boolean; quick?: boolean; repository?: string; base?: string };
type NoticeArgs = { pid?: string; rssKib?: string };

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
    case "notify": return cmdNotify(ctx, a, b, notice);
    case "hc-via": return cmdHcVia(ctx, a, b, positionals[3]);
    case "hc-exec": return cmdHcExec(ctx, a, b);
    case "pilot": return currentSide() === "laptop"
      ? cmdPilotLaptop(ctx, positionals.slice(1), { host: laptop.host, fresh: laptop.fresh })
      : cmdPilot(ctx, positionals.slice(1), { fresh: laptop.fresh });
    case "image": return cmdImage(ctx, a, b);
    case "completion": return cmdCompletion(ctx, a);
    case "install": return cmdInstall(ctx, laptop);
    case "update": return cmdUpdate(ctx, { host: laptop.host });
    case "remove": return cmdRemove(ctx, { host: laptop.host, force });
    case "destroy": return cmdDestroy(ctx, { force });
    case "cloud": return cmdCloud(ctx, a, { host: laptop.host });
    case "fetch": {
      // Without an argument, every branch; with one, a ticket's stack.
      if (a !== undefined && !isTicketId(a)) throw new ForgeError(`forge fetch takes a ticket id, such as T-3: forge fetch [<ticket>]\n${USAGE}`);
      return cmdFetch(ctx, { host: laptop.host, ...(a === undefined ? {} : { ticket: a }) });
    }
    case "ship": return cmdShip(ctx, a, { host: laptop.host });
    case "comments": return cmdComments(ctx, a, { host: laptop.host });
    case "briefs": return cmdBriefs(ctx, positionals.slice(1), { host: laptop.host, name: laptop.name, json: relay.json });
    case "tickets": return cmdTickets(ctx, positionals.slice(1), { host: laptop.host, json: relay.json });
    case "ticket": return cmdTicket(ctx, a, { host: laptop.host, json: relay.json, file: laptop.file });
    case "answer": return cmdAnswer(ctx, a, b, { host: laptop.host });
    case "retry": return cmdRetry(ctx, a, { host: laptop.host });
    case "sync": return cmdSync(ctx, positionals.slice(1), { host: laptop.host, json: relay.json, watch: laptop.watch });
    case "cancel": return cmdCancel(ctx, a, { host: laptop.host });
    default: throw new ForgeError(`unknown command '${cmd}'\n${USAGE}`);
  }
}

async function main(): Promise<number> {
  const ctx = createContext();
  try {
    const { values, positionals } = parseArgs({
      args: process.argv.slice(2),
      options: {
        force: { type: "boolean" },
        remote: { type: "string" }, host: { type: "string" }, "ssh-persist": { type: "string" },
        title: { type: "string" }, "body-file": { type: "string" },
        json: { type: "boolean" }, quick: { type: "boolean" }, repository: { type: "string" }, base: { type: "string" },
        pid: { type: "string" }, "rss-kib": { type: "string" }, fresh: { type: "boolean" }, name: { type: "string" },
        spec: { type: "boolean" }, answers: { type: "boolean" }, split: { type: "boolean" }, watch: { type: "boolean" },
        "ask-again": { type: "boolean" },
        help: { type: "boolean", short: "h" },
      },
      allowPositionals: true,
    });
    if (values.help || positionals.length === 0) {
      ctx.out(USAGE);
      return 0;
    }
    const cmd = positionals[0];
    // Chaque commande a son côté : la mauvaise machine reçoit une ligne qui dit où aller.
    requireSide(cmd, currentSide());
    // De même pour les options des commandes du laptop.
    if (values.remote !== undefined && cmd !== "install") {
      throw new ForgeError("--remote only goes with install: forge install --remote <address>");
    }
    if (values.host !== undefined && !["install", "update", "remove", "fetch", "ship", "comments", "briefs", "cancel", "tickets", "ticket", "answer", "sync", "retry", "cloud", "team", "pilot"].includes(cmd)) {
      throw new ForgeError("--host only goes with install, update, remove, fetch, ship, comments, briefs, cancel, tickets, ticket, answer, sync, retry, cloud, team and pilot: forge install --host <name>, " +
        "forge fetch --host <name>, forge ship <ticket> --host <name>, forge cloud start --host <name>");
    }
    if (values.fresh && cmd !== "pilot") throw new ForgeError("--fresh only goes with pilot: forge pilot <ticket> --fresh");
    if (values.name !== undefined && cmd !== "briefs") throw new ForgeError("--name only goes with briefs: forge briefs push <folder> --name <set>");
    if ((values.title !== undefined || values["body-file"] !== undefined) && cmd !== "relay") {
      throw new ForgeError("--title and --body-file only go with relay: forge relay pr <task> --title <text> --body-file <file>");
    }
    if (values.quick && cmd !== "team") throw new ForgeError("--quick only goes with team status: forge team status --quick");
    if ((values.repository !== undefined || values.base !== undefined) && cmd !== "team") {
      throw new ForgeError("--repository and --base only go with team assign: forge team assign <executor> <sub-task> --repository <name>");
    }
    if (values.json && !["team", "tickets", "ticket", "briefs", "sync"].includes(cmd)) {
      throw new ForgeError("--json only goes with team, tickets, ticket, briefs show and sync: forge team status --json, forge tickets --json");
    }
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
      remote: values.remote, host: values.host, sshPersist: values["ssh-persist"], fresh: values.fresh === true, name: values.name, file: picked[0],
      watch: values.watch === true, askAgain: values["ask-again"] === true,
    };
    return await dispatch(ctx, positionals, values.force === true, laptop,
      { title: values.title, bodyFile: values["body-file"], json: values.json, quick: values.quick, repository: values.repository, base: values.base },
      { pid: values.pid, rssKib: values["rss-kib"] });
  } catch (e) {
    // Le préfixe "Error: " est ajouté ici, une seule fois : une ForgeError ne
    // porte que son message.
    ctx.err(`Error: ${e instanceof Error ? e.message : String(e)}`);
    // Un hôte qui ne répond pas : 2, comme forge tickets.
    return e instanceof HostUnreachable ? 2 : 1;
  }
}

process.exit(await main());
