// Aligner la branche de l'équipe sur les commits signés (la-fabrique-ai/runtime, ticket T-74).
//
// `forge ship` re-signe les commits de l'équipe : mêmes arbres, autres identifiants. Le poste
// donne, par branche, la liste (commit de l'équipe, commit signé), dans l'ordre. Cette liste
// vient d'une machine que l'hôte ne contrôle pas : elle est une demande, jamais un fait. L'hôte
// ne vérifie pas la signature (il n'a aucune clé et n'en reçoit aucune) : il compare des arbres,
// dans les deux miroirs qu'il écrivait ou lisait déjà (celui des agents, celui d'origine).
//
// Ce qui est vérifié, pour chaque branche, avant que quoi que ce soit bouge :
// - aucun exécuteur ne la tient (l'appelant le dit) ;
// - la pointe de l'équipe est le dernier commit de l'équipe de la liste (sinon la branche a
//   bougé depuis la livraison : la liste est périmée) ;
// - de la base notée dans sa fiche à sa pointe, ses commits sont ceux de la liste, dans l'ordre :
//   aucun commit de l'équipe sans paire ;
// - chaque commit signé est dans le miroir d'origine, a un seul parent qui est le commit signé
//   d'avant, et le dernier est sur la branche livrée : aucun commit signé en trop entre eux ;
// - chaque paire a le même arbre, et la base signée a l'arbre de la base de l'équipe ;
// - une branche posée sur une autre de la liste l'est sur son commit signé ; une branche posée sur
//   celle-ci et absente de la liste refuse (elle resterait sur l'ancien commit non signé).
//
// Tout ou rien : un refus d'une branche ne bouge aucune branche du dépôt. Le seul geste est une
// transaction de `update-ref`, chaque réf avec son ancienne valeur : à l'ancien état, ou toutes alignées.
// Les objets signés entrent avant, par un `fetch` local qui les vérifie (aucune réf n'en dépend).
import type { Context } from "../../../../shared/src/system/context.ts";
import { ForgeError } from "../../../../shared/src/system/context.ts";
import { branchRecord, readBranchRecords, setBuiltOn } from "./branch-records.ts";
import { gitIn, isSha } from "./replay.ts";
import type { AlignOutcome, AlignRefusal } from "../../../../shared/src/container-api/missions.ts";
import { repoOriginMirror, repoTeamMirror } from "../project/project.ts";

const GIT_MS = 20_000;
const FETCH_MS = 30_000;

export type { AlignOutcome, AlignRefusal };

export type AlignInput = { branch: string; pairs: [string, string][] };

const refuse = (reason: AlignRefusal, branch: string, detail: string): AlignOutcome => ({ kind: "refused", reason, branch, detail });
const short = (s: string) => s.slice(0, 12);

type Plan = { branch: string; oldTip: string; signedTip: string; signedBase: string; already: boolean };

