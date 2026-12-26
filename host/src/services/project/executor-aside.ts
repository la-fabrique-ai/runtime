// Un exécuteur refait parce qu'il perdait ses missions (T-183) : la mémoire que l'instance recréée n'a plus.
//
// Trois états (shared/src/container-api/aside.ts), tous écrits par l'hôte seul, sur la demande du canal de l'orchestrateur :
//  - `redo` : la marque de préparation `redo` avec `why: "ordered"` (clé d'instance, comme le reste de la préparation) ;
//  - `human` : la marque `failed` avec `why: "lost"` (même effet qu'une préparation en échec : aucune mission) ;
//  - `redone` : un fichier de l'hôte, un par exécuteur, écrit quand l'exécuteur ordonné est recréé, et retiré quand une mission finit
//    normalement (rendue, sans objet, rendue avec une question) ou que l'exécuteur est écarté pour l'humain.
// Un nom d'exécuteur est un nom de fichier : celui de forge, rien d'autre. Rien ici ne lit ni n'écrit dans /workspace.
import { chmodSync, lstatSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { ASIDE_REASONS, type AsideReason, type AsideState } from "../../../../shared/src/container-api/aside.ts";
import type { PrepareMark } from "../../../../shared/src/workstation-api/prepare-script.ts";
import { executorAsideDir } from "../config/paths.ts";

export type Redone = { reason: AsideReason; at: string };

const EXECUTOR = /^agent-executor-[1-9][0-9]*$/;
const fileOf = (name: string): string | null => (EXECUTOR.test(name) ? join(executorAsideDir(), `${name}.json`) : null);

export function recordRedone(name: string, reason: AsideReason, at: string): void {
  const file = fileOf(name);
  if (file === null) return;
  mkdirSync(executorAsideDir(), { recursive: true, mode: 0o700 });
  chmodSync(executorAsideDir(), 0o700);
  writeFileSync(file, JSON.stringify({ reason, at } satisfies Redone), { mode: 0o600 });
}

export function dropRedone(name: string): void {
  const file = fileOf(name);
  if (file !== null) rmSync(file, { force: true });
}

// Ce que l'hôte garde, relu fermé : un fichier illisible vaut « rien » (l'orchestrateur, lui, retombe sur deux pertes).
export function readRedone(name: string): Redone | null {
  const file = fileOf(name);
  if (file === null) return null;
  const st = lstatSync(file, { throwIfNoEntry: false });
  if (st === undefined || !st.isFile()) return null;
  try {
    const v = JSON.parse(readFileSync(file, "utf8").slice(0, 1024)) as Record<string, unknown>;
    if (typeof v.at !== "string" || Number.isNaN(Date.parse(v.at)) || !(ASIDE_REASONS as readonly unknown[]).includes(v.reason)) return null;
    return { reason: v.reason as AsideReason, at: v.at };
  } catch {
    return null;
  }
}

// L'état d'un exécuteur au regard de la règle des pertes, d'après sa marque et le fichier ; null : rien.
export function asideOf(name: string, mark: PrepareMark | "unreadable" | null): { state: AsideState; reason: AsideReason; since: string } | null {
  if (mark !== null && mark !== "unreadable") {
    if (mark.state === "redo" && mark.why === "ordered") return { state: "redo", reason: "lost-twice", since: mark.at };
    if (mark.state === "failed" && mark.why === "lost") return { state: "human", reason: "lost-after-redo", since: mark.at };
  }
  const redone = readRedone(name);
  return redone === null ? null : { state: "redone", reason: redone.reason, since: redone.at };
}
