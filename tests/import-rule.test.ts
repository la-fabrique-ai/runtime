// La règle des imports (design des sous-projets, docs/superpowers/specs/2026-12-08-sub-projects-design.md, §3 règle 6) :
// un projet n'importe que lui-même et `shared/`, `shared/` n'importe que `node:*`, lui-même et zod (sous
// `workstation-api/` seulement). Avant le déplacement (étape 4 du plan), la table FUTURE donne à chaque
// fichier d'aujourd'hui son chemin futur, d'où son projet. Elle succède à orchestrator-imports.test.ts,
// dont la règle est la (d).
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { CONTROL_SOURCES } from "../host/src/services/project/provision.ts";

const ROOT = resolve(import.meta.dirname, "..");

// Le chemin futur de chaque fichier TypeScript d'aujourd'hui (la carte, annexe A du plan). Un chemin qui
// finit par « / » est un fichier que l'étape 2 coupe en un fichier par sous-commande dans ce dossier ;
// null, un fichier qui disparaît.
const FUTURE: Record<string, string | null> = {
  "containers/control/src/human-client.ts": "containers/control/src/human-client.ts",
  "containers/control/src/markdown-adapter.ts": "containers/control/src/markdown-adapter.ts",
  "containers/control/src/orchestrator.ts": "containers/control/src/orchestrator.ts",
  "containers/control/src/orchestrator/brief-change.ts": "containers/control/src/orchestrator/brief-change.ts",
  "containers/control/src/orchestrator/channel.ts": "containers/control/src/orchestrator/channel.ts",
  "containers/control/src/orchestrator/fixes.ts": "containers/control/src/orchestrator/fixes.ts",
  "containers/control/src/orchestrator/host-client.ts": "containers/control/src/orchestrator/host-client.ts",
  "containers/control/src/orchestrator/instruction.ts": "containers/control/src/orchestrator/instruction.ts",
  "containers/control/src/orchestrator/problems.ts": "containers/control/src/orchestrator/problems.ts",
  "containers/control/src/orchestrator/rule.ts": "containers/control/src/orchestrator/rule.ts",
  "containers/control/src/orchestrator/tick.ts": "containers/control/src/orchestrator/tick.ts",
  "containers/control/src/pilot-transcript.ts": "containers/control/src/pilot-transcript.ts",
  "containers/control/src/studio/bridge.ts": "containers/control/src/studio/bridge.ts",
  "containers/control/src/studio/briefs.ts": "containers/control/src/studio/briefs.ts",
  "containers/control/src/studio/export.ts": "containers/control/src/studio/export.ts",
  "containers/control/src/studio/outbox.ts": "containers/control/src/studio/outbox.ts",
  "containers/control/src/studio/publish.ts": "containers/control/src/studio/publish.ts",
  "containers/control/src/studio/subtasks.ts": "containers/control/src/studio/subtasks.ts",
  "containers/control/src/tickets/adapter-protocol.ts": "containers/control/src/tickets/adapter-protocol.ts",
  "containers/control/src/tickets/connector.ts": "containers/control/src/tickets/connector.ts",
  "containers/control/src/tickets/header.ts": "containers/control/src/tickets/header.ts",
  "containers/control/src/tickets/markdown-base.ts": "containers/control/src/tickets/markdown-base.ts",
  "containers/control/src/tickets/spawn.ts": "containers/control/src/tickets/spawn.ts",
  "contributor/src/commands/relay.ts": "contributor/src/commands/relay.ts",
  "contributor/src/forge-relay.ts": "contributor/src/forge-relay.ts",
  "contributor/src/relay/client.ts": "contributor/src/relay/client.ts",
  "contributor/src/relay/config.ts": "contributor/src/relay/config.ts",
  "contributor/src/relay/github.ts": "contributor/src/relay/github.ts",
  "contributor/src/relay/paths.ts": "contributor/src/relay/paths.ts",
  "contributor/src/relay/policy.ts": "contributor/src/relay/policy.ts",
  "contributor/src/relay/publish.ts": "contributor/src/relay/publish.ts",
  "contributor/src/relay/replay.ts": "contributor/src/relay/replay.ts",
  "contributor/src/relay/scan.ts": "contributor/src/relay/scan.ts",
  "contributor/src/relay/serve.ts": "contributor/src/relay/serve.ts",
  "contributor/src/relay/setup.ts": "contributor/src/relay/setup.ts",
  "contributor/src/relay/state.ts": "contributor/src/relay/state.ts",
  "contributor/src/relay/text.ts": "contributor/src/relay/text.ts",
  "host/ansible/roles/forge_memory_watchdog/files/memory-watchdog.ts": "host/ansible/roles/forge_memory_watchdog/files/memory-watchdog.ts",
  "host/src/commands/completion.ts": "host/src/commands/completion.ts",
  "host/src/commands/internal/api-serve.ts": "host/src/commands/internal/api-serve.ts",
  "host/src/commands/internal/hc-exec.ts": "host/src/commands/internal/hc-exec.ts",
  "host/src/commands/internal/notify.ts": "host/src/commands/internal/notify.ts",
  "host/src/commands/internal/upload-pack.ts": "host/src/commands/internal/upload-pack.ts",
  "host/src/commands/pilot.ts": "host/src/commands/pilot.ts",
  "host/src/commands/runtime/delete.ts": "host/src/commands/runtime/delete.ts",
  "host/src/commands/runtime/egress-log.ts": "host/src/commands/runtime/egress-log.ts",
  "host/src/commands/runtime/egress.ts": "host/src/commands/runtime/egress.ts",
  "host/src/commands/runtime/image-build.ts": "host/src/commands/runtime/image-build.ts",
  "host/src/commands/runtime/image-commit.ts": "host/src/commands/runtime/image-commit.ts",
  "host/src/commands/runtime/list.ts": "host/src/commands/runtime/list.ts",
  "host/src/commands/runtime/resolve.ts": "host/src/commands/runtime/resolve.ts",
  "host/src/commands/runtime/setup.ts": "host/src/commands/runtime/setup.ts",
  "host/src/commands/runtime/stop.ts": "host/src/commands/runtime/stop.ts",
  "host/src/commands/team/assign.ts": "host/src/commands/team/assign.ts",
  "host/src/commands/team/briefs-changed.ts": "host/src/commands/team/briefs-changed.ts",
  "host/src/commands/team/briefs-list.ts": "host/src/commands/team/briefs-list.ts",
  "host/src/commands/team/briefs-receive.ts": "host/src/commands/team/briefs-receive.ts",
  "host/src/commands/team/briefs-send.ts": "host/src/commands/team/briefs-send.ts",
  "host/src/commands/team/briefs-sent.ts": "host/src/commands/team/briefs-sent.ts",
  "host/src/commands/team/converge.ts": "host/src/commands/team/converge.ts",
  "host/src/commands/team/for-repo.ts": "host/src/commands/team/for-repo.ts",
  "host/src/commands/team/index.ts": "host/src/commands/team/index.ts",
  "host/src/commands/team/merged.ts": "host/src/commands/team/merged.ts",
  "host/src/commands/team/peer-comments.ts": "host/src/commands/team/peer-comments.ts",
  "host/src/commands/team/pr-states.ts": "host/src/commands/team/pr-states.ts",
  "host/src/commands/team/project-read.ts": "host/src/commands/team/project-read.ts",
  "host/src/commands/team/project-write.ts": "host/src/commands/team/project-write.ts",
  "host/src/commands/team/release.ts": "host/src/commands/team/release.ts",
  "host/src/commands/team/repo-check.ts": "host/src/commands/team/repo-check.ts",
  "host/src/commands/team/repositories.ts": "host/src/commands/team/repositories.ts",
  "host/src/commands/team/shipped.ts": "host/src/commands/team/shipped.ts",
  "host/src/commands/team/status.ts": "host/src/commands/team/status.ts",
  "host/src/commands/team/studio-sync.ts": "host/src/commands/team/studio-sync.ts",
  "host/src/commands/team/studio-write.ts": "host/src/commands/team/studio-write.ts",
  "host/src/commands/team/sync.ts": "host/src/commands/team/sync.ts",
  "host/src/commands/team/task-base.ts": "host/src/commands/team/task-base.ts",
  "host/src/commands/team/ticket.ts": "host/src/commands/team/ticket.ts",
  "host/src/commands/team/upload-pack.ts": "host/src/commands/team/upload-pack.ts",
  "host/src/container-api/access.ts": "host/src/container-api/access.ts",
  "host/src/container-api/journal.ts": "host/src/container-api/journal.ts",
  "host/src/container-api/limits.ts": "host/src/container-api/limits.ts",
  "host/src/container-api/mission-lock.ts": "host/src/container-api/mission-lock.ts",
  "host/src/container-api/missions.ts": "host/src/container-api/missions.ts",
  "host/src/container-api/refresh.ts": "host/src/container-api/refresh.ts",
  "host/src/container-api/server.ts": "host/src/container-api/server.ts",
  "host/src/forge-host.ts": "host/src/forge-host.ts",
  "host/src/services/briefs/changes.ts": "host/src/services/briefs/changes.ts",
  "host/src/services/briefs/receive.ts": "host/src/services/briefs/receive.ts",
  "host/src/services/briefs/store.ts": "host/src/services/briefs/store.ts",
  "host/src/services/briefs/write.ts": "host/src/services/briefs/write.ts",
  "host/src/services/config/config.ts": "host/src/services/config/config.ts",
  "host/src/services/config/host-paths.ts": "host/src/services/config/host-paths.ts",
  "host/src/services/config/paths.ts": "host/src/services/config/paths.ts",
  "host/src/services/egress/allowlist.ts": "host/src/services/egress/allowlist.ts",
  "host/src/services/egress/proxy.ts": "host/src/services/egress/proxy.ts",
  "host/src/services/egress/strict.ts": "host/src/services/egress/strict.ts",
  "host/src/services/git/branch-records.ts": "host/src/services/git/branch-records.ts",
  "host/src/services/git/mirror.ts": "host/src/services/git/mirror.ts",
  "host/src/services/git/repo-base.ts": "host/src/services/git/repo-base.ts",
  "host/src/services/help.ts": "host/src/services/help.ts",
  "host/src/services/incus/containers.ts": "host/src/services/incus/containers.ts",
  "host/src/services/incus/converge.ts": "host/src/services/incus/converge.ts",
  "host/src/services/incus/host-contract.ts": "host/src/services/incus/host-contract.ts",
  "host/src/services/incus/incus.ts": "host/src/services/incus/incus.ts",
  "host/src/services/incus/objects.ts": "host/src/services/incus/objects.ts",
  "host/src/services/incus/session.ts": "host/src/services/incus/session.ts",
  "host/src/services/incus/wip.ts": "host/src/services/incus/wip.ts",
  "host/src/services/incus/worktrees.ts": "host/src/services/incus/worktrees.ts",
  "host/src/services/project/agent-files.ts": "host/src/services/project/agent-files.ts",
  "host/src/services/project/agents.ts": "host/src/services/project/agents.ts",
  "host/src/services/project/deploy-key.ts": "host/src/services/project/deploy-key.ts",
  "host/src/services/project/dotenv.ts": "host/src/services/project/dotenv.ts",
  "host/src/services/project/project.ts": "host/src/services/project/project.ts",
  "host/src/services/project/provision-parts.ts": "host/src/services/project/provision-parts.ts",
  "host/src/services/project/provision.ts": "host/src/services/project/provision.ts",
  "host/src/services/project/reference-kit.ts": "host/src/services/project/reference-kit.ts",
  "host/src/services/project/studio-write.ts": "host/src/services/project/studio-write.ts",
  "host/src/services/project/team-memory.ts": "host/src/services/project/team-memory.ts",
  "host/src/services/project/write.ts": "host/src/services/project/write.ts",
  "host/src/services/sessions/hc-session.ts": "host/src/services/sessions/hc-session.ts",
  "host/src/services/sessions/pilot-deadline.ts": "host/src/services/sessions/pilot-deadline.ts",
  "host/src/services/sessions/pilot-notice.ts": "host/src/services/sessions/pilot-notice.ts",
  "host/src/services/sessions/pilot.ts": "host/src/services/sessions/pilot.ts",
  "host/src/workstation-api/actions.ts": "host/src/workstation-api/actions.ts",
  "host/src/workstation-api/agents.ts": "host/src/workstation-api/agents.ts",
  "host/src/workstation-api/control.ts": "host/src/workstation-api/control.ts",
  "host/src/workstation-api/handlers.ts": "host/src/workstation-api/handlers.ts",
  "host/src/workstation-api/pilot.ts": "host/src/workstation-api/pilot.ts",
  "host/src/workstation-api/reads.ts": "host/src/workstation-api/reads.ts",
  "host/src/workstation-api/server.ts": "host/src/workstation-api/server.ts",
  "host/src/workstation-api/ticket-workflow.ts": "host/src/workstation-api/ticket-workflow.ts",
  "shared/src/config/agent.ts": "shared/src/config/agent.ts",
  "shared/src/config/config-fields.ts": "shared/src/config/config-fields.ts",
  "shared/src/config/project-config.ts": "shared/src/config/project-config.ts",
  "shared/src/container-api/missions.ts": "shared/src/container-api/missions.ts",
  "shared/src/container-api/reserved-channel.ts": "shared/src/container-api/reserved-channel.ts",
  "shared/src/safe-text/printable.ts": "shared/src/safe-text/printable.ts",
  "shared/src/safe-text/shell.ts": "shared/src/safe-text/shell.ts",
  "shared/src/safe-text/validate.ts": "shared/src/safe-text/validate.ts",
  "shared/src/studio-http.ts": "shared/src/studio-http.ts",
  "shared/src/system/context.ts": "shared/src/system/context.ts",
  "shared/src/system/ipv4.ts": "shared/src/system/ipv4.ts",
  "shared/src/system/prompt.ts": "shared/src/system/prompt.ts",
  "shared/src/system/table.ts": "shared/src/system/table.ts",
  "shared/src/ticket/base-messages.ts": "shared/src/ticket/base-messages.ts",
  "shared/src/ticket/brief-links.ts": "shared/src/ticket/brief-links.ts",
  "shared/src/ticket/merged.ts": "shared/src/ticket/merged.ts",
  "shared/src/ticket/model.ts": "shared/src/ticket/model.ts",
  "shared/src/ticket/preparation.ts": "shared/src/ticket/preparation.ts",
  "shared/src/ticket/studio-source.ts": "shared/src/ticket/studio-source.ts",
  "shared/src/ticket/verdicts.ts": "shared/src/ticket/verdicts.ts",
  "shared/src/ticket/waiting.ts": "shared/src/ticket/waiting.ts",
  "shared/src/workstation-api/briefs-archive.ts": "shared/src/workstation-api/briefs-archive.ts",
  "shared/src/workstation-api/envelope.ts": "shared/src/workstation-api/envelope.ts",
  "shared/src/workstation-api/pilot-checks.ts": "shared/src/workstation-api/pilot-checks.ts",
  "shared/src/workstation-api/pilot-conversation.ts": "shared/src/workstation-api/pilot-conversation.ts",
  "shared/src/workstation-api/pilot-diagnostics.ts": "shared/src/workstation-api/pilot-diagnostics.ts",
  "shared/src/workstation-api/pilot-reading.ts": "shared/src/workstation-api/pilot-reading.ts",
  "shared/src/workstation-api/results.ts": "shared/src/workstation-api/results.ts",
  "shared/src/workstation-api/verbs.ts": "shared/src/workstation-api/verbs.ts",
  "workstation/console/engine/cli.ts": "workstation/console/engine/cli.ts",
  "workstation/console/engine/contract.ts": "workstation/console/engine/contract.ts",
  "workstation/console/engine/deps.ts": "workstation/console/engine/deps.ts",
  "workstation/console/engine/engine.ts": "workstation/console/engine/engine.ts",
  "workstation/console/engine/forge.ts": "workstation/console/engine/forge.ts",
  "workstation/console/engine/from-runtime.ts": "workstation/console/engine/from-runtime.ts",
  "workstation/console/engine/rpc.ts": "workstation/console/engine/rpc.ts",
  "workstation/console/install.ts": "workstation/console/install.ts",
  "workstation/console/screen/bar/main.ts": "workstation/console/screen/bar/main.ts",
  "workstation/console/screen/main.ts": "workstation/console/screen/main.ts",
  "workstation/src/commands/briefs/index.ts": "workstation/src/commands/briefs/index.ts",
  "workstation/src/commands/briefs/list.ts": "workstation/src/commands/briefs/list.ts",
  "workstation/src/commands/briefs/pull.ts": "workstation/src/commands/briefs/pull.ts",
  "workstation/src/commands/briefs/push.ts": "workstation/src/commands/briefs/push.ts",
  "workstation/src/commands/briefs/show.ts": "workstation/src/commands/briefs/show.ts",
  "workstation/src/commands/call.ts": "workstation/src/commands/call.ts",
  "workstation/src/commands/completion.ts": "workstation/src/commands/completion.ts",
  "workstation/src/commands/git/comments.ts": "workstation/src/commands/git/comments.ts",
  "workstation/src/commands/git/fetch.ts": "workstation/src/commands/git/fetch.ts",
  "workstation/src/commands/git/preview.ts": "workstation/src/commands/git/preview.ts",
  "workstation/src/commands/git/ship.ts": "workstation/src/commands/git/ship.ts",
  "workstation/src/commands/git/sync.ts": "workstation/src/commands/git/sync.ts",
  "workstation/src/commands/machine/cloud.ts": "workstation/src/commands/machine/cloud.ts",
  "workstation/src/commands/machine/destroy.ts": "workstation/src/commands/machine/destroy.ts",
  "workstation/src/commands/machine/hosts.ts": "workstation/src/commands/machine/hosts.ts",
  "workstation/src/commands/machine/init.ts": "workstation/src/commands/machine/init.ts",
  "workstation/src/commands/machine/install.ts": "workstation/src/commands/machine/install.ts",
  "workstation/src/commands/machine/remove.ts": "workstation/src/commands/machine/remove.ts",
  "workstation/src/commands/machine/start.ts": "workstation/src/commands/machine/start.ts",
  "workstation/src/commands/machine/update.ts": "workstation/src/commands/machine/update.ts",
  "workstation/src/commands/pilot/messages.ts": "workstation/src/commands/pilot/messages.ts",
  "workstation/src/commands/pilot/open.ts": "workstation/src/commands/pilot/open.ts",
  "workstation/src/commands/pilot/send.ts": "workstation/src/commands/pilot/send.ts",
  "workstation/src/commands/project/add.ts": "workstation/src/commands/project/add.ts",
  "workstation/src/commands/project/agents.ts": "workstation/src/commands/project/agents.ts",
  "workstation/src/commands/project/connect-studio.ts": "workstation/src/commands/project/connect-studio.ts",
  "workstation/src/commands/project/project.ts": "workstation/src/commands/project/project.ts",
  "workstation/src/commands/team/assign.ts": "workstation/src/commands/team/assign.ts",
  "workstation/src/commands/team/hc-via.ts": "workstation/src/commands/team/hc-via.ts",
  "workstation/src/commands/team/index.ts": "workstation/src/commands/team/index.ts",
  "workstation/src/commands/team/release.ts": "workstation/src/commands/team/release.ts",
  "workstation/src/commands/team/status.ts": "workstation/src/commands/team/status.ts",
  "workstation/src/commands/team/summary.ts": "workstation/src/commands/team/summary.ts",
  "workstation/src/commands/team/sync.ts": "workstation/src/commands/team/sync.ts",
  "workstation/src/commands/team/up.ts": "workstation/src/commands/team/up.ts",
  "workstation/src/commands/ticket/list.ts": "workstation/src/commands/ticket/list.ts",
  "workstation/src/commands/ticket/prs.ts": "workstation/src/commands/ticket/prs.ts",
  "workstation/src/commands/ticket/show.ts": "workstation/src/commands/ticket/show.ts",
  "workstation/src/commands/ticket/workflow/answer.ts": "workstation/src/commands/ticket/workflow/answer.ts",
  "workstation/src/commands/ticket/workflow/approve.ts": "workstation/src/commands/ticket/workflow/approve.ts",
  "workstation/src/commands/ticket/workflow/cancel.ts": "workstation/src/commands/ticket/workflow/cancel.ts",
  "workstation/src/commands/ticket/workflow/new.ts": "workstation/src/commands/ticket/workflow/new.ts",
  "workstation/src/commands/ticket/workflow/note.ts": "workstation/src/commands/ticket/workflow/note.ts",
  "workstation/src/commands/ticket/workflow/options.ts": "workstation/src/commands/ticket/workflow/options.ts",
  "workstation/src/commands/ticket/workflow/prepare.ts": "workstation/src/commands/ticket/workflow/prepare.ts",
  "workstation/src/commands/ticket/workflow/request-change.ts": "workstation/src/commands/ticket/workflow/request-change.ts",
  "workstation/src/commands/ticket/workflow/retry.ts": "workstation/src/commands/ticket/workflow/retry.ts",
  "workstation/src/commands/ticket/workflow/spec-request.ts": "workstation/src/commands/ticket/workflow/spec-request.ts",
  "workstation/src/commands/ticket/workflow/tell.ts": "workstation/src/commands/ticket/workflow/tell.ts",
  "workstation/src/forge.ts": "workstation/src/forge.ts",
  "workstation/src/services/briefs/local.ts": "workstation/src/services/briefs/local.ts",
  "workstation/src/services/git/clone.ts": "workstation/src/services/git/clone.ts",
  "workstation/src/services/git/clones.ts": "workstation/src/services/git/clones.ts",
  "workstation/src/services/git/github-comments.ts": "workstation/src/services/git/github-comments.ts",
  "workstation/src/services/git/pr.ts": "workstation/src/services/git/pr.ts",
  "workstation/src/services/git/preview.ts": "workstation/src/services/git/preview.ts",
  "workstation/src/services/git/replay.ts": "workstation/src/services/git/replay.ts",
  "workstation/src/services/git/ship-plan.ts": "workstation/src/services/git/ship-plan.ts",
  "workstation/src/services/herdr/bar.ts": "workstation/src/services/herdr/bar.ts",
  "workstation/src/services/herdr/console.ts": "workstation/src/services/herdr/console.ts",
  "workstation/src/services/herdr/hc.ts": "workstation/src/services/herdr/hc.ts",
  "workstation/src/services/herdr/machines.ts": "workstation/src/services/herdr/machines.ts",
  "workstation/src/services/host/answered.ts": "workstation/src/services/host/answered.ts",
  "workstation/src/services/host/host-line.ts": "workstation/src/services/host/host-line.ts",
  "workstation/src/services/host/pilot-deadline.ts": "workstation/src/services/host/pilot-deadline.ts",
  "workstation/src/services/host/reading.ts": "workstation/src/services/host/reading.ts",
  "workstation/src/services/host/remote.ts": "workstation/src/services/host/remote.ts",
  "workstation/src/services/host/rpc-client.ts": "workstation/src/services/host/rpc-client.ts",
  "workstation/src/services/host/stack.ts": "workstation/src/services/host/stack.ts",
  "workstation/src/services/host/state.ts": "workstation/src/services/host/state.ts",
  "workstation/src/services/install/cloud.ts": "workstation/src/services/install/cloud.ts",
  "workstation/src/services/install/host-steps.ts": "workstation/src/services/install/host-steps.ts",
  "workstation/src/services/install/inventory.ts": "workstation/src/services/install/inventory.ts",
  "workstation/src/services/install/keys.ts": "workstation/src/services/install/keys.ts",
  "workstation/src/services/install/lima.ts": "workstation/src/services/install/lima.ts",
  "workstation/src/services/install/paths.ts": "workstation/src/services/install/paths.ts",
  "workstation/src/services/install/prereqs-install.ts": "workstation/src/services/install/prereqs-install.ts",
  "workstation/src/services/install/prereqs.ts": "workstation/src/services/install/prereqs.ts",
  "workstation/src/services/install/sizing.ts": "workstation/src/services/install/sizing.ts",
  "workstation/src/services/install/ssh-config.ts": "workstation/src/services/install/ssh-config.ts",
  "workstation/src/ui/diagnostic.ts": "workstation/src/ui/diagnostic.ts",
  "workstation/src/ui/help.ts": "workstation/src/ui/help.ts",
  "workstation/src/ui/pick-ticket.ts": "workstation/src/ui/pick-ticket.ts",
};

// L'exception de la règle 6 (design §7.4) : le programme de l'hôte garde la commande du relais.
const EXCEPTIONS: [string, string][] = [["host/src/forge-host.ts", "contributor/src/commands/relay.ts"]];

// Ce que l'hôte copie dans le contrôle, sans node_modules (CONTROL_SOURCES, lu là où la copie le lit) :
// ces fichiers n'importent que node:* et eux-mêmes.
const CONTROL_COPY = CONTROL_SOURCES;

// Les dossiers où vivent les fichiers que la table doit couvrir.
const SCANNED = ["workstation/src", "workstation/console", "host/src", "host/ansible/roles/forge_memory_watchdog/files", "shared/src", "contributor/src", "containers/control/src"];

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
  const refused = crossings();
  assert.deepEqual(refused, [], "des imports traversent une frontière future");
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
