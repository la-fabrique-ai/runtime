// La VM Lima locale `forge-local` : création, démarrage, attente de SSH et de
// cloud-init. Reprend le flux de host/ansible/tests/vm-test.sh (--lima).
import { createServer } from "node:net";
import { existsSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { ForgeError, mustSucceed, type Context } from "../../../../shared/src/system/context.ts";
import { copyFileRangeSupported, fsTypeAt, parseProcMounts, readProcMounts, realAncestor } from "./lima-fs.ts";
import { limaCacheDir, limaHome } from "./paths.ts";
import { sshOption } from "./ssh-config.ts";
import { knownHostsPath } from "../host/state.ts";

export const LIMA_NAME = "forge-local";
export const LIMA_DEFAULT_PORT = 60022;

// L'alias sous lequel la clé d'hôte de la VM est enregistrée : l'inventaire
// généré utilise le même, pour que le playbook retrouve la clé vue ici.
export const HOST_KEY_ALIAS = "forge-local-admin";
const SSH_TRIES = 60;
const SSH_DELAY_MS = 5000;

// `memoryBytes` et `cpus` : 0 quand limactl ne les dit pas.
export type LimaInstance = { status: string; port: number; user: string; memoryBytes: number; cpus: number };
// La taille d'une VM, en GiB et en CPU (forge init, sizing.ts).
export type LimaSize = { memoryGiB: number; cpus: number };

// null quand l'instance n'existe pas (limactl sort en 1, "No instance matching").
export async function limaInstance(ctx: Context, name: string): Promise<LimaInstance | null> {
  const r = await ctx.exec(["limactl", "list", "--json", name]);
  if (r.code !== 0) {
    if (r.code === 1 && /No instance matching/.test(r.stderr)) return null;
    throw new ForgeError(`limactl list failed: ${r.stderr.trim() || `exit code ${r.code}`}`);
  }
  // Un objet JSON par ligne : le premier suffit pour une instance nommée.
  const line = r.stdout.split("\n").find((l) => l.trim() !== "");
  if (!line) return null;
  let data: { status?: unknown; sshLocalPort?: unknown; memory?: unknown; cpus?: unknown; config?: { user?: { name?: unknown } } };
  try {
    data = JSON.parse(line);
  } catch {
    throw new ForgeError(`limactl list returned something unreadable for ${name}`);
  }
  let user = typeof data.config?.user?.name === "string" ? data.config.user.name : "";
  if (!user) {
    // Comme vm-test.sh : on demande à la VM qui est l'admin.
    const s = await ctx.exec(["limactl", "shell", "--workdir", "/", name, "id", "-un"]);
    if (s.code === 0) user = s.stdout.trim();
  }
  return {
    status: typeof data.status === "string" ? data.status : "",
    port: typeof data.sshLocalPort === "number" ? data.sshLocalPort : 0,
    user,
    memoryBytes: typeof data.memory === "number" ? data.memory : 0,
    cpus: typeof data.cpus === "number" ? data.cpus : 0,
  };
}

function tryListen(port: number): Promise<number | null> {
  return new Promise((resolve) => {
    const s = createServer();
    s.once("error", () => resolve(null));
    s.listen(port, "127.0.0.1", () => {
      const got = (s.address() as { port: number }).port;
      s.close(() => resolve(got));
    });
  });
}

// `preferred` s'il se lie sur 127.0.0.1, sinon un port libre choisi par l'OS.
// Jamais 0 : Lima en ferait un port tiré au hasard à chaque démarrage.
export async function freePort(preferred: number): Promise<number> {
  const got = (await tryListen(preferred)) ?? (await tryListen(0));
  if (got === null) throw new ForgeError("no free port on 127.0.0.1");
  return got;
}

export type LimaOptions = {
  // La taille d'une VM neuve ; absente : celle du template.
  size?: LimaSize;
  sleep?: (ms: number) => Promise<void>;
  freePort?: (preferred: number) => Promise<number>;
  // Test seam: the /proc/mounts content the filesystem probe reads; absent:
  // the real one (null off Linux, which disables the probe).
  procMounts?: string | null;
};

export async function ensureLimaVm(
  ctx: Context,
  template: string,
  opts: LimaOptions = {},
): Promise<{ port: number; admin: string; adminKey: string }> {
  const sleep = opts.sleep ?? ((ms) => new Promise<void>((r) => setTimeout(r, ms)));
  const pick = opts.freePort ?? freePort;

  const existing = await limaInstance(ctx, LIMA_NAME);
  // A VM that is created or started may download its image, and limactl then
  // copies it into the VM's directory with copy_file_range(2): on a filesystem
  // without that syscall (a shared mount: virtiofs, 9p, NFS…) the start fails
  // with "copy_file_range failed: invalid argument". Say so before downloading,
  // and keep the download cache on the VM's own filesystem when only the
  // cache's is shared.
  let childEnv: Record<string, string> | undefined;
  if (!existing || existing.status !== "Running") {
    const mounts = opts.procMounts !== undefined ? opts.procMounts : readProcMounts();
    const home = limaHome();
    const homeFs = mounts === null ? null : fsTypeAt(realAncestor(home), parseProcMounts(mounts));
    if (!copyFileRangeSupported(homeFs)) {
      throw new ForgeError(
        `Lima cannot keep its VM in ${home}: it is on a ${homeFs} filesystem, which does not support copy_file_range(2); ` +
        'limactl fails there with "copy_file_range failed: invalid argument" when it copies the downloaded image into the VM\'s directory.\n' +
        "Point LIMA_HOME at a directory on a local filesystem (df -T shows the types; ecryptfs, virtiofs, 9p, NFS and SMB mounts do not work), for example:\n" +
        '  sudo mkdir -p /srv/forge-lima && sudo chown "$USER" /srv/forge-lima\n' +
        "  export LIMA_HOME=/srv/forge-lima   # add it to your shell's rc file to keep it\n" +
        "then run forge install again.",
      );
    }
    const cache = limaCacheDir();
    const cacheFs = mounts === null ? null : fsTypeAt(realAncestor(cache), parseProcMounts(mounts));
    if (!copyFileRangeSupported(cacheFs)) {
      childEnv = { XDG_CACHE_HOME: join(home, ".cache") };
      ctx.err(`Lima's download cache (${cache}) is on a ${cacheFs} filesystem, which limactl cannot copy from: forge points XDG_CACHE_HOME at ${childEnv.XDG_CACHE_HOME} for its limactl calls.`);
    }
  }
  let expected: number;
  if (!existing) {
    // Port fixé pour la vie de la VM : le "0" de Lima en changerait à chaque
    // démarrage, et known_hosts, indexé par port, accepterait en silence une
    // clé d'hôte changée.
    expected = await pick(LIMA_DEFAULT_PORT);
    // Une VM neuve a des clés d'hôte neuves, qu'accept-new refuserait sous les
    // anciens alias (une première installation arrêtée après l'attente SSH,
    // puis limactl delete) : on les oublie avant de la créer.
    await forgetHostKeys(ctx, [LIMA_NAME, HOST_KEY_ALIAS]);
    const size = opts.size ? ["--memory", String(opts.size.memoryGiB), "--cpus", String(opts.size.cpus)] : [];
    await run(ctx, "limactl create", ["limactl", "create", "--tty=false", "--name", LIMA_NAME, "--set", `.ssh.localPort = ${expected}`, ...size, template], childEnv);
  } else {
    if (existing.port === 0) {
      throw new ForgeError(`${LIMA_NAME} picks a new SSH port at each start: it was not created by forge install`);
    }
    expected = existing.port;
  }
  if (!existing || existing.status !== "Running") {
    await run(ctx, "limactl start", ["limactl", "start", "--tty=false", LIMA_NAME], childEnv);
  }

  const vm = await limaInstance(ctx, LIMA_NAME);
  if (!vm) throw new ForgeError(`${LIMA_NAME} disappeared after limactl start`);
  if (vm.port !== expected) {
    throw new ForgeError(`${LIMA_NAME}'s SSH port is ${vm.port || "unknown"}, expected ${expected}`);
  }
  if (!vm.user) throw new ForgeError(`cannot tell which admin user ${LIMA_NAME} has`);

  const adminKey = join(limaHome(), "_config", "user");
  // ssh crée known_hosts mais pas son répertoire.
  mkdirSync(dirname(knownHostsPath()), { recursive: true });
  const ssh = (command: string[]) =>
    ctx.exec([
      "ssh", "-o", "BatchMode=yes", "-o", "ConnectTimeout=5", "-o", "IdentitiesOnly=yes",
      "-o", sshOption("UserKnownHostsFile", knownHostsPath()), "-o", `HostKeyAlias=${HOST_KEY_ALIAS}`,
      "-o", "StrictHostKeyChecking=accept-new",
      "-i", adminKey, "-p", String(vm.port), `${vm.user}@127.0.0.1`, ...command,
    ]);

  let up = false;
  for (let i = 0; i < SSH_TRIES && !up; i++) {
    if (i > 0) await sleep(SSH_DELAY_MS);
    up = (await ssh(["true"])).code === 0;
  }
  if (!up) throw new ForgeError(`SSH on port ${vm.port} never let ${vm.user} into ${LIMA_NAME}`);

  // cloud-init sort en 2 pour "terminé, avec des erreurs récupérables".
  const ci = await ssh(["cloud-init", "status", "--wait"]);
  if (ci.code !== 0 && ci.code !== 2) {
    throw new ForgeError(`cloud-init failed in ${LIMA_NAME} (exit ${ci.code})`);
  }
  return { port: vm.port, admin: vm.user, adminKey };
}

// Une VM trop petite pour la taille choisie, après un oui : arrêtée, agrandie,
// redémarrée (limactl ne change la taille que d'une VM arrêtée).
export async function resizeLimaVm(ctx: Context, name: string, size: LimaSize): Promise<void> {
  await run(ctx, "limactl stop", ["limactl", "stop", name]);
  await run(ctx, "limactl edit", ["limactl", "edit", "--tty=false", "--memory", String(size.memoryGiB), "--cpus", String(size.cpus), name]);
  await run(ctx, "limactl start", ["limactl", "start", "--tty=false", name]);
}

// Retire ces entrées du known_hosts de forge (une entrée absente n'est pas une
// erreur pour ssh-keygen -R ; un fichier absent, si : rien à faire alors).
export async function forgetHostKeys(ctx: Context, entries: string[]): Promise<void> {
  const knownHosts = knownHostsPath();
  if (!existsSync(knownHosts)) return;
  for (const entry of entries) {
    await mustSucceed(`ssh-keygen -R ${entry}`, ctx.exec(["ssh-keygen", "-R", entry, "-f", knownHosts]));
  }
}

// Longue et bavarde (téléchargement de l'image à la première création) : elle
// garde le terminal. `env` se superpose à l'environnement hérité (XDG_CACHE_HOME
// quand le cache de téléchargement de Lima est sur un montage partagé).
async function run(ctx: Context, step: string, argv: string[], env?: Record<string, string>): Promise<void> {
  const code = await ctx.attach(argv, env ? { env } : undefined);
  if (code !== 0) throw new ForgeError(`${step} failed (exit code ${code})`);
}
