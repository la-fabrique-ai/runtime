// Le réglage « mode contributeur » d'un dépôt (design 4.8) : activer (seulement si « prêt ? » et aucun
// ticket livré par l'humain en `pr-review`), désactiver, retirer l'App (effacer la clé). C'est le seul
// chemin qui pose `contributor` dans la config : `forge team project-write` ne le touche pas. Rien n'est
// écrit sur GitHub ; la révocation de la clé reste le geste de l'humain.
import { ForgeError, type Context } from "../../../../shared/src/system/context.ts";
import { execAsAgentArgv } from "../incus/incus.ts";
import { parseConfig } from "../config/config.ts";
import { CONTROL } from "../project/project.ts";
import { readRaw, replaceConfig } from "../project/write.ts";
import { describeAnswer, repositoryReady, type ReadyRefusalText, type ServiceOptions } from "./ready.ts";
import { removeKey } from "./relay.ts";

type Raw = Record<string, unknown>;
const isObject = (v: unknown): v is Raw => typeof v === "object" && v !== null && !Array.isArray(v);

export type ContributorRequest =
  | { action: "on"; repository: string; appId?: string }
  | { action: "off"; repository: string }
  | { action: "remove" };
export type ContributorResult =
  | { version: 1; changed: boolean; contributor: boolean; repository: string; ready?: boolean; refusals?: ReadyRefusalText[]; blocked?: string[] }
  | { version: 1; removed: true; repositories: string[] };

// La forme reçue, vérifiée avant tout : rien d'autre n'entre.
export function parseContributorRequest(text: string): ContributorRequest {
  let v: unknown;
  try { v = JSON.parse(text); } catch { throw new ForgeError("forge team contributor reads its request as JSON on stdin"); }
  if (!isObject(v)) throw new ForgeError("forge team contributor reads its request as JSON on stdin");
  if (v.action === "remove") return { action: "remove" };
  if ((v.action !== "on" && v.action !== "off") || typeof v.repository !== "string") {
    throw new ForgeError('forge team contributor: {"action":"on"|"off","repository":"<name>"} or {"action":"remove"}');
  }
  if (v.action === "off") return { action: "off", repository: v.repository };
  if (v.appId !== undefined && typeof v.appId !== "string") throw new ForgeError("forge team contributor: appId is a number as a string");
  return { action: "on", repository: v.repository, ...(v.appId === undefined ? {} : { appId: v.appId }) };
}

// Les tickets de ce dépôt en `pr-review` : livrés par l'humain, ils finissent par le chemin qui les a
// livrés. Lu du contrôle comme `forge team status` ; illisible, la bascule est refusée (pas devinée).
async function prReviewTickets(ctx: Context, repository: string): Promise<string[]> {
  const r = await execAsAgentArgv(ctx, CONTROL, ["forge-team", "tickets", "--json", "pr-review"], { timeoutMs: 8_000 });
  let v: unknown;
  try { v = JSON.parse(r.stdout); } catch { v = null; }
  if (r.timedOut || r.code !== 0 || !Array.isArray(v)) {
    throw new ForgeError("forge cannot read the tickets in pr-review (the control container does not answer): start the team (forge team up), then try again");
  }
  return v.flatMap((t) => {
    const o = isObject(t) ? t : {};
    const stack = isObject(o.stack) ? o.stack : {};
    return stack.repository === repository && typeof o.id === "string" && /^[A-Za-z0-9-]{1,40}$/.test(o.id) ? [o.id] : [];
  });
}

// L'entrée du dépôt dans le fichier tel qu'il est, pour n'y changer que `contributor`. `checked` : le dépôt et la
// base que « prêt ? » a vérifiés ; le contrôle dure (GitHub), le fichier a pu changer entre-temps : l'entrée est relue
// ici, et un dépôt retiré ou changé (autre dépôt, autre base) ne reçoit pas le drapeau.
function setFlag(path: string, names: string[], on: boolean, checked?: { name: string; repo: string; base: string | null }): void {
  const { raw, text } = readRaw(path);
  const project = isObject(raw.project) ? raw.project : {};
  const repos = isObject(project.repositories) ? project.repositories : {};
  if (checked !== undefined) {
    const now = parseConfig(path, raw).project?.repositories[checked.name];
    if (now === undefined || now.repo !== checked.repo || now.base !== checked.base) {
      throw new ForgeError(`${JSON.stringify(checked.name)} changed in the project while forge checked it (its repository or its base): nothing was set; check again`);
    }
  }
  const next: Raw = {};
  for (const [name, r] of Object.entries(repos)) {
    const entry: Raw = isObject(r) ? { ...r } : {};
    if (names.includes(name)) { if (on) entry.contributor = true; else delete entry.contributor; }
    next[name] = entry;
  }
  const merged = { ...raw, project: { ...project, repositories: next } };
  parseConfig(path, merged); // la config entière, validée avant de remplacer l'ancienne
  replaceConfig(path, merged, text);
}

export async function contributorSetting(ctx: Context, path: string, req: ContributorRequest, opts: { service?: ServiceOptions } = {}): Promise<ContributorResult> {
  const p = parseConfig(path, readRaw(path).raw).project;
  if (req.action === "remove") {
    // Le dépôt revient à l'autre mode avant que la clé s'efface : sans clé, plus aucun dépôt n'est en mode contributeur.
    const names = Object.entries(p?.repositories ?? {}).filter(([, r]) => r.contributor).map(([n]) => n);
    if (names.length > 0) setFlag(path, names, false);
    await removeKey(ctx);
    return { version: 1, removed: true, repositories: names };
  }
  if (p === null || !Object.hasOwn(p.repositories, req.repository)) {
    throw new ForgeError(`${JSON.stringify(req.repository)} is not a repository of the project`);
  }
  const r = p.repositories[req.repository]!;
  if (req.action === "off") {
    if (r.contributor) setFlag(path, [req.repository], false);
    return { version: 1, changed: r.contributor === true, contributor: false, repository: req.repository };
  }
  if (r.contributor) return { version: 1, changed: false, contributor: true, repository: req.repository };
  const blocked = await prReviewTickets(ctx, req.repository);
  if (blocked.length > 0) return { version: 1, changed: false, contributor: false, repository: req.repository, blocked };
  const answer = describeAnswer(await repositoryReady(ctx,
    { repository: r.repo, ...(r.base === null ? {} : { branch: r.base }), ...(req.appId === undefined ? {} : { appId: req.appId }) }, opts.service));
  if (!answer.ready || answer.refusals.length > 0) {
    return { version: 1, changed: false, contributor: false, repository: req.repository, ready: false, refusals: answer.refusals };
  }
  setFlag(path, [req.repository], true, { name: req.repository, repo: r.repo, base: r.base });
  return { version: 1, changed: true, contributor: true, repository: req.repository, ready: true };
}
