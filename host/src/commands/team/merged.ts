// Les gestes de l'humain sur un ticket, au canal réservé (T-220 : l'ancien `forge team merged`, qui ne prouvait rien, est retiré : `merge-ticket` et `pr-states` prouvent).
import type { Context } from "../../../../shared/src/system/context.ts";
import { ForgeError } from "../../../../shared/src/system/context.ts";
import { RELAUNCH_MAX } from "../../../../shared/src/ticket/relaunch.ts";
import { humanClient, requireTicketId } from "../../workstation-api/control.ts";
import { PILOT_DOWN, pausedLine, resumedLine } from "../../workstation-api/ticket-workflow.ts";
import { queuePilotLine } from "../../services/sessions/pilot-notice.ts";
import { sessionState } from "../../services/sessions/hc-session.ts";
import { CONTROL } from "../../services/project/project.ts";

// forge team pause-ticket <ticket> | resume-ticket <ticket> (hôte, T-145) : mettre un ticket en pause, ou le reprendre, au canal réservé de
// l'humain. Pas la pause d'un exécuteur (`forge team pause <exécuteur>`). La réponse est une ligne JSON ; `pilot` dit si la
// session du Pilote, quand elle tourne, a reçu la ligne fixe qui l'en informe (`told`, `not told`, ou `null` : rien à dire,
// geste rejoué ou Pilote arrêté, qui lit la pause dans sa boîte de réception). Un échec de la ligne ne défait pas le geste.
export async function pauseTicketCommand(ctx: Context, a: string | undefined, pause: boolean): Promise<number> {
  const id = requireTicketId(a);
  const r = await humanClient(ctx, { op: pause ? "pause-ticket" : "resume-ticket", id });
  if (r.code !== 0) return r.code;
  let reply: Record<string, unknown>;
  try {
    reply = JSON.parse(r.reply) as Record<string, unknown>;
  } catch {
    ctx.out(r.reply);
    return 0;
  }
  let pilot: "told" | "not told" | null = null;
  if (reply.already === false) {
    try {
      if (!PILOT_DOWN.includes(await sessionState(ctx, CONTROL))) {
        pilot = queuePilotLine(pause ? pausedLine(id) : resumedLine(id)) === "told" ? "told" : "not told";
      }
    } catch {
      pilot = "not told";
    }
  }
  ctx.out(JSON.stringify({ ...reply, pilot }));
  return 0;
}

// forge team chain-ticket <ticket> on|off [confirm] (hôte, T-134) : l'option « enchaîner » du ticket, au canal réservé
// de l'humain. Sans `confirm`, une lecture : la réponse (une ligne JSON) dit l'effet et le prix du geste ; avec, il le fait.
export async function chainTicketCommand(ctx: Context, a: string | undefined, setting: string | undefined, word: string | undefined): Promise<number> {
  const id = requireTicketId(a);
  if ((setting !== "on" && setting !== "off") || (word !== undefined && word !== "confirm")) {
    throw new ForgeError(`forge team chain-ticket takes a ticket, on or off and, to do it, confirm: forge team chain-ticket ${id} on confirm`);
  }
  const r = await humanClient(ctx, { op: "chain-ticket", id, chain: setting === "on", ...(word === "confirm" ? { confirm: true } : {}) });
  if (r.code === 0) ctx.out(r.reply);
  return r.code;
}

// forge team pass-ticket <ticket> on|off [confirm] (hôte, T-134) : « faire passer maintenant », au canal réservé de l'humain. Sans
// `confirm`, une lecture : la réponse (une ligne JSON) dit l'effet du geste et la mission qu'il interromprait ; avec, il le fait.
export async function passTicketCommand(ctx: Context, a: string | undefined, setting: string | undefined, word: string | undefined): Promise<number> {
  const id = requireTicketId(a);
  if ((setting !== "on" && setting !== "off") || (word !== undefined && word !== "confirm")) {
    throw new ForgeError(`forge team pass-ticket takes a ticket, on or off and, to do it, confirm: forge team pass-ticket ${id} on confirm`);
  }
  const r = await humanClient(ctx, { op: "pass-ticket", id, pass: setting === "on", ...(word === "confirm" ? { confirm: true } : {}) });
  if (r.code === 0) ctx.out(r.reply);
  return r.code;
}

