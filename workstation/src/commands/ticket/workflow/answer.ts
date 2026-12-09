// `forge answer <ticket> <n>`, on the human's machine (briefs spec, §6.6): the
// human's answer to a request, through the orchestrator's reserved channel on
// the host, without the Pilot: one request of the protocol, `request.answer`
// (docs/superpowers/specs/2026-12-06-host-rpc-design.md). The answer travels on
// standard input, never in an argv.
//
// A question of the Pilot on a ticket prepared on a screen (lot 4, §6) is
// answered with --revision (the one the screen saw) and --accept (its
// proposal) or --body-file. --json prints the answer line, as forge call.
import { createInterface } from "node:readline";
import { ForgeError, type Context } from "../../../../../shared/src/system/context.ts";
import { printableText } from "../../../../../shared/src/safe-text/printable.ts";
import { readTicketWhole, Unreachable } from "../../../services/host/reading.ts";
import { selectHost } from "../../../services/host/state.ts";
import { isTicketId } from "../../../../../shared/src/ticket/model.ts";
import { UsageError } from "../../../../../shared/src/workstation-api/envelope.ts";
import { bodyOf, byOf, revisionOf } from "./options.ts";
import { said, sendRequest } from "../../../services/host/answered.ts";

// `input` : le flux du terminal (stdin par défaut) ; `stdin` : l'entrée lue d'un
// coup, quand elle ne vient pas d'un terminal.
export type AnswerOptions = {
  host?: string; stdin?: () => Promise<string>; tty?: boolean; input?: NodeJS.ReadableStream & { isTTY?: boolean };
  accept?: boolean; revision?: string; bodyFile?: string; by?: string; json?: boolean;
};

const GESTURE_USAGE = "forge answer <ticket> <n> (--accept | --body-file <file>) [--revision <r>] [--by <name>] [--json]";

async function readAll(): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const c of process.stdin) chunks.push(c as Buffer);
  return Buffer.concat(chunks).toString("utf8");
}

// Au terminal : la réponse, ligne à ligne, jusqu'à une ligne « . » ; puis la
// confirmation, lue par la même interface (readline met en tampon ce qui suit :
// une seconde interface le perdrait). Fin de saisie par Ctrl-D : le flux est
// terminé, plus rien ne peut se lire ; ce qui a été tapé part sans
// confirmation, et la commande le dit. Rend null quand l'humain dit non.
async function typeAnswer(ctx: Context, input: NodeJS.ReadableStream, question: string): Promise<string | null> {
  const rl = createInterface({ input, terminal: false });
  const lines = rl[Symbol.asyncIterator]();
  const next = async (): Promise<string | null> => {
    const r = await lines.next();
    return r.done ? null : r.value;
  };
  try {
    const typed: string[] = [];
    let ended = false;
    for (;;) {
      const line = await next();
      if (line === null) {
        ended = true;
        break;
      }
      if (line === ".") break;
      typed.push(line);
    }
    const text = typed.length === 0 ? "" : `${typed.join("\n")}\n`;
    if (text.trim() === "") throw new ForgeError("the answer is empty: nothing was sent");
    if (ended) {
      ctx.err("the input ended: sent without asking (end your answer with a line holding only a dot to be asked first)");
      return text;
    }
    for (;;) {
      ctx.err(" 1) yes");
      ctx.err(" 2) no");
      ctx.err(`${question}> `);
      const choice = await next();
      if (choice === null || choice.trim() === "2") return null;
      if (choice.trim() === "1") return text;
      ctx.err("Invalid choice.");
    }
  } finally {
    rl.close();
  }
}

export async function cmdAnswer(ctx: Context, id: string | undefined, n: string | undefined, opts: AnswerOptions = {}): Promise<number> {
  if (!isTicketId(id) || n === undefined || !/^[1-9][0-9]{0,8}$/.test(n)) {
    throw new ForgeError("forge answer takes a ticket and a request number: forge answer <ticket> <n> < answer.md");
  }
  if (opts.accept === true || opts.bodyFile !== undefined || opts.revision !== undefined || opts.by !== undefined || opts.json === true) {
    if ((opts.accept === true) === (opts.bodyFile !== undefined)) throw new UsageError(`--accept or --body-file, one of them: ${GESTURE_USAGE}`);
    return sendRequest(ctx, opts.host, "request.answer", {
      id, request: Number(n), ...(opts.accept === true ? { accept: true as const } : { text: bodyOf(opts.bodyFile, GESTURE_USAGE) }),
      ...(opts.revision === undefined ? {} : { revision: revisionOf(opts.revision, GESTURE_USAGE, 0) }),
    }, { ...byOf(opts.by), json: opts.json }, (d) => said("request.answer", d));
  }
  const input = opts.input ?? process.stdin;
  const tty = opts.tty ?? (opts.stdin === undefined && input.isTTY === true);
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
      ctx.out("Your answer; end it with a line holding only a dot (.):");
    }
    let text: string;
    if (tty) {
      const typed = await typeAnswer(ctx, input, `Send this answer to ${id}, request ${n}?`);
      if (typed === null) {
        ctx.err("Nothing was sent.");
        return 1;
      }
      text = typed;
    } else {
      text = await (opts.stdin ?? readAll)();
    }
    if (text.trim() === "") throw new ForgeError("the answer is empty: nothing was sent");
    // The text without its last line breaks, as the host kept it before the protocol.
    return await sendRequest(ctx, host, "request.answer", { id, request: Number(n), text: text.replace(/[\r\n]+$/, "") }, {},
      () => `${id}: request ${n} answered. The orchestrator takes it at its next turn.`);
  } catch (e) {
    if (!(e instanceof Unreachable)) throw e;
    ctx.err(e.message);
    return 2;
  }
}
