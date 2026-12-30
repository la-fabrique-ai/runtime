// Ce que `forge update` laisse derrière lui, gardé sur ce poste (T-210.1) : `last-update.json`, dans le dossier de
// l'hôte (hostDir). La liste « à refaire » est calculée ici, sur le poste, et l'hôte n'en sait rien ; sans ce
// fichier, la console ne la retrouverait pas. Un hôte attaché n'en a pas (ce poste ne le met pas à jour).
//
// FICHIER CRITIQUE : il écrit du texte qui vient de l'hôte (raisons, noms d'instances, sortie de la commande).
// Tout y est nettoyé à l'écriture, et de nouveau à la lecture : sans caractère de contrôle ni séquence
// d'échappement, bornés en nombre et en longueur, une ligne qui ressemble à un secret retirée. Rien de ce texte
// n'est interprété. Écrit en un geste (fichier voisin, puis renommage), mode 0600 dans un dossier 0700.
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Context } from "../../../../shared/src/system/context.ts";
import { printable } from "../../../../shared/src/safe-text/printable.ts";
import { prSecretProblems } from "../../../../shared/src/safe-text/pr-secrets.ts";
import type { NextAction } from "../../ui/next-steps.ts";
import { hostDir } from "./state.ts";

export const LAST_UPDATE_FILE = "last-update.json";

// Les bornes : la sortie, ses lignes, et chaque liste.
export const OUTPUT_LINES = 200;
export const LINE_CHARS = 200;
const TODO_MAX = 20;
const WHY_MAX = 10;
const LEFT_MAX = 50;
const TEXT_CHARS = 300;
const NAME_CHARS = 100;
const WITHHELD = "[line withheld: it looked like a secret]";

export type Redo = { todo: string; command: string; why: string[]; cost?: string; canWait?: boolean };
export type LeftInstance = { name: string; reason: string };
export type LastUpdate = {
  v: 1;
  at: string;
  from?: string;
  to?: string;
  redo: Redo[];
  left: LeftInstance[];
  output: string[];
};

// Une séquence d'échappement (couleur, curseur) entière avant que son caractère de contrôle soit retiré.
const ESCAPE = /\x1b(?:\[[0-?]*[ -/]*[@-~]|\][^\x07\x1b]*(?:\x07|\x1b\\)?|[@-Z\\-_])/g;
const COMMIT = /^[0-9a-f]{7,40}$/;

// Un texte sur une ligne : sans séquence ni contrôle, borné ; vide si un secret y ressemble.
function clean(text: unknown, max: number): string {
  if (typeof text !== "string") return "";
  const one = printable(text.replace(ESCAPE, "")).trim();
  if (prSecretProblems(one).length > 0) return WITHHELD;
  return one.length > max ? `${one.slice(0, max - 1)}…` : one;
}

/** T-241.3 : le même nettoyage d'une ligne, pour la sortie d'une exécution que le moteur de la console suit. */
export const cleanLine = clean;

const commit = (v: unknown): string | undefined => (typeof v === "string" && COMMIT.test(v) ? v : undefined);

function cleanRedo(list: unknown): Redo[] {
  if (!Array.isArray(list)) return [];
  const out: Redo[] = [];
  for (const r of list.slice(0, TODO_MAX)) {
    if (typeof r !== "object" || r === null) continue;
    const o = r as Record<string, unknown>;
    const command = clean(o.command, TEXT_CHARS);
    if (command === "" || command === WITHHELD) continue;
    const why = (Array.isArray(o.why) ? o.why : []).slice(0, WHY_MAX).map((w) => clean(w, TEXT_CHARS)).filter((w) => w !== "");
    const cost = clean(o.cost, TEXT_CHARS);
    out.push({
      todo: clean(o.todo, TEXT_CHARS), command, why,
      ...(cost !== "" ? { cost } : {}),
      ...(typeof o.canWait === "boolean" ? { canWait: o.canWait } : {}),
    });
  }
  return out;
}