// forge team merge-ticket <ticket> [confirm] (hôte, T-72) : « ce ticket est fusionné », dans tout état où du code
// vit. Le canal réservé vérifie dans le dépôt de l'hôte que chaque branche est dans le socle, jamais sur la parole
// du poste. Sans `confirm`, une lecture : sa réponse (une ligne JSON) dit ce que le geste défait. Avec, il le fait.
// Un refus nomme la branche qui n'est pas dans le socle ; le message sort sur stderr, le code est celui du canal.
const MERGE_TICKET_MS = 100_000;

// T-220 : un branche que l'hôte ne sait pas prouver ne se ferme que sur la parole de l'humain : `confirm word`, après avoir lu la raison.
export async function mergeTicketCommand(ctx: Context, a: string | undefined, word: string | undefined, onMyWord?: string): Promise<number> {
  const id = requireTicketId(a);
  if ((word !== undefined && word !== "confirm") || (onMyWord !== undefined && (word !== "confirm" || onMyWord !== "word"))) {
    throw new ForgeError(`forge team merge-ticket takes a ticket and, to do it, confirm: forge team merge-ticket ${id} confirm`);
  }
  const r = await humanClient(ctx, { op: "merge-ticket", id, ...(word === "confirm" ? { confirm: true } : {}), ...(onMyWord === "word" ? { word: true } : {}) }, MERGE_TICKET_MS);
  if (r.code === 0) ctx.out(r.reply);
  return r.code;
}

// forge team accept-ticket <ticket> [<verdict> confirm] (hôte, T-155) : « accepter malgré le refus de la QA », au canal réservé de
// l'humain. Sans `confirm`, une lecture : l'évènement du dernier verdict et ses défauts. Avec, et le verdict lu, il accepte ; le
// canal refuse (`stale`) si ce n'est plus le dernier verdict. Ni le Pilote ni un exécuteur ne l'ont (le verbe n'est que dans le jeu de l'humain).
export async function acceptTicketCommand(ctx: Context, a: string | undefined, verdict: string | undefined, word: string | undefined): Promise<number> {
  const id = requireTicketId(a);
  if (verdict === undefined && word === undefined) {
    const r = await humanClient(ctx, { op: "accept-refusal", id });
    if (r.code === 0) ctx.out(r.reply);
    return r.code;
  }
  if (word !== "confirm" || verdict === undefined || !/^[1-9][0-9]{0,15}$/.test(verdict)) {
    throw new ForgeError(`forge team accept-ticket takes a ticket and, to accept, the verdict you read and confirm: forge team accept-ticket ${id} <verdict> confirm`);
  }
  const r = await humanClient(ctx, { op: "accept-refusal", id, verdict: Number(verdict), confirm: true });
  if (r.code === 0) ctx.out(r.reply);
  return r.code;
}

// forge team relaunch-ticket <ticket> (hôte, T-155) : « relancer avec une consigne » sur un ticket « à vous » après trois refus de la
// QA, au canal réservé de l'humain, la consigne sur stdin. Ni le Pilote ni un exécuteur ne l'ont (le verbe n'est que dans le jeu de
// l'humain) ; le canal vérifie l'état du ticket et refuse sinon, avec `phase`.
export async function relaunchTicketCommand(ctx: Context, a: string | undefined, stdin: () => Promise<string>): Promise<number> {
  const id = requireTicketId(a);
  const text = (await stdin()).replace(/\n+$/, "");
  if (text.trim() === "") throw new ForgeError(`forge team relaunch-ticket ${id} reads the instruction on stdin: say what you want to see tried`);
  if (Buffer.byteLength(text, "utf8") > RELAUNCH_MAX) throw new ForgeError(`the instruction is longer than ${RELAUNCH_MAX} bytes`);
  const r = await humanClient(ctx, { op: "relaunch-ticket", id, text });
  if (r.code === 0) ctx.out(r.reply);
  return r.code;
}
