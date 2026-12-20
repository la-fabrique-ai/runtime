// La session du protocole (docs/reading.md, « A session ») : une connexion `forge-host rpc --session` par
// hôte, gardée ouverte, qui sert plusieurs lectures. Chaque demande y est une ligne entière avec son id,
// validée et autorisée seule par l'hôte, comme une demande seule. Ce client ne l'utilise que pour une lecture :
// une session coupée, ou un hôte qui ne la connaît pas, ne perd rien (la lecture repart seule, sur une demande
// par appel) ; un geste ne passe jamais par ici, et un verbe qui veut l'agent SSH non plus.
import type { Context, ExecResult, Stream } from "../../../../shared/src/system/context.ts";
import { passGate } from "./gate.ts";
import { remoteSessionArgv } from "./remote.ts";
import type { LaptopHost } from "./state.ts";

// Plus courts que ceux de l'hôte (60 s, 10 min, 200 demandes) : c'est ce client qui ferme d'abord, jamais
// une demande envoyée sur une session que l'hôte ferme au même instant.
export const SESSION_CLIENT = { idleMs: 45_000, totalMs: 540_000, requests: 180 };
// Après une session qui n'a rien servi (hôte ancien, SSH refusé), pas d'autre essai avant ce délai.
export const SESSION_RETRY_MS = 60_000;

type Waiting = { resolve: (r: ExecResult | null) => void; timer: NodeJS.Timeout };
type Session = {
  stream: Stream; waiting: Map<string, Waiting>; startedAt: number; sent: number; answered: number; idle?: NodeJS.Timeout; over: boolean;
};

const sessions = new Map<string, Session>();
const notBefore = new Map<string, number>();
let counter = 0;

// La session d'un hôte que `forge update --host` vient de remplacer parle encore l'ancien forge : on la ferme, la suite ouvre
// une session neuve (le nouveau programme).
export function closeSession(name: string): void {
  const s = sessions.get(name);
  if (s === undefined) return;
  sessions.delete(name);
  if (s.waiting.size === 0) endSession(s);
}

// Une session est ouverte et peut servir : une lecture de plus n'y ouvre aucune connexion SSH (le moteur n'espace alors pas ses lectures).
export function sessionOpen(name: string): boolean {
  const s = sessions.get(name);
  return s !== undefined && !s.over && s.sent < SESSION_CLIENT.requests && Date.now() - s.startedAt <= SESSION_CLIENT.totalMs;
}

// Pour les tests : tout fermer, tout oublier.
export function resetSessions(): void {
  for (const s of sessions.values()) endSession(s);
  sessions.clear();
  notBefore.clear();
}

function endSession(s: Session): void {
  if (s.over) return;
  s.over = true;
  clearTimeout(s.idle);
  s.stream.close();
}

// Une session finie : chaque demande restée sans réponse repart sur son appel seul.
function settle(name: string, s: Session, served: boolean): void {
  endSession(s);
  if (sessions.get(name) === s) sessions.delete(name);
  if (!served) notBefore.set(name, Date.now() + SESSION_RETRY_MS);
  for (const w of s.waiting.values()) { clearTimeout(w.timer); w.resolve(null); }
  s.waiting.clear();
}

function open(ctx: Context, host: LaptopHost): Session | null {
  if (ctx.stream === undefined) return null;
  const s: Session = { stream: undefined as unknown as Stream, waiting: new Map(), startedAt: Date.now(), sent: 0, answered: 0, over: false };
  s.stream = ctx.stream(remoteSessionArgv(host, ["forge-host", "rpc", "--session"]), {
    onLine(line) {
      let a: unknown;
      try { a = JSON.parse(line); } catch { return; }
      const id = typeof a === "object" && a !== null ? (a as { id?: unknown }).id : undefined;
      const w = typeof id === "string" ? s.waiting.get(id) : undefined;
      // Une ligne sans demande attendue (la fermeture que l'hôte dit) : la session se termine seule.
      if (w === undefined || typeof id !== "string") return;
      s.waiting.delete(id);
      s.answered += 1;
      clearTimeout(w.timer);
      w.resolve({ code: 0, stdout: `${line}\n`, stderr: "" });
      if (s.waiting.size === 0) armIdle(host.name, s);
    },
    onExit() { settle(host.name, s, s.answered > 0); },
  });
  return s;
}

function armIdle(name: string, s: Session): void {
  clearTimeout(s.idle);
  s.idle = setTimeout(() => { if (sessions.get(name) === s) sessions.delete(name); endSession(s); }, SESSION_CLIENT.idleMs);
  s.idle.unref();
}

// La réponse (une ligne, comme remoteExec la rend), ou null : pas de session, la lecture repart seule.
// Un délai dépassé rend le résultat d'un délai de remoteExec, et ferme la session (un hôte qui ne répond pas).
export async function sessionExec(ctx: Context, host: LaptopHost, request: Record<string, unknown>, timeoutMs: number): Promise<ExecResult | null> {
  if (ctx.stream === undefined || (notBefore.get(host.name) ?? 0) > Date.now()) return null;
  let s = sessions.get(host.name) ?? null;
  if (s !== null && (s.over || s.sent >= SESSION_CLIENT.requests || Date.now() - s.startedAt > SESSION_CLIENT.totalMs)) {
    sessions.delete(host.name);
    // Elle sert encore ce qu'elle a reçu, puis se ferme seule (son délai d'inactivité).
    if (s.waiting.size === 0) endSession(s);
    s = null;
  }
  if (s === null) {
    // No connection of its own: when the shared one is gone the session waits for it, and the read goes on a request
    // of its own, which meets the same door (remote.ts).
    if (await passGate(ctx, host, { waitMs: timeoutMs }) !== null) return null;
    s = sessions.get(host.name) ?? open(ctx, host);
    if (s === null) return null;
    sessions.set(host.name, s);
  }
  const live = s;
  counter += 1;
  const id = `s${counter}`;
  live.sent += 1;
  clearTimeout(live.idle);
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      live.waiting.delete(id);
      resolve({ code: 124, stdout: "", stderr: "", timedOut: true });
      // Un hôte qui ne répond plus à une demande : la session ne sert plus (les autres repartent seules).
      settle(host.name, live, true);
    }, timeoutMs);
    live.waiting.set(id, { resolve, timer });
    live.stream.send(JSON.stringify({ ...request, id }));
  });
}
