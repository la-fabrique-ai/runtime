// `forge rpc` (docs/superpowers/specs/2026-12-06-host-rpc-design.md, §3) : une requête
// en JSON sur l'entrée, une ligne de réponse sur la sortie, code de sortie 0 dès
// qu'une ligne est écrite, refus compris.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { Context } from "../../../shared/src/system/context.ts";
import { loadConfig } from "../services/config/config.ts";
import { configPath, repoRoot } from "../services/config/paths.ts";
import type { ProjectConfig } from "../../../shared/src/config/project-config.ts";
import { failLine, okLine, PROTOCOL, REQUEST_MAX, requestSchema, RpcError } from "../../../shared/src/workstation-api/envelope.ts";
import { isVerb, VERBS, type Params, type Result, type VerbName } from "../../../shared/src/workstation-api/verbs.ts";
import { HANDLERS, helloData } from "./handlers.ts";
import { exitWhenWritten } from "../../../shared/src/system/exit.ts";

// `deadline` : l'instant (Date.now()) après lequel le handler ne commence plus rien.
export type Handler<V extends VerbName> = (ctx: Context, project: ProjectConfig, params: Params<V>, by: string | null, deadline: number) => Promise<Result<V>>;
export type Handlers = { [V in VerbName]: Handler<V> };
export type RpcDeps = {
  handlers: Handlers;
  project: () => ProjectConfig | null;
  commit: () => string | null;
  budgetMs?: (verb: VerbName) => number;
};

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

// Le premier défaut que zod trouve : son chemin et sa raison.
function firstIssue(issues: readonly { path: readonly PropertyKey[]; message: string }[], what: string): string {
  const i = issues[0];
  if (i === undefined) return `${what} is malformed`;
  const at = i.path.length === 0 ? what : `${what}.${i.path.map(String).join(".")}`;
  return `${at}: ${i.message}`;
}

const TIMED_OUT = Symbol("timeout");

// Une ligne de réponse, sans le saut de ligne. Ne lève jamais.
const WITHOUT_PROJECT: ReadonlySet<VerbName> = new Set(["agents.read", "agents.write", "launch.read", "launch.write", "project.read"]);

export async function answerLine(ctx: Context, input: string, deps: RpcDeps): Promise<string> {
  return (await answer(ctx, input, deps)).line;
}

// La ligne, et si le budget du verbe est écoulé (cmdRpc arrête alors le processus).
async function answer(ctx: Context, input: string, deps: RpcDeps): Promise<{ line: string; timedOut: boolean }> {
  let id: string | undefined;
  const fail = (e: RpcError) => ({ line: failLine(e, id), timedOut: e.code === "timeout" });
  try {
    if (Buffer.byteLength(input, "utf8") > REQUEST_MAX) throw new RpcError("usage", `the request is longer than ${REQUEST_MAX} bytes`);
    let raw: unknown;
    try {
      raw = JSON.parse(input);
    } catch {
      throw new RpcError("usage", "the request is not JSON");
    }
    if (isObject(raw) && typeof raw.id === "string" && raw.id.length <= 64) id = raw.id;
    if (isObject(raw) && typeof raw.v === "number" && raw.v !== PROTOCOL) {
      throw new RpcError("version", `this forge speaks protocol ${PROTOCOL}, not ${raw.v}`);
    }
    const req = requestSchema.safeParse(raw);
    if (!req.success) throw new RpcError("usage", firstIssue(req.error.issues, "request"));
    const { verb, by } = req.data;
    if (!isVerb(verb)) throw new RpcError("unknown-verb", `this forge does not know the verb ${verb}`);
    const spec = VERBS[verb];
    const params = spec.params.safeParse(req.data.params);
    if (!params.success) throw new RpcError("usage", firstIssue(params.error.issues, "params"));
    if (verb === "hello") return { line: okLine(helloData(deps.commit()), id), timedOut: false };
    const project = deps.project();
    // The agents' settings live on the host, project or not (forge agents before forge project); their
    // handlers never read the project. project.read answers without one too (`project: null`): it reads
    // the host's config, mirrors and size itself.
    if (project === null && !WITHOUT_PROJECT.has(verb)) throw new RpcError("refused", "no project on this host: forge project");
    const budget = deps.budgetMs?.(verb) ?? spec.budgetMs;
    const deadline = Date.now() + budget;
    const handler = deps.handlers[verb] as Handler<VerbName>;
    let timer: NodeJS.Timeout | undefined;
    const late = new Promise<typeof TIMED_OUT>((resolve) => { timer = setTimeout(() => resolve(TIMED_OUT), budget); });
    try {
      const data = await Promise.race([handler(ctx, project as ProjectConfig, params.data as Params<VerbName>, by ?? null, deadline), late]);
      if (data === TIMED_OUT) throw new RpcError("timeout", `${verb} did not finish in ${Math.round(budget / 1000)} s`);
      return { line: okLine(data, id), timedOut: false };
    } finally {
      clearTimeout(timer);
    }
  } catch (e) {
    if (e instanceof RpcError) return fail(e);
    return fail(new RpcError("internal", e instanceof Error ? e.message : String(e)));
  }
}

// L'entrée, sans lire au-delà de REQUEST_MAX + 1 octets : assez pour dire « trop longue ».
async function readRequest(): Promise<string> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of process.stdin) {
    chunks.push(chunk as Buffer);
    size += (chunk as Buffer).length;
    if (size > REQUEST_MAX) break;
  }
  return Buffer.concat(chunks).subarray(0, REQUEST_MAX + 1).toString("utf8");
}

// Le commit de la release (son fichier COMMIT) ; null dans un checkout.
function releaseCommit(): string | null {
  try {
    return readFileSync(join(repoRoot(), "COMMIT"), "utf8").trim() || null;
  } catch {
    return null;
  }
}

export async function cmdRpc(ctx: Context, stdin: () => Promise<string> = readRequest): Promise<number> {
  const { line, timedOut } = await answer(ctx, await stdin(), {
    handlers: HANDLERS,
    project: () => loadConfig(configPath()).project,
    commit: releaseCommit,
  });
  ctx.out(line);
  // Un handler en retard peut tenir la boucle d'évènements (un enfant encore
  // lancé) : la réponse écrite, le processus s'arrête.
  if (timedOut) await exitWhenWritten(0);
  return 0;
}
