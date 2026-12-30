// forge team converge | status | sync | assign | release | pause | resume | for-repo |
// task-base | upload-pack | ticket | shipped | merged | peer-comments, du côté de l'hôte : un projet (forge à tickets),
// c'est-à-dire un container de contrôle, N exécuteurs, et par dépôt un miroir
// d'origine et un miroir des agents. Les missions viennent de l'orchestrateur
// du contrôle, par l'API ; `assign` et `release` sont la main de l'humain sur un
// exécuteur, sans l'orchestrateur.
//
// Ce fichier tient l'aiguillage sur les verbes et les vérifications communes à plusieurs d'entre eux ;
// chaque verbe est dans son fichier.
import { previewCommand } from "./preview.ts";
import type { Context } from "../../../../shared/src/system/context.ts";
import { ForgeError, readStdin } from "../../../../shared/src/system/context.ts";
import { loadConfig } from "../../services/config/config.ts";
import { configPath } from "../../services/config/paths.ts";
import { TEAM_USAGE, type TeamOptions } from "../../services/project/project.ts";
import { converge } from "./converge.ts";
import { status } from "./status.ts";
import { assignCommand } from "./assign.ts";
import { releaseCommand } from "./release.ts";
import { pauseCommand } from "./pause.ts";
import { resumeCommand } from "./resume.ts";
import { removeCommand } from "./remove.ts";
import { sync } from "./sync.ts";
import { forRepo } from "./for-repo.ts";
import { taskBase } from "./task-base.ts";
import { uploadPack } from "./upload-pack.ts";
import { ticketCommand } from "./ticket.ts";
import { repositories } from "./repositories.ts";
import { studioSyncCommand } from "./studio-sync.ts";
import { prClosedCommand } from "./pr-closed.ts";
import { prStatesCommand } from "./pr-states.ts";
import { peerCommentsCommand } from "./peer-comments.ts";
import { briefsPush, briefsReceiveRefused, stdinBytes } from "./briefs-push.ts";
import { briefsVersions } from "./briefs-versions.ts";
import { briefsSend } from "./briefs-send.ts";
import { briefsSent } from "./briefs-sent.ts";
import { briefsChangedCommand } from "./briefs-changed.ts";
import { briefsRemoveCommand } from "./briefs-remove.ts";
import { applyCommand } from "./apply.ts";
import { projectReadCommand } from "./project-read.ts";
import { projectWriteCommand } from "./project-write.ts";
import { projectWaitsCommand } from "./project-waits.ts";
import { studioWriteCommand } from "./studio-write.ts";
import { relayKeyCommand } from "./relay-key.ts";
import { contributorCommand } from "./contributor.ts";
import { relayReadyCommand } from "./relay-ready.ts";
import { repoCheckCommand } from "./repo-check.ts";
import { shippedCommand } from "./shipped.ts";
import { shippedTipsCommand } from "./shipped-tips.ts";
import { updateLockCommand } from "./update-lock.ts";
import { acceptTicketCommand, chainTicketCommand, mergeTicketCommand, pauseTicketCommand, passTicketCommand, relaunchTicketCommand } from "./merged.ts";
import { briefsListCommand } from "./briefs-list.ts";
import { receiveCommand } from "./receive.ts";
import { prepareReadCommand, prepareRemoveCommand, preparePushCommand } from "./prepare.ts";

const SUBCOMMANDS = [
  "converge", "status", "sync", "assign", "release", "pause", "resume", "remove", "for-repo", "task-base", "upload-pack", "ticket", "shipped", "shipped-tips", "merge-ticket", "chain-ticket", "pass-ticket", "pause-ticket", "resume-ticket", "relaunch-ticket", "accept-ticket", "peer-comments", "pr-states", "pr-closed",
  "briefs-receive", "briefs-push", "briefs-versions", "briefs-send", "briefs-sent", "briefs-list", "briefs-changed", "briefs-remove", "repositories",
  "project-read", "project-write", "project-waits", "prepare-push", "prepare-read", "prepare-remove", "apply", "repo-check", "studio-write", "studio-sync", "preview", "receive", "relay-key", "relay-ready", "contributor", "update-lock",
];

