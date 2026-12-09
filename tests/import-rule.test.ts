// La règle des imports (design des sous-projets, docs/superpowers/specs/2026-12-08-sub-projects-design.md, §3 règle 6) :
// un projet n'importe que lui-même et `shared/`, `shared/` n'importe que `node:*`, lui-même et zod (sous
// `workstation-api/` seulement). Avant le déplacement (étape 4 du plan), la table FUTURE donne à chaque
// fichier d'aujourd'hui son chemin futur, d'où son projet. Elle succède à orchestrator-imports.test.ts,
// dont la règle est la (d).
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";

const ROOT = resolve(import.meta.dirname, "..");

// Le chemin futur de chaque fichier TypeScript d'aujourd'hui (la carte, annexe A du plan). Un chemin qui
// finit par « / » est un fichier que l'étape 2 coupe en un fichier par sous-commande dans ce dossier ;
// null, un fichier qui disparaît (side.ts, à l'étape 3).
const FUTURE: Record<string, string | null> = {
  "ansible/roles/forge_memory_watchdog/files/memory-watchdog.ts": "host/ansible/roles/forge_memory_watchdog/files/memory-watchdog.ts",
  "cli/forge-relay.ts": "contributor/src/forge-relay.ts",
  "cli/forge.ts": "workstation/src/forge.ts",
  "cli/lib/agent-files.ts": "host/src/services/project/agent-files.ts",
  "cli/lib/agent-settings.ts": "host/src/services/project/agents.ts",
  "cli/lib/agent.ts": "shared/src/config/agent.ts",
  "cli/lib/allowlist.ts": "host/src/services/egress/allowlist.ts",
  "cli/lib/api/access.ts": "host/src/container-api/access.ts",
  "cli/lib/api/journal.ts": "host/src/container-api/journal.ts",
  "cli/lib/api/mission-lock.ts": "host/src/container-api/mission-lock.ts",
  "cli/lib/api/missions.ts": "host/src/container-api/missions.ts",
  "cli/lib/api/protocol.ts": "host/src/container-api/limits.ts",
  "cli/lib/api/refresh.ts": "host/src/container-api/refresh.ts",
  "cli/lib/api/server.ts": "host/src/container-api/server.ts",
  "cli/lib/branch-records.ts": "host/src/services/git/branch-records.ts",
  "cli/lib/briefs-archive.ts": "shared/src/workstation-api/briefs-archive.ts",
  "cli/lib/briefs-changes.ts": "host/src/services/briefs/changes.ts",
  "cli/lib/briefs-host.ts": "host/src/services/briefs/write.ts",
  "cli/lib/briefs-transfer.ts": "host/src/services/briefs/receive.ts",
  "cli/lib/briefs.ts": "host/src/services/briefs/store.ts",
  "cli/lib/commands/add.ts": "workstation/src/commands/project/add.ts",
  "cli/lib/commands/agents.ts": "workstation/src/commands/project/agents.ts",
  "cli/lib/commands/answer.ts": "workstation/src/commands/ticket/workflow/answer.ts",
  "cli/lib/commands/api.ts": "host/src/commands/internal/api-serve.ts",
  "cli/lib/commands/briefs/index.ts": "workstation/src/commands/briefs/index.ts",
  "cli/lib/commands/briefs/list.ts": "workstation/src/commands/briefs/list.ts",
  "cli/lib/commands/briefs/pull.ts": "workstation/src/commands/briefs/pull.ts",
  "cli/lib/commands/briefs/push.ts": "workstation/src/commands/briefs/push.ts",
  "cli/lib/commands/briefs/show.ts": "workstation/src/commands/briefs/show.ts",
  "cli/lib/commands/call.ts": "workstation/src/commands/call.ts",
  "cli/lib/commands/cancel.ts": "workstation/src/commands/ticket/workflow/cancel.ts",
  "cli/lib/commands/cloud.ts": "workstation/src/commands/machine/cloud.ts",
  "cli/lib/commands/comments.ts": "workstation/src/commands/git/comments.ts",
  "cli/lib/commands/completion.ts": "host/src/commands/completion.ts",
  "cli/lib/commands/connect.ts": "workstation/src/commands/project/connect-studio.ts",
  "cli/lib/commands/delete.ts": "host/src/commands/runtime/delete.ts",
  "cli/lib/commands/destroy.ts": "workstation/src/commands/machine/destroy.ts",
  "cli/lib/commands/egress-log.ts": "host/src/commands/runtime/egress-log.ts",
  "cli/lib/commands/egress.ts": "host/src/commands/runtime/egress.ts",
  "cli/lib/commands/fetch.ts": "workstation/src/commands/git/fetch.ts",
  "cli/lib/commands/hc-exec.ts": "host/src/commands/internal/hc-exec.ts",
  "cli/lib/commands/hc-via.ts": "workstation/src/commands/team/hc-via.ts",
  "cli/lib/commands/hosts.ts": "workstation/src/commands/machine/hosts.ts",
  "cli/lib/commands/image-build.ts": "host/src/commands/runtime/image-build.ts",
  "cli/lib/commands/image-commit.ts": "host/src/commands/runtime/image-commit.ts",
  "cli/lib/commands/init.ts": "workstation/src/commands/machine/init.ts",
  "cli/lib/commands/install.ts": "workstation/src/commands/machine/install.ts",
  "cli/lib/commands/list.ts": "host/src/commands/runtime/list.ts",
  "cli/lib/commands/notify.ts": "host/src/commands/internal/notify.ts",
  "cli/lib/commands/pilot-host.ts": "host/src/commands/pilot.ts",
  "cli/lib/commands/pilot-messages.ts": "workstation/src/commands/pilot/messages.ts",
  "cli/lib/commands/pilot.ts": "workstation/src/commands/pilot/open.ts",
  "cli/lib/commands/pilot/send.ts": "workstation/src/commands/pilot/send.ts",
  "cli/lib/commands/preview.ts": "workstation/src/commands/git/preview.ts",
  "cli/lib/commands/project.ts": "workstation/src/commands/project/project.ts",
  "cli/lib/commands/provision.ts": "host/src/services/project/provision-parts.ts",
  "cli/lib/commands/relay.ts": "contributor/src/commands/relay.ts",
  "cli/lib/commands/remove.ts": "workstation/src/commands/machine/remove.ts",
  "cli/lib/commands/resolve.ts": "host/src/commands/runtime/resolve.ts",
  "cli/lib/commands/retry.ts": "workstation/src/commands/ticket/workflow/retry.ts",
  "cli/lib/commands/setup.ts": "host/src/commands/runtime/setup.ts",
  "cli/lib/commands/ship.ts": "workstation/src/commands/git/ship.ts",
  "cli/lib/commands/start.ts": "workstation/src/commands/machine/start.ts",
  "cli/lib/commands/stop.ts": "host/src/commands/runtime/stop.ts",
  "cli/lib/commands/sync.ts": "workstation/src/commands/git/sync.ts",
  "cli/lib/commands/team-laptop/assign.ts": "workstation/src/commands/team/assign.ts",
  "cli/lib/commands/team-laptop/index.ts": "workstation/src/commands/team/index.ts",
  "cli/lib/commands/team-laptop/release.ts": "workstation/src/commands/team/release.ts",
  "cli/lib/commands/team-laptop/status.ts": "workstation/src/commands/team/status.ts",
  "cli/lib/commands/team-laptop/summary.ts": "workstation/src/commands/team/summary.ts",
  "cli/lib/commands/team-laptop/sync.ts": "workstation/src/commands/team/sync.ts",
  "cli/lib/commands/team-laptop/up.ts": "workstation/src/commands/team/up.ts",
  "cli/lib/commands/team/assign.ts": "host/src/commands/team/assign.ts",
  "cli/lib/commands/team/briefs-changed.ts": "host/src/commands/team/briefs-changed.ts",
  "cli/lib/commands/team/briefs-list.ts": "host/src/commands/team/briefs-list.ts",
  "cli/lib/commands/team/briefs-receive.ts": "host/src/commands/team/briefs-receive.ts",
  "cli/lib/commands/team/briefs-send.ts": "host/src/commands/team/briefs-send.ts",
  "cli/lib/commands/team/briefs-sent.ts": "host/src/commands/team/briefs-sent.ts",
  "cli/lib/commands/team/converge.ts": "host/src/commands/team/converge.ts",
  "cli/lib/commands/team/for-repo.ts": "host/src/commands/team/for-repo.ts",
  "cli/lib/commands/team/index.ts": "host/src/commands/team/index.ts",
  "cli/lib/commands/team/merged.ts": "host/src/commands/team/merged.ts",
  "cli/lib/commands/team/peer-comments.ts": "host/src/commands/team/peer-comments.ts",
  "cli/lib/commands/team/pr-states.ts": "host/src/commands/team/pr-states.ts",
  "cli/lib/commands/team/project-read.ts": "host/src/commands/team/project-read.ts",
  "cli/lib/commands/team/project-write.ts": "host/src/commands/team/project-write.ts",
  "cli/lib/commands/team/release.ts": "host/src/commands/team/release.ts",
  "cli/lib/commands/team/repo-check.ts": "host/src/commands/team/repo-check.ts",
  "cli/lib/commands/team/repositories.ts": "host/src/commands/team/repositories.ts",
  "cli/lib/commands/team/shipped.ts": "host/src/commands/team/shipped.ts",
  "cli/lib/commands/team/status.ts": "host/src/commands/team/status.ts",
  "cli/lib/commands/team/studio-sync.ts": "host/src/commands/team/studio-sync.ts",
  "cli/lib/commands/team/studio-write.ts": "host/src/commands/team/studio-write.ts",
  "cli/lib/commands/team/sync.ts": "host/src/commands/team/sync.ts",
  "cli/lib/commands/team/task-base.ts": "host/src/commands/team/task-base.ts",
  "cli/lib/commands/team/ticket.ts": "host/src/commands/team/ticket.ts",
  "cli/lib/commands/team/upload-pack.ts": "host/src/commands/team/upload-pack.ts",
  "cli/lib/commands/ticket-prs.ts": "workstation/src/commands/ticket/prs.ts",
  "cli/lib/commands/ticket/list.ts": "workstation/src/commands/ticket/list.ts",
  "cli/lib/commands/ticket/show.ts": "workstation/src/commands/ticket/show.ts",
  "cli/lib/commands/ticket/workflow/approve.ts": "workstation/src/commands/ticket/workflow/approve.ts",
  "cli/lib/commands/ticket/workflow/new.ts": "workstation/src/commands/ticket/workflow/new.ts",
  "cli/lib/commands/ticket/workflow/note.ts": "workstation/src/commands/ticket/workflow/note.ts",
  "cli/lib/commands/ticket/workflow/options.ts": "workstation/src/commands/ticket/workflow/options.ts",
  "cli/lib/commands/ticket/workflow/prepare.ts": "workstation/src/commands/ticket/workflow/prepare.ts",
  "cli/lib/commands/ticket/workflow/request-change.ts": "workstation/src/commands/ticket/workflow/request-change.ts",
  "cli/lib/commands/ticket/workflow/spec-request.ts": "workstation/src/commands/ticket/workflow/spec-request.ts",
  "cli/lib/commands/ticket/workflow/tell.ts": "workstation/src/commands/ticket/workflow/tell.ts",
  "cli/lib/commands/update.ts": "workstation/src/commands/machine/update.ts",
  "cli/lib/commands/upload-pack.ts": "host/src/commands/internal/upload-pack.ts",
  "cli/lib/config-fields.ts": "shared/src/config/config-fields.ts",
  "cli/lib/config.ts": "host/src/services/config/config.ts",
  "cli/lib/containers.ts": "host/src/services/incus/containers.ts",
  "cli/lib/context.ts": "shared/src/system/context.ts",
  "cli/lib/converge.ts": "host/src/services/incus/converge.ts",
  "cli/lib/deploy-key.ts": "host/src/services/project/deploy-key.ts",
  "cli/lib/diagnostic.ts": "workstation/src/ui/diagnostic.ts",
  "cli/lib/dotenv.ts": "host/src/services/project/dotenv.ts",
  "cli/lib/hc-session.ts": "host/src/services/sessions/hc-session.ts",
  "cli/lib/hc.ts": "workstation/src/services/herdr/hc.ts",
  "cli/lib/help.ts": "host/src/services/help.ts",
  "cli/lib/host-paths.ts": "host/src/services/config/host-paths.ts",
  "cli/lib/host.ts": "host/src/services/incus/host-contract.ts",
  "cli/lib/incus.ts": "host/src/services/incus/incus.ts",
  "cli/lib/ipv4.ts": "shared/src/system/ipv4.ts",
  "cli/lib/laptop/answered.ts": "workstation/src/services/host/answered.ts",
  "cli/lib/laptop/briefs-local.ts": "workstation/src/services/briefs/local.ts",
  "cli/lib/laptop/clone.ts": "workstation/src/services/git/clone.ts",
  "cli/lib/laptop/clones.ts": "workstation/src/services/git/clones.ts",
  "cli/lib/laptop/cloud.ts": "workstation/src/services/install/cloud.ts",
  "cli/lib/laptop/completion.ts": "workstation/src/commands/completion.ts",
  "cli/lib/laptop/console.ts": "workstation/src/services/herdr/console.ts",
  "cli/lib/laptop/github-comments.ts": "workstation/src/services/git/github-comments.ts",
  "cli/lib/laptop/herdr-bar.ts": "workstation/src/services/herdr/bar.ts",
  "cli/lib/laptop/host-line.ts": "workstation/src/services/host/host-line.ts",
  "cli/lib/laptop/host-steps.ts": "workstation/src/services/install/host-steps.ts",
  "cli/lib/laptop/inventory.ts": "workstation/src/services/install/inventory.ts",
  "cli/lib/laptop/keys.ts": "workstation/src/services/install/keys.ts",
  "cli/lib/laptop/lima.ts": "workstation/src/services/install/lima.ts",
  "cli/lib/laptop/machines.ts": "workstation/src/services/herdr/machines.ts",
  "cli/lib/laptop/paths.ts": "workstation/src/services/install/paths.ts",
  "cli/lib/laptop/pick-ticket.ts": "workstation/src/ui/pick-ticket.ts",
  "cli/lib/laptop/pilot-deadline.ts": "workstation/src/services/host/pilot-deadline.ts",
  "cli/lib/laptop/pr.ts": "workstation/src/services/git/pr.ts",
  "cli/lib/laptop/prereqs-install.ts": "workstation/src/services/install/prereqs-install.ts",
  "cli/lib/laptop/prereqs.ts": "workstation/src/services/install/prereqs.ts",
  "cli/lib/laptop/preview.ts": "workstation/src/services/git/preview.ts",
  "cli/lib/laptop/reading.ts": "workstation/src/services/host/reading.ts",
  "cli/lib/laptop/remote.ts": "workstation/src/services/host/remote.ts",
  "cli/lib/laptop/replay.ts": "workstation/src/services/git/replay.ts",
  "cli/lib/laptop/rpc-client.ts": "workstation/src/services/host/rpc-client.ts",
  "cli/lib/laptop/ship-plan.ts": "workstation/src/services/git/ship-plan.ts",
  "cli/lib/laptop/ssh-config.ts": "workstation/src/services/install/ssh-config.ts",
  "cli/lib/laptop/state.ts": "workstation/src/services/host/state.ts",
  "cli/lib/laptop/ticket.ts": "workstation/src/services/host/stack.ts",
  "cli/lib/mirror.ts": "host/src/services/git/mirror.ts",
  "cli/lib/objects.ts": "host/src/services/incus/objects.ts",
  "cli/lib/orchestrator/base-messages.ts": "shared/src/ticket/base-messages.ts",
  "cli/lib/orchestrator/brief-change.ts": "containers/control/src/orchestrator/brief-change.ts",
  "cli/lib/orchestrator/channel.ts": "containers/control/src/orchestrator/channel.ts",
  "cli/lib/orchestrator/fixes.ts": "containers/control/src/orchestrator/fixes.ts",
  "cli/lib/orchestrator/host.ts": "containers/control/src/orchestrator/host-client.ts",
  "cli/lib/orchestrator/human-client.ts": "containers/control/src/human-client.ts",
  "cli/lib/orchestrator/instruction.ts": "containers/control/src/orchestrator/instruction.ts",
  "cli/lib/orchestrator/links.ts": "shared/src/ticket/brief-links.ts",
  "cli/lib/orchestrator/merged.ts": "shared/src/ticket/merged.ts",
  "cli/lib/orchestrator/missions.ts": "shared/src/container-api/missions.ts",
  "cli/lib/orchestrator/preparation.ts": "shared/src/ticket/preparation.ts",
  "cli/lib/orchestrator/problems.ts": "containers/control/src/orchestrator/problems.ts",
  "cli/lib/orchestrator/reserved-channel.ts": "shared/src/container-api/reserved-channel.ts",
  "cli/lib/orchestrator/rule.ts": "containers/control/src/orchestrator/rule.ts",
  "cli/lib/orchestrator/studio-briefs.ts": "containers/control/src/studio/briefs.ts",
  "cli/lib/orchestrator/studio-export.ts": "containers/control/src/studio/export.ts",
  "cli/lib/orchestrator/studio-http.ts": "shared/src/studio-http.ts",
  "cli/lib/orchestrator/studio-publish.ts": "containers/control/src/studio/publish.ts",
  "cli/lib/orchestrator/studio-subtasks.ts": "containers/control/src/studio/subtasks.ts",
  "cli/lib/orchestrator/studio.ts": "containers/control/src/studio/bridge.ts",
  "cli/lib/orchestrator/tick.ts": "containers/control/src/orchestrator/tick.ts",
  "cli/lib/orchestrator/verdicts.ts": "shared/src/ticket/verdicts.ts",
  "cli/lib/orchestrator/waiting.ts": "shared/src/ticket/waiting.ts",
  "cli/lib/paths.ts": "host/src/services/config/paths.ts",
  "cli/lib/pilot-checks.ts": "shared/src/workstation-api/pilot-checks.ts",
  "cli/lib/pilot-conversation.ts": "shared/src/workstation-api/pilot-conversation.ts",
  "cli/lib/pilot-deadline.ts": "host/src/services/sessions/pilot-deadline.ts",
  "cli/lib/pilot-diagnostics.ts": "shared/src/workstation-api/pilot-diagnostics.ts",
  "cli/lib/pilot-notice.ts": "host/src/services/sessions/pilot-notice.ts",
  "cli/lib/pilot-reading.ts": "shared/src/workstation-api/pilot-reading.ts",
  "cli/lib/pilot-transcript.ts": "containers/control/src/pilot-transcript.ts",
  "cli/lib/pilot.ts": "host/src/services/sessions/pilot.ts",
  "cli/lib/printable.ts": "shared/src/safe-text/printable.ts",
  "cli/lib/project-config.ts": "shared/src/config/project-config.ts",
  "cli/lib/project-provision.ts": "host/src/services/project/provision.ts",
  "cli/lib/project-write.ts": "host/src/services/project/write.ts",
  "cli/lib/project.ts": "host/src/services/project/project.ts",
  "cli/lib/prompt.ts": "shared/src/system/prompt.ts",
  "cli/lib/protocol/envelope.ts": "shared/src/workstation-api/envelope.ts",
  "cli/lib/protocol/results.ts": "shared/src/workstation-api/results.ts",
  "cli/lib/protocol/verbs.ts": "shared/src/workstation-api/verbs.ts",
  "cli/lib/proxy.ts": "host/src/services/egress/proxy.ts",
  "cli/lib/reference-kit.ts": "host/src/services/project/reference-kit.ts",
  "cli/lib/relay/client.ts": "contributor/src/relay/client.ts",
  "cli/lib/relay/config.ts": "contributor/src/relay/config.ts",
  "cli/lib/relay/github.ts": "contributor/src/relay/github.ts",
  "cli/lib/relay/paths.ts": "contributor/src/relay/paths.ts",
  "cli/lib/relay/policy.ts": "contributor/src/relay/policy.ts",
  "cli/lib/relay/publish.ts": "contributor/src/relay/publish.ts",
  "cli/lib/relay/replay.ts": "contributor/src/relay/replay.ts",
  "cli/lib/relay/scan.ts": "contributor/src/relay/scan.ts",
  "cli/lib/relay/serve.ts": "contributor/src/relay/serve.ts",
  "cli/lib/relay/setup.ts": "contributor/src/relay/setup.ts",
  "cli/lib/relay/state.ts": "contributor/src/relay/state.ts",
  "cli/lib/relay/text.ts": "contributor/src/relay/text.ts",
  "cli/lib/repo-base.ts": "host/src/services/git/repo-base.ts",
  "cli/lib/rpc/actions.ts": "host/src/workstation-api/actions.ts",
  "cli/lib/rpc/agents.ts": "host/src/workstation-api/agents.ts",
  "cli/lib/rpc/control.ts": "host/src/workstation-api/control.ts",
  "cli/lib/rpc/gestures.ts": "host/src/workstation-api/ticket-workflow.ts",
  "cli/lib/rpc/handlers.ts": "host/src/workstation-api/handlers.ts",
  "cli/lib/rpc/pilot.ts": "host/src/workstation-api/pilot.ts",
  "cli/lib/rpc/reads.ts": "host/src/workstation-api/reads.ts",
  "cli/lib/rpc/server.ts": "host/src/workstation-api/server.ts",
  "cli/lib/session.ts": "host/src/services/incus/session.ts",
  "cli/lib/shell.ts": "shared/src/safe-text/shell.ts",
  "cli/lib/side.ts": null,
  "cli/lib/sizing.ts": "workstation/src/services/install/sizing.ts",
  "cli/lib/strict.ts": "host/src/services/egress/strict.ts",
  "cli/lib/studio-write.ts": "host/src/services/project/studio-write.ts",
  "cli/lib/table.ts": "shared/src/system/table.ts",
  "cli/lib/team-memory.ts": "host/src/services/project/team-memory.ts",
  "cli/lib/tickets/connector.ts": "containers/control/src/tickets/connector.ts",
  "cli/lib/tickets/header.ts": "containers/control/src/tickets/header.ts",
  "cli/lib/tickets/markdown-base.ts": "containers/control/src/tickets/markdown-base.ts",
  "cli/lib/tickets/model.ts": "shared/src/ticket/model.ts",
  "cli/lib/tickets/protocol.ts": "containers/control/src/tickets/adapter-protocol.ts",
  "cli/lib/tickets/spawn.ts": "containers/control/src/tickets/spawn.ts",
  "cli/lib/tickets/studio-outbox.ts": "containers/control/src/studio/outbox.ts",
  "cli/lib/tickets/studio-source.ts": "shared/src/ticket/studio-source.ts",
  "cli/lib/validate.ts": "shared/src/safe-text/validate.ts",
  "cli/lib/wip.ts": "host/src/services/incus/wip.ts",
  "cli/lib/worktrees.ts": "host/src/services/incus/worktrees.ts",
  "cli/markdown-adapter.ts": "containers/control/src/markdown-adapter.ts",
  "cli/orchestrator.ts": "containers/control/src/orchestrator.ts",
  "herdr/console/engine/cli.ts": "workstation/console/engine/cli.ts",
  "herdr/console/engine/contract.ts": "workstation/console/engine/contract.ts",
  "herdr/console/engine/deps.ts": "workstation/console/engine/deps.ts",
  "herdr/console/engine/engine.ts": "workstation/console/engine/engine.ts",
  "herdr/console/engine/forge.ts": "workstation/console/engine/forge.ts",
  "herdr/console/engine/from-runtime.ts": "workstation/console/engine/from-runtime.ts",
  "herdr/console/engine/rpc.ts": "workstation/console/engine/rpc.ts",
  "herdr/console/install.ts": "workstation/console/install.ts",
  "herdr/console/screen/bar/main.ts": "workstation/console/screen/bar/main.ts",
  "herdr/console/screen/main.ts": "workstation/console/screen/main.ts",
};

