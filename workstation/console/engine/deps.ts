// The engine's dependencies (zod, for the protocol; fuse.js, for the search). The screen starts the engine with
// node, not through cli/forge, whose launcher checks them: the same check here, so a
// checkout without them says what to run instead of failing on a missing module. Node
// resolves each dependency a project declares from that project (shared, which declares
// zod): under shared/node_modules in a checkout, under the root's node_modules in a
// release (plan des sous-projets, étape 5).
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";

// The projects whose code the engine runs and that declare dependencies.
const PROJECTS = ["shared", "workstation"];

/** The sentence to show when the checkout at `root` lacks its dependencies; null when they are there. */
export function missingDependencies(root: string): string | null {
  try {
    for (const project of PROJECTS) {
      const manifest = join(root, project, "package.json");
      const resolve = createRequire(manifest).resolve;
      const declared = (JSON.parse(readFileSync(manifest, "utf8")) as { dependencies?: Record<string, string> }).dependencies ?? {};
      for (const name of Object.keys(declared)) resolve(name);
    }
    return null;
  } catch {
    return `Les dépendances de forge manquent : lancez pnpm install dans ${root}.`;
  }
}
