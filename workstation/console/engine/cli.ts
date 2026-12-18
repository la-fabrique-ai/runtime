// The engine's entry (engine.sh runs it): its dependencies first, then the engine itself
// (engine.ts), loaded only once they are there. `serve <dir>` is the engine that stays open (daemon.ts);
// `measure` is the budget's script (measure.ts); anything else is one action (one-shot.ts).
import { join } from "node:path";
import { missingDependencies } from "./deps.ts";

const missing = missingDependencies(join(import.meta.dirname, "..", "..", ".."));
if (missing !== null) {
  console.log(JSON.stringify({ error: { code: "dependencies", message: missing } }));
  process.exitCode = 1;
} else if (process.argv[2] === "serve") {
  const [{ serve }, { command }] = await Promise.all([import("./daemon.ts"), import("./engine.ts")]);
  await serve(process.argv[3]!, (action, json) => command(action as never, json));
  (await import("../../src/services/host/rpc-session.ts")).resetSessions(); // the sessions to the hosts close with it
  process.exit(0);
} else if (process.argv[2] === "measure") {
  await (await import("./measure.ts")).main(process.argv.slice(3)); // the reading budget, measured by the human (measure.sh)
} else {
  await import("./one-shot.ts");
}
