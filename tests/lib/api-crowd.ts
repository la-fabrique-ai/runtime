// Deux clients hostiles de l'API, pour les tests de ses deux voies (les sockets
// des containers et le canal TCP des VM) : un qui envoie sa ligne goutte à
// goutte, et une foule de connexions qui n'envoient rien.
import { type Socket } from "node:net";

// Un octet toutes les `everyMs`, jamais de saut de ligne, pendant `forMs` au
// plus. Résout au temps écoulé jusqu'à ce que le serveur coupe, ou à `forMs`
// s'il ne l'a pas fait.
export function drip(open: () => Socket, everyMs: number, forMs: number): Promise<number> {
  return new Promise((resolve) => {
    const t0 = Date.now();
    const s = open();
    s.on("error", () => {});
    const tick = setInterval(() => {
      if (Date.now() - t0 >= forMs) {
        clearInterval(tick);
        s.destroy();
        resolve(forMs);
        return;
      }
      s.write("a");
    }, everyMs);
    s.on("close", () => {
      clearInterval(tick);
      resolve(Math.min(Date.now() - t0, forMs));
    });
  });
}

// Ouvre `n` connexions et attend qu'elles soient établies.
export async function crowd(open: () => Socket, n: number): Promise<Socket[]> {
  const all = await Promise.all(Array.from({ length: n }, () => new Promise<Socket>((resolve, reject) => {
    const s = open();
    s.once("connect", () => resolve(s));
    s.once("error", reject);
  })));
  for (const s of all) s.on("error", () => {});
  // Le serveur compte une connexion quand il l'accepte, un peu après le client.
  await new Promise((r) => setTimeout(r, 100));
  return all;
}

// Résout quand la connexion se ferme, à ce qu'elle a reçu, ou à null si elle
// est encore ouverte après `ms`.
export function closedWithin(s: Socket, ms: number): Promise<string | null> {
  return new Promise((resolve) => {
    let out = "";
    s.setEncoding("utf8");
    s.on("data", (c) => (out += c));
    const t = setTimeout(() => resolve(null), ms);
    s.on("close", () => {
      clearTimeout(t);
      resolve(out);
    });
  });
}
