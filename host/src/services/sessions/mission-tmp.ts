// Le dossier temporaire d'une mission (T-77) : un dossier à elle sous
// /tmp/forge-mission, que forge crée à l'assign, que la session reçoit comme
// TMPDIR (forge-agent --forge-tmpdir) et que forge retire à tout retour de la
// mission. Le /tmp partagé de l'exécuteur ne grossit plus d'une mission à l'autre.
// Tout se fait en root, par `incus exec` : l'agent n'y est pour rien (son hook,
// containers/common/pre-bash.sh, n'est pas en jeu).
import type { Context } from "../../../../shared/src/system/context.ts";
import { inTime, mustSucceed } from "../../../../shared/src/system/context.ts";
import { instanceCall } from "../incus/incus.ts";

// Le parent est à root (755) : aiuser n'y crée ni ne remplace rien, un lien
// planté ne détourne pas le retrait que root y fait.
export const MISSION_TMP_ROOT = "/tmp/forge-mission";

// Le dossier d'une mission : le nom de la sous-tâche, borné aux caractères sûrs
// (jamais « . » ni « .. »). forge-agent n'accepte que cette forme.
export function missionTmpDir(task: string): string {
  const name = task.replace(/[^A-Za-z0-9._-]/g, "_");
  return `${MISSION_TMP_ROOT}/${/^\.+$/.test(name) || name === "" ? "_" : name}`;
}

const asRoot = (ctx: Context, to: string, timeoutMs: number, argv: string[]) =>
  instanceCall(ctx, to, ["exec", to, "--", ...argv], { timeoutMs });

// Un parent absent, ou qui n'est pas un dossier à root (aiuser l'aurait posé
// avant), est refait ; puis le dossier de la mission (à aiuser, 700) est créé, et
// ceux d'autres missions, laissés par un retour que forge n'a pas pu nettoyer
// (un exécuteur perdu ou en pause), sont retirés. $0 : le dossier de la mission.
const CREATE_SCRIPT = `set -e
r=${MISSION_TMP_ROOT}
if [ -L "$r" ] || { [ -e "$r" ] && { [ ! -d "$r" ] || [ "$(stat -c %u "$r")" != 0 ]; }; }; then rm -rf -- "$r"; fi
install -d -o root -g root -m 755 -- "$r"
find "$r" -mindepth 1 -maxdepth 1 ! -path "$0" -exec rm -rf -- {} +
install -d -o 1001 -g 1001 -m 700 -- "$0"`;

export async function createMissionTmp(ctx: Context, to: string, task: string, timeoutMs: number): Promise<void> {
  await mustSucceed("create the mission's temp folder",
    inTime(`creating the temp folder of ${to}`, timeoutMs, asRoot(ctx, to, timeoutMs, ["sh", "-c", CREATE_SCRIPT, missionTmpDir(task)])));
}

// Tout le parent part : une mission libérée ne laisse rien.
export async function removeMissionTmp(ctx: Context, to: string, timeoutMs: number): Promise<void> {
  await mustSucceed("remove the mission's temp folder",
    inTime(`removing the temp folder of ${to}`, timeoutMs, asRoot(ctx, to, timeoutMs, ["rm", "-rf", "--", MISSION_TMP_ROOT])));
}

// Les dossiers que les tests du dépôt laissaient dans /tmp avant ce changement
// (constat de T-77.1, docs/superpowers/spikes/2026-12-18-executor-tmp-and-deletion-findings.md).
export const LEFTOVER_PREFIXES = [
  "forge-tick-", "forge-channel-", "forge-conformance-", "tickets-", "inv-",
  "forge-depends-", "forge-prep-", "forge-lima-", "forge-prio-", "forge-gitcfg-", "forge-ssh-", "forge-orch-",
  "forge-cursor-", "forge-agents-", "forge-xdg-", "forge-upload-pack-", "forge-repo-copy-", "forge-relay-publish-",
  "forge-receive-", "forge-links-", "forge-journal-", "forge-hs-", "forge-cloud-", "forge-tickets-cmd-",
  "forge-ticket-prs-", "forge-briefs-",
];
// La marque qui empêche de recommencer : à root, hors de /tmp.
export const SWEPT_MARK = "/etc/forge/tmp-swept";
// Plus d'une heure sans modification : rien de ce qu'une mission en cours utilise.
export const LEFTOVER_MIN_AGE_MIN = 60;

const SWEEP_SCRIPT = `set -e
[ -e ${SWEPT_MARK} ] && exit 0
find /tmp -mindepth 1 -maxdepth 1 -type d -mmin +${LEFTOVER_MIN_AGE_MIN} \\( ${LEFTOVER_PREFIXES.map((p) => `-name '${p}*'`).join(" -o ")} \\) -exec rm -rf -- {} +
install -d -o root -g root -m 755 -- /etc/forge
: > ${SWEPT_MARK}`;

// Une fois par exécuteur ; un échec n'arrête pas la mission (la marque manque, le prochain assign réessaie).
export async function sweepLeftovers(ctx: Context, to: string, timeoutMs: number): Promise<boolean> {
  const r = await asRoot(ctx, to, timeoutMs, ["sh", "-c", SWEEP_SCRIPT]);
  return r.code === 0 && r.timedOut !== true;
}
