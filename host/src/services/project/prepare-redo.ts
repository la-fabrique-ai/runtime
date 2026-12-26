// « Refaire » (T-169) : un script changé (envoyé, retiré, ou jamais joué par cet exécuteur) fait refaire les exécuteurs, jamais
// les rejouer sur place : un script rejoué sur une machine servie violerait « avant les secrets » (le jeton, les consignes et
// les clones y sont déjà).
//
// - Un exécuteur libre est refait : retiré (son dossier de travail de l'hôte reste, et sert au suivant) puis recréé, avec le
//   script, par le même code que la création.
// - Un exécuteur qui tient une mission, qu'une CI occupe, ou en pause est seulement marqué `redo` : plus aucune attribution,
//   et l'hôte le refait dès qu'il est libre (le minuteur de restarts.ts). Jamais pendant une mission.
// - « Libre » se lit et « retiré » se fait sous le verrou des missions, d'un seul tenant : aucune mission ne s'écrit entre les
//   deux. (La branche « libre » de forge team apply ne le prenait pas ; celle-ci le prend.) La recréation, qui dure, est hors du verrou.
// - Un exécuteur dont le script a échoué avec la même empreinte reste en échec : refaire le même script donnerait le même échec.
import type { Context } from "../../../../shared/src/system/context.ts";
import { ForgeError } from "../../../../shared/src/system/context.ts";
import { printableText } from "../../../../shared/src/safe-text/printable.ts";
import type { ProjectConfig } from "../../../../shared/src/config/project-config.ts";
import { ciBusy, CI_KEY } from "../../container-api/ci-run.ts";
import { removeSecret } from "../../container-api/secrets.ts";
import { withMissionLock } from "../../container-api/mission-lock.ts";
import { MISSION_KEY, readHeld } from "../../container-api/missions.ts";
import { pauseMarked } from "../../container-api/pause-marks.ts";
import type { ForgeConfig } from "../config/config.ts";
import { deleteInstance, listInstancesOrFail, type Instance } from "../incus/incus.ts";
import { PROVISIONING_KEY } from "../incus/containers.ts";
import { projectMembers, type ProjectMember } from "./project.ts";
import { createWaitingExecutors, provisionExecutor } from "./provision.ts";
import { PrepareFailure } from "./prepare-run.ts";
import { readPrepareScript, type PrepareScript } from "./prepare-script.ts";
import { recordRedone } from "./executor-aside.ts";
import { dropPrepareOutput, prepareMark, writePrepareMark } from "./prepare-state.ts";
import { readRebuild, setRebuildStep } from "./rebuild-state.ts";

// Ce que l'application d'un changement a fait de chaque exécuteur (dit par forge-host team prepare-push et prepare-remove).
export type RedoEffect = "unchanged" | "redone" | "marked" | "failed" | "absent" | "waiting";
export type RedoReport = { executor: string; effect: RedoEffect; reason?: string };

const INCUS_MS = 30_000;

// Cet exécuteur doit-il être refait pour que sa préparation soit celle du projet ? `script` : celui du projet, ou null.
//  - sans script : seul un exécuteur qui en a joué un (une marque) est à refaire ; sans marque, il est comme avant ;
//  - avec script : un exécuteur qui n'en a pas joué la même empreinte (une autre, ou jamais) ;
//  - en échec avec cette empreinte : non (le même script donnerait le même échec) ;
//  - une marque illisible : oui (dans le doute, on ne dit pas un exécuteur préparé).
export function redoDue(script: PrepareScript | null, config: Record<string, string> | undefined): boolean {
  const mark = prepareMark(config);
  if (mark === "unreadable") return true;
  // T-183 : demandé par l'orchestrateur (l'exécuteur perd ses missions) : dû quel que soit le script, jamais rendu « à jour » par lui.
  if (mark !== null && mark.state === "redo" && mark.why === "ordered") return true;
  if (script === null) return mark !== null;
  if (mark === null) return true;
  return mark.fingerprint !== script.fingerprint;
}

// Une instance à moitié créée est laissée à la convergence (son avertissement) ; une mission, une CI ou une pause la retiennent.
export function holdsWork(i: Instance, now: number): boolean {
  return readHeld(i.config[MISSION_KEY]) !== null || ciBusy(i.config[CI_KEY], now) !== null || pauseMarked(i.config);
}

