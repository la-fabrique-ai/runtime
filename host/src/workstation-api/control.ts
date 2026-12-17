// Atteindre le contrôle depuis l'hôte, pour le protocole d'un écran : chaque échec
// est une RpcError, son code dit ce qui s'est passé.
import type { Context } from "../../../shared/src/system/context.ts";
import { execAsAgentArgv, incus, listInstances } from "../services/incus/incus.ts";
import { HUMAN_CLIENT, ORCH_HOME, ORCH_USER } from "../services/project/provision.ts";
import { printableText } from "../../../shared/src/safe-text/printable.ts";
import { CONTROL, TEAM_USAGE } from "../services/project/project.ts";
import { ERROR_CODES, RpcError, type ErrorCode } from "../../../shared/src/workstation-api/envelope.ts";
import { ForgeError } from "../../../shared/src/system/context.ts";
import { isTicketId } from "../../../shared/src/ticket/model.ts";

// Le contrôle répond en 15 s, ou c'est control-unreachable.
export const CONTROL_MS = 15_000;

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

// Le code d'un refus du canal ; `refused` sans code (un orchestrateur pas encore convergé).
export function refusalCode(reply: Record<string, unknown>): ErrorCode {
  const c = reply.code;
  return typeof c === "string" && (ERROR_CODES as readonly string[]).includes(c) ? (c as ErrorCode) : "refused";
}

// Le canal du Pilote, lu en aiuser dans le contrôle. Lève control-unreachable (arrêté,
// pas de réponse à temps, pas du JSON), ou le code de la ligne de refus que forge-team a
// écrite (refused sans elle).
export async function readControl(ctx: Context, argv: string[], timeoutMs: number = CONTROL_MS): Promise<unknown> {
  const control = (await listInstances(ctx)).find((i) => i.name === CONTROL);
  if (control?.status !== "Running") throw new RpcError("control-unreachable", `${CONTROL} is not running: forge team up`);
  const r = await execAsAgentArgv(ctx, CONTROL, argv, { timeoutMs });
  if (r.timedOut) throw new RpcError("control-unreachable", `${CONTROL} did not answer in ${timeoutMs / 1000} s`);
  if (r.code === 1) {
    // forge-team écrit la ligne de refus sur stdout avec --json ; un forge-team plus
    // ancien n'écrit que sa phrase sur stderr.
    let reply: unknown = null;
    try {
      reply = JSON.parse(r.stdout.split("\n")[0] ?? "");
    } catch {
      // Pas de ligne : la phrase seule.
    }
    if (isObject(reply) && reply.ok === false && typeof reply.error === "string") {
      throw new RpcError(refusalCode(reply), printableText(reply.error), typeof reply.current === "number" ? reply.current : undefined);
    }
    throw new RpcError("refused", printableText(r.stderr.trim().replace(/^forge-team: /, "") || "forge-team exited with code 1"));
  }
  if (r.code !== 0) {
    throw new RpcError("control-unreachable", printableText(r.stderr.trim().replace(/^forge-team: /, "") || `forge-team exited with code ${r.code}`));
  }
  try {
    return JSON.parse(r.stdout) as unknown;
  } catch {
    throw new RpcError("control-unreachable", `${CONTROL} answered something that is not JSON`);
  }
}

// Les ids de forge-orch dans le contrôle, lus une fois par session `forge-host rpc --session` (un appel seul vit
// trop peu pour en profiter) et gardés ORCH_IDS_MS : le contrôle recréé a d'autres ids, un appel qui échoue
// les oublie. Ce ne sont que des numéros : le canal réservé reste celui de forge-orch, vérifié par lui.
const ORCH_IDS_MS = 60_000;
let orchIds: { ids: string[]; at: number } | null = null;
// Seule une session les garde : un appel seul les relit, comme avant.
let keepIds = false;
export const keepOrchIds = (): void => { keepIds = true; };

async function readOrchIds(ctx: Context, timeoutMs: number): Promise<string[]> {
  if (keepIds && orchIds !== null && Date.now() - orchIds.at < ORCH_IDS_MS) return orchIds.ids;
  const ids: string[] = [];
  for (const flag of ["-u", "-g"]) {
    const r = await ctx.exec(incus("exec", CONTROL, "--", "id", flag, ORCH_USER), { timeoutMs });
    const n = r.stdout.trim();
    if (r.timedOut || r.code !== 0 || !/^[1-9][0-9]*$/.test(n)) {
      throw new RpcError("control-unreachable", `cannot read ${ORCH_USER}'s ids in ${CONTROL}: is the control container running?`);
    }
    ids.push(n);
  }
  if (keepIds) orchIds = { ids, at: Date.now() };
  return ids;
}

