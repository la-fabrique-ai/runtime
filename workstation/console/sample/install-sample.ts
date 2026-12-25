// Installs the test console into a throwaway Herdr App home: the clone's screens, a layout whose engine is the sample engine
// (sample.sh), and the state to open on. Never touches another home: the home must hold the .mission-control marker.
//   node install-sample.ts <home> <state>
import { resolve } from "node:path";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { installScreens, isConsoleHome } from "../install.ts";
import { STATES } from "./states.ts";

const [home, state] = process.argv.slice(2);
if (home === undefined || !isConsoleHome(resolve(home))) { console.error("usage: install-sample.ts <home holding .mission-control> <state>"); process.exit(1); }
const shared = STATES[state ?? ""];
if (shared === undefined) { console.error(`unknown state "${state}": ${Object.keys(STATES).join(", ")}`); process.exit(1); }
installScreens(resolve(home), { engine: join(import.meta.dirname, "sample.sh") });
// The state: what the layout and the shared folder can fix without a click (install.ts leaves `console.start: "pilot"`).
// `frame.welcomed`: the first-run welcome of Herdr App would cover the screen otherwise.
writeFileSync(join(resolve(home), "shared.json"), JSON.stringify({ layout: "console", "frame.welcomed": "skipped", ...shared }));
console.log(`Test console installed in ${home}, state ${state}`);
