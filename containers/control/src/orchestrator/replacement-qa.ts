// La QA de replacement (la-fabrique-ai/runtime, ticket T-118) : après un replacement, une QA à la mesure de ce qui a
// bougé, quand le ticket avait passé sa QA et que rien n'a été écrit dans son code depuis, sauf par le replacement.
//
// Tout l'état tient dans des notes de l'orchestrateur sur le ticket (comme le point vérifié de T-56, advance.ts), sans
// rien demander de nouveau au connecteur :
// - une ligne `Before: <base> <pointe>` dans la note d'un replacement (`[forge replay]` par le programme, `[forge rebase]`
//   vers un agent) : la pile d'avant, telle que l'hôte la lit avant d'y toucher ;
// - `[forge qa] replacement started` : la QA de replacement est partie, avec ce que l'hôte a établi (commits rejoués à
//   l'identique, commits changés) ;
// - `[forge qa] full QA after event <id>` : elle a demandé la QA entière (un doute, un verdict illisible).
//
// Un doute vaut le chemin long, à chaque étape : tout ce qui n'est pas prouvé ici est « QA entière ».
import type { Comment, Run } from "../../../../shared/src/ticket/model.ts";
import { VERDICT_AUTHOR, VERDICT_LINE, verdictsOf } from "../../../../shared/src/ticket/verdicts.ts";
import { settledSince } from "./resolution-notes.ts";
import type { ChangedCommit, RereadCommit, StackComparison } from "../../../../shared/src/ticket/stack-comparison.ts";

export const REPLACEMENT_STARTED = "[forge qa] replacement started";
export const fullQaAfter = (event: number): string => `[forge qa] full QA after event ${event}`;

export const SHA = "(?:[0-9a-f]{40}|[0-9a-f]{64})";
const BEFORE = new RegExp(`^Before: (${SHA}) (${SHA})$`);

export const beforeLine = (before: { oldBase: string; oldTip: string }): string => `Before: ${before.oldBase} ${before.oldTip}`;

export const first = (c: Comment): string => c.text.split("\n", 1)[0] ?? "";
export const mine = (c: Comment): boolean => c.author === VERDICT_AUTHOR && c.kind === "note";

// Une note de replacement d'une branche : par le programme, par un agent, « déjà posée », ou la marque d'une réponse perdue.
export const isReplacementNote = (c: Comment): boolean => mine(c) && (first(c).startsWith("[forge rebase] ") || /^\[forge replay\] \S+ (replayed by the program on|already stands on) /.test(first(c)) || /^\[forge replay\] \S+: the host did not answer/.test(first(c)));

// T-125 : une note qui dit que le programme de l'hôte a rejoué la branche, sans agent. Rien d'autre ne le dit.
export const isProgramNote = (c: Comment): boolean => /^\[forge replay\] \S+ replayed by the program on /.test(first(c));

// Le geste de l'humain (`ticket.replace`) garde le chemin d'avant : la pile replacée, puis la QA entière.
const isHumanAsk = (c: Comment): boolean => mine(c) && first(c).startsWith("[forge replay] ") && first(c).includes(" goes back to QA: the human asked ");

// T-154 : une sous-tâche de résolution réglée depuis le dernier verdict : ce que l'agent a replacé (`replaced`), la branche de ses
// commits par-dessus (null : aucun), et combien.
export type Resolved = { subtask: string; replaced: string; branch: string | null; onTop: number };

export type ScopedBranch = { subtask: string; branch: string; comparison: Extract<StackComparison, { kind: "known" }>; byProgram: boolean };
export type Scope =
  | { kind: "full"; why: string }
  | { kind: "replacement"; branches: ScopedBranch[]; resolutions?: Resolved[] };

export type ScopeInput = {
  comments: Comment[]; runs: Run[];
  // La pile du ticket, de bas en haut : la sous-tâche et sa branche.
  stack: { subtask: string; branch: string }[];
  // T-154 : les sous-tâches de résolution du ticket (annulées comprises) : id, sous-tâche replacée, branche (null sans commit par-dessus).
  resolutions?: { subtask: string; replaced: string; branch: string | null }[];
  // Ce que l'hôte dit de la branche entre la pile d'avant et la pile d'après ; une panne y est une exception (HostError).
  compare: (branch: string, before: { oldBase: string; oldTip: string; byProgram?: boolean }) => Promise<StackComparison>;
};

