// One action, as the engine has always run it: `engine.sh <action> <json>` prints one reply line and exits.
// The screen uses it when the engine that stays open (daemon.ts) cannot be started; the tests use it too.
import { readFileSync, unlinkSync } from "node:fs";
import { command } from "./engine.ts";
import type { Action } from "./contract.ts";

// The payload never comes on the command line (the process list of the human's machine shows it): `@<file>` names
// a file the screen wrote in the engine's private folder (read once, then removed), anything else is read from stdin.
const source = process.argv[3];
let json: string;
if (source?.startsWith("@")) {
  json = readFileSync(source.slice(1), "utf8");
  try { unlinkSync(source.slice(1)); } catch { /* already gone */ }
} else {
  json = readFileSync(0, "utf8");
}
const reply = await command(process.argv[2] as Action, json);
console.log(JSON.stringify(reply));
if ("error" in reply) process.exitCode = 1;
