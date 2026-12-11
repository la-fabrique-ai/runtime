// Le Pilote dans la boucle de forge (design de la petite CLI, §5) : les dix derniers messages, puis
// lui écrire (pilot.send, lié à la conversation qui vient d'être lue), relire, revenir ; le démarrer
// quand sa session ne tourne pas (pilot.start). La boucle ne lui passe jamais le terminal :
// `forge pilot <ticket>` reste la commande qui s'y attache.
import type { Context } from "../../../../shared/src/system/context.ts";
import { printableText } from "../../../../shared/src/safe-text/printable.ts";
import { pilotSessionAbsent, type SessionState } from "../../../../shared/src/workstation-api/pilot-conversation.ts";
import { UNKNOWN_OUTCOMES } from "../../services/host/answered.ts";
import { callHost } from "../../services/host/rpc-client.ts";
import type { LaptopHost } from "../../services/host/state.ts";
import type { Leave } from "./ticket.ts";

const p = (s: string) => printableText(s);

export async function pilotMenu(ctx: Context, host: LaptopHost): Promise<Leave> {
  for (;;) {
    const read = await callHost(ctx, host, "pilot.messages", {});
    let entries: string[];
    let conversation: string | undefined;
    if (!read.ok) {
      ctx.err(`${read.error.code}: ${p(read.error.message)}`);
      entries = ["Refresh", "Back"];
    } else {
      const d = read.data;
      for (const m of d.messages.slice(-10)) ctx.out(`${m.at.slice(0, 16).replace("T", " ")}  ${p(m.who)}: ${p(m.text)}`);
      conversation = d.conversation;
      if (pilotSessionAbsent(d.session as SessionState)) {
        ctx.out(`The Pilot is not running (${p(d.session)}).`);
        entries = ["Start the Pilot", "Back"];
      } else {
        if (d.messages.length === 0) ctx.out(`The Pilot: ${p(d.session)}, no message yet.`);
        entries = [...(d.accepts ? ["Write to the Pilot"] : []), "Refresh", "Back"];
      }
    }
    const n = await ctx.prompt.pick("Pilot", entries);
    if (n === null) return "back"; // Ctrl-C or Esc: one level up
    const chosen = entries[n - 1]!;
    if (chosen === "Back") return "back";
    if (chosen === "Write to the Pilot") await write(ctx, host, conversation);
    if (chosen === "Start the Pilot") await start(ctx, host);
  }
}

async function write(ctx: Context, host: LaptopHost, conversation: string | undefined): Promise<void> {
  const text = await ctx.prompt.ask("To the Pilot");
  if (text === null || text.trim() === "") {
    ctx.out("Nothing sent.");
    return;
  }
  const a = await callHost(ctx, host, "pilot.send", { text, ...(conversation === undefined ? {} : { conversation }) });
  if (a.ok) {
    ctx.out("Sent to the Pilot.");
    for (const w of a.data.warnings ?? []) ctx.out(`  warning: ${p(w.message)}`);
  } else if (UNKNOWN_OUTCOMES.includes(a.error.code)) {
    ctx.err(`${host.name} did not say whether the message was sent (${p(a.error.message)}): read the conversation before writing again.`);
  } else {
    ctx.err(`${a.error.code}: ${p(a.error.message)}`);
  }
}

async function start(ctx: Context, host: LaptopHost): Promise<void> {
  const a = await callHost(ctx, host, "pilot.start", {});
  if (a.ok) {
    ctx.out(a.data.running ? "The Pilot is running." : "The Pilot was asked to start.");
    for (const w of a.data.warnings ?? []) ctx.out(`  warning: ${p(w.message)}`);
  } else {
    ctx.err(`${a.error.code}: ${p(a.error.message)}`);
  }
}
