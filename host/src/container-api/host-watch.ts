// La surveillance de l'hôte (T-224) : un seul endroit calcule les alertes de l'hôte (mémoire, disque et inodes d'un exécuteur,
// pauses qui durent) avec les fonctions qui existent, sur une seule lecture des instances, et en garde le résultat
// (services/project/host-alerts.ts). Aucune décision d'attribution ne lit ce résultat : il n'informe que l'affichage.
import { userInfo } from "node:os";
import type { Context } from "../../../shared/src/system/context.ts";
import type { ApiDeps } from "./missions.ts";
import { listInstances } from "../services/incus/incus.ts";
import { currentDiskProblems } from "../services/project/disk-state.ts";
import { currentMemoryProblems } from "../services/project/memory-state.ts";
import { writeHostAlerts } from "../services/project/host-alerts.ts";
import { memberStatuses, pauseProblems } from "../workstation-api/reads.ts";

export const HOST_WATCH_MS = 60_000;
// Une échéance du mot de passe du compte de la forge à moins de ce nombre de jours (ou passée) se dit (T-261). SSH avertit à 7 jours : 14 laisse le temps de réagir.
export const PASSWORD_EXPIRY_ALERT_DAYS = 14;
const EXPIRY_READ_MS = 5_000;
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

// Les jours restants avant l'échéance du compte, lus de `chage -l` (l'utilisateur lit son propre compte, sans privilège ni /etc/shadow) :
// un nombre (négatif : passée), `null` pour « jamais », et une erreur pour tout le reste (échec, délai, sortie mal formée).
export async function readPasswordDaysLeft(ctx: Context, account: string, now: Date): Promise<number | null> {
  const r = await ctx.exec(["chage", "-l", account], { env: { LC_ALL: "C" }, timeoutMs: EXPIRY_READ_MS, maxOutputBytes: 16_384 });
  if (r.code !== 0 || r.timedOut || r.tooLarge) throw new Error("chage did not answer");
  const m = /^Password expires[ \t]*:[ \t]*(.*?)[ \t]*$/m.exec(r.stdout);
  if (m === null) throw new Error("chage output has no expiry line");
  if (m[1] === "never") return null;
  const d = /^([A-Z][a-z]{2}) (\d{1,2}), (\d{4})$/.exec(m[1]!);
  const month = d === null ? -1 : MONTHS.indexOf(d[1]!);
  if (d === null || month < 0) throw new Error("chage expiry date is malformed");
  const day = Number(d[2]), year = Number(d[3]);
  const expiry = Date.UTC(year, month, day);
  if (new Date(expiry).getUTCDate() !== day) throw new Error("chage expiry date is malformed");
  const today = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  return Math.round((expiry - today) / 86_400_000);
}

// La ligne d'alerte, composée ici à partir d'un nombre validé (jamais d'un texte lu) ; aucune ligne hors du délai.
export function passwordExpiryLine(account: string, daysLeft: number | null): string[] {
  if (daysLeft === null || daysLeft > PASSWORD_EXPIRY_ALERT_DAYS) return [];
  const when = daysLeft < 0 ? "has expired" : `expires in ${daysLeft} day${daysLeft === 1 ? "" : "s"}`;
  return [`the password of the forge account ${account} ${when}: rerun the update or the install from the admin account (it removes the expiry)`];
}

// Jamais une ligne fausse : une lecture qui échoue ne donne aucune ligne d'échéance, et l'échec est journalisé une fois par changement d'état.
// (l'état est tenu par contexte du service : un échec qui dure ne remplit pas le journal à chaque minute.)
const expiryFailing = new WeakSet<Context>();
async function expiryLines(d: ApiDeps, at: Date, given?: string): Promise<string[]> {
  try {
    const account = given ?? userInfo().username;
    const days = await readPasswordDaysLeft(d.ctx, account, at);
    expiryFailing.delete(d.ctx);
    return passwordExpiryLine(account, days);
  } catch (e) {
    if (!expiryFailing.has(d.ctx)) d.ctx.err(`forge api: the password expiry of the forge account was not read: ${e instanceof Error ? e.message : String(e)}`);
    expiryFailing.add(d.ctx);
    return [];
  }
}

// Un calcul, écrit d'un coup. Un `df` lent ne retarde que ce minuteur-ci.
export async function computeHostAlerts(d: ApiDeps, account?: string): Promise<void> {
  if (d.cfg.project === null) return;
  const at = d.now();
  const instances = await listInstances(d.ctx);
  const [memory, disk, seen, expiry] = await Promise.all([
    currentMemoryProblems(d.ctx, instances),
    currentDiskProblems(d.ctx, instances),
    memberStatuses(d.ctx, d.cfg.project, null, undefined, { marks: true, instances }).then((r) => r.members),
    expiryLines(d, at, account),
  ]);
  writeHostAlerts([...memory, ...disk, ...pauseProblems(seen, at), ...expiry], at);
}

// Le minuteur : un premier calcul tout de suite, jamais deux en même temps, un échec dit et sans suite. `compute` : les tests le remplacent. Rend l'arrêt. `everyMs` à 0 : la surveillance ne démarre pas.
export function startHostWatch(d: ApiDeps, signal: AbortSignal, everyMs: number = HOST_WATCH_MS, compute: (d: ApiDeps) => Promise<void> = computeHostAlerts): () => void {
  if (everyMs <= 0) return () => {};
  let computing = false;
  const tick = () => {
    if (computing || signal.aborted) return;
    computing = true;
    compute(d).catch((e) => {
      d.ctx.err(`forge api: the host alerts were not computed: ${e instanceof Error ? e.message : String(e)}`);
    }).finally(() => { computing = false; });
  };
  tick();
  const timer = setInterval(tick, everyMs);
  return () => clearInterval(timer);
}
