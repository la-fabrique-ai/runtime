// forge preview forget <repository> : retire les variables de prévisualisation qu'un hôte garde pour un dépôt que le
// projet ne déclare plus (T-66, verbes preview-env.orphans et preview-env.forget). Le geste dit ce qui part (des
// comptes : jamais un nom de variable ni une valeur), demande un oui, et ne retire que cela ; un non ne retire rien.
import { ForgeError, type Context } from "../../../../shared/src/system/context.ts";
import { UsageError } from "../../../../shared/src/workstation-api/envelope.ts";
import { repositoryName } from "../../../../shared/src/workstation-api/preview-env.ts";
import { printableText } from "../../../../shared/src/safe-text/printable.ts";
import { callHost } from "../../services/host/rpc-client.ts";
import { selectHost } from "../../services/host/state.ts";

const plural = (n: number, w: string): string => `${n} ${w}${n === 1 ? "" : "s"}`;

export async function cmdPreviewForget(ctx: Context, repository: string | undefined, opts: { host?: string; yes?: boolean } = {}): Promise<number> {
  if (repository === undefined || !repositoryName.safeParse(repository).success) throw new UsageError("usage: forge preview forget <repository> [--yes] [--host <name>]");
  const host = await selectHost(ctx, opts.host);
  const listed = await callHost(ctx, host, "preview-env.orphans", {});
  if (!listed.ok) throw new ForgeError(`${host.name}: ${listed.error.message}`);
  const held = listed.data.orphans.find((o) => o.repository === repository);
  if (held === undefined) {
    const names = listed.data.orphans.map((o) => printableText(o.repository));
    ctx.err(`${host.name} keeps no preview variables for ${printableText(repository)}, a repository the project no longer has${names.length > 0 ? ` (it keeps them for: ${names.join(", ")})` : ""}.`);
    return 1;
  }
  const what = `${plural(held.files, "file")} and ${plural(held.vars, "variable")}`;
  if (opts.yes !== true && (await ctx.prompt.pick(`Remove the preview variables kept on ${host.name} for ${printableText(repository)} (${what}, the values with them; nothing else)?`, ["yes", "no"])) !== 1) {
    ctx.err("Nothing removed.");
    return 1;
  }
  const done = await callHost(ctx, host, "preview-env.forget", { repository });
  if (!done.ok) throw new ForgeError(`${host.name}: ${done.error.message}`);
  ctx.out(`${printableText(repository)}: removed ${plural(done.data.files, "file")} and ${plural(done.data.vars, "variable")} from ${host.name}.`);
  return 0;
}
