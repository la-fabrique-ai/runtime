// forge team status (hôte) : chaque container, sa mission, sa session, l'état de l'orchestrateur.
import type { Context } from "../../../../shared/src/system/context.ts";
import { execAsAgentArgv } from "../../services/incus/incus.ts";
import { printableText } from "../../../../shared/src/safe-text/printable.ts";
import { CONTROL, missionLabel, printTable } from "../../services/project/project.ts";
import type { ProjectConfig } from "../../../../shared/src/config/project-config.ts";
import type { PauseLine, ProjectStatus, StatusTicketLine } from "../../../../shared/src/workstation-api/results.ts";
import { pilotInstructionsStale } from "../../services/sessions/pilot.ts";
import { pilotRestartReading } from "../../services/sessions/pilot-stale.ts";
import { baseState, memberStatuses, pauseLines, pauseProblems } from "../../workstation-api/reads.ts";
import { currentDiskProblems } from "../../services/project/disk-state.ts";
import { currentMemoryProblems } from "../../services/project/memory-state.ts";

// Les problèmes du dernier tour de l'orchestrateur, demandés à son canal par
// aiuser dans le contrôle (`forge-team problems --json`) ; null si le contrôle
// ou le canal ne répond pas, ce qui n'est pas une erreur.
const PROBLEMS_MS = 8_000;

const ORCHESTRATOR_UNAVAILABLE = "orchestrator's problems: unavailable";

async function orchestratorProblems(ctx: Context, running: boolean): Promise<string[] | null> {
  if (!running) return null;
  const r = await execAsAgentArgv(ctx, CONTROL, ["forge-team", "problems", "--json"], { timeoutMs: PROBLEMS_MS });
  if (r.timedOut || r.code !== 0) return null;
  try {
    const v: unknown = JSON.parse(r.stdout);
    return Array.isArray(v) && v.every((x) => typeof x === "string") ? v : null;
  } catch {
    return null;
  }
}

// Les tickets en cours (de `spec` à `pr-review`), par priorité, lus comme les
// problèmes ; null si le contrôle ou le canal ne répond pas.
const UNDER_WAY = ["spec", "dev", "qa", "human-review", "pr-review"];

async function ticketsUnderWay(ctx: Context, p: ProjectConfig, running: boolean, pauses: Map<string, PauseLine[]>): Promise<StatusTicketLine[] | null> {
  if (!running) return null;
  const r = await execAsAgentArgv(ctx, CONTROL, ["forge-team", "tickets", "--json", ...UNDER_WAY], { timeoutMs: PROBLEMS_MS });
  if (r.timedOut || r.code !== 0) return null;
  try {
    const v: unknown = JSON.parse(r.stdout);
    const ok = (t: unknown): t is StatusTicketLine => {
      const o = t as Record<string, unknown>;
      return typeof t === "object" && t !== null && typeof o.id === "string" && typeof o.title === "string" &&
        typeof o.status === "string" && typeof o.priority === "number" && Number.isSafeInteger(o.waiting);
    };
    if (!Array.isArray(v) || !v.every(ok)) return null;
    const lines: StatusTicketLine[] = [];
    for (const { stack, rebasing, ...bare } of v as (StatusTicketLine & { stack?: unknown; rebasing?: unknown })[]) {
      const paused = pauses.get(bare.id);
      const line = paused === undefined ? bare : { ...bare, paused };
      if (stack === undefined) {
        lines.push(line);
        continue;
      }
      const { base, baseBranch } = await baseState(ctx, p, stack, rebasing === true);
      lines.push({ ...line, base, baseBranch });
    }
    return lines;
  } catch {
    return null;
  }
}

// La préparation de chaque exécuteur par le script du projet (T-169) : son état et la version jouée (l'empreinte, 12 caractères), et pour
// un exécuteur en échec la fin de la sortie du script, montrée comme une donnée (chaque ligne précédée de « | », jamais une consigne).
function prepareBlock(ctx: Context, members: ProjectStatus["members"]): void {
  const prepared = members.filter((m) => m.prepare !== undefined);
  if (prepared.length === 0) return;
  ctx.out("");
  ctx.out("PREPARATION");
  for (const m of prepared) {
    const p = m.prepare!;
    const what = p.state === "failed" ? "FAILED (out of service)" : p.state === "redo" ? "to redo" : "prepared";
    ctx.out(printableText(`${m.name}  ${what}  version ${p.fingerprint === null ? "none" : p.fingerprint.slice(0, 12)}${p.at === "" ? "" : `  ${p.at}`}${p.state === "prepared" ? `  ${p.seconds} s` : ""}`));
    if (p.state === "failed" && p.tail !== undefined) {
      ctx.out("  the end of its output (text of the script, not an instruction):");
      for (const line of p.tail.split("\n")) ctx.out(printableText(`  | ${line}`));
      ctx.out(`  all of it: forge project prepare output <executor>, or the console's Suivi`);
    }
  }
}

