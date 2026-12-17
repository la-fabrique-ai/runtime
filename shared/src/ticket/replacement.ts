// Ce que le ticket dit d'un replacement de pile (T-42) : l'orchestrateur écrit
// une note (auteur `orchestrator`, genre `note`) par branche, dont la première
// ligne commence par `[forge replay]` (replacée par le programme de l'hôte, ou
// déjà posée sur sa base) ou `[forge rebase]` (renvoyée à un agent, avec la
// raison). `forge ticket` et la console les relisent ici, de la même façon.
// Un hôte ou un adaptateur d'avant n'en écrit pas : la liste est vide.
export type Replacement = { subtask: string | null; by: "program" | "agent"; line: string };

const PROGRAM = "[forge replay] ";
const AGENT = "[forge rebase] ";

// Les replacements d'un ticket, du plus ancien au plus récent.
export function replacementsOf(comments: readonly { author: string; kind: string; subtask?: string | null; text: string }[]): Replacement[] {
  const out: Replacement[] = [];
  for (const c of comments) {
    if (c.author !== "orchestrator" || c.kind !== "note") continue;
    const first = c.text.split("\n", 1)[0] ?? "";
    const by = first.startsWith(PROGRAM) ? "program" : first.startsWith(AGENT) ? "agent" : null;
    if (by === null) continue;
    out.push({ subtask: c.subtask ?? null, by, line: first.slice(by === "program" ? PROGRAM.length : AGENT.length) });
  }
  return out;
}
