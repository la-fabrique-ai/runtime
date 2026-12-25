// Les variables d'environnement de la prévisualisation d'un dépôt (T-46.1) : où elles vivent, qui les lit, ce qui
// s'écrit dans la copie du dépôt (rempli par un agent), ce que git ignore, ce qui est remplacé dans une valeur.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fakeContext, type ExecRule } from "../../tests/lib/fake-context.ts";
import { FakeIncus } from "../../tests/lib/fake-incus.ts";
import { home, RULES, useHome } from "../../tests/lib/control-fixture.ts";
import { cmdTeam } from "../src/commands/team/index.ts";
import { repoOriginMirror, repoTeamMirror } from "../src/services/project/project.ts";
import { PREVIEW } from "../src/services/project/provision.ts";
import type { Streamed, Streamer } from "../src/services/project/preview-run.ts";
import { exportedVars, previewEnvPath, readEnvChecks, readPreviewEnv, renderEnvFile, substituteUrls, writePreviewEnv } from "../src/services/project/preview-env.ts";
import { parsePreviewEnv } from "../../shared/src/workstation-api/preview-env.ts";
import { VERBS } from "../../shared/src/workstation-api/verbs.ts";
import { answerLine } from "../src/workstation-api/server.ts";
import { HANDLERS } from "../src/workstation-api/handlers.ts";
import { loadConfig } from "../src/services/config/config.ts";
import { configPath } from "../src/services/config/paths.ts";

useHome();

const TOP = "a".repeat(40), BASE = "b".repeat(40);
const SECRET = "s3cr3t-value-of-a-test";
const LAUNCH = { setup: [{ name: "install", run: "pnpm install" }], services: [{ name: "Api", run: "pnpm dev", url: "http://localhost:4000" }] };
const ENV = {
  files: [{ path: "apps/api/.env", vars: [{ name: "TOKEN", value: SECRET }, { name: "API_URL", value: "${FORGE_PREVIEW_URL_4000}/v1" }] }],
  vars: [{ name: "MODE", value: "test" }, { name: "KEY", value: SECRET }],
};

function setup(env: unknown = ENV) {
  writeFileSync(join(home, "agent-forge", "config.json"), JSON.stringify({ project: { repositories: { web: { repo: "o/web" } }, executors: { count: 1 } } }));
  writeFileSync(join(home, "agent-forge", "launch.json"), JSON.stringify(LAUNCH));
  for (const dir of [repoOriginMirror("web"), repoTeamMirror("web")]) mkdirSync(dir, { recursive: true });
  if (env !== null) writePreviewEnv("web", env as Parameters<typeof writePreviewEnv>[1]);
}
const TICKET = JSON.stringify({
  ticket: { id: "T-24", title: "x", status: "validation", repositories: [{ name: "web", base: "main" }] },
  subtasks: [{ id: "T-24.1", repository: "web", position: 1, status: "done", kind: "implementation", pr: null, text: "a" }],
  comments: [],
});
const rules = (extra: ExecRule[] = []): ExecRule[] => [
  ...extra,
  { match: "forge-team ticket T-24 --json", stdout: TICKET },
  { match: "rev-parse --verify --quiet refs/heads/agent/T-24.1", stdout: `${TOP}\n` },
  { match: "symbolic-ref --short HEAD", stdout: "main\n" },
  { match: "rev-parse --verify --quiet refs/heads/main", stdout: `${BASE}\n` },
  { match: "/proc/meminfo", stdout: "MemTotal: 16000000 kB\nMemAvailable: 8000000 kB\n" },
  ...RULES,
];
function host(): FakeIncus {
  const fake = FakeIncus.withRuntime({ proxy: true });
  fake.addInstance("agent-forge", "agent-control", { status: "Running", config: { "user.forge.role": "control" } });
  fake.addInstance("agent-forge", "agent-executor-1", { status: "Running", config: { "user.forge.role": "executor" } });
  return fake;
}
function streamer() {
  const calls: string[][] = [], inputs: (string | undefined)[] = [];
  const stream: Streamer = (argv, input) => {
    calls.push(argv); inputs.push(input);
    const s: Streamed = { lines: (async function* () { /* rien */ })(), done: Promise.resolve(0), kill: () => {} };
    return s;
  };
  return { stream, calls, inputs };
}
const run = async (ctx: ReturnType<typeof fakeContext>, s: ReturnType<typeof streamer>) =>
  cmdTeam(ctx, ["preview", "run", "T-24"], { ports: "4000=49000", run: { stream: s.stream, onSignal: () => () => {}, record: async () => 0 } });

