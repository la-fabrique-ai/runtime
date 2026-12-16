// Le commit que l'humain a vu en aperçu (spec 2026-12-14-host-preview-design.md, §6.3). L'hôte le fait noter
// sur le ticket par le canal réservé, au nom de l'orchestrateur, comme un verdict : un commentaire (auteur
// `orchestrator`, genre `note`) dont la seule ligne est `[forge preview] <ticket> at <commit>`. Un agent ou le
// Pilote écrit sous un autre auteur : son texte ne compte pas. forge ship relit le dernier.
import type { Comment } from "./model.ts";
import { VERDICT_AUTHOR } from "./verdicts.ts";

export const COMMIT = /^[0-9a-f]{40}$/;
const LINE = /^\[forge preview\] ([A-Z][A-Z0-9]*-[1-9][0-9]{0,8}) at ([0-9a-f]{40})$/;

export const previewedText = (ticket: string, commit: string): string => `[forge preview] ${ticket} at ${commit}`;

// Le dernier commit vu en aperçu de `ticket`, null sans aucun.
export function lastPreviewed(comments: Comment[], ticket: string): string | null {
  let last: string | null = null;
  for (const c of comments) {
    if (c.author !== VERDICT_AUTHOR || c.kind !== "note") continue;
    const m = LINE.exec(c.text);
    if (m && m[1] === ticket) last = m[2]!;
  }
  return last;
}
