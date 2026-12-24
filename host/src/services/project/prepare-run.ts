// Le jeu du script de préparation dans un exécuteur (T-169) : après la création (et les paquets d'une VM), avant que le jeton,
// les consignes, les clones et la moindre clé de forge y soient posés.
//
// - Chaque fichier du dossier de l'hôte est poussé un à un par la porte `writeForgeFile` (le seul `incus file push`), sous un
//   dossier fixe de /var/lib/forge ; aucune archive n'est extraite dans l'instance, aucun contenu ne passe dans un argument.
// - Le script est lancé par un chemin fixe, en root (`incus exec` sans `--user`), sous `timeout -k` DANS l'instance, l'entrée
//   fermée ; la sortie (standard et d'erreur) est bornée par `tail -c` ; la dernière ligne, au nonce de ce passage, dit le code
//   de sortie et la durée, et s'accorde avec le code que rend `incus exec` (comme la CI). Sans elle, il n'y a pas de résultat.
// - Le délai de `timeout` tue le script et son groupe de processus ; un processus qui a quitté ce groupe (setsid, un démon)
//   reste dans l'instance : le délai de l'hôte (plus long) ne coupe que le client `incus`, et on n'a pas établi qu'il tue ce
//   qui reste dans l'instance. Un exécuteur en échec reste donc démarré, sans secret, jusqu'à ce qu'on le refasse (`incus
//   delete --force`, qui emporte tout).
import { randomBytes } from "node:crypto";
import { lstatSync } from "node:fs";
import { join } from "node:path";
import type { Context } from "../../../../shared/src/system/context.ts";
import { ForgeError } from "../../../../shared/src/system/context.ts";
import { printableText } from "../../../../shared/src/safe-text/printable.ts";
import { PREPARE_ENTRY, type PrepareMark } from "../../../../shared/src/workstation-api/prepare-script.ts";
import { instanceCall, writeForgeFile } from "../incus/incus.ts";
import { prepareDir } from "../config/paths.ts";
import { readPrepareScript, type PrepareScript } from "./prepare-script.ts";
import { PREPARE_OUTPUT_BYTES, writePrepareMark, writePrepareOutput } from "./prepare-state.ts";

// Où le dossier est poussé dans l'instance. Il n'est pas effacé après le jeu : ce que le script a laissé (un outil installé,
// ses fichiers joints) reste sur la machine, lisible de tous les noms de fichiers mais en 0600 / 0700 à root.
export const PREPARE_REMOTE = "/var/lib/forge/prepare";
// Le délai du script (recommandé : 15 minutes, comme les paquets), le répit entre TERM et KILL, et la marge de l'hôte.
export const PREPARE_TIMEOUT_S = 15 * 60;
const KILL_GRACE_S = 30;
const HOST_SLACK_S = 120;
const PUSH_MS = 60_000;

// Lancé dans bash, en root ; chaque valeur est un argument, jamais du texte de script : 1 le nonce, 2 le délai, 3 le répit,
// 4 le chemin du script, 5 la borne de sortie. Le code de `timeout` (124, ou 137 après KILL) est celui du pipeline.
const WRAPPER = `cd "\${4%/*}" || exit 97
timeout -k "$3" "$2" "$4" </dev/null 2>&1 | tail -c "$5"
rc=\${PIPESTATUS[0]}
printf '\\n%s %s %s\\n' "$1" "$rc" "$SECONDS"
exit "$rc"`;

// L'issue d'un passage : réussi (durée), ou échec (la raison, en une ligne imprimable, et la sortie recueillie).
export type PrepareOutcome = { ok: true; seconds: number; output: string } | { ok: false; why: string; seconds: number; output: string };

// Une préparation qui échoue : l'exécuteur est hors service, la raison dit lequel et pourquoi. N'arrête que lui.
export class PrepareFailure extends ForgeError {
  readonly executor: string;
  constructor(executor: string, why: string) {
    super(`${executor}: the project's preparation script did not complete: ${why}. ${executor} is out of service and holds no secret; ` +
      "forge team status shows the end of the output.");
    this.executor = executor;
  }
}

