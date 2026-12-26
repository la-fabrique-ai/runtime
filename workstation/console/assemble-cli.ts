// Runs the assembly of the new console's screen for install.ts, in a process of its own: `node assemble-cli.ts <entry> <repo root> <packages file>`.
// The assembled module goes to stdout; on failure the cause goes to stderr and the exit code is 1 (2 when rolldown is not installed).
// A process of its own, because install.ts is also loaded by the CLI, which must not need node_modules to do so.
import { readFileSync } from "node:fs";
import { parsePackageList } from "./import-rule.ts";

const [entry, repoRoot, packagesFile] = process.argv.slice(2);
if (entry === undefined || repoRoot === undefined || packagesFile === undefined) {
  console.error("usage: node assemble-cli.ts <entry> <repo root> <packages file>");
  process.exit(1);
}
let assemble: typeof import("./assemble-screen.ts").assembleScreen;
try {
  ({ assembleScreen: assemble } = await import("./assemble-screen.ts"));
} catch (e) {
  if ((e as NodeJS.ErrnoException).code === "ERR_MODULE_NOT_FOUND") { console.error("the assembly tool (rolldown) is not installed: run `pnpm install`"); process.exit(2); }
  throw e;
}
try {
  const code = await assemble({ entry, repoRoot, packages: parsePackageList(readFileSync(packagesFile, "utf8")) });
  process.stdout.write(code);
} catch (e) {
  console.error((e as Error).message);
  process.exit(1);
}