// `held` : les branches du dépôt qu'un exécuteur tient, ou "unreadable" quand une clé de mission
// abîmée cache ce qu'il tient. `defaultBranch` : la branche par défaut du dépôt, que la base d'une
// branche livrée doit contenir quand elle ne repose pas sur une autre branche de la liste.
export async function alignBranches(
  ctx: Context, repository: string, lists: AlignInput[], opts: { held: Set<string> | "unreadable"; defaultBranch: string | null },
): Promise<AlignOutcome> {
  const team = repoTeamMirror(repository);
  const origin = repoOriginMirror(repository);
  const tg = gitIn(ctx, team);
  const og = gitIn(ctx, origin);
  const must = async (what: string, p: ReturnType<typeof tg>) => {
    const r = await p;
    if (r.timedOut) throw new ForgeError(`cannot align: ${what} timed out`);
    if (r.code !== 0) throw new ForgeError(`cannot align: ${what}: ${r.stderr.trim().split("\n")[0] || `exit code ${r.code}`}`);
    return r.stdout;
  };
  if (lists.length === 0) return refuse("malformed", "", "nothing to align");
  if (new Set(lists.map((l) => l.branch)).size !== lists.length) return refuse("malformed", lists[0]!.branch, "a branch is listed twice");
  if (opts.held === "unreadable") return refuse("held", lists[0]!.branch, "an executor has an unreadable mission key: release it first");

  // Les fiches, et l'ordre : une branche posée sur une autre de la liste vient après elle.
  const records = new Map(lists.map((l) => [l.branch, branchRecord(repository, l.branch)]));
  const listed = new Set(lists.map((l) => l.branch));
  const depth = (b: string, seen: string[] = []): number => {
    const base = records.get(b)?.base;
    if (base === undefined || !listed.has(base) || seen.includes(b)) return 0;
    return 1 + depth(base, [...seen, b]);
  };
  const ordered = [...lists].sort((a, b) => depth(a.branch) - depth(b.branch));

  const plans = new Map<string, Plan>();
  for (const list of ordered) {
    const { branch, pairs } = list;
    if (opts.held.has(branch)) return refuse("held", branch, `an executor holds ${branch}`);
    const record = records.get(branch) ?? null;
    if (record === null || record.builtOn === null) return refuse("no-record", branch, `${branch} has no record of the base it stands on`);
    if (pairs.length === 0 || pairs.length > 100 || pairs.some(([a, b]) => !isSha(a) || !isSha(b))) return refuse("malformed", branch, "the list is not a list of commit ids");

    const tipR = await tg(GIT_MS, ["rev-parse", "--verify", "--quiet", `refs/heads/${branch}^{commit}`]);
    if (tipR.code !== 0) return refuse("unknown-branch", branch, `${branch} is not in the team mirror`);
    const oldTip = tipR.stdout.trim();
    const [lastTeam, signedTip] = [pairs.at(-1)![0], pairs.at(-1)![1]];
    // Déjà alignée (une réponse perdue, la liste redonnée) : la branche est le dernier commit signé ; seul le
    // côté signé se relit, pour que la fiche rattrape. Rien ne bouge.
    if (oldTip === signedTip) {
      const log = await og(GIT_MS, ["log", "--no-walk=unsorted", "--format=%H %P", ...pairs.map((p) => p[1]), "--"]);
      const rows = log.stdout.split("\n").filter((l) => l !== "").map((l) => l.split(" "));
      if (log.code !== 0 || rows.length !== pairs.length || rows.some((r, i) => r.length !== 2 || (i > 0 && r[1] !== pairs[i - 1]![1]))) {
        return refuse("extra-signed", branch, `${branch} is on ${short(signedTip)}, but the signed commits of the list are not one chain`);
      }
      // La fiche ne suit une base que de même arbre que celle qu'elle note (ou déjà celle-là) : rien d'autre n'y est écrit.
      const sb = rows[0]![1]!;
      if (sb !== record.builtOn) {
        const bt = await tg(GIT_MS, ["rev-parse", `${record.builtOn}^{tree}`]);
        const st = await og(GIT_MS, ["rev-parse", `${sb}^{tree}`]);
        if (bt.code !== 0 || st.code !== 0 || bt.stdout.trim() !== st.stdout.trim()) {
          return refuse("base", branch, `the signed commits of ${branch} stand on ${short(sb)}, which is not the base of the team's (${short(record.builtOn)})`);
        }
      }
      plans.set(branch, { branch, oldTip, signedTip, signedBase: sb, already: true });
      continue;
    }
    if (lastTeam !== oldTip) return refuse("stale", branch, `${branch} is at ${short(oldTip)}, the list ends at ${short(lastTeam)}: it moved since it was shipped`);
    // Un seul commit signé par paire de la liste, jamais le même deux fois.
    if (new Set(pairs.map((p) => p[1])).size !== pairs.length || new Set(pairs.map((p) => p[0])).size !== pairs.length) {
      return refuse("malformed", branch, "a commit is listed twice");
    }

    // Du côté de l'équipe : les commits de la branche depuis sa base, un seul parent chacun, dans l'ordre.
    const chain = await tg(GIT_MS, ["rev-list", "--reverse", "--topo-order", "--parents", `${oldTip}`, "--not", record.builtOn]);
    const teamChain = chain.stdout.split("\n").filter((l) => l !== "").map((l) => l.split(" "));
    if (chain.code !== 0) return refuse("base", branch, `${short(record.builtOn)}, the base of ${branch}, is not in the team mirror`);
    const actual = teamChain.map((c) => c[0]!);
    const wanted = pairs.map((p) => p[0]);
    if (actual.join() !== wanted.join()) {
      if (actual.length === wanted.length && [...actual].sort().join() === [...wanted].sort().join()) {
        return refuse("order", branch, `the list gives the team's commits of ${branch} in another order than the branch has them`);
      }
      const missing = actual.filter((c) => !wanted.includes(c));
      return refuse("unpaired", branch, missing.length > 0
        ? `${short(missing[0]!)} of ${branch} has no pair in the list`
        : `the list names ${short(wanted.find((c) => !actual.includes(c)) ?? wanted[0]!)}, which is not a commit of ${branch} above its base`);
    }
    if (teamChain.some((c, i) => c.length !== 2 || (i > 0 && c[1] !== teamChain[i - 1]![0]) || (i === 0 && c[1] !== record.builtOn))) {
      return refuse("unpaired", branch, `the commits of ${branch} are not one chain on ${short(record.builtOn)}`);
    }

    // Du côté signé : dans le miroir d'origine, en chaîne, de même arbre.
    const signedIds = pairs.map((p) => p[1]);
    const signed = await og(GIT_MS, ["log", "--no-walk=unsorted", "--format=%H %T %P", ...signedIds, "--"]);
    if (signed.code !== 0) {
      const missing = await firstMissing(og, signedIds);
      return refuse("not-in-mirror", branch, `${short(missing ?? signedIds[0]!)} is not in the origin mirror: it is not refreshed since the delivery`);
    }
    const sRows = signed.stdout.split("\n").filter((l) => l !== "").map((l) => l.split(" "));
    if (sRows.length !== pairs.length || sRows.some((r, i) => r[0] !== signedIds[i])) return refuse("malformed", branch, "a signed commit is listed twice");
    const tRows = await tg(GIT_MS, ["log", "--no-walk=unsorted", "--format=%H %T", ...wanted, "--"]);
    const tTrees = tRows.stdout.split("\n").filter((l) => l !== "").map((l) => l.split(" "));
    if (tRows.code !== 0 || tTrees.length !== pairs.length) throw new ForgeError(`cannot align: reading the commits of ${branch} failed`);
    for (const [i, r] of sRows.entries()) {
      if (tTrees[i]![1] !== r[1]) {
        return refuse("tree-differs", branch, `pair ${i + 1} of ${branch}: ${short(wanted[i]!)} and ${short(signedIds[i]!)} have different trees`);
      }
      if (r.length !== 3) return refuse("extra-signed", branch, `${short(signedIds[i]!)} is not a commit with one parent`);
      if (i > 0 && r[2] !== signedIds[i - 1]) {
        return refuse("extra-signed", branch, `${short(signedIds[i]!)} does not follow ${short(signedIds[i - 1]!)}: the signed branch has a commit that is not in the list`);
      }
    }
    const signedBase = sRows[0]![2]!;
    // La base signée : le commit signé de la branche d'en dessous quand elle est de la liste ; sinon
    // un commit de la branche par défaut (ou de la branche d'en dessous sur GitHub), de même arbre
    // que la base de l'équipe.
    const lower = record.base.startsWith("agent/") && listed.has(record.base) ? plans.get(record.base) : undefined;
    if (record.base.startsWith("agent/") && listed.has(record.base)) {
      const lowerPlan = lower;
      const lowerTeamTip = lowerPlan?.oldTip;
      if (lowerPlan === undefined || record.builtOn !== lowerTeamTip || signedBase !== lowerPlan.signedTip) {
        return refuse("base", branch, `${branch} does not stand on the signed commit of ${record.base}`);
      }
    } else {
      const bt = await tg(GIT_MS, ["rev-parse", `${record.builtOn}^{tree}`]);
      const st = await og(GIT_MS, ["rev-parse", `${signedBase}^{tree}`]);
      if (bt.code !== 0 || st.code !== 0 || bt.stdout.trim() !== st.stdout.trim()) {
        return refuse("base", branch, `the signed commits of ${branch} stand on ${short(signedBase)}, which is not the base of the team's (${short(record.builtOn)})`);
      }
      const homes = [opts.defaultBranch, record.base.startsWith("agent/") ? record.base : record.base.slice("origin/".length)]
        .filter((b): b is string => b !== null && b !== "");
      let onHome = false;
      for (const h of homes) {
        if ((await og(GIT_MS, ["merge-base", "--is-ancestor", signedBase, `refs/heads/${h}`])).code === 0) { onHome = true; break; }
      }
      if (!onHome) return refuse("extra-signed", branch, `the signed commits of ${branch} stand on ${short(signedBase)}, which is on no branch they should stand on`);
    }
    // La pointe signée est sur la branche livrée, dans le miroir d'origine.
    const there = await og(GIT_MS, ["rev-parse", "--verify", "--quiet", `refs/heads/${branch}^{commit}`]);
    if (there.code !== 0) return refuse("not-in-mirror", branch, `${branch} is not in the origin mirror yet: it is not refreshed since the delivery`);
    if ((await og(GIT_MS, ["merge-base", "--is-ancestor", signedTip, `refs/heads/${branch}`])).code !== 0) {
      return refuse("not-on-branch", branch, `${short(signedTip)} is not on ${branch} in the origin mirror`);
    }
    plans.set(branch, { branch, oldTip, signedTip, signedBase, already: oldTip === signedTip });
  }

  // Une branche posée sur une de la liste et qui n'y est pas resterait sur l'ancien commit non signé.
  for (const rec of readBranchRecords()) {
    if (rec.repository !== repository || listed.has(rec.branch) || !rec.base.startsWith("agent/") || !listed.has(rec.base)) continue;
    const tip = await tg(GIT_MS, ["rev-parse", "--verify", "--quiet", `refs/heads/${rec.branch}^{commit}`]);
    if (tip.code === 0 && (await tg(GIT_MS, ["merge-base", "--is-ancestor", plans.get(rec.base)!.oldTip, tip.stdout.trim()])).code === 0
      && !plans.get(rec.base)!.already) {
      return refuse("unlisted-above", rec.branch, `${rec.branch} stands on ${rec.base} and is not in the list: align them together`);
    }
  }

  if ([...plans.values()].every((p) => p.already)) {
    // Un geste interrompu entre la réf et la fiche : la fiche rattrape.
    for (const p of plans.values()) syncRecord(repository, p);
    return { kind: "current" };
  }

  // Les objets signés d'abord : un fetch local de chaque branche livrée (une branche annoncée, jamais un identifiant
  // nu), objet par objet vérifié, sans réf : les commits signés sont ses ancêtres, vérifiés plus haut.
  const todo = [...plans.values()].filter((p) => !p.already);
  await must(`fetching the signed commits (at most ${FETCH_MS / 1000} s)`, tg(FETCH_MS, ["-c", "fetch.fsckObjects=true", "fetch", "--no-tags",
    "--no-write-fetch-head", "--no-recurse-submodules", "--no-auto-gc", origin, ...todo.map((p) => `refs/heads/${p.branch}`)]));
  for (const p of todo) await must(`${short(p.signedTip)} is in the team mirror`, tg(GIT_MS, ["cat-file", "-e", `${p.signedTip}^{commit}`]));
  // Le seul geste qui change quelque chose : toutes les réfs, chacune à son ancienne valeur, ou aucune.
  const script = ["start", ...todo.map((p) => `update refs/heads/${p.branch} ${p.signedTip} ${p.oldTip}`), "prepare", "commit"].join("\n") + "\n";
  const moved = await tg(GIT_MS, ["update-ref", "--stdin"], { input: script });
  if (moved.timedOut) throw new ForgeError("cannot align: update-ref timed out");
  if (moved.code !== 0) return refuse("stale", todo[0]!.branch, "a branch changed while the alignment was written: nothing moved");
  for (const p of plans.values()) syncRecord(repository, p);
  return { kind: "aligned", branches: todo.map((p) => ({ branch: p.branch, oldTip: p.oldTip, tip: p.signedTip })) };
}

// La branche tient désormais sur sa base signée : la fiche le dit, pour que son replacement la lise.
function syncRecord(repository: string, p: Plan): void {
  const r = branchRecord(repository, p.branch);
  if (r !== null && r.builtOn !== p.signedBase) setBuiltOn(repository, p.branch, p.signedBase);
}

async function firstMissing(g: ReturnType<typeof gitIn>, ids: string[]): Promise<string | null> {
  for (const id of ids) if ((await g(GIT_MS, ["cat-file", "-e", `${id}^{commit}`])).code !== 0) return id;
  return null;
}
