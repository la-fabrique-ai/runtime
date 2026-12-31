// What keeps the new console (screen-next/) inside its borders: it never reads or writes a `console.*` shared key (the old console's),
// it touches nothing while `herdr-app check` runs init(), and what it may ask the old console to open is a closed list (rule 1).
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { join, relative } from "node:path";
import { test } from "node:test";

const dir = join(import.meta.dirname, "..", "console", "screen-next");
const names = (calls: readonly string[]): string[] => calls.map((c) => c.split(" ")[0]!);
const files = (d: string): string[] => readdirSync(d, { withFileTypes: true }).flatMap((e) => e.isDirectory() ? files(join(d, e.name)) : e.name.endsWith(".ts") ? [join(d, e.name)] : []);

// Herdr's modules, stood in for: each function calls what the test put in globalThis.__next, and records that it was called.
const H = ((globalThis as any).__next ??= { calls: [] as string[], values: {} as Record<string, unknown> }) as { calls: string[]; values: Record<string, unknown> };
const STAND_IN = (names: string[]) => "const H = globalThis.__next;"
  + names.map((n) => `export const ${n} = (...args) => { H.calls.push(${JSON.stringify(n)} + ' ' + JSON.stringify(args)); return H.values[${JSON.stringify(n)}] ?? ${n === "checking" ? "false" : "undefined"}; };`).join("")
  + "export class View {}";
const PACKAGES: Record<string, string[]> = {
  herdr: ["agents", "appHome", "checking", "closeOverlay", "exec", "hc", "home", "openOverlay", "pickFolder", "props", "readTextFile", "run", "setShared", "shared", "terminals", "writeTextFile"],
  "gpui-kit": ["div", "image", "svg"],
  "gpui-base": ["Input", "InputState", "Popup", "ScrollHandle", "Textarea", "TextareaState", "h_flex", "v_flex"],
};
registerHooks({
  resolve(specifier, context, next) {
    if (specifier in PACKAGES) return { url: `data:text/javascript,${encodeURIComponent(STAND_IN(PACKAGES[specifier]!))}`, shortCircuit: true };
    return next(specifier, context);
  },
});
// Imported by URL, as the tests of the old screen do: the root type check does not follow into modules that import Herdr's.
const load = async <T>(path: string): Promise<T> => await import(new URL(`../console/screen-next/${path}`, import.meta.url).href) as T;
type Target = { page: string } | { host: string; ticket: string };
const { default: NextConsole } = await load<{ default: new () => any }>("main.ts");
const { switchToOld } = await load<{ switchToOld(target?: Target): void }>("switch/to-old.ts");
const { parseOldTarget, OLD_PAGES } = await load<{ parseOldTarget(value: unknown): Target | null; OLD_PAGES: readonly string[] }>("switch/old-target.ts");
const { OPEN_OLD, KEY_PREFIX } = await load<{ OPEN_OLD: string; KEY_PREFIX: string }>("shared-keys.ts");
const { LAYOUTS, NEW_LAYOUT, OLD_LAYOUT } = await load<{ LAYOUTS: readonly string[]; NEW_LAYOUT: string; OLD_LAYOUT: string }>("switch/layouts.ts");
const { LAYOUTS: INSTALLED, NEXT_LAYOUT, LAYOUT } = await import("../console/install.ts");

test("no file of the new console names a `console.*` shared key; its own keys carry its prefix", () => {
  for (const file of files(dir)) {
    const text = readFileSync(file, "utf8");
    assert.doesNotMatch(text, /["'`]console\.[A-Za-z]/, `${relative(dir, file)} names a key of the old console`);
  }
  assert.ok(OPEN_OLD.startsWith(KEY_PREFIX) && !KEY_PREFIX.startsWith("console"));
  // Every `shared(` and `setShared(` of the module is given a constant of shared-keys.ts, never a literal.
  for (const file of files(dir)) assert.doesNotMatch(readFileSync(file, "utf8"), /\b(?:set)?[sS]hared\(\s*["'`]/, `${relative(dir, file)} reads or writes a literal key`);
});

test("init() starts with the checking() guard, and a checked module touches nothing (no program, no file, no key, no switch)", () => {
  const source = readFileSync(join(dir, "main.ts"), "utf8");
  const body = /\binit\([^)]*\)\s*\{\s*\n\s*(.*)/.exec(source)?.[1];
  assert.equal(body?.replace(/\s*\/\/.*$/, "").trim(), "if (checking()) return;", "the first line of init() is the guard");
  H.calls.length = 0;
  H.values.checking = true;
  const screen = new NextConsole(); // the field initialisers run here: they call nothing of Herdr
  assert.deepEqual(H.calls, []);
  screen.init({}, { timer: { every() { throw new Error("a timer under check"); }, after() {} }, notify() {} });
  assert.deepEqual(names(H.calls), ["checking"]);
});

test("the switch to the old console is the layout.switch command by the old console's name; a target on the closed list is written first, any other is dropped", () => {
  H.calls.length = 0;
  switchToOld();
  assert.deepEqual(H.calls, [`run ${JSON.stringify(["layout.switch", { name: OLD_LAYOUT }])}`]);
  H.calls.length = 0;
  switchToOld({ host: "forge-a", ticket: "T-12" });
  assert.deepEqual(names(H.calls), ["setShared", "run"]);
  assert.deepEqual(JSON.parse(H.calls[0]!.slice("setShared ".length)), [OPEN_OLD, { host: "forge-a", ticket: "T-12" }]);
  H.calls.length = 0;
  switchToOld({ page: "ceci n'est pas une page" });
  switchToOld({ host: "a b; rm", ticket: "T-1" });
  assert.deepEqual(names(H.calls), ["run", "run"], "nothing was written for a target off the list");
});

test("what the old console may be asked to open: a page of a closed list, or a ticket by host alias and key; nothing an agent wrote", () => {
  for (const page of OLD_PAGES) assert.deepEqual(parseOldTarget({ host: "forge-a", page }), { host: "forge-a", page });
  assert.deepEqual(parseOldTarget({ host: "forge-a", ticket: "T-170" }), { host: "forge-a", ticket: "T-170" });
  for (const bad of [null, "pilot", [], {}, { page: "pilot" }, { host: "h", page: "settings" }, { host: "h", page: "pilot", more: 1 }, { host: "h", ticket: "T-1; ls" }, { host: "h", ticket: "Ticket 1" }, { host: "", ticket: "T-1" }, { host: "h", ticket: 1 }]) assert.equal(parseOldTarget(bad), null, JSON.stringify(bad));
});

test("the layout names of the module are the ones the installer writes", () => {
  assert.deepEqual([...LAYOUTS], [...INSTALLED]);
  assert.equal(NEW_LAYOUT, NEXT_LAYOUT);
  assert.equal(OLD_LAYOUT, LAYOUT);
  assert.notEqual(NEW_LAYOUT, OLD_LAYOUT);
});
