// Où en est le parcours du mode contributeur, lu de l'hôte (T-81) : le conteneur relais, la clé reçue, l'identifiant de
// l'App retenu, le drapeau de chaque dépôt. Chaque étape du parcours s'en sert pour reprendre à la première non faite,
// sans rien refaire. Rien de la clé n'est lu : seulement si le fichier est là.
import { ForgeError, type Context } from "../../../../shared/src/system/context.ts";
import type { ProjectConfig } from "../../../../shared/src/config/project-config.ts";
import { execArgv } from "../incus/incus.ts";
import { RELAY_DIR, keyPresent, requireRelay } from "./relay.ts";

export type JourneyState = {
  relay: boolean; key: boolean; appId: boolean; problem?: string;
  repositories: Record<string, { repo: string; base: string | null; contributor: boolean }>;
};

export async function journeyState(ctx: Context, p: ProjectConfig): Promise<JourneyState> {
  const repositories = Object.fromEntries(Object.entries(p.repositories).map(([n, r]) => [n, { repo: r.repo, base: r.base, contributor: r.contributor === true }]));
  try {
    const name = await requireRelay(ctx);
    const key = await keyPresent(ctx);
    const appId = (await execArgv(ctx, name, ["test", "-s", `${RELAY_DIR}/app-id`])).code === 0;
    return { relay: true, key, appId, repositories };
  } catch (e) {
    // Un hôte sans relais (Incus trop ancien, forge setup pas passé) : l'étape suivante est de le dire, pas d'échouer.
    if (!(e instanceof ForgeError)) throw e;
    return { relay: false, key: false, appId: false, problem: e.message, repositories };
  }
}
