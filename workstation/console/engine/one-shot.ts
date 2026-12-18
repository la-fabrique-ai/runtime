// One action, as the engine has always run it: `engine.sh <action> <json>` prints one reply line and exits.
// The screen uses it when the engine that stays open (daemon.ts) cannot be started; the tests use it too.
import { command } from "./engine.ts";
import type { Action } from "./contract.ts";

const reply = await command(process.argv[2] as Action, process.argv[3]);
console.log(JSON.stringify(reply));
if ("error" in reply) process.exitCode = 1;
