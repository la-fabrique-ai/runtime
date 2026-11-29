// `forge answer <ticket> <n>`, on the human's machine (briefs spec, §6.6): the
// human's answer to a request, through the orchestrator's reserved channel on
// the host (`forge team answer`), without the Pilot. The answer travels on
// standard input, never in an argv.
import { ForgeError, type Context } from "../context.ts";
import { printableText } from "../printable.ts";
import { readTicketWhole, Unreachable } from "../laptop/reading.ts";
import { remoteExec } from "../laptop/remote.ts";
import { selectHost } from "../laptop/state.ts";
import { isTicketId } from "../tickets/model.ts";

export type AnswerOptions = { host?: string; stdin?: () => Promise<string>; tty?: boolean };

async function readAll(): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const c of process.stdin) chunks.push(c as Buffer);
  return Buffer.concat(chunks).toString("utf8");
}

export async function cmdAnswer(ctx: Context, id: string | undefined, n: string | undefined, opts: AnswerOptions = {}): Promise<number> {
  if (!isTicketId(id) || n === undefined || !/^[1-9][0-9]{0,8}$/.test(n)) {
    throw new ForgeError("forge answer takes a ticket and a request number: forge answer <ticket> <n> < answer.md");
  }
  const tty = opts.tty ?? (opts.stdin === undefined && process.stdin.isTTY === true);
  const host = await selectHost(ctx, opts.host);
  try {
    // At a terminal, the request first, then the answer typed until end of input.
    if (tty) {
      const { reply } = await readTicketWhole(ctx, host, id);
      const r = reply.requests.find((x) => x.id === n);
      if (r === undefined) throw new ForgeError(`${id} has no request ${n}`);
      if (r.answer !== null) throw new ForgeError(`${id}'s request ${n} is already answered`);
      ctx.out(`${id}, request ${n} on ${r.subtask}:`);
      for (const l of printableText(r.text).replace(/\n$/, "").split("\n")) ctx.out(`  ${l}`);
      if (r.recommended !== null) ctx.out(`  recommended: ${printableText(r.recommended)}`);
      ctx.out("Your answer, then Ctrl-D:");
    }
    const text = await (opts.stdin ?? readAll)();
    if (text.trim() === "") throw new ForgeError("the answer is empty: nothing was sent");
    if (tty && (await ctx.prompt.pick(`Send this answer to ${id}, request ${n}?`, ["yes", "no"])) !== 1) {
      ctx.err("Nothing was sent.");
      return 1;
    }
    const r = await remoteExec(ctx, host, ["forge", "team", "answer", id, n], text);
    const said = printableText(r.stderr.trim());
    if (r.code === 1) throw new ForgeError(said || `${host.name} refused the answer`);
    if (r.code !== 0) throw new Unreachable(said || `${host.name} does not answer (exit code ${r.code})`);
    ctx.out(`${id}: request ${n} answered. The orchestrator takes it at its next turn.`);
    return 0;
  } catch (e) {
    if (!(e instanceof Unreachable)) throw e;
    ctx.err(e.message);
    return 2;
  }
}