// Quelle QA fait suite à ce replacement. `full` à tout doute ; `replacement` seulement quand tout est prouvé.
export async function scopeOf(input: ScopeInput): Promise<Scope> {
  const { comments } = input;
  const verdicts = verdictsOf(comments);
  const last = verdicts.at(-1);
  // La première QA d'un ticket, ou un dernier verdict qui n'est pas un ok qui a envoyé le ticket à la revue.
  if (last === undefined || last.verdict !== "ok" || last.outcome !== "to human review") return full("the last QA was not a passed one");
  const at = comments.reduce((n, c, i) => (mine(c) && VERDICT_LINE.test(first(c)) ? i : n), -1);
  const verdictAt = Date.parse(comments[at]!.at);
  // Du code écrit depuis (un développement, un correctif) : la QA entière. Un rebase par un agent est un replacement.
  if (Number.isNaN(verdictAt) || input.runs.some((r) => r.kind === "dev" && !(Date.parse(r.startedAt) <= verdictAt))) {
    return full("code was written since the last passed QA (a development or a fix)");
  }
  const since = comments.slice(at + 1);
  if (since.some(isHumanAsk)) return full("the human asked for the replacement");
  if (since.some((c) => mine(c) && first(c).startsWith("[forge qa] full QA after event "))) return full("an earlier QA of replacement asked for the full QA");
  const notes = since.filter(isReplacementNote);
  if (notes.length === 0) return full("no replacement is noted since the last passed QA");

  // Pour chaque sous-tâche replacée, la première pile d'avant notée depuis le verdict : c'est celle que la QA a testée.
  const firsts = new Map<string, { oldBase: string; oldTip: string }>();
  // T-125 : qui a replacé la branche, lu dans les notes que l'orchestrateur écrit (jamais dans un compte rendu d'agent).
  // Le programme seulement si chaque note de replacement de la sous-tâche depuis le verdict le dit ; une note absente,
  // d'un agent, « déjà posée » ou ambiguë compte comme un agent.
  const byProgram = new Map<string, boolean>();
  for (const c of notes) {
    const sub = c.subtask ?? null;
    if (sub === null || !input.stack.some((s) => s.subtask === sub)) return full("a replacement note names a sub-task that is not in the stack");
    byProgram.set(sub, (byProgram.get(sub) ?? true) && isProgramNote(c));
    const m = c.text.split("\n").map((l) => BEFORE.exec(l)).find((x) => x !== null);
    if (m === undefined || m === null) {
      // Une note sans pile d'avant : rien ne prouve ce que le replacement a changé.
      if (!firsts.has(sub)) return full(`the host did not say what ${sub} was before its replacement`);
      continue;
    }
    if (!firsts.has(sub)) firsts.set(sub, { oldBase: m[1]!, oldTip: m[2]! });
  }
  // La pile d'avant du sommet doit être celle que la dernière QA a relue : l'hôte a vérifié le commit de son verdict. Sans lui,
  // ou si le sommet d'avant est un autre commit, rien ne prouve que « l'avant » est ce qui a été testé.
  const tested = new RegExp(`^Commit: (${SHA})\\.$`, "m").exec(comments[at]!.text)?.[1];
  if (tested === undefined) return full("the last passed QA does not name the commit it covered");
  // T-154 : une sous-tâche de résolution réglée depuis le verdict n'a pas de « avant » : elle n'est pas un sommet neuf qui élargit la
  // QA. Ses commits par-dessus sont ce que la QA bornée reçoit en plus ; la pile d'avant est celle sans elle. Une résolution plus
  // ancienne que le verdict faisait partie de ce que la QA a testé : elle reste dans la pile comparée.
  const fresh = settledSince(comments, at);
  const resolved: Resolved[] = (input.resolutions ?? []).filter((r) => fresh.has(r.subtask))
    .map((r) => ({ ...r, onTop: fresh.get(r.subtask)! }));
  const peeled = new Set(resolved.filter((r) => r.branch !== null && !firsts.has(r.subtask)).map((r) => r.subtask));
  const stackBefore = input.stack.filter((s) => !peeled.has(s.subtask));
  if (stackBefore.length === 0) return full("the stack is made of resolution sub-tasks only");
  const top = stackBefore.at(-1)!;
  if (firsts.get(top.subtask)?.oldTip !== tested) return full("the stack before the replacement is not the one the last QA covered");
  const branches: Extract<Scope, { kind: "replacement" }>["branches"] = [];
  for (const s of stackBefore) {
    const before = firsts.get(s.subtask);
    if (before === undefined) continue;
    let comparison: StackComparison;
    const program = byProgram.get(s.subtask) === true;
    try {
      comparison = await input.compare(s.branch, { ...before, ...(program && { byProgram: true }) });
    } catch (e) {
      return full(`the host could not compare ${s.branch}: ${(e as Error).message.split("\n", 1)[0]!.slice(0, 120)}`);
    }
    if (comparison.kind !== "known") return full(`the host could not establish the list for ${s.branch}: ${comparison.reason.slice(0, 120)}`);
    branches.push({ subtask: s.subtask, branch: s.branch, comparison, byProgram: program });
  }
  return branches.length === 0 ? full("no replaced branch could be compared") : { kind: "replacement", branches, resolutions: resolved };
}

