// forge preview <ticket> : le bouton Voir de la console. Relit le ticket
// (forge fetch), pose le haut de sa pile dans un worktree à part du clone
// (le dossier de travail de l'humain ne bouge pas), puis, après un oui, y
// installe les dépendances et lance le serveur de dev sur ce Mac ; la première
// adresse locale qu'il écrit s'ouvre dans le navigateur de la console. Le
// serveur tourne tant que son terminal est ouvert (Ctrl-C l'arrête). Un seul
// aperçu à la fois sur la machine : un nouvel aperçu arrête d'abord ceux qui
// tournent, de ce ticket comme des autres (un projet fixe souvent son port).
import { spawn } from "node:child_process";
import { existsSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { ForgeError, mustSucceed, type Context } from "../../../../shared/src/system/context.ts";
import { UsageError } from "../../../../shared/src/workstation-api/envelope.ts";
import { localUrl, packageManager, webRun } from "../../services/git/preview.ts";
import { laptopDataDir, repoRoot } from "../../services/install/paths.ts";
import { isTicketId } from "../../../../shared/src/ticket/model.ts";
import { cmdFetch } from "./fetch.ts";

/** Where a ticket's preview worktree lives, beside forge's other data: one per clone and ticket. */
export function previewDir(clonePath: string, ticket: string): string {
  return join(laptopDataDir(), "previews", `${basename(clonePath)}-${ticket}`);
}

// `yes` : le geste qui a lancé l'aperçu vaut le oui (le bouton Voir de la console) ; sans lui, la question est posée.
export async function cmdPreview(ctx: Context, ticket: string | undefined, opts: { host?: string; yes?: boolean } = {}): Promise<number> {
  if (ticket === undefined || !isTicketId(ticket)) throw new UsageError("usage: forge preview <ticket> [--yes] [--host <name>]");

  // Relire d'abord : ce que dit le fetch va sur stderr, sa ligne JSON donne le clone et le haut de la pile.
  let line = "";
  const fetched = await cmdFetch({ ...ctx, out: (l) => { line = l; } }, { ticket, host: opts.host, json: true });
  if (fetched !== 0) return fetched;
  const read = JSON.parse(line) as { clonePath: string; headSha: string | null; unfinished: string[] };
  if (read.headSha === null) throw new ForgeError(`${ticket} has no branch in this clone yet: nothing to show`);
  if (read.unfinished.length > 0) ctx.err(`${ticket} is still moving: ${read.unfinished.join(", ")} not done`);

  // Un worktree détaché sur le haut de la pile, réutilisé d'une fois sur l'autre (ses dépendances restent).
  const dir = previewDir(read.clonePath, ticket);
  await stopPreviews(ctx);
  await placeWorktree(ctx, read.clonePath, dir, read.headSha);
  ctx.err(`${ticket} at ${read.headSha.slice(0, 12)}, in ${dir}`);

  const pkgPath = join(dir, "package.json");
  const files = readdirSync(dir);
  const run = webRun(existsSync(pkgPath) ? readFileSync(pkgPath, "utf8") : null, files);
  if (run === null) throw new ForgeError(`${ticket} is not a web project: no index.html at its root, and no dev or start script of a web framework, nothing to run`);
  if ("static" in run) {
    // Une page sans script : un serveur de fichiers sur 127.0.0.1, un port libre ; rien du projet ne s'exécute ici.
    ctx.err("No dev or start script: serving the folder as static files.");
    return serve(ctx, dir, ["python3", "-m", "http.server", "0", "--bind", "127.0.0.1"]);
  }
  const pm = packageManager(files);

  // Le code vient des agents : il ne tourne sur ce Mac qu'après un oui, la commande sous les yeux.
  const asked = `This runs the agents' code on this Mac, with your rights: ${pm} install, then ${pm} run ${run.script}. Go on?`;
  if (opts.yes === true) ctx.err(`Running the agents' code on this Mac: ${pm} install, then ${pm} run ${run.script}.`);
  else if ((await ctx.prompt.pick(asked, ["yes", "no"])) !== 1) {
    ctx.err("Nothing run.");
    return 1;
  }
  const installed = await ctx.attach([pm, "install"], { cwd: dir });
  if (installed !== 0) throw new ForgeError(`${pm} install failed (exit code ${installed})`);
  return serve(ctx, dir, [pm, "run", run.script]);
}

/**
 * A worktree of `clonePath` at `dir`, detached on `sha`, apart from the human's working folder (which does not move):
 * reused from one time to the next (checked out again, by force), else added. It is put in place without downloading
 * Git LFS files (GIT_LFS_SKIP_SMUDGE=1): an unreachable object failed the whole checkout (#192); lfsPull then brings
 * what it can reach. `forge preview` and `forge review` ({tree}) put theirs this way.
 */
export async function placeWorktree(ctx: Context, clonePath: string, dir: string, sha: string): Promise<void> {
  if (existsSync(join(dir, ".git"))) {
    await mustSucceed("git checkout", ctx.exec(["git", "checkout", "--detach", "--force", sha], { cwd: dir, env: LFS_SKIP }));
  } else {
    await ctx.exec(["git", "worktree", "prune"], { cwd: clonePath });
    await mustSucceed("git worktree add", ctx.exec(["git", "worktree", "add", "--detach", "--force", dir, sha], { cwd: clonePath, env: LFS_SKIP }));
  }
  await lfsPull(ctx, dir);
}

const LFS_SKIP = { GIT_LFS_SKIP_SMUDGE: "1" };

// Un aperçu a besoin du contenu des fichiers Git LFS (une image, une police) : git lfs pull remplace dans le worktree
// les pointeurs dont il peut télécharger l'objet ; ceux qu'il ne peut pas joindre restent des pointeurs, et l'aperçu
// continue. Sans git-lfs, ou sans fichier LFS au haut de la pile, rien à faire.
async function lfsPull(ctx: Context, dir: string): Promise<void> {
  const listed = await ctx.exec(["git", "lfs", "ls-files", "--name-only"], { cwd: dir });
  if (listed.code !== 0 || listed.stdout.trim() === "") return;
  const pulled = await ctx.exec(["git", "lfs", "pull"], { cwd: dir });
  if (pulled.code !== 0) ctx.err("Some Git LFS files could not be downloaded: they stay pointers in the preview.");
}

// Le serveur d'un aperçu, gardé à côté de son worktree : son groupe de processus et la commande qui l'a lancé.
const pidFile = (dir: string) => `${dir}.server.json`;
type Server = { pid: number; args: string };

// Le serveur que pidFile désigne tourne-t-il encore ? Un pid réutilisé par un autre programme ne compte pas : la
// commande du processus doit porter les arguments du serveur.
async function running(ctx: Context, server: Server): Promise<boolean> {
  const r = await ctx.exec(["ps", "-o", "command=", "-p", String(server.pid)]);
  return r.code === 0 && r.stdout.includes(server.args);
}

/** Stops every preview server that still runs, whatever its ticket: each one's whole process group, gently, then for good. */
export async function stopPreviews(ctx: Context): Promise<void> {
  const folder = join(laptopDataDir(), "previews");
  let names: string[];
  try { names = readdirSync(folder); } catch { return; }
  for (const name of names.filter((n) => n.endsWith(".server.json"))) {
    await stopServer(ctx, join(folder, name.slice(0, -".server.json".length)));
  }
}

async function stopServer(ctx: Context, dir: string): Promise<void> {
  let server: Server;
  try {
    server = JSON.parse(readFileSync(pidFile(dir), "utf8")) as Server;
    if (!Number.isInteger(server.pid) || server.pid <= 1 || typeof server.args !== "string") throw new Error();
  } catch {
    rmSync(pidFile(dir), { force: true });
    return;
  }
  if (await running(ctx, server)) {
    ctx.err(`Stopping the preview server of ${basename(dir)} (process ${server.pid}).`);
    const signal = (sig: NodeJS.Signals) => { try { process.kill(-server.pid, sig); } catch { /* already gone */ } };
    signal("SIGTERM");
    for (let i = 0; i < 25 && (await running(ctx, server)); i++) await new Promise((r) => setTimeout(r, 200));
    if (await running(ctx, server)) signal("SIGKILL");
  }
  rmSync(pidFile(dir), { force: true });
}

// Le serveur, sa sortie recopiée telle quelle ; sa première adresse locale part au navigateur de la console, une fois.
// Il a son propre groupe de processus, que l'aperçu suivant peut arrêter entier ; les signaux du terminal (Ctrl-C,
// sa fermeture) lui sont transmis.
function serve(ctx: Context, dir: string, argv: string[]): Promise<number> {
  return new Promise((resolve, reject) => {
    // BROWSER=none : un serveur qui ouvrirait le navigateur du système (Create React App) ne le fait pas.
    // PYTHONUNBUFFERED : un serveur Python écrit son adresse tout de suite, même dans un tube.
    const env = { ...process.env, BROWSER: "none", PYTHONUNBUFFERED: "1" };
    const child = spawn(argv[0]!, argv.slice(1), { cwd: dir, env, stdio: ["inherit", "pipe", "pipe"], detached: true });
    const pid = child.pid;
    if (pid !== undefined) {
      writeFileSync(pidFile(dir), JSON.stringify({ pid, args: argv.slice(1).join(" ") } satisfies Server) + "\n");
      for (const sig of ["SIGINT", "SIGTERM", "SIGHUP"] as const) process.on(sig, () => { try { process.kill(-pid, sig); } catch { /* gone */ } });
      process.on("exit", () => { try { process.kill(-pid, "SIGTERM"); } catch { /* gone */ } });
    }
    let seen = "";
    let shown = false;
    const watch = (chunk: Buffer, to: NodeJS.WriteStream) => {
      to.write(chunk);
      if (shown) return;
      seen = (seen + chunk.toString("utf8")).slice(-4096);
      const url = localUrl(seen);
      if (url === null) return;
      shown = true;
      ctx.err(`Showing ${url} in the console's browser.`);
      const browse = spawn(join(repoRoot(), "workstation", "console", "browse.sh"), [url], { stdio: ["ignore", "ignore", "inherit"] });
      browse.on("error", () => ctx.err(`Could not reach the console's browser: open ${url} yourself.`));
    };
    child.stdout.on("data", (c: Buffer) => watch(c, process.stdout));
    child.stderr.on("data", (c: Buffer) => watch(c, process.stderr));
    child.on("error", (e) => reject(new ForgeError(`${argv.join(" ")} did not start: ${e.message}`)));
    child.on("close", (code) => {
      if (!shown) ctx.err(`The server stopped (exit code ${code ?? "none"}) before giving a local address: nothing shown. Its output is above.`);
      // Le fichier n'est retiré que s'il désigne encore ce serveur.
      try { if ((JSON.parse(readFileSync(pidFile(dir), "utf8")) as Server).pid === pid) rmSync(pidFile(dir), { force: true }); } catch { /* none */ }
      resolve(code ?? 1);
    });
  });
}
