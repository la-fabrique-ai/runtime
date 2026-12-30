// Le serveur de l'API : une socket Unix de l'hôte par container du projet.
// L'appelant est le container dont la socket a reçu la connexion, jamais ce que
// la requête dit de lui ; un device `proxy` d'Incus place cette socket dans le
// container (api/access.ts). Les requêtes sont des verbes de mission (missions.ts).
//
// Les VM d'exécuteur (spec 5.6) n'ont pas de socket : Incus n'offre à une VM que
// la forme NAT du device. Elles appellent une écoute TCP sur l'adresse du
// bridge, et l'appelant est l'exécuteur dont la requête porte le secret
// (secrets.ts) ; le champ est retiré avant que la requête soit lue.
import { type Server, type Socket, createServer } from "node:net";
import { timingSafeEqual } from "node:crypto";
import { chmodSync, mkdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { ForgeError } from "../../../shared/src/system/context.ts";
import { formatAddress, parseCidr } from "../../../shared/src/system/ipv4.ts";
import type { ForgeConfig } from "../services/config/config.ts";
import { apiRuntimeDir } from "../services/config/paths.ts";
import { VM_API_PORT } from "../services/incus/objects.ts";
import { ORCHESTRATOR, projectMembers } from "../services/project/project.ts";
import { handleMission, type ApiDeps, type ApiReply } from "./missions.ts";
import { REQUEST_MAX } from "./limits.ts";
import { readSecret } from "./secrets.ts";
import { retryWaitingExecutors, WAITING_RETRY_MS } from "./restarts.ts";
import { startHostWatch } from "./host-watch.ts";
import { capturesRoot, sweepCaptures } from "./captures.ts";
import { readControl } from "../workstation-api/control.ts";

// Une socket Unix tient en 107 octets (sun_path de Linux, moins le zéro final).
const SOCKET_PATH_MAX = 107;
// Une connexion qui n'a pas fini sa ligne en 10 s est coupée.
const LINE_TIMEOUT_MS = 10_000;
// Les connexions ouvertes en même temps sur une écoute, et, sur le canal des
// VM, venant d'une même adresse.
const CONNECTIONS_MAX = 64;
// 16 exécuteurs au plus (project-config.ts) × 4 = 64 : des VM qui restent dans
// leur part n'atteignent pas le plafond de l'écoute.
const PER_SOURCE_MAX = 4;

// Une écoute TCP qui n'a pas pu se lier (le bridge pas encore là au démarrage)
// se retente à ce rythme.
const VM_RETRY_MS = 5_000;

// Pour les tests : `lineTimeoutMs`, qui n'attendent pas 10 s ; `vmEndpoint`, une
// adresse de la boucle locale à la place de celle du bridge ; `vmRetryMs`.
export type ServeDeps = ApiDeps & { captureSweepMs?: number; finishedTickets?: () => Promise<Set<string>>; waitingRetryMs?: number; hostWatchMs?: number; lineTimeoutMs?: number; vmEndpoint?: Endpoint; vmRetryMs?: number };
export type Endpoint = { host: string; port: number };

export function hostSocketPath(container: string): string {
  const path = join(apiRuntimeDir(), `${container}.sock`);
  if (Buffer.byteLength(path) > SOCKET_PATH_MAX) {
    throw new ForgeError(`the API socket path ${path} is longer than ${SOCKET_PATH_MAX} bytes: ` +
      "shorten FORGE_API_RUNTIME");
  }
  return path;
}

const reply = (socket: Socket, r: unknown) => socket.end(`${JSON.stringify(r)}\n`);

// Ce qu'une socket sert : le nom du container appelant et le traitement d'une ligne.
type Listener = { name: string; handle: (line: string) => Promise<ApiReply> };

const vmProject = (cfg: ForgeConfig) => cfg.project?.executors.kind === "vm";

// Les sockets à ouvrir : une par container du projet, aucune sans projet. Dans
// un projet de VM, le contrôle seul en a une. Le conteneur de l'orchestrateur (T-75) a la sienne, qui sert
// ce que servait celle du contrôle : l'appelant y est l'orchestrateur, journalisé sous le nom du contrôle.
// La socket du contrôle reste ouverte tant qu'un contrôle d'avant la migration tient encore l'orchestrateur (T-75.4).
export function listeners(d: ApiDeps): Listener[] {
  if (d.cfg.project === null) return [];
  const vm = vmProject(d.cfg);
  const members = projectMembers(d.cfg.project);
  const out = members.filter((m) => !(vm && m.kind === "executor"))
    .map((m) => ({ name: m.name, handle: (line: string) => handleMission(d, m, line) }));
  const control = members.find((m) => m.kind === "control");
  if (control !== undefined) out.push({ name: ORCHESTRATOR, handle: (line: string) => handleMission(d, control, line) });
  return out;
}

// L'adresse de l'écoute des VM : celle du bridge, sur le port que l'ACL des VM
// et le pare-feu de l'hôte ouvrent (VM_API_PORT).
export function vmEndpoint(cfg: ForgeConfig): Endpoint {
  const cidr = parseCidr(cfg.network.ipv4Address);
  if (cidr === null) throw new ForgeError(`invalid bridge address ${cfg.network.ipv4Address}`);
  return { host: formatAddress(cidr.address), port: VM_API_PORT };
}

type VmCaller = { secret: Buffer; listener: Listener };

// Les VM d'exécuteur que l'écoute TCP connaît : celles dont le secret existe au
// démarrage du service (converge le relance après en avoir créé un).
export function vmCallers(d: ApiDeps): VmCaller[] {
  if (d.cfg.project === null || !vmProject(d.cfg)) return [];
  return projectMembers(d.cfg.project).filter((m) => m.kind === "executor").flatMap((m) => {
    const secret = readSecret(m.name);
    return secret === null ? [] : [{ secret: Buffer.from(secret), listener: { name: m.name, handle: (line: string) => handleMission(d, m, line) } }];
  });
}

const UNKNOWN_CALLER: ApiReply = { ok: false, error: "unknown caller" };

// Comparé en temps constant, à chaque secret : le temps de la réponse ne dit
// ni lequel, ni combien de caractères étaient justes.
function callerOf(callers: VmCaller[], given: unknown): Listener | null {
  if (typeof given !== "string") return null;
  const g = Buffer.from(given);
  let found: Listener | null = null;
  for (const c of callers) {
    if (g.length === c.secret.length && timingSafeEqual(g, c.secret)) found = c.listener;
  }
  return found;
}

// Une ligne reçue par TCP : sans secret connu, un refus, et rien n'est lu
// d'autre ; avec, la ligne sans son secret, traitée comme celle de la socket.
function vmHandle(callers: VmCaller[]): (line: string) => Promise<ApiReply> {
  return async (line) => {
    let req: unknown;
    try {
      req = JSON.parse(line);
    } catch {
      return UNKNOWN_CALLER;
    }
    if (typeof req !== "object" || req === null || Array.isArray(req)) return UNKNOWN_CALLER;
    const { secret, ...rest } = req as Record<string, unknown>;
    const caller = callerOf(callers, secret);
    return caller === null ? UNKNOWN_CALLER : caller.handle(JSON.stringify(rest));
  };
}

// Une requête par connexion : la première ligne, la réponse, puis la fermeture.
// La ligne a LINE_TIMEOUT_MS en tout pour arriver, et non entre deux morceaux :
// un client qui envoie goutte à goutte serait sinon gardé sans fin. Le saut de
// ligne se cherche dans le morceau reçu, et les morceaux ne se joignent qu'une
// fois, à la fin.
function onConnection(d: ServeDeps, caller: Listener, socket: Socket): void {
  const chunks: Buffer[] = [];
  let size = 0;
  const deadline = setTimeout(() => socket.destroy(), d.lineTimeoutMs ?? LINE_TIMEOUT_MS);
  socket.on("close", () => clearTimeout(deadline));
  socket.on("error", () => socket.destroy());
  const onData = (chunk: Buffer) => {
    const at = chunk.indexOf(0x0a);
    const eol = at < 0 ? -1 : size + at;
    chunks.push(chunk);
    size += chunk.length;
    if (eol < 0 && size <= REQUEST_MAX) return;
    socket.off("data", onData);
    socket.pause();
    // La ligne est lue : le délai ne vaut plus. Armé, il couperait une demande
    // plus lente que lui (un `assign` sur un hôte chargé) qui aboutirait quand
    // même, sa réponse perdue : l'agent la croirait échouée et la referait.
    clearTimeout(deadline);
    if (eol < 0 || eol > REQUEST_MAX) return reply(socket, { ok: false, error: "request too long" });
    caller.handle(Buffer.concat(chunks, size).subarray(0, eol).toString("utf8")).then(
      (r) => reply(socket, r),
      (e) => {
        d.ctx.err(`forge api: ${caller.name}: ${e instanceof Error ? e.stack ?? e.message : String(e)}`);
        reply(socket, { ok: false, error: "internal error" });
      });
  };
  socket.on("data", onData);
}

// Une écoute (la socket d'un container, le canal des VM) : au-delà de
// CONNECTIONS_MAX connexions ouvertes en même temps, Node ferme la suivante dès
// son arrivée. Le plafond est par écoute : un container qui remplit la sienne
// n'atteint pas celle des autres. Le canal des VM est partagé, et le plafond y
// compte avant tout secret : `perSource` borne aussi chaque adresse, pour
// qu'une VM ne le remplisse pas seule. L'adresse source d'une VM est sûre : sa
// carte filtre l'IPv4 et la MAC (objects.ts, le profil des VM).
function listener(d: ServeDeps, caller: Listener, track: (s: Socket) => void, perSource?: number): Server {
  const bySource = new Map<string, number>();
  const server = createServer((socket) => {
    if (perSource !== undefined) {
      const from = socket.remoteAddress ?? "";
      const n = bySource.get(from) ?? 0;
      if (n >= perSource) {
        socket.destroy();
        return;
      }
      bySource.set(from, n + 1);
      socket.on("close", () => {
        const left = (bySource.get(from) ?? 1) - 1;
        if (left === 0) bySource.delete(from);
        else bySource.set(from, left);
      });
    }
    track(socket);
    onConnection(d, caller, socket);
  });
  server.maxConnections = CONNECTIONS_MAX;
  return server;
}

// Le balayage des images des tickets finis : toutes les heures.
const CAPTURE_SWEEP_MS = 3_600_000;
async function finishedTickets(ctx: ApiDeps["ctx"]): Promise<Set<string>> {
  const r = await readControl(ctx, { op: "tickets", status: ["done", "cancelled"] }) as { tickets: { id: string }[] };
  return new Set(r.tickets.map((t) => t.id));
}

// Résout quand chaque socket est fermée (le signal), leurs fichiers retirés.
export async function serveApi(d: ServeDeps, signal: AbortSignal): Promise<void> {
  const dir = apiRuntimeDir();
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  chmodSync(dir, 0o700);
  const open = new Set<Socket>();
  const track = (socket: Socket) => {
    open.add(socket);
    socket.on("close", () => open.delete(socket));
  };
  const servers: { server: Server; path: string }[] = [];
  let tcp: Server | null = null;
  let retry: NodeJS.Timeout | null = null;
  const close = async () => {
    if (retry !== null) clearTimeout(retry);
    const all = [...servers.map((s) => s.server), ...(tcp === null ? [] : [tcp])];
    const closed = all.map((server) => new Promise<void>((resolve) => server.close(() => resolve())));
    for (const s of open) s.destroy();
    for (const { path } of servers) rmSync(path, { force: true });
    await Promise.all(closed);
  };
  try {
    for (const m of listeners(d)) {
      const path = hostSocketPath(m.name);
      // Une socket d'un arrêt brutal : listen refuserait l'adresse.
      rmSync(path, { force: true });
      const server = listener(d, m, track);
      servers.push({ server, path });
      await new Promise<void>((resolve, reject) => {
        server.once("error", reject);
        server.listen(path, () => {
          server.off("error", reject);
          resolve();
        });
      });
      chmodSync(path, 0o600);
    }
  } catch (e) {
    await close();
    throw e;
  }
  // L'écoute des VM, à part : qu'elle échoue à se lier ne ferme pas les
  // sockets des containers, et elle se retente seule. Le premier échec seul est
  // dit, pas un par essai.
  if (d.cfg.project !== null && vmProject(d.cfg)) {
    const at = d.vmEndpoint ?? vmEndpoint(d.cfg);
    const vm: Listener = { name: "the VM channel", handle: vmHandle(vmCallers(d)) };
    let told = false;
    const listenVm = () => {
      retry = null;
      const server = listener(d, vm, track, PER_SOURCE_MAX);
      const failed = (e: NodeJS.ErrnoException) => {
        server.close();
        if (signal.aborted) return;
        if (!told) d.ctx.err(`forge api: cannot listen on ${at.host}:${at.port} (${e.code ?? e.message}): trying again every ${(d.vmRetryMs ?? VM_RETRY_MS) / 1000} s`);
        told = true;
        retry = setTimeout(listenVm, d.vmRetryMs ?? VM_RETRY_MS);
      };
      server.once("error", failed);
      server.listen(at.port, at.host, () => {
        server.off("error", failed);
        server.on("error", (e) => d.ctx.err(`forge api: the VM channel: ${e.message}`));
        if (signal.aborted) {
          server.close();
          return;
        }
        tcp = server;
        if (told) d.ctx.out(`forge api: listening on ${at.host}:${at.port}`);
      });
    };
    listenVm();
  }
  // Sans container qui ait besoin d'une socket (un hôte sans projet), rien ne
  // retiendrait le process : un minuteur le garde en vie jusqu'au signal.
  const alive = setInterval(() => {}, 2 ** 30);
  // Ce qui attend de la mémoire (T-18) est réessayé quand une place se libère : voir restarts.ts.
  let retrying = false;
  const waiting = setInterval(() => {
    if (retrying || signal.aborted) return;
    retrying = true;
    void retryWaitingExecutors(d).finally(() => { retrying = false; });
  }, d.waitingRetryMs ?? WAITING_RETRY_MS);
  // T-224 : les alertes de l'hôte se calculent ici, à part du minuteur ci-dessus (un `df` lent ne le retarde pas), et se gardent (host-watch.ts).
  const stopWatch = startHostWatch(d, signal, d.hostWatchMs);  // `hostWatchMs: 0` : pas de surveillance (un test de frontière qui compte les appels à l'hôte) ; le service réel ne le donne jamais.
  // T-181 : les images d'un ticket terminé ou annulé s'effacent après leur délai (captures.ts) ; l'état du ticket vient de l'orchestrateur,
  // et s'il ne répond pas, rien n'est effacé ce tour-ci.
  const sweeping = setInterval(() => {
    void (async () => {
      try {
        const finished = await (d.finishedTickets ?? (() => finishedTickets(d.ctx)))();
        const erased = sweepCaptures(d.captures ?? capturesRoot(), finished, d.now());
        if (erased.length > 0) d.ctx.out(`forge api: erased the images of ${erased.join(", ")} (the ticket is over)`);
      } catch (e) {
        d.ctx.err(`forge api: the images of the finished tickets were not swept: ${e instanceof Error ? e.message : String(e)}`);
      }
    })();
  }, d.captureSweepMs ?? CAPTURE_SWEEP_MS);
  if (!signal.aborted) await new Promise<void>((resolve) => signal.addEventListener("abort", () => resolve(), { once: true }));
  clearInterval(alive);
  clearInterval(waiting);
  stopWatch();
  clearInterval(sweeping);
  await close();
}
