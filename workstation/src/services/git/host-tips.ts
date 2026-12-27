// Ce que l'hôte dit d'une livraison précédente (T-182) : pour une branche que cette machine n'a jamais livrée (pas de
// trace locale, refs/forge/shipped/agent/<tâche>), le dernier sommet signé qu'un poste de l'humain lui a dit avoir poussé.
// Une donnée comparée à ce que GitHub porte, jamais une consigne : un sommet de 40 chiffres hexadécimaux, rien d'autre
// n'est lu. Un hôte ancien ou muet, une réponse d'une autre forme : aucune preuve, comme avant ; jamais une erreur de plus.
// Fichier critique : ce que cette machine tient pour « livré par l'humain » décide de ce qu'un push remplace.
import type { Context } from "../../../../shared/src/system/context.ts";
import { hostHas, readCapabilities } from "../host/capability.ts";
import { remoteExec } from "../host/remote.ts";
import type { LaptopHost } from "../host/state.ts";

export const SHIPPED_TIP_CAPABILITY = "git.shipped-tip";
export const TIP_SHA = /^[0-9a-f]{40}$/;
const BRANCH = /^agent\/[A-Z][A-Z0-9]*-[1-9][0-9]{0,8}\.[1-9][0-9]{0,8}$/;

// La réponse de `forge-host team shipped-tips` : {tips: {<branche>: {tip, at}}}, seulement des branches demandées. Toute
// autre forme (un champ de plus, une branche qu'on n'a pas demandée, un sommet qui n'est pas de 40 chiffres) : null.
export function parseHostTips(text: string, asked: string[]): Map<string, string> | null {
  let v: unknown;
  try {
    v = JSON.parse(text);
  } catch {
    return null;
  }
  if (typeof v !== "object" || v === null || Array.isArray(v) || Object.keys(v).length !== 1) return null;
  const tips = (v as { tips?: unknown }).tips;
  if (typeof tips !== "object" || tips === null || Array.isArray(tips)) return null;
  const out = new Map<string, string>();
  for (const [branch, e] of Object.entries(tips)) {
    if (!asked.includes(branch) || !BRANCH.test(branch) || typeof e !== "object" || e === null || Array.isArray(e)) return null;
    const { tip, at } = e as { tip?: unknown; at?: unknown };
    if (typeof tip !== "string" || !TIP_SHA.test(tip) || typeof at !== "string") return null;
    out.set(branch, tip);
  }
  return out;
}

// Le sommet que l'hôte garde pour chacune de ces branches ; vide quand il ne sait pas (capacité absente, hôte muet,
// réponse illisible). La capacité se demande par le contrôle commun : jamais un hôte ancien deviné à un message.
export async function askHostTips(
  ctx: Context, host: LaptopHost, branches: string[], hasCapability: () => Promise<boolean>,
): Promise<Map<string, string>> {
  const asked = branches.filter((b) => BRANCH.test(b));
  if (asked.length === 0 || !(await hasCapability())) return new Map();
  try {
    const r = await remoteExec(ctx, host, ["forge-host", "team", "shipped-tips"], JSON.stringify(asked));
    if (r.code !== 0 || r.timedOut) return new Map();
    return parseHostTips(r.stdout.trim(), asked) ?? new Map();
  } catch {
    return new Map();
  }
}

// « Cet hôte a-t-il la capacité ? », lu une fois : un hôte qui ne répond pas à hello est un hôte sans elle.
export function hostTipCapability(ctx: Context, host: LaptopHost): () => Promise<boolean> {
  let cached: Promise<boolean> | undefined;
  return () => (cached ??= readCapabilities(ctx, host).then((h) => hostHas(h, SHIPPED_TIP_CAPABILITY), () => false));
}

// T-198.2 : l'hôte garde le sommet d'une branche dès qu'elle est poussée, même quand le geste « livré » sera refusé ; il
// annonce ce comportement par cette capacité. Sans elle, rien n'est dit avant la fin de la livraison, comme avant.
export const TIP_ON_PUSH_CAPABILITY = "git.shipped-tip-on-refusal";
export function hostTipOnPushCapability(ctx: Context, host: LaptopHost): () => Promise<boolean> {
  let cached: Promise<boolean> | undefined;
  return () => (cached ??= readCapabilities(ctx, host).then((h) => hostHas(h, TIP_ON_PUSH_CAPABILITY), () => false));
}

// Dit à l'hôte le sommet signé qu'une branche vient de recevoir sur GitHub (un appel qui ne porte que des sommets). Un hôte
// sans la capacité, muet ou en erreur ne fait jamais échouer la livraison : le manque se dit sur la sortie d'erreur.
export async function tellPushedTip(
  ctx: Context, host: LaptopHost, ticket: string, branch: string, tip: string, hasCapability: () => Promise<boolean>,
): Promise<void> {
  if (!TIP_SHA.test(tip) || !BRANCH.test(branch) || !(await hasCapability())) return;
  try {
    const r = await remoteExec(ctx, host, ["forge-host", "team", "shipped", ticket], JSON.stringify({ tips: [{ branch, tip }] }));
    if (r.code !== 0 || r.timedOut) ctx.err(`the host was not told that ${branch} was pushed (${r.timedOut ? "no answer" : `exit code ${r.code}`}): it may not know this delivery's tip`);
  } catch {
    ctx.err(`the host was not told that ${branch} was pushed: it may not know this delivery's tip`);
  }
}
