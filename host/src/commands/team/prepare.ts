// forge team prepare-push | prepare-read | prepare-remove (hôte, T-169) : le script de préparation du projet, que seul l'humain
// écrit, depuis son poste (forge project). Aucun verbe d'un agent n'y passe : ces commandes sont celles de l'hôte, lancées par
// SSH au compte de l'utilisateur forge, comme `briefs-push`.
//
// - prepare-push : l'archive du dossier (stdin) est lue par le lecteur strict des briefs, avec des bornes plus basses ; un dossier
//   hors bornes est refusé en entier. Le dossier est remplacé, puis l'application des réglages dit l'effet par exécuteur.
// - prepare-read : l'empreinte, les fichiers et l'état de chaque exécuteur ; avec un chemin, le texte de ce fichier.
// - prepare-remove : retire le dossier ; les exécuteurs qui l'avaient joué sont refaits comme pour un script changé.
import { randomUUID } from "node:crypto";
import { lstatSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Context } from "../../../../shared/src/system/context.ts";
import { ForgeError } from "../../../../shared/src/system/context.ts";
import type { ProjectConfig } from "../../../../shared/src/config/project-config.ts";
import { isPreparePath, PREPARE_BOUNDS } from "../../../../shared/src/workstation-api/prepare-script.ts";
import { MISSION_KEY, readHeld } from "../../container-api/missions.ts";
import { pauseMarked } from "../../container-api/pause-marks.ts";
import type { ForgeConfig } from "../../services/config/config.ts";
import { prepareDir } from "../../services/config/paths.ts";
import { listInstances } from "../../services/incus/incus.ts";
import { projectMembers, type TeamOptions } from "../../services/project/project.ts";
import { applyPrepareChange } from "../../services/project/prepare-redo.ts";
import { installPrepareArchive, readPrepareScript, removePrepareScript } from "../../services/project/prepare-script.ts";
import { prepareMark } from "../../services/project/prepare-state.ts";

// Ce que l'archive d'un dossier peut peser au plus : le dossier, et l'en-tête de chaque fichier.
const ARCHIVE_MAX = PREPARE_BOUNDS.setBytes + PREPARE_BOUNDS.files * 2048 + 1024 * 1024;

async function stdinArchive(): Promise<Buffer> {
  if (process.stdin.isTTY) throw new ForgeError("the archive is read from stdin: forge project sends it");
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of process.stdin) {
    size += (chunk as Buffer).length;
    if (size > ARCHIVE_MAX) throw new ForgeError(`the archive is larger than ${ARCHIVE_MAX} bytes`);
    chunks.push(chunk as Buffer);
  }
  return Buffer.concat(chunks);
}

export async function preparePushCommand(ctx: Context, cfg: ForgeConfig, p: ProjectConfig, opts: TeamOptions): Promise<number> {
  // L'archive dans un fichier du dossier de configuration (0600, en exclusif), à côté du dossier qu'elle va remplacer.
  const dir = prepareDir();
  const parent = join(dir, "..");
  mkdirSync(parent, { recursive: true, mode: 0o700 });
  const archive = join(parent, `.prepare-incoming-${randomUUID()}.tar`);
  let installed: ReturnType<typeof installPrepareArchive>;
  try {
    writeFileSync(archive, await (opts.stdinBytes ?? stdinArchive)(), { mode: 0o600, flag: "wx" });
    installed = installPrepareArchive(archive);
  } finally {
    rmSync(archive, { force: true });
  }
  const executors = await applyPrepareChange(ctx, cfg, p, installed.script, { kvm: opts.kvm, ...(opts.hostMemory === undefined ? {} : { hostMemory: opts.hostMemory }) });
  ctx.out(JSON.stringify({ version: 1, fingerprint: installed.script.fingerprint, previous: installed.previous, files: installed.script.files.length, executors }));
  return 0;
}

export async function prepareRemoveCommand(ctx: Context, cfg: ForgeConfig, p: ProjectConfig, opts: TeamOptions): Promise<number> {
  const previous = removePrepareScript();
  const executors = await applyPrepareChange(ctx, cfg, p, null, { kvm: opts.kvm, ...(opts.hostMemory === undefined ? {} : { hostMemory: opts.hostMemory }) });
  ctx.out(JSON.stringify({ version: 1, fingerprint: null, previous, files: 0, executors }));
  return 0;
}

// Une lecture : sans chemin, le dossier et l'état de chaque exécuteur ; avec un chemin, le texte du fichier (un fichier binaire ne se lit pas).
export async function prepareReadCommand(ctx: Context, p: ProjectConfig, path: string | undefined): Promise<number> {
  const script = readPrepareScript();
  if (path !== undefined) {
    if (script === null) throw new ForgeError("the project has no preparation script");
    if (!isPreparePath(path) || !script.files.some((f) => f.path === path)) throw new ForgeError(`${JSON.stringify(path.slice(0, 80))} is not a file of the preparation script`);
    const abs = join(prepareDir(), path);
    if (!lstatSync(abs).isFile()) throw new ForgeError(`${path} is not a regular file`);
    const bytes = readFileSync(abs);
    if (bytes.includes(0)) throw new ForgeError(`${path} is not a text file`);
    ctx.out(JSON.stringify({ version: 1, path, bytes: bytes.length, text: bytes.toString("utf8") }));
    return 0;
  }
  const instances = new Map((await listInstances(ctx)).map((i) => [i.name, i]));
  const executors = projectMembers(p).filter((m) => m.kind === "executor").map((m) => {
    const i = instances.get(m.name);
    const mark = prepareMark(i?.config);
    const held = i === undefined ? null : readHeld(i.config[MISSION_KEY]);
    return {
      executor: m.name, present: i !== undefined,
      state: mark === null ? null : mark === "unreadable" ? "failed" : mark.state,
      fingerprint: mark === null || mark === "unreadable" ? null : mark.fingerprint,
      at: mark === null || mark === "unreadable" ? null : mark.at,
      seconds: mark === null || mark === "unreadable" ? null : mark.seconds,
      busy: held !== null || (i !== undefined && pauseMarked(i.config)),
    };
  });
  ctx.out(JSON.stringify({ version: 1, script: script === null ? null : { fingerprint: script.fingerprint, files: script.files.map(({ path: f, bytes }) => ({ path: f, bytes })) }, executors }));
  return 0;
}
