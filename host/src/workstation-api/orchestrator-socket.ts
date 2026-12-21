// Le client des sockets de l'orchestrateur, du côté de l'hôte (T-75, design lectures-rapides §3) : une connexion
// par demande, une ligne dedans, une ligne dehors, aucun programme lancé. Fichier critique : ce que l'hôte lit
// d'un conteneur où tourne du code tiers (les adaptateurs du connecteur) passe ici.
//
// Ce qui vient du conteneur reste un texte : borné en taille (MAX), lu comme du JSON par l'appelant, vérifié contre
// la forme attendue, comme la sortie de `forge-team` d'avant. Chaque demande a son propre délai et sa propre
// connexion : un orchestrateur qui ne répond pas fait échouer cette demande, pas l'hôte ni les autres.
import { connect, type Socket } from "node:net";
import { lstatSync } from "node:fs";

// Une réponse plus grosse est refusée : 196 Ko pour un ticket à quinze sous-tâches, 14 Ko pour la liste (brief §Ce qu'on a mesuré).
export const REPLY_MAX = 8 * 1024 * 1024;

export type SocketFailure = "absent" | "refused" | "timeout" | "too-large" | "no-answer";
export class SocketError extends Error {
  readonly why: SocketFailure;
  constructor(why: SocketFailure, message: string) {
    super(message);
    this.why = why;
  }
}

// Le fichier de la socket existe et en est une : le conteneur de l'orchestrateur a été créé (et ses devices posés).
// Un hôte d'avant la migration n'en a pas, et lit encore le contrôle.
export function isSocket(path: string): boolean {
  try {
    return lstatSync(path).isSocket();
  } catch {
    return false;
  }
}

// Le fichier est une socket ET quelqu'un l'écoute : une connexion, aussitôt fermée, sans rien écrire. Un fichier resté
// d'un conteneur disparu (Incus ne le retire pas) refuse la connexion : il n'est pas vivant. Un délai sans réponse du
// connect compte pour vivant : ce qui écoute est lent, pas absent.
export function socketLive(path: string, timeoutMs: number = 2000): Promise<boolean> {
  if (!isSocket(path)) return Promise.resolve(false);
  return new Promise<boolean>((resolve) => {
    const s = connect(path);
    const timer = setTimeout(() => { s.destroy(); resolve(true); }, timeoutMs);
    s.on("connect", () => { clearTimeout(timer); s.destroy(); resolve(true); });
    s.on("error", () => { clearTimeout(timer); s.destroy(); resolve(false); });
  });
}

export type AskOptions = { timeoutMs: number; maxBytes?: number };

// La première ligne de la réponse. Lève SocketError, jamais autre chose.
export function askSocket(path: string, line: string, opts: AskOptions): Promise<string> {
  const max = opts.maxBytes ?? REPLY_MAX;
  return new Promise<string>((resolve, reject) => {
    let done = false;
    let size = 0;
    const chunks: Buffer[] = [];
    let socket: Socket | undefined;
    const finish = (r: { ok: string } | { err: SocketError }) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      socket?.destroy();
      if ("ok" in r) resolve(r.ok);
      else reject(r.err);
    };
    const timer = setTimeout(() => finish({ err: new SocketError("timeout", `no answer in ${opts.timeoutMs / 1000} s`) }), opts.timeoutMs);
    socket = connect(path);
    socket.on("connect", () => socket!.write(`${line}\n`));
    socket.on("data", (chunk: Buffer) => {
      if (size + chunk.length > max) return finish({ err: new SocketError("too-large", `the answer is longer than ${max} bytes`) });
      // Le saut de ligne se cherche dans le morceau reçu seul : jamais de recopie de ce qui est déjà lu.
      const nl = chunk.indexOf(10);
      if (nl >= 0) return finish({ ok: Buffer.concat([...chunks, chunk.subarray(0, nl)]).toString("utf8") });
      chunks.push(chunk);
      size += chunk.length;
    });
    socket.on("error", (e: NodeJS.ErrnoException) => {
      finish({ err: new SocketError(e.code === "ENOENT" ? "absent" : "refused", e.code ?? e.message) });
    });
    // Fermée sans ligne entière : la demande a pu aboutir, l'appelant ne la refait pas à l'aveugle.
    socket.on("close", () => finish({ err: new SocketError("no-answer", "the connection closed without an answer") }));
  });
}