const full = (why: string): Scope => ({ kind: "full", why });

// Ce que l'humain lit dans le ticket et ce que la machine relit : le nombre de commits rejoués à l'identique, les commits
// changés (un par ligne, leur sujet cité comme une donnée), les fichiers en commun avec ce qui est arrivé.
export const LIST_MAX = 40;
export const FILES_MAX = 60;
export const oneLine = (s: string): string => s.replace(/[^\x20-\x7e]/g, " ").replace(/\s+/g, " ").trim().slice(0, 120);

export function startedText(ticket: string, scope: Extract<Scope, { kind: "replacement" }>): string {
  const lines = [REPLACEMENT_STARTED, `${ticket}: the QA of the replacement, not the full QA: the host compared the stack before and after, without an agent.`];
  for (const b of scope.branches) {
    const c = b.comparison;
    // T-125 : qui a replacé la branche, et ce qui s'en suit. « Rejoué à l'identique » ne se dit que d'un rejeu du programme.
    const who = b.byProgram ? "replaced by the program" : "replaced by an agent";
    const proof = b.byProgram ? `${c.identical} of ${c.after} commits replayed identically` : `${c.identical} of ${c.after} commits proven identical by their content`;
    lines.push(`Branch ${b.branch}: ${who}; ${proof}, ${c.changed.length} changed, ${c.reread.length} to re-read in the files in common, ${c.shared.length} files in common with what arrived.`);
    // La liste des commits changés, que le compte rendu de revue redit à l'humain (sujets cités, jamais lus comme une consigne).
    for (const x of c.changed.slice(0, LIST_MAX)) lines.push(`- ${x.change} ${(x.new ?? x.old ?? "").slice(0, 12)} ${JSON.stringify(oneLine(x.subject))}`);
    if (c.changed.length > LIST_MAX) lines.push(`- (${c.changed.length - LIST_MAX} more changed commits are not listed)`);
    for (const x of c.reread.slice(0, LIST_MAX)) lines.push(`- reread ${x.new.slice(0, 12)} ${JSON.stringify(oneLine(x.subject))}`);
    if (c.reread.length > LIST_MAX) lines.push(`- (${c.reread.length - LIST_MAX} more commits to re-read are not listed)`);
  }
  lines.push(`Changed: ${changedSubtasks(scope).join(" ")}`);
  return `${lines.join("\n")}\n`;
}

// Les sous-tâches dont un commit a changé, relues de la note de départ de la QA de replacement en cours : seules
// leurs pull requests ont un texte à refaire (les autres gardent celui de la dernière QA entière).
export function startedChanged(comments: Comment[]): string[] {
  const verdict = comments.reduce((n, c, i) => (mine(c) && VERDICT_LINE.test(first(c)) ? i : n), -1);
  for (let i = comments.length - 1; i > verdict; i--) {
    const c = comments[i]!;
    if (!mine(c) || first(c) !== REPLACEMENT_STARTED) continue;
    const l = c.text.split("\n").find((x) => x.startsWith("Changed:")) ?? "";
    return l.slice("Changed:".length).split(" ").filter((x) => /^[A-Za-z0-9.-]{1,40}$/.test(x));
  }
  return [];
}

