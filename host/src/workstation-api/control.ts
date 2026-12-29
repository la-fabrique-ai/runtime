// Atteindre le contrôle depuis l'hôte, pour le protocole d'un écran : chaque échec
// est une RpcError, son code dit ce qui s'est passé.
import type { Context } from "../../../shared/src/system/context.ts";
import { execAsAgentArgv, incus, listInstances, listInstancesOrFail } from "../services/incus/incus.ts";
import { HUMAN_CLIENT, ORCH_HOME, ORCH_USER } from "../services/project/provision.ts";
import { PROVISIONING_KEY } from "../services/incus/containers.ts";
import { printableText } from "../../../shared/src/safe-text/printable.ts";
import { CONTROL, ORCHESTRATOR, TEAM_USAGE } from "../services/project/project.ts";
import { humanSocketPath, pilotSocketPath } from "../container-api/orchestrator-access.ts";
import { askSocket, socketLive, SocketError } from "./orchestrator-socket.ts";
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

// Ce que l'hôte lit de l'orchestrateur : les trois verbes de lecture du canal du Pilote.
export type ReadRequest = { op: "tickets"; status?: string[] } | { op: "ticket"; id: string } | { op: "mission"; id: string };

// La socket de l'hôte, quand le conteneur de l'orchestrateur existe (T-75) et qu'elle répond à une connexion ; null sur
// un hôte d'avant la migration, qui lit encore le contrôle par `forge-team`, ou quand le fichier est resté d'un
// conteneur disparu (un fichier périmé n'est pas vivant).
async function socketIf(path: () => string): Promise<string | null> {
  try {
    const p = path();
    return (await socketLive(p)) ? p : null;
  } catch {
    return null;
  }
}

// « Scellé » : le conteneur de l'orchestrateur est là et ne porte plus la marque de provision (`sealOrchestrator` la
// retire). Un orchestrateur scellé se lit par ses sockets seulement : le repli par `incus exec` ne s'applique pas, il
// donnerait à un processus de l'hôte qui ôte ou remplace un fichier de socket la voie qui contourne le canal.
// Absent, ou en provisionnement (migration en cours) : le contrôle sert encore, le repli garde son rôle.
async function requireNotSealed(ctx: Context): Promise<void> {
  // Une liste en échec ne se lit jamais comme « pas scellé » : le repli resterait ouvert à qui fait échouer `incus list`.
  let instances;
  try {
    instances = await listInstancesOrFail(ctx);
  } catch (e) {
    throw new RpcError("control-unreachable", e instanceof Error ? e.message : String(e));
  }
  const o = instances.find((i) => i.name === ORCHESTRATOR);
  if (o !== undefined && o.config[PROVISIONING_KEY] === undefined) {
    throw new RpcError("control-unreachable", `${ORCHESTRATOR}'s socket does not answer: forge team up, or converge again`);
  }
}

// Une demande, sa réponse : un objet JSON, ou control-unreachable. Chaque demande a sa connexion et son délai.
async function channelCall(path: string, req: object, timeoutMs: number): Promise<Record<string, unknown>> {
  let line: string;
  try {
    line = await askSocket(path, JSON.stringify(req), { timeoutMs });
  } catch (e) {
    if (!(e instanceof SocketError)) throw e;
    const said = e.why === "timeout" ? `${ORCHESTRATOR} did not answer in ${timeoutMs / 1000} s`
      : e.why === "too-large" ? `${ORCHESTRATOR} answered more than the host reads`
        : e.why === "no-answer" ? `${ORCHESTRATOR} closed the connection without an answer: check what the request changed before sending it again`
          : `${ORCHESTRATOR} is not reachable (${e.message}): forge team up`;
    throw new RpcError("control-unreachable", said);
  }
  let reply: unknown;
  try {
    reply = JSON.parse(line);
  } catch {
    throw new RpcError("control-unreachable", `${ORCHESTRATOR} answered something that is not JSON`);
  }
  if (!isObject(reply)) throw new RpcError("control-unreachable", `${ORCHESTRATOR} answered something unreadable`);
  if (reply.ok === false) {
    throw new RpcError(refusalCode(reply), printableText(typeof reply.error === "string" ? reply.error : "refused"), Number.isSafeInteger(reply.current) ? (reply.current as number) : undefined);
  }
  return reply;
}