export async function cmdTeam(ctx: Context, args: string[], opts: TeamOptions = {}): Promise<number> {
  const [sub, a, b] = args;
  if (!SUBCOMMANDS.includes(sub ?? "")) throw new ForgeError(TEAM_USAGE);
  if (opts.json && sub !== "status") throw new ForgeError(`--json only goes with status: forge team status --json\n${TEAM_USAGE}`);
  if (opts.quick && sub !== "status") throw new ForgeError(`--quick only goes with status: forge team status --quick\n${TEAM_USAGE}`);
  if ((opts.repository !== undefined || opts.base !== undefined) && sub !== "assign") {
    throw new ForgeError(`--repository and --base only go with assign\n${TEAM_USAGE}`);
  }
  if (opts.ports !== undefined && sub !== "preview") {
    throw new ForgeError(`--ports only goes with preview run: forge team preview run T-24 --ports 3000=49213\n${TEAM_USAGE}`);
  }
  if (opts.force && sub !== "remove") throw new ForgeError(`--force only goes with remove: forge team remove <executor> --force\n${TEAM_USAGE}`);
  // forge project : avec ou sans projet, une ligne JSON.
  if (sub === "project-read") return projectReadCommand(ctx, opts);
  if (sub === "project-write") return projectWriteCommand(ctx, opts);
  if (sub === "project-waits") return projectWaitsCommand(ctx, opts);
  // forge connect studio : le jeton arrive sur stdin, jamais en argument.
  if (sub === "studio-write") return studioWriteCommand(ctx, opts);
  // forge project (mode contributeur) : la clé de l'App arrive sur stdin, jamais en argument.
  if (sub === "relay-key") return relayKeyCommand(ctx, args.slice(1), opts);
  if (sub === "relay-ready") return relayReadyCommand(ctx, args.slice(1), opts);
  if (sub === "contributor") return contributorCommand(ctx, args.slice(1), opts);
  // Le verrou d'une mise à jour ou d'une installation (T-241.2) : sans projet, une ligne JSON.
  if (sub === "update-lock") return updateLockCommand(ctx, args.slice(1), opts);
  // Plusieurs dépôts en un appel : une seule connexion transmise (relecture de la #234).
  if (sub === "repo-check") return repoCheckCommand(ctx, args.slice(1));
  const cfg = loadConfig(configPath());
  // Lu par une machine (forge fetch) : sans projet, pas de message sur stdout.
  if (cfg.project === null) {
    if (sub === "for-repo") return 1;
    throw new ForgeError(`no project in ${configPath()}: declare "project" there first (see docs/project.md).`);
  }
  const p = cfg.project;
  switch (sub) {
    case "converge": return converge(ctx, p, cfg, a, opts);
    case "apply": return applyCommand(ctx, p, cfg, args.slice(1));
    case "prepare-push": return preparePushCommand(ctx, cfg, p, opts);
    case "prepare-read": return prepareReadCommand(ctx, p, a);
    case "prepare-remove": return prepareRemoveCommand(ctx, cfg, p, opts);
    case "preview": return previewCommand(ctx, cfg, a, b, opts);
    case "status": return status(ctx, p, opts.json === true, opts.quick === true);
    case "sync": return sync(ctx, p, a);
    case "assign": return assignCommand(ctx, cfg, p, a, b, opts);
    case "release": return releaseCommand(ctx, p, a);
    case "pause": return pauseCommand(ctx, cfg, p, a);
    case "resume": return resumeCommand(ctx, cfg, p, a);
    case "remove": return removeCommand(ctx, p, a, opts.force === true);
    case "for-repo": return forRepo(ctx, p, a);
    case "task-base": return taskBase(ctx, p, a);
    case "ticket": return ticketCommand(ctx, p, a);
    case "shipped": return shippedCommand(ctx, a, opts);
    case "shipped-tips": return shippedTipsCommand(ctx, opts);
    case "merge-ticket": return mergeTicketCommand(ctx, a, b, args[3]);
    case "chain-ticket": return chainTicketCommand(ctx, a, b, args[3]);
    case "pass-ticket": return passTicketCommand(ctx, a, b, args[3]);
    case "pause-ticket": return pauseTicketCommand(ctx, a, true);
    case "resume-ticket": return pauseTicketCommand(ctx, a, false);
    case "accept-ticket": return acceptTicketCommand(ctx, a, b, args[3]);
    case "relaunch-ticket": return relaunchTicketCommand(ctx, a, opts.stdin ?? readStdin);
    case "pr-states": return prStatesCommand(ctx, a, opts.stdin ?? readStdin);
    case "pr-closed": return prClosedCommand(ctx, a, opts.stdin ?? readStdin);
    case "studio-sync": return studioSyncCommand(ctx, p);
    case "peer-comments": return peerCommentsCommand(ctx, a, opts.stdin ?? readStdin);
    case "briefs-receive": return briefsReceiveRefused();
    case "briefs-push": return briefsPush(ctx, p, a, b, args.slice(3), opts.stdinBytes ?? stdinBytes);
    case "briefs-versions": return briefsVersions(ctx, p, a);
    case "briefs-send": return briefsSend(p, a, b, opts.stdoutBytes ?? ((b) => process.stdout.write(b)));
    case "briefs-sent": return briefsSent(p, a, opts.stdin ?? readStdin);
    case "briefs-list": return briefsListCommand(ctx, p);
    case "briefs-changed": return briefsChangedCommand(ctx, p, a);
    case "briefs-remove": return briefsRemoveCommand(ctx, p, a);
    case "repositories": return repositories(ctx, p);
    case "receive": return receiveCommand(ctx, p, args.slice(1), opts);
    default: return uploadPack(ctx, p, a);
  }
}