// Les passages pas encore coupés, [importeur, cible] : permis tant qu'ils sont listés. Un passage listé qui
// n'est plus dans le code fait échouer le test : la liste ne fait que raccourcir (vide après l'étape 3).
const PENDING: [string, string][] = [
  ["cli/forge.ts", "cli/lib/commands/api.ts"],
  ["cli/forge.ts", "cli/lib/commands/completion.ts"],
  ["cli/forge.ts", "cli/lib/commands/delete.ts"],
  ["cli/forge.ts", "cli/lib/commands/egress.ts"],
  ["cli/forge.ts", "cli/lib/commands/hc-exec.ts"],
  ["cli/forge.ts", "cli/lib/commands/image-build.ts"],
  ["cli/forge.ts", "cli/lib/commands/list.ts"],
  ["cli/forge.ts", "cli/lib/commands/notify.ts"],
  ["cli/forge.ts", "cli/lib/commands/pilot-host.ts"],
  ["cli/forge.ts", "cli/lib/commands/setup.ts"],
  ["cli/forge.ts", "cli/lib/commands/stop.ts"],
  ["cli/forge.ts", "cli/lib/commands/team/index.ts"],
  ["cli/forge.ts", "cli/lib/commands/upload-pack.ts"],
  ["cli/forge.ts", "cli/lib/help.ts"],
  ["cli/forge.ts", "cli/lib/rpc/server.ts"],
  ["cli/forge.ts", "cli/lib/side.ts"],
  ["cli/lib/help.ts", "cli/lib/side.ts"],
  ["cli/lib/side.ts", "cli/lib/context.ts"],
];

