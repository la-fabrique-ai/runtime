// forge api serve (DX 5, §5.4) : le service qui répond aux containers. Lancé par
// l'unité systemd de l'utilisateur forge, que le rôle Ansible forge_users installe.
import { readFileSync } from "node:fs";
import type { Context } from "../../../../shared/src/system/context.ts";
import { ForgeError } from "../../../../shared/src/system/context.ts";
import { loadConfig } from "../../services/config/config.ts";
import { Journal, journalPath } from "../../container-api/journal.ts";
import { listeners, serveApi, vmCallers } from "../../container-api/server.ts";
import { configPath } from "../../services/config/paths.ts";
import { projectMembers } from "../../services/project/project.ts";
import { resumeOrphanedPauses } from "../../container-api/pause.ts";
import { startAfterBoot } from "../../services/project/memory-state.ts";
import { readSecret } from "../../container-api/secrets.ts";
import type { ProjectConfig } from "../../../../shared/src/config/project-config.ts";
import { requireClaudeToken, requireCodexAuth, requireOpencodeAuth } from "../../services/project/provision-parts.ts";

const USAGE = "Usage: forge api serve";

// Les secrets que forge a distribués : un texte qui en contient un est refusé,
// qu'il vienne d'un agent (l'API) ou de l'humain (`request.answer`). Avant
// `forge install` (le service démarre avec l'hôte) il n'y a pas de token, donc
// rien à refuser : `team converge` relance le service quand il y en a un.
export function handedOutSecrets(_ctx: Context, p: ProjectConfig | null): string[] {
  const secrets: string[] = [];
  // Le secret d'une VM d'exécuteur (son identité sur le canal TCP) : un texte
  // qui le porte, un compte rendu vers l'humain ou vers le Pilote, est refusé.
  if (p !== null && p.executors.kind === "vm") {
    for (const m of projectMembers(p)) {
      const s = m.kind === "executor" ? readSecret(m.name) : null;
      if (s !== null) secrets.push(s);
    }
  }
  try {
    secrets.push(readFileSync(requireClaudeToken(), "utf8").trim());
  } catch (e) {
    if (!(e instanceof ForgeError)) throw e;
  }
  // La connexion Codex : ses jetons et sa clé d'API. Seulement ceux de la copie
  // de l'hôte, lue au démarrage du service : un container qui a rafraîchi les
  // siens en détient d'autres, que ce filtre ne connaît pas. La frontière reste
  // le container ; ce filtre arrête la copie la plus probable, pas toutes.
  try {
    secrets.push(...codexSecrets(JSON.parse(readFileSync(requireCodexAuth(), "utf8"))));
  } catch (e) {
    if (!(e instanceof ForgeError) && !(e instanceof SyntaxError)) throw e;
  }
  // La connexion OpenCode, de même : ses clés d'API et ses jetons.
  try {
    secrets.push(...opencodeSecrets(JSON.parse(readFileSync(requireOpencodeAuth(), "utf8"))));
  } catch (e) {
    if (!(e instanceof ForgeError) && !(e instanceof SyntaxError)) throw e;
  }
  return secrets;
}

// Les champs du auth.json de `codex login` qui sont des secrets : la clé d'API
// et les jetons. L'identifiant du compte et l'heure du dernier rafraîchissement
// n'en sont pas.
export function codexSecrets(v: unknown): string[] {
  const a = (typeof v === "object" && v !== null ? v : {}) as { OPENAI_API_KEY?: unknown; tokens?: Record<string, unknown> | null };
  const tokens = typeof a.tokens === "object" && a.tokens !== null ? a.tokens : {};
  return [a.OPENAI_API_KEY, tokens.id_token, tokens.access_token, tokens.refresh_token]
    .filter((s): s is string => typeof s === "string" && s.length > 0);
}

// Les champs du auth.json d'OpenCode qui sont des secrets, pour chaque
// fournisseur : la clé d'une entrée `api`, les jetons d'une entrée `oauth`, le
// jeton d'une entrée `wellknown` (dont `key` nomme une variable, pas un secret).
// L'identifiant du compte et l'expiration n'en sont pas.
export function opencodeSecrets(v: unknown): string[] {
  if (typeof v !== "object" || v === null || Array.isArray(v)) return [];
  return Object.values(v as Record<string, unknown>).flatMap((entry) => {
    if (typeof entry !== "object" || entry === null) return [];
    const e = entry as { type?: unknown; key?: unknown; access?: unknown; refresh?: unknown; token?: unknown };
    const fields = e.type === "api" ? [e.key] : e.type === "oauth" ? [e.access, e.refresh] : e.type === "wellknown" ? [e.token] : [];
    return fields.filter((s): s is string => typeof s === "string" && s.length > 0);
  });
}

export async function cmdApi(ctx: Context, sub: string | undefined): Promise<number> {
  if (sub !== "serve") throw new ForgeError(USAGE);
  const cfg = loadConfig(configPath());
  // Refusés avant le journal et avant tout autre agent.
  const secrets = handedOutSecrets(ctx, cfg.project);
  if (secrets.length === 0) ctx.out("forge api: no Claude token, Codex login nor OpenCode login on this host yet");
  const journal = Journal.open(journalPath());
  const stop = new AbortController();
  process.once("SIGTERM", () => stop.abort());
  process.once("SIGINT", () => stop.abort());
  const deps = { ctx, cfg, journal, secrets, now: () => new Date() };
  ctx.out(`forge api: serving ${listeners(deps).length} socket(s)` +
    (cfg.project?.executors.kind === "vm" ? ` and the VM channel (${vmCallers(deps).length} executor(s) with a secret)` : ""));
  // Après le démarrage de l'hôte, les exécuteurs arrêtés repartent tant que la mémoire tient (T-18.2).
  void startAfterBoot(ctx, cfg).catch((e) => ctx.err(`forge api: starting the executors after the host's start failed: ${e instanceof Error ? e.message : "internal error"}`));
  // Les exécuteurs qu'un preview mort a laissés en pause (T-30) : relancés dès le démarrage du service, sans attendre le tour régulier.
  void resumeOrphanedPauses(ctx, cfg, journal).catch((e) => ctx.err(`forge api: resuming the executors a dead preview left paused failed: ${e instanceof Error ? e.message : "internal error"}`));
  await serveApi(deps, stop.signal);
  return 0;
}