// Le résultat d'après la dernière ligne du nonce, qui s'accorde avec le code de l'appel.
export function readPrepareOutcome(stdout: string, nonce: string, timeoutS: number, execCode: number): PrepareOutcome {
  const lines = stdout.split("\n");
  for (let i = lines.length - 1; i >= 0; i--) {
    const m = new RegExp(`^${nonce} (\\d{1,3}) (\\d{1,9})$`).exec(lines[i]!);
    if (m === null) continue;
    const code = Number(m[1]);
    const seconds = Number(m[2]);
    const output = lines.slice(0, i).join("\n");
    if (code !== execCode) return { ok: false, why: "the exit code of the call does not match the line the script wrote", seconds, output };
    if (code === 0) return { ok: true, seconds, output };
    if (code === 97) return { ok: false, why: `${PREPARE_REMOTE} is missing in the instance`, seconds, output };
    if ((code === 124 || code === 137) && seconds >= timeoutS - 1) return { ok: false, why: `no end after ${Math.round(timeoutS / 60)} min (the script was stopped)`, seconds, output };
    return { ok: false, why: `${PREPARE_ENTRY} exited with code ${code}`, seconds, output };
  }
  return { ok: false, why: "the instance gave no exit code for the script (the call failed or was cut)", seconds: 0, output: stdout };
}

export type PrepareOptions = {
  // Les secrets que forge a distribués, retirés de la sortie ; la sortie est un texte non sûr.
  secrets: readonly string[];
  // L'horloge : la date de la marque. Un test la donne ; aucune attente réelle n'en dépend.
  now?: () => Date;
  timeoutS?: number;
  // Le dossier de l'hôte (celui de la config), pour les tests.
  dir?: string;
};

// Joue `script` dans l'instance `name`, écrit la sortie et la marque (préparé ou en échec) et rend l'issue. Ne lève que pour
// ce qui n'est pas le script (un fichier de l'hôte qui a changé sous les pieds) ; un échec du script est rendu, pas levé : c'est
// l'appelant qui ferme l'exécuteur.
export async function runPrepare(ctx: Context, name: string, script: PrepareScript, opts: PrepareOptions): Promise<PrepareOutcome> {
  const dir = opts.dir ?? prepareDir();
  const timeoutS = opts.timeoutS ?? PREPARE_TIMEOUT_S;
  const now = opts.now ?? (() => new Date());
  ctx.out(`Preparing ${name} with the project's script (${script.fingerprint.slice(0, 12)})...`);
  let outcome: PrepareOutcome | null = null;
  // Les fichiers, un à un : chacun est un fichier ordinaire de l'hôte, relu avant d'être poussé.
  for (const f of script.files) {
    const abs = join(dir, f.path);
    if (!lstatSync(abs).isFile()) throw new ForgeError(`${abs} is not a regular file: the preparation script changed while it was sent`);
    const r = await writeForgeFile(ctx, name, `${PREPARE_REMOTE}/${f.path}`, { file: abs }, { mode: f.path === PREPARE_ENTRY ? "700" : "600", timeoutMs: PUSH_MS });
    if (r.code !== 0 || r.timedOut) {
      outcome = { ok: false, why: `could not copy ${f.path} into the instance`, seconds: 0, output: `${r.stderr}` };
      break;
    }
  }
  if (outcome === null) {
    // Le dossier de l'hôte a pu être remplacé pendant l'envoi : ce qui a été poussé ne serait pas celui dont on garde l'empreinte.
    if (readPrepareScript(dir)?.fingerprint !== script.fingerprint) throw new ForgeError("the preparation script changed while it was sent: run it again");
    const nonce = `forge-prepare-${randomBytes(12).toString("hex")}`;
    const r = await instanceCall(ctx, name, ["exec", name, "--env", "DEBIAN_FRONTEND=noninteractive", "--", "bash", "-c", WRAPPER, "_",
      nonce, String(timeoutS), String(KILL_GRACE_S), `${PREPARE_REMOTE}/${PREPARE_ENTRY}`, String(PREPARE_OUTPUT_BYTES)],
    { timeoutMs: (timeoutS + KILL_GRACE_S + HOST_SLACK_S) * 1000 });
    outcome = r.timedOut
      ? { ok: false, why: `no answer from the instance after ${Math.round((timeoutS + KILL_GRACE_S + HOST_SLACK_S) / 60)} min (the call was cut)`, seconds: timeoutS, output: r.stdout }
      : readPrepareOutcome(r.stdout, nonce, timeoutS, r.code);
  }
  writePrepareOutput(name, outcome.output, opts.secrets);
  const mark: PrepareMark = { state: outcome.ok ? "prepared" : "failed", fingerprint: script.fingerprint, at: now().toISOString(), seconds: outcome.seconds };
  await writePrepareMark(ctx, name, mark);
  return outcome.ok ? outcome : { ...outcome, why: printableText(outcome.why).slice(0, 300) };
}
