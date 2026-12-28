// « Déposer » one brief of the briefs folder of this machine (T-196): `forge briefs push --brief <brief> --host <host>`, run as the command does it, with no folder and no
// set given: they are the host's in hosts.json. The result is the command's exit code (done; refused, with its reason when it can be read; stale; unknown), and an unknown
// outcome is settled by reading the host's versions back and comparing the files with this machine's.
import { lstatSync } from "node:fs";
import { join } from "node:path";
import { isBriefPath } from "../../../shared/src/ticket/brief-links.ts";
import { BRIEF_BOUNDS } from "../../../shared/src/workstation-api/briefs-archive.ts";
import { createHash } from "node:crypto";
import { createContext } from "../../../shared/src/system/context.ts";
import { loadHosts } from "../../src/services/host/state.ts";
import { briefOf } from "../../src/services/briefs/local.ts";
import { parseEntries } from "../../src/services/briefs/state.ts";
import { CommandError, type Results } from "./contract.ts";
import { cleanLine } from "./brief-text.ts";
import { readRegular, walk } from "./briefs-local.ts";
import { plainVerb, type Forge } from "./forge.ts";
import { REFUSED, UNREACHABLE } from "./rpc.ts";

const PUSH_TIMEOUT_MS = 180_000;
const UNKNOWN = "Forge n’a pas confirmé le dépôt de ce brief. Relisez l’hôte avant de réessayer.";

/** Whether the host holds, for this brief, exactly the files this machine has now. */
async function hostHolds(forge: Forge, set: string, dir: string, brief: string): Promise<boolean> {
  try {
    const walked = walk(dir);
    const mine = walked.paths.filter((p) => briefOf(p) === brief);
    if (walked.over !== undefined || mine.length === 0 || mine.some((p) => !walked.regular.has(p) || !isBriefPath(p))) return false;
    const theirs = parseEntries((await plainVerb(forge, "briefs.versions", { set })).data.entries)?.[brief];
    if (theirs === undefined || Object.keys(theirs.files).length !== mine.length) return false;
    // Each file is opened without following a link and checked regular again, then hashed from what was read.
    return mine.every((p) => {
      const bytes = readRegular(join(dir, p), BRIEF_BOUNDS.fileBytes, true);
      return bytes !== null && theirs.files[p] === createHash("sha256").update(bytes).digest("hex");
    });
  } catch { return false; }
}

export async function pushOneBrief(forge: Forge, brief: unknown): Promise<Results["briefs.push"]> {
  // A name that starts with a dash could be read as an option by a parser: it is not sent from here.
  if (typeof brief !== "string" || !isBriefPath(brief) || brief.includes("/") || brief.startsWith("-")) throw new CommandError("Nom de brief invalide.");
  const cfg = loadHosts().find((h) => h.name === forge.host)?.briefs;
  if (cfg === undefined) throw new CommandError("Aucun dossier de briefs n’est réglé pour cet hôte : « forge project » le règle.");
  const root = lstatSync(cfg.folder, { throwIfNoEntry: false });
  if (root === undefined || !root.isDirectory()) throw new CommandError("Le dossier des briefs de ce poste n’existe pas ou n’est pas un dossier.");
  if (lstatSync(join(cfg.folder, brief), { throwIfNoEntry: false }) === undefined) throw new CommandError("Ce brief n’est plus dans le dossier des briefs de ce poste.");
  const result = await createContext().exec([forge.bin, "briefs", "push", "--brief", brief, "--host", forge.host], { timeoutMs: PUSH_TIMEOUT_MS });
  const settled = (): Results["briefs.push"] => ({ host: forge.host, set: cfg.set, brief });
  if (result.code === 0 && !result.timedOut) {
    return { ...settled(), ...(/^pilot_notice_unconfirmed:/m.test(result.stderr) ? { pilotNotified: false as const } : {}) };
  }
  if (!result.timedOut && result.code === 127) throw new CommandError(UNREACHABLE);
  const reason = result.stderr.split("\n").filter((line) => !line.startsWith("pilot_notice_unconfirmed:")).join("\n").trimStart().replace(/^Error: /, "");
  if (!result.timedOut && result.code === 1 && reason.startsWith("brief_push_refused:")) {
    // The host refuses a version this machine has not seen: the same remedy as in the terminal (receive.ts words it).
    if (/forge briefs pull first/.test(reason)) {
      throw new CommandError("Dépôt refusé : l’hôte tient une version plus récente de ce brief que ce poste n’a pas vue. Rapatriez d’abord avec « forge briefs pull », puis déposez à nouveau.", "brief_stale");
    }
    const why = cleanLine(reason.slice("brief_push_refused:".length), 300);
    throw new CommandError(why === "" ? REFUSED : `Dépôt refusé : ${why}`);
  }
  if (!result.timedOut && result.code === 1 && reason.startsWith("brief_receipt_failed:")) return settled();
  // Anything else may have reached the host: read it back before saying anything.
  if (await hostHolds(forge, cfg.set, cfg.folder, brief)) return settled();
  throw new CommandError(UNKNOWN, "outcome_unknown");
}
