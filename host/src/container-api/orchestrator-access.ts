// Les canaux du conteneur de l'orchestrateur (T-75, design lectures-rapides §4) : deux sockets que
// l'hôte tient, jamais le conteneur.
//
//   * le canal de l'humain : `human.sock`, créé par Incus du côté de l'hôte (device `proxy` en
//     `bind=host` sur l'orchestrateur), dans un dossier que seul l'utilisateur forge lit ;
//   * le canal du Pilote : `pilot.sock`, dans le même dossier, relayé dans le contrôle par un second
//     device `proxy`, en `bind=instance`. Le Pilote garde `forge-team` : il y trouve la socket
//     `/var/lib/forge/orch.sock`, dans un dossier de root comme `api.sock`.
//
// Ce que cela garantit, et pourquoi (docs/security-principles.md) :
//   * la socket vue par l'hôte est dans SON arbre : le conteneur n'a aucun chemin vers elle, il ne peut
//     ni la supprimer, ni la remplacer, ni la déplacer. Aucun device ne monte ce dossier (vérifié ici) ;
//   * l'identité est décidée par le système : qui peut ouvrir quelle socket. `human.sock` est 0600 à
//     l'utilisateur forge, `pilot.sock` aussi (seul le `forkproxy` de l'hôte, en root, s'y connecte pour
//     le contrôle) ; un exécuteur n'en a ni l'une ni l'autre ;
//   * le dossier est sur disque, jamais sous /run : Incus démarre les conteneurs avant tout service de
//     l'utilisateur, et un dossier absent les empêche de démarrer.
import { chmodSync, lstatSync, mkdirSync, rmSync } from "node:fs";
import { join, resolve, sep } from "node:path";
import { HUMAN_SOCKET } from "../../../shared/src/container-api/reserved-channel.ts";
import type { Context } from "../../../shared/src/system/context.ts";
import { ForgeError, mustSucceed } from "../../../shared/src/system/context.ts";
import { orchestratorSocketsRoot } from "../services/config/paths.ts";
import { realPath, within } from "../services/config/host-paths.ts";
import { forgeProject, incus, instanceCall, listInstances, listInstancesOrFail } from "../services/incus/incus.ts";
import { pushFile } from "../services/project/provision-parts.ts";
import { repoRoot } from "../services/config/paths.ts";

// Une socket Unix tient en 107 octets (sun_path de Linux, moins le zéro final).
const SOCKET_PATH_MAX = 107;

// Dans le conteneur de l'orchestrateur : où il écoute (RuntimeDirectory de son unité).
export const ORCH_CHANNEL_SOCKET = "/run/forge-orch/channel.sock";
export const ORCH_HUMAN_SOCKET = HUMAN_SOCKET;
// Dans le contrôle : la socket du Pilote, que forge-team ouvre.
export const PILOT_SOCKET = "/var/lib/forge/orch.sock";

// Les devices : un par socket exposée.
export const HUMAN_DEVICE = "orch-human";
export const PILOT_DEVICE = "orch-pilot";
export const RELAY_DEVICE = "orch-channel";

export const orchestratorSocketDir = (): string => join(orchestratorSocketsRoot(), forgeProject());

function socketPath(file: string): string {
  const path = join(orchestratorSocketDir(), file);
  if (Buffer.byteLength(path) > SOCKET_PATH_MAX) {
    throw new ForgeError(`the orchestrator's socket path ${path} is longer than ${SOCKET_PATH_MAX} bytes: ` +
      "shorten the forge data folder (XDG_DATA_HOME)");
  }
  return path;
}
// Les sockets de l'hôte : celle que lit l'hôte, celle que le contrôle relaie.
export const humanSocketPath = (): string => socketPath("human.sock");
export const pilotSocketPath = (): string => socketPath("pilot.sock");

// Le dossier des sockets : sur disque, 0700, à l'utilisateur forge, jamais un lien (un lien mènerait
// les sockets où l'on veut) ni un dossier d'un autre. Créé avant les devices : Incus ne crée pas le parent
// d'une socket (`bind: no such file or directory`), et un conteneur qui porte un tel device ne démarre plus.
export function ensureSocketDir(): string {
  const dir = orchestratorSocketDir();
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const st = lstatSync(dir);
  if (!st.isDirectory()) throw new ForgeError(`${dir} is not a folder (a link or a file): remove it, then converge again`);
  if (st.uid !== process.getuid!()) throw new ForgeError(`${dir} belongs to another user: remove it, then converge again`);
  // Le mode demandé à mkdir passe par l'umask, et un dossier d'avant garde le sien : posé à chaque fois.
  chmodSync(dir, 0o700);
  // Le parent seulement 0700 aussi : un dossier du chemin ouvert aux autres les laisserait y lire les noms.
  chmodSync(orchestratorSocketsRoot(), 0o700);
  return dir;
}