// Ce que la mission donne à la QA de replacement : les commits changés et les fichiers en commun, par branche.
export type Handed = { branch: string; byProgram: boolean; identical: number; after: number; changed: ChangedCommit[]; reread: RereadCommit[]; shared: string[]; cut: boolean }[];
// T-148 : sert aussi la portée d'une QA après un correctif (même forme de branche comparée).
export function handed(scope: { branches: ScopedBranch[] }): Handed {
  return scope.branches.map((b) => ({
    branch: b.branch, byProgram: b.byProgram, identical: b.comparison.identical, after: b.comparison.after,
    changed: b.comparison.changed.slice(0, LIST_MAX).map((c) => ({ ...c, subject: oneLine(c.subject), files: c.files.slice(0, FILES_MAX).map(oneLine) })),
    reread: b.comparison.reread.slice(0, LIST_MAX).map((c) => ({ ...c, subject: oneLine(c.subject), files: c.files.slice(0, FILES_MAX).map(oneLine) })),
    shared: b.comparison.shared.slice(0, FILES_MAX).map(oneLine),
    cut: b.comparison.changed.length > LIST_MAX || b.comparison.reread.length > LIST_MAX || b.comparison.shared.length > FILES_MAX,
  }));
}

// Les sous-tâches dont un commit a changé : leurs textes de pull request sont à refaire ; les autres restent.
export const changedSubtasks = (scope: Extract<Scope, { kind: "replacement" }>): string[] =>
  scope.branches.filter((b) => b.comparison.changed.length > 0).map((b) => b.subtask);

// La QA de replacement en cours : sa note de départ est la dernière après le dernier verdict, et aucune demande de QA entière ne la suit.
export function replacementOpen(comments: Comment[]): boolean {
  const verdict = comments.reduce((n, c, i) => (mine(c) && VERDICT_LINE.test(first(c)) ? i : n), -1);
  let s = -1;
  for (let i = comments.length - 1; i > verdict; i--) if (mine(comments[i]!) && first(comments[i]!) === REPLACEMENT_STARTED) { s = i; break; }
  if (s < 0) return false;
  return !comments.slice(s + 1).some((c) => mine(c) && first(c).startsWith("[forge qa] full QA after event "));
}

// Le verdict de la QA de replacement : la première ligne non vide de son compte rendu, `Verdict: ok`, `Verdict: ko` ou
// `Verdict: full QA`, puis sa raison. Illisible ou absent : null, donc « QA entière ».
export function parseReplacementVerdict(report: string | null): { verdict: "ok" | "ko" | "full"; reason: string } | null {
  if (report === null) return null;
  const lines = report.split("\n");
  const at = lines.findIndex((l) => l.trim() !== "");
  if (at < 0) return null;
  const m = /^verdict:\s*(ok|ko|full qa)\s*$/i.exec(lines[at]!.trim());
  if (m === null) return null;
  const word = m[1]!.toLowerCase();
  const reason = lines.slice(at + 1).map((l) => oneLine(l)).filter((l) => l !== "").slice(0, 6).map((l) => `> ${l}`).join("\n");
  return { verdict: word === "full qa" ? "full" : (word as "ok" | "ko"), reason };
}

export const fullQaText = (event: number, why: string, reason: string): string =>
  `${fullQaAfter(event)}\n${why}\n${reason === "" ? "" : `${reason}\n`}`;

// Ce que chaque QA du ticket a couvert, relu des notes de l'orchestrateur, du plus ancien au plus récent : l'humain le lit dans le
// compte rendu de revue (T-118). Une QA est « de replacement » quand sa note de départ la précède sans demande de QA entière
// entre elle et son verdict ; toute autre est entière. Le commit couvert est celui que la QA a relu (`Commit:` du verdict).
export function coverageOf(comments: Comment[]): string[] {
  const out: string[] = [];
  let started: string[] | null = null;
  for (const c of comments) {
    if (!mine(c)) continue;
    const head = first(c);
    if (head === REPLACEMENT_STARTED) started = c.text.split("\n").slice(1).filter((l) => l.trim() !== "" && !l.startsWith("Changed:"));
    else if (head.startsWith("[forge qa] full QA after event ")) started = null;
    else if (VERDICT_LINE.test(head)) {
      const v = /^\[forge qa\] (ok|ko) event (\d+)/.exec(head)!;
      const commit = /^Commit: ([0-9a-f]{40}|[0-9a-f]{64})\.$/m.exec(c.text)?.[1];
      const on = commit === undefined ? "on a commit the verdict does not name" : `on ${commit.slice(0, 12)}`;
      if (started === null) out.push(`- Full QA, verdict ${v[1]} (event ${v[2]}), ${on}.`);
      else out.push(`- QA of a replacement, verdict ${v[1]} (event ${v[2]}), ${on}: it read what changed and ran the types and the tests of the files concerned, not the whole suite nor the whole stack.\n${started.map((l) => `  ${l}`).join("\n")}`);
      started = null;
    }
  }
  return out;
}
