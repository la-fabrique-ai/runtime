// Le relais de l'aperçu sur le Mac (spec 2026-12-14-host-preview-design.md, §5) : pour chaque port que la liste
// de lancement relaie, un écouteur sur 127.0.0.1, à un port que le système choisit, ouvert avant le lancement (aucun
// autre programme ne le prend entre-temps). Chaque connexion du navigateur passe par sa propre commande
// `ssh -a <hôte> forge-host team preview pipe <port>`, sur une connexion SSH à part, pour que des pages tenues
// ouvertes ne prennent jamais les sessions de la console. Au plus 8 relais à la fois : une connexion de plus attend
// qu'un se ferme, 30 secondes au plus. Une connexion muette 10 minutes est fermée.
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { chmodSync, closeSync, mkdirSync, openSync, readFileSync, rmSync, writeSync } from "node:fs";
import { createServer, type Server, type Socket } from "node:net";
import { join } from "node:path";
import type { Readable, Writable } from "node:stream";
import { ForgeError } from "../../../../shared/src/system/context.ts";
import { printable } from "../../../../shared/src/safe-text/printable.ts";
import { sshDir } from "../install/paths.ts";
import { sshOption } from "../install/ssh-config.ts";
import { remoteCommand } from "../host/remote.ts";
import type { LaptopHost } from "../host/state.ts";

export const PIPES_MAX = 8;
const WAIT_MS = 30_000;
const IDLE_MS = 10 * 60 * 1000;
// Les connexions qui attendent un relais, au plus : au-delà, fermées tout de suite.
const WAITING_MAX = 64;

/** One pipe to a port of the preview: the bytes both ways, its end, and a way to stop it. Replaced in the tests. */
export type Pipe = { stdin: Writable; stdout: Readable; done: Promise<number>; kill(): void };
export type PipeSpawner = (port: number) => Pipe;

// La connexion SSH de l'aperçu, à part de celle de la console : son propre socket de contrôle.
export function previewControlPath(host: LaptopHost): string {
  const h = createHash("sha256").update(host.name).digest("hex").slice(0, 12);
  return join(sshDir(), "forge-cm", `preview-${h}`);
}

// Le verrou de l'aperçu d'un hôte sur ce Mac, à côté de sa connexion : un second forge preview du même hôte
// refermerait la connexion du premier (ssh -O exit) et arrêterait son container.
export function previewLockFile(host: LaptopHost): string {
  return `${previewControlPath(host)}.lock`;
}

/** Takes this Mac's lock of the host's preview, or refuses while another forge preview of it lives. */
export function takeMacLock(host: LaptopHost, pid = process.pid, alive: (pid: number) => boolean = processAlive): void {
  const path = previewLockFile(host);
  mkdirSync(join(sshDir(), "forge-cm"), { recursive: true, mode: 0o700 });
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const fd = openSync(path, "wx", 0o600);
      try { writeSync(fd, `${pid}\n`); } finally { closeSync(fd); }
      return;
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e;
    }
    let holder = NaN;
    try { holder = Number(readFileSync(path, "utf8").trim()); } catch { /* retiré entre-temps */ }
    if (Number.isInteger(holder) && holder > 1 && holder !== pid && alive(holder)) {
      throw new ForgeError(`a preview of ${host.name} already runs from this Mac (pid ${holder}): stop it first (Ctrl-C in its terminal, or close its Voir window). Nothing run.`);
    }
    rmSync(path, { force: true });
  }
  throw new ForgeError("the preview's lock could not be taken: nothing run");
}

export function releaseMacLock(host: LaptopHost, pid = process.pid): void {
  const path = previewLockFile(host);
  try {
    if (Number(readFileSync(path, "utf8").trim()) !== pid) return;
  } catch { return; }
  rmSync(path, { force: true });
}

function processAlive(pid: number): boolean {
  try { process.kill(pid, 0); return true; } catch (e) { return (e as NodeJS.ErrnoException).code === "EPERM"; }
}

/** Whether the preview's connection is up (authenticated): `ssh -O check` on its control socket. */
export function masterUp(host: LaptopHost): Promise<boolean> {
  return new Promise((resolve) => {
    const child = spawn("ssh", ["-o", sshOption("ControlPath", previewControlPath(host)), "-O", "check", host.name], { stdio: "ignore" });
    child.on("error", () => resolve(false));
    child.on("close", (code) => resolve(code === 0));
  });
}

/** ssh to the host on the preview's own connection, never the agent: the run (`tty` for Ctrl-C) and each pipe. */
export function previewSsh(host: LaptopHost, argv: string[], opts: { tty?: boolean; batch?: boolean } = {}): string[] {
  // Privé, même s'il existait avant (mkdir ne change pas le mode d'un dossier qui est là).
  mkdirSync(join(sshDir(), "forge-cm"), { recursive: true, mode: 0o700 });
  chmodSync(join(sshDir(), "forge-cm"), 0o700);
  // Ni l'agent, ni un LocalForward ou RemoteForward écrit pour l'alias de l'hôte.
  return ["ssh", "-a", "-o", "ForwardAgent=no", "-o", "ClearAllForwardings=yes", ...(opts.batch ? ["-o", "BatchMode=yes"] : []),
    "-o", "ControlMaster=auto", "-o", sshOption("ControlPath", previewControlPath(host)), "-o", "ControlPersist=60",
    ...(opts.tty ? ["-t"] : []), host.name, "--", remoteCommand(argv)];
}