// Aucun device d'aucune instance ne monte ce dossier, ni un dossier qui le contient, ni un dossier dedans :
// la socket vue par l'hôte ne doit être à la portée d'aucun conteneur. Refusé avant tout device.
export async function requireSocketDirUnshared(ctx: Context): Promise<void> {
  const dir = realPath(resolve(orchestratorSocketDir()));
  // Une liste en échec refuse : elle ne se lit jamais comme « aucune instance », donc « aucun montage ».
  for (const i of await listInstancesOrFail(ctx)) {
    for (const [name, device] of Object.entries({ ...i.devices, ...i.expandedDevices })) {
      if (device.type !== "disk" || !device.source?.startsWith(sep)) continue;
      const source = realPath(device.source);
      if (within(source, dir) || within(dir, source)) {
        throw new ForgeError(`${i.name}'s device ${name} (${device.source}) mounts the orchestrator's socket folder ${dir}: ` +
          "remove it, then converge again");
      }
    }
  }
}

// L'état d'un device `proxy` voulu, comparé à celui en place : un device qui diffère (un autre propriétaire,
// un mode plus ouvert) est retiré puis reposé, jamais laissé tel quel.
async function ensureProxy(ctx: Context, name: string, device: string, props: Record<string, string>): Promise<void> {
  const present = (await listInstances(ctx)).find((i) => i.name === name)?.devices[device];
  const want = { type: "proxy", ...props };
  const same = present !== undefined && Object.keys(want).length === Object.keys(present).length &&
    Object.entries(want).every(([k, v]) => present[k] === v);
  if (same) return;
  if (present !== undefined) {
    await mustSucceed(`remove ${name}'s device ${device}`, ctx.exec(incus("config", "device", "remove", name, device)));
  }
  await mustSucceed(`add ${name}'s device ${device}`, ctx.exec(incus("config", "device", "add", name, device, "proxy",
    ...Object.entries(props).map(([k, v]) => `${k}=${v}`))));
}

// Les deux sockets de l'hôte, sur le conteneur de l'orchestrateur. `uid` et `gid` sont ceux de
// l'hôte en `bind=host` (ceux du conteneur en `bind=instance`) : l'utilisateur forge, jamais un nombre écrit.
export async function ensureOrchestratorSockets(ctx: Context, name: string): Promise<void> {
  ensureSocketDir();
  await requireSocketDirUnshared(ctx);
  const owner = { uid: String(process.getuid!()), gid: String(process.getgid!()), mode: "0600" };
  await ensureProxy(ctx, name, HUMAN_DEVICE, {
    bind: "host", listen: `unix:${humanSocketPath()}`, connect: `unix:${ORCH_HUMAN_SOCKET}`, ...owner,
  });
  await ensureProxy(ctx, name, PILOT_DEVICE, {
    bind: "host", listen: `unix:${pilotSocketPath()}`, connect: `unix:${ORCH_CHANNEL_SOCKET}`, ...owner,
  });
}

// Le canal du Pilote dans le contrôle : le dossier d'abord (un device ajouté avant lui arrêterait le conteneur
// à son prochain démarrage), puis le device, 1001 (aiuser) seul, et `forge-team`.
export async function ensurePilotChannel(ctx: Context, control: string): Promise<void> {
  await mustSucceed(`create /var/lib/forge in ${control}`, instanceCall(ctx, control, ["exec", control, "--", "mkdir", "-p", "/var/lib/forge"]));
  await ensureProxy(ctx, control, RELAY_DEVICE, {
    bind: "instance", listen: `unix:${PILOT_SOCKET}`, connect: `unix:${pilotSocketPath()}`, uid: "1001", gid: "1001", mode: "0600",
  });
  await pushFile(ctx, "push forge-team", join(repoRoot(), "containers", "common", "forge-team"), control, "/usr/local/bin/forge-team", 0, "755");
}

// Un conteneur de l'orchestrateur qui n'a pas pu naître : ses fichiers de socket restent sur l'hôte quand le
// device part ou que l'instance est supprimée (Incus ne les retire pas) ; un fichier resté n'est la preuve de
// rien. Retirés avec le conteneur.
export function dropSocketFiles(): void {
  for (const path of [humanSocketPath(), pilotSocketPath()]) rmSync(path, { force: true });
}
