// forge project app-link <organisation> et forge project app-key <fichier> (mode contributeur,
// design 4.1) : le lien de création de l'App GitHub, prérempli, et la clé que l'humain a générée,
// envoyée à l'hôte par l'entrée de SSH. forge ne crée rien sur GitHub. La clé n'est jamais affichée,
// jamais un argument (le fichier est lu ici, son contenu va sur stdin de la commande de l'hôte), et
// aucune sortie ni erreur de ce fichier ne la reprend. Le parcours interactif complet (le réglage du
// dépôt, « prêt ? ») vient avec le réglage par dépôt ; ces deux gestes sont ses étapes.
import { lstatSync, readFileSync } from "node:fs";
import { ForgeError, type Context } from "../../../../shared/src/system/context.ts";
import { appCreationLink, appName, isOrganisation } from "../../../../shared/src/contributor/app-link.ts";
import { printableText } from "../../../../shared/src/safe-text/printable.ts";
import { hostLine } from "../../services/host/host-line.ts";
import { readCapabilities, requireCapability } from "../../services/host/capability.ts";
import { selectHost } from "../../services/host/state.ts";

export type AppOptions = { host?: string; json?: boolean; appId?: string; branch?: string };

const USAGE = "forge project app-link <organisation> | forge project app-key <key-file> | forge project app-check <owner>/<name> [--branch <name>] [--app-id <number>]   [--host <name>]";
// Plus grand que n'importe quelle clé d'App : refusé avant de lire plus.
const KEY_FILE_MAX = 16 * 1024;

export async function appLink(ctx: Context, organisation: string | undefined, opts: AppOptions): Promise<number> {
  if (organisation === undefined || !isOrganisation(organisation)) {
    throw new ForgeError(`forge project app-link takes the GitHub organisation of your repositories, such as my-company.\n${USAGE}`);
  }
  const host = await selectHost(ctx, opts.host);
  const link = appCreationLink({ organisation, hostName: host.name });
  if (opts.json) {
    ctx.out(JSON.stringify({ version: 1, name: appName(host.name), link }));
    return 0;
  }
  ctx.out(`Create the App in ${organisation}, from this link (the form arrives filled in; read it, change the name if you like):`);
  ctx.out("");
  ctx.out(link);
  ctx.out("");
  ctx.out("Then, on GitHub: validate the form, 'Generate a private key' (a .pem file is downloaded), and 'Install App' on the repositories of the contributor mode only.");
  ctx.out(`Then give the key to ${host.name}: forge project app-key <the .pem file>`);
  return 0;
}

export async function appKey(ctx: Context, file: string | undefined, opts: AppOptions): Promise<number> {
  if (file === undefined) throw new ForgeError(`forge project app-key takes the .pem file GitHub downloaded.\n${USAGE}`);
  let pem: string;
  try {
    // Un lien suivi ou un fichier géant n'est pas une clé téléchargée.
    const st = lstatSync(file);
    if (!st.isFile()) throw new ForgeError(`${file} is not a regular file`);
    if (st.size > KEY_FILE_MAX) throw new ForgeError(`${file} is far too large to be a GitHub App key`);
    pem = readFileSync(file, "utf8");
  } catch (e) {
    throw new ForgeError(e instanceof ForgeError ? e.message : `cannot read ${file}`);
  }
  const host = await selectHost(ctx, opts.host);
  requireCapability(await readCapabilities(ctx, host), "contributor.relay-key", "the contributor mode's relay container");
  // La clé part sur l'entrée de SSH vers `forge-host team relay-key`, jamais dans un argument.
  const { value } = await hostLine(ctx, host, ["relay-key"], pem);
  if (value.installed !== true) throw new ForgeError(`${host.name} did not confirm the key`);
  if (opts.json) ctx.out(JSON.stringify({ version: 1, installed: true }));
  else {
    ctx.out(`The key is on ${host.name}, in its relay container. It was not shown, and it is not kept anywhere else.`);
    ctx.out(`Delete the file you downloaded: ${file}`);
  }
  return 0;
}

// forge project app-check <owner>/<name> : « ce dépôt est-il prêt ? ». L'hôte demande au service du
// conteneur relais, qui lit GitHub avec le jeton de l'App (il n'en sort pas) ; ici on lit seulement les
// refus, chacun avec sa cause et son remède. Code de sortie 0 : prêt ; 1 : au moins un refus.
const REPOSITORY = /^[A-Za-z0-9][A-Za-z0-9-]{0,38}\/[A-Za-z0-9._-]{1,100}$/;

export async function appCheck(ctx: Context, repository: string | undefined, opts: AppOptions): Promise<number> {
  if (repository === undefined || !REPOSITORY.test(repository)) {
    throw new ForgeError(`forge project app-check takes the repository as <owner>/<name>.\n${USAGE}`);
  }
  const host = await selectHost(ctx, opts.host);
  requireCapability(await readCapabilities(ctx, host), "contributor.relay-ready", "the contributor mode's readiness check");
  const request = JSON.stringify({ repository, ...(opts.branch === undefined ? {} : { branch: opts.branch }), ...(opts.appId === undefined ? {} : { appId: opts.appId }) });
  const { raw, value } = await hostLine(ctx, host, ["relay-ready"], request);
  const refusals = Array.isArray(value.refusals) ? value.refusals : [];
  const ready = value.ready === true && refusals.length === 0;
  if (opts.json) {
    ctx.out(raw);
    return ready ? 0 : 1;
  }
  const branch = typeof value.branch === "string" ? ` (branch ${printableText(value.branch)})` : "";
  if (ready) {
    ctx.out(`${repository}${branch} is ready: the App is installed with the closed list of permissions, and the branch requires a pull request with an approval that the App cannot bypass.`);
    return 0;
  }
  ctx.out(`${repository}${branch} is not ready:`);
  for (const r of refusals) {
    const o = typeof r === "object" && r !== null ? (r as Record<string, unknown>) : {};
    ctx.out(`- ${printableText(String(o.cause ?? "unknown"))}`);
    ctx.out(`  To fix: ${printableText(String(o.remedy ?? "run the check again"))}`);
  }
  return 1;
}

export async function cmdContributorApp(ctx: Context, sub: string, rest: string[], opts: AppOptions): Promise<number> {
  if (rest.length > 1) throw new ForgeError(USAGE);
  if (sub === "app-link") return appLink(ctx, rest[0], opts);
  return sub === "app-check" ? appCheck(ctx, rest[0], opts) : appKey(ctx, rest[0], opts);
}
