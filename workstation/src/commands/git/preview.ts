// forge preview <ticket> : le bouton Voir de la console
// (spec 2026-12-14-host-preview-design.md). Le code ne tourne jamais sur ce Mac :
// l'hôte le lance dans le container d'aperçu du projet, par sa liste de
// lancement du dépôt du ticket (forge-host team preview run). Ce Mac ouvre d'abord, pour chaque
// port que la liste relaie, un écouteur sur 127.0.0.1 à un port que le système
// choisit, donne ces ports à l'hôte (FORGE_PREVIEW_URL_<port>), puis relaie
// chaque connexion du navigateur par ssh (services/preview/tunnel.ts). Quand
// chaque page répond, la première s'ouvre dans un Chrome au profil jetable
// (services/preview/browser.ts), jamais dans le navigateur de la console.
// Ctrl-C, ou la fermeture du terminal, arrête l'aperçu des deux côtés.
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { request } from "node:http";
import { ForgeError, type Context } from "../../../../shared/src/system/context.ts";
import { UsageError } from "../../../../shared/src/workstation-api/envelope.ts";
import { forwardedPorts, urlPort, type Launch } from "../../../../shared/src/workstation-api/launch.ts";
import { printable } from "../../../../shared/src/safe-text/printable.ts";
import { previewRepository } from "../../../../shared/src/ticket/previewed.ts";
import { isTicketId } from "../../../../shared/src/ticket/model.ts";
import { callHost } from "../../services/host/rpc-client.ts";
import { selectHost, type LaptopHost } from "../../services/host/state.ts";
import { openIsolated, sweepProfiles } from "../../services/preview/browser.ts";
import { masterUp, openTunnel, previewControlPath, previewSsh, releaseMacLock, sshPipe, takeMacLock, type PipeSpawner } from "../../services/preview/tunnel.ts";
import { sshOption } from "../../services/install/ssh-config.ts";

/** What the command runs and watches; the tests replace them. */
export type PreviewDeps = {
  run?: (argv: string[]) => { done: Promise<number>; kill(): void };
  pipe?: PipeSpawner;
  // Une page répond-elle (n'importe quelle réponse HTTP) ?
  probe?: (url: string) => Promise<boolean>;
  // Ouvre la page dans un navigateur isolé ; close() le ferme et efface son profil.
  open?: (url: string) => { close(): Promise<void> } | null;
  // Ce qui arrête l'aperçu de l'extérieur (Ctrl-C, la fenêtre de Voir fermée) : appelle `stop`, rend de quoi s'en détacher.
  onSignal?: (stop: () => void) => () => void;
  // L'attente entre deux essais d'une page.
  pollMs?: number;
  // La connexion de l'aperçu est-elle en place (authentifiée) ? Aucun essai de page avant.
  connected?: () => Promise<boolean>;
};

export async function cmdPreview(
  ctx: Context, ticket: string | undefined, opts: { host?: string; yes?: boolean; main?: boolean; deps?: PreviewDeps } = {},
): Promise<number> {
  const usage = "usage: forge preview <ticket> [--yes] [--host <name>]\n       forge preview --main [--yes] [--host <name>]";
  if (opts.main === true) {
    if (ticket !== undefined) throw new UsageError(usage);
    return previewMain(ctx, opts, usage);
  }
  if (ticket === undefined || !isTicketId(ticket)) throw new UsageError(usage);
  const host = await selectHost(ctx, opts.host);

  // Le dépôt du ticket (la règle de la pile que l'hôte lit), puis la liste de lancement de ce dépôt.
  const found = await callHost(ctx, host, "ticket.read", { id: ticket });
  if (!found.ok) throw new ForgeError(`${host.name}: ${found.error.message}`);
  const t = found.data.ticket as { repositories?: unknown };
  const repositories = Array.isArray(t.repositories) ? t.repositories.flatMap((r: unknown) => (typeof (r as { name?: unknown })?.name === "string" ? [{ name: (r as { name: string }).name }] : [])) : [];
  const subtasks = found.data.subtasks.flatMap((s: unknown) => {
    const x = s as { kind?: unknown; repository?: unknown; status?: unknown };
    return typeof x.kind === "string" && typeof x.repository === "string" && typeof x.status === "string" ? [{ kind: x.kind, repository: x.repository, status: x.status }] : [];
  });
  const repository = previewRepository(repositories, subtasks);
  if (repository === null) throw new ForgeError(`${ticket} has no sub-task with code yet: nothing to show`);
  const read = await callHost(ctx, host, "launch.read", { repository });
  if (!read.ok) throw new ForgeError(`${host.name}: ${read.error.message}`);
  const launch = read.data.launch;
  if (launch === null) throw new ForgeError(`${repository} has no launch list on ${host.name}: ${ticket} cannot be previewed (forge call launch.write, or the console's Prévisualisation settings)`);
  const label = `${ticket} (${repository})`;

  // Le code tourne sur l'hôte, dans un container : le geste de la console vaut le oui, à la main la question est posée.
  const asked = `This runs ${label}'s code on ${host.name}, in the project's preview container, by its launch list. Go on?`;
  if (opts.yes !== true && (await ctx.prompt.pick(asked, ["yes", "no"])) !== 1) {
    ctx.err("Nothing run.");
    return 1;
  }

  // Un seul forge preview de cet hôte à la fois depuis ce Mac : un second refuse avant d'ouvrir quoi que ce soit.
  takeMacLock(host);
  try {
    return await runPreview(ctx, host, ticket, launch, opts.deps ?? {});
  } finally {
    releaseMacLock(host);
  }
}

