// Le protocole d'un écran (docs/superpowers/specs/2026-12-06-host-rpc-design.md, §3) :
// une requête en JSON sur l'entrée de `forge rpc`, une ligne de réponse. Ce dossier
// n'importe que `node:*` et zod : il pourra devenir un paquet à lui seul.
import { z } from "zod";
import { AUTO_APPROVER } from "../ticket/approval.ts";
import { ForgeError } from "../system/context.ts";

export const PROTOCOL = 1;
// Le plafond d'une requête, celui de human-client.ts.
export const REQUEST_MAX = 2_097_152;

export const ERROR_CODES = [
  "usage", "unknown-verb", "version", "phase", "stale", "not-found", "refused", "connector",
  "control-unreachable", "timeout", "internal",
  // Un par clé de PILOT_SEND_REFUSALS (shared/src/workstation-api/pilot-diagnostics.ts), `_` écrit `-`, sans
  // pilot_conversation_unavailable ni pilot_deadline_unavailable (ils décrivaient un hôte plus ancien).
  "pilot-message-empty", "pilot-message-too-long", "pilot-message-control", "pilot-message-command",
  "pilot-message-reserved", "pilot-message-markup", "pilot-conversation-changed", "pilot-conversation-invalid",
  "pilot-busy", "pilot-lock-error", "pilot-send-timeout", "pilot-session-absent", "pilot-session-blocked",
  "pilot-session-unavailable",
  "pilot-session-unverified",
  // La session du Pilote ne démarre pas, rien n'est lancé : l'outil choisi n'a pas son
  // login sur l'hôte (forge add …). Les réglages des agents illisibles : le démarrage du
  // Pilote, agents.read et agents.write.
  "pilot-agent-credential", "agent-settings",
  // Un geste du Pilote dont l'issue est inconnue, un code par geste : le client relit et
  // ne renvoie pas.
  "pilot-send-unconfirmed", "pilot-start-unconfirmed", "pilot-open-unconfirmed",
  // T-181.2, `capture.read` : l'image n'existe pas dans le dernier dossier ; elle pèse plus que ce que le canal porte ; le ticket est
  // terminé ou annulé et l'hôte a effacé ses images.
  "capture-unknown", "capture-too-large", "capture-erased",
] as const;
export type ErrorCode = (typeof ERROR_CODES)[number];

export class RpcError extends Error {
  readonly code: ErrorCode;
  readonly current?: number;
  constructor(code: ErrorCode, message: string, current?: number) {
    super(message);
    this.name = "RpcError";
    this.code = code;
    if (current !== undefined) this.current = current;
  }
}

// Ce qu'un verbe réussi a pourtant à dire (le geste est appliqué mais le Pilote
// n'a pas été prévenu…) : dans `data.warnings`, jamais sur stderr.
// pilot-not-told : le geste est appliqué, le Pilote n'a pas été prévenu ;
// pilot-clone-stale : un clone du Pilote est resté en arrière ; pilot-mirror-empty :
// un dépôt vide ; pilot-mirror-lfs : des objets LFS manquent ; pilot-mirror-base : la
// branche par défaut d'un dépôt n'a pas pu être lue, l'ancienne est gardée ;
// pilot-mirror-stale : le miroir d'un dépôt n'est pas à jour (le message dit le dépôt, pourquoi, et quand il l'a
// été pour la dernière fois).
export const WARNING_CODES = ["pilot-not-told", "pilot-clone-stale", "pilot-mirror-empty", "pilot-mirror-lfs", "pilot-mirror-base", "pilot-mirror-stale"] as const;
export type WarningCode = (typeof WARNING_CODES)[number];
export type Warning = { code: WarningCode; message: string };

export type Answer<T = unknown> =
  | { v: 1; id?: string; ok: true; data: T }
  | { v: 1; id?: string; ok: false; error: { code: ErrorCode; message: string; current?: number } };

export const requestSchema = z.strictObject({
  v: z.literal(1),
  // Pour une connexion vivante plus tard (§8) : renvoyé tel quel, ignoré sinon.
  id: z.string().max(64).optional(),
  verb: z.string(),
  params: z.record(z.string(), z.unknown()).default({}),
  // Le nom d'une approbation automatique (T-133) n'est jamais donné par un poste : un geste ne s'y enregistre pas.
  by: z.string().min(1).max(64).refine((v) => v !== AUTO_APPROVER, "a name that is reserved to forge").optional(),
});

export function okLine(data: unknown, id?: string): string {
  return JSON.stringify({ v: PROTOCOL, ...(id === undefined ? {} : { id }), ok: true, data });
}

export function failLine(e: RpcError, id?: string): string {
  const error = { code: e.code, message: e.message, ...(e.current === undefined ? {} : { current: e.current }) };
  return JSON.stringify({ v: PROTOCOL, ...(id === undefined ? {} : { id }), ok: false, error });
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

// Une ligne de réponse de ce protocole, ou null. Un code que ce client ne connaît
// pas (un hôte plus récent) reste une réponse : il est rendu tel quel.
export function parseAnswer(line: string): Answer | null {
  let a: unknown;
  try {
    a = JSON.parse(line);
  } catch {
    return null;
  }
  if (!isObject(a) || a.v !== PROTOCOL || typeof a.ok !== "boolean") return null;
  if (a.id !== undefined && typeof a.id !== "string") return null;
  const id = a.id === undefined ? {} : { id: a.id };
  if (a.ok) return "data" in a ? { v: 1, ...id, ok: true, data: a.data } : null;
  const e = a.error;
  if (!isObject(e) || typeof e.code !== "string" || typeof e.message !== "string") return null;
  if (e.current !== undefined && typeof e.current !== "number") return null;
  const current = e.current === undefined ? {} : { current: e.current };
  return { v: 1, ...id, ok: false, error: { code: e.code as ErrorCode, message: e.message, ...current } };
}

// ---------------------------------------------------------------- the diagnostic line (decision 3)
// With --json, a failure ends standard error with one line a console reads (#240, lot 3):
// {"version": 1, "error": {"code", "message"}}, plus `expected` and `received` for a version
// mismatch. Each program's runner writes it (workstation/src/ui/diagnostic.ts on the workstation).

// The command line itself is wrong: an unknown option, an option with the wrong
// command, a missing argument caught before the command runs.
export class UsageError extends ForgeError {}

// The codes, a closed list here; docs/reading.md tells a console to read an
// unknown one as `failed`.
export type FailureCode = "usage" | "unreachable" | "version-mismatch" | "failed" | "internal";

export const diagnosticLine = (error: object): string => JSON.stringify({ version: 1, error });

// A line that is already a diagnostic: a host's, relayed by the dev machine
// (forge team status --json), which ends its stderr with its own.
export const isDiagnostic = (l: string): boolean => readDiagnostic(l) !== undefined;

export function readDiagnostic(l: string): { code: string; message: string } | undefined {
  try {
    const v = JSON.parse(l) as { version?: unknown; error?: { code?: unknown; message?: unknown } };
    if (v.version === 1 && typeof v.error?.code === "string" && typeof v.error.message === "string") {
      return { code: v.error.code, message: v.error.message };
    }
  } catch {
    return undefined;
  }
}