// `before` : appelé une fois, avant de retirer le premier exécuteur (ce qu'il faut pour le recréer : QEMU et l'image d'une VM).
// `only` (T-184) : un seul exécuteur, celui que la file de reconstruction prend à son tour.
type Options = { kvm?: string; hostMemory?: number; now?: () => Date; create?: boolean; before?: () => Promise<void>; only?: string };

// Applique le script du projet (`script`, ou null : retiré) à chaque exécuteur déjà là. `create` : recréer ceux qu'on retire
// (faux dans la convergence, qui crée elle-même ce qui manque, avec sa règle de mémoire). Un échec de préparation d'un exécuteur
// n'arrête que lui : il est dit, et les autres continuent.
export async function applyPrepareChange(ctx: Context, cfg: ForgeConfig, p: ProjectConfig, script: PrepareScript | null, opts: Options = {}): Promise<RedoReport[]> {
  const now = opts.now ?? (() => new Date());
  const reports: RedoReport[] = [];
  const removed: ProjectMember[] = [];
  // Un premier regard, sans verrou : seul un exécuteur à refaire (ou marqué à refaire) passe sous le verrou.
  const seen = new Map((await listInstancesOrFail(ctx, { timeoutMs: INCUS_MS })).map((i) => [i.name, i]));
  const pending = (m: ProjectMember): boolean => {
    const first = seen.get(m.name);
    if (first === undefined) return true;
    const marked = prepareMark(first.config);
    return redoDue(script, first.config) || (marked !== null && marked !== "unreadable" && marked.state === "redo");
  };
  const executors = projectMembers(p).filter((m) => m.kind === "executor" && (opts.only === undefined || m.name === opts.only));
  if (opts.before !== undefined && executors.some((m) => seen.has(m.name) && pending(m))) await opts.before();
  for (const m of executors) {
    if (!pending(m)) {
      reports.push({ executor: m.name, effect: "unchanged" });
      continue;
    }
    // Chaque exécuteur se décide sous le verrou, sur l'état relu à l'instant : libre et retiré d'un seul tenant, ou marqué.
    const verdict = await withMissionLock(async (): Promise<RedoEffect> => {
      const i = (await listInstancesOrFail(ctx, { timeoutMs: INCUS_MS })).find((x) => x.name === m.name);
      if (i === undefined) return "absent";
      // Créé à moitié : la convergence le dit, on n'y touche pas.
      if (i.config[PROVISIONING_KEY] !== undefined) return "unchanged";
      const mark = prepareMark(i.config);
      const ordered = mark !== null && mark !== "unreadable" && mark.state === "redo" && mark.why === "ordered";
      if (!redoDue(script, i.config)) {
        // Marqué à refaire, puis le script est revenu à celui que cet exécuteur a joué : il n'y a plus rien à refaire.
        if (mark !== null && mark !== "unreadable" && mark.state === "redo") {
          await writePrepareMark(ctx, m.name, { ...mark, state: "prepared" });
        }
        return "unchanged";
      }
      if (holdsWork(i, now().getTime())) {
        const was = mark !== null && mark !== "unreadable" ? mark : { fingerprint: null, at: now().toISOString(), seconds: 0 };
        await writePrepareMark(ctx, m.name, { state: "redo", fingerprint: was.fingerprint, at: was.at, seconds: was.seconds, ...(ordered ? { why: "ordered" as const } : {}) });
        return "marked";
      }
      const gone = await deleteInstance(ctx, m.name);
      if (gone.code !== 0) throw new ForgeError(`could not remove ${m.name} to redo it: ${printableText(gone.stderr.trim().slice(0, 200))}`);
      // Son secret de VM : une instance recréée sous ce nom en reçoit un neuf.
      removeSecret(m.name);
      dropPrepareOutput(m.name);
      // T-184 : retiré, pas encore recréé : l'instance n'existe plus, ce fichier de l'hôte dit la reconstruction (aucune mission, l'état de l'équipe).
      setRebuildStep(m.name, "removed", now());
      // T-183 : refait sur la demande de l'orchestrateur, il s'en souvient : sa première mission perdue l'écartera pour l'humain.
      if (ordered) recordRedone(m.name, "lost-twice", now().toISOString());
      return "redone";
    }, { target: m.name });
    if (verdict === "redone") removed.push(m);
    reports.push({ executor: m.name, effect: verdict });
  }
  if (opts.create === false) return reports;
  // La recréation, hors du verrou. Une VM passe par la règle de la mémoire (elle attend si la place manque, le minuteur la crée) ;
  // un container se crée tout de suite. Un échec de préparation n'arrête que cet exécuteur.
  for (const m of removed) {
    const report = reports.find((r) => r.executor === m.name)!;
    try {
      if (p.executors.kind === "vm") {
        await createWaitingExecutors(ctx, cfg, { ...(opts.hostMemory === undefined ? {} : { ramBytes: opts.hostMemory }) });
        const back = (await listInstancesOrFail(ctx)).find((i) => i.name === m.name);
        const mark = prepareMark(back?.config);
        if (back === undefined) report.effect = "waiting";
        else if (mark !== null && mark !== "unreadable" && mark.state === "failed") report.effect = "failed";
      } else {
        await provisionExecutor(ctx, cfg, m, opts.kvm === undefined ? {} : { kvm: opts.kvm });
      }
    } catch (e) {
      if (!(e instanceof PrepareFailure)) throw e;
      report.effect = "failed";
      report.reason = printableText(e.message).slice(0, 300);
    }
  }
  return reports;
}

