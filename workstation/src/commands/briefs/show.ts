// forge briefs show <set>[/<path>]: a set's files, or one text file, read by the protocol.
import type { Context } from "../../../../shared/src/system/context.ts";
import { printable, printableText } from "../../../../shared/src/safe-text/printable.ts";
import { onProtocol } from "../../services/host/answered.ts";
import { readBrief, Unreachable } from "../../services/host/reading.ts";
import { selectHost } from "../../services/host/state.ts";
import type { BriefsOptions } from "../../services/briefs/local.ts";

// `forge briefs show <set>[/<path>]`: a set's files with their size, or one text
// file; a file that is not text is named with its size, its bytes never shown.
export async function show(ctx: Context, target: string, opts: BriefsOptions): Promise<number> {
  const host = await selectHost(ctx, opts.host);
  try {
    return await onProtocol(ctx, opts.json, async () => {
    const { raw, reply } = await readBrief(ctx, host, target);
    if (opts.json) {
      ctx.out(raw);
      return 0;
    }
    if ("set" in reply) {
      for (const f of reply.files) ctx.out(`${printable(f.path)}  ${f.bytes} bytes${f.text ? "" : "  (not text)"}`);
      if (reply.files.length === 0) ctx.out(`${reply.set}: no file`);
      return 0;
    }
    if (reply.text === null) {
      ctx.out(`${printable(reply.path)}: ${reply.bytes} bytes, not text (pull it to open it)`);
      return 0;
    }
    for (const l of printableText(reply.text).replace(/\n$/, "").split("\n")) ctx.out(l);
    return 0;
    });
  } catch (e) {
    if (!(e instanceof Unreachable)) throw e;
    ctx.err(e.message);
    return 2;
  }
}
