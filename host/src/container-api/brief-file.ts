// Le verbe `brief-file` du contrôle : un fichier du Studio (PDF, PNG, JPEG, 4 Mio au plus) écrit dans un jeu de briefs,
// ou retiré.
//
// Une requête de l'API porte 2 Mio, et cette borne vaut pour tous les conteneurs : elle ne monte pas pour ce verbe. Un
// fichier arrive donc en morceaux de 1 Mio au plus, dans l'ordre, une requête chacun. Ils sont gardés en mémoire, un seul
// envoi à la fois et une minute au plus : rien n'est sur le disque avant que le fichier entier ait été vérifié
// (services/briefs/studio-files.ts).
import { ForgeError } from "../../../shared/src/system/context.ts";
import { BRIEF_FILE_MAX, BRIEF_FILE_PART, isSha256 } from "../../../shared/src/ticket/brief-files.ts";
import { checkStudioFileTarget, writeStudioFileOnHost } from "../services/briefs/studio-files.ts";
import type { Synced } from "../services/briefs/write.ts";

export type BriefFileRequest = {
  op: "brief-file"; set: unknown; path: unknown; expect: unknown; sha256: unknown; size: unknown; offset: unknown; data: unknown;
};

const PART_MS = 60_000;
type Upload = { key: string; chunks: Buffer[]; received: number; timer: NodeJS.Timeout };
let upload: Upload | null = null;

function drop(): void {
  if (upload !== null) clearTimeout(upload.timer);
  upload = null;
}

// `part` : le morceau est gardé, la suite est attendue.
export type BriefFileReply = Synced | { outcome: "part"; hash: null; change: null };

export function receiveBriefFile(store: string, r: BriefFileRequest): BriefFileReply {
  const { set, path, expect, sha256, size, offset, data } = r;
  checkStudioFileTarget(set, path, expect);
  const at = [set, path as string, expect as string | null] as const;
  if (sha256 === null) {
    if (size !== null || offset !== null || data !== null) throw new ForgeError("brief-file: a removal carries no size, offset or data");
    return writeStudioFileOnHost(store, at[0], at[1], null, at[2]);
  }
  if (!isSha256(sha256)) throw new ForgeError("brief-file: sha256 must be a hash, or null for a removal");
  if (!Number.isSafeInteger(size) || (size as number) < 1 || (size as number) > BRIEF_FILE_MAX) {
    throw new ForgeError(`brief-file: size must be a number of bytes from 1 to ${BRIEF_FILE_MAX}`);
  }
  // Le poids se juge avant de décoder le base64.
  if (typeof data !== "string" || data === "" || data.length > Math.ceil(BRIEF_FILE_PART / 3) * 4) {
    throw new ForgeError(`brief-file: data must be 1 to ${BRIEF_FILE_PART} bytes in base64`);
  }
  const bytes = Buffer.from(data, "base64");
  if (bytes.length === 0 || bytes.length > BRIEF_FILE_PART) throw new ForgeError(`brief-file: data must be 1 to ${BRIEF_FILE_PART} bytes in base64`);
  const key = JSON.stringify([...at, sha256, size]);
  if (offset === 0) {
    drop();
    upload = { key, chunks: [], received: 0, timer: setTimeout(drop, PART_MS) };
    upload.timer.unref();
  }
  if (upload === null || upload.key !== key || upload.received !== offset || upload.received + bytes.length > (size as number)) {
    throw new ForgeError("brief-file: this part does not follow the ones received: send the file again from its start");
  }
  upload.chunks.push(bytes);
  upload.received += bytes.length;
  if (upload.received < (size as number)) return { outcome: "part", hash: null, change: null };
  const whole = Buffer.concat(upload.chunks);
  drop();
  return writeStudioFileOnHost(store, at[0], at[1], { bytes: whole, sha256 }, at[2]);
}

// Le journal garde le chemin et la taille, jamais les octets.
export const briefFileSummary = (r: BriefFileRequest): string =>
  `${r.set}/${r.path}: ${r.sha256 === null ? "removed by the Studio" : `${r.size} bytes from the Studio`}`;
