// Le commit que l'humain a vu en aperçu (spec 2026-12-14-host-preview-design.md, §6.3). L'hôte le fait noter
// sur le ticket par le canal réservé, au nom de l'orchestrateur, comme un verdict : un commentaire (auteur
// `orchestrator`, genre `note`) dont la seule ligne est `[forge preview] <ticket> at <commit> in <dépôt>`. Un
// agent ou le Pilote écrit sous un autre auteur : son texte ne compte pas. forge ship relit le dernier du dépôt
// de son clone ; une note sans dépôt (plus ancienne) ne compte pour aucun.
import { REPO_NAME, type Comment } from "./model.ts";
import { VERDICT_AUTHOR } from "./verdicts.ts";

export const COMMIT = /^[0-9a-f]{40}$/;
const LINE = new RegExp(`^\\[forge preview\\] ([A-Z][A-Z0-9]*-[1-9][0-9]{0,8}) at ([0-9a-f]{40}) in (${REPO_NAME.source.slice(1, -1)})$`);

export const previewedText = (ticket: string, commit: string, repository: string): string =>
  `[forge preview] ${ticket} at ${commit} in ${repository}`;

// Le dernier commit vu en aperçu de `ticket` dans `repository`, null sans aucun.
export function lastPreviewed(comments: Comment[], ticket: string, repository: string): string | null {
  let last: string | null = null;
  for (const c of comments) {
    if (c.author !== VERDICT_AUTHOR || c.kind !== "note") continue;
    const m = LINE.exec(c.text);
    if (m && m[1] === ticket && m[3] === repository) last = m[2]!;
  }
  return last;
}

// Le dépôt qu'un aperçu de ticket lance : le premier des dépôts du ticket qui a une sous-tâche d'implémentation non
// annulée (la règle de la pile que l'hôte lit), null sans aucun. Lu par l'hôte et par le Mac, qui doivent s'accorder.
export function previewRepository(
  repositories: { name: string }[], subtasks: { kind: string; repository: string; status: string }[],
): string | null {
  return repositories.find((r) => subtasks.some((s) => s.kind === "implementation" && s.repository === r.name && s.status !== "cancelled"))?.name ?? null;
}
