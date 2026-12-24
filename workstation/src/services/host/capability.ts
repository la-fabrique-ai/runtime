// Le contrôle commun des capacités d'un hôte (spec T-47) : « cet hôte a-t-il cette capacité ? ».
// Une commande lit `hello` une fois (readCapabilities), puis demande ce dont elle a besoin ;
// ce qui manque donne un repli (que la commande dit) ou un refus à un seul message (`lacking`).
// Un hôte sans capacités, ou d'avant `hello`, est un hôte ancien : jamais une erreur. Une capacité
// que ce poste ne connaît pas ne bloque rien : on ne demande que celles qu'on connaît.
// Aucun numéro de version : l'ordre de deux versions se lit dans git (forge update).
// Fichier critique : le client du protocole (il décide de ce que le poste envoie à l'hôte).
import { ForgeError, type Context } from "../../../../shared/src/system/context.ts";
import { parseAnswer, PROTOCOL } from "../../../../shared/src/workstation-api/envelope.ts";
import { VERBS } from "../../../../shared/src/workstation-api/verbs.ts";
import { printableText } from "../../../../shared/src/safe-text/printable.ts";
import { repoRoot } from "../install/paths.ts";
import { remoteExec } from "./remote.ts";
import type { LaptopHost } from "./state.ts";

/** Un commit et sa date (ISO 8601), tels qu'un côté les connaît ; null : il ne les connaît pas. */
export type Stamp = { commit: string | null; date: string | null };

export type HostCapabilities = Stamp & {
  host: string;
  /** Vide pour un hôte qui n'en rend pas. */
  capabilities: readonly string[];
  /** Les verbes que l'hôte a rendus dans hello (T-151) : absent pour un hôte ancien ou d'avant hello. */
  verbs?: readonly string[];
  /** Vrai quand l'hôte a répondu à hello ; faux : un hôte d'avant le protocole ou de forme inconnue. */
  answered: boolean;
};

// Ce que hello a donné : l'hôte a répondu, est ancien (d'avant hello, ou une autre forme), ou n'a pas répondu.
export type HelloRead =
  | { state: "answered"; stamp: Stamp; capabilities: readonly string[]; verbs: readonly string[] }
  | { state: "old" }
  | { state: "silent"; message: string };

/** « 1a2b3c4 (2026-12-17) », ou ce qui est connu ; « unknown » sinon. */
export function stampText(s: Stamp): string {
  // Le commit vient de l'hôte : seuls des chiffres hexadécimaux atteignent le terminal.
  const commit = s.commit && /^[0-9a-f]{7,64}$/i.test(s.commit) ? s.commit.slice(0, 7) : null;
  const date = s.date && /^\d{4}-\d{2}-\d{2}/.test(s.date) ? s.date.slice(0, 10) : null;
  if (commit && date) return `${commit} (${date})`;
  return commit ?? date ?? "unknown";
}

/** Le commit et la date de ce checkout (celui du poste) ; null quand git ne les donne pas. */
export async function ownStamp(ctx: Context, root: string = repoRoot()): Promise<Stamp> {
  const one = async (...args: string[]): Promise<string | null> => {
    try {
      const r = await ctx.exec(["git", "-C", root, ...args]);
      return r.code === 0 && r.stdout.trim() !== "" ? r.stdout.trim() : null;
    } catch {
      return null;
    }
  };
  return { commit: await one("rev-parse", "HEAD"), date: await one("log", "-1", "--format=%cI") };
}

/** Un seul `hello` : ce que l'hôte rend, ou pourquoi il ne le rend pas. */
export async function askHello(ctx: Context, host: LaptopHost): Promise<HelloRead> {
  let r;
  try {
    r = await remoteExec(ctx, host, ["forge-host", "rpc"], JSON.stringify({ v: PROTOCOL, verb: "hello", params: {} }), VERBS.hello.budgetMs + 15_000);
  } catch (e) {
    return { state: "silent", message: e instanceof Error ? e.message : String(e) };
  }
  const a = r.timedOut ? null : parseAnswer(r.stdout.trimEnd().split("\n").at(-1) ?? "");
  if (a !== null) {
    if (!a.ok) return a.error.code === "unknown-verb" || a.error.code === "version" ? { state: "old" } : { state: "silent", message: printableText(a.error.message) };
    const hello = VERBS.hello.result.safeParse(a.data);
    if (!hello.success) return { state: "old" };
    const { commit, commitDate, capabilities, verbs } = hello.data;
    return { state: "answered", stamp: { commit, date: commitDate ?? null }, capabilities: capabilities ?? [], verbs };
  }
  // 127 : le shell n'a pas trouvé forge-host ; 1 et « unknown command rpc » : un forge d'avant le protocole.
  if (r.code === 127 || (r.code === 1 && /unknown command ['"]rpc['"]/.test(r.stderr))) return { state: "old" };
  const how = r.timedOut ? "no answer" : r.code === 255 ? "ssh failed (exit code 255)" : `exit code ${r.code}, no answer line`;
  return { state: "silent", message: `${host.name} did not answer hello: ${how}` };
}

/** Les capacités de l'hôte, lues une fois. Un hôte ancien n'en a aucune ; un hôte muet est une erreur du réseau. */
export async function readCapabilities(ctx: Context, host: LaptopHost): Promise<HostCapabilities> {
  const read = await askHello(ctx, host);
  if (read.state === "silent") throw new ForgeError(read.message);
  if (read.state === "old") return { host: host.name, commit: null, date: null, capabilities: [], answered: false };
  return { host: host.name, ...read.stamp, capabilities: read.capabilities, verbs: read.verbs, answered: true };
}

/** Le contrôle : l'hôte a-t-il cette capacité ? */
export const hostHas = (h: Pick<HostCapabilities, "capabilities">, capability: string): boolean => h.capabilities.includes(capability);

/** Le contrôle des verbes : l'hôte a-t-il rendu ce verbe dans hello ? Un hôte ancien n'en rend aucun. */
export const hostHasVerb = (h: Pick<HostCapabilities, "verbs">, verb: string): boolean => h.verbs?.includes(verb) ?? false;

/** Le refus à un seul message : ce qui manque à l'hôte, son commit et sa date, et forge update. */
export function lacking(h: Stamp & { host: string }, what: string): string {
  return `${h.host} does not have ${what} (its forge is at ${stampText(h)}): forge update --host ${h.host}`;
}

/** La commande qui exige la capacité : rend rien, ou lève le refus. */
export function requireCapability(h: HostCapabilities, capability: string, what: string = capability): void {
  if (!hostHas(h, capability)) throw new ForgeError(lacking(h, what));
}
