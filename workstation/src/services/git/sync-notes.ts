// What `forge sync` found that keeps a ticket in `pr-review` although GitHub
// says its pull requests are merged: a sub-task whose pull request went into
// another branch (the one below it in the stack) and never reached the base.
// The pass writes it for its host, the console reads it and shows it on the
// ticket: the host does not know it, only this machine's gh does.
// One file per host, rewritten whole at each pass that read the pull requests;
// a file older than STALE_MS is ignored (no watch runs any more to clear it).
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { laptopStateDir } from "../install/paths.ts";

export type Elsewhere = { subtask: string; branch: string; mergedInto: string[]; base: string };
type Notes = { version: 1; at: string; tickets: Record<string, Elsewhere[]> };

const STALE_MS = 10 * 60_000;
const NAME = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;

export function syncNotesPath(host: string): string {
  if (!NAME.test(host)) throw new Error(`not a host name: ${host}`);
  return join(laptopStateDir(), "sync", `${host}.json`);
}

export function writeSyncNotes(host: string, tickets: Record<string, Elsewhere[]>, at = new Date()): void {
  const path = syncNotesPath(host);
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  const notes: Notes = { version: 1, at: at.toISOString(), tickets };
  const tmp = `${path}.${process.pid}.tmp`;
  writeFileSync(tmp, JSON.stringify(notes) + "\n", { mode: 0o600 });
  renameSync(tmp, path);
}

const strings = (v: unknown): v is string[] => Array.isArray(v) && v.every((s) => typeof s === "string");
const elsewhere = (v: unknown): v is Elsewhere => {
  const o = v as Partial<Elsewhere> | null;
  return typeof o === "object" && o !== null && typeof o.subtask === "string" && typeof o.branch === "string" &&
    typeof o.base === "string" && strings(o.mergedInto);
};

// The notes of a host, by ticket; none when there is no file, an unreadable or
// stale one: a reading never fails, the console only loses the explanation.
export function readSyncNotes(host: string, now = Date.now()): Record<string, Elsewhere[]> {
  try {
    const v = JSON.parse(readFileSync(syncNotesPath(host), "utf8")) as Partial<Notes>;
    const at = Date.parse(v.at ?? "");
    if (v.version !== 1 || !(now - at <= STALE_MS) || typeof v.tickets !== "object" || v.tickets === null) return {};
    const out: Record<string, Elsewhere[]> = {};
    for (const [id, list] of Object.entries(v.tickets)) {
      if (Array.isArray(list) && list.every(elsewhere)) out[id] = list;
    }
    return out;
  } catch {
    return {};
  }
}