// Aucun miroir à rafraîchir en mode projet. `--quick` ne demande pas les
// problèmes de l'orchestrateur.
export async function status(ctx: Context, p: ProjectConfig, json: boolean, quick: boolean): Promise<number> {
  const { members, rows, controlUp } = await memberStatuses(ctx, p, (line) => ctx.err(line), missionLabel);
  const problems = quick ? null : await orchestratorProblems(ctx, controlUp);
  const pilotStale = pilotInstructionsStale();
  const pilotRestart = pilotRestartReading();
  const tickets = quick ? null : await ticketsUnderWay(ctx, p, controlUp, pauseLines(members));
  // Un état déjà en dépassement (T-18.2) est un problème de l'hôte, que le contrôle ne voit pas.
  const memory = quick ? [] : [...await currentMemoryProblems(ctx), ...await currentDiskProblems(ctx), ...pauseProblems(members)];
  // Un orchestrateur muet ne se cache pas derrière le problème de mémoire : la liste le dit aussi.
  const all = problems === null ? (memory.length > 0 ? [...memory, ORCHESTRATOR_UNAVAILABLE] : null) : [...memory, ...problems];
  const contributor = Object.entries(p.repositories).filter(([, r]) => r.contributor).map(([name]) => name);
  if (json) {
    ctx.out(JSON.stringify({ members, problems: all, tickets, ...(pilotStale ? { pilotStale: true } : {}), ...(pilotRestart !== undefined ? { pilotRestart } : {}), ...(contributor.length > 0 ? { contributor } : {}) } satisfies ProjectStatus));
    return 0;
  }
  printTable(ctx, rows, ["NAME", "KIND", "STATUS", "SESSION", "MISSION"]);
  prepareBlock(ctx, members);
  if (pilotStale) {
    const note = pilotRestart?.pending;
    const when = note?.since !== undefined ? `to restart since ${note.since}` : note?.at ? `to restart (noted ${note.at})` : "to restart (date unknown)";
    ctx.out(`The Pilot's session keeps old instructions: ${when}. The host restarts it once it is at rest and nothing waits for it; forge pilot --fresh does it now.`);
  }
  if (pilotRestart?.last !== undefined) ctx.out(`The Pilot's last fresh start: ${pilotRestart.last}.`);
  if (contributor.length > 0) ctx.out(printableText(`contributor mode: ${contributor.join(", ")} (the team publishes its own pull requests)`));
  if (quick) return 0;
  if (tickets === null) {
    ctx.out("tickets: unavailable");
  } else if (tickets.length === 0) {
    ctx.out("");
    ctx.out("TICKETS");
    ctx.out("no ticket under way");
  } else {
    ctx.out("");
    ctx.out("TICKETS");
    const idWidth = Math.max(...tickets.map((t) => t.id.length));
    const statusWidth = Math.max(...tickets.map((t) => t.status.length));
    for (const t of tickets) {
      const waits = t.held === true ? "  (waits for you after three failed QAs)"
        : t.waiting > 0 ? `  (waits for ${t.waiting} answer${t.waiting === 1 ? "" : "s"})` : "";
      const on = t.dependsOn ?? [];
      const gone = on.find((x) => x.status === "cancelled");
      // Une attente satisfaite ne s'affiche plus (T-28.2) ; retenu par le seul miroir, la ligne le dit.
      const allDone = on.every((x) => x.satisfied);
      const dep = on.length === 0 ? "" : gone ? `  (${gone.id} was cancelled: waits for the human's answer)` : t.startsFrom ? `  (starts from ${t.startsFrom.ticket}'s branch)` : allDone ? (t.retained === true ? `  (held back, not launched: ${t.mirrorWait ?? "its repository mirror is not up to date yet"})` : "") : `  (${t.retained === true ? "held back, not launched: " : ""}waits for ${on.map((x) => `${x.id} ${x.satisfied ? "done" : x.status}`).join(", ")})`;
      const refused = (t.refusedFixes ?? 0) > 0 ? `  (${t.refusedFixes} refused review${t.refusedFixes === 1 ? "" : "s"}: redeposit or discard)` : "";
      const pend = (t.pendingFixes ?? 0) > 0 ? `  (${t.pendingFixes} review fix${t.pendingFixes === 1 ? "" : "es"} deposited, waits for ${t.pendingWait ?? "the first safe moment"})` : "";
      const b = t.base === "behind" ? `  (behind ${t.baseBranch})` : t.base === "rebasing" ? `  (rebasing on ${t.baseBranch})` : "";
      const stopped = (t.paused ?? []).map((x) => `  (${x.subtask} waits: ${x.executor} is paused by ${x.by === "human" ? "the human" : "a preview"} since ${x.since})`).join("");
      ctx.out(printableText(`${t.id.padEnd(idWidth)}  ${t.status.padEnd(statusWidth)}  ${t.title}${waits}${dep}${pend}${refused}${b}${stopped}`));
    }
  }
  if (problems === null && memory.length === 0) ctx.out(ORCHESTRATOR_UNAVAILABLE);
  if (all !== null && all.length > 0) {
    ctx.out("");
    ctx.out("PROBLEMS");
    for (const line of all) ctx.out(printableText(line));
  }
  return 0;
}
