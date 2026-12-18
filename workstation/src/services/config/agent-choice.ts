// The agent that runs the forge, chosen once by `forge init` and kept on the
// laptop (spec 2026-12-14-opencode-first-init-design): <config>/agent.json,
// `{"agent": "opencode"}`. A laptop-level preference, asked before any host
// exists; it holds no credential. Absent or invalid reads as null (the
// default, claude, is applied by the caller). Removed by `forge destroy` for
// free: it lives under laptopStateDir(), which destroy deletes wholesale.
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { isAgentKind, type AgentKind } from "../../../../shared/src/config/agent.ts";
import { agentChoicePath } from "../install/paths.ts";

export function readAgentChoice(): AgentKind | null {
  const path = agentChoicePath();
  let text: string;
  try {
    text = readFileSync(path, "utf8");
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw e;
  }
  let parsed: unknown;
  try { parsed = JSON.parse(text); } catch { parsed = null; }
  const agent = (parsed as { agent?: unknown } | null)?.agent;
  return isAgentKind(agent) ? agent : null;
}

// Atomic write, like hosts.json: temp file next to the target, then rename;
// 0600 file in a 0700 directory.
export function writeAgentChoice(kind: AgentKind): void {
  const path = agentChoicePath();
  const dir = dirname(path);
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true, mode: 0o700 });
  const tmp = `${path}.forge-tmp`;
  writeFileSync(tmp, `${JSON.stringify({ agent: kind }, null, 2)}\n`, { mode: 0o600 });
  chmodSync(tmp, 0o600); // the umask may have narrowed the mode above
  renameSync(tmp, path);
}

// The stored choice, or the default when nothing valid is stored.
export function loadAgentChoice(): AgentKind {
  return readAgentChoice() ?? "claude";
}
