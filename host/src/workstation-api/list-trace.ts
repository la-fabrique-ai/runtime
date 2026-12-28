// La trace de durée de `tickets.list` (T-208.2) : hors protocole. Ce que l'hôte garde pour qu'on voie quelle étape de la lecture
// pèse. Une ligne ne porte que des noms d'étapes, des durées en millisecondes et des entiers : jamais un identifiant, un titre,
// un chemin ni un nom d'exécuteur ni un contenu de configuration (la ligne se construit de nombres seulement).
import { appendFileSync, existsSync, mkdirSync, statSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import type { Context } from "../../../shared/src/system/context.ts";
import { ticketsListTraceForcePath, ticketsListTracePath } from "../services/config/paths.ts";

export const TRACE_THRESHOLD_MS = 1_000; // une lecture plus longue écrit sa ligne
export const TRACE_MIN_GAP_MS = 1_000; // au plus une ligne par seconde ; le reste est compté
export const TRACE_FORCE_ENV = "FORGE_TRACE_TICKETS_LIST"; // `1` : écrit même sous le seuil (une mesure)
const TRACE_FILE_MAX_BYTES = 64 * 1024; // le fichier ne grandit pas sans fin : plein, il repart de zéro

export const STAGES = ["control", "mirrors", "members", "memory", "disk", "assembly"] as const;
export type TraceStage = (typeof STAGES)[number];
export type TraceCounts = { executors: number; repositories: number; tickets: number };
export type TraceDeps = {
  now?: () => number; // l'horloge, en millisecondes
  force?: () => boolean;
  write?: (ctx: Context, line: string) => void;
};

export type Trace = {
  time<T>(stage: TraceStage, run: () => T): T;
  finish(ctx: Context, counts: TraceCounts): void;
};

const ms = (n: number): number => (Number.isFinite(n) && n > 0 ? Math.round(n) : 0);
const count = (n: number): number => (Number.isInteger(n) && n > 0 ? n : 0);

export function traceLine(total: number, stages: Record<TraceStage, number>, counts: TraceCounts, skipped: number): string {
  return `tickets.list trace: total=${ms(total)}ms ` + STAGES.map((s) => `${s}=${ms(stages[s])}ms`).join(" ") +
    ` executors=${count(counts.executors)} repositories=${count(counts.repositories)} tickets=${count(counts.tickets)} skipped=${count(skipped)}`;
}

// Par contexte (une session) : l'instant de la dernière ligne et ce qui a été tu depuis.
const limits = new WeakMap<Context, { last: number | null; skipped: number }>();

export const defaultForce = (): boolean => process.env[TRACE_FORCE_ENV] === "1" || existsSync(ticketsListTraceForcePath());

// Le journal de l'hôte pour une lecture : le stderr de `forge-host rpc` (`ctx.err`, seul mécanisme des lectures ; un `rpc` lancé par
// ssh le rend à son appelant) et un fichier de l'hôte, que l'humain lit (`tail`).
export function defaultWrite(ctx: Context, line: string): void {
  ctx.err(line);
  try {
    const file = ticketsListTracePath();
    mkdirSync(dirname(file), { recursive: true });
    const full = existsSync(file) && statSync(file).size > TRACE_FILE_MAX_BYTES;
    if (full) writeFileSync(file, "");
    appendFileSync(file, `${new Date().toISOString()} ${line}\n`);
  } catch { /* la trace ne fait jamais échouer une lecture */ }
}

export function startTrace(deps: TraceDeps = {}): Trace {
  const now = deps.now ?? (() => performance.now());
  const t0 = now();
  const stages = Object.fromEntries(STAGES.map((s) => [s, 0])) as Record<TraceStage, number>;
  const add = (stage: TraceStage, from: number) => { stages[stage] += now() - from; };
  return {
    time(stage, run) {
      const from = now();
      const r = run();
      if (r instanceof Promise) return r.finally(() => add(stage, from)) as typeof r;
      add(stage, from);
      return r;
    },
    finish(ctx, counts) {
      try {
        const total = now() - t0;
        const forced = (deps.force ?? defaultForce)();
        if (total < TRACE_THRESHOLD_MS && !forced) return;
        const state = limits.get(ctx) ?? { last: null, skipped: 0 };
        limits.set(ctx, state);
        const at = now();
        // Une lecture forcée est une mesure voulue : elle passe l'écart ; une lecture lente ne passe pas.
        if (!forced && state.last !== null && at - state.last < TRACE_MIN_GAP_MS && at >= state.last) { state.skipped += 1; return; }
        const line = traceLine(total, stages, counts, state.skipped);
        state.last = at;
        state.skipped = 0;
        (deps.write ?? defaultWrite)(ctx, line);
      } catch { /* idem */ }
    },
  };
}