// Le script du projet tel que l'hôte le garde, pour les appelants qui n'ont rien d'autre à lire.
export const currentScript = (): PrepareScript | null => readPrepareScript();

// La file de reconstruction (T-184) : un exécuteur marqué `redo` et libre est refait tout de suite, un seul à la fois. Elle est entrée par la
// libération d'une mission (missions.ts), par le verbe `aside` et, au plus tard, par le minuteur de l'hôte (restarts.ts) : un appel pendant qu'elle
// tourne ne lance rien de plus, il lui dit de relire l'état à la fin du passage (un exécuteur libéré pendant qu'un autre se refait entre ainsi
// dans la même file). Un par un, comme la création (`creating`, provision.ts) : la règle de la mémoire de l'hôte (vmFit) compte la place de
// chaque VM ; retirer le suivant avant que le précédent soit recréé ferait perdre sa place à deux machines à la fois.
// Refaire détruit la machine : chaque retrait reste décidé par applyPrepareChange sous le verrou des missions, sur l'instance relue
// (holdsWork) ; la file ne choisit que l'ordre, jamais de passer outre une mission, une CI ou une pause.
let draining: Promise<RedoReport[]> | null = null;
let again = false;

export function redoWhenFree(ctx: Context, cfg: ForgeConfig, opts: Options = {}): Promise<RedoReport[]> {
  if (draining !== null) {
    again = true;
    return draining;
  }
  again = false;
  const run = drain(ctx, cfg, opts).finally(() => { draining = null; });
  draining = run;
  return run;
}

async function drain(ctx: Context, cfg: ForgeConfig, opts: Options): Promise<RedoReport[]> {
  const p = cfg.project;
  if (p === null) return [];
  const now = opts.now ?? (() => new Date());
  const names = projectMembers(p).filter((m) => m.kind === "executor").map((m) => m.name).sort();
  const reports: RedoReport[] = [];
  // Ceux que ce passage a regardés sans les refaire (une mission, une CI ou une pause les retient) : ils ne sont pas repris en boucle.
  const settled = new Set<string>();
  for (;;) {
    const instances = await listInstancesOrFail(ctx, { timeoutMs: INCUS_MS });
    const byName = new Map(instances.map((i) => [i.name, i]));
    // Un exécuteur est encore retiré ou en création : le suivant attend son tour (le minuteur et la fin de sa création reprennent la file).
    if (names.some((n) => { const i = byName.get(n); return i === undefined ? readRebuild(n) !== null : i.config[PROVISIONING_KEY] !== undefined; })) break;
    const next = names.find((n) => {
      const i = byName.get(n);
      if (i === undefined || settled.has(n)) return false;
      const mark = prepareMark(i.config);
      return mark !== null && mark !== "unreadable" && mark.state === "redo" && !holdsWork(i, now().getTime());
    });
    if (next === undefined) {
      if (!again) break;
      again = false;
      settled.clear();
      continue;
    }
    const done = await applyPrepareChange(ctx, cfg, p, readPrepareScript(), { ...opts, only: next });
    reports.push(...done);
    const effect = done.find((r) => r.executor === next)?.effect;
    if (effect !== "redone") settled.add(next);
    // Retiré mais pas recréé (la place manque) : la file s'arrête ici ; la recréation est celle du minuteur, qui reprend la file ensuite.
    if (effect === "waiting") break;
  }
  return reports;
}
