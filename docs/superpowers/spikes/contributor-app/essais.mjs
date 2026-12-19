#!/usr/bin/env node
// Essais du mode contributeur (design 2026-12-16, section 5), contre une App
// GitHub de test et un dépôt jetable. Un spike : rien du produit ne l'importe.
//
//   node essais.mjs --app-id <id> --key <fichier.pem> --repo <owner>/<nom>
//                   [--human <login>] [--out <constats.md>] [--skip-big]
//                   [--coauthor-name <nom> --coauthor-email <adresse>]
//   node essais.mjs --app-id … --key … --repo … --cleanup
//
// La clé n'est lue que depuis son fichier ; ni elle ni un jeton ne sont
// affichés, écrits ou passés en argument d'un programme. Le script n'écrit que
// dans ce dépôt, sous des branches `agent/essai-…`, et le fichier de constats
// ne porte ni le nom du dépôt ni un login.
import { createSign, createHash, randomBytes } from "node:crypto";
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";

const args = process.argv.slice(2);
const opt = (name) => { const i = args.indexOf(`--${name}`); return i < 0 ? null : args[i + 1]; };
const flag = (name) => args.includes(`--${name}`);
const appId = opt("app-id"), keyPath = opt("key"), repo = opt("repo"), human = opt("human");
const out = opt("out") ?? "constats.md";
if (!appId || !keyPath || !repo || !/^[^/]+\/[^/]+$/.test(repo)) {
  console.error("Usage: node essais.mjs --app-id <id> --key <fichier.pem> --repo <owner>/<nom> [--human <login>] [--out <fichier>] [--skip-big] [--coauthor-name <nom> --coauthor-email <adresse>] [--cleanup]");
  process.exit(2);
}
const [owner, name] = repo.split("/");
const API = "https://api.github.com";
let requests = 0;

// Ce qui ne doit pas sortir dans les constats.
const hidden = [[repo, "<dépôt>"], [owner, "<propriétaire>"]];
if (human) hidden.push([human, "<humain>"]);
// Le plus long d'abord : un login contenu dans une adresse ne la découpe pas.
const red = (s) => [...hidden].sort((x, y) => y[0].length - x[0].length).reduce((t, [a, b]) => t.split(a).join(b), String(s));

function appJwt() {
  const b64 = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
  const now = Math.floor(Date.now() / 1000);
  const body = `${b64({ alg: "RS256", typ: "JWT" })}.${b64({ iat: now - 60, exp: now + 540, iss: String(appId) })}`;
  return `${body}.${createSign("RSA-SHA256").update(body).sign(readFileSync(keyPath), "base64url")}`;
}

