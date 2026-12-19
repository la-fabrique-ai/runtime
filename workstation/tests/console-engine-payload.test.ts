// The console's engine never gets its payload on a command line (the process list of the human's machine shows it,
// and a preview's values travel in some of them): rule 1 (a boundary: what a process of the machine must not read),
// on the arguments really built (rule 3's way of checking), and on the real one-shot program.
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

const STAND_IN = "export class View {}; const H = (globalThis.__herdr ??= {});"
  + " const none = (name) => (...args) => { if (H[name]) return H[name](...args); throw new Error('not in Herdr App'); };"
  + " export const div = none('div'), svg = none('svg'), v_flex = none('v_flex'), h_flex = none('h_flex'), exec = none('exec'), notify = none('notify'), props = none('props'), run = none('run'), terminals = none('terminals'), pickFolder = none('pickFolder'), layout = none('layout'), nextCommand = none('nextCommand'), setShared = none('setShared'), shared = none('shared'), hc = none('hc'), home = none('home'), openOverlay = none('openOverlay'), closeOverlay = none('closeOverlay'), appHome = none('appHome'), readTextFile = none('readTextFile'), writeTextFile = none('writeTextFile'), settings = none('settings'), window = none('window'), checking = () => true;"
  + " export const TextView = { markdown: (...args) => none('markdown')(...args) }, Input = { new: (...args) => none('input')(...args) }, InputState = {}, Textarea = { new: (...args) => none('input')(...args) }, TextareaState = {}, ScrollHandle = {}, Scrollbar = { horizontal: (...args) => none('div')(...args) }, Popover = { new: (...args) => none('popover')(...args) };";
registerHooks({
  resolve(specifier, context, next) {
    if (["gpui-kit", "gpui-base", "herdr"].includes(specifier)) return { url: `data:text/javascript,${encodeURIComponent(STAND_IN)}`, shortCircuit: true };
    return next(specifier, context);
  },
});
const lib = await import(new URL("../console/screen/main.ts", import.meta.url).href) as Record<string, any>;
const H = ((globalThis as any).__herdr ??= {}) as Record<string, unknown>;

test("the one-shot engine's arguments carry a file, never the payload; the payload is in a file of the private folder", async () => {
  const secret = "s3cret-value-9f2";
  const files = new Map<string, string>();
  const calls: string[][] = [];
  Object.assign(H, {
    appHome: () => "/app",
    exec: async (command: string, args: string[]) => { calls.push([command, ...args]); return { code: 0, stdout: "", stderr: "" }; },
    writeTextFile: async (path: string, text: string) => { files.set(path, text); return null; },
  });
  const argv = await lib.oneShotArgv("/e/engine.sh", "preview-env.write", { values: { API_KEY: secret } });
  for (const part of [...argv, ...calls.flat()]) assert.ok(!part.includes(secret), `a command line carries the value: ${part}`);
  assert.deepEqual(argv.slice(0, 2), ["/e/engine.sh", "preview-env.write"]);
  assert.ok(argv[2]!.startsWith("@/app/engine/"));
  assert.ok(calls.some((c) => c[0] === "chmod" && c[1] === "700" && c[2] === "/app/engine"));
  assert.equal(JSON.parse(files.get(argv[2]!.slice(1))!).values.API_KEY, secret);
});

test("the real one-shot program reads its payload from the named file and removes it, or from stdin", () => {
  const dir = mkdtempSync(join(tmpdir(), "oneshot-"));
  const file = join(dir, "request.json");
  writeFileSync(file, "[]"); // not an object: the engine answers « Demande illisible. », which proves it read the file
  const program = join(import.meta.dirname, "../console/engine/one-shot.ts");
  const env = { ...process.env, HOME: dir };
  const named = spawnSync("node", [program, "issues.list", `@${file}`], { env, encoding: "utf8", input: "" });
  assert.match(named.stdout, /Demande illisible/);
  assert.equal(existsSync(file), false);
  const piped = spawnSync("node", [program, "issues.list"], { env, encoding: "utf8", input: "[]" });
  assert.match(piped.stdout, /Demande illisible/);
});