// L'exception de la règle 6 (design §7.4) : le programme de l'hôte garde la commande du relais.
const EXCEPTIONS: [string, string][] = [["cli/forge.ts", "cli/lib/commands/relay.ts"]];

// Ce que l'hôte copie dans le contrôle, sans node_modules : ces fichiers n'importent que node:* et eux-mêmes.
const CONTROL_COPY = ["cli/orchestrator.ts", "cli/lib/orchestrator/", "cli/lib/tickets/"];

// Les dossiers où vivent les fichiers que la table doit couvrir.
const SCANNED = ["cli", "herdr/console", "ansible/roles/forge_memory_watchdog/files"];

function listTs(dir: string): string[] {
  if (!existsSync(join(ROOT, dir))) return [];
  return readdirSync(join(ROOT, dir), { withFileTypes: true }).flatMap((e) => {
    const rel = `${dir}/${e.name}`;
    if (e.isDirectory()) return e.name === "node_modules" ? [] : listTs(rel);
    return e.name.endsWith(".ts") && !e.name.endsWith(".d.ts") ? [rel] : [];
  });
}

// import … from "x", import type … from "x", export … from "x", import("x"), import "x"
const SPECIFIER = /(?:\b(?:import|export)\b[^"';]*?\bfrom\s*|\bimport\s*\(\s*|^\s*import\s*)["']([^"']+)["']/gm;

type Import = { from: string; spec: string; target: string | null };

function importsOf(file: string): Import[] {
  const source = readFileSync(join(ROOT, file), "utf8");
  return [...source.matchAll(SPECIFIER)].map((m) => {
    const spec = m[1]!;
    const target = spec.startsWith(".") ? relative(ROOT, resolve(dirname(join(ROOT, file)), spec)) : null;
    return { from: file, spec, target };
  });
}

export function projectOf(future: string): string {
  const parts = future.split("/");
  return parts[0] === "containers" ? `${parts[0]}/${parts[1]}` : parts[0]!;
}

const files = SCANNED.flatMap(listTs).sort();
const imports = files.flatMap(importsOf);
const key = (a: string, b: string) => `${a} -> ${b}`;
const pending = new Set(PENDING.map(([a, b]) => key(a, b)));
const exceptions = new Set(EXCEPTIONS.map(([a, b]) => key(a, b)));
const future = (f: string): string | null | undefined => FUTURE[f];

test("chaque fichier a son chemin futur, et chaque chemin de la table existe", () => {
  const missing = files.filter((f) => !(f in FUTURE));
  assert.deepEqual(missing, [], "des fichiers sans chemin futur : ajoutez-les à FUTURE");
  const gone = Object.keys(FUTURE).filter((f) => !existsSync(join(ROOT, f)));
  assert.deepEqual(gone, [], "des fichiers de la table n'existent plus : retirez-les de FUTURE");
});

// Les passages d'une frontière future, hors exceptions : ceux que la règle refuse.
function crossings(): string[] {
  const out: string[] = [];
  for (const i of imports) {
    if (i.target === null) continue;
    const from = future(i.from), to = future(i.target);
    if (to === undefined) {
      out.push(`${key(i.from, i.target)} (cible hors de la table)`);
      continue;
    }
    if (from === null || to === null) {
      out.push(key(i.from, i.target));
      continue;
    }
    const a = projectOf(from!), b = projectOf(to);
    if (a === b || b === "shared") continue;
    if (exceptions.has(key(i.from, i.target))) continue;
    out.push(key(i.from, i.target));
  }
  return [...new Set(out)];
}

test("un projet n'importe que lui-même et shared (règle 6)", () => {
  const refused = crossings().filter((c) => !pending.has(c));
  assert.deepEqual(refused, [], "des imports traversent une frontière future");
});

test("chaque passage en attente existe encore (la liste ne fait que raccourcir)", () => {
  const now = new Set(crossings());
  const stale = [...pending].filter((p) => !now.has(p));
  assert.deepEqual(stale, [], "ces passages sont coupés : retirez-les de PENDING");
});

test("shared n'importe que node:*, shared, et zod sous workstation-api", () => {
  const refused: string[] = [];
  for (const i of imports) {
    const from = future(i.from);
    if (from === null || from === undefined) continue;
    const inShared = projectOf(from) === "shared";
    if (i.spec === "zod") {
      if (!from.startsWith("shared/src/workstation-api/")) refused.push(key(i.from, "zod"));
      continue;
    }
    if (!inShared) continue;
    if (i.spec.startsWith("node:")) continue;
    if (i.target === null) refused.push(key(i.from, i.spec));
    else if (projectOf(future(i.target) ?? "?") !== "shared") refused.push(key(i.from, i.target));
  }
  assert.deepEqual(refused, []);
});

test("ce que l'hôte copie dans le contrôle n'importe que node:* et ce qui est copié", () => {
  const copied = (f: string) => CONTROL_COPY.some((c) => (c.endsWith("/") ? f.startsWith(c) : f === c));
  const refused = imports
    .filter((i) => copied(i.from) && !i.spec.startsWith("node:") && (i.target === null || !copied(i.target)))
    .map((i) => key(i.from, i.target ?? i.spec));
  assert.ok(files.some(copied), "les fichiers copiés existent");
  assert.deepEqual(refused, []);
});
