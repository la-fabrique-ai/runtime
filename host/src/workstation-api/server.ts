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
  commitDate?: () => string | null;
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
const WITHOUT_PROJECT: ReadonlySet<VerbName> = new Set(["agents.read", "agents.write", "project.read"]);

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
    if (verb === "hello") return { line: okLine(await helloData(deps.commit(), deps.commitDate?.() ?? null), id), timedOut: false };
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

// La date du commit de la release (son fichier COMMIT_DATE, ISO 8601) ; null dans un checkout.
function releaseCommitDate(): string | null {
  try {
    return readFileSync(join(repoRoot(), "COMMIT_DATE"), "utf8").trim() || null;
  } catch {
    return null;
  }
}

export async function cmdRpc(ctx: Context, stdin: () => Promise<string> = readRequest): Promise<number> {
  const { line, timedOut } = await answer(ctx, await stdin(), {
    handlers: HANDLERS,
    project: () => loadConfig(configPath()).project,
    commit: releaseCommit,
    commitDate: releaseCommitDate,
  });
  ctx.out(line);
  // Un handler en retard peut tenir la boucle d'évènements (un enfant encore
  // lancé) : la réponse écrite, le processus s'arrête.
  if (timedOut) await exitWhenWritten(0);
  return 0;
}

// ---------------------------------------------------------------- forge-host rpc --session
// Une session : le même serveur, plusieurs demandes sur une connexion (docs/reading.md, « A session »).
// Chaque ligne d'entrée est une demande entière, validée et autorisée seule par `answer`, comme une demande
// seule ; la session n'ajoute aucun droit : même utilisateur, même programme, aucune élévation, et pas
// d'agent SSH (le client n'ouvre pas la session avec -A). Elle se ferme seule.
export type SessionLimits = {
  idleMs: number;      // sans demande ni réponse attendue
  totalMs: number;     // durée de la session
  requests: number;    // demandes servies ; la suivante est refusée et ferme
  inFlight: number;    // demandes en cours à la fois
};
export const SESSION_LIMITS: SessionLimits = { idleMs: 60_000, totalMs: 600_000, requests: 200, inFlight: 16 };

// Un verbe qui veut l'agent SSH de l'humain ne passe jamais par une session : elle n'en a pas.
const needsAgent = (verb: unknown): boolean =>
  typeof verb === "string" && isVerb(verb) && "forwardAgent" in VERBS[verb] && VERBS[verb].forwardAgent === true;

// Ce qu'une session refuse avant `answer` : une demande sans id (la réponse ne saurait pas à quelle demande
// elle répond), un verbe à agent. Le reste est refusé par `answer`, comme pour une demande seule.
function sessionRefusal(line: string): RpcError | null {
  let raw: unknown;
  try {
    raw = JSON.parse(line);
  } catch {
    return null;
  }
  if (!isObject(raw)) return null;
  if (typeof raw.id !== "string" || raw.id === "" || raw.id.length > 64) return new RpcError("usage", "a request in a session carries an id of 1 to 64 characters");
  // Une session ne sert que des lectures : un geste a sa demande seule (le client n'en envoie pas ici, et l'hôte ne
  // le suppose pas).
  if (typeof raw.verb === "string" && isVerb(raw.verb) && VERBS[raw.verb].kind !== "read") {
    return new RpcError("refused", `${raw.verb} is a write: a session serves reads only, send it as a request of its own`);
  }
  if (needsAgent(raw.verb)) return new RpcError("refused", `${String(raw.verb)} needs your SSH agent, which a session never has: send it as a request of its own`);
  return null;
}

