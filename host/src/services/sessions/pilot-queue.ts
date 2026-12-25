// Ce que l'hôte garde autour du départ du Pilote sur une session neuve (T-31) : les lignes que forge veut
// lui taper pendant le départ, et le dernier instant où il en a tapé une. Seul le code décide ; rien ici
// ne parle au Pilote. Les fichiers sont dans le dossier de données de l'API, à côté du marqueur des consignes.
import { appendFileSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { apiDataDir } from "../config/paths.ts";

const file = (name: string): string => join(apiDataDir(), name);
const RESTARTING = "pilot-restarting";
const PENDING = "pilot-pending-notices";

// Pendant le départ, une ligne que forge veut taper au Pilote est gardée ici, puis tapée une fois
// par la session neuve : ni perdue, ni doublée.
// Un marqueur laissé par un hôte tombé en plein départ ne retient rien au-delà de RESTART_MAX_MS.
const RESTART_MAX_MS = 5 * 60_000;
export function restarting(now: number = Date.now()): boolean {
  try {
    const at = Number(readFileSync(file(RESTARTING), "utf8"));
    return Number.isFinite(at) && now - at < RESTART_MAX_MS;
  } catch {
    return false;
  }
}
export function setRestarting(on: boolean): void {
  if (!on) {
    rmSync(file(RESTARTING), { force: true });
    return;
  }
  mkdirSync(apiDataDir(), { recursive: true });
  writeFileSync(file(RESTARTING), String(Date.now()));
}
// Le fichier tient DEUX sortes de lignes, une par ligne de texte (JSON) : une chaîne est une ligne gardée pendant un départ
// (le message de l'humain, la ligne de demande : tapée une fois à la session neuve, `takeQueued`) ; `{"notice": …}` est une ligne
// d'avis de forge (T-161.3), tapée seulement quand la session est au repos et qu'aucune demande de dépôt n'attend, une à la fois
// (`peekNotice`, `dropNotice`). Une seule file sur disque, pas une de plus.
// Bornes des avis : au plus NOTICES_MAX lignes (la plus ancienne cède à la plus récente), chacune de NOTICE_MAX_CHARS
// caractères au plus (celles de forge en font moins de 300), et la même ligne n'attend jamais deux fois.
export const NOTICES_MAX = 20;
export const NOTICE_MAX_CHARS = 600;

type Entry = { held: string } | { notice: string };

function readEntries(text: string): Entry[] {
  const out: Entry[] = [];
  for (const l of text.split("\n")) {
    if (l === "") continue;
    try {
      const v: unknown = JSON.parse(l);
      if (typeof v === "string") out.push({ held: v });
      else if (typeof v === "object" && v !== null && typeof (v as { notice?: unknown }).notice === "string") out.push({ notice: (v as { notice: string }).notice });
    } catch { /* ligne illisible : ignorée */ }
  }
  return out;
}
const encode = (e: Entry): string => JSON.stringify("held" in e ? e.held : e) + "\n";

function readFile(): Entry[] {
  try { return readEntries(readFileSync(file(PENDING), "utf8")); } catch { return []; }
}
// Prend le fichier (renommé d'abord : une ligne gardée pendant la lecture va dans un fichier neuf, jamais perdue), rend ses
// lignes ; l'appelant remet avec `put` ce qui reste.
function take(): Entry[] {
  const taken = file(PENDING) + ".taking";
  let text: string;
  try {
    renameSync(file(PENDING), taken);
    text = readFileSync(taken, "utf8");
  } catch { return []; }
  rmSync(taken, { force: true });
  return readEntries(text);
}
function put(entries: Entry[]): void {
  if (entries.length === 0) return;
  mkdirSync(apiDataDir(), { recursive: true });
  appendFileSync(file(PENDING), entries.map(encode).join(""));
}

export function hasQueued(): boolean {
  return readFile().some((e) => "held" in e);
}
export function queueNotice(line: string): void {
  put([{ held: line }]);
}
// Rend les lignes gardées pendant un départ et les retire du fichier : ce qui n'est pas tapé se remet par `queueNotice`.
// Les avis restent dans la file.
export function takeQueued(): string[] {
  const all = take();
  put(all.filter((e) => "notice" in e));
  return all.flatMap((e) => ("held" in e ? [e.held] : []));
}

// Un avis de forge attend son tour. Rend `queued` (ajouté), `already` (la même ligne attend déjà) ou `refused` (trop longue : une
// ligne de forge ne l'est jamais, elle ne porte que des valeurs d'un schéma fixe).
export function queueLine(line: string): "queued" | "already" | "refused" {
  if (line === "" || line.length > NOTICE_MAX_CHARS || line.includes("\n")) return "refused";
  const waiting = readFile().filter((e) => "notice" in e).length;
  if (queuedNotices().includes(line)) return "already";
  // Un ajout seul (jamais de lecture-puis-réécriture) : `forge notify`, `forge comments` et l'API écrivent ce fichier depuis des
  // processus différents, et un ajout ne perd rien de ce qu'un autre écrit en même temps.
  put([{ notice: line }]);
  // Au-delà de la borne, la plus ancienne cède : un avis perdu vaut mieux qu'une file qui grandit sans fin pendant qu'un Pilote
  // ne répond pas (chaque avis est un pointeur vers ce que le Pilote relit).
  if (waiting + 1 > NOTICES_MAX) {
    const all = take();
    let over = all.filter((e) => "notice" in e).length - NOTICES_MAX;
    put(all.filter((e) => !("notice" in e && over-- > 0)));
  }
  return "queued";
}
// Les avis en attente, dans l'ordre où ils seront tapés.
export function queuedNotices(): string[] {
  return readFile().flatMap((e) => ("notice" in e ? [e.notice] : []));
}
// Le premier avis, sans le retirer : il ne l'est que quand il est tapé (`dropNotice`).
export function peekNotice(): string | null {
  for (const e of readFile()) if ("notice" in e) return e.notice;
  return null;
}
export function dropNotice(line: string): void {
  const all = take();
  const at = all.findIndex((e) => "notice" in e && e.notice === line);
  if (at >= 0) all.splice(at, 1);
  put(all);
}

// Le dernier instant où forge a tapé une ligne au Pilote : l'état `idle` d'hc se met à jour par les
// hooks de l'outil, un instant après la ligne ; un départ trop proche d'une ligne n'a pas lieu.
const TOLD = "pilot-last-told";
export const TELL_SETTLE_MS = 60_000;
export function noteTold(now: number = Date.now()): void {
  mkdirSync(apiDataDir(), { recursive: true });
  writeFileSync(file(TOLD), String(now));
}
export function toldRecently(now: number): boolean {
  try {
    const at = Number(readFileSync(file(TOLD), "utf8"));
    return Number.isFinite(at) && now - at < TELL_SETTLE_MS;
  } catch {
    return false;
  }
}

// Depuis quand la session du Pilote est au repos (`rest`) ou bloquée ou illisible (`stuck`) SANS INTERRUPTION (T-161.2) : lu
// de l'état de la session seul (jamais de ce que dit le Pilote), tenu ici (un fichier, il survit à un redémarrage de
// l'orchestrateur comme de l'hôte). Chaque regard (la demande de ligne de l'orchestrateur, à chaque tour tant que des tickets
// attendent) le prolonge ; un autre état, ou un trou entre deux regards plus long que WATCH_GAP_MS (la file était vide : rien ne
// prouve la continuité), le fait repartir de zéro.
const WATCH = "pilot-session-watch";
export const WATCH_GAP_MS = 5 * 60_000;
export type WatchKind = "rest" | "stuck";
type Watch = { kind: WatchKind; since: number; seen: number };
function readWatch(): Watch | null {
  try {
    const w = JSON.parse(readFileSync(file(WATCH), "utf8")) as Partial<Watch>;
    if ((w.kind === "rest" || w.kind === "stuck") && Number.isFinite(w.since) && Number.isFinite(w.seen)) return w as Watch;
  } catch { /* absent ou illisible : rien de continu */ }
  return null;
}
// Un regard : rend la durée continue de l'état vu (0 au premier regard), ou null quand il n'y en a pas (`kind` null).
export function watchSession(kind: WatchKind | null, now: number): number | null {
  const w = readWatch();
  if (kind === null) {
    if (w !== null) rmSync(file(WATCH), { force: true });
    return null;
  }
  const next: Watch = w !== null && w.kind === kind && now >= w.seen && now - w.seen <= WATCH_GAP_MS ? { ...w, seen: now } : { kind, since: now, seen: now };
  mkdirSync(apiDataDir(), { recursive: true });
  writeFileSync(file(WATCH), JSON.stringify(next));
  return now - next.since;
}
// Le délai d'une session bloquée ou illisible repart de zéro (la tête de la file vient de passer « à vous »).
export function restartStuckWatch(now: number): void {
  const w = readWatch();
  if (w !== null && w.kind === "stuck") writeFileSync(file(WATCH), JSON.stringify({ kind: "stuck", since: now, seen: now }));
}
