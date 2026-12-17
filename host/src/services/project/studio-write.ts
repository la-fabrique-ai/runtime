// L'hôte branche ou débranche le pont du Studio pour forge connect studio, sur
// la machine de dev. La requête arrive en JSON sur stdin, le jeton compris :
// il ne passe jamais sur une ligne de commande. Le jeton va dans un fichier de
// l'utilisateur forge, à côté de la config (dossier 0700, fichier 0600), hors
// de tout dossier monté dans un container ; converge le copie ensuite dans le
// contrôle. La config entière est validée avant tout remplacement, l'ancienne
// gardée en config.json.before. Aucune réponse ni erreur ne porte le jeton.
import { chmodSync, existsSync, lstatSync, mkdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { ForgeError } from "../../../../shared/src/system/context.ts";
import { parseConfig } from "../config/config.ts";
import { readStudioCredential } from "../../../../shared/src/studio-http.ts";
import { readRaw, replaceConfig } from "./write.ts";

export type StudioWrite =
  | { origin: string; backlog: string; epic: string; repository: string; organisation?: string; token: string }
  | { remove: true };

type Raw = Record<string, unknown>;
const isObject = (v: unknown): v is Raw => typeof v === "object" && v !== null && !Array.isArray(v);

// Le fichier du jeton que forge gère lui-même.
export const studioTokenPath = (configPath: string) => join(dirname(configPath), "studio", "api-token");

function parseRequest(text: string): StudioWrite {
  // Un contrat, pas qu'un message : forge connect studio (workstation,
  // connect-studio.ts) reconnaît un hôte qui refuse un champ à son début,
  // « studio-write reads {origin ». Le garder en le reformulant
  // (host/tests/project-write.test.ts le vérifie).
  const bad = new ForgeError("forge team studio-write reads {origin, backlog, epic, repository, token} (and organisation, optional) or {remove: true} as JSON on stdin");
  let v: unknown;
  try { v = JSON.parse(text); } catch { throw bad; }
  if (!isObject(v)) throw bad;
  if (v.remove === true && Object.keys(v).length === 1) return { remove: true };
  const keys = ["origin", "backlog", "epic", "repository", "token"];
  // L'organisation du jeton, quand le Studio en donne une : un forge d'avant ne l'envoie pas.
  const given = Object.keys(v).filter((k) => k !== "organisation");
  if (given.length !== keys.length || !keys.every((k) => typeof v[k] === "string") ||
      !(v.organisation === undefined || typeof v.organisation === "string")) throw bad;
  const token = v.token as string;
  // Le jeton n'est jamais répété : seul ce qui ne va pas est dit.
  if (!/^[\x21-\x7e]{1,4096}$/.test(token)) throw new ForgeError("the Studio token must be one line of printable characters");
  return { origin: v.origin as string, backlog: v.backlog as string, epic: v.epic as string, repository: v.repository as string,
    ...(v.organisation !== undefined && { organisation: v.organisation as string }), token };
}

// Le dossier du jeton, à l'utilisateur forge, mode 0700 ; le fichier écrit à
// côté puis renommé, mode 0600.
function writeToken(file: string, token: string): void {
  const dir = dirname(file);
  if (existsSync(dir) && !lstatSync(dir).isDirectory()) throw new ForgeError(`${dir} is not a directory`);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  chmodSync(dir, 0o700);
  const tmp = join(dir, `.api-token.forge-${process.pid}`);
  try {
    writeFileSync(tmp, token, { mode: 0o600, flag: "wx" });
    renameSync(tmp, file);
  } finally {
    rmSync(tmp, { force: true });
  }
}

export function writeStudio(configPath: string, text: string): { connected: boolean } {
  const request = parseRequest(text);
  const { raw, text: oldText } = readRaw(configPath);
  if (!isObject(raw.project)) throw new ForgeError("no project on this host yet: declare it first (forge project)");
  const project = raw.project;
  const tickets: Raw = isObject(project.tickets) ? { ...project.tickets } : {};
  const file = studioTokenPath(configPath);

  if ("remove" in request) {
    delete tickets.studio;
    const merged = { ...raw, project: { ...project, tickets } };
    if (Object.keys(tickets).length === 0) delete (merged.project as Raw).tickets;
    parseConfig(configPath, merged);
    replaceConfig(configPath, merged, oldText);
    rmSync(file, { force: true });
    return { connected: false };
  }

  const { token, ...settings } = request;
  tickets.studio = { ...settings, credential: file };
  const merged = { ...raw, project: { ...project, tickets } };
  // La config entière, validée comme forge la lira, avant d'écrire le jeton.
  parseConfig(configPath, merged);
  writeToken(file, token);
  // Le jeton relu comme l'orchestrateur le lira.
  try { readStudioCredential(file); } catch (e) { throw new ForgeError((e as Error).message); }
  replaceConfig(configPath, merged, oldText);
  return { connected: true };
}
