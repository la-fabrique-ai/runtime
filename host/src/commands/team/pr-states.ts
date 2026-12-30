// forge team pr-states <ticket> (hôte) : appelé par forge sync, les sous-tâches fusionnées sur stdin.
import type { Context } from "../../../../shared/src/system/context.ts";
import { ForgeError } from "../../../../shared/src/system/context.ts";
import { humanClient, requireTicketId } from "../../workstation-api/control.ts";

// `forge team pr-states <ticket>` : la liste JSON des sous-tâches fusionnées (ou
// `{merged, commits}`), sur stdin, au canal réservé ; une ligne `{"done": …}`.
export async function prStatesCommand(ctx: Context, raw: string | undefined, stdin: () => Promise<string>): Promise<number> {
  const id = requireTicketId(raw);
  let merged: unknown;
  try {
    merged = JSON.parse(await stdin());
  } catch {
    throw new ForgeError("forge team pr-states reads a JSON array of sub-task ids on stdin");
  }
  // Un tableau d'ids (forge sync d'avant), ou { merged, commits } (T-28) : les commits de fusion, que le
  // contrôle garde pour savoir que le miroir a la fusion.
  // T-239 : `prs`, ce que le poste a lu sur la pull request enregistrée ; le contrôle le refuse en entier s'il n'est pas celui du lien.
  let commits: unknown;
  let prs: unknown;
  if (typeof merged === "object" && merged !== null && !Array.isArray(merged)) {
    ({ commits, prs } = merged as { commits?: unknown; prs?: unknown });
    merged = (merged as { merged?: unknown }).merged;
  }
  if (!Array.isArray(merged)) throw new ForgeError("forge team pr-states reads a JSON array of sub-task ids on stdin");
  // Un contrôle d'avant T-28 refuse le champ `commits` (« unknown field ») : l'hôte réessaie alors sans lui, les
  // ids seuls (contrat, règle 2). Le message du premier refus n'est rendu que s'il n'a pas donné lieu à ce réessai.
  const held: string[] = [];
  let r = await humanClient(commits === undefined ? ctx : { ...ctx, err: (l: string) => void held.push(l) }, { op: "pr-states", id, merged, ...(commits === undefined ? {} : { commits }), ...(prs === undefined ? {} : { prs }) });
  if (commits !== undefined && r.code === 1 && /unknown field commits/.test(r.reply)) {
    r = await humanClient(ctx, { op: "pr-states", id, merged, ...(prs === undefined ? {} : { prs }) });
  } else {
    for (const l of held) ctx.err(l);
  }
  if (r.code !== 0) return r.code;
  let done: unknown;
  let unproven: string[] = [];
  let why: Record<string, string> = {};
  let leftover: unknown;
  try {
    const a = JSON.parse(r.reply) as { done?: unknown; unproven?: unknown; why?: unknown; leftover?: unknown };
    leftover = a.leftover;
    done = a.done;
    // Optional: the sub-tasks the orchestrator did not find proven in the host's base (a control from before sends none).
    if (Array.isArray(a.unproven)) unproven = a.unproven.filter((x): x is string => typeof x === "string");
    // T-220, optional: for each of them, the sentence of the refusal (which branch, against which base, what is missing).
    if (typeof a.why === "object" && a.why !== null && !Array.isArray(a.why)) {
      why = Object.fromEntries(Object.entries(a.why).filter(([k, v]) => unproven.includes(k) && typeof v === "string"));
    }
  } catch {}
  if (typeof done !== "boolean") {
    ctx.err("the reserved channel answered something unreadable");
    return 2;
  }
  // T-239, optional: the work of the team a merged pull request did not carry, by sub-task (the control's own object, passed on).
  const left = typeof leftover === "object" && leftover !== null && !Array.isArray(leftover) && Object.keys(leftover).length > 0 ? { leftover } : {};
  ctx.out(JSON.stringify({ done, ...(unproven.length > 0 ? { unproven, ...(Object.keys(why).length > 0 ? { why } : {}) } : {}), ...left }));
  return 0;
}
