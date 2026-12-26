// Ce qu'un ticket accepte maintenant (le protocole d'un écran, §4) : une indication pour
// le menu d'un client, calculée de ce que l'hôte lit déjà. Le canal revérifie chaque
// geste ; chaque règle suit les phases qu'il passe à `prepared(...)` pour ce verbe
// (containers/control/src/orchestrator/channel.ts).
import type { VerbName } from "../../../shared/src/workstation-api/verbs.ts";

export type Action = { verb: VerbName; params: Record<string, unknown> };

type Question = { id: string; answer: string | null; revision: number };
type Reading = {
  ticket: { status: string };
  parked?: unknown;
  // Le changement ouvert (T-146), quand le ticket en a un.
  changing?: { file: string; at?: string } | null;
  // T-160 : les marques « enchaîner » et « faire passer » de la lecture, et ce que le ticket attend (absents d'un contrôle d'avant).
  chain?: unknown;
  pass?: unknown;
  dependsOn?: unknown[];
  requests: { id: string; answer: string | null }[];
  problems: unknown[];
  subtasks?: { id: string; status: string; kind: string; repository: string; position: number; fixes: string | null; pr?: string | null }[];
  preparation?: {
    phase: string; interviewEnded: boolean; questions: Question[];
    spec: { revisions: { revision: number; writtenAt?: string; approvedAt?: string | null }[] }; split: { revisions: { revision: number; writtenAt?: string; approvedAt?: string | null }[] };
  } | null;
};

const last = (revisions: { revision: number }[]): number | null => revisions.at(-1)?.revision ?? null;

