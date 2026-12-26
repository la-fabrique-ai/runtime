// La correspondance un pour un que `forge ship` donne à l'hôte (T-74.3) : pour une
// branche livrée, dans l'ordre, l'identifiant de chaque commit de l'équipe et
// celui du commit signé qui le remplace. Elle est gardée dans le ticket, dans un
// commentaire de l'orchestrateur dont la première ligne est
// `[forge align] list: <dépôt> <branche> <N>` suivie d'une ligne `<équipe> <signé>`
// par paire ; le connecteur ne change pas. Rien de secret : des identifiants de
// commits que l'équipe a déjà. La liste vient du poste : un fait que personne n'a
// vérifié, que l'hôte compare à ses miroirs avant de bouger une branche.
//
// Ce que l'orchestrateur a fait de la liste se note à part, `[forge align] done:`
// ou `[forge align] refused:`, avec la pointe signée qu'elle portait : une liste
// réglée n'est plus redemandée à l'hôte ; une nouvelle livraison en donne une autre.
import type { Comment } from "./model.ts";

export type AlignList = { repository: string; branch: string; pairs: [string, string][] };

// Au plus : la limite de commits qu'une branche rejouée ou livrée tient.
export const ALIGN_PAIRS_MAX = 100;
export const ALIGN_LISTS_MAX = 100;
const OID = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;
const REPO = /^[A-Za-z0-9._-]{1,100}$/;
const BRANCH = /^agent\/[A-Z][A-Z0-9]*-[1-9][0-9]{0,8}\.[1-9][0-9]{0,8}$/;
const LIST_LINE = /^\[forge align\] list: (\S+) (\S+) ([1-9][0-9]{0,2})$/;
const SETTLED_LINE = /^\[forge align\] (done|refused): (\S+) (\S+) ([0-9a-f]{40}|[0-9a-f]{64})(?: (.*))?$/;
const PAIR_LINE = /^([0-9a-f]{40}|[0-9a-f]{64}) ([0-9a-f]{40}|[0-9a-f]{64})$/;

// Une liste lue sur le fil (poste, canal) : sa forme seule se vérifie ici.
export function parseAlignList(v: unknown): AlignList | string {
  if (typeof v !== "object" || v === null || Array.isArray(v)) return "an alignment must be {repository, branch, pairs}";
  const o = v as Record<string, unknown>;
  if (Object.keys(o).some((k) => k !== "repository" && k !== "branch" && k !== "pairs")) return "an alignment must be {repository, branch, pairs}";
  if (typeof o.repository !== "string" || !REPO.test(o.repository)) return "an alignment's repository is not a repository name";
  if (typeof o.branch !== "string" || !BRANCH.test(o.branch)) return "an alignment's branch must be agent/<sub-task>";
  const pairs = o.pairs;
  if (!Array.isArray(pairs) || pairs.length === 0 || pairs.length > ALIGN_PAIRS_MAX) return `an alignment holds 1 to ${ALIGN_PAIRS_MAX} pairs`;
  const out: [string, string][] = [];
  for (const p of pairs) {
    if (!Array.isArray(p) || p.length !== 2 || typeof p[0] !== "string" || typeof p[1] !== "string" || !OID.test(p[0]) || !OID.test(p[1])) {
      return "a pair is [team commit id, signed commit id]";
    }
    out.push([p[0], p[1]]);
  }
  return { repository: o.repository, branch: o.branch, pairs: out };
}

export const alignListText = (l: AlignList): string =>
  `[forge align] list: ${l.repository} ${l.branch} ${l.pairs.length}\n${l.pairs.map(([a, b]) => `${a} ${b}`).join("\n")}\n`;

export const alignSettledText = (kind: "done" | "refused", repository: string, branch: string, signedTip: string, why?: string): string =>
  `[forge align] ${kind}: ${repository} ${branch} ${signedTip}${why ? ` ${why.replace(/\s+/g, " ").slice(0, 300)}` : ""}\n`;

const key = (repository: string, branch: string) => `${repository} ${branch}`;
export const signedTipOf = (l: AlignList): string => l.pairs.at(-1)![1];

// La dernière liste de chaque (dépôt, branche), dans l'ordre où elles ont été données.
export function alignListsOf(comments: Comment[]): AlignList[] {
  const last = new Map<string, AlignList>();
  for (const c of comments) {
    if (c.author !== "orchestrator" || c.kind !== "note") continue;
    const lines = c.text.split("\n");
    const head = LIST_LINE.exec(lines[0] ?? "");
    if (!head) continue;
    const n = Number(head[3]);
    const pairs: [string, string][] = [];
    for (const line of lines.slice(1, 1 + n)) {
      const m = PAIR_LINE.exec(line);
      if (!m) break;
      pairs.push([m[1]!, m[2]!]);
    }
    if (pairs.length !== n || n > ALIGN_PAIRS_MAX) continue;
    const list = parseAlignList({ repository: head[1], branch: head[2], pairs });
    if (typeof list === "string") continue;
    last.set(key(list.repository, list.branch), list);
  }
  return [...last.values()];
}

// Les listes réglées, par (dépôt, branche) : la pointe signée de celle qui l'a été.
export function alignSettledOf(comments: Comment[]): Map<string, Set<string>> {
  const out = new Map<string, Set<string>>();
  for (const c of comments) {
    if (c.author !== "orchestrator" || c.kind !== "note") continue;
    const m = SETTLED_LINE.exec(c.text.split("\n", 1)[0] ?? "");
    if (!m) continue;
    const k = key(m[2]!, m[3]!);
    out.set(k, (out.get(k) ?? new Set<string>()).add(m[4]!));
  }
  return out;
}

// Les listes qu'il reste à présenter à l'hôte, par dépôt.
export function pendingAlignments(comments: Comment[]): Map<string, AlignList[]> {
  const settled = alignSettledOf(comments);
  const out = new Map<string, AlignList[]>();
  for (const l of alignListsOf(comments)) {
    if (settled.get(key(l.repository, l.branch))?.has(signedTipOf(l))) continue;
    out.set(l.repository, [...(out.get(l.repository) ?? []), l]);
  }
  return out;
}

// Ce que `forge ship` montre : le compte seul, « N commits, N signés ».
export const alignCount = (l: AlignList): string => `${l.pairs.length} commit${l.pairs.length === 1 ? "" : "s"}, ${l.pairs.length} signed`;
