// forge project, entrée « contributor mode » : le parcours interactif du mode contributeur (T-81), de bout en bout par les
// verbes du protocole `contributor.*` (la console fera le même parcours). Il lit où en est l'hôte (`contributor.state`) et
// reprend à la première étape non faite : le lien de création (tant que la clé n'est pas là), la clé, l'identifiant de l'App,
// « prêt ? », le drapeau du dépôt. Une étape faite n'est pas refaite. La clé n'est lue que dans le fichier que l'humain
// nomme, part dans les paramètres de `contributor.key` et n'est ni affichée ni gardée ; le retrait demande avant d'effacer.
// Les sous-commandes scriptées (contributor-app.ts) restent la forme non interactive.
import type { Context } from "../../../../shared/src/system/context.ts";
import { ForgeError } from "../../../../shared/src/system/context.ts";
import { isOrganisation } from "../../../../shared/src/contributor/app-link.ts";
import { printableText } from "../../../../shared/src/safe-text/printable.ts";
import type { Result } from "../../../../shared/src/workstation-api/verbs.ts";
import { request } from "../../services/host/answered.ts";
import { readCapabilities, requireCapability } from "../../services/host/capability.ts";
import type { LaptopHost } from "../../services/host/state.ts";
import { readKeyFile } from "./contributor-app.ts";

const VERBS = ["contributor.state", "contributor.link", "contributor.key", "contributor.check", "contributor.set", "contributor.remove"];
const APP_ID = /^[0-9]{1,20}$/;

type State = Result<"contributor.state">;

const stop = (a: string | null): boolean => a === null || a.trim() === "";

function refusalLines(ctx: Context, refusals: { cause: string; remedy: string }[] | undefined): void {
  for (const r of refusals ?? []) {
    ctx.out(`- ${printableText(r.cause)}`);
    ctx.out(`  To fix: ${printableText(r.remedy)}`);
  }
}

// Le lien de création, puis la clé que l'humain a téléchargée : seulement tant que l'hôte n'a pas la clé.
async function stepKey(ctx: Context, host: LaptopHost): Promise<boolean> {
  const org = await ctx.prompt.ask("GitHub organisation of your repositories, to get the App's creation link (empty to stop)");
  if (stop(org)) return false;
  if (!isOrganisation(org!.trim())) { ctx.err(`${printableText(org!.trim())} is not a GitHub organisation name, such as my-company.`); return false; }
  const link = await request(ctx, host, "contributor.link", { organisation: org!.trim(), hostName: host.name });
  ctx.out(`Create the App in ${org!.trim()}, from this link (the form arrives filled in; read it, change the name if you like):`);
  ctx.out("");
  ctx.out(printableText(link!.link));
  ctx.out("");
  ctx.out("Then, on GitHub: validate the form, 'Generate a private key' (a .pem file is downloaded), and 'Install App' on the repositories of the contributor mode only.");
  for (;;) {
    const file = await ctx.prompt.ask("Path of the downloaded .pem file (empty to stop: forge project resumes here)");
    if (stop(file)) return false;
    let key: string;
    try { key = readKeyFile(file!.trim()); } catch (e) { ctx.err(e instanceof ForgeError ? e.message : "cannot read that file"); continue; }
    await request(ctx, host, "contributor.key", { key });
    ctx.out(`The key is on ${host.name}, in its relay container. It was not shown, and it is not kept anywhere else.`);
    ctx.out(`Delete the file you downloaded: ${file!.trim()}`);
    return true;
  }
}

async function stepAppId(ctx: Context): Promise<string | null> {
  for (;;) {
    const id = await ctx.prompt.ask("The App's id, a number (on its GitHub page, 'About'; empty to stop)");
    if (stop(id)) return null;
    if (APP_ID.test(id!.trim())) return id!.trim();
    ctx.err("The App's id is a number.");
  }
}