export function actionsOf(t: Reading): Action[] {
  const out: Action[] = [];
  const prep = t.preparation ?? null;
  // 1. Une demande d'un développeur sans réponse.
  for (const r of t.requests) if (r.answer === null) out.push({ verb: "request.answer", params: { request: Number(r.id) } });
  if (prep !== null) {
    // 2. L'entretien : chaque question ouverte, à sa révision. Plus de geste pour demander la spec (T-165) : tout répondu,
    // le Pilote continue seul ; `ticket.spec-request` reste reçu pour un poste ancien, mais n'est plus offert.
    if (prep.phase === "interview") {
      const open = prep.questions.filter((q) => q.answer === null);
      for (const q of open) out.push({ verb: "request.answer", params: { request: Number(q.id), revision: q.revision } });
    }
    // 3. Une version en relecture s'approuve ou se renvoie, à sa dernière révision.
    // Le canal accepte aussi un changement de la spec pendant le découpage et sa
    // relecture (CHANGE_PHASES) : il est proposé là aussi.
    const spec = last(prep.spec.revisions);
    const split = last(prep.split.revisions);
    if (prep.phase === "spec-review" && spec !== null) {
      out.push({ verb: "ticket.approve", params: { file: "spec", revision: spec } });
      out.push({ verb: "ticket.request-change", params: { file: "spec", revision: spec } });
    }
    // Le plan approuvé est gardé, rien n'est créé : le ticket est « prêt » et le geste qui lance est offert (T-133).
    const approved = (revisions: { approvedAt?: string | null }[]) => (revisions.at(-1)?.approvedAt ?? null) !== null;
    if (prep.phase === "split-review" && split !== null) {
      if (approved(prep.spec.revisions) && approved(prep.split.revisions)) out.push({ verb: "ticket.launch", params: {} });
      else out.push({ verb: "ticket.approve", params: { file: "split", revision: split } });
      out.push({ verb: "ticket.request-change", params: { file: "split", revision: split } });
    }
    if ((prep.phase === "splitting" || prep.phase === "split-review") && spec !== null) {
      out.push({ verb: "ticket.request-change", params: { file: "spec", revision: spec } });
    }
  }
  // 3b. Un ticket parti (T-146) : un changement se demande sur la dernière version de la spec ou du plan, à toute étape ; ouvert, il se retire.
  if (prep !== null && prep.phase === "launched" && ["dev", "qa", "human-review", "pr-review"].includes(t.ticket.status)) {
    if (t.changing != null && t.changing.file !== "brief") {
      // Une version que le Pilote a déposée depuis l'ouverture du changement et que l'humain n'a pas approuvée s'approuve (le sort des sous-tâches s'applique avec le plan).
      const since = Date.parse(t.changing.at ?? "");
      for (const file of ["spec", "split"] as const) {
        const v = prep[file].revisions.at(-1);
        if (v !== undefined && (v.approvedAt ?? null) === null && v.writtenAt !== undefined && Date.parse(v.writtenAt) > since) out.push({ verb: "ticket.approve", params: { file, revision: v.revision } });
      }
      out.push({ verb: "ticket.withdraw-change", params: {} });
    }
    else {
      const spec = last(prep.spec.revisions);
      const split = last(prep.split.revisions);
      if (spec !== null) out.push({ verb: "ticket.request-change", params: { file: "spec", revision: spec } });
      if (split !== null) out.push({ verb: "ticket.request-change", params: { file: "split", revision: split } });
    }
  }
  // 3c. Un brief changé (T-146), avant ou après le départ : l'humain décide. Continuer (sans effet), ou demander une nouvelle version de la
  // spec ou du plan (`ticket.request-change`, plus haut avant le départ, ici après) ; annuler est le geste d'annulation du ticket.
  if (t.changing != null && t.changing.file === "brief" && t.ticket.status !== "done" && t.ticket.status !== "cancelled") {
    out.push({ verb: "ticket.decide-brief", params: { decision: "continue" } });
  }
  // 4. Un ticket `todo` jamais préparé.
  if (t.ticket.status === "todo" && prep === null) {
    out.push({ verb: "ticket.prepare", params: {} }, { verb: "ticket.note", params: {} });
  }
  // 5. Une préparation pas encore lancée.
  if (prep !== null && prep.phase !== "launched") {
    out.push({ verb: "ticket.tell", params: {} });
    if (!out.some((a) => a.verb === "ticket.note")) out.push({ verb: "ticket.note", params: {} });
  }
  // 6. Quelque chose attend.
  if (t.problems.length > 0) out.push({ verb: "ticket.retry", params: {} });
  // 6b. Une sous-tâche vivante d'un ticket en développement s'annule (T-48), en cours ou non. Celles posées
  // dessus (la pile au-dessus d'elle, ses correctifs) se confirment : `confirm` est rempli, la boucle les nomme.
  if (t.ticket.status === "dev") {
    const alive = (t.subtasks ?? []).filter((s) => s.status !== "cancelled");
    for (const s of alive.filter((x) => x.status !== "done")) {
      const above = alive.filter((x) => (s.kind === "implementation" && x.kind === "implementation" && x.repository === s.repository && x.position > s.position) || (x.kind === "fix" && x.fixes === s.id));
      // Un correctif commencé (le sien, ou ceux de la sous-tâche) laisse ses commits sur la branche corrigée.
      const partial = [s, ...above].filter((x) => x.kind === "fix" && x.status === "in-dev").map((x) => x.id);
      out.push({ verb: "ticket.cancel-subtask", params: {
        subtask: s.id, ...(above.length === 0 && (s.pr ?? null) === null ? {} : { confirm: true }),
        ...(above.length === 0 ? {} : { stacked: above.map((x) => x.id).join(", ") }),
        // Une sous-tâche livrée : sa pull request sort de la pile avec elle, le oui le nomme (T-55).
        ...((s.pr ?? null) === null ? {} : { pr: s.pr }),
        ...(partial.length === 0 ? {} : { partial: partial.join(", ") }),
      } });
    }
  }
  // 6c. Un ticket relu se replace à la demande de l'humain (T-56) : replacement, puis QA.
  if (t.ticket.status === "human-review" || t.ticket.status === "pr-review") out.push({ verb: "ticket.replace", params: {} });
  // 7. Tout ticket ni fini ni annulé.
  // Le commentaire vaut à toute étape (T-145) : il remplace note et tell, que l'hôte offre encore à un poste ancien.
  const open = t.ticket.status !== "done" && t.ticket.status !== "cancelled";
  if (open) out.push({ verb: "ticket.comment", params: {} });
  // La pause (T-151) : tout ticket ouvert qui n'est pas déjà en pause ; la reprise, pour un ticket en pause (la marque `parked`
  // de la lecture), le canal la laisse à tout statut.
  if (t.parked != null) out.push({ verb: "ticket.resume", params: {} });
  else if (open) out.push({ verb: "ticket.pause", params: {} });
  // Enchaîner, faire passer, fermer (T-160). `confirm` est rempli : le menu demande un oui, le poste qui veut dire l'effet d'abord
  // envoie le verbe sans lui (une lecture). L'option « enchaîner » n'a de sens que pour un ticket qui en attend un autre (ou qui
  // l'a posée : elle se retire) ; « faire passer » pour un ticket en développement ou en QA (ou qui porte la marque) ; fermer
  // dans tout état où du code vit, comme le canal (dev, qa, human-review, pr-review).
  if (open && (t.chain != null || (t.dependsOn ?? []).length > 0)) out.push({ verb: "ticket.chain", params: { on: t.chain == null, confirm: true } });
  if (open && (t.pass != null || t.ticket.status === "dev" || t.ticket.status === "qa")) out.push({ verb: "ticket.pass", params: { on: t.pass == null, confirm: true } });
  if (["dev", "qa", "human-review", "pr-review"].includes(t.ticket.status)) out.push({ verb: "ticket.merged", params: { confirm: true } });
  if (open) out.push({ verb: "ticket.cancel", params: {} });
  // 8. Un ticket annulé se reprend en un nouveau ticket relié (T-146), le canal refuse s'il l'est déjà par un ticket vivant.
  if (t.ticket.status === "cancelled") out.push({ verb: "ticket.resume-cancelled", params: {} });
  return out;
}
