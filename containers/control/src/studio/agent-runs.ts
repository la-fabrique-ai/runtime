// Les passages d'agents du Studio (lot 2 des métriques) : ce que chaque agent a consommé
// sur une tâche, déclaré par `POST /api/v1/items/{KEY}/agent-runs`.
//
// Un passage (Run, décision 77) fermé par le tour devient une déclaration : l'hôte lit
// la session Claude Code du passage (verbe `usage`), le corps est gardé dans un fichier
// de l'état de l'orchestrateur, puis la boucle du Studio l'envoie. Rien de tout cela ne
// retient une mission : une panne se journalise, et une déclaration en attente
// survit à un redémarrage, renvoyée avec le même `externalId` (la route rend alors
// `replayed: true`).
import { randomUUID } from "node:crypto";
import { mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { MarkdownBase } from "../tickets/markdown-base.ts";
import type { Run, RunKind } from "../../../../shared/src/ticket/model.ts";
import type { StudioSettings, StudioSource } from "../../../../shared/src/ticket/studio-source.ts";
import type { HostApi } from "../orchestrator/host-client.ts";
import type { SessionUsage } from "../../../../shared/src/container-api/missions.ts";
import type { ImportResult } from "./bridge.ts";
import { type JourneyStore, usageEvents } from "./journey.ts";
import { backlogNotFound } from "./backlog-issue.ts";
import { object, readStudioCredential, StudioError, studioRequest } from "../../../../shared/src/studio-http.ts";

// Les rôles du Studio. Le runtime n'en a que deux à déclarer : une mission `dev` ou
// `rebase` est du `dev`, une QA du `qa`. Le Pilote (`pilote`) n'est pas déclaré : sa
// session suit l'humain d'un ticket à l'autre, sans passage qui la borne.
export type AgentRole = "pilote" | "lead" | "dev" | "relecteur" | "qa";
export type AgentOutcome = "completed" | "interrupted" | "failed";
export const agentRole = (kind: RunKind): AgentRole => (kind === "qa" ? "qa" : "dev");

// `done` : fini ; `asked` (une question pour l'humain) ou `released` : interrompu ;
// libéré parce que sa session était perdue : en échec.
export const agentOutcome = (run: Run, lost: boolean): AgentOutcome =>
  run.outcome === "done" ? "completed" : run.outcome === "released" && lost ? "failed" : "interrupted";

export type AgentRunBody = {
  externalId: string; agent: AgentRole; model: string; sessionId: string | null;
  startedAt: string; endedAt: string; outcome: AgentOutcome;
  usage: { modelRequests: number; inputTokens: number; outputTokens: number; cacheReadInputTokens: number; cacheCreationInputTokens: number };
};

const TOKEN_MAX = 2_147_483_647;

// Le corps d'une déclaration, sans `cost` (les agents tournent sous l'abonnement Claude :
// le coût est inconnu). Un passage, une déclaration : le modèle déclaré est le plus
// sollicité de la session, l'usage la somme de tous ses modèles (un sous-agent sur un
// autre modèle compte dans le même passage, et la durée de l'étape n'est comptée qu'une
// fois sur la carte du Studio). L'`externalId` est stable d'un envoi à l'autre et nomme
// la session : deux projets qui déclarent au même Studio ne se marchent pas dessus.
// null : rien à déclarer (passage ouvert, aucune réponse du modèle, dates illisibles).
export function agentRunBody(ticket: string, run: Run, usage: SessionUsage, lost: boolean): AgentRunBody | null {
  const main = usage.models[0];
  if (run.endedAt === null || !main) return null;
  const started = Date.parse(run.startedAt), ended = Date.parse(run.endedAt);
  if (!Number.isFinite(started) || !Number.isFinite(ended)) return null;
  const sum = (pick: (m: SessionUsage["models"][number]) => number) => Math.min(TOKEN_MAX, usage.models.reduce((n, m) => n + pick(m), 0));
  return {
    externalId: `runtime/${ticket}/run-${run.id}/${usage.sessionId}`,
    agent: agentRole(run.kind), model: main.model, sessionId: usage.sessionId,
    startedAt: new Date(started).toISOString(), endedAt: new Date(Math.max(started, ended)).toISOString(),
    outcome: agentOutcome(run, lost),
    usage: {
      modelRequests: sum((m) => m.requests), inputTokens: sum((m) => m.inputTokens), outputTokens: sum((m) => m.outputTokens),
      cacheReadInputTokens: sum((m) => m.cacheReadInputTokens), cacheCreationInputTokens: sum((m) => m.cacheCreationInputTokens),
    },
  };
}

// ---------------------------------------------------------------- les déclarations en attente

export type Pending = { name: string; ticket: string; body: AgentRunBody };
const NAME = /^[A-Z][A-Z0-9]*-[1-9][0-9]{0,8}-run-[1-9][0-9]{0,8}\.json$/;

// Un fichier par passage (`<ticket>-run-<id>.json`), dans l'état de l'orchestrateur (0700).
export class AgentRunQueue {
  readonly dir: string;
  constructor(dir: string) {
    this.dir = dir;
  }

  add(ticket: string, body: AgentRunBody, runId: string): void {
    mkdirSync(this.dir, { recursive: true, mode: 0o700 });
    const name = `${ticket}-run-${runId}.json`;
    const tmp = join(this.dir, `.${name}.tmp-${randomUUID()}`);
    writeFileSync(tmp, JSON.stringify({ ticket, body }) + "\n", { flag: "wx", mode: 0o600 });
    renameSync(tmp, join(this.dir, name));
  }

  // Un fichier illisible est retiré : il ne retiendrait jamais les autres.
  list(): Pending[] {
    let names: string[];
    try {
      names = readdirSync(this.dir).filter((n) => NAME.test(n)).sort();
    } catch {
      return [];
    }
    return names.flatMap((name) => {
      try {
        const v = object(JSON.parse(readFileSync(join(this.dir, name), "utf8")));
        const body = object(v.body);
        if (typeof v.ticket !== "string" || typeof body.externalId !== "string") throw new Error();
        return [{ name, ticket: v.ticket, body: body as AgentRunBody }];
      } catch {
        this.remove(name);
        return [];
      }
    });
  }

  remove(name: string): void {
    rmSync(join(this.dir, name), { force: true });
  }
}

// Après un tour : chaque passage fermé d'une tâche du Studio devient une déclaration en
// attente. Une session illisible ou un hôte muet ne fait que manquer ce passage.
// La même lecture donne au trajet du ticket la consommation du passage, par étape (V5).
export async function captureAgentRuns(
  host: Pick<HostApi, "usage">, queue: AgentRunQueue, closed: { run: Run; lost: boolean }[],
  isStudioTicket: (ticket: string) => boolean, log: (line: string) => void, journey?: Pick<JourneyStore, "addUsage">,
): Promise<void> {
  for (const { run, lost } of closed) {
    try {
      if (run.endedAt === null || !isStudioTicket(run.ticket)) continue;
      const usage = await host.usage(run.executor, run.startedAt);
      const body = usage && agentRunBody(run.ticket, run, usage, lost);
      if (!body) continue;
      queue.add(run.ticket, body, run.id);
      journey?.addUsage(run.ticket, run.id, usageEvents(run.ticket, run, usage!));
    } catch (e) {
      log(`${run.ticket}: run ${run.id} on ${run.executor}: not reported: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
}

// ---------------------------------------------------------------- l'envoi, dans la boucle du Studio

const POLL_MS = 20_000;
const PER_PASS = 20;
// Ces refus ne changeront pas au prochain envoi : la déclaration est abandonnée,
// journalisée. 409 : cet `externalId` appartient à une autre tâche. Pas 404 : après le
// renommage d'un backlog, la déclaration est gardée (`backlogNotFound`), jamais jetée.
const PERMANENT = [400, 409, 413, 422];

export function createAgentRunReport(
  settings: StudioSettings, db: Pick<MarkdownBase, "studioTargets">, queue: AgentRunQueue, send = fetch,
  log: (line: string) => void = (line) => console.log(`[orchestrator] studio agent runs: ${line}`),
): (signal?: AbortSignal) => Promise<ImportResult> {
  let blockedUntil = 0, authFailures = 0;
  let authIssue: string | null = null;
  const waits = new Map<string, { failures: number; at: number; issue: string }>();
  return async (signal) => {
    const pending = queue.list();
    const names = new Set(pending.map((p) => p.name));
    for (const name of waits.keys()) if (!names.has(name)) waits.delete(name);
    if (pending.length === 0) return { problems: [], retryAfterMs: POLL_MS };
    if (Date.now() < blockedUntil) return { problems: authIssue ? [authIssue] : [], retryAfterMs: blockedUntil - Date.now() };
    let token: string;
    let sources: Map<string, StudioSource>;
    try {
      token = readStudioCredential(settings.credential);
      sources = new Map(db.studioTargets(settings.origin).map((t) => [t.ticket, t.source]));
    } catch {
      return { problems: ["Studio agent runs: cannot read the token file or the Markdown base. Run forge team up."], retryAfterMs: POLL_MS };
    }
    authIssue = null;
    let sent = 0;
    for (const p of pending) {
      if (signal?.aborted || sent >= PER_PASS) break;
      if ((waits.get(p.name)?.at ?? 0) > Date.now()) continue;
      const source = sources.get(p.ticket);
      if (!source) {
        // Le ticket n'est plus relié à une tâche du Studio : rien où déclarer.
        log(`${p.ticket}: ${p.body.externalId}: dropped, the ticket is no longer linked to a Studio task`);
        queue.remove(p.name);
        continue;
      }
      sent++;
      try {
        const reply = await studioRequest(new URL(`/api/v1/items/${source.key}/agent-runs`, settings.origin), token, send, signal,
          { method: "POST", data: p.body }, "Publication");
        if (typeof object(reply.agentRun).id !== "string") throw new StudioError("cannot confirm the agent run. Studio agent runs will retry.");
        log(`${source.key}: ${p.body.externalId}: ${reply.replayed === true ? "already recorded" : "recorded"}`);
        queue.remove(p.name);
        waits.delete(p.name);
        authFailures = 0;
      } catch (error) {
        const e = error instanceof StudioError ? error : new StudioError("unexpected error. Studio agent runs will retry.");
        if (e.status === 401 || e.kind === "scope") {
          blockedUntil = Date.now() + Math.min(3_600_000, POLL_MS * 2 ** Math.min(authFailures++, 8));
          authIssue = `Studio agent runs: ${e.message}`;
          return { problems: [authIssue], retryAfterMs: blockedUntil - Date.now() };
        }
        if (e.status === 429) {
          const issue = `Studio agent runs: ${e.message}`;
          return { problems: [issue], quota: true, retryAfterMs: e.retryAfterMs || 60_000 };
        }
        if (PERMANENT.includes(e.status)) {
          log(`${source.key}: ${p.body.externalId}: dropped, the Studio refused it (HTTP ${e.status})`);
          queue.remove(p.name);
          waits.delete(p.name);
          continue;
        }
        const failures = (waits.get(p.name)?.failures ?? 0) + 1;
        const issue = e.status === 404 ? backlogNotFound(settings, source.key) : e.message;
        waits.set(p.name, { failures, at: Date.now() + Math.min(3_600_000, POLL_MS * 2 ** Math.min(failures - 1, 8)), issue });
        log(`${source.key}: ${p.body.externalId}: ${e.message}`);
      }
    }
    const issues = [...waits.values()];
    const problems = issues.length ? [`Studio agent runs: ${issues.length} waiting. ${issues.at(-1)!.issue}`] : [];
    return { problems, retryAfterMs: queue.list().length > 0 && sent >= PER_PASS ? 1_000 : POLL_MS };
  };
}