// Raison 1 : un emplacement vient de l'humain mais s'écrit dans un clone qu'un agent a rempli ; le protocole refuse
// d'abord ce qui sort, vise .git ou n'est pas un chemin ; les liens, que seul le clone montre, le sont dans le container
// (containers/common/tests/test-forge-preview-env.sh).
test("a file location that leaves the repository, aims at .git or is not a relative path is refused, with no value in the message", () => {
  for (const path of ["../x/.env", "a/../../x", "/etc/passwd", ".git/config", ".GIT/hooks/x", "apps/.git", "a//.env", "./.env", "a/./.env", "", "a\n/.env", "a b/.env", "~/.env"]) {
    const r = parsePreviewEnv({ files: [{ path, vars: [{ name: "A", value: SECRET }] }], vars: [] });
    assert.ok("error" in r, JSON.stringify(path));
    assert.ok(!JSON.stringify(r).includes(SECRET));
  }
  for (const path of [".env", "apps/api/.env", "apps/front/.env.local", "packages/.github-x/.env"]) {
    assert.ok("env" in parsePreviewEnv({ files: [{ path, vars: [] }], vars: [] }), path);
  }
});

test("a variable of forge's own, a bad name, a multi-line value and a duplicate are refused", () => {
  for (const vars of [[{ name: "FORGE_PREVIEW_URL_3000", value: "x" }], [{ name: "CLAUDE_CODE_OAUTH_TOKEN", value: "x" }], [{ name: "1A", value: "x" }],
    [{ name: "A", value: "x\ny" }], [{ name: "A", value: "x" }, { name: "A", value: "y" }]]) {
    assert.ok("error" in parsePreviewEnv({ files: [], vars }), JSON.stringify(vars));
  }
});

// Raison 1 : seule `${FORGE_PREVIEW_URL_<port>}` d'un port que la liste relaie est remplacée ; le reste est du texte.
test("only ${FORGE_PREVIEW_URL_<port>} of a forwarded port is replaced; everything else stays text", () => {
  const urls = { FORGE_PREVIEW_URL_4000: "http://127.0.0.1:49000" };
  assert.equal(substituteUrls("${FORGE_PREVIEW_URL_4000}/v1", urls), "http://127.0.0.1:49000/v1");
  for (const text of ["$(touch /tmp/x)", "`id`", "$HOME", "${HOME}", "${FORGE_PREVIEW_URL_5000}", "$FORGE_PREVIEW_URL_4000", "${FORGE_PREVIEW_URL_4000", "${FORGE_PREVIEW_URL_4000:-x}"]) {
    assert.equal(substituteUrls(text, urls), text, text);
  }
  // Un passage : ce qui remplace n'est pas relu.
  assert.equal(substituteUrls("${FORGE_PREVIEW_URL_4000}", { FORGE_PREVIEW_URL_4000: "${FORGE_PREVIEW_URL_4000}" }), "${FORGE_PREVIEW_URL_4000}");
  assert.equal(renderEnvFile([{ name: "A", value: "$(id) ${FORGE_PREVIEW_URL_4000}" }], urls), "A=$(id) http://127.0.0.1:49000\n");
  assert.deepEqual(exportedVars(ENV, urls), { MODE: "test", KEY: SECRET });
});

