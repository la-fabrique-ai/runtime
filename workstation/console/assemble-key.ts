// What the new console's assembly was made from, as one hash: install.ts keeps the module it assembled and skips the assembly
// when the key it stored is the key of the code in front of it. The key covers every input of the assembly: the screen's folder,
// every file of `shared/`, the list of packages, the lockfile (the versions of the packages), and the assembly's own code.
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";

const OWN_CODE = ["assemble-screen.ts", "assemble-cli.ts", "assemble-key.ts", "import-rule.ts", "install.ts"];

function files(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    if (e.name === "node_modules") return [];
    const path = join(dir, e.name);
    const kind = statSync(path, { throwIfNoEntry: false }); // a link is followed: what it leads to is read by the assembly too
    return kind?.isDirectory() ? files(path) : kind?.isFile() ? [path] : [];
  });
}

export function assemblyKey(options: { screen: string; repoRoot: string; packages: string; consoleDir: string }): string {
  const hash = createHash("sha256");
  const add = (file: string): void => {
    hash.update(relative(options.repoRoot, file)).update("\0").update(readFileSync(file)).update("\0");
  };
  [...files(options.screen), ...files(join(options.repoRoot, "shared"))].sort().forEach(add);
  for (const file of [options.packages, join(options.repoRoot, "pnpm-lock.yaml"), ...OWN_CODE.map((f) => join(options.consoleDir, f))]) if (existsSync(file)) add(file);
  return hash.digest("hex");
}
