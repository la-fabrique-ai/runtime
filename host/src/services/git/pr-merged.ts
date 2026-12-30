// « Cette pull request fusionnée tient-elle ? » (T-239) : ce que le poste a lu sur GitHub (la branche où la pull request est entrée, le
// commit de fusion, le sommet de sa branche à la fusion), refait par l'hôte dans ses deux miroirs. Ni le numéro ni le dépôt GitHub n'entrent
// ici : le contrôle les a comparés au lien que forge a enregistré. Quatre issues :
//   - `pr-merged` : le commit de fusion est dans `origin/<base>` du miroir d'origine, et le sommet de l'équipe est dans le sommet que la
//     pull request avait à sa fusion. `leftover` dit les commits de l'équipe au-delà (leur nombre, au plus PR_LEFTOVER_IDS_MAX identifiants
//     courts, jamais leur texte) : fusionnée, avec du travail non livré, à dire à l'humain, jamais à jeter ;
//   - `pr-other-base` : entrée dans une autre branche que la base du ticket : pas dite fusionnée ;
//   - `unproven`, raison fermée : le commit de fusion n'est pas (encore) dans le miroir d'origine, même après le rafraîchissement unique
//     que l'appelant donne (`merge-not-in-mirror`), le sommet de la pull request n'est pas dans le miroir d'équipe (`pr-tip-not-in-mirror`),
//     la borne est dépassée (`over-limit`), ou git a échoué (`git-error`). Jamais un refus : le passage suivant réessaie.
// Frontière : lecture seule dans les deux miroirs (aucune réf, aucun objet écrit), aucun texte de GitHub (seulement des identifiants de
// commit et des noms de branche validés AVANT le premier appel à git), identifiants en argument positionnel (après `--` quand git le
// permet, et de toute façon hexadécimaux, donc jamais une option). Même environnement de git que l'épreuve par l'arbre (`gitIn`).
import type { Context } from "../../../../shared/src/system/context.ts";
import { isGitRef } from "../../../../shared/src/ticket/model.ts";
import {
  PR_LEFTOVER_ID_LENGTH, PR_LEFTOVER_IDS_MAX, type PrMerged, type PrOtherBase, type Unproven, type UnprovenReason,
} from "../../../../shared/src/container-api/merged-proof.ts";
import { gitIn, isSha } from "./replay.ts";

const GIT_MS = 20_000;
const BUDGET_MS = 30_000;

export type PrQuery = {
  // La branche de l'équipe de la sous-tâche (`agent/<sous-tâche>`).
  branch: string;
  // La base du ticket, sans `origin/` (`main`).
  base: string;
  // Ce que le poste a lu : la branche où la pull request est entrée, le commit de fusion, le sommet à la fusion.
  prBase: string;
  merge: string;
  tip: string;
};
export type PrProof = PrMerged | PrOtherBase | (Unproven & { kind: "unproven" });

class Stop extends Error {
  reason: UnprovenReason;
  constructor(reason: UnprovenReason, detail: string) { super(detail); this.reason = reason; }
}