// Raison 3 : le fichier est posé avant les étapes, par le geste du container (aiuser, stdin), l'emplacement non ignoré
// est dit à chaque lancement sans rien refuser, et le terminal ne porte aucune valeur.
test("the files are written before the steps, by the container's writer on stdin; a location git does not ignore warns and does not refuse", async () => {
  setup();
  const ctx = fakeContext({ incus: host(), rules: rules([{ match: "check-ignore", code: 1 }]) });
  const s = streamer();
  assert.equal(await run(ctx, s), 0);
  const calls = ctx.calls.map((c) => c.join(" "));
  const wrote = calls.findIndex((c) => c.includes("-- /usr/local/bin/forge-preview-env /home/aiuser/preview apps/api/.env"));
  assert.ok(wrote > calls.findIndex((c) => c.includes(`checkout --detach ${TOP}`)), calls.join("\n"));
  assert.ok(calls[wrote]!.includes("--user 1001"));
  assert.ok(!calls.some((c) => c.includes(SECRET)), "no value in an argument");
  assert.equal(ctx.execOptions[wrote]!.input, `TOKEN=${SECRET}\nAPI_URL=http://127.0.0.1:49000/v1\n`);
  assert.ok(calls.some((c) => c.includes("check-ignore") && c.includes("core.excludesFile=/dev/null") && c.endsWith("-- apps/api/.env")));
  assert.deepEqual(s.calls.map((a) => a.at(-1)), ["pnpm install", "pnpm dev"]);
  // Rule 3, on the arguments really built: a variable without a file reaches every step and service on stdin, never in an argument.
  const decoded = (input: string | undefined) => Object.fromEntries((input ?? "").split("\n").filter(Boolean).map((l) => [l.split(" ")[0], Buffer.from(l.split(" ")[1]!, "base64").toString()]));
  assert.equal(s.inputs.length, 2);
  for (const input of s.inputs) assert.deepEqual(decoded(input), { MODE: "test", KEY: SECRET, FORGE_PREVIEW_URL_4000: "http://127.0.0.1:49000" });
  assert.ok(s.calls.every((a) => a.includes("--env-stdin") && !a.some((x) => x.includes(SECRET) || x.includes("MODE=") || x.includes("http://127.0.0.1:49000"))), "no value in an argument of a step or service");
  const said = [...ctx.out_lines, ...ctx.err_lines].join("\n");
  assert.match(said, /warning: apps\/api\/\.env is not ignored by git/);
  assert.match(said, /\/apps\/api\/\.env/);
  assert.ok(!said.includes(SECRET) && !said.includes("MODE="), "no value in the terminal");
  assert.deepEqual(readEnvChecks().web, { commit: TOP, ignored: { "apps/api/.env": false } });
});

test("an ignored location is not a warning, and one the repository already holds is said to be replaced", async () => {
  setup();
  const ctx = fakeContext({ incus: host(), rules: rules([{ match: "forge-preview-env /home/aiuser/preview", stdout: "replaced\n" }]) });
  assert.equal(await run(ctx, streamer()), 0);
  const said = [...ctx.out_lines, ...ctx.err_lines].join("\n");
  assert.doesNotMatch(said, /not ignored/);
  assert.match(said, /apps\/api\/\.env: the repository has a file here; the one from the settings replaces it/);
  assert.deepEqual(readEnvChecks().web!.ignored, { "apps/api/.env": true });
});

// Raison 1 : un refus du container (lien, .git) arrête le lancement : ni étape ni service, et aucune valeur dite.
test("a location the container refuses stops the run before any step, without the value", async () => {
  setup();
  const ctx = fakeContext({ incus: host(), rules: rules([{ match: "forge-preview-env /home/aiuser/preview", code: 1, stderr: "forge-preview-env: emplacement refusé: un lien symbolique dans le chemin\n" }]) });
  const s = streamer();
  await assert.rejects(run(ctx, s), (e: Error) => /apps\/api\/\.env cannot be written/.test(e.message) && /Nothing run/.test(e.message) && !e.message.includes(SECRET));
  assert.deepEqual(s.calls, []);
});

