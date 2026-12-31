// What `forge sync` read of the pull requests of each ticket in `pr-review`:
// each sub-task's, open, merged into the base, merged into another branch (the
// one below it in a stack, so its work never reached the base), closed without
// a merge, or none yet. The pass writes it for its host, the console reads it
// and shows it on the ticket: the host does not know it, only this machine's gh does.
// One file per host, rewritten whole at each pass that read the pull requests;
// a file older than STALE_MS is ignored (no watch runs any more to clear it).
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { laptopStateDir } from "../install/paths.ts";

export const PR_STATES = ["open", "merged", "elsewhere", "closed", "none"] as const;
export type PrLine = {
  subtask: string; branch: string; state: typeof PR_STATES[number]; url: string | null; mergedInto: string[]; base: string;
  // The branch an open PR goes into: the base, or the branch below it in a stack.
  openInto?: string;
};
// `heads` (T-245): by ticket, the print of the head block `forge sync` wrote last (pr-stack-sync.ts). Unlike the lines, it does not go
// stale: it is what keeps a pass from reading or editing a pull request when nothing changed.
type Notes = { version: 1; at: string; tickets: Record<string, PrLine[]>; heads?: Record<string, string> };

const STALE_MS = 10 * 60_000;
const NAME = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;

export function syncNotesPath(host: string): string {
  if (!NAME.test(host)) throw new Error(`not a host name: ${host}`);
  return join(laptopStateDir(), "sync", `${host}.json`);
}

export function writeSyncNotes(host: string, tickets: Record<string, PrLine[]>, at = new Date(), heads: Record<string, string> = {}): void {
  const path = syncNotesPath(host);
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  const notes: Notes = { version: 1, at: at.toISOString(), tickets, ...(Object.keys(heads).length === 0 ? {} : { heads }) };
  const tmp = `${path}.${process.pid}.tmp`;
  writeFileSync(tmp, JSON.stringify(notes) + "\n", { mode: 0o600 });
  renameSync(tmp, path);
}

const strings = (v: unknown): v is string[] => Array.isArray(v) && v.every((s) => typeof s === "string");
const prLine = (v: unknown): v is PrLine => {
  const o = v as Partial<PrLine> | null;
  return typeof o === "object" && o !== null && typeof o.subtask === "string" && typeof o.branch === "string" &&
    typeof o.base === "string" && strings(o.mergedInto) && PR_STATES.includes(o.state as PrLine["state"]) &&
    (o.openInto === undefined || typeof o.openInto === "string") &&
    (o.url === null || (typeof o.url === "string" && /^https:\/\/[^\s]+$/.test(o.url)));
};

// The notes of a host, by ticket; none when there is no file, an unreadable or
// stale one: a reading never fails, the console only loses the explanation.
export function readSyncNotes(host: string, now = Date.now()): Record<string, PrLine[]> {
  try {
    const v = JSON.parse(readFileSync(syncNotesPath(host), "utf8")) as Partial<Notes>;
    const at = Date.parse(v.at ?? "");
    if (v.version !== 1 || !(now - at <= STALE_MS) || typeof v.tickets !== "object" || v.tickets === null) return {};
    const out: Record<string, PrLine[]> = {};
    for (const [id, list] of Object.entries(v.tickets)) {
      if (Array.isArray(list) && list.every(prLine)) out[id] = list;
    }
    return out;
  } catch {
    return {};
  }
}

// The prints of the head blocks written last, by ticket; none when there is no file or it is unreadable (every block is then looked at
// once more). Read whatever the age of the file.
export function readHeadPrints(host: string): Record<string, string> {
  try {
    const v = JSON.parse(readFileSync(syncNotesPath(host), "utf8")) as Partial<Notes>;
    const out: Record<string, string> = {};
    if (typeof v.heads === "object" && v.heads !== null) {
      for (const [id, print] of Object.entries(v.heads)) if (/^[A-Z][A-Z0-9]*-[1-9][0-9]{0,8}$/.test(id) && typeof print === "string" && /^[0-9a-f]{64}$/.test(print)) out[id] = print;
    }
    return out;
  } catch {
    return {};
  }
}

// The repositories the host declares and whether each has a deploy key, written
// by every pass that listed them. The console reads it to name those no watch
// refreshes (no deploy key) and to offer the human's own sync. Unlike the pull
// requests, it is a fact about the project, not a reading that goes stale: it
// is kept until the next pass.
// `pushed` : this machine refreshes it in the background (level 2), so no manual sync is needed.
export type MirrorLine = { name: string; deployKey: boolean; pushed?: boolean };

const mirrorsPath = (host: string): string => {
  if (!NAME.test(host)) throw new Error(`not a host name: ${host}`);
  return join(laptopStateDir(), "sync-repositories", `${host}.json`);
};

export function writeSyncMirrors(host: string, repositories: MirrorLine[]): void {
  const path = mirrorsPath(host);
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  const tmp = `${path}.${process.pid}.tmp`;
  writeFileSync(tmp, JSON.stringify({ version: 1, repositories }) + "\n", { mode: 0o600 });
  renameSync(tmp, path);
}

// The names without a deploy key; none when nothing was written or it is unreadable.
export function readManualMirrors(host: string): string[] {
  try {
    const v = JSON.parse(readFileSync(mirrorsPath(host), "utf8")) as { version?: unknown; repositories?: unknown };
    if (v.version !== 1 || !Array.isArray(v.repositories)) return [];
    return v.repositories.flatMap((r: Partial<MirrorLine> | null) =>
      typeof r?.name === "string" && NAME.test(r.name) && r.deployKey === false && r.pushed !== true ? [r.name] : []);
  } catch {
    return [];
  }
}
