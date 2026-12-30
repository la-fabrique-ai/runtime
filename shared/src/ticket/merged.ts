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
// T-239 : `pr` (lue sur la pull request que forge a ouverte, après les deux contrôles de l'hôte dans son miroir) vaut preuve partout
// comme `host`. Un lecteur d'avant ne connaît pas ce mot : il lit la note comme une note sans marque (`poster`) et la reprouve, sans erreur.
export const PROOF_LINE = /^proof (host|human|poster|pr)$/;
export type MergedProof = "host" | "human" | "poster" | "pr";

// Les sous-tâches dont une note de fusion vaut preuve : écrite après l'épreuve de l'hôte, ou sur la parole de l'humain.
export function provenOf(comments: Comment[]): Set<string> {
  const out = new Set<string>();
  for (const c of comments) {
    if (c.author !== "orchestrator" || c.kind !== "note") continue;
    const lines = c.text.split("\n");
    const m = MERGED_LINE.exec(lines[0] ?? "");
    if (!m) continue;
    const mark = lines.slice(1).map((l) => PROOF_LINE.exec(l)?.[1]).find((x) => x !== undefined);
    if (mark === "host" || mark === "human" || mark === "pr") for (const id of m[1]!.split(" ")) out.add(id);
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

// T-239 : le travail non livré. Une sous-tâche dont la pull request est fusionnée, alors que l'équipe a des commits que la pull request n'avait
// pas à sa fusion : une note de l'orchestrateur dont la première ligne est `[forge pr] leftover: <sous-tâche> <nombre>`, puis une ligne
// `ids <identifiant court>…` (au plus LEFTOVER_IDS_MAX, 12 chiffres hexadécimaux, jamais le texte d'un commit). Ce n'est pas une note de fusion :
// un lecteur d'avant la lit comme une note quelconque du journal, sans erreur ; aucune valeur d'un champ fermé n'est ajoutée. La plus récente
// de chaque sous-tâche fait foi.
export const LEFTOVER_LINE = /^\[forge pr\] leftover: ([A-Za-z0-9.-]{1,40}) (\d{1,6})$/;
export const LEFTOVER_IDS_LINE = /^ids((?: [0-9a-f]{12}){0,10})$/;
export const LEFTOVER_IDS_MAX = 10;
export type Leftover = { count: number; ids: string[] };

export function leftoverOf(comments: Comment[]): Map<string, Leftover> {
  const out = new Map<string, Leftover>();
  for (const c of comments) {
    if (c.author !== "orchestrator" || c.kind !== "note") continue;
    const lines = c.text.split("\n");
    const m = LEFTOVER_LINE.exec(lines[0] ?? "");
    if (!m) continue;
    const ids = LEFTOVER_IDS_LINE.exec(lines[1] ?? "")?.[1]?.split(" ").filter((x) => x !== "") ?? [];
    out.set(m[1]!, { count: Number(m[2]), ids });
  }
  return out;
}

export const leftoverText = (subtask: string, l: Leftover): string =>
  `[forge pr] leftover: ${subtask} ${l.count}\nids${l.ids.slice(0, LEFTOVER_IDS_MAX).map((i) => ` ${i}`).join("")}\n` +
  `${l.count} commit${l.count === 1 ? "" : "s"} of the team ${l.count === 1 ? "is" : "are"} not in the merged pull request: the sub-task is merged, the ticket is not closed.\n`;

// Une sous-tâche d'implémentation vivante de `subtasks` a du travail non livré (T-239) : le ticket ne se ferme pas de lui-même.
export const hasLeftover = (subtasks: { id: string; kind: string; status: string }[], comments: Comment[]): boolean => {
  const left = leftoverOf(comments);
  return subtasks.some((s) => s.kind === "implementation" && s.status !== "cancelled" && (left.get(s.id)?.count ?? 0) > 0);
};