test("a repository without variables runs as before: no writer, no check", async () => {
  setup(null);
  const ctx = fakeContext({ incus: host(), rules: rules() });
  const s = streamer();
  assert.equal(await run(ctx, s), 0);
  assert.ok(!ctx.calls.some((c) => c.join(" ").includes("forge-preview-env /home") || c.join(" ").includes("check-ignore")));
  assert.equal(s.calls.length, 2);
});

// Raison 1 : où vivent les valeurs et qui les lit : un fichier de l'hôte en 600, rendu par le seul protocole de l'écran
// de l'humain ; ni le canal des exécuteurs (container-api) ni le contrôle n'ont un verbe qui les rende.
test("the values live in a 600 file of the host's config folder, outside what a container is given", () => {
  setup();
  assert.equal(statSync(previewEnvPath()).mode & 0o777, 0o600);
  assert.equal(previewEnvPath(), join(home, "agent-forge", "preview-env.json"));
  assert.deepEqual(readPreviewEnv("web"), ENV);
  assert.equal(readPreviewEnv("api"), null);
  // Un fichier qui n'est pas valide est une erreur, jamais « aucune variable », et ne cite pas la valeur.
  writeFileSync(previewEnvPath(), JSON.stringify({ web: { files: [{ path: "../x", vars: [{ name: "A", value: SECRET }] }], vars: [] } }));
  assert.throws(() => readPreviewEnv("web"), (e: Error) => !e.message.includes(SECRET));
});

test("no executor verb and no control channel verb reads or writes the variables", () => {
  const scan = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? (e.name === "node_modules" ? [] : scan(join(dir, e.name))) : e.name.endsWith(".ts") ? [join(dir, e.name)] : []);
  const hits = ["../src/container-api", "../../containers/control/src"].flatMap((d) => scan(new URL(d, import.meta.url).pathname))
    .filter((f) => /preview-env|previewEnv/.test(readFileSync(f, "utf8")));
  assert.deepEqual(hits, []);
});

const rpc = async (req: object) => JSON.parse(await answerLine(fakeContext({ incus: host(), rules: rules() }), JSON.stringify(req),
  { handlers: HANDLERS, project: () => loadConfig(configPath()).project, commit: () => null }));

test("preview-env.write then preview-env.read: kept per repository, null removes, an unknown repository is not-found, a bad path is usage", async () => {
  setup(null);
  assert.deepEqual((await rpc({ v: 1, verb: "preview-env.read", params: { repository: "web" } })).data, { repository: "web", env: null, ignored: {} });
  assert.deepEqual((await rpc({ v: 1, verb: "preview-env.write", params: { repository: "web", env: ENV } })).data, { repository: "web", env: ENV, ignored: {} });
  assert.deepEqual((await rpc({ v: 1, verb: "preview-env.read", params: { repository: "web" } })).data.env, ENV);
  assert.equal((await rpc({ v: 1, verb: "preview-env.read", params: { repository: "elsewhere" } })).error?.code, "not-found");
  assert.equal((await rpc({ v: 1, verb: "preview-env.write", params: { repository: "elsewhere", env: ENV } })).error?.code, "not-found");
  assert.equal((await rpc({ v: 1, verb: "preview-env.write", params: { repository: "web", env: { files: [{ path: "../x", vars: [] }], vars: [] } } })).error?.code, "usage");
  assert.deepEqual(readPreviewEnv("web"), ENV);
  assert.deepEqual((await rpc({ v: 1, verb: "preview-env.write", params: { repository: "web", env: null } })).data.env, null);
  assert.equal(readPreviewEnv("web"), null);
});

