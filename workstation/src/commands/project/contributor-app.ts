// forge project app-link <organisation> et forge project app-key <fichier> (mode contributeur,
// design 4.1) : le lien de création de l'App GitHub, prérempli, et la clé que l'humain a générée,
// envoyée à l'hôte par l'entrée de SSH. forge ne crée rien sur GitHub. La clé n'est jamais affichée,
// jamais un argument (le fichier est lu ici, son contenu va sur stdin de la commande de l'hôte), et
// aucune sortie ni erreur de ce fichier ne la reprend. Le parcours interactif complet (le réglage du
// dépôt, « prêt ? ») vient avec le réglage par dépôt ; ces deux gestes sont ses étapes.
import { lstatSync, readFileSync } from "node:fs";
import { ForgeError, type Context } from "../../../../shared/src/system/context.ts";
import { appCreationLink, appName, isOrganisation } from "../../../../shared/src/contributor/app-link.ts";
import { REPO_NAME } from "../../../../shared/src/config/project-config.ts";
import { printableText } from "../../../../shared/src/safe-text/printable.ts";
import { hostLine } from "../../services/host/host-line.ts";
import { readCapabilities, requireCapability } from "../../services/host/capability.ts";
import { selectHost } from "../../services/host/state.ts";

export type AppOptions = { host?: string; json?: boolean; appId?: string; branch?: string; yes?: boolean };

const USAGE = "forge project app-link <organisation> | forge project app-key <key-file> | forge project app-check <owner>/<name> [--branch <name>] [--app-id <number>] | forge project contributor <repository> on|off [--app-id <number>] | forge project app-remove [--yes]   [--host <name>]";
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

// Le fichier de la clé, lu ici : jamais un lien suivi ni un fichier géant, et aucune erreur ne reprend son contenu.
export function readKeyFile(file: string): string {
  try {
    const st = lstatSync(file);
    if (!st.isFile()) throw new ForgeError(`${file} is not a regular file`);
    if (st.size > KEY_FILE_MAX) throw new ForgeError(`${file} is far too large to be a GitHub App key`);
    return readFileSync(file, "utf8");
  } catch (e) {
    throw new ForgeError(e instanceof ForgeError ? e.message : `cannot read ${file}`);
  }
}

export async function appKey(ctx: Context, file: string | undefined, opts: AppOptions): Promise<number> {
  if (file === undefined) throw new ForgeError(`forge project app-key takes the .pem file GitHub downloaded.\n${USAGE}`);
  const pem = readKeyFile(file);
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

// forge project contributor <dépôt> on|off : le réglage par dépôt (design 4.8). Activer passe par la
// vérification « prêt ? » de l'hôte (la même que app-check, sur le dépôt et la base de la config) : un refus
// dit sa cause et son remède, et rien ne change. Désactiver remet la livraison par l'humain.
export async function contributorSetting(ctx: Context, name: string | undefined, state: string | undefined, opts: AppOptions): Promise<number> {
  if (name === undefined || !REPO_NAME.test(name) || (state !== "on" && state !== "off")) {
    throw new ForgeError(`forge project contributor takes a repository of the project and on or off.\n${USAGE}`);
  }
  const host = await selectHost(ctx, opts.host);
  requireCapability(await readCapabilities(ctx, host), "contributor.setting", "the contributor mode's per-repository setting");
  const request = JSON.stringify({ action: state, repository: name, ...(opts.appId === undefined ? {} : { appId: opts.appId }) });
  const { raw, value } = await hostLine(ctx, host, ["contributor"], request);
  const refusals = Array.isArray(value.refusals) ? value.refusals : [];
  const blocked = Array.isArray(value.blocked) ? value.blocked.map((t) => printableText(String(t))) : [];
  const on = value.contributor === true;
  if (opts.json) {
    ctx.out(raw);
    return on === (state === "on") ? 0 : 1;
  }
  if (state === "off") {
    ctx.out(`${name} is back to delivery by you: forge ship.`);
    return 0;
  }
  if (blocked.length > 0) {
    ctx.out(`${name} stays as it is: ${blocked.join(", ")} ${blocked.length === 1 ? "is" : "are"} in pr-review, delivered by you; ${blocked.length === 1 ? "it ends" : "they end"} the way ${blocked.length === 1 ? "it was" : "they were"} delivered.`);
    ctx.out("  To fix: merge or close its pull requests, then run this again.");
    return 1;
  }
  if (!on) {
    ctx.out(`${name} is not ready for contributor mode, and stays as it is:`);
    for (const r of refusals) {
      const o = typeof r === "object" && r !== null ? (r as Record<string, unknown>) : {};
      ctx.out(`- ${printableText(String(o.cause ?? "unknown"))}`);
      ctx.out(`  To fix: ${printableText(String(o.remedy ?? "run the check again"))}`);
    }
    return 1;
  }
  ctx.out(`${name} is in contributor mode: the team publishes its own pull requests with the App (nothing is published yet).`);
  return 0;
}

// forge project app-remove : retirer le mode (design 4.1). Il demande avant ; sans réponse ou sur un non, rien
// ne se fait. L'hôte remet chaque dépôt dans la livraison par l'humain, puis efface la clé ; la révocation
// côté GitHub reste le geste de l'humain, que forge dit.
export async function appRemove(ctx: Context, opts: AppOptions): Promise<number> {
  const host = await selectHost(ctx, opts.host);
  requireCapability(await readCapabilities(ctx, host), "contributor.setting", "the contributor mode's per-repository setting");
  if (opts.yes !== true && (await ctx.prompt.confirm(`Erase the App's key from ${host.name} and put every repository back to delivery by you?`)) !== true) {
    ctx.out("Nothing was changed.");
    return 1;
  }
  const { raw, value } = await hostLine(ctx, host, ["contributor"], JSON.stringify({ action: "remove" }));
  if (value.removed !== true) throw new ForgeError(`${host.name} did not confirm the removal`);
  if (opts.json) {
    ctx.out(raw);
    return 0;
  }
  const names = Array.isArray(value.repositories) ? value.repositories.map((n) => printableText(String(n))) : [];
  ctx.out(`The key is erased from ${host.name}.${names.length > 0 ? ` Back to delivery by you: ${names.join(", ")}.` : ""}`);
  ctx.out("On GitHub, uninstall the App (and delete its key there): forge cannot revoke it for you.");
  return 0;
}

export async function cmdContributorApp(ctx: Context, sub: string, rest: string[], opts: AppOptions): Promise<number> {
  if (sub === "contributor") {
    if (rest.length > 2) throw new ForgeError(USAGE);
    return contributorSetting(ctx, rest[0], rest[1], opts);
  }
  if (sub === "app-remove") {
    if (rest.length > 0) throw new ForgeError(USAGE);
    return appRemove(ctx, opts);
  }
  if (rest.length > 1) throw new ForgeError(USAGE);
  if (sub === "app-link") return appLink(ctx, rest[0], opts);
  return sub === "app-check" ? appCheck(ctx, rest[0], opts) : appKey(ctx, rest[0], opts);
}