export const forgetOrchIds = (): void => { orchIds = null; };

// Le canal réservé, en forge-orch dans le contrôle, par human-client.ts (sa ligne de
// requête sur stdin, jamais dans un argv). Rend la réponse sans `ok`. Lève
// control-unreachable (ids illisibles, pas de réponse, sortie 2, une réponse qui n'est
// pas du JSON), ou le code de la réponse (refused sans code), avec `current` s'il y est.
export async function humanCall(ctx: Context, req: Record<string, unknown>, timeoutMs: number = CONTROL_MS): Promise<Record<string, unknown>> {
  const ids = await readOrchIds(ctx, timeoutMs);
  const r = await ctx.exec(incus("exec", CONTROL, "--user", ids[0]!, "--group", ids[1]!, "--env", `HOME=${ORCH_HOME}`, "--",
    "/usr/bin/node", HUMAN_CLIENT), { input: JSON.stringify(req), timeoutMs });
  if (r.timedOut || (r.code !== 0 && r.code !== 1)) forgetOrchIds();
  if (r.timedOut) throw new RpcError("control-unreachable", `${CONTROL} did not answer in ${timeoutMs / 1000} s`);
  const said = printableText(r.stderr.trim() || `the reserved channel's client exited with code ${r.code}`);
  if (r.code !== 0 && r.code !== 1) throw new RpcError("control-unreachable", said);
  let reply: unknown;
  try {
    reply = JSON.parse(r.stdout.trim());
  } catch {
    if (r.code === 1) throw new RpcError("refused", said);
    throw new RpcError("control-unreachable", "the reserved channel answered something unreadable");
  }
  if (!isObject(reply)) throw new RpcError("control-unreachable", "the reserved channel answered something unreadable");
  if (r.code === 1 || reply.ok === false) {
    const message = typeof reply.error === "string" ? printableText(reply.error) : said;
    throw new RpcError(refusalCode(reply), message, Number.isSafeInteger(reply.current) ? (reply.current as number) : undefined);
  }
  const { ok: _ok, ...rest } = reply;
  return rest;
}

// ---------------------------------------------------------------- forge team (hôte) : le canal réservé, sous forge-orch
// Le contrôle répond en 15 s, ou c'est un refus qui le dit (sortie 2).
export const TICKET_MS = 15_000;

export function requireTicketId(id: string | undefined): string {
  if (!isTicketId(id)) throw new ForgeError(`a ticket id is required, such as T-3\n${TEAM_USAGE}`);
  return id;
}

// Un geste de l'humain (`shipped`, `merged`) : le client du canal réservé,
// lancé dans le contrôle sous l'utilisateur de l'orchestrateur (son uid lu
// dans le container ; ni aiuser, ni root), la requête sur stdin, jamais dans
// un argv. Son code de sortie et son message sont relayés.
export async function humanGesture(ctx: Context, raw: string | undefined, request: (id: string) => Promise<object>): Promise<number> {
  const id = requireTicketId(raw);
  return (await humanClient(ctx, await request(id))).code;
}

// Le client du canal réservé : son code (0, 1, 2) et sa ligne de réponse.
export async function humanClient(ctx: Context, req: object): Promise<{ code: number; reply: string }> {
  const ids: string[] = [];
  for (const flag of ["-u", "-g"]) {
    const r = await ctx.exec(incus("exec", CONTROL, "--", "id", flag, ORCH_USER), { timeoutMs: TICKET_MS });
    const n = r.stdout.trim();
    if (r.timedOut || r.code !== 0 || !/^[1-9][0-9]*$/.test(n)) {
      ctx.err(`cannot read ${ORCH_USER}'s ids in ${CONTROL}: is the control container running?`);
      return { code: 2, reply: "" };
    }
    ids.push(n);
  }
  const r = await ctx.exec(incus("exec", CONTROL, "--user", ids[0]!, "--group", ids[1]!, "--env", `HOME=${ORCH_HOME}`, "--",
    "/usr/bin/node", HUMAN_CLIENT), { input: JSON.stringify(req), timeoutMs: TICKET_MS });
  if (r.timedOut) {
    ctx.err(`${CONTROL} did not answer in ${TICKET_MS / 1000} s`);
    return { code: 2, reply: "" };
  }
  if (r.code !== 0) {
    ctx.err(printableText(r.stderr.trim() || `the reserved channel's client exited with code ${r.code}`));
    // Un refus : la ligne du canal, qui peut porter un code (lot 4).
    return { code: r.code === 1 ? 1 : 2, reply: r.code === 1 ? r.stdout.trim() : "" };
  }
  return { code: 0, reply: r.stdout.trim() };
}
