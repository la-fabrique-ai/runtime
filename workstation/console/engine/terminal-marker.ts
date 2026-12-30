// T-246.1: the marker of a terminal gesture (« Livrer… », the commands of the Hosts and Project pages). The fixed script of the terminal writes into a file of this machine, when the command
// starts (`start`) and when it comes back (`exit <code>`), before it leaves the shell open; the console reads that fact, never the text of the terminal. The screen cannot read a file, so the
// engine does (actions `marker.begin`, `marker.read`, `marker.address`).
//
// The file is named by a token the engine draws at each launch (never a word of the screen, a host or an agent), in the console's own folder (0700), mode 0600, read on a few bytes at most and
// taken as nothing but an integer: anything else reads « unknown ». The index (slot → token, and the terminal's address) is the engine's own memory, kept so a restarted console still knows that
// a command was started; it is bounded, cleaned and rewritten in one gesture. The slot is only a key in that index: it never enters a file name.
import { randomBytes } from "node:crypto";
import { chmodSync, closeSync, mkdirSync, openSync, readFileSync, readSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { CommandError } from "./contract.ts";

export type MarkerState = "none" | "running" | "finished" | "unknown";
export type MarkerReading = { state: MarkerState; exit?: number; address?: string };

const FOLDER = "terminal-markers";
const INDEX = "index.json";
const SLOT = /^[a-z]+(?:-[a-z]+)*\|[A-Za-z0-9._/-]{0,140}$/;
const ADDRESS = /^[A-Za-z0-9._:/@-]{1,120}$/;
const TOKEN = /^[0-9a-f]{32}$/;
const KEPT_MAX = 100;
const READ_MAX = 24;
const EXIT_MAX = 255;

type Entry = { token: string; address?: string };
type Index = Record<string, Entry>;

const folder = (home: string): string => join(home, FOLDER);

/** What a marker file says, from at most 24 bytes: `start` is running, `exit <0..255>` is finished, anything else (too long, not an integer, unreadable) is unknown. A missing file is not unknown: it is running's wait. */
export function readMarkerFile(path: string): { state: MarkerState; exit?: number } {
  let fd: number;
  try { fd = openSync(path, "r"); } catch (error) { return { state: (error as NodeJS.ErrnoException).code === "ENOENT" ? "none" : "unknown" }; }
  try {
    const buffer = Buffer.alloc(READ_MAX + 1);
    const n = readSync(fd, buffer, 0, READ_MAX + 1, 0);
    if (n > READ_MAX) return { state: "unknown" };
    const text = buffer.subarray(0, n).toString("utf8");
    if (text === "start\n") return { state: "running" };
    const m = /^exit (0|[1-9][0-9]{0,2})\n$/.exec(text);
    if (m === null) return { state: "unknown" };
    const code = Number(m[1]);
    return code <= EXIT_MAX ? { state: "finished", exit: code } : { state: "unknown" };
  } catch { return { state: "unknown" }; } finally { closeSync(fd); }
}

function readIndex(home: string): Index {
  try {
    const raw = JSON.parse(readFileSync(join(folder(home), INDEX), "utf8")) as { v?: unknown; slots?: unknown };
    if (raw.v !== 1 || typeof raw.slots !== "object" || raw.slots === null || Array.isArray(raw.slots)) return {};
    const out: Index = {};
    for (const [slot, value] of Object.entries(raw.slots)) {
      if (!SLOT.test(slot) || typeof value !== "object" || value === null) continue;
      const e = value as Record<string, unknown>;
      if (typeof e.token !== "string" || !TOKEN.test(e.token)) continue;
      out[slot] = { token: e.token, ...(typeof e.address === "string" && ADDRESS.test(e.address) ? { address: e.address } : {}) };
    }
    return out;
  } catch { return {}; }
}

function writeIndex(home: string, index: Index): void {
  const dir = folder(home);
  const tmp = join(dir, `${INDEX}.${randomBytes(6).toString("hex")}.tmp`);
  writeFileSync(tmp, JSON.stringify({ v: 1, slots: index }) + "\n", { mode: 0o600 });
  chmodSync(tmp, 0o600);
  renameSync(tmp, join(dir, INDEX));
}

const checkSlot = (slot: unknown): string => {
  if (typeof slot !== "string" || !SLOT.test(slot)) throw new CommandError("Demande invalide.");
  return slot;
};

const forget = (home: string, token: string): void => {
  for (const name of [token, `${token}.tmp`]) { try { unlinkSync(join(folder(home), name)); } catch { /* already gone */ } }
};

/** A new launch of `slot`: the previous marker of the slot is removed, a new token is drawn, and the path the script writes is given (the file is the script's to create). */
export function beginMarker(home: string, slotName: unknown): { path: string } {
  const slot = checkSlot(slotName);
  const dir = folder(home);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  chmodSync(dir, 0o700);
  const index = readIndex(home);
  const old = index[slot];
  if (old !== undefined) forget(home, old.token);
  delete index[slot];
  index[slot] = { token: randomBytes(16).toString("hex") };
  // The oldest slots go (their files with them): the folder stays small.
  const slots = Object.keys(index);
  for (const gone of slots.slice(0, Math.max(0, slots.length - KEPT_MAX))) { forget(home, index[gone]!.token); delete index[gone]; }
  writeIndex(home, index);
  return { path: join(dir, index[slot]!.token) };
}

/** The terminal's address, once Herdr gave it (kept so a restarted console can ask whether that terminal is still alive). */
export function setMarkerAddress(home: string, slotName: unknown, address: unknown): { ok: true } {
  const slot = checkSlot(slotName);
  if (typeof address !== "string" || !ADDRESS.test(address)) throw new CommandError("Demande invalide.");
  const index = readIndex(home);
  const entry = index[slot];
  if (entry !== undefined) { entry.address = address; writeIndex(home, index); }
  return { ok: true };
}

/** What the marker of `slot` says. A slot never launched is `none`. */
export function readMarker(home: string, slotName: unknown): MarkerReading {
  const slot = checkSlot(slotName);
  const entry = readIndex(home)[slot];
  if (entry === undefined) return { state: "none" };
  const file = readMarkerFile(join(folder(home), entry.token));
  // A launch with no file and no terminal never reached a human (the terminal did not start): nothing runs. With a terminal and no file, the script did not write: unknown.
  if (file.state === "none" && entry.address !== undefined) return { state: "unknown", address: entry.address };
  return { ...file, ...(entry.address !== undefined ? { address: entry.address } : {}) };
}
