// Les verbes du parcours du mode contributeur (T-81) : leurs paramètres et leurs résultats, côté protocole.
// Ce dossier n'importe que `node:*` et zod, et ses voisins de `shared/`. La clé de l'App entre par un seul
// verbe (`contributor.key`), dans ses paramètres sur l'entrée de `forge-host rpc` ; aucun résultat ne la porte.
import { z } from "zod";
import { appName, isOrganisation } from "../contributor/app-link.ts";
import { repositoryName } from "./preview-env.ts";

const str = z.string();
const strOrNull = z.string().nullable();

// Plus grand que n'importe quelle clé d'App (le plafond de l'hôte, services/relay/relay.ts).
export const KEY_MAX = 16 * 1024;

export const organisation = z.string().refine(isOrganisation, "a GitHub organisation such as my-company");
export const hostName = z.string().refine((h) => { try { appName(h); return true; } catch { return false; } }, "a host name");
// Les motifs de shared/src/contributor/ready.ts (REPOSITORY, BRANCH, APP_ID) ; l'hôte les revérifie.
export const githubRepository = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9-]{0,38}\/[A-Za-z0-9._-]{1,100}$/, "a repository as <owner>/<name>");
export const branch = z.string().regex(/^[A-Za-z0-9._\/-]{1,200}$/, "a branch name");
export const appId = z.string().regex(/^[0-9]{1,20}$/, "the App's id, a number");

export const linkParams = z.strictObject({ organisation, hostName });
export const keyParams = z.strictObject({ key: z.string().min(1).max(KEY_MAX) });
export const checkParams = z.strictObject({ repository: githubRepository, branch: branch.optional(), appId: appId.optional() });
export const setParams = z.strictObject({ repository: repositoryName, action: z.enum(["on", "off"]), appId: appId.optional() });
// Le retrait efface la clé : `confirm` dit que l'écran a demandé à l'humain, et qu'il a dit oui. Sans lui, rien ne se fait.
export const removeParams = z.strictObject({ confirm: z.literal(true) });

// Où en est le parcours, lu de l'hôte : le conteneur relais (et pourquoi il manque), la clé reçue, l'identifiant de l'App
// retenu, et chaque dépôt du projet avec son drapeau. Jamais la clé ni l'identifiant.
export const stateResult = z.looseObject({
  relay: z.boolean(), key: z.boolean(), appId: z.boolean(), problem: str.optional(),
  repositories: z.record(str, z.looseObject({ repo: str, base: strOrNull, contributor: z.boolean() })),
});
export const linkResult = z.looseObject({ name: str, link: str });
export const keyResult = z.looseObject({ installed: z.literal(true) });
const refusals = z.array(z.looseObject({ code: str, cause: str, remedy: str, detail: z.array(str).optional() }));
export const checkResult = z.looseObject({ ready: z.boolean(), repository: str, branch: strOrNull, refusals });
export const setResult = z.looseObject({
  changed: z.boolean(), contributor: z.boolean(), repository: str, ready: z.boolean().optional(),
  refusals: refusals.optional(), blocked: z.array(str).optional(),
});
export const removeResult = z.looseObject({ removed: z.literal(true), repositories: z.array(str) });
