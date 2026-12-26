// What the new console's screen (screen-next/) may import. One rule, read by the assembly (assemble-screen.ts: install refuses)
// and by the test of the imports (tests/console-screen-imports.test.ts): a CRITICAL file, with install.ts and the list of packages.
// The screen may import: its own folder, `shared/`, the packages of the closed list (screen-packages.txt), and Herdr App's modules.
// Never `engine/`, never `node:*`, never another project. This file imports only node:*: the CLI loads install.ts, which loads it.
import { builtinModules } from "node:module";
import { sep } from "node:path";

/** The modules Herdr App provides to a screen: they stay outside the assembled file. */
export const APP_MODULES: ReadonlySet<string> = new Set(["herdr", "gpui-kit", "gpui-base"]);

/** The closed list: the package name and the reason of its line. */
export type PackageList = ReadonlyMap<string, string>;

const LINE = /^((?:@[a-z0-9][a-z0-9._~-]*\/)?[a-z0-9][a-z0-9._~-]*):[ \t]+(\S.*)$/;

/** Reads the list: one `<name>: <reason>` per line; a line that is not that (a package without its reason, say) is an error. */
export function parsePackageList(text: string): PackageList {
  const list = new Map<string, string>();
  text.split("\n").forEach((raw, i) => {
    const line = raw.trim();
    if (line === "" || line.startsWith("#")) return;
    const m = LINE.exec(line);
    if (m === null) throw new Error(`line ${i + 1} of the list of packages: expected "<package>: <reason>", got "${line}"`);
    if (list.has(m[1]!)) throw new Error(`line ${i + 1} of the list of packages: ${m[1]} is listed twice`);
    list.set(m[1]!, m[2]!);
  });
  return list;
}

/** `lodash/fp` → `lodash`, `@scope/pkg/sub` → `@scope/pkg`. */
export function packageName(specifier: string): string {
  const parts = specifier.split("/");
  return specifier.startsWith("@") ? parts.slice(0, 2).join("/") : parts[0]!;
}

export const isRelative = (specifier: string): boolean => specifier === "." || specifier === ".." || specifier.startsWith("./") || specifier.startsWith("../");

/** Node's own modules, with or without `node:`: the screen has no API of Node. */
export const isNodeModule = (specifier: string): boolean => specifier.startsWith("node:") || builtinModules.includes(specifier.replace(/\/.*$/, ""));

/** What the rule says of a specifier that is not a path: null when allowed, else why not. */
export function refuseSpecifier(specifier: string, packages: PackageList): string | null {
  if (APP_MODULES.has(specifier)) return null;
  if (isNodeModule(specifier)) return `"${specifier}" is a module of Node: the screen has no API of Node`;
  if (isRelative(specifier) || specifier.startsWith("/")) return null; // a path: refuseFile judges where it leads
  if (packages.has(packageName(specifier))) return null;
  return `"${specifier}" is a package that is not in the list of packages a screen may import (workstation/console/screen-packages.txt)`;
}

const inside = (root: string, file: string): boolean => file === root || file.startsWith(root.endsWith(sep) ? root : root + sep);

/**
 * What the rule says of a file a screen file leads to (an absolute path): null when allowed, else why not.
 * `roots`: the screen's folder and `shared/`; `engine`: the engine's folder, named in the refusal. A file of a package is judged by `nodeModules` and the list.
 */
export function refuseFile(file: string, roots: { screen: string; shared: string; engine: string; nodeModules: readonly string[] }, packages: PackageList = new Map()): string | null {
  if (inside(roots.screen, file) || inside(roots.shared, file)) return null;
  if (roots.nodeModules.some((m) => inside(m, file))) {
    // A path cannot reach a package the list does not name (`../node_modules/x/…`, `pkg/../x`): the package is the folder after the last node_modules/.
    const name = packageName(file.slice(file.lastIndexOf(`${sep}node_modules${sep}`) + "/node_modules/".length).split(sep).join("/"));
    return packages.has(name) ? null : `${file} is a file of the package "${name}", which is not in the list of packages a screen may import (workstation/console/screen-packages.txt)`;
  }
  if (inside(roots.engine, file)) return `${file} is the engine's: the screen never imports from engine/`;
  return `${file} is outside the screen's folder and shared/: the screen may import nothing else of the repository`;
}
