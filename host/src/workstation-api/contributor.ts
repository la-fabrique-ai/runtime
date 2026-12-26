// Le parcours du mode contributeur dans le protocole (T-81) : chaque étape réutilise le service qui porte déjà la commande
// de l'hôte (`forge team relay-key`, `relay-ready`, `contributor`), sans le dupliquer. La clé arrive dans les paramètres de
// `contributor.key`, sur l'entrée de `forge-host rpc` ; elle va au conteneur relais et ne revient dans aucune réponse, aucune
// erreur : une erreur de ces services dit ce qui ne va pas, jamais ce qui a été lu.
import { ForgeError, type Context } from "../../../shared/src/system/context.ts";
import type { ProjectConfig } from "../../../shared/src/config/project-config.ts";
import { appCreationLink, appName } from "../../../shared/src/contributor/app-link.ts";
import { RpcError } from "../../../shared/src/workstation-api/envelope.ts";
import type { Params, Result } from "../../../shared/src/workstation-api/verbs.ts";
import { configPath } from "../services/config/paths.ts";
import { contributorSetting } from "../services/relay/contributor.ts";
import { journeyState } from "../services/relay/journey.ts";
import { describeAnswer, repositoryReady, type ServiceOptions } from "../services/relay/ready.ts";
import { installKey } from "../services/relay/relay.ts";

// Un refus de l'hôte (le texte est le sien, il dit quoi faire) devient `refused` ; le reste reste `internal`.
async function refusing<T>(run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (e) {
    if (e instanceof ForgeError) throw new RpcError("refused", e.message);
    throw e;
  }
}

export const contributorState = (ctx: Context, p: ProjectConfig): Promise<Result<"contributor.state">> => journeyState(ctx, p);

export async function contributorLink(params: Params<"contributor.link">): Promise<Result<"contributor.link">> {
  return { name: appName(params.hostName), link: appCreationLink({ organisation: params.organisation, hostName: params.hostName }) };
}

export async function contributorKey(ctx: Context, params: Params<"contributor.key">): Promise<Result<"contributor.key">> {
  try {
    await installKey(ctx, params.key);
  } catch (e) {
    // Défense en profondeur : un échec dans le conteneur recopie son stderr (mustSucceed) ; rien de la clé n'en sort.
    if (!(e instanceof ForgeError)) throw e;
    const lines = params.key.split(/\r?\n/).filter((l) => l.length >= 8);
    throw new RpcError("refused", lines.reduce((m, l) => m.split(l).join("[redacted]"), e.message));
  }
  return { installed: true };
}

export async function contributorCheck(ctx: Context, params: Params<"contributor.check">, opts: { service?: ServiceOptions } = {}): Promise<Result<"contributor.check">> {
  const { repository, branch, appId } = params;
  return refusing(async () => describeAnswer(await repositoryReady(ctx,
    { repository, ...(branch === undefined ? {} : { branch }), ...(appId === undefined ? {} : { appId }) }, opts.service)));
}

export async function contributorSet(ctx: Context, p: ProjectConfig, params: Params<"contributor.set">, opts: { service?: ServiceOptions } = {}): Promise<Result<"contributor.set">> {
  if (!Object.hasOwn(p.repositories, params.repository)) throw new RpcError("not-found", `${params.repository} is not a repository of the project`);
  const req = params.action === "off"
    ? { action: "off" as const, repository: params.repository }
    : { action: "on" as const, repository: params.repository, ...(params.appId === undefined ? {} : { appId: params.appId }) };
  const r = await refusing(() => contributorSetting(ctx, configPath(), req, opts));
  if ("removed" in r) throw new RpcError("internal", "contributor.set answered a removal");
  return r;
}

export async function contributorRemove(ctx: Context): Promise<Result<"contributor.remove">> {
  const r = await refusing(() => contributorSetting(ctx, configPath(), { action: "remove" }));
  if (!("removed" in r)) throw new RpcError("internal", "contributor.remove did not remove");
  return r;
}
