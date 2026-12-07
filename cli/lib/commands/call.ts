// `forge call <verb>` (machine de dev) : une requête du protocole à un hôte, sa ligne
// de réponse sur la sortie. Pour un client, et pour essayer un verbe à la main.
import { readFileSync } from "node:fs";
import type { Context } from "../context.ts";
import { UsageError } from "../diagnostic.ts";
import { PROTOCOL } from "../protocol/envelope.ts";
import { isVerb, VERBS, type Params, type VerbName } from "../protocol/verbs.ts";
import { callHost } from "../laptop/rpc-client.ts";
import { selectHost } from "../laptop/state.ts";

const USAGE = "usage: forge call <verb> [--params-file <file|->] [--by <name>] [--host <name>]";

async function readStdin(): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks).toString("utf8");
}

// Les paramètres : {} sans --params-file, sinon l'objet JSON du fichier (de l'entrée pour `-`).
async function readParams(file: string | undefined, stdin: () => Promise<string>): Promise<Record<string, unknown>> {
  if (file === undefined) return {};
  const text = file === "-" ? await stdin() : readFileSync(file, "utf8");
  let v: unknown;
  try {
    v = JSON.parse(text);
  } catch {
    throw new UsageError(`${file === "-" ? "stdin" : file} is not JSON: --params-file takes a JSON object`);
  }
  if (typeof v !== "object" || v === null || Array.isArray(v)) throw new UsageError("--params-file takes a JSON object");
  return v as Record<string, unknown>;
}

// Les issues inconnues (le design, §3) et celles du client : le geste a peut-être eu lieu.
const UNKNOWN = ["unreachable", "outcome-unknown", "timeout", "connector", "control-unreachable", "internal",
  "pilot-send-unconfirmed", "pilot-start-unconfirmed", "pilot-open-unconfirmed"];

// 0 quand la réponse est ok ; 2 pour une issue inconnue ; 1 sinon.
export async function cmdCall(
  ctx: Context, verb: string | undefined, opts: { host?: string; paramsFile?: string; by?: string; stdin?: () => Promise<string> },
): Promise<number> {
  if (verb === undefined || !isVerb(verb)) {
    throw new UsageError(`${verb === undefined ? "a verb is required" : `unknown verb ${verb}`}: one of ${Object.keys(VERBS).join(", ")}\n${USAGE}`);
  }
  const params = await readParams(opts.paramsFile, opts.stdin ?? readStdin);
  const host = await selectHost(ctx, opts.host);
  const a = await callHost(ctx, host, verb as VerbName, params as Params<VerbName>, { by: opts.by });
  ctx.out(JSON.stringify({ v: PROTOCOL, ...a }));
  if (a.ok) return 0;
  return UNKNOWN.includes(a.error.code) ? 2 : 1;
}
