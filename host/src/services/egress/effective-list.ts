// The closed list a project's proxy serves (`executors.strict` true): three layers, each added to the
// previous one and never removing from it.
//   1. the host's file (egress-allowlist), the base shared by every project;
//   2. the domains forge needs itself (the provider of each tool, the Studio): the human does not write them;
//   3. the project's own list (`project.egress.allowlist`), written by the human in the host's config.
// Nothing a container sends reaches any of the three: they are read from files of the host only.
import { domainCovers, domainEntryProblem } from "../../../../shared/src/egress/domain-entry.ts";
import { readFileSync } from "node:fs";
import type { ProjectConfig } from "../../../../shared/src/config/project-config.ts";
import { hostHasCredential, requireCodexAuth, requireOpencodeAuth } from "../project/provision-parts.ts";
import { codexHosts, opencodeHosts } from "./allowlist.ts";

export type EffectiveList = { entries: string[]; why: Record<string, string> };

// What forge adds, as entry -> why (each one is written as a comment above its line in the proxy's file).
// `codexAuth` / `opencodeAuth`: the host's login of that tool (the parsed auth.json), null when the host has none.
export function forgeNeeds(opts: { codexAuth: unknown; opencodeAuth: unknown; studioOrigin: string | null }): Record<string, string> {
  const need: Record<string, string> = {
    "api.anthropic.com": "forge: Claude Code's API (the Pilot, the orchestrator and Claude executors)",
    "platform.claude.com": "forge: Claude Code's token refresh",
    "downloads.claude.ai": "forge: Claude Code's apt repository and update check",
  };
  if (opts.codexAuth !== null) {
    for (const h of codexHosts(opts.codexAuth)) need[h] = "forge: Codex, for the login the host holds";
  }
  if (opts.opencodeAuth !== null) {
    for (const h of [...opencodeHosts(opts.opencodeAuth), "opencode.ai"]) need[h] = "forge: OpenCode, for a provider of the login the host holds (opencode.ai: its own models)";
  }
  if (opts.studioOrigin !== null) {
    const host = new URL(opts.studioOrigin).hostname.toLowerCase();
    if (domainEntryProblem(host) === null) need[host] = "forge: the Studio this project is connected to (the orchestrator reads it)";
  }
  return need;
}

// One entry per name: an entry another one already covers is dropped, and a wider entry replaces the
// narrower ones before it. The first layer to name a domain keeps its reason.
export function effectiveList(layers: { base: string[]; forge: Record<string, string>; project: string[] }): EffectiveList {
  const kept: { entry: string; why: string | null }[] = [];
  const add = (entry: string, why: string | null) => {
    if (kept.some((k) => k.entry === entry || domainCovers(k.entry, entry))) return;
    for (let i = kept.length - 1; i >= 0; i--) if (domainCovers(entry, kept[i].entry)) kept.splice(i, 1);
    kept.push({ entry, why });
  };
  for (const e of layers.base) add(e, null);
  for (const [e, why] of Object.entries(layers.forge)) add(e, why);
  for (const e of layers.project) add(e, null);
  return {
    entries: kept.map((k) => k.entry),
    why: Object.fromEntries(kept.filter((k) => k.why !== null).map((k) => [k.entry, k.why as string])),
  };
}

function readLogin(path: string): unknown {
  try { return JSON.parse(readFileSync(path, "utf8")); } catch { return null; }
}

// The closed list of the project the host serves, from the host's files and config only. `base` is the host's file
// (already validated); `project` is the project's setting, absent: none.
export function closedListFor(base: string[], project: ProjectConfig | null | undefined): EffectiveList {
  return effectiveList({ base, forge: forgeNeedsOf(project), project: project?.egress?.allowlist ?? [] });
}

// What forge adds for a project (entry -> why), from the host's logins and the project's Studio.
export function forgeNeedsOf(project: ProjectConfig | null | undefined): Record<string, string> {
  return forgeNeeds({
    codexAuth: hostHasCredential("codex") ? (readLogin(requireCodexAuth()) ?? {}) : null,
    opencodeAuth: hostHasCredential("opencode") ? (readLogin(requireOpencodeAuth()) ?? {}) : null,
    studioOrigin: project?.tickets.studio?.origin ?? null,
  });
}