const isArray = (v: unknown): v is unknown[] => Array.isArray(v);
const unreadable = (what: string): RpcError => new RpcError("control-unreachable", `${ORCHESTRATOR}'s answer to ${what} is not what the host reads`);

// Ce que `forge-team --json` en rendait, et la forme que les lectures de l'hôte attendent : le reste de la réponse n'en sort pas.
function projectRead(req: ReadRequest, reply: Record<string, unknown>): unknown {
  switch (req.op) {
    case "tickets":
      if (!isArray(reply.tickets) || !isArray(reply.problems)) throw unreadable("tickets");
      return { tickets: reply.tickets, problems: reply.problems };
    case "ticket": {
      const t = reply.ticket;
      if (!isObject(t) || typeof t.id !== "string" || !isArray(reply.subtasks) || !isArray(reply.requests) || !isArray(reply.comments)) throw unreadable(`ticket ${req.id}`);
      return {
        ticket: t, subtasks: reply.subtasks, requests: reply.requests, comments: reply.comments, briefs: reply.briefs ?? [],
        // Les passages de chaque sous-tâche (T-129.2) : la lecture de l'hôte les range par sous-tâche ; absents d'un contrôle d'avant.
        runs: isArray(reply.runs) ? reply.runs : [],
        preparation: reply.preparation ?? null, questions: reply.questions ?? [], revisions: reply.revisions ?? [],
        problems: reply.problems ?? [], dependsOn: reply.dependsOn ?? [], retained: reply.retained === true, startsFrom: reply.startsFrom ?? null,
        resumes: reply.resumes ?? null, resumedBy: isArray(reply.resumedBy) ? reply.resumedBy : [],
        // T-223 : les pauses faites des exécuteurs qui tiennent une mission du ticket, rangées par le contrôle ; absent sans pause.
        paused: isArray(reply.paused) ? reply.paused : [],
      };
    }
    case "mission":
      if (!isObject(reply.mission)) throw unreadable(`mission ${req.id}`);
      return reply.mission;
  }
}

const legacyArgv = (req: ReadRequest): string[] =>
  req.op === "tickets" ? ["forge-team", "tickets", ...(req.status ?? []), "--json", "--full"] : ["forge-team", req.op, req.id, "--json"];

// Une lecture du canal du Pilote. Sur la socket de l'hôte (T-75) : aucun programme lancé. Lève control-unreachable
// (arrêté, pas de réponse à temps, réponse trop grosse ou pas du JSON), ou le code de la ligne de refus (refused sans code).
export async function readControl(ctx: Context, req: ReadRequest, timeoutMs: number = CONTROL_MS): Promise<unknown> {
  const sock = await socketIf(pilotSocketPath);
  if (sock !== null) return projectRead(req, await channelCall(sock, req, timeoutMs));
  await requireNotSealed(ctx);
  return readControlExec(ctx, legacyArgv(req), timeoutMs);
}

