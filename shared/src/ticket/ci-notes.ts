// Ce que l'orchestrateur retient, dans le ticket, de la vérification de CI avant la QA (T-127.3) : une note par résultat,
// que le tour relit (sa décision, les trois rouges de suite, un résultat gardé après un replacement) et que le compte
// rendu de relecture dit à l'humain.
//
// Où le résultat se range : côté contrôle, dans des notes de l'orchestrateur (auteur `orchestrator`, genre `note`), la
// seule voie d'écriture d'un commentaire que le code d'un exécuteur n'a pas (ses comptes rendus sont des commentaires
// d'un autre genre et d'un autre auteur). Un exécuteur ne peut donc ni se déclarer vert ni déclarer la base rouge. Le
// résultat lui-même vient de l'hôte (`ci-result`, établi sur le code de sortie) ; la note le recopie.
//
// La première ligne : `[forge ci] <genre> <branche>`, puis des lignes `Commit: <sha>.`, `Base: <sha>.` (le commit de la
// base sur lequel la branche était posée, celui que `compare` de l'hôte lit comme « la pile d'avant »), `Exit code: <n>.`,
// `Reason: <timeout|breakdown>.`.
import { VERDICT_AUTHOR } from "./verdicts.ts";
import type { Comment } from "./model.ts";
import { notVerifiedLine, notVerifiedLines, type BranchCi, type NotVerifiedReason } from "./ci-unverified.ts";

export const CI_MARK = "[forge ci]";
// `green`, `red`, `unverified` : le résultat d'une branche ; `base-red`, `base-unverified`, `base-green` : celui de la base du ticket (le vert n'est écrit que pour effacer un rouge ou un non-vérifié
// d'avant, quand aucune note de branche ne le fait) ;
// `none` : le dépôt n'a pas de commande de CI ; `held` : trois rouges de suite, le ticket est retenu pour l'humain.
export const CI_KINDS = ["green", "red", "unverified", "base-red", "base-unverified", "base-green", "none", "held"] as const;
export type CiKind = (typeof CI_KINDS)[number];
// Le nombre de rouges de suite, sur une même branche, qui retient le ticket pour l'humain. Ce n'est pas le seuil de la QA
// (trois ko, `KO_LIMIT`) : les deux comptes sont séparés, et aucun n'est lu de l'autre.
export const CI_RED_LIMIT = 3;

const SHA = "(?:[0-9a-f]{40}|[0-9a-f]{64})";
const FIRST = new RegExp(`^\\[forge ci\\] (${CI_KINDS.join("|")})(?: (\\S{1,200}))?$`);

export type CiEntry = {
  kind: CiKind;
  // La branche (`agent/<sous-tâche>`), ou la base (`origin/<branche>`) pour `base-*` ; null pour `none`.
  branch: string | null;
  tip: string | null;
  base: string | null;
  reason: "timeout" | "breakdown" | null;
  exitCode: number | null;
};

export function ciNoteText(e: CiEntry): string {
  const lines = [`${CI_MARK} ${e.kind}${e.branch === null ? "" : ` ${e.branch}`}`];
  if (e.tip !== null) lines.push(`Commit: ${e.tip}.`);
  if (e.base !== null) lines.push(`Base: ${e.base}.`);
  if (e.exitCode !== null) lines.push(`Exit code: ${e.exitCode}.`);
  if (e.reason !== null) lines.push(`Reason: ${e.reason}.`);
  return `${lines.join("\n")}\n`;
}

// Les notes de CI d'un ticket, du plus ancien au plus récent. Une note qui n'est pas de l'orchestrateur, ou dont la forme
// n'est pas la sienne, n'est jamais lue.
export function ciEntries(comments: Comment[]): CiEntry[] {
  const out: CiEntry[] = [];
  for (const c of comments) {
    if (c.author !== VERDICT_AUTHOR || c.kind !== "note") continue;
    const lines = c.text.split("\n");
    const m = FIRST.exec(lines[0] ?? "");
    if (m === null) continue;
    const kind = m[1] as CiKind;
    const branch = m[2] ?? null;
    if ((kind === "none") !== (branch === null)) continue;
    const pick = (re: RegExp): string | null => lines.map((l) => re.exec(l)?.[1]).find((x) => x !== undefined) ?? null;
    const exit = pick(/^Exit code: (\d{1,3})\.$/);
    const reason = pick(/^Reason: (timeout|breakdown)\.$/);
    out.push({
      kind, branch,
      tip: pick(new RegExp(`^Commit: (${SHA})\\.$`)), base: pick(new RegExp(`^Base: (${SHA})\\.$`)),
      reason: reason as CiEntry["reason"], exitCode: exit === null ? null : Number(exit),
    });
  }
  return out;
}

// Les rouges de suite d'une branche : depuis son dernier vert ou sa dernière retenue (le compte repart de zéro après l'un
// et l'autre). Un « non vérifié » ne compte pas et ne rompt rien.
export function redStreak(entries: CiEntry[], branch: string): number {
  let n = 0;
  for (const e of entries) {
    if (e.branch !== branch) continue;
    if (e.kind === "red") n++;
    else if (e.kind === "green" || e.kind === "held") n = 0;
  }
  return n;
}

// La dernière note d'une branche (hors retenue), ou null.
export function lastEntry(entries: CiEntry[], branch: string): CiEntry | null {
  return entries.filter((e) => e.branch === branch && e.kind !== "held").at(-1) ?? null;
}

// Une note de la base du ticket (et non d'une branche).
const isBaseEntry = (e: CiEntry): boolean => e.kind === "base-red" || e.kind === "base-unverified" || e.kind === "base-green";

