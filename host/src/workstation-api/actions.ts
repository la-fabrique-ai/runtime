// Ce qu'un ticket accepte maintenant (le protocole d'un écran, §4) : une indication pour
// le menu d'un client, calculée de ce que l'hôte lit déjà. Le canal revérifie chaque
// geste ; chaque règle suit les phases qu'il passe à `prepared(...)` pour ce verbe
// (containers/control/src/orchestrator/channel.ts).
import type { VerbName } from "../../../shared/src/workstation-api/verbs.ts";

export type Action = { verb: VerbName; params: Record<string, unknown> };

type Question = { id: string; answer: string | null; revision: number };
type Reading = {
  ticket: { status: string };
  requests: { id: string; answer: string | null }[];
  problems: unknown[];
  subtasks?: { id: string; status: string; kind: string; repository: string; position: number; fixes: string | null; pr?: string | null }[];
  // La proposition de ticket de suite de la QA (T-52) ; absente d'un ticket qui n'en a pas.
  followUp?: { comment: string; state: string } | null;
  preparation?: {
    phase: string; interviewEnded: boolean; questions: Question[];
    spec: { revisions: { revision: number }[] }; split: { revisions: { revision: number }[] };
  } | null;
};

const last = (revisions: { revision: number }[]): number | null => revisions.at(-1)?.revision ?? null;

export function actionsOf(t: Reading): Action[] {
  const out: Action[] = [];
  const prep = t.preparation ?? null;
  // 1. Une demande d'un développeur sans réponse.
  for (const r of t.requests) if (r.answer === null) out.push({ verb: "request.answer", params: { request: Number(r.id) } });
  if (prep !== null) {
    // 2. L'entretien : chaque question ouverte, à sa révision ; fini, sans question
    // ouverte, la spec se demande.
    if (prep.phase === "interview") {
      const open = prep.questions.filter((q) => q.answer === null);
      for (const q of open) out.push({ verb: "request.answer", params: { request: Number(q.id), revision: q.revision } });
      if (prep.interviewEnded && open.length === 0) out.push({ verb: "ticket.spec-request", params: {} });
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
    if (prep.phase === "split-review" && split !== null) {
      out.push({ verb: "ticket.approve", params: { file: "split", revision: split } });
      out.push({ verb: "ticket.request-change", params: { file: "split", revision: split } });
    }
    if ((prep.phase === "splitting" || prep.phase === "split-review") && spec !== null) {
      out.push({ verb: "ticket.request-change", params: { file: "spec", revision: spec } });
    }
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
  // 5 bis. Une proposition de suite que l'humain n'a pas décidée : il l'accepte (en la modifiant s'il veut) ou la refuse.
  if (t.followUp != null && t.followUp.state === "pending") {
    out.push({ verb: "ticket.follow-up-accept", params: { proposal: t.followUp.comment } });
    out.push({ verb: "ticket.follow-up-refuse", params: { proposal: t.followUp.comment } });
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
  if (t.ticket.status !== "done" && t.ticket.status !== "cancelled") out.push({ verb: "ticket.cancel", params: {} });
  return out;
}
