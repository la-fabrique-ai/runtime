// Le compte des pannes d'une mission (T-138), gardé sur le ticket : rien de neuf dans le connecteur, des
// commentaires `note` que l'orchestrateur écrit (auteur `orchestrator`), reconnus à leur première ligne,
// comme `[forge qa]` ; un adaptateur qui ne sait rien de cela les garde comme des notes.
//
// - `[forge lost] <mission> <genre> <exécuteur> <heure>` : une mission perdue. `<mission>` : l'id de la
//   sous-tâche, ou `qa` pour la QA du ticket. Un code, un exécuteur et une heure, jamais un texte d'agent
//   ni rien lu de l'écran, de la transcription ou de la ligne d'état d'une session.
// - `[forge lost-aside] <mission> <genre> <exécuteur> <heure>` (T-183) : cette panne-là est mise de côté : l'exécuteur qui la subissait
//   perdait toutes ses missions, la faute n'est pas à la sous-tâche, qui ne la compte plus. Mêmes champs que la panne qu'elle retire,
//   écrite par l'orchestrateur seul, jamais un texte d'agent.
// - `[forge lost-reset]` : le geste « Retry what is stuck » de l'humain, qui remet le compte à zéro : seules
//   les pannes écrites après la dernière remise comptent.
//
// Seul un commentaire de l'auteur `orchestrator` compte : le Pilote (`pilot`), un pair ou l'humain ne
// peuvent pas écrire une panne ni une remise à zéro.
import { isExecutorName, isSubtaskId, type Comment } from "./model.ts";

export const LOST_AUTHOR = "orchestrator";
// Les genres de panne : l'exécuteur ou la session perdus, un tour fini sans rendre la mission, une session
// qui ne consomme rien, une session figée, une erreur de l'agent dont les relances n'ont pas suffi.
export const LOST_KINDS = ["session-lost", "unreturned", "idle", "stalled", "error"] as const;
export type LostKind = (typeof LOST_KINDS)[number];
export const LOST_RESET = "[forge lost-reset]";

// `qa` : la QA du ticket (une seule à la fois) ; sinon l'id d'une sous-tâche.
export type LostMission = "qa" | string;
export type Lost = { mission: LostMission; kind: LostKind; executor: string; at: string };

const LINE = /^\[forge lost\] (qa|T-[0-9]+\.[0-9]+) ([a-z-]+) ([A-Za-z0-9_.-]{1,64}) ([0-9T:.Z-]{20,30})$/;

export const lostText = (l: Lost): string => `[forge lost] ${l.mission} ${l.kind} ${l.executor} ${l.at}`;
export const lostAsideText = (l: Lost): string => `[forge lost-aside] ${l.mission} ${l.kind} ${l.executor} ${l.at}`;
const ASIDE_LINE = /^\[forge lost-aside\] (qa|T-[0-9]+\.[0-9]+) ([a-z-]+) ([A-Za-z0-9_.-]{1,64}) ([0-9T:.Z-]{20,30})$/;

// Les pannes d'une mission écrites depuis la dernière remise à zéro du ticket, de la plus ancienne à la plus récente.
export function lostOf(comments: Comment[], mission?: LostMission): Lost[] {
  let out: Lost[] = [];
  // Les pannes mises de côté depuis la dernière remise à zéro (T-183) : retirées du compte, d'où qu'elles aient été écrites.
  let aside = new Set<string>();
  for (const c of comments) {
    if (c.author !== LOST_AUTHOR || c.kind !== "note") continue;
    const first = c.text.split("\n", 1)[0] ?? "";
    if (first === LOST_RESET) {
      out = [];
      aside = new Set();
      continue;
    }
    const a = ASIDE_LINE.exec(first);
    if (a) {
      aside.add(`${a[1]} ${a[2]} ${a[3]} ${a[4]}`);
      continue;
    }
    const m = LINE.exec(first);
    if (!m || !(LOST_KINDS as readonly string[]).includes(m[2]!)) continue;
    if (m[1] !== "qa" && !isSubtaskId(m[1])) continue;
    if (!isExecutorName(m[3]!) || Number.isNaN(Date.parse(m[4]!))) continue;
    out.push({ mission: m[1]!, kind: m[2] as LostKind, executor: m[3]!, at: m[4]! });
  }
  out = out.filter((l) => !aside.has(`${l.mission} ${l.kind} ${l.executor} ${l.at}`));
  return mission === undefined ? out : out.filter((l) => l.mission === mission);
}
