// Le protocole JSON-lines des adaptateurs de tickets : une requête par ligne
// `{"op", "args"}` sur stdin, une réponse par ligne `{"ok", …}` sur stdout.
// Un seul tableau relie chaque opération à son validateur de résultat : OPS et
// le client en dérivent, une opération ne peut pas exister d'un côté seulement.
import type { Connector } from "./connector.ts";
import {
  ConnectorError,
  parseComment,
  parseMission,
  parsePreparation,
  parseProblem,
  parseRequest,
  parseRevision,
  parseRun,
  parseSubtask,
  parseTicket,
} from "../../../../shared/src/ticket/model.ts";

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

function list<T>(raw: unknown, parse: (r: unknown) => T): T[] {
  if (!Array.isArray(raw)) throw new ConnectorError("result is not a list");
  return raw.map(parse);
}

function envelope(raw: unknown): Record<string, unknown> {
  if (!isObject(raw)) throw new ConnectorError("result is not an object");
  return raw;
}

type Parsers = { [K in keyof Connector]-?: (raw: unknown) => Awaited<ReturnType<NonNullable<Connector[K]>>> };

const PARSERS: Parsers = {
  listTickets: (raw) => {
    const o = envelope(raw);
    return { tickets: list(o.tickets, parseTicket), problems: list(o.problems, parseProblem) };
  },
  getTicket: parseTicket,
  createTicket: parseTicket,
  setTicketStatus: parseTicket,
  setTicketPriority: parseTicket,
  listSubtasks: (raw) => list(raw, parseSubtask),
  createSubtask: parseSubtask,
  setSubtaskStatus: parseSubtask,
  setSubtaskText: parseSubtask,
  setSubtaskLinks: parseSubtask,
  openRequest: parseRequest,
  listRequests: (raw) => list(raw, parseRequest),
  answerRequest: parseRequest,
  listComments: (raw) => {
    const o = envelope(raw);
    if (o.cursor !== null && typeof o.cursor !== "string") throw new ConnectorError("cursor is not a string or null");
    return { comments: list(o.comments, parseComment), cursor: o.cursor };
  },
  addComment: parseComment,
  readMission: parseMission,
  writeMission: parseMission,
  listRuns: (raw) => list(raw, parseRun),
  openRun: parseRun,
  closeRun: parseRun,
  getPreparation: (raw) => (raw === null ? null : parsePreparation(raw)),
  setPreparation: parsePreparation,
  addRevision: parseRevision,
  listRevisions: (raw) => list(raw, parseRevision),
  approveRevision: parseRevision,
  // Rien à rendre : le résultat est ignoré.
  briefWritten: () => undefined,
  setTicketDependsOn: parseTicket,
  setTicketChain: parseTicket,
  setTicketPass: parseTicket,
  setTicketParked: parseTicket,
  setTicketChanging: parseTicket,
  setTicketResumes: parseTicket,
  setTicketOptions: parseTicket,
};

// Les opérations facultatives : un adaptateur qui ne les connaît pas les refuse
// (`unknown op`), et l'appelant continue sans elles.
const OPTIONAL: readonly (keyof Connector)[] = ["briefWritten", "setSubtaskText", "setTicketChain", "setTicketChanging", "setTicketDependsOn", "setTicketOptions", "setTicketParked", "setTicketPass", "setTicketPriority", "setTicketResumes"];

export const OPS = Object.keys(PARSERS) as (keyof Connector)[];

// Côté adaptateur : une ligne en entrée, une ligne de réponse. Seul un
// ConnectorError livre son message ; le reste ne fuit rien (chemins, piles).
export async function serveLine(connector: Connector, line: string): Promise<string> {
  try {
    let req: unknown;
    try {
      req = JSON.parse(line);
    } catch {
      throw new ConnectorError("request is not valid JSON");
    }
    if (!isObject(req) || typeof req.op !== "string") throw new ConnectorError("request needs an op");
    // Object.hasOwn, jamais `in` : `constructor` ou `toString` ne sont pas des opérations.
    // Une opération facultative que le connecteur n'a pas est inconnue de lui.
    if (!Object.hasOwn(PARSERS, req.op) || typeof connector[req.op as keyof Connector] !== "function") {
      throw new ConnectorError(`unknown op ${JSON.stringify(req.op)}`);
    }
    if (!isObject(req.args)) throw new ConnectorError("args must be an object");
    const op = req.op as keyof Connector;
    const result = await (connector[op] as (a: unknown) => Promise<unknown>)(req.args);
    return JSON.stringify({ ok: true, result });
  } catch (e) {
    return JSON.stringify({ ok: false, error: e instanceof ConnectorError ? e.message : "internal error" });
  }
}

// Le message d'un adaptateur est une donnée externe : borné, sans caractère de contrôle.
const clean = (s: string): string => s.replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/g, " ").slice(0, 500);

// Le seul morceau du contexte de la CLI dont le client a besoin : ce dossier
// est copié seul dans un container, il ne peut pas importer ../context.ts.
// Le Context de la CLI s'y substitue structurellement.
export type ExecContext = {
  exec(
    argv: string[],
    opts?: { input?: string; env?: Record<string, string>; cwd?: string; timeoutMs?: number },
  ): Promise<{ code: number; stdout: string; stderr: string; timedOut?: boolean; tooLarge?: boolean }>;
};

// Côté client : chaque appel lance l'adaptateur une fois. Le fichier
// d'identifiants passe par l'environnement, jamais par la requête.
export function execAdapter(
  ctx: ExecContext,
  opts: { argv: string[]; credentialFile?: string; timeoutMs?: number },
): Connector {
  const name = opts.argv[0];
  const fail = (why: string): never => {
    throw new ConnectorError(`adapter ${name}: ${why}`);
  };
  const call = async (op: keyof Connector, args: unknown): Promise<unknown> => {
    // `env` se superpose à l'environnement hérité (PATH…) : on n'ajoute que le fichier.
    const env = opts.credentialFile === undefined ? undefined : { FORGE_ADAPTER_CREDENTIAL_FILE: opts.credentialFile };
    const r = await ctx.exec(opts.argv, { input: JSON.stringify({ op, args }) + "\n", env, timeoutMs: opts.timeoutMs ?? 30_000 });
    if (r.timedOut) return fail("timed out");
    if (r.tooLarge) return fail("its output was larger than 16 MiB");
    if (r.code !== 0) return fail(`exit code ${r.code}`);
    const out = r.stdout.endsWith("\n") ? r.stdout.slice(0, -1) : r.stdout;
    if (out === "" || out.includes("\n")) return fail("expected exactly one line of output");
    let res: unknown;
    try {
      res = JSON.parse(out);
    } catch {
      return fail("output is not valid JSON");
    }
    if (!isObject(res)) return fail("response is not an object");
    if (res.ok === false) {
      if (OPTIONAL.includes(op) && res.error === `unknown op ${JSON.stringify(op)}`) return undefined;
      return fail(typeof res.error === "string" ? clean(res.error) : "unspecified error");
    }
    if (res.ok !== true) return fail("response has no ok");
    try {
      return PARSERS[op](res.result);
    } catch (e) {
      return fail(`invalid result for ${op}: ${clean(e instanceof Error ? e.message : String(e))}`);
    }
  };
  return Object.fromEntries(OPS.map((op) => [op, (a: unknown) => call(op, a)])) as unknown as Connector;
}
