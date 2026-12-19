// « Ce dépôt est-il prêt pour le mode contributeur ? » (design 4.3 et 4.1) : ce que le service du
// conteneur relais répond, et la lecture de GitHub qui le fonde. Ce fichier tourne DANS le conteneur
// relais (poussé avec `app-link.ts` et `relay-ready-main.ts`) et sur l'hôte (qui valide la réponse,
// la décrit et la teste avec un faux GitHub) : il n'importe que `node:*` et son voisin.
//
// Ce qui est vrai de ce fichier, et que ses tests tiennent :
//  - le jeton de l'App (le JWT, puis le jeton d'installation) ne vit que dans la mémoire de l'appel :
//    la réponse n'en porte rien, ni aucune erreur ;
//  - la réponse est une liste de codes fermée, avec des détails de forme fermée (un nom de permission, un
//    nombre) : jamais un texte de GitHub, jamais un nom d'App ou de compte. L'hôte écrit lui-même la
//    cause et le remède à partir du code ;
//  - il ne fait que LIRE GitHub (GET), plus la création du jeton d'installation : aucune écriture.
import { createSign } from "node:crypto";
import { APP_PERMISSIONS } from "./app-link.ts";

export const GITHUB_API = "https://api.github.com";

// Metadata est en lecture seule d'office, sur toute App : elle fait partie de la liste fermée (design 4.1).
export const EXPECTED_PERMISSIONS: Readonly<Record<string, "read" | "write">> = { ...APP_PERMISSIONS, metadata: "read" };

export const REFUSAL_CODES = [
  "no-key", "key-unusable", "no-app-id", "app-rejected", "not-installed", "permissions-extra", "permissions-missing",
  "repository-unreadable", "rules-unreadable", "no-ruleset", "classic-protection", "approvals-insufficient",
  "can-bypass", "bypass-unknown", "github-unreachable",
] as const;
export type RefusalCode = (typeof REFUSAL_CODES)[number];
export type Refusal = { code: RefusalCode; detail?: string[] };
export type ReadyAnswer = { version: 1; ready: boolean; repository: string; branch: string | null; refusals: Refusal[] };

// Ce que l'hôte demande : le dépôt (propriétaire/nom), éventuellement la branche où le travail finira
// (la branche par défaut sinon), éventuellement l'identifiant de l'App (retenu ensuite par le relais).
export type ReadyRequest = { repository: string; branch?: string; appId?: string };

const REPOSITORY = /^[A-Za-z0-9][A-Za-z0-9-]{0,38}\/[A-Za-z0-9._-]{1,100}$/;
const BRANCH = /^[A-Za-z0-9._\/-]{1,200}$/;
const APP_ID = /^[0-9]{1,20}$/;
// Un détail : un nom de permission avec son niveau (`contents:write`) ou un nombre.
const DETAIL = /^[a-z_]{1,40}(:[a-z]{1,10})?$|^[0-9]{1,6}$/;

export class RequestError extends Error {}

export const isApp = (v: string): boolean => APP_ID.test(v);

export function validBranch(b: string): boolean {
  return BRANCH.test(b) && !b.split("/").some((s) => s === "" || s === "." || s === "..") && !b.endsWith(".lock");
}

export function parseRequest(raw: string): ReadyRequest {
  let v: unknown;
  try { v = JSON.parse(raw); } catch { throw new RequestError("the request is not JSON"); }
  if (typeof v !== "object" || v === null || Array.isArray(v)) throw new RequestError("the request is not an object");
  const o = v as Record<string, unknown>;
  for (const k of Object.keys(o)) if (!["repository", "branch", "appId"].includes(k)) throw new RequestError(`unknown field ${k}`);
  // `.` et `..` ne sont pas des noms : encodés, ils changeraient le chemin de l'API.
  if (typeof o.repository !== "string" || !REPOSITORY.test(o.repository) || o.repository.split("/")[1].replace(/\./g, "") === "") {
    throw new RequestError("repository must be <owner>/<name>");
  }
  const out: ReadyRequest = { repository: o.repository };
  if (o.branch !== undefined) {
    if (typeof o.branch !== "string" || !validBranch(o.branch)) throw new RequestError("not a branch name");
    // La règle vérifiée est celle du bas de la chaîne : jamais une branche de l'équipe (design 4.3).
    if (o.branch.startsWith("agent/")) throw new RequestError("the branch where the work ends is never an agent/ branch");
    out.branch = o.branch;
  }
  if (o.appId !== undefined) {
    if (typeof o.appId !== "string" || !APP_ID.test(o.appId)) throw new RequestError("the App's id is a number");
    out.appId = o.appId;
  }
  return out;
}

