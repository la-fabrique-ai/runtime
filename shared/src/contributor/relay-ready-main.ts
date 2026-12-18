// Le service du conteneur relais : `node relay-ready-main.ts`, lancé par `incus exec` par l'hôte, la
// demande en JSON sur stdin, UNE ligne de réponse sur stdout (ready.ts). C'est la seule chose que
// l'hôte peut lui demander dans cette partie : « ce dépôt est-il prêt ? ». Le jeton de l'App est
// fabriqué ici et n'en sort pas : ni stdout, ni stderr, ni fichier. Ce fichier tourne dans le conteneur
// relais (poussé avec ses voisins) ; il n'importe que `node:*` et ses voisins.
import { chmodSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { RequestError, checkReady, isApp, makeGithub, parseRequest, type Github, type ReadyAnswer } from "./ready.ts";

export const RELAY_DIR = "/etc/forge-relay";
const STDIN_MAX = 4096;

export type Deps = {
  stdin: string;
  readFile: (path: string) => string | null;
  // Écrit un fichier de mode 600 sans instant où il serait lisible (rename).
  writeFile: (path: string, content: string) => void;
  github: (appId: string, pem: string) => Github;
  dir?: string;
};

const realDeps = (stdin: string): Deps => ({
  stdin,
  readFile: (p) => { try { return readFileSync(p, "utf8"); } catch { return null; } },
  writeFile: (p, c) => { writeFileSync(`${p}.new`, c, { mode: 0o600 }); chmodSync(`${p}.new`, 0o600); renameSync(`${p}.new`, p); },
  github: (appId, pem) => makeGithub({ appId, pem }),
});

// Rend la ligne à écrire. Une demande invalide est un refus de la forme `{version:1,error}` dont le texte
// est fixe : rien de la demande ni de la clé n'y est repris.
export async function run(deps: Deps): Promise<string> {
  const dir = deps.dir ?? RELAY_DIR;
  let req;
  try {
    if (Buffer.byteLength(deps.stdin) > STDIN_MAX) throw new RequestError("too large");
    req = parseRequest(deps.stdin);
  } catch {
    return JSON.stringify({ version: 1, error: "invalid-request" });
  }
  const refuse = (code: "no-key" | "no-app-id"): string => {
    const a: ReadyAnswer = { version: 1, ready: false, repository: req.repository, branch: req.branch ?? null, refusals: [{ code }] };
    return JSON.stringify(a);
  };
  const pem = deps.readFile(`${dir}/app-key.pem`);
  if (pem === null || pem === "") return refuse("no-key");
  // L'identifiant de l'App n'est pas un secret : donné une fois, il est retenu à côté de la clé.
  if (req.appId !== undefined) {
    if (!isApp(req.appId)) return JSON.stringify({ version: 1, error: "invalid-request" });
    deps.writeFile(`${dir}/app-id`, req.appId);
  }
  const appId = (req.appId ?? deps.readFile(`${dir}/app-id`) ?? "").trim();
  if (!isApp(appId)) return refuse("no-app-id");
  return JSON.stringify(await checkReady(deps.github(appId, pem), req, appId));
}

if (import.meta.main) {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const c of process.stdin) {
    size += (c as Buffer).length;
    if (size > STDIN_MAX * 2) break;
    chunks.push(c as Buffer);
  }
  process.stdout.write(`${await run(realDeps(Buffer.concat(chunks).toString("utf8")))}\n`);
}
