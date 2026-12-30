// Les verbes de l'humain sur un brouillon de brief (T-262.3, capacité `briefs.drafts`) : lister, lire, déposer, supprimer. Ils appellent les
// fonctions du service (`services/briefs/drafts.ts`), sans rien y ajouter : le dépôt passe par la voie d'un envoi du poste, la révision lue
// décide, une entrée du même nom refuse. Le texte est celui d'un agent : rendu tel quel, jamais interprété ici.
import type { ProjectConfig } from "../../../shared/src/config/project-config.ts";
import { ForgeError } from "../../../shared/src/system/context.ts";
import { RpcError } from "../../../shared/src/workstation-api/envelope.ts";
import { DRAFT_DEPOSIT_SET } from "../../../shared/src/workstation-api/drafts.ts";
import type { Params, Result } from "../../../shared/src/workstation-api/verbs.ts";
import { briefsDir } from "../services/briefs/store.ts";
import { deleteDraft, depositDraft, listDrafts, readDraft, type Draft, type DraftSummary } from "../services/briefs/drafts.ts";

// L'horloge de l'hôte : une fonction que les tests remplacent.
export const clock = { now: (): Date => new Date() };

const idle = (updatedAt: string): number => Math.max(0, Math.floor((clock.now().getTime() - Date.parse(updatedAt)) / 1000));
const summary = (d: DraftSummary) => ({ ...d, attachments: d.attachments.length, idleSeconds: idle(d.updatedAt) });
const full = (d: Draft) => ({ ...d, idleSeconds: idle(d.updatedAt) });

// Une erreur du service devient un refus lisible ; un identifiant déjà validé par le schéma est revérifié par le service.
function refused<T>(f: () => T): T {
  try {
    return f();
  } catch (e) {
    if (e instanceof ForgeError) throw new RpcError("refused", e.message);
    throw e;
  }
}

export function listDraftsVerb(p: ProjectConfig): Result<"drafts.list"> {
  return { drafts: refused(() => listDrafts(briefsDir(p))).map(summary) };
}

export function readDraftVerb(p: ProjectConfig, params: Params<"drafts.read">): Result<"drafts.read"> {
  const d = refused(() => readDraft(briefsDir(p), params.id));
  if (d === null) throw new RpcError("not-found", `no draft ${params.id}`);
  return { draft: full(d) };
}

export function depositDraftVerb(p: ProjectConfig, params: Params<"drafts.deposit">): Result<"drafts.deposit"> {
  const store = briefsDir(p);
  if (refused(() => readDraft(store, params.id)) === null) throw new RpcError("not-found", `no draft ${params.id}`);
  const r = refused(() => depositDraft(store, params.id, params.revision, params.set ?? DRAFT_DEPOSIT_SET));
  return r.outcome === "stale" ? { outcome: "stale", draft: full(r.draft) } : r;
}

// En deux temps : sans `confirm`, ce que le geste défait ; avec, il le fait. Rejoué, il ne fait rien de plus (`already`).
export function deleteDraftVerb(p: ProjectConfig, params: Params<"drafts.delete">): Result<"drafts.delete"> {
  const store = briefsDir(p);
  // Un brouillon abîmé se lit mal mais se supprime : le premier temps le dit, sans le lire.
  let d: Draft | null = null;
  let damaged = false;
  try { d = readDraft(store, params.id); } catch (e) { if (!(e instanceof ForgeError) || !/is damaged/.test(e.message)) throw e; damaged = true; }
  if (params.confirm !== true) {
    if (damaged) return { id: params.id, confirmed: false, already: false, effect: "deletes a damaged draft that cannot be read", draft: null };
    if (d === null) throw new RpcError("not-found", `no draft ${params.id}`);
    const { text: _t, ...rest } = d;
    return { id: d.id, confirmed: false, already: false, effect: `deletes the draft "${d.title}" (revision ${d.revision}, ${d.state}) and its text: nothing else`, draft: summary(rest) };
  }
  const gone = refused(() => deleteDraft(store, params.id));
  return { id: params.id, confirmed: true, already: !gone, effect: gone ? "the draft is deleted" : "there was no such draft", draft: null };
}
