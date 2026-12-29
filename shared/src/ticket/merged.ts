// Les sous-tâches dont la pull request est fusionnée (décision 50) : gardées
// dans le ticket, dans un commentaire de l'orchestrateur dont la première
// ligne est `[forge pr] merged: <sous-tâche>…`, comme les verdicts de QA. Le
// connecteur ne change pas. Une sous-tâche fusionnée sort de la pile.
import type { Comment } from "./model.ts";

export const MERGED_LINE = /^\[forge pr\] merged: ((?:[A-Za-z0-9.-]{1,40})(?: [A-Za-z0-9.-]{1,40})*)$/;

// L'union des sous-tâches fusionnées que nomment les commentaires de l'orchestrateur.
export function mergedOf(comments: Comment[]): Set<string> {
  const out = new Set<string>();
  for (const c of comments) {
    if (c.author !== "orchestrator" || c.kind !== "note") continue;
    const m = MERGED_LINE.exec(c.text.split("\n", 1)[0] ?? "");
    if (m) for (const id of m[1]!.split(" ")) out.add(id);
  }
  return out;
}

// Les commits de fusion que `forge sync` a lus sur GitHub (T-28) : ce qui prouve qu'une branche de base
// contient la PR, fusion, squash ou rebase (le commit qui a atterri dans la base). Une ligne
// `commit <sous-tâche> <oid>` après la première ; la première ligne ne change pas, un lecteur plus
// ancien l'ignore. Rien de secret : un identifiant de commit d'un dépôt déjà public pour l'équipe.
export const COMMIT_LINE = /^commit ([A-Za-z0-9.-]{1,40}) ([0-9a-f]{40})$/;
export const COMMITS_MAX = 8; // par sous-tâche : une PR n'a qu'un commit de fusion ; la marge couvre les PR rouvertes

export function commitsOf(comments: Comment[]): Map<string, string[]> {
  const out = new Map<string, string[]>();
  for (const c of comments) {
    if (c.author !== "orchestrator" || c.kind !== "note") continue;
    const lines = c.text.split("\n");
    if (!MERGED_LINE.test(lines[0] ?? "")) continue;
    for (const line of lines.slice(1)) {
      const m = COMMIT_LINE.exec(line);
      if (!m) continue;
      const have = out.get(m[1]!) ?? [];
      if (!have.includes(m[2]!) && have.length < COMMITS_MAX) out.set(m[1]!, [...have, m[2]!]);
    }
  }
  return out;
}

// La façon dont la note a été écrite (T-220), une ligne `proof <qui>` après la première : `host` (écrite après l'épreuve de l'hôte,
// elle vaut preuve partout), `human` (l'humain a fermé le ticket sur sa parole, sans preuve : son message le dit), `poster` (sur
// la seule parole du poste : l'hôte la reprouve avant qu'un ticket passe à « terminé »). Une note sans marque (celles d'avant) se
// lit comme `poster`. Un lecteur plus ancien ignore la ligne.
export const PROOF_LINE = /^proof (host|human|poster)$/;
export type MergedProof = "host" | "human" | "poster";

// Les sous-tâches dont une note de fusion vaut preuve : écrite après l'épreuve de l'hôte, ou sur la parole de l'humain.
export function provenOf(comments: Comment[]): Set<string> {
  const out = new Set<string>();
  for (const c of comments) {
    if (c.author !== "orchestrator" || c.kind !== "note") continue;
    const lines = c.text.split("\n");
    const m = MERGED_LINE.exec(lines[0] ?? "");
    if (!m) continue;
    const mark = lines.slice(1).map((l) => PROOF_LINE.exec(l)?.[1]).find((x) => x !== undefined);
    if (mark === "host" || mark === "human") for (const id of m[1]!.split(" ")) out.add(id);
  }
  return out;
}

// `extra` : des lignes lisibles après la marque (ce que l'humain a fermé sans preuve) ; aucune ne ressemble à une autre ligne reconnue.
export function mergedText(ids: string[], commits: Map<string, string[]> = new Map(), proof?: MergedProof, extra: string[] = []): string {
  const lines = [`[forge pr] merged: ${ids.join(" ")}`];
  if (proof !== undefined) lines.push(`proof ${proof}`);
  lines.push(...extra);
  for (const [id, oids] of commits) for (const oid of oids) lines.push(`commit ${id} ${oid}`);
  return `${lines.join("\n")}\n`;
}
