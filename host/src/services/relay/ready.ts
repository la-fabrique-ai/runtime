// « Ce dépôt est-il prêt ? » côté hôte (mode contributeur, design 4.3) : l'hôte pose dans le conteneur
// relais le programme du service (le Node de l'hôte et trois fichiers de `shared/src/contributor/`),
// lui envoie la demande sur stdin et lit UNE ligne. Le jeton de l'App est fabriqué dans le conteneur et
// n'en sort pas ; l'hôte ne reçoit que des codes, qu'il valide (parseAnswer) et décrit lui-même.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { ForgeError, mustSucceed, type Context } from "../../../../shared/src/system/context.ts";
import {
  RequestError, describeRefusal, parseAnswer, parseRequest, type ReadyAnswer, type ReadyRequest, type Refusal,
} from "../../../../shared/src/contributor/ready.ts";
import { configGet, configSet, execArgv, instanceCall, pushText, INSTANCE_LONG_MS } from "../incus/incus.ts";
import { keyPresent, requireRelay } from "./relay.ts";

export const SERVICE_DIR = "/opt/forge-relay";
const SERVICE_STAMP = "user.forge.relay_service";
// Le programme du service : ces trois fichiers, côte à côte (le principal importe les deux autres).
const SERVICE_FILES = ["app-link.ts", "ready.ts", "relay-ready-main.ts"] as const;
const SOURCE_DIR = new URL("../../../../shared/src/contributor/", import.meta.url);
// Un appel qui ne rend rien se termine : GitHub, quatre requêtes au plus, vingt secondes chacune.
const READY_CALL_MS = 120_000;

export type ServiceOptions = { nodePath?: string; sourceDir?: URL };

// Pose le service dans le conteneur s'il n'y est pas ou a changé (le tampon dit le contenu et la version
// de Node). Le Node du conteneur est celui de l'hôte : le conteneur n'installe rien (son réseau ne joint
// que GitHub).
export async function ensureService(ctx: Context, name: string, opts: ServiceOptions = {}): Promise<void> {
  const node = opts.nodePath ?? process.execPath;
  const dir = opts.sourceDir ?? SOURCE_DIR;
  const files = SERVICE_FILES.map((f) => ({ name: f, content: readFileSync(new URL(f, dir), "utf8") }));
  const stamp = createHash("sha256").update(process.version).update(files.map((f) => `${f.name}\0${f.content}`).join("\0")).digest("hex");
  if ((await configGet(ctx, name, SERVICE_STAMP)) === stamp) return;
  await mustSucceed("create the relay's service folder", execArgv(ctx, name, ["install", "-d", "-m", "755", "-o", "root", "-g", "root", SERVICE_DIR]));
  await mustSucceed("push Node into the relay container", instanceCall(ctx, name,
    ["file", "push", node, `${name}${SERVICE_DIR}/node`, "--uid", "0", "--gid", "0", "--mode", "755"], { timeoutMs: INSTANCE_LONG_MS }));
  for (const f of files) {
    await mustSucceed(`push ${f.name} into the relay container`, pushText(ctx, name, `${SERVICE_DIR}/${f.name}`, f.content, { uid: 0, gid: 0, mode: "644" }));
  }
  await mustSucceed("stamp the relay's service", configSet(ctx, name, SERVICE_STAMP, stamp));
}

// La demande, sur stdin, d'un programme qui ne reçoit aucun argument de plus ; l'environnement porte le
// proxy (le conteneur ne joint que GitHub, par lui) et demande à Node de s'en servir.
export async function repositoryReady(ctx: Context, request: ReadyRequest, opts: ServiceOptions = {}): Promise<ReadyAnswer> {
  let req: ReadyRequest;
  try { req = parseRequest(JSON.stringify(request)); } catch (e) {
    throw new ForgeError(e instanceof RequestError ? `forge cannot check that: ${e.message}` : "forge cannot check that");
  }
  const name = await requireRelay(ctx);
  if (!(await keyPresent(ctx))) {
    return { version: 1, ready: false, repository: req.repository, branch: req.branch ?? null, refusals: [{ code: "no-key" }] };
  }
  await ensureService(ctx, name, opts);
  const r = await execArgv(ctx, name, [`${SERVICE_DIR}/node`, `${SERVICE_DIR}/relay-ready-main.ts`],
    { NODE_USE_ENV_PROXY: "1" }, { input: JSON.stringify(req), timeoutMs: READY_CALL_MS });
  // Ni la sortie d'erreur ni le texte de la ligne ne sont repris tels quels : un conteneur écrit ce qu'il veut.
  if (r.code !== 0 || r.timedOut) throw new ForgeError(`the relay container's service did not answer (exit ${r.code}${r.timedOut ? ", timed out" : ""}); run forge setup, then try again`);
  const line = r.stdout.trim().split("\n").at(-1) ?? "";
  if (/^\{"version":1,"error":"invalid-request"\}$/.test(line)) throw new ForgeError("forge cannot check that: the relay container refused the request as invalid");
  try { return parseAnswer(line); } catch (e) {
    throw new ForgeError(e instanceof RequestError ? e.message : "the relay container's answer could not be read");
  }
}

export type ReadyRefusalText = Refusal & { cause: string; remedy: string };

// Ce que l'humain lit : chaque refus avec sa cause et son remède, écrits par l'hôte.
export function describeAnswer(a: ReadyAnswer): { ready: boolean; repository: string; branch: string | null; refusals: ReadyRefusalText[] } {
  return {
    ready: a.ready, repository: a.repository, branch: a.branch,
    refusals: a.refusals.map((r) => ({ ...r, ...describeRefusal(r, { repository: a.repository, branch: a.branch }) })),
  };
}