// Avant la migration : le canal du Pilote, lu en aiuser dans le contrôle par `forge-team`.
async function readControlExec(ctx: Context, argv: string[], timeoutMs: number): Promise<unknown> {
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

// Où tourne l'orchestrateur sans socket de l'hôte : son conteneur, ou le contrôle d'avant la migration. Le repli
// d'un hôte pas encore migré (T-75.4) : avec la socket, rien n'est lancé ici.
async function orchestratorHolder(ctx: Context): Promise<string> {
  // Un conteneur encore marqué « en provisionnement » est celui d'une migration en cours : le contrôle sert encore.
  return (await listInstances(ctx)).some((i) => i.name === ORCHESTRATOR && i.config[PROVISIONING_KEY] === undefined) ? ORCHESTRATOR : CONTROL;
}

async function readOrchIds(ctx: Context, holder: string, timeoutMs: number): Promise<string[]> {
  const ids: string[] = [];
  for (const flag of ["-u", "-g"]) {
    const r = await ctx.exec(incus("exec", holder, "--", "id", flag, ORCH_USER), { timeoutMs });
    const n = r.stdout.trim();
    if (r.timedOut || r.code !== 0 || !/^[1-9][0-9]*$/.test(n)) {
      throw new RpcError("control-unreachable", `cannot read ${ORCH_USER}'s ids in ${CONTROL}: is the control container running?`);
    }
    ids.push(n);
  }
  return ids;
}

// Le canal réservé, en forge-orch dans le contrôle, par human-client.ts (sa ligne de
// requête sur stdin, jamais dans un argv). Rend la réponse sans `ok`. Lève
// control-unreachable (ids illisibles, pas de réponse, sortie 2, une réponse qui n'est
// pas du JSON), ou le code de la réponse (refused sans code), avec `current` s'il y est.
export async function humanCall(ctx: Context, req: Record<string, unknown>, timeoutMs: number = CONTROL_MS): Promise<Record<string, unknown>> {
  const sock = await socketIf(humanSocketPath);
  if (sock !== null) {
    const { ok: _ok, ...rest } = await channelCall(sock, req, timeoutMs);
    return rest;
  }
  await requireNotSealed(ctx);
  const holder = await orchestratorHolder(ctx);
  const ids = await readOrchIds(ctx, holder, timeoutMs);
  const r = await ctx.exec(incus("exec", holder, "--user", ids[0]!, "--group", ids[1]!, "--env", `HOME=${ORCH_HOME}`, "--",
    "/usr/bin/node", HUMAN_CLIENT), { input: JSON.stringify(req), timeoutMs });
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
export async function humanClient(ctx: Context, req: object, timeoutMs: number = TICKET_MS): Promise<{ code: number; reply: string }> {
  const sock = await socketIf(humanSocketPath);
  if (sock !== null) return humanClientSocket(ctx, sock, req, timeoutMs);
  try {
    await requireNotSealed(ctx);
  } catch (e) {
    if (!(e instanceof RpcError)) throw e;
    ctx.err(e.message);
    return { code: 2, reply: "" };
  }
  const holder = await orchestratorHolder(ctx);
  const ids: string[] = [];
  for (const flag of ["-u", "-g"]) {
    const r = await ctx.exec(incus("exec", holder, "--", "id", flag, ORCH_USER), { timeoutMs });
    const n = r.stdout.trim();
    if (r.timedOut || r.code !== 0 || !/^[1-9][0-9]*$/.test(n)) {
      ctx.err(`cannot read ${ORCH_USER}'s ids in ${CONTROL}: is the control container running?`);
      return { code: 2, reply: "" };
    }
    ids.push(n);
  }
  const r = await ctx.exec(incus("exec", holder, "--user", ids[0]!, "--group", ids[1]!, "--env", `HOME=${ORCH_HOME}`, "--",
    "/usr/bin/node", HUMAN_CLIENT), { input: JSON.stringify(req), timeoutMs });
  if (r.timedOut) {
    ctx.err(`${CONTROL} did not answer in ${timeoutMs / 1000} s`);
    return { code: 2, reply: "" };
  }
  if (r.code !== 0) {
    ctx.err(printableText(r.stderr.trim() || `the reserved channel's client exited with code ${r.code}`));
    // Un refus : la ligne du canal, qui peut porter un code (lot 4).
    return { code: r.code === 1 ? 1 : 2, reply: r.code === 1 ? r.stdout.trim() : "" };
  }
  return { code: 0, reply: r.stdout.trim() };
}

// Le canal réservé par la socket de l'hôte : les sorties 0, 1 et 2 de l'ancien client, sans le lancer.
async function humanClientSocket(ctx: Context, sock: string, req: object, timeoutMs: number = TICKET_MS): Promise<{ code: number; reply: string }> {
  let line: string;
  try {
    line = await askSocket(sock, JSON.stringify(req), { timeoutMs });
  } catch (e) {
    if (!(e instanceof SocketError)) throw e;
    ctx.err(e.why === "timeout" ? `${ORCHESTRATOR} did not answer in ${timeoutMs / 1000} s`
      : e.why === "no-answer" ? `${ORCHESTRATOR} closed the connection without an answer: check what the request changed before sending it again`
        : `the orchestrator's reserved channel does not answer (${e.why})`);
    return { code: 2, reply: "" };
  }
  let reply: unknown;
  try {
    reply = JSON.parse(line);
  } catch {
    ctx.err("the orchestrator's reply is not valid JSON");
    return { code: 2, reply: "" };
  }
  if (!isObject(reply)) {
    ctx.err("the orchestrator's reply is not valid JSON");
    return { code: 2, reply: "" };
  }
  if (reply.ok === true) return { code: 0, reply: line };
  ctx.err(printableText(typeof reply.error === "string" ? reply.error : "refused"));
  return { code: 1, reply: line };
}
