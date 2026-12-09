// forge team studio-sync (hôte) : un passage du pont du Studio, maintenant (forge start).
import type { Context } from "../../../../shared/src/system/context.ts";
import type { ProjectConfig } from "../../../../shared/src/config/project-config.ts";
import { humanClient } from "../../workstation-api/control.ts";

// `forge team studio-sync` : une passe du pont du Studio tout de suite, par le
// canal réservé (forge start, avant d'ouvrir la console). Une ligne JSON :
// `configured`, `done` (la passe finie à temps), ses `problems`, et le jeu de
// briefs que le pont tient (`set`, ou null), que forge start rapatrie.
export async function studioSyncCommand(ctx: Context, p: ProjectConfig): Promise<number> {
  const set = p.briefs.studio?.set ?? p.tickets.studio?.briefs?.set ?? null;
  if (!p.tickets.studio) {
    ctx.out(JSON.stringify({ configured: false, done: true, problems: [], set: null }));
    return 0;
  }
  const r = await humanClient(ctx, { op: "studio-sync" });
  if (r.code !== 0) return r.code;
  let reply: { configured?: unknown; done?: unknown; problems?: unknown } = {};
  try {
    reply = JSON.parse(r.reply) as typeof reply;
  } catch {}
  const problems = Array.isArray(reply.problems) && reply.problems.every((x) => typeof x === "string") ? reply.problems : null;
  if (typeof reply.done !== "boolean" || problems === null) {
    ctx.err("the reserved channel answered something unreadable");
    return 2;
  }
  ctx.out(JSON.stringify({ configured: reply.configured !== false, done: reply.done, problems, set }));
  return 0;
}
