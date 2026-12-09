// The engine's entry (engine.sh runs it): its dependencies first, then the engine itself
// (engine.ts), loaded only once they are there.
import { join } from "node:path";
import { missingDependencies } from "./deps.ts";

const missing = missingDependencies(join(import.meta.dirname, "..", "..", ".."));
if (missing !== null) {
  console.log(JSON.stringify({ error: { code: "dependencies", message: missing } }));
  process.exitCode = 1;
} else {
  await import("./engine.ts");
}