// Mettre un dépôt en mode contributeur : chaque étape se lit de l'état, et ne se refait pas.
async function turnOn(ctx: Context, host: LaptopHost, name: string): Promise<number> {
  let s = (await request(ctx, host, "contributor.state", {}))!;
  const repo = s.repositories[name];
  if (repo.contributor) { ctx.out(`${name} is already in contributor mode.`); return 0; }
  if (!s.key && !(await stepKey(ctx, host))) { ctx.out("Stopped before the key arrived: run forge project again to resume."); return 1; }
  s = (await request(ctx, host, "contributor.state", {}))!;
  // L'identifiant de l'App ne se redemande pas quand l'hôte le retient déjà.
  let appId: string | undefined;
  if (!s.appId) {
    const id = await stepAppId(ctx);
    if (id === null) { ctx.out("Stopped before the App's id: run forge project again to resume."); return 1; }
    appId = id;
  }
  for (;;) {
    const check = (await request(ctx, host, "contributor.check", {
      repository: repo.repo, ...(repo.base === null ? {} : { branch: repo.base }), ...(appId === undefined ? {} : { appId }),
    }))!;
    if (check.ready && check.refusals.length === 0) { ctx.out(`${name} is ready: the App is installed and the branch requires a pull request the App cannot bypass.`); break; }
    ctx.out(`${name} is not ready:`);
    refusalLines(ctx, check.refusals);
    if ((await ctx.prompt.pick("Fix it on GitHub, then", ["check again", "stop"])) !== 1) {
      ctx.out(`${name} stays as it is: run forge project again to resume at this check.`);
      return 1;
    }
  }
  const set = (await request(ctx, host, "contributor.set", { repository: name, action: "on", ...(appId === undefined ? {} : { appId }) }))!;
  if (!set.contributor) {
    ctx.out(`${name} stays as it is.`);
    if (set.blocked?.length) ctx.out(`  ${set.blocked.map(printableText).join(", ")} still in pr-review: merge or close its pull requests, then run this again.`);
    refusalLines(ctx, set.refusals);
    return 1;
  }
  ctx.out(`${name} is in contributor mode: the team publishes its own pull requests with the App (nothing is published yet).`);
  return 0;
}

async function turnOff(ctx: Context, host: LaptopHost, name: string): Promise<number> {
  await request(ctx, host, "contributor.set", { repository: name, action: "off" });
  ctx.out(`${name} is back to delivery by you: forge ship.`);
  return 0;
}

// Le retrait demande d'abord, en disant ce qui part ; un non ne fait rien.
async function remove(ctx: Context, host: LaptopHost, s: State): Promise<number> {
  const on = Object.entries(s.repositories).filter(([, r]) => r.contributor).map(([n]) => n);
  ctx.out(`Removing the mode erases the App's key from ${host.name}${on.length > 0 ? ` and puts back to delivery by you: ${on.join(", ")}` : ""}.`);
  if ((await ctx.prompt.confirm("Erase the key and remove the contributor mode?")) !== true) { ctx.out("Nothing was changed."); return 1; }
  const r = (await request(ctx, host, "contributor.remove", { confirm: true }))!;
  ctx.out(`The key is erased from ${host.name}.${r.repositories.length > 0 ? ` Back to delivery by you: ${r.repositories.map(printableText).join(", ")}.` : ""}`);
  ctx.out("On GitHub, uninstall the App (and delete its key there): forge cannot revoke it for you.");
  return 0;
}

export async function contributorJourney(ctx: Context, host: LaptopHost): Promise<number> {
  const caps = await readCapabilities(ctx, host);
  for (const v of VERBS) requireCapability(caps, v, "the contributor mode's guided steps");
  for (;;) {
    const s = (await request(ctx, host, "contributor.state", {}))!;
    if (!s.relay) { ctx.err(`${host.name} has no relay container yet${s.problem ? `: ${printableText(s.problem)}` : ""}. On the host, run: forge-host setup --relay`); return 1; }
    const names = Object.keys(s.repositories);
    ctx.out(`Contributor mode on ${host.name}: key ${s.key ? "received" : "not received"}; ${names.map((n) => `${n} ${s.repositories[n].contributor ? "contributor" : "by you"}`).join(", ")}.`);
    const items = ["put a repository in contributor mode", "put a repository back to delivery by you", ...(s.key || names.some((n) => s.repositories[n].contributor) ? ["remove the mode (erase the App's key)"] : []), "nothing"];
    const i = await ctx.prompt.pick("What do you want to do?", items);
    if (i === null || i === items.length) return 0;
    if (items[i - 1].startsWith("remove")) { await remove(ctx, host, s); continue; }
    const pickFrom = names.filter((n) => s.repositories[n].contributor === (i === 2));
    if (pickFrom.length === 0) { ctx.out(i === 2 ? "No repository is in contributor mode." : "Every repository is already in contributor mode."); continue; }
    const j = await ctx.prompt.pick("Which repository?", pickFrom);
    if (j === null) continue;
    await (i === 1 ? turnOn(ctx, host, pickFrom[j - 1]) : turnOff(ctx, host, pickFrom[j - 1]));
  }
}
