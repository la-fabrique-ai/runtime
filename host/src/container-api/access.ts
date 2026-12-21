// Le canal de l'API dans chaque container d'un projet : un device `proxy`
// d'Incus, qui fait de la socket de l'hôte une socket du container, et
// `forge-team`, le client qu'un exécuteur lance. Une VM d'exécuteur reçoit à la
// place l'adresse de l'écoute TCP et son secret.
//
// La socket est dans /var/lib/forge, un dossier de root : l'agent ne peut pas
// la supprimer, et le tmpfs que systemd monte sur /run au démarrage ne peut pas
// la cacher.
import { join } from "node:path";
import type { Context } from "../../../shared/src/system/context.ts";
import { mustSucceed } from "../../../shared/src/system/context.ts";
import { deviceNames, incus, instanceCall, listInstancesOrFail, writeForgeFile } from "../services/incus/incus.ts";
import { repoRoot } from "../services/config/paths.ts";
import { hostSocketPath } from "./server.ts";

export const API_DEVICE = "forge-api";
export const CONTAINER_SOCKET = "/var/lib/forge/api.sock";
// Dans une VM d'exécuteur : où et avec quoi forge-team appelle l'API par TCP.
export const VM_API_CONFIG = "/var/lib/forge/api.json";
const API_SERVICE = "forge-api.service";

// Le propriétaire de la socket dans le container : aiuser (1001) dans un
// exécuteur, l'utilisateur de l'orchestrateur (forge-orch, 1002) dans le
// conteneur de l'orchestrateur (T-75 ; le contrôle d'avant la migration).
export type SocketOwner = { uid: number; gid: number };
// Ce qu'une VM d'exécuteur reçoit à la place d'une socket : l'écoute TCP et son secret.
export type VmAccess = { endpoint: { host: string; port: number }; secret: string };
export const AIUSER_SOCKET: SocketOwner = { uid: 1001, gid: 1001 };
export const ORCH_SOCKET: SocketOwner = { uid: 1002, gid: 1002 };

// Le device seul : `bind=instance`, la socket d'écoute est dans le container, la connexion part vers la
// socket de l'hôte. uid, gid et mode : seul `owner` s'y connecte. Le conteneur de l'orchestrateur n'en
// reçoit pas d'autre (ni forge-team : il n'est le client de personne).
export async function ensureApiChannel(ctx: Context, name: string, owner: SocketOwner): Promise<void> {
  const devices = await deviceNames(ctx, name);
  await mustSucceed(`create /var/lib/forge in ${name}`, instanceCall(ctx, name, ["exec", name, "--", "mkdir", "-p", "/var/lib/forge"]));
  const want: Record<string, string> = {
    type: "proxy", bind: "instance", listen: `unix:${CONTAINER_SOCKET}`, connect: `unix:${hostSocketPath(name)}`,
    uid: String(owner.uid), gid: String(owner.gid), mode: "0600",
  };
  if (devices.includes(API_DEVICE)) {
    // Un device déjà là qui diffère (un autre propriétaire, un mode plus ouvert, une autre socket) est retiré puis
    // reposé, jamais laissé tel quel ; une liste qui échoue refuse.
    const present = (await listInstancesOrFail(ctx)).find((i) => i.name === name)?.devices[API_DEVICE];
    const same = present !== undefined && Object.keys(want).length === Object.keys(present).length &&
      Object.entries(want).every(([k, v]) => present[k] === v);
    if (same) return;
    await mustSucceed(`remove ${name}'s old API channel`, ctx.exec(incus("config", "device", "remove", name, API_DEVICE)));
  }
  await mustSucceed(`add the API channel to ${name}`, ctx.exec(incus("config", "device", "add", name, API_DEVICE, "proxy",
    "bind=instance", `listen=unix:${CONTAINER_SOCKET}`, `connect=unix:${hostSocketPath(name)}`,
    `uid=${owner.uid}`, `gid=${owner.gid}`, "mode=0600")));
}

export async function ensureApiAccess(ctx: Context, name: string, owner: SocketOwner): Promise<void> {
  await ensureApiChannel(ctx, name, owner);
  await mustSucceed("push forge-team", writeForgeFile(ctx, name, "/usr/local/bin/forge-team", { file: join(repoRoot(), "containers", "common", "forge-team") }, { mode: "755" }));
}

// Une VM d'exécuteur (spec 5.6) n'a pas de device proxy : son forge-team appelle
// l'écoute TCP de l'hôte, avec le secret de cet exécuteur. Le fichier est à
// root, dans /var/lib/forge (à root), lisible par le groupe d'aiuser (640) : l'agent ne le remplace pas.
// Dans une VM l'agent est root de toute façon : il n'y trouve que son propre secret.
export async function ensureApiAccessVm(ctx: Context, name: string, endpoint: { host: string; port: number }, secret: string): Promise<void> {
  await mustSucceed(`create /var/lib/forge in ${name}`, instanceCall(ctx, name, ["exec", name, "--", "mkdir", "-p", "/var/lib/forge"]));
  const config = `${JSON.stringify({ host: endpoint.host, port: endpoint.port, secret })}\n`;
  await mustSucceed(`write ${VM_API_CONFIG} in ${name}`,
    writeForgeFile(ctx, name, VM_API_CONFIG, config, { mode: "640", gid: AIUSER_SOCKET.gid }));
  await mustSucceed("push forge-team", writeForgeFile(ctx, name, "/usr/local/bin/forge-team", { file: join(repoRoot(), "containers", "common", "forge-team") }, { mode: "755" }));
}

// Le service lit la config au démarrage : un container ajouté n'a sa socket
// qu'après un redémarrage. `try-restart` ne démarre pas un service arrêté, et
// un échec n'arrête pas converge : les containers sont prêts, le service se
// relance à la main.
export async function restartApiService(ctx: Context): Promise<void> {
  const runtime = process.env.XDG_RUNTIME_DIR || `/run/user/${process.getuid!()}`;
  const r = await ctx.exec(["systemctl", "--user", "try-restart", API_SERVICE], { env: { XDG_RUNTIME_DIR: runtime } });
  if (r.code !== 0) {
    ctx.err(`WARNING: could not restart ${API_SERVICE} (${r.stderr.trim() || `exit code ${r.code}`}): ` +
      `the API will not know the new containers until it restarts (systemctl --user restart ${API_SERVICE}).`);
  }
}
