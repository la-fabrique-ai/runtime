// Écarter un exécuteur qui perd ses missions, et le contrôle de sortie avant une mission (T-183).
//
// Le verbe `aside` est un verbe du contrôle seul (l'orchestrateur) : ni un exécuteur, ni le Pilote, ni un texte de ticket n'en ont un.
// Il n'écrit qu'une marque d'un exécuteur du projet, jamais un texte venu de la requête (la raison est un code fermé). Refaire reprend
// prepare-redo.ts sans rien lui ôter : la marque `redo` ordonnée est relue sous le verrou des missions, et rien n'est détruit pendant
// une mission, une CI ou une pause (l'exécuteur reste marqué, l'hôte le refait dès qu'il est libre).
import type { Context } from "../../../shared/src/system/context.ts";
import { ForgeError } from "../../../shared/src/system/context.ts";
import { printableText } from "../../../shared/src/safe-text/printable.ts";
import { exitCheckFailed, type AsideAction, type AsideEffect, type AsideReason } from "../../../shared/src/container-api/aside.ts";
import { execAsAgentArgv, listInstancesOrFail } from "../services/incus/incus.ts";
import { withMissionLock } from "./mission-lock.ts";
import { dropRedone } from "../services/project/executor-aside.ts";
import { prepareMark, writePrepareMark } from "../services/project/prepare-state.ts";

const INCUS_MS = 30_000;

export async function setAside(
  ctx: Context, to: string, action: AsideAction, reason: AsideReason, now: () => Date,
): Promise<AsideEffect> {
  return withMissionLock(async (): Promise<AsideEffect> => {
    const inst = (await listInstancesOrFail(ctx, { timeoutMs: INCUS_MS })).find((i) => i.name === to);
    if (inst === undefined) throw new ForgeError(`${to} does not exist: converge the project first`);
    const mark = prepareMark(inst.config);
    const known = mark !== null && mark !== "unreadable" ? mark : null;
    // Écarté pour l'humain : plus rien ne le rend à la forge que la voie de l'humain (forge team remove, puis converge).
    if (known !== null && known.state === "failed" && known.why === "lost") return "unchanged";
    const at = now().toISOString();
    if (action === "human") {
      // Aucune destruction : une marque seulement, qui refuse toute mission (comme une préparation en échec).
      await writePrepareMark(ctx, to, { state: "failed", fingerprint: known?.fingerprint ?? null, at, seconds: 0, why: "lost" });
      dropRedone(to);
      return "human";
    }
    // `redo` : la marque ordonnée ; l'hôte relit l'instance sous le verrou avant de rien retirer (applyPrepareChange).
    if (known !== null && known.state === "redo" && known.why === "ordered") return "unchanged";
    // Une préparation en échec (script) reste une préparation en échec : refaire le même script donnerait le même échec.
    if (known !== null && known.state === "failed") return "unchanged";
    await writePrepareMark(ctx, to, { state: "redo", fingerprint: known?.fingerprint ?? null, at, seconds: known?.seconds ?? 0, why: "ordered" });
    return "marked";
  }, { target: to });
}

// Le contrôle court, dans l'exécuteur : se joint-il encore au fournisseur par le chemin normal du container (le proxy de l'environnement
// de l'instance quand il y en a un, sinon direct) ? Une poignée de main TLS, rien envoyé après : ni secret, ni lecture de /workspace.
// Sa réponse est une ligne JSON bornée, lue fermée : toute autre chose vaut un échec.
export const EXIT_CHECK_HOST = "api.anthropic.com";
const EXIT_CHECK_MS = 25_000;
export const EXIT_CHECK_SCRIPT = `
const tls = require("tls"), http = require("http");
const host = process.argv[1];
const proxy = process.env.HTTPS_PROXY || process.env.https_proxy || "";
const out = (o) => { console.log(JSON.stringify(o)); process.exit(0); };
setTimeout(() => out({ ok: false, what: "no answer in 10 s" }), 10000);
const shake = (opts) => { const s = tls.connect({ ...opts, servername: host, rejectUnauthorized: false }, () => out({ ok: true })); s.on("error", (e) => out({ ok: false, what: String(e.code || "tls error") })); };
if (proxy === "") shake({ host, port: 443 });
else {
  let u;
  try { u = new URL(proxy); } catch { out({ ok: false, what: "unreadable proxy setting" }); }
  const rq = http.request({ host: u.hostname, port: Number(u.port) || 3128, method: "CONNECT", path: host + ":443" });
  rq.on("connect", (res, socket) => { if (res.statusCode !== 200) out({ ok: false, what: "refused by the proxy (" + res.statusCode + ")" }); else shake({ socket }); });
  rq.on("error", (e) => out({ ok: false, what: String(e.code || "error") }));
  rq.end();
}
`;

// Ce que l'exécuteur a répondu, relu fermé : `{"ok":true}` passe ; une réponse absente, illisible ou d'une autre forme est un échec.
export function readExitCheck(stdout: string): { ok: true } | { ok: false; what: string } {
  let seen: unknown;
  try { seen = JSON.parse((stdout.trim().split("\n").pop() ?? "").slice(0, 400)); } catch { seen = null; }
  if (typeof seen !== "object" || seen === null || Array.isArray(seen)) return { ok: false, what: "the check's answer could not be read" };
  const v = seen as Record<string, unknown>;
  if (v.ok === true) return { ok: true };
  return { ok: false, what: printableText(typeof v.what === "string" ? v.what.slice(0, 120) : "failed") };
}

export async function requireExit(ctx: Context, to: string): Promise<void> {
  let r;
  try {
    // En aiuser, jamais en root : ni le proxy ni le fournisseur n'en ont besoin, et le `node` cherché dans le PATH n'est pas celui d'un root.
    r = await execAsAgentArgv(ctx, to, ["node", "-e", EXIT_CHECK_SCRIPT, EXIT_CHECK_HOST], { timeoutMs: EXIT_CHECK_MS });
  } catch (e) {
    throw new ForgeError(exitCheckFailed(to, `the check could not run (${printableText(e instanceof ForgeError ? e.message : "error").slice(0, 120)})`));
  }
  if (r.timedOut) throw new ForgeError(exitCheckFailed(to, "no answer in time"));
  const read = r.code === 0 ? readExitCheck(r.stdout) : { ok: false as const, what: `the check exited with code ${r.code}` };
  if (!read.ok) throw new ForgeError(exitCheckFailed(to, read.what));
}
