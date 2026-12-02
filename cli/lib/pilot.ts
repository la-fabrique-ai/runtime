// La session du Pilote : le terminal `agent` du container de contrôle, où
// l'humain prépare ses tickets (spec §6.8). Seul l'humain y écrit (décision
// 31) : `forge pilot` (son geste), `forge comments` (son geste : une ligne
// avec un ticket et un nombre de commentaires des pairs), `forge briefs push`
// (son geste : une ligne avec un jeu de briefs et un nombre de tickets qu'un
// changement touche, jamais un chemin ni un texte), `forge init` (son geste :
// une ligne qui nomme le brief qu'il vient d'écrire, par `forge pilot --brief`)
// et `forge notify` (le surveillant de mémoire), rien d'autre ; aucune question de développeur,
// aucun message de l'orchestrateur.
import type { Context } from "./context.ts";
import { sessionState, startSession } from "./hc-session.ts";
import { CONTROL } from "./project.ts";

export const PILOT_INSTRUCTION = "[forge] You are the Pilot of this project. Read /workspace/notes.md if it exists; if it says nothing of this human and there is no ticket, this is your first meeting (your prompt says how to start it); then wait for the human.";

// Seules ces sessions sont mortes ou absentes : on en lance une. Une session
// vivante (blocked : elle attend l'humain à son écran ; unknown : un état
// illisible, ou pas encore annoncé) n'est jamais coupée, sauf `fresh`.
const DEAD: readonly string[] = ["none", "exited", "lost"];

// La session du Pilote, lancée si elle ne tourne pas (jamais lancée, sortie,
// perdue après un redémarrage de l'hôte) ou si `fresh` le demande (un contexte
// vidé entre deux tickets, décision 9).
// Une session vivante, qu'on ne coupe pas.
export async function pilotRunning(ctx: Context): Promise<boolean> {
  return !DEAD.includes(await sessionState(ctx, CONTROL));
}

export async function ensurePilot(ctx: Context, opts: { fresh?: boolean } = {}): Promise<"started" | "running"> {
  if (!opts.fresh && !DEAD.includes(await sessionState(ctx, CONTROL))) return "running";
  await startSession(ctx, { name: CONTROL }, null, PILOT_INSTRUCTION, { cwd: "/workspace", permissionMode: "auto" });
  return "started";
}