// Raison 3 : le constat de git suit l'emplacement : un emplacement retiré ou une liste effacée n'en laissent pas.
test("a verdict of git is shown only for the locations the repository has now", async () => {
  setup();
  writeFileSync(join(home, "agent-forge", "preview-env-checks.json"), JSON.stringify({ web: { commit: TOP, ignored: { "apps/api/.env": false, "old/.env": true } } }));
  assert.deepEqual((await rpc({ v: 1, verb: "preview-env.read", params: { repository: "web" } })).data.ignored, { "apps/api/.env": false });
  const moved = { files: [{ path: "apps/front/.env", vars: [] }], vars: [] };
  assert.deepEqual((await rpc({ v: 1, verb: "preview-env.write", params: { repository: "web", env: moved } })).data.ignored, {});
  assert.deepEqual(readEnvChecks(), {});
});

test("the verbs are in the table with a strict repository", () => {
  assert.equal(VERBS["preview-env.read"].params.safeParse({ repository: "../x" }).success, false);
  assert.equal(VERBS["preview-env.write"].params.safeParse({ repository: "web", env: null, extra: 1 }).success, false);
});

// T-66.2, raison 4 (un geste irréversible) : retirer les valeurs d'un dépôt qui n'est plus dans le projet. Le verbe nomme
// d'abord ce qui part (des comptes), ne retire que cela, et ne touche ni un dépôt déclaré ni un autre dépôt retiré.
test("preview-env.forget removes only a repository the project no longer declares; orphans name them with counts", async () => {
  setup();
  writePreviewEnv("gone", ENV);
  writePreviewEnv("other-gone", { files: [], vars: [{ name: "A", value: "1" }] });
  writeFileSync(join(home, "agent-forge", "preview-env-checks.json"), JSON.stringify({ gone: { commit: TOP, ignored: { "apps/api/.env": true } } }));
  const orphans = (await rpc({ v: 1, verb: "preview-env.orphans", params: {} })).data.orphans;
  assert.deepEqual(orphans, [{ repository: "gone", files: 1, vars: 4 }, { repository: "other-gone", files: 0, vars: 1 }]);
  assert.equal(JSON.stringify(orphans).includes(SECRET), false);
  // Un dépôt du projet : refusé, ses valeurs restent.
  assert.equal((await rpc({ v: 1, verb: "preview-env.forget", params: { repository: "web" } })).error?.code, "refused");
  assert.deepEqual(readPreviewEnv("web"), ENV);
  // Un dépôt sans valeurs gardées : not-found.
  assert.equal((await rpc({ v: 1, verb: "preview-env.forget", params: { repository: "never" } })).error?.code, "not-found");
  const done = await rpc({ v: 1, verb: "preview-env.forget", params: { repository: "gone" } });
  assert.deepEqual(done.data, { repository: "gone", files: 1, vars: 4 });
  assert.equal(readPreviewEnv("gone"), null);
  assert.deepEqual(readEnvChecks(), {});
  assert.deepEqual(readPreviewEnv("web"), ENV);
  assert.deepEqual(readPreviewEnv("other-gone"), { files: [], vars: [{ name: "A", value: "1" }] });
});

// Raison 3 (T-66.2) : le fichier garde les entrées des autres dépôts quand l'une est mal formée ; seule la sienne refuse.
test("a malformed variables entry refuses its own repository only", () => {
  setup();
  const path = previewEnvPath();
  const all = JSON.parse(readFileSync(path, "utf8"));
  writeFileSync(path, JSON.stringify({ ...all, broken: { files: "x", vars: 1 } }));
  assert.throws(() => readPreviewEnv("broken"), /broken/);
  assert.deepEqual(readPreviewEnv("web"), ENV);
  writePreviewEnv("web", { files: [], vars: [] });
  assert.deepEqual(JSON.parse(readFileSync(path, "utf8")).broken, { files: "x", vars: 1 });
});
