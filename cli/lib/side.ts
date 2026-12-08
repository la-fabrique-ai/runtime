// Which machine a command runs on: the forge host (Incus, herdr server) or the
// maintainer's laptop (install, update, fetch, ship…). The same CLI
// runs on both, so each command states its side and the wrong one gets a
// one-line pointer instead of a confusing failure further down.
import { existsSync } from "node:fs";
import { ForgeError } from "./context.ts";

export type Side = "host" | "laptop";

// The playbook's install root: present on every Ansible host, however forge
// is run there.
const HOST_ROOT = "/opt/agent-forge";

// FORGE_SIDE (host or laptop) overrides the detection: tests and odd setups.
export function currentSide(env: NodeJS.ProcessEnv = process.env, exists: (path: string) => boolean = existsSync): Side {
  if (env.FORGE_SIDE === "host" || env.FORGE_SIDE === "laptop") return env.FORGE_SIDE;
  return exists(HOST_ROOT) ? "host" : "laptop";
}

export const LAPTOP_COMMANDS = ["init", "start", "connect", "add", "agents", "install", "update", "project", "remove", "destroy", "fetch", "preview", "ship", "comments", "briefs", "cancel", "tickets", "ticket", "answer", "prepare", "tell", "spec", "request-change", "approve", "sync", "retry", "cloud", "hc-via", "hosts", "call"] as const;

const HOST_COMMANDS = [
  "setup", "stop", "delete", "list", "egress", "upload-pack", "image", "relay", "team", "hc-exec", "api", "notify", "rpc",
] as const;

// What does a host command for the human from their machine, when something does.
const FROM_HERE: Record<string, string> = {
  setup: "forge install and forge update run it from here",
  image: "forge install builds the image from here",
  "upload-pack": "forge fetch calls it from here",
  relay: "the agent of the contributor's dev VM runs it there",
  api: "the forge-api service runs it",
  notify: "the memory watchdog runs it",
  "hc-exec": "Herdr App's machines call it, through forge hc-via",
  rpc: "forge call reaches it from here",
};

// `completion`, `team` and `pilot` are for both sides: each is the current side's own
// (on the laptop, `team` and `pilot` forward to the host, `team up` also registers Herdr App's machines).
export function commandSide(cmd: string): Side {
  if (cmd === "completion" || cmd === "team" || cmd === "pilot") return currentSide();
  return (LAPTOP_COMMANDS as readonly string[]).includes(cmd) ? "laptop" : "host";
}

// Unknown commands pass: dispatch reports them with the usage.
export function requireSide(cmd: string, side: Side): void {
  if (cmd === "team" || cmd === "pilot") return;
  const known = (LAPTOP_COMMANDS as readonly string[]).includes(cmd) || (HOST_COMMANDS as readonly string[]).includes(cmd);
  if (!known || commandSide(cmd) === side) return;
  if (side === "host") {
    throw new ForgeError(`forge ${cmd} runs on your laptop, in the agent-forge checkout.`);
  }
  throw new ForgeError(`forge ${cmd} runs on the host (${FROM_HERE[cmd] ?? `nothing does it from here: ssh <host> forge ${cmd}`})`);
}
