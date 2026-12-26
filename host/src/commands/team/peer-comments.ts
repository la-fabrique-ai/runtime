// forge team peer-comments <ticket> (hôte) : les commentaires des membres, sur stdin (forge comments).
import type { Context } from "../../../../shared/src/system/context.ts";
import { ForgeError } from "../../../../shared/src/system/context.ts";
import { noticeReceipt } from "../../services/sessions/pilot-notice.ts";
import { PEER_COMMENT_BATCH } from "../../../../shared/src/workstation-api/pilot-diagnostics.ts";
import { lineCount, lineTicket } from "../../services/sessions/pilot-lines.ts";
import { queueLiveLine } from "../../services/sessions/pilot-notice.ts";
import { humanClient, requireTicketId } from "../../workstation-api/control.ts";

// `forge team peer-comments <ticket>` : les commentaires des pairs, lus sur
// stdin, gardés par le canal réservé ; puis, s'il y en a de nouveaux, une ligne
// dans la session du Pilote, le geste de l'humain (décision 31) : l'id du
// ticket et un nombre, jamais le texte des commentaires. Le reçu distingue
// le nombre enregistré, l’accusé historique (pilot) et celui du lot (pilotDelivery).
// La ligne que le Pilote reçoit (#328) : le prompt du Pilote (containers/control/pilot-prompt.md) la cite telle quelle,
// `<id>` et `<n>` à la place du ticket et du nombre ; un test lie les deux.
export const peerCommentsNotice = (id: string, added: number): string =>
  `[forge] ticket ${lineTicket(id)}: ${lineCount(added)} new peer comment${added === 1 ? "" : "s"}. Read all peer comments on this ticket (forge-team ticket ${id})`;

export async function peerCommentsCommand(ctx: Context, raw: string | undefined, stdin: () => Promise<string>): Promise<number> {
  const id = requireTicketId(raw);
  let comments: unknown;
  try {
    comments = JSON.parse(await stdin());
  } catch {
    throw new ForgeError("forge team peer-comments reads a JSON array of comments on stdin");
  }
  if (!Array.isArray(comments)) throw new ForgeError("forge team peer-comments reads a JSON array of comments on stdin");
  const r = await humanClient(ctx, { op: "peer-comments", id, comments });
  if (r.code !== 0) return r.code;
  let added: number;
  try {
    const v = JSON.parse(r.reply) as { added?: unknown };
    if (!Number.isSafeInteger(v.added)) throw new Error("no added");
    added = v.added as number;
  } catch {
    ctx.err("the reserved channel answered something unreadable");
    return 2;
  }
  if (added === 0) {
    ctx.out(JSON.stringify({ added, pilot: "nothing new" }));
    return 0;
  }
  const delivery = await queueLiveLine(ctx, peerCommentsNotice(id, added));
  // Only a short batch is known to be the last one on a 509182f workstation.
  // Its notice covers every stored comment, including earlier batches.
  ctx.out(JSON.stringify({ added, ...noticeReceipt(delivery, comments.length < PEER_COMMENT_BATCH) }));
  return 0;
}