// La base que les notes tiennent encore pour celle du ticket : la dernière note de base, sauf si une note de branche plus
// récente prouve que cette base-là n'est plus la sienne.
function currentBase(entries: CiEntry[]): CiEntry | undefined {
  const lastBase = entries.findLastIndex(isBaseEntry);
  return entries.slice(lastBase + 1).some((e) => e.branch !== null && !isBaseEntry(e)) ? undefined : entries[lastBase];
}

// T-174 : l'état de chaque branche donnée, tel que l'hôte l'a établi (`forge ship` le lit). Un ticket sans note de CI : l'hôte
// n'a lancé la commande sur aucune branche (`not-run`).
export function ciBranchStates(comments: Comment[], branches: string[]): BranchCi[] {
  const entries = ciEntries(comments);
  const base = currentBase(entries);
  const all = (reason: NotVerifiedReason): BranchCi[] => branches.map((branch) => ({ branch, state: "unverified", tip: null, reason }));
  if (entries.length > 0 && entries.every((e) => e.kind === "none")) return all("no-setting");
  if (base?.kind === "base-red") return all("base-red");
  if (base?.kind === "base-unverified") return all("base-unverified");
  return branches.map((branch): BranchCi => {
    const e = lastEntry(entries, branch);
    if (e === null || (e.kind !== "green" && e.kind !== "red" && e.kind !== "unverified")) return { branch, state: "unverified", tip: null, reason: "not-run" };
    if (e.kind === "green") return { branch, state: "green", tip: e.tip, reason: null };
    if (e.kind === "red") return { branch, state: "red", tip: e.tip, reason: "red" };
    return { branch, state: "unverified", tip: e.tip, reason: e.reason ?? "not-run" };
  });
}

const short = (sha: string | null): string => (sha === null ? "a commit the note does not name" : sha.slice(0, 12));

// Ce que le compte rendu de relecture dit de la vérification : `attention` pour ce que l'humain lit d'abord (la base
// rouge, une retenue), `verified` pour chaque branche. T-174 : un ticket sans aucune note de CI (un hôte qui ne sait pas
// lancer la commande, ou une QA d'avant) le dit en tête (`not-run`, la phrase de `forge ship`), jamais en silence : se taire
// se lirait « tout va bien ». `stack` : les branches à livrer ; celles qu'aucune note ne nomme sont dites `not-run` aussi.
export function ciReviewOf(comments: Comment[], stack: string[] = []): { attention: string[]; verified: string[] } {
  const entries = ciEntries(comments);
  if (entries.length === 0) return { attention: [notVerifiedLine("not-run", stack)], verified: [] };
  const attention: string[] = [];
  const verified: string[] = [];
  // Une branche n'est vérifiée que sur une base verte (et la base verte ne laisse aucune note) : une note de branche
  // plus récente que la dernière note de base rouge ou non vérifiée prouve que cette base-là n'est plus celle du ticket.
  const base = currentBase(entries);
  const notChecked: { branch: string; reason: NotVerifiedReason }[] = [];
  if (base?.kind === "base-red") {
    attention.push(`The repository's CI command is red on the ticket's base (${base.branch} at ${short(base.tip)}): nothing proves a branch broke it, so no fix was opened for it and the branches were not checked one by one.`);
    verified.push(`- Every branch: not checked, the base is red.`);
  } else if (base?.kind === "base-unverified") {
    attention.push(`The repository's CI command could not be run on the ticket's base (${base.branch} at ${short(base.tip)}: ${base.reason ?? "no reason"}): the branches were not checked one by one.`);
    verified.push(`- Every branch: not checked, the base could not be verified.`);
  } else if (entries.every((e) => e.kind === "none")) {
    verified.push("- The repository declares no CI command (`forge project`): the branches were not checked one by one.");
    // T-174 : dite aussi en tête, au moment de décider ; une ligne par revue.
    attention.push(notVerifiedLine("no-setting", []));
  }
  const branches = [...new Set(entries.flatMap((e) => (e.branch !== null && !isBaseEntry(e) ? [e.branch] : [])))];
  for (const b of branches) {
    const last = entries.filter((e) => e.branch === b).at(-1)!;
    const asked = lastEntry(entries, b)!;
    if (last.kind === "held") {
      verified.push(`- ${b}: red ${CI_RED_LIMIT} times in a row: the ticket was held for the human, no more fix was created.`);
      attention.push(`The repository's CI command was red ${CI_RED_LIMIT} times in a row on ${b}: no more fix was created, the human decides with the Pilot.`);
    } else if (asked.kind === "green") verified.push(`- ${b}: green on ${short(asked.tip)}.`);
    else if (asked.kind === "red") verified.push(`- ${b}: red on ${short(asked.tip)} (exit code ${asked.exitCode ?? "unknown"}), a fix was opened.`);
    else {
      verified.push(`- ${b}: not verified on ${short(asked.tip)} (${asked.reason ?? "no reason"}), no fix was opened.`);
      if (base?.kind !== "base-red" && base?.kind !== "base-unverified") notChecked.push({ branch: b, reason: asked.reason ?? "not-run" });
    }
  }
  // Une branche de la pile qu'aucune note ne nomme : l'hôte n'a rien dit d'elle (sauf base rouge ou non vérifiée, déjà dites).
  if (base?.kind !== "base-red" && base?.kind !== "base-unverified" && !entries.every((e) => e.kind === "none")) {
    for (const b of stack) if (lastEntry(entries, b) === null && !branches.includes(b)) notChecked.push({ branch: b, reason: "not-run" });
  }
  attention.push(...notVerifiedLines(notChecked));
  return { attention, verified };
}