// forge preview --main (spec §6): the project's first repository, at its base branch, on the host's preview container.
async function previewMain(
  ctx: Context, opts: { host?: string; yes?: boolean; deps?: PreviewDeps }, usage: string,
): Promise<number> {
  const host = await selectHost(ctx, opts.host);
  const read = await callHost(ctx, host, "project.read", {});
  if (!read.ok) throw new ForgeError(`${host.name}: ${read.error.message}`);
  const repositories = (read.data.project as { repositories?: Record<string, unknown> }).repositories ?? {};
  const repository = Object.keys(repositories)[0];
  if (repository === undefined) throw new ForgeError(`${host.name}: the project has no repository: nothing to show`);
  const list = await callHost(ctx, host, "launch.read", { repository });
  if (!list.ok) throw new ForgeError(`${host.name}: ${list.error.message}`);
  const launch = list.data.launch;
  if (launch === null) throw new ForgeError(`${repository} has no launch list on ${host.name}: --main cannot be previewed (forge call launch.write, or the console's Prévisualisation settings)`);
  const label = `main (${repository})`;
  const asked = `This runs ${label}'s code on ${host.name}, in the project's preview container, by its launch list. Go on?`;
  if (opts.yes !== true && (await ctx.prompt.pick(asked, ["yes", "no"])) !== 1) {
    ctx.err("Nothing run.");
    return 1;
  }
  takeMacLock(host);
  try {
    return await runPreview(ctx, host, "--main", launch, opts.deps ?? {});
  } finally {
    releaseMacLock(host);
  }
}

async function runPreview(ctx: Context, host: LaptopHost, target: string, launch: Launch, deps: PreviewDeps): Promise<number> {
  if (deps.open === undefined) sweepProfiles();
  const forwarded = forwardedPorts(launch);
  // Tant que la page n'est pas prête, l'attente essaie le relais chaque seconde et ses échecs sont attendus
  // (le container se construit, le service démarre) : ils ne se disent qu'une fois la page prête.
  let shown = false;
  const pipeSay = (line: string) => { if (shown) ctx.err(line); };
  const tunnel = await openTunnel(forwarded.map((f) => f.port), deps.pipe ?? sshPipe(host, pipeSay), ctx.err);
  const ports = [...tunnel.mac].map(([c, m]) => `${c}=${m}`).join(",");
  // `--main` starts with a dash: a `--` before the target keeps the host's parser from reading it as an option.
  const argv = ["forge-host", "team", "preview", "run", ...(target.startsWith("-") ? ["--", target] : [target]), ...(ports === "" ? [] : ["--ports", ports])];
  const run = (deps.run ?? attached)(previewSsh(host, argv, { tty: process.stdin.isTTY === true }));
  let over = false;
  const finished = run.done.finally(() => { over = true; });
  let browser: { close(): Promise<void> } | null = null;
  // Un signal arrête le run ; le finally ferme alors le navigateur, son profil et le relais.
  const detach = (deps.onSignal ?? processSignals)(() => run.kill());
  try {
    const connected = deps.connected ?? (() => masterUp(host));
    const ready = showWhenReady(ctx, launch, tunnel.mac, deps, () => over, () => { shown = true; }, connected).then((b) => { browser = b; });
    const code = await finished;
    await ready;
    return code;
  } finally {
    detach();
    tunnel.close();
    closeConnection(host);
    await (browser as { close(): Promise<void> } | null)?.close();
  }
}

