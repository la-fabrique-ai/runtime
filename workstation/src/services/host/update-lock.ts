// Le verrou de l'hôte d'une mise à jour ou d'une installation (T-241.2, capacité `host.update-lock`) : `forge update` et
// `forge install --host` le prennent avant leur premier geste sur l'hôte, le rendent à la fin (réussite, échec ou interruption),
// et refusent de commencer quand un autre poste le tient. Pris et rendu par la commande de l'hôte `forge-host team update-lock`,
// par SSH, comme les gestes de l'humain. Un hôte sans la capacité (ou qui ne répond pas à hello) n'a pas de verrou : la commande
// se comporte comme avant.
//
// FICHIER CRITIQUE : ce qui est envoyé à l'hôte. Le nom du poste est du texte de ce poste (le nom de la machine, ramené à des
// mots simples) : jamais une clé, un chemin ni une adresse.
import { hostname } from "node:os";
import { ForgeError, type Context } from "../../../../shared/src/system/context.ts";
import { printableText } from "../../../../shared/src/safe-text/printable.ts";
import { closeAdminConnections } from "./admin-connection.ts";
import { askHello, hostHas } from "./capability.ts";
import { remoteExec } from "./remote.ts";
import type { LaptopHost } from "./state.ts";

export const UPDATE_LOCK_CAPABILITY = "host.update-lock";

export type HostLock = { release: () => Promise<void> };
const NONE: HostLock = { release: async () => {} };

/** Le nom de ce poste tel que l'hôte le garde : des mots simples, 64 caractères au plus. */
export function stationName(raw: string = hostname()): string {
  const clean = raw.replace(/[^A-Za-z0-9._ -]/g, "-").replace(/^[^A-Za-z0-9]+/, "").slice(0, 64);
  return clean === "" ? "a computer" : clean;
}

type Lock = { station: string; kind: string; since: string; until: string };
const isLock = (v: unknown): v is Lock => typeof v === "object" && v !== null
  && ["station", "kind", "since", "until"].every((k) => typeof (v as Record<string, unknown>)[k] === "string");

const call = async (ctx: Context, host: LaptopHost, verb: "take" | "release", body: object): Promise<Record<string, unknown>> => {
  const r = await remoteExec(ctx, host, ["forge-host", "team", "update-lock", verb], JSON.stringify(body));
  let v: unknown;
  try { v = JSON.parse(r.stdout.trim().split("\n").at(-1) ?? ""); } catch { v = null; }
  if (r.code !== 0 || typeof v !== "object" || v === null) {
    throw new ForgeError(`${host.name}'s update lock did not answer (${verb}): ${printableText(r.stderr.trim()).slice(0, 200) || `exit code ${r.code}`}`);
  }
  return v as Record<string, unknown>;
};

/**
 * Prend le verrou de l'hôte pour `kind`. Rend de quoi le rendre ; lève (ForgeError) quand un autre le tient, avec depuis quand.
 * Sans la capacité, rend un verrou qui ne fait rien.
 */
export async function takeHostLock(
  ctx: Context, host: LaptopHost, kind: "update" | "install", station: string = stationName(),
): Promise<HostLock> {
  const hello = await askHello(ctx, host);
  if (hello.state !== "answered" || !hostHas({ capabilities: hello.capabilities }, UPDATE_LOCK_CAPABILITY)) return NONE;
  const a = await call(ctx, host, "take", { station, kind });
  if (a.taken !== true) {
    if (!isLock(a.held)) throw new ForgeError(`${host.name}'s update lock answered something this machine does not read`);
    const h = a.held;
    const what = h.kind === "install" ? "an install" : "an update";
    throw new ForgeError(`${host.name} has ${what} under way from ${printableText(h.station)}, since ${printableText(h.since)}: nothing was changed. ` +
      `The hold ends by itself at ${printableText(h.until)} if that command was stopped.`);
  }
  const token = typeof a.token === "string" ? a.token : null;
  if (token === null) throw new ForgeError(`${host.name}'s update lock answered something this machine does not read`);
  let released = false;
  const release = async (): Promise<void> => {
    if (released) return;
    released = true;
    process.off("SIGINT", onSignal);
    process.off("SIGTERM", onSignal);
    try {
      await call(ctx, host, "release", { token });
    } catch (e) {
      // Le bail borne ce qui reste : dit, jamais une raison de changer l'issue de la commande.
      ctx.err(`NOTE: ${host.name}'s update lock could not be given back (${(e as Error).message}); it ends by itself.`);
    }
  };
  // Une interruption rend le verrou avant de quitter : la commande ne le tient pas jusqu'à la fin du bail.
  const onSignal = (signal: NodeJS.Signals): void => {
    void release().then(() => closeAdminConnections(ctx)).catch(() => {}).finally(() => process.exit(signal === "SIGINT" ? 130 : 143));
  };
  process.on("SIGINT", onSignal);
  process.on("SIGTERM", onSignal);
  return { release };
}