function cleanLeft(list: unknown): LeftInstance[] {
  if (!Array.isArray(list)) return [];
  const out: LeftInstance[] = [];
  for (const l of list.slice(0, LEFT_MAX)) {
    if (typeof l !== "object" || l === null) continue;
    const o = l as Record<string, unknown>;
    const name = clean(o.name, NAME_CHARS);
    if (name !== "") out.push({ name, reason: clean(o.reason, TEXT_CHARS) });
  }
  return out;
}

// Les dernières lignes de la sortie (la fin d'une mise à jour est ce qui compte), chacune bornée.
function cleanOutput(lines: unknown): string[] {
  if (!Array.isArray(lines)) return [];
  return lines.flatMap((l) => (typeof l === "string" ? l.split("\n") : [])).slice(-OUTPUT_LINES).map((l) => clean(l, LINE_CHARS));
}

// Le contenu nettoyé et borné : ce qui s'écrit, et ce qu'on garde d'une lecture.
export function cleanLastUpdate(raw: unknown): LastUpdate | null {
  if (typeof raw !== "object" || raw === null) return null;
  const o = raw as Record<string, unknown>;
  if (o.v !== 1 || typeof o.at !== "string" || !Number.isFinite(Date.parse(o.at))) return null;
  const from = commit(o.from);
  const to = commit(o.to);
  return {
    v: 1, at: new Date(o.at).toISOString(),
    ...(from ? { from } : {}), ...(to ? { to } : {}),
    redo: cleanRedo(o.redo), left: cleanLeft(o.left), output: cleanOutput(o.output),
  };
}

export const lastUpdatePath = (name: string): string => join(hostDir(name), LAST_UPDATE_FILE);

// Un geste : le fichier voisin, puis le renommage. Le dossier de l'hôte existe déjà pour un hôte installé d'ici.
function writeFileOnce(path: string, value: LastUpdate): void {
  const dir = join(path, "..");
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true, mode: 0o700 });
  const tmp = `${path}.forge-tmp`;
  writeFileSync(tmp, JSON.stringify(value, null, 2) + "\n", { mode: 0o600 });
  chmodSync(tmp, 0o600); // le umask a pu réduire le mode ci-dessus
  renameSync(tmp, path);
}

export type LastUpdateInput = {
  at: Date; from?: string; to?: string; redo: readonly NextAction[]; left: readonly LeftInstance[]; output: readonly string[];
};

// À appeler à la fin d'une mise à jour qui est allée jusqu'au bout, jamais avant.
export function writeLastUpdate(hostName: string, input: LastUpdateInput): LastUpdate {
  const value = cleanLastUpdate({ v: 1, at: input.at.toISOString(), from: input.from, to: input.to, redo: input.redo, left: input.left, output: input.output });
  if (value === null) throw new Error("last-update: nothing to write");
  writeFileOnce(lastUpdatePath(hostName), value);
  return value;
}

// Le fichier relu et nettoyé de nouveau ; null quand il manque ou ne se lit pas.
export function readLastUpdate(hostName: string): LastUpdate | null {
  try {
    return cleanLastUpdate(JSON.parse(readFileSync(lastUpdatePath(hostName), "utf8")));
  } catch {
    return null;
  }
}

// `forge install` a fait ce que la liste demande : elle se vide, le reste est gardé. Sans fichier, rien à faire.
export function clearRedo(hostName: string): void {
  const kept = readLastUpdate(hostName);
  if (kept === null || kept.redo.length === 0) return;
  writeFileOnce(lastUpdatePath(hostName), { ...kept, redo: [] });
}

// Un contexte qui garde ce que la commande écrit (ctx.out et ctx.err) tout en le laissant passer.
export function captureOutput(ctx: Context): { ctx: Context; lines: string[] } {
  const lines: string[] = [];
  const keep = (line: string): void => {
    lines.push(line);
    // Une commande longue ne garde pas plus que la borne, avec une marge pour les lignes multiples.
    if (lines.length > OUTPUT_LINES * 4) lines.splice(0, lines.length - OUTPUT_LINES * 2);
  };
  return {
    ctx: { ...ctx, out: (l) => { keep(l); ctx.out(l); }, err: (l) => { keep(l); ctx.err(l); } },
    lines,
  };
}
