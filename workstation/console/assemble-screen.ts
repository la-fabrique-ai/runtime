// Assembles the new console's screen (screen-next/) into the one file Herdr App loads, with rolldown. Called by assemble-cli.ts,
// which install.ts runs as a child process: the CLI loads install.ts and must not need node_modules for it.
//  - Herdr App's modules stay outside (`import … from "herdr"` is left as it is); everything else the screen imports is inlined.
//  - What may be imported is import-rule.ts: the screen's folder, `shared/`, the packages of the closed list, Herdr's modules.
//    A refused import fails the assembly with the file, the line, the import and the chain of imports that leads to it.
//  - The plugin below is ours and runs only our code: no plugin of a package runs during the assembly. Reads: the repository and
//    node_modules. Writes: nothing (the caller writes the module, in a folder marked .mission-control).
//  - Nothing is minified and each source file is announced by a `// <path>` line (`attachDebugInfo`): an error of Herdr App in main.js
//    (a line of it) leads back to the source file above that line.
import { existsSync, readFileSync, realpathSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { rolldown, type Plugin } from "rolldown";
import { APP_MODULES, isRelative, refuseFile, refuseSpecifier, type PackageList } from "./import-rule.ts";

export type AssembleOptions = {
  /** The screen's entry (screen-next/main.ts); its folder is the screen's. */
  entry: string;
  /** The repository's root: `shared/` and `node_modules` are read under it. */
  repoRoot: string;
  /** The closed list of packages (screen-packages.txt, read by the caller; a trial list in a test). */
  packages: PackageList;
};

/** The line (1-based) of the first import of `specifier` in a file, 0 when it cannot be found. */
function lineOf(file: string, specifier: string): number {
  try {
    const lines = readFileSync(file, "utf8").split("\n");
    const at = lines.findIndex((l) => l.includes(`"${specifier}"`) || l.includes(`'${specifier}'`));
    return at + 1;
  } catch { return 0; }
}

export async function assembleScreen(options: AssembleOptions): Promise<string> {
  const repoRoot = realpathSync(options.repoRoot);
  const entry = realpathSync(options.entry);
  const roots = {
    screen: dirname(entry),
    shared: join(repoRoot, "shared"),
    engine: join(repoRoot, "workstation", "console", "engine"),
    nodeModules: [join(repoRoot, "node_modules"), join(repoRoot, "workstation", "node_modules")].filter((d) => existsSync(d)).map((d) => realpathSync(d)),
  };
  const shown = (file: string): string => relative(repoRoot, file) || file;
  // For each file reached: the file that imported it first, for the chain of imports in an error.
  const parent = new Map<string, string>();
  const chain = (file: string): string => {
    const names = [shown(file)];
    for (let at = parent.get(file); at !== undefined && names.length < 50; at = parent.get(at)) names.push(shown(at));
    return names.reverse().join(" → ");
  };
  // The first refusal is kept: rolldown wraps what a plugin throws in its own report, and the one to read is ours.
  const first: { refusal: Error | null } = { refusal: null };
  const refuse = (importer: string, specifier: string, why: string): never => {
    first.refusal ??= new Error(`${shown(importer)}:${lineOf(importer, specifier)}: import "${specifier}" refused: ${why.replaceAll(`${repoRoot}/`, "")}\n  imports: ${chain(importer)} → ${specifier}`);
    throw first.refusal;
  };

  const rule: Plugin = {
    name: "console-import-rule",
    async resolveId(specifier, importer) {
      if (importer === undefined) return null; // the entry
      if (APP_MODULES.has(specifier)) return { id: specifier, external: true };
      const why = refuseSpecifier(specifier, options.packages);
      if (why !== null) return refuse(importer, specifier, why);
      const resolved = await this.resolve(specifier, importer, { skipSelf: true });
      if (resolved === null || resolved.external === true) return refuse(importer, specifier, `it leads to no file${isRelative(specifier) ? "" : " (is the package installed? run `pnpm install`)"}`);
      const file = existsSync(resolved.id) ? realpathSync(resolved.id) : resolved.id;
      const outside = refuseFile(file, roots, options.packages);
      if (outside !== null) return refuse(importer, specifier, outside);
      if (!parent.has(file)) parent.set(file, importer);
      return { ...resolved, id: file };
    },
  };

  // A module chosen while it runs escapes the rule above, which reads literal specifiers only: refused wherever it is written.
  const dynamic: Plugin = {
    name: "console-no-dynamic-module",
    transform(code, id) {
      const found = /\bimport\s*\((?!\s*(?:"[^"\\\n]*"|'[^'\\\n]*'|`[^`\\$]*`)\s*\))|\brequire\s*\(|\bgetBuiltinModule\b|\beval\s*\(|\bnew\s+Function\b|\bFunction\s*\(/.exec(code);
      if (found === null) return null;
      const line = code.slice(0, found.index).split("\n").length;
      first.refusal ??= new Error(`${shown(id)}:${line}: "${found[0].trim()}" refused: a module chosen while the screen runs is not read by the rule (only import("…") with a lone string literal is allowed)`);
      throw first.refusal;
    },
  };
  const bundle = await rolldown({ input: entry, cwd: repoRoot, platform: "neutral", plugins: [rule, dynamic], logLevel: "silent", experimental: { attachDebugInfo: "simple" } });
  try {
    const { output } = await bundle.generate({ format: "esm", minify: false, codeSplitting: false });
    const chunks = output.filter((o) => o.type === "chunk");
    if (chunks.length !== 1) throw new Error(`the assembly gave ${chunks.length} files, expected one`);
    return chunks[0]!.code;
  } catch (e) {
    throw first.refusal ?? e;
  } finally {
    await bundle.close();
  }
}