// Le vrai relais : ssh, ses octets en tubes ; sa première ligne d'erreur dite une fois s'il échoue.
export function sshPipe(host: LaptopHost, say: (line: string) => void): PipeSpawner {
  return (port) => {
    const argv = previewSsh(host, ["forge-host", "team", "preview", "pipe", String(port)], { batch: true });
    const child = spawn(argv[0]!, argv.slice(1), { stdio: ["pipe", "pipe", "pipe"] });
    let err = "";
    child.stderr.setEncoding("utf8");
    child.stderr.on("data", (c: string) => { if (err.length < 1000) err += c; });
    const done = new Promise<number>((resolve) => {
      child.on("error", () => resolve(127));
      child.on("close", (code) => {
        if (code !== 0 && err.trim() !== "") say(`A connection to :${port} failed: ${printable(err.trim().split("\n")[0]!).slice(0, 200)}`);
        resolve(code ?? 1);
      });
    });
    child.stdin.on("error", () => {});
    return { stdin: child.stdin, stdout: child.stdout, done, kill: () => { child.kill("SIGTERM"); } };
  };
}

export type Tunnel = {
  /** The Mac's port of each forwarded port of the container. */
  mac: Map<number, number>;
  close(): void;
};

/** Listens on 127.0.0.1 for each port, at a port the system chooses, and relays each connection through a pipe. */
export async function openTunnel(
  ports: number[], pipe: PipeSpawner, say: (line: string) => void,
  opts: { max?: number; waitMs?: number; idleMs?: number } = {},
): Promise<Tunnel> {
  const max = opts.max ?? PIPES_MAX, waitMs = opts.waitMs ?? WAIT_MS, idleMs = opts.idleMs ?? IDLE_MS;
  const servers: Server[] = [];
  const live = new Set<{ socket: Socket; pipe: Pipe }>();
  const waiting: { socket: Socket; port: number; timer: NodeJS.Timeout }[] = [];
  let toldWait = false, closed = false;

  const start = (socket: Socket, port: number) => {
    const p = pipe(port);
    const entry = { socket, pipe: p };
    live.add(entry);
    let ended = false;
    const end = () => {
      if (ended) return;
      ended = true;
      live.delete(entry);
      p.kill();
      socket.destroy();
      next();
    };
    socket.setTimeout(idleMs, end);
    socket.pipe(p.stdin);
    p.stdout.pipe(socket);
    socket.on("error", end);
    socket.on("close", end);
    p.stdout.on("end", () => socket.end());
    void p.done.then(end);
  };
  // Un relais fermé : la plus ancienne connexion qui attend encore prend sa place.
  const next = () => {
    while (!closed && live.size < max && waiting.length > 0) {
      const w = waiting.shift()!;
      clearTimeout(w.timer);
      if (!w.socket.destroyed) start(w.socket, w.port);
    }
  };
  const dropWaiting = (socket: Socket) => {
    const i = waiting.findIndex((w) => w.socket === socket);
    if (i !== -1) { clearTimeout(waiting[i]!.timer); waiting.splice(i, 1); }
  };
  const accept = (port: number) => (socket: Socket) => {
    if (closed) return void socket.destroy();
    if (live.size < max) return start(socket, port);
    if (waiting.length >= WAITING_MAX) return void socket.destroy();
    if (!toldWait) {
      toldWait = true;
      say(`${max} connections open to the preview: one waits (at most ${waitMs / 1000} s)`);
    }
    const timer = setTimeout(() => { dropWaiting(socket); socket.destroy(); }, waitMs);
    timer.unref();
    waiting.push({ socket, port, timer });
    socket.on("close", () => dropWaiting(socket));
  };

  const mac = new Map<number, number>();
  try {
    for (const port of ports) {
      const server = createServer(accept(port));
      servers.push(server);
      await new Promise<void>((resolve, reject) => {
        server.once("error", reject);
        server.listen(0, "127.0.0.1", () => resolve());
      });
      const address = server.address();
      if (address === null || typeof address === "string") throw new Error("the system gave no port");
      mac.set(port, address.port);
    }
  } catch (e) {
    for (const s of servers) s.close();
    throw e;
  }
  return {
    mac,
    close: () => {
      closed = true;
      for (const s of servers) s.close();
      for (const w of waiting.splice(0)) { clearTimeout(w.timer); w.socket.destroy(); }
      for (const e of [...live]) { e.pipe.kill(); e.socket.destroy(); }
      live.clear();
    },
  };
}