// `input` : l'entrée de la session ; `write` : une ligne de réponse. Rend quand la session est fermée et ses
// réponses écrites.
export type SessionEnd = "eof" | "idle" | "duration" | "requests" | "line-too-long" | "updated";
export async function serveSession(
  ctx: Context, input: AsyncIterable<Buffer | string>, write: (line: string) => void, deps: RpcDeps, limits: SessionLimits = SESSION_LIMITS,
): Promise<SessionEnd> {
  let served = 0;
  let inFlight = 0;
  // The release this program started with: `forge update` replaces it on disk, and this process keeps the old code.
  const started = deps.commit();
  let closed: SessionEnd | null = null;
  const pending = new Set<Promise<void>>();
  let wake: (() => void) | undefined;
  const close = (why: NonNullable<typeof closed>) => {
    if (closed === null) closed = why;
    wake?.();
  };
  let idle: NodeJS.Timeout | undefined;
  const rearm = () => {
    clearTimeout(idle);
    if (inFlight === 0 && closed === null) idle = setTimeout(() => close("idle"), limits.idleMs);
  };
  const total = setTimeout(() => close("duration"), limits.totalMs);
  const respond = (line: string, id?: string) => {
    write(line.length > 0 ? line : failLine(new RpcError("internal", "no answer"), id));
  };
  const handle = (line: string) => {
    served += 1;
    if (deps.commit() !== started) {
      // Updated under this session: the client closes it on "version" and asks again on a new one (the new program).
      let id: string | undefined;
      try { const r = JSON.parse(line) as unknown; if (isObject(r) && typeof r.id === "string" && r.id.length <= 64) id = r.id; } catch { /* no id */ }
      respond(failLine(new RpcError("version", "forge was updated on this host: this session runs the old program, open another"), id), id);
      return close("updated");
    }
    if (served > limits.requests) {
      respond(failLine(new RpcError("refused", `a session serves ${limits.requests} requests: open another`)));
      return close("requests");
    }
    const refusal = sessionRefusal(line);
    const idOf = (() => { try { const r = JSON.parse(line) as unknown; return isObject(r) && typeof r.id === "string" && r.id.length <= 64 ? r.id : undefined; } catch { return undefined; } })();
    if (refusal !== null) return respond(failLine(refusal, idOf), idOf);
    if (inFlight >= limits.inFlight) return respond(failLine(new RpcError("refused", `a session runs ${limits.inFlight} requests at once: wait for an answer`), idOf), idOf);
    inFlight += 1;
    rearm();
    const p = answerLine(ctx, line, deps).then((l) => respond(l, idOf)).finally(() => {
      inFlight -= 1;
      pending.delete(p);
      rearm();
    });
    pending.add(p);
  };
  rearm();
  // Un lecteur qui s'arrête dès que la session est close, sans attendre une entrée qui ne vient pas.
  const reader = (async () => {
    let buffer = Buffer.alloc(0);
    for await (const chunk of input) {
      buffer = Buffer.concat([buffer, typeof chunk === "string" ? Buffer.from(chunk) : chunk]);
      for (let nl = buffer.indexOf(10); nl !== -1 && closed === null; nl = buffer.indexOf(10)) {
        const line = buffer.subarray(0, nl).toString("utf8").replace(/\r$/, "");
        buffer = buffer.subarray(nl + 1);
        if (line.trim() !== "") handle(line);
      }
      if (closed !== null) return;
      if (buffer.length > REQUEST_MAX) {
        respond(failLine(new RpcError("usage", `the request is longer than ${REQUEST_MAX} bytes`)));
        return close("line-too-long");
      }
    }
    close("eof");
  })();
  await new Promise<void>((resolve) => {
    wake = resolve;
    void reader.then(() => resolve(), () => resolve());
    if (closed !== null) resolve();
  });
  clearTimeout(idle);
  clearTimeout(total);
  // Les demandes déjà reçues reçoivent leur réponse (chacune tient son budget).
  await Promise.all(pending);
  return closed ?? "eof";
}

export async function cmdRpcSession(ctx: Context): Promise<number> {
  await serveSession(ctx, process.stdin, (line) => ctx.out(line), {
    handlers: HANDLERS,
    project: () => loadConfig(configPath()).project,
    commit: releaseCommit,
  });
  // L'entrée peut tenir la boucle : la session close, le processus s'arrête.
  await exitWhenWritten(0);
  return 0;
}