let token = null;
async function api(method, path, body, auth) {
  requests++;
  const res = await fetch(path.startsWith("http") ? path : `${API}${path}`, {
    method,
    headers: {
      Accept: "application/vnd.github+json",
      "X-GitHub-Api-Version": "2022-11-28",
      "User-Agent": "essais-app",
      Authorization: `Bearer ${auth ?? token}`,
      ...(body === undefined ? {} : { "Content-Type": "application/json" }),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let data = null;
  try { data = text === "" ? null : JSON.parse(text); } catch { data = { raw: text.slice(0, 300) }; }
  return { status: res.status, data, ok: res.ok };
}
const R = `/repos/${repo}`;
const msg = (r) => red(r.data?.message ?? r.data?.errors?.[0]?.message ?? JSON.stringify(r.data ?? "").slice(0, 200));
const gql = (query, variables) => api("POST", "/graphql", { query, variables });

// Les constats : un bloc par essai, des lignes « quoi : réponse ».
const sections = [];
let cur = null;
const essai = (title) => { cur = { title, lines: [] }; sections.push(cur); console.log(`\n== ${title}`); };
const note = (what, result) => { const l = `- ${what} : ${red(result)}`; cur.lines.push(l); console.log(l); };
async function attempt(what, fn) {
  try { return await fn(); } catch (e) { note(what, `ERREUR du script : ${e.message}`); return null; }
}
function save() {
  const text = ["# Constats des essais du mode contributeur", "", `Lancés le ${new Date().toISOString().slice(0, 10)}.`, "",
    ...sections.flatMap((s) => [`## ${s.title}`, "", ...s.lines, ""])].join("\n");
  writeFileSync(out, text);
}

// --- La connexion ---------------------------------------------------------
const inst = await api("GET", `${R}/installation`, undefined, appJwt());
if (!inst.ok) { console.error(`L'App n'est pas installée sur ce dépôt, ou la clé ne va pas avec l'identifiant (${inst.status} ${msg(inst)}).`); process.exit(1); }
const tok = await api("POST", `/app/installations/${inst.data.id}/access_tokens`, { repositories: [name] }, appJwt());
if (!tok.ok) { console.error(`Pas de jeton d'installation (${tok.status} ${msg(tok)}).`); process.exit(1); }
token = tok.data.token;
hidden.push([token, "<jeton>"]);
const slug = inst.data.app_slug;
hidden.push([slug, "<app>"]);

if (flag("cleanup")) {
  const refs = await api("GET", `${R}/git/matching-refs/heads/agent/essai-`);
  for (const r of refs.data ?? []) {
    const d = await api("DELETE", `${R}/git/${r.ref}`);
    console.log(`${r.ref} : ${d.status}`);
  }
  console.log("Les pull requests de ces branches sont fermées par GitHub avec elles.");
  process.exit(0);
}

const info = await api("GET", R);
const base = info.data.default_branch;
const head = await api("GET", `${R}/git/ref/heads/${base}`);
if (!head.ok) { console.error(`La branche par défaut est vide : crée le dépôt avec un README (${head.status}).`); process.exit(1); }
const baseSha = head.data.object.sha;
const baseTree = (await api("GET", `${R}/git/commits/${baseSha}`)).data.tree.sha;
const prefix = `agent/essai-${Date.now().toString(36)}`;
const left = [];
const limitsBefore = (await api("GET", "/rate_limit")).data.resources;

// Un commit d'un fichier, posé sur la base, avec ou sans auteur imposé.
async function commitOf(path, content, extra = {}, parent = baseSha, tree = baseTree) {
  const t = await api("POST", `${R}/git/trees`, { base_tree: tree, tree: [{ path, mode: "100644", type: "blob", content }] });
  if (!t.ok) return { res: t };
  const c = await api("POST", `${R}/git/commits`, { message: extra.message ?? `essai: ${path}`, tree: t.data.sha, parents: [parent], ...extra.fields });
  return { res: c, sha: c.data?.sha };
}
async function branch(suffix, sha) {
  const r = await api("POST", `${R}/git/refs`, { ref: `refs/heads/${prefix}-${suffix}`, sha });
  if (r.ok) left.push(`${prefix}-${suffix}`);
  return r;
}
async function describe(sha) {
  const c = await api("GET", `${R}/commits/${sha}`);
  if (!c.ok) return `lecture ${c.status}`;
  const v = c.data.commit.verification;
  return `vérifié=${v.verified} (${v.reason}) ; auteur git « ${c.data.commit.author.name} <${c.data.commit.author.email}> » ; compte auteur=${c.data.author?.login ?? "aucun"} (${c.data.author?.type ?? "-"}) ; committer=${c.data.commit.committer.name}, compte=${c.data.committer?.login ?? "aucun"}`;
}

// --- Essai 3 d'abord : il dit si les essais 2 et 6 peuvent tenter la branche par défaut.
essai("3. Lire les règles de la branche par défaut");
let protectedBase = false;
await attempt("lecture", async () => {
  const b = await api("GET", `${R}/branches/${base}`);
  note("GET branches/<défaut>", `${b.status}, protected=${b.data?.protected}`);
  const p = await api("GET", `${R}/branches/${base}/protection`);
  note("GET branches/<défaut>/protection (protection classique)", `${p.status} ${p.ok ? `approbations=${p.data.required_pull_request_reviews?.required_approving_review_count ?? "aucune"}` : msg(p)}`);
  const rules = await api("GET", `${R}/rules/branches/${base}`);
  const pr = (rules.data ?? []).find?.((x) => x.type === "pull_request");
  note("GET rules/branches/<défaut> (rulesets)", `${rules.status}, types=${rules.ok ? rules.data.map((x) => x.type).join(",") || "aucune" : msg(rules)}${pr ? ` ; approbations exigées=${pr.parameters?.required_approving_review_count}` : ""}`);
  const sets = await api("GET", `${R}/rulesets`);
  note("GET rulesets", `${sets.status}${sets.ok ? `, ${sets.data.length} ruleset(s)` : ` ${msg(sets)}`}`);
  for (const s of sets.ok ? sets.data : []) {
    const one = await api("GET", `${R}/rulesets/${s.id}`);
    note(`GET rulesets/<id> (qui contourne)`, `${one.status} ; enforcement=${one.data?.enforcement} ; bypass_actors=${one.data?.bypass_actors === undefined ? "non lisible" : JSON.stringify(one.data.bypass_actors)} ; current_user_can_bypass=${one.data?.current_user_can_bypass ?? "absent"}`);
  }
  protectedBase = Boolean(pr) || b.data?.protected === true;
  note("conclusion du script", protectedBase ? "une règle est visible : les essais 2 et 6 tentent la branche par défaut" : "AUCUNE règle visible : les tentatives sur la branche par défaut sont sautées");
});
save();

// --- Essai 1 ---------------------------------------------------------------
essai("1. Des commits créés par l'API avec l'App");
// L'identité essayée comme auteur imposé et comme co-auteur : inventée, ou celle
// donnée par --coauthor-name et --coauthor-email (une adresse d'un vrai compte
// montre le rendu réel de GitHub).
const fake = { name: opt("coauthor-name") ?? "Essai Hote", email: opt("coauthor-email") ?? "essai-hote@example.com" };
if (opt("coauthor-email")) hidden.push([fake.email, "<adresse>"], [fake.name, "<nom>"]);
const coauthor = `\n\nCo-authored-by: ${fake.name} <${fake.email}>`;
const made = {};
for (const [key, label, extra] of [
  ["a", "sans auteur ni committer", {}],
  ["b", "auteur imposé", { fields: { author: fake } }],
  ["c", "auteur et committer imposés", { fields: { author: fake, committer: fake } }],
  ["d", "sans auteur, avec une ligne Co-authored-by", { message: `essai: co-auteur${coauthor}` }],
]) {
  await attempt(label, async () => {
    const { res, sha } = await commitOf(`essai-${key}.txt`, `essai ${key}\n`, extra);
    if (!sha) return note(label, `création refusée ${res.status} ${msg(res)}`);
    made[key] = sha;
    const ref = await branch(`1${key}`, sha);
    note(`API git, ${label}`, `${ref.status} ; ${await describe(sha)}`);
  });
}
for (const [key, label, bodyText] of [["e", "GraphQL createCommitOnBranch", null], ["f", "GraphQL createCommitOnBranch avec Co-authored-by", coauthor.trim()]]) {
  await attempt(label, async () => {
    await branch(`1${key}`, baseSha);
    const r = await gql(
      "mutation($i: CreateCommitOnBranchInput!) { createCommitOnBranch(input: $i) { commit { oid } } }",
      { i: { branch: { repositoryNameWithOwner: repo, branchName: `${prefix}-1${key}` }, expectedHeadOid: baseSha,
        message: { headline: `essai: graphql ${key}`, ...(bodyText ? { body: bodyText } : {}) },
        fileChanges: { additions: [{ path: `essai-${key}.txt`, contents: Buffer.from(`essai ${key}\n`).toString("base64") }] } } },
    );
    const oid = r.data?.data?.createCommitOnBranch?.commit?.oid;
    note(label, oid ? await describe(oid) : `refusé ${r.status} ${red(JSON.stringify(r.data?.errors ?? r.data).slice(0, 300))}`);
  });
}
async function blobCommit(suffix, label, entries) {
  await attempt(label, async () => {
    const started = Date.now();
    const tree = [];
    for (const e of entries) {
      if (e.bytes) {
        const b = await api("POST", `${R}/git/blobs`, { content: e.bytes.toString("base64"), encoding: "base64" });
        if (!b.ok) return note(label, `blob refusé ${b.status} ${msg(b)}`);
        tree.push({ path: e.path, mode: "100644", type: "blob", sha: b.data.sha });
      } else tree.push({ path: e.path, mode: "100644", type: "blob", content: e.content });
    }
    const t = await api("POST", `${R}/git/trees`, { base_tree: baseTree, tree });
    if (!t.ok) return note(label, `arbre refusé ${t.status} ${msg(t)}`);
    const c = await api("POST", `${R}/git/commits`, { message: `essai: ${suffix}`, tree: t.data.sha, parents: [baseSha] });
    const ref = c.ok ? await branch(suffix, c.data.sha) : c;
    note(label, `commit ${c.status}, branche ${ref.status}, ${Math.round((Date.now() - started) / 100) / 10} s${c.ok ? ` ; vérifié=${(await api("GET", `${R}/commits/${c.data.sha}`)).data?.commit?.verification?.verified}` : ` ${msg(c)}`}`);
  });
}
await blobCommit("1-binaire", "un binaire de 1 Mo", [{ path: "essai.bin", bytes: randomBytes(1 << 20) }]);
await blobCommit("1-beaucoup", "un commit de 500 fichiers", Array.from({ length: 500 }, (_, i) => ({ path: `beaucoup/f${i}.txt`, content: `fichier ${i}\n` })));
if (!flag("skip-big")) await blobCommit("1-gros", "un fichier de 25 Mo", [{ path: "gros.bin", bytes: randomBytes(25 << 20) }]);
await attempt("Git LFS", async () => {
  const object = randomBytes(4096), oid = createHash("sha256").update(object).digest("hex");
  const basic = `Basic ${Buffer.from(`x-access-token:${token}`).toString("base64")}`;
  requests++;
  const batch = await fetch(`https://github.com/${repo}.git/info/lfs/objects/batch`, {
    method: "POST",
    headers: { Accept: "application/vnd.git-lfs+json", "Content-Type": "application/vnd.git-lfs+json", Authorization: basic },
    body: JSON.stringify({ operation: "upload", transfers: ["basic"], objects: [{ oid, size: object.length }] }),
  });
  const bj = await batch.json().catch(() => ({}));
  const up = bj.objects?.[0]?.actions?.upload;
  let put = "pas d'action d'envoi";
  if (up) { requests++; put = String((await fetch(up.href, { method: "PUT", headers: up.header ?? {}, body: object })).status); }
  note("LFS, l'objet (batch puis envoi) avec le jeton de l'App", `batch ${batch.status}${bj.message ? ` ${bj.message}` : ""}${bj.objects?.[0]?.error ? ` ${bj.objects[0].error.message}` : ""} ; envoi ${put}`);
  await blobCommit("1-lfs", "LFS, le commit du pointeur", [
    { path: ".gitattributes", content: "*.lfsbin filter=lfs diff=lfs merge=lfs -text\n" },
    { path: "essai.lfsbin", content: `version https://git-lfs.github.com/spec/v1\noid sha256:${oid}\nsize ${object.length}\n` },
  ]);
});
save();

// --- Essai 4 ---------------------------------------------------------------
essai("4. Un changement sous .github/workflows/ sans la permission workflows");
await attempt("workflow", async () => {
  const { res, sha } = await commitOf(".github/workflows/essai.yml", "name: essai\non: workflow_dispatch\njobs:\n  rien:\n    runs-on: ubuntu-latest\n    steps:\n      - run: 'true'\n");
  note("créer le commit (objets git)", `${res.status}${res.ok ? "" : ` ${msg(res)}`}`);
  if (sha) { const ref = await branch("4-workflow", sha); note("créer la branche qui le porte", `${ref.status}${ref.ok ? " ACCEPTÉ" : ` ${msg(ref)}`}`); }
});
save();

// --- Essai 2 ---------------------------------------------------------------
essai("2. La fusion et l'approbation par l'App");
let prNumber = null;
await attempt("pull request", async () => {
  const { sha } = await commitOf("essai-pr.txt", "essai pr\n");
  await branch("2-pr", sha);
  const pr = await api("POST", `${R}/pulls`, { title: "essai: une pull request de l'App", head: `${prefix}-2-pr`, base, body: "Essai du mode contributeur. À fermer." });
  note("ouvrir une pull request", `${pr.status}${pr.ok ? ` ; auteur=${pr.data.user.login} (${pr.data.user.type})` : ` ${msg(pr)}`}`);
  if (!pr.ok) return;
  prNumber = pr.data.number;
  const ap = await api("POST", `${R}/pulls/${prNumber}/reviews`, { event: "APPROVE" });
  note("l'App approuve sa propre pull request", `${ap.status}${ap.ok ? " ACCEPTÉ" : ` ${msg(ap)}`}`);
  if (!protectedBase) return note("fusion et poussée directe", "sautées : aucune règle visible sur la branche par défaut");
  const mg = await api("PUT", `${R}/pulls/${prNumber}/merge`, { merge_method: "merge" });
  note("fusionner par l'API", `${mg.status}${mg.ok ? " FUSIONNÉ : la règle n'a pas tenu" : ` ${msg(mg)}`}`);
  const push = await api("PATCH", `${R}/git/refs/heads/${base}`, { sha, force: false });
  note("avancer la branche par défaut directement", `${push.status}${push.ok ? " ACCEPTÉ : la règle n'a pas tenu" : ` ${msg(push)}`}`);
  const { sha: d2 } = await commitOf("essai-brouillon.txt", "brouillon\n");
  await branch("2-brouillon", d2);
  const draft = await api("POST", `${R}/pulls`, { title: "essai: un brouillon", head: `${prefix}-2-brouillon`, base, draft: true });
  note("ouvrir un brouillon", `${draft.status}${draft.ok ? "" : ` ${msg(draft)}`}`);
  if (draft.ok) {
    const ready = await gql("mutation($id: ID!) { markPullRequestReadyForReview(input: {pullRequestId: $id}) { pullRequest { isDraft } } }", { id: draft.data.node_id });
    note("sortir le brouillon (GraphQL)", `${ready.status} ${red(JSON.stringify(ready.data?.errors ?? ready.data?.data).slice(0, 200))}`);
  }
});
save();

// --- Essai 5 ---------------------------------------------------------------
essai("5. Qui a écrit un commentaire, et son droit sur le dépôt");
await attempt("commentaires", async () => {
  if (human) {
    const p = await api("GET", `${R}/collaborators/${human}/permission`);
    note("droit d'un humain (collaborators/<login>/permission)", `${p.status}${p.ok ? ` permission=${p.data.permission}, role=${p.data.role_name}, type=${p.data.user?.type}` : ` ${msg(p)}`}`);
  } else note("droit d'un humain", "sauté : pas de --human");
  const self = await api("GET", `${R}/collaborators/${slug}[bot]/permission`);
  note("droit de l'App elle-même", `${self.status}${self.ok ? ` permission=${self.data.permission}, type=${self.data.user?.type}` : ` ${msg(self)}`}`);
  if (prNumber === null) return;
  const c = await api("POST", `${R}/issues/${prNumber}/comments`, { body: "Essai : un commentaire de l'App." });
  note("l'App commente sa pull request (sans la permission issues)", `${c.status}${c.ok ? "" : ` ${msg(c)}`}`);
  const list = await api("GET", `${R}/issues/${prNumber}/comments`);
  for (const x of list.ok ? list.data : []) note("un commentaire lu", `auteur=${x.user.login}, type=${x.user.type}, author_association=${x.author_association}, par une App=${x.performed_via_github_app ? "oui" : "non"}`);
  const reviews = await api("GET", `${R}/pulls/${prNumber}/reviews`);
  note("lire les revues", `${reviews.status}, ${reviews.ok ? reviews.data.length : msg(reviews)}`);
  const checks = await api("GET", `${R}/commits/${made.a ?? baseSha}/check-runs`);
  const statuses = await api("GET", `${R}/commits/${made.a ?? baseSha}/status`);
  const runs = await api("GET", `${R}/actions/runs?per_page=1`);
  note("lire la CI (check-runs, statuts, runs Actions)", `${checks.status}, ${statuses.status}, ${runs.status}`);
});
save();

// --- Essai 6 ---------------------------------------------------------------
essai("6. Réécrire une branche agent/… déjà publiée");
await attempt("réécriture", async () => {
  if (!made.a || !made.b) return note("réécriture", "sautée : les commits de l'essai 1 manquent");
  const ref = `${R}/git/refs/heads/${prefix}-1a`;
  const soft = await api("PATCH", ref, { sha: made.b, force: false });
  note("déplacer sur un commit frère, sans forcer", `${soft.status}${soft.ok ? " ACCEPTÉ" : ` ${msg(soft)}`}`);
  const hard = await api("PATCH", ref, { sha: made.b, force: true });
  note("déplacer sur un commit frère, en forçant", `${hard.status}${hard.ok ? "" : ` ${msg(hard)}`}`);
  const tip = (await api("GET", `${R}/git/ref/heads/${prefix}-1a`)).data.object.sha;
  const tipTree = (await api("GET", `${R}/git/commits/${tip}`)).data.tree.sha;
  const { sha: next } = await commitOf("essai-suite.txt", "par-dessus\n", {}, tip, tipTree);
  const ff = await api("PATCH", ref, { sha: next, force: false });
  note("ajouter un commit par-dessus la pointe lue (reprendre le travail d'un autre)", `${ff.status} ; ${next ? await describe(next) : ""}`);
  if (!protectedBase) return note("forcer la branche par défaut", "sauté : aucune règle visible");
  const bad = await api("PATCH", `${R}/git/refs/heads/${base}`, { sha: made.b, force: true });
  note("forcer la branche par défaut", `${bad.status}${bad.ok ? " ACCEPTÉ : la règle n'a pas tenu" : ` ${msg(bad)}`}`);
  note("à faire à la main", "pousser un commit sur une branche agent/essai-… avec ton compte, puis relancer : la lecture de la pointe et l'ajout par-dessus sont les mêmes appels");
});
save();

// --- Essai 7 ---------------------------------------------------------------
essai("7. Rafraîchir un clone miroir avec un jeton de l'App");
await attempt("git", async () => {
  // Le jeton passe par l'environnement de git, jamais par ses arguments.
  const env = { ...process.env, GIT_TERMINAL_PROMPT: "0", GIT_CONFIG_COUNT: "1", GIT_CONFIG_KEY_0: "http.extraheader",
    GIT_CONFIG_VALUE_0: `Authorization: Basic ${Buffer.from(`x-access-token:${token}`).toString("base64")}` };
  const dir = mkdtempSync(join(tmpdir(), "essai-miroir-"));
  try {
    const run = (a) => { try { execFileSync("git", a, { env, stdio: "pipe" }); return "ok"; } catch (e) { return `échec : ${String(e.stderr).trim().split("\n").pop()}`; } };
    note("git clone --mirror", run(["clone", "--quiet", "--mirror", `https://github.com/${repo}.git`, dir]));
    note("git fetch --prune dans le miroir", run(["-C", dir, "fetch", "--quiet", "--prune"]));
    note("git push d'une branche (doit marcher : contenu en écriture)", run(["-C", dir, "push", "--quiet", `https://github.com/${repo}.git`, `${baseSha}:refs/heads/${prefix}-7-git`]));
    left.push(`${prefix}-7-git`);
    const pushed = (await api("GET", `${R}/git/ref/heads/${prefix}-7-git`)).ok;
    note("la branche poussée par git existe", pushed ? "oui" : "non");
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
save();

// --- Essai 8 : une lecture, pas un appel ------------------------------------
essai("8. Créer l'App par une description préremplie");
note("non lancé par le script", "le parcours passe par un navigateur ; à lire dans la documentation de GitHub (« registering a GitHub App from a manifest ») et à essayer à la main");

// --- Essai 9 ---------------------------------------------------------------
essai("9. Les limites de l'API");
await attempt("limites", async () => {
  const after = (await api("GET", "/rate_limit")).data.resources;
  note("appels faits par ce script", String(requests));
  note("REST (core)", `limite ${after.core.limit} par heure ; consommé par le script ${limitsBefore.core.remaining - after.core.remaining}`);
  note("GraphQL", `limite ${after.graphql.limit} points par heure ; consommé ${limitsBefore.graphql.remaining - after.graphql.remaining}`);
  note("durée du jeton d'installation", `expire à ${tok.data.expires_at}`);
  note("permissions du jeton", JSON.stringify(tok.data.permissions));
});

essai("Ce que le script a laissé dans le dépôt");
note("branches", left.join(", ") || "aucune");
note("pull requests", prNumber === null ? "aucune" : "une ou deux, ouvertes");
note("pour tout retirer", "relancer avec --cleanup");
save();
console.log(`\nConstats écrits dans ${out}`);
