// Where each brief of a folder stands against the host (T-41): the version this machine saw, the version the host
// holds now, and what changed on which side. `forge briefs` shows it, `forge briefs pull` and `push --force` decide
// from it. A brief is an entry of the set (a file at its root, or a sub-folder with its annexes).
import { lstatSync } from "node:fs";
import { join } from "node:path";
import type { Context } from "../../../../shared/src/system/context.ts";
import { isBriefPath } from "../../../../shared/src/ticket/brief-links.ts";
import { hashFile } from "../../../../shared/src/workstation-api/briefs-archive.ts";
import { callHost } from "../host/rpc-client.ts";
import { remoteExec } from "../host/remote.ts";
import { hostHasBriefsVerb } from "./protocol.ts";
import type { LaptopHost } from "../host/state.ts";
import { briefOf, seenVersion, type Record_ } from "./local.ts";

/** What the host holds of each brief: its version, and the hash of each of its files. */
export type HostBriefs = Record<string, { version: number; files: Record<string, string> }>;

export type BriefState = "up-to-date" | "changed-here" | "changed-on-host" | "changed-both" | "absent-here" | "removed-on-host";

export type BriefStanding = {
  name: string; state: BriefState;
  /** The version this machine saw (null: never). */
  seen: number | null;
  /** The version the host holds now (null: the host has no such brief, or no versions). */
  host: number | null;
  /** The files of this brief that differ from the host's (here and there), when the host's are known. */
  differing: string[];
  /** Of a brief changed here only: the files not edited here that the host holds otherwise, at the version seen (the column values of a Studio database, which move no version). */
  refreshed?: string[];
};

/** What the host says of a set's briefs, checked as a deposit's names are: null when it is not a well-formed answer. */
export function parseEntries(entries: unknown): HostBriefs | null {
  if (typeof entries !== "object" || entries === null || Array.isArray(entries)) return null;
  const out: HostBriefs = Object.create(null);
  for (const [name, e] of Object.entries(entries as Record<string, { version?: unknown; files?: unknown }>)) {
    // Names and paths the host gives are checked as a deposit's are: they end up in the record and in what a pull deletes.
    if (!isBriefPath(name) || name.includes("/") || !Number.isSafeInteger(e?.version) || (e.version as number) < 0 || typeof e.files !== "object" || e.files === null ||
      !Object.entries(e.files).every(([p, h]) => isBriefPath(p) && briefOf(p) === name && typeof h === "string")) return null;
    out[name] = { version: e.version as number, files: { ...(e.files as Record<string, string>) } };
  }
  return out;
}

/** The versions and file hashes of a set on the host (the verb `briefs.versions` when the host lists it, else its command); null from a host before versions (or an answer that is not one). */
export async function hostBriefs(ctx: Context, host: LaptopHost, set: string): Promise<HostBriefs | null> {
  try {
    if (await hostHasBriefsVerb(ctx, host, "briefs.versions")) {
      const a = await callHost(ctx, host, "briefs.versions", { set });
      return a.ok ? parseEntries(a.data.entries) : null;
    }
    const v = await remoteExec(ctx, host, ["forge-host", "team", "briefs-versions", set]);
    if (v.code !== 0) return null;
    return parseEntries((JSON.parse(v.stdout.trim().split("\n").at(-1) ?? "") as { entries?: unknown }).entries);
  } catch {
    return null;
  }
}

/** Where every brief stands: those of the folder, those of the host, and those the record knows. `here` is the folder's files. */
export function standings(dir: string, here: string[], record: Record_ | null, theirs: HostBriefs | null): BriefStanding[] {
  // A link or a folder where a file should be has no hash a host could hold: it differs from everything.
  const hashes = new Map(here.map((p) => [p, lstatSync(join(dir, p)).isFile() ? hashFile(join(dir, p)) : "not-a-file"]));
  const names = new Set([...here.map(briefOf), ...Object.keys(theirs ?? {})]);
  const out: BriefStanding[] = [];
  for (const name of [...names].sort()) {
    const mine = here.filter((p) => briefOf(p) === name);
    const remembered = Object.keys(record?.files ?? {}).filter((p) => briefOf(p) === name);
    const seen = seenVersion(record, name);
    const there = theirs?.[name];
    const base = { name, seen, host: there?.version ?? null };
    const localChanged = mine.length > 0 && (mine.some((p) => hashes.get(p) !== record?.files[p]) || remembered.some((p) => !hashes.has(p)));
    if (there === undefined) {
      // Not on the host: new here, or taken away there (a host with versions only; an older one tells nothing).
      if (mine.length === 0) continue;
      // A host that gives no versions (theirs null) tells nothing of its side: what is as recorded is as it was.
      out.push({ ...base, state: localChanged || (theirs !== null && seen === null) ? "changed-here" : theirs !== null ? "removed-on-host" : "up-to-date", differing: mine });
      continue;
    }
    const theirPaths = Object.keys(there.files);
    const differing = [...new Set([...mine, ...theirPaths])].filter((p) => hashes.get(p) !== there.files[p]).sort();
    if (mine.length === 0) {
      out.push({ ...base, state: "absent-here", differing });
      continue;
    }
    if (differing.length === 0) {
      out.push({ ...base, state: "up-to-date", differing });
      continue;
    }
    // A version the host holds that this machine did not see, or files it holds that differ with the same number
    // (a host that wrote without numbering): the host changed.
    const hostChanged = there.version !== seen || !localChanged;
    const refreshed = localChanged && !hostChanged ? differing.filter((p) => record?.files[p] !== undefined && hashes.get(p) === record.files[p] && there.files[p] !== undefined) : [];
    out.push({ ...base, state: localChanged && hostChanged ? "changed-both" : localChanged ? "changed-here" : "changed-on-host", differing, ...(refreshed.length > 0 && { refreshed }) });
  }
  return out;
}

export const STATE_TEXT: Record<BriefState, string> = {
  "up-to-date": "up to date",
  "changed-here": "changed here",
  "changed-on-host": "changed on the host",
  "changed-both": "changed on both sides",
  "absent-here": "absent here",
  "removed-on-host": "no longer on the host",
};

/** "version 3 here, 4 on the host", whichever of them is known. */
export function versionsText(s: Pick<BriefStanding, "seen" | "host">): string {
  if (s.host === null) return s.seen === null ? "version not known" : `version ${s.seen} here`;
  return s.seen === null ? `never seen here, version ${s.host} on the host` : `version ${s.seen} here, ${s.host} on the host`;
}