// --- GitHub ---------------------------------------------------------------------------------

export type GithubResponse = { status: number; data: unknown };
export type Auth = { kind: "app" } | { kind: "token"; token: string };
export type Github = (auth: Auth, method: "GET" | "POST", path: string, body?: unknown) => Promise<GithubResponse>;

// Le JWT de l'App (RS256, dix minutes au plus), signé avec `node:crypto` : aucune dépendance de plus.
export function appJwt(appId: string, pem: string, now: number = Math.floor(Date.now() / 1000)): string {
  const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString("base64url");
  const body = `${b64({ alg: "RS256", typ: "JWT" })}.${b64({ iat: now - 60, exp: now + 540, iss: appId })}`;
  return `${body}.${createSign("RSA-SHA256").update(body).sign(pem, "base64url")}`;
}

// Le client de GitHub : la clé n'est lue que par `appJwt`. Une erreur du réseau ou de la signature ne
// remonte jamais avec son texte (qui pourrait citer ce qu'elle lisait) : un code, rien d'autre.
export class GithubUnreachable extends Error {}
export class KeyUnusable extends Error {}

export function makeGithub(opts: { appId: string; pem: string; fetchFn?: typeof fetch; base?: string; timeoutMs?: number }): Github {
  const fetchFn = opts.fetchFn ?? fetch;
  const base = opts.base ?? GITHUB_API;
  return async (auth, method, path, body) => {
    let bearer: string;
    if (auth.kind === "app") {
      try { bearer = appJwt(opts.appId, opts.pem); } catch { throw new KeyUnusable("the key cannot sign"); }
    } else bearer = auth.token;
    try {
      const res = await fetchFn(`${base}${path}`, {
        method,
        redirect: "error",
        signal: AbortSignal.timeout(opts.timeoutMs ?? 20_000),
        headers: {
          Accept: "application/vnd.github+json",
          "X-GitHub-Api-Version": "2022-11-28",
          "User-Agent": "forge-relay",
          Authorization: `Bearer ${bearer}`,
          ...(body === undefined ? {} : { "Content-Type": "application/json" }),
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
      const text = await res.text();
      let data: unknown = null;
      try { data = text === "" ? null : JSON.parse(text); } catch { data = null; }
      return { status: res.status, data };
    } catch {
      throw new GithubUnreachable("github is unreachable");
    }
  };
}

const obj = (v: unknown): Record<string, unknown> => (typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const seg = encodeURIComponent;
const ok = (r: GithubResponse) => r.status >= 200 && r.status < 300;
const level = (v: unknown): number => (v === "admin" ? 3 : v === "write" ? 2 : v === "read" ? 1 : 0);
const permission = (name: string) => /^[a-z_]{1,40}$/.test(name);

// La liste fermée contre les permissions de l'installation : une de plus, ou un niveau de plus, est
// « extra » ; une de moins, ou un niveau de moins, est « missing » (le détail donne le niveau lu, ou exigé).
export function comparePermissions(actual: unknown): { extra: string[]; missing: string[] } {
  const have = obj(actual);
  const extra: string[] = [];
  const missing: string[] = [];
  for (const [name, lvl] of Object.entries(have)) {
    if (!permission(name) || typeof lvl !== "string" || !/^[a-z]{1,10}$/.test(lvl)) continue;
    const want = EXPECTED_PERMISSIONS[name];
    if (want === undefined || level(lvl) > level(want)) extra.push(`${name}:${lvl}`);
  }
  for (const [name, want] of Object.entries(EXPECTED_PERMISSIONS)) {
    if (level(have[name]) < level(want)) missing.push(`${name}:${want}`);
  }
  return { extra: extra.sort(), missing: missing.sort() };
}

// Les règles de la branche d'arrivée : au moins une pull request avec une approbation, qu'une règle
// exige et que l'App ne contourne pas. Seuls les rulesets se lisent (design 5.1, point 3).
async function checkRules(gh: Github, token: string, repo: string, branch: string, refusals: Refusal[]): Promise<void> {
  const auth: Auth = { kind: "token", token };
  const [owner, name] = repo.split("/");
  const R = `/repos/${seg(owner)}/${seg(name)}`;
  const rules = await gh(auth, "GET", `${R}/rules/branches/${branch.split("/").map(seg).join("/")}`);
  if (!ok(rules) || !Array.isArray(rules.data)) { refusals.push({ code: "rules-unreadable" }); return; }
  const pullRequests = rules.data.map(obj).filter((r) => r.type === "pull_request");
  if (pullRequests.length === 0) {
    // Une branche « protégée » sans règle de pull request lisible : une protection classique, que l'App ne lit pas.
    const b = await gh(auth, "GET", `${R}/branches/${branch.split("/").map(seg).join("/")}`);
    refusals.push({ code: ok(b) && obj(b.data).protected === true ? "classic-protection" : "no-ruleset" });
    return;
  }
  const approvals = (r: Record<string, unknown>) => {
    const n = obj(r.parameters).required_approving_review_count;
    return typeof n === "number" && Number.isFinite(n) ? n : 0;
  };
  const enough = pullRequests.filter((r) => approvals(r) >= 1);
  if (enough.length === 0) {
    refusals.push({ code: "approvals-insufficient", detail: [String(Math.min(999999, Math.max(...pullRequests.map(approvals))))] });
    return;
  }
  // Un seul ruleset qui exige l'approbation et que l'App ne contourne jamais suffit ; sinon, la cause dit
  // si l'App contourne (current_user_can_bypass) ou si GitHub ne le dit pas.
  const ids = [...new Set(enough.map((r) => r.ruleset_id).filter((id): id is number => typeof id === "number" && Number.isInteger(id) && id > 0))];
  let bypassable = false;
  for (const id of ids) {
    const one = await gh(auth, "GET", `${R}/rulesets/${id}`);
    const can = ok(one) ? obj(one.data).current_user_can_bypass : undefined;
    if (can === "never") return;
    if (typeof can === "string") bypassable = true;
  }
  refusals.push({ code: bypassable ? "can-bypass" : "bypass-unknown" });
}

// Toutes les causes indépendantes sont dites ensemble : l'humain corrige en une fois.
export async function checkReady(gh: Github, req: ReadyRequest, appId: string | null): Promise<ReadyAnswer> {
  const answer = (refusals: Refusal[], branch: string | null): ReadyAnswer => ({ version: 1, ready: refusals.length === 0, repository: req.repository, branch, refusals });
  if (appId === null) return answer([{ code: "no-app-id" }], req.branch ?? null);
  const refusals: Refusal[] = [];
  const [owner, name] = req.repository.split("/");
  const R = `/repos/${seg(owner)}/${seg(name)}`;
  try {
    const inst = await gh({ kind: "app" }, "GET", `${R}/installation`);
    if (inst.status === 401) return answer([{ code: "app-rejected" }], req.branch ?? null);
    if (inst.status === 404) return answer([{ code: "not-installed" }], req.branch ?? null);
    const id = obj(inst.data).id;
    if (!ok(inst) || typeof id !== "number" || !Number.isInteger(id)) return answer([{ code: "github-unreachable" }], req.branch ?? null);
    const tok = await gh({ kind: "app" }, "POST", `/app/installations/${id}/access_tokens`, { repositories: [name] });
    const token = obj(tok.data).token;
    if (!ok(tok) || typeof token !== "string" || token === "") return answer([{ code: "github-unreachable" }], req.branch ?? null);
    const { extra, missing } = comparePermissions(obj(tok.data).permissions);
    if (extra.length > 0) refusals.push({ code: "permissions-extra", detail: extra });
    if (missing.length > 0) refusals.push({ code: "permissions-missing", detail: missing });
    let branch = req.branch;
    if (branch === undefined) {
      const repo = await gh({ kind: "token", token }, "GET", R);
      const def = obj(repo.data).default_branch;
      if (!ok(repo) || typeof def !== "string" || !validBranch(def)) {
        refusals.push({ code: "repository-unreadable" });
        return answer(refusals, null);
      }
      branch = def;
    }
    await checkRules(gh, token, req.repository, branch, refusals);
    return answer(refusals, branch);
  } catch (e) {
    if (e instanceof KeyUnusable) return answer([{ code: "key-unusable" }], req.branch ?? null);
    // Rien du texte d'une erreur n'est repris.
    return answer([...refusals, { code: "github-unreachable" }], req.branch ?? null);
  }
}

// --- Côté hôte : lire la réponse du service sans lui faire confiance ----------------------------

// Le service tourne dans un conteneur : sa réponse est du texte venu d'ailleurs. Seule une réponse de la
// forme fermée passe ; le reste est un refus qui ne reprend rien de ce qui a été lu.
export function parseAnswer(raw: string): ReadyAnswer {
  const bad = () => new RequestError("the relay container answered something that is not a readiness answer");
  let v: unknown;
  try { v = JSON.parse(raw); } catch { throw bad(); }
  const o = obj(v);
  if (o.version !== 1 || typeof o.ready !== "boolean" || typeof o.repository !== "string" || !REPOSITORY.test(o.repository)) throw bad();
  if (o.branch !== null && (typeof o.branch !== "string" || !validBranch(o.branch))) throw bad();
  if (!Array.isArray(o.refusals) || o.refusals.length > 16) throw bad();
  const refusals: Refusal[] = o.refusals.map((r) => {
    const x = obj(r);
    if (typeof x.code !== "string" || !(REFUSAL_CODES as readonly string[]).includes(x.code)) throw bad();
    const out: Refusal = { code: x.code as RefusalCode };
    if (x.detail !== undefined) {
      if (!Array.isArray(x.detail) || x.detail.length > 16 || !x.detail.every((d) => typeof d === "string" && DETAIL.test(d))) throw bad();
      out.detail = x.detail as string[];
    }
    return out;
  });
  if (o.ready !== (refusals.length === 0)) throw bad();
  return { version: 1, ready: o.ready, repository: o.repository, branch: o.branch as string | null, refusals };
}

// La cause et le remède de chaque refus, écrits ici, jamais lus de GitHub ni du conteneur.
export function describeRefusal(r: Refusal, ctx: { repository: string; branch: string | null }): { cause: string; remedy: string } {
  const list = (r.detail ?? []).join(", ");
  const branch = ctx.branch ?? "the branch where the work ends";
  switch (r.code) {
    case "no-key":
      return { cause: "the relay container holds no App key", remedy: "send it: forge project app-key <the .pem file>" };
    case "key-unusable":
      return { cause: "the key held by the relay container cannot sign", remedy: "generate a new private key on the App's page and send it: forge project app-key <the .pem file>" };
    case "no-app-id":
      return { cause: "the host does not know the App's id", remedy: "give it once: forge project app-check <owner>/<name> --app-id <the number on the App's page>" };
    case "app-rejected":
      return { cause: "GitHub rejects the App's key or id", remedy: "check the App id on the App's page (--app-id), and that the key is one generated for that App: forge project app-key <the .pem file>" };
    case "not-installed":
      return { cause: `the App is not installed on ${ctx.repository}`, remedy: "install it on this repository (the App's page, Install App, then pick the repository)" };
    case "permissions-extra":
      return { cause: `the App's installation has permissions beyond the closed list: ${list}`, remedy: "remove them in the App's permissions (contents and pull requests write; checks, statuses, actions read; no administration, no workflows), then accept the change on the installation" };
    case "permissions-missing":
      return { cause: `the App's installation lacks permissions of the closed list: ${list}`, remedy: "add them in the App's permissions, then accept the change on the installation (GitHub asks the organisation to approve a change)" };
    case "repository-unreadable":
      return { cause: `GitHub does not let the App read ${ctx.repository}`, remedy: "check that the App is installed on this repository with the closed list of permissions" };
    case "rules-unreadable":
      return { cause: `GitHub did not give the rules of ${branch}`, remedy: "run the check again; if it persists, check the App's permissions (metadata read) and the repository's name" };
    case "no-ruleset":
      return { cause: `no ruleset requires a pull request on ${branch}`, remedy: "create a ruleset on that branch that requires a pull request with at least one approval, with no bypass for the App" };
    case "classic-protection":
      return { cause: `${branch} has a classic branch protection, which the App cannot read`, remedy: "create a ruleset (Settings, Rules) that requires a pull request with at least one approval, with no bypass for the App; a classic protection is not enough" };
    case "approvals-insufficient":
      return { cause: `the ruleset on ${branch} requires a pull request but fewer than one approval (${list})`, remedy: "set 'Required approvals' to 1 or more in that ruleset" };
    case "can-bypass":
      return { cause: `the App can bypass the ruleset on ${branch}`, remedy: "remove the App from the ruleset's bypass list (and any role it holds there): the App must never bypass" };
    case "bypass-unknown":
      return { cause: `GitHub does not say whether the App can bypass the ruleset on ${branch}`, remedy: "use a ruleset of this repository (not an organisation's, which the App cannot read), with an empty bypass list" };
    case "github-unreachable":
      return { cause: "the relay container could not get a usable answer from GitHub", remedy: "run the check again; if it persists, check the host's network and `forge team status`" };
  }
}
