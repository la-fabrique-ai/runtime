// T-206.2: « Envoyer une version » of the Project page (action `prepare.send`). The folder is `.runtime/prepare/` of this machine's clone of the repository (`hosts.json`, never written here), read as
// `forge project prepare send` reads it (no link, bounded: `readLocalScript`) and never run. Nothing under `.runtime/` is written: the folder is read, then handed to the command.
// Two steps, as the screen asks them: without `confirm` it says what would go and sends nothing; with `confirm` it reads the folder AGAIN and sends only if its version is the one the maintainer confirmed.
import { lstatSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { readLocalScript } from "../../src/commands/project/prepare.ts";
import { loadHosts } from "../../src/services/host/state.ts";
import { CommandError, type Results } from "./contract.ts";
import { shownPath } from "./folder-picker.ts";
import { prepareSupported, sendPrepare, type Forge } from "./forge.ts";
import { outdated } from "./rpc.ts";

const FP = /^[0-9a-f]{64}$/;
const isFolder = (path: string): boolean => lstatSync(path, { throwIfNoEntry: false })?.isDirectory() === true; // lstat: a link is not a folder here

export async function prepareSend(forge: Forge, repository: string, confirm: unknown, fingerprint: unknown): Promise<Results["prepare.send"]> {
  if (confirm !== undefined && confirm !== true) throw new CommandError("Demande invalide.");
  if (confirm === true && (typeof fingerprint !== "string" || !FP.test(fingerprint))) throw new CommandError("Envoi refusé : la version à envoyer n’est pas nommée.");
  if (!(await prepareSupported(forge))) throw outdated("Cet hôte ne connaît pas encore le script de préparation : lancez forge update --host depuis cette machine.");
  const hosts = loadHosts().find((h) => h.name === forge.host)?.clones;
  const clone = hosts !== undefined && Object.hasOwn(hosts, repository) ? hosts[repository] : undefined;
  if (clone === undefined) throw new CommandError("Ce dépôt n’a pas de clone sur ce poste : choisissez-le d’abord.");
  // The recorded clone is the maintainer's own, and is still looked at: a folder, not a link, and the same path really (a swap after the choice is not followed).
  try { if (!isFolder(clone) || realpathSync(clone) !== clone) throw new Error(); } catch { throw new CommandError("Le clone enregistré n’est plus un dossier de ce poste : choisissez-le de nouveau."); }
  const folder = join(clone, ".runtime", "prepare");
  // A link at `.runtime` or at the folder is not followed: the folder must be the clone's own.
  if (!isFolder(join(clone, ".runtime")) || !isFolder(folder)) throw new CommandError("Le clone n’a pas de dossier .runtime/prepare/ à envoyer.");
  let local;
  try { local = readLocalScript(folder); } catch { throw new CommandError("Le dossier .runtime/prepare/ ne peut pas être envoyé tel quel : un lien, un nom ou une taille que l’hôte refuserait."); }
  const said = { host: forge.host, repository, folder: shownPath(folder), fingerprint: local.fingerprint, files: local.files.length };
  if (confirm !== true) return { ...said, sent: false };
  if (local.fingerprint !== fingerprint) throw new CommandError("Le dossier a changé depuis votre confirmation : rien n’est envoyé. Relisez-le.", "stale");
  return { ...said, sent: true, ...(await sendPrepare(forge, folder)) };
}