// Chaque page attendue par le relais du Mac ; toutes prêtes, la table des ports, puis la première dans le navigateur
// isolé. Rien si le run finit avant.
async function showWhenReady(
  ctx: Context, launch: Launch, mac: Map<number, number>, deps: PreviewDeps, over: () => boolean, onReady: () => void,
  connected: () => Promise<boolean>,
): Promise<{ close(): Promise<void> } | null> {
  const probe = deps.probe ?? httpAnswers;
  // Aucun essai avant que la connexion du run soit authentifiée : chaque essai passerait sinon par sa propre
  // authentification (un appui de la clé de plus).
  while (!(await connected())) {
    if (over()) return null;
    await new Promise((r) => setTimeout(r, deps.pollMs ?? 500));
  }
  const pages = launch.services.flatMap((s) => {
    if (s.url === undefined) return [];
    const u = new URL(s.url);
    u.hostname = "127.0.0.1";
    u.port = String(mac.get(urlPort(s.url)!)!);
    return [{ name: s.name, url: u.toString() }];
  });
  for (const page of pages) {
    while (!(await probe(page.url))) {
      if (over()) return null;
      await new Promise((r) => setTimeout(r, deps.pollMs ?? 1000));
    }
    ctx.err(`[${printable(page.name)}] ready`);
  }
  if (over()) return null;
  onReady();
  ctx.err("Forwarded (this Mac → the preview):");
  for (const f of forwardedPorts(launch)) ctx.err(`  ${printable(f.service)}  http://127.0.0.1:${mac.get(f.port)} → :${f.port}`);
  const first = pages[0];
  if (first === undefined) return null;
  ctx.err(`Showing ${printable(first.name)} in a browser of its own, emptied when the preview stops. Ctrl-C stops the preview.`);
  return (deps.open ?? ((url: string) => openIsolated(url, ctx.err)))(first.url);
}

// Une réponse HTTP, quelle qu'elle soit, dans les 3 secondes.
function httpAnswers(url: string): Promise<boolean> {
  return new Promise((resolve) => {
    const req = request(url, { method: "GET", timeout: 3000 }, (res) => { res.resume(); resolve(true); });
    req.on("timeout", () => { req.destroy(); resolve(false); });
    req.on("error", () => resolve(false));
    req.end();
  });
}

// Le run, attaché au terminal : sa sortie arrive telle que l'hôte l'a rendue imprimable.
function attached(argv: string[]): { done: Promise<number>; kill(): void } {
  const child = spawn(argv[0]!, argv.slice(1), { stdio: "inherit" });
  const done = new Promise<number>((resolve) => {
    child.on("error", () => resolve(127));
    child.on("close", (code, signal) => resolve(code ?? (signal ? 130 : 1)));
  });
  return { done, kill: () => { child.kill("SIGTERM"); } };
}

// La connexion de l'aperçu se ferme avec lui : aucune session ne reste ouverte sur l'hôte.
function closeConnection(host: LaptopHost): void {
  if (!existsSync(previewControlPath(host))) return;
  const child = spawn("ssh", ["-o", sshOption("ControlPath", previewControlPath(host)), "-O", "exit", host.name], { stdio: "ignore" });
  child.on("error", () => {});
}

// SIGHUP (la fenêtre de Voir fermée), SIGINT (Ctrl-C sans terminal distant), SIGTERM : sans eux, Node sortirait
// sans son finally, et le profil du navigateur resterait.
function processSignals(stop: () => void): () => void {
  const signals = ["SIGHUP", "SIGINT", "SIGTERM"] as const;
  for (const s of signals) process.on(s, stop);
  return () => { for (const s of signals) process.off(s, stop); };
}