// `refresh` : rafraîchit le miroir d'origine (l'appelant sait comment, ou ne le peut pas) ; au plus une fois par épreuve.
export async function provePullRequest(
  ctx: Context, mirrors: { team: string; origin: string }, q: PrQuery, opts: { refresh?: () => Promise<void> } = {},
): Promise<PrProof> {
  const unproven = (reason: UnprovenReason, detail: string, onto = ""): PrProof => ({ kind: "unproven", onto, reason, detail });
  // Tout est validé avant le moindre appel à git : un identifiant ou un nom hostile ne part jamais vers lui.
  if (!isSha(q.merge) || !isSha(q.tip)) return unproven("git-error", "the pull request report holds something that is not a commit id");
  if (!isGitRef(q.base) || !isGitRef(q.prBase) || !q.branch.startsWith("agent/") || !isGitRef(q.branch)) {
    return unproven("git-error", "the pull request report holds something that is not a branch name");
  }
  if (q.prBase !== q.base) return { kind: "pr-other-base", base: q.prBase, onto: q.base };

  const started = Date.now();
  const run = async (mirror: string, what: string, args: string[], okCodes: number[] = [0]) => {
    const timeoutMs = Math.min(GIT_MS, BUDGET_MS - (Date.now() - started));
    if (timeoutMs <= 0) throw new Stop("over-limit", `the proof took longer than its budget (${BUDGET_MS / 1000} s)`);
    const r = await gitIn(ctx, mirror)(timeoutMs, args);
    if (r.timedOut || r.tooLarge === true) throw new Stop("over-limit", `${what} took longer than its limit`);
    if (!okCodes.includes(r.code)) throw new Stop("git-error", `${what}: ${r.stderr.trim().split("\n")[0] || `exit code ${r.code}`}`);
    return r;
  };
  const baseRef = `refs/heads/${q.base}`;
  const baseTip = async (): Promise<string | null> => {
    const r = await run(mirrors.origin, "rev-parse of the base", ["rev-parse", "--verify", "--quiet", `${baseRef}^{commit}`], [0, 1]);
    const tip = r.stdout.trim();
    return r.code === 0 && isSha(tip) ? tip : null;
  };
  // Le commit de fusion dans la base : git répond 1 (pas ancêtre) ou 128 (commit inconnu du miroir).
  const merged = async (tip: string) => (await run(mirrors.origin, "merge-base --is-ancestor", ["merge-base", "--is-ancestor", "--", q.merge, tip], [0, 1, 128])).code === 0;
  try {
    let onto = await baseTip();
    if (onto === null || !(await merged(onto))) {
      // Un miroir en retard : rafraîchi une fois, relu une fois ; « pas prouvé » sinon.
      if (opts.refresh !== undefined) await opts.refresh().catch(() => undefined);
      onto = await baseTip();
      if (onto === null) return unproven("git-error", `the origin mirror has no branch ${q.base}`);
      if (!(await merged(onto))) return unproven("merge-not-in-mirror", `the merge commit ${q.merge.slice(0, PR_LEFTOVER_ID_LENGTH)} is not in ${q.base} of the origin mirror`, onto);
    }
    const team = await run(mirrors.team, "rev-parse of the team branch", ["rev-parse", "--verify", "--quiet", `refs/heads/${q.branch}^{commit}`], [0, 1]);
    const teamTip = team.stdout.trim();
    if (team.code !== 0 || !isSha(teamTip)) return unproven("git-error", `the team mirror has no branch ${q.branch}`, onto);
    // Le sommet de la pull request doit être dans le miroir d'équipe (les commits qu'il a livrés y sont, alignés) : sinon, rien à comparer.
    if ((await run(mirrors.team, "cat-file", ["cat-file", "-e", `${q.tip}^{commit}`], [0, 1, 128])).code !== 0) {
      return unproven("pr-tip-not-in-mirror", `the tip ${q.tip.slice(0, PR_LEFTOVER_ID_LENGTH)} of the pull request is not in the team mirror`, onto);
    }
    if ((await run(mirrors.team, "merge-base --is-ancestor", ["merge-base", "--is-ancestor", "--", teamTip, q.tip], [0, 1])).code === 0) {
      return { kind: "pr-merged", onto, leftover: { count: 0, ids: [] } };
    }
    // Les commits de l'équipe que la pull request n'avait pas : leur nombre, et les premiers identifiants courts (rien d'autre n'est lu).
    const count = (await run(mirrors.team, "rev-list --count", ["rev-list", "--count", teamTip, "--not", q.tip, "--"])).stdout.trim();
    const ids = (await run(mirrors.team, "rev-list", ["rev-list", `--max-count=${PR_LEFTOVER_IDS_MAX}`, teamTip, "--not", q.tip, "--"])).stdout.split("\n").filter((l) => l !== "");
    if (!/^\d+$/.test(count) || !ids.every(isSha)) return unproven("git-error", "git answered with something that is not a count or a commit id", onto);
    return { kind: "pr-merged", onto, leftover: { count: Number(count), ids: ids.map((i) => i.slice(0, PR_LEFTOVER_ID_LENGTH)) } };
  } catch (e) {
    if (e instanceof Stop) return unproven(e.reason, e.message);
    return unproven("git-error", "git failed");
  }
}
