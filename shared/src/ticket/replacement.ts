// Ce que le ticket dit d'un replacement de pile (T-42) : l'orchestrateur écrit
// une note (auteur `orchestrator`, genre `note`) par branche, dont la première
// ligne commence par `[forge replay]` (replacée par le programme de l'hôte, ou
// déjà posée sur sa base) ou `[forge rebase]` (renvoyée à un agent, avec la
// raison). `forge ticket` et la console les relisent ici, de la même façon.
// Un hôte ou un adaptateur d'avant n'en écrit pas : la liste est vide.
export type Replacement = { subtask: string | null; by: "program" | "agent"; line: string };

const PROGRAM = "[forge replay] ";
const AGENT = "[forge rebase] ";

// Les replacements d'un ticket, du plus ancien au plus récent.
export function replacementsOf(comments: readonly { author: string; kind: string; subtask?: string | null; text: string }[]): Replacement[] {
  const out: Replacement[] = [];
  for (const c of comments) {
    if (c.author !== "orchestrator" || c.kind !== "note") continue;
    const first = c.text.split("\n", 1)[0] ?? "";
    const by = first.startsWith(PROGRAM) ? "program" : first.startsWith(AGENT) ? "agent" : null;
    if (by === null) continue;
    out.push({ subtask: c.subtask ?? null, by, line: first.slice(by === "program" ? PROGRAM.length : AGENT.length) });
  }
  return out;
}

// Ce qu'une sous-tâche attend quand le ticket est replacé sur sa base (conflits et sync, §5.5), lu de ce que
// `ticket.read` donne déjà : le statut et la raison de chaque sous-tâche, sa place dans la pile, ses passages.
// Le replacement se fait branche par branche, de la plus basse à la plus haute : l'orchestrateur remet la plus basse
// branche à replacer en `ready` avec la raison `rebase`, un exécuteur la rejoue, puis la suivante vient.
// Une sous-tâche « prête » au milieu de sous-tâches finies n'est donc pas un travail à faire : elle attend son tour.

export type ReplaceSubtask = {
  id: string; repository: string; position: number; rank: number; status: string; kind: string;
  reason?: string | null;
  runs?: { executor: string; endedAt: string | null; kind?: string; startedAt?: string }[];
};

/** Ce qu'une sous-tâche attend ; `null` pour celle qui n'attend rien de particulier. */
export type Waits =
  | "never-started"      // prête, jamais prise par un exécuteur
  | "to-replace"         // finie, mais au-dessus d'une branche en cours de replacement : son tour viendra
  | "replace-waiting"    // le replacement de sa branche attend un exécuteur
  | "replacing"          // un exécuteur la replace
  | "recheck";           // replacée, à revérifier par la QA

const LIVE = new Set(["ready", "in-dev"]);
const rebase = (s: ReplaceSubtask) => s.reason === "rebase";
// `runs` absent (un hôte d'avant) : on ne sait pas, on ne dit rien.
const neverStarted = (s: ReplaceSubtask) => s.status === "ready" && !rebase(s) && s.runs !== undefined && s.runs.length === 0;
const isLiveRebase = (s: ReplaceSubtask) => rebase(s) && LIVE.has(s.status);

/** Le replacement de la pile : la branche qui l'occupe, celles déjà faites, celles qui viennent. */
export type StackReplacement = {
  /** Où il en est : rien en cours, attend un exécuteur, un exécuteur à l'œuvre, ou fini et à revérifier par la QA. */
  state: "none" | "waiting-executor" | "running" | "recheck";
  /** La sous-tâche dont la branche est replacée (ou attend de l'être) ; null sans replacement en cours. */
  current: string | null;
  /** Les sous-tâches déjà replacées, dans l'ordre de la pile. */
  done: string[];
  /** Les sous-tâches finies qui attendent leur tour, dans l'ordre de la pile. */
  next: string[];
  /** Le ticket attend un exécuteur pour son replacement. */
  waitsForExecutor: boolean;
};

const stackOrder = (a: ReplaceSubtask, b: ReplaceSubtask) => a.position - b.position || a.rank - b.rank;

/** Chaque sous-tâche avec ce qu'elle attend (celles qui n'attendent rien n'y sont pas), et le replacement du ticket. */
export function replacementOf(ticketStatus: string, subtasks: readonly ReplaceSubtask[]): { waits: Map<string, Waits>; replacement: StackReplacement } {
  const waits = new Map<string, Waits>();
  const live = subtasks.filter((s) => s.status !== "cancelled").sort(stackOrder);
  const current = live.find(isLiveRebase);
  // Une sous-tâche finie garde sa raison `rebase` : elle ne dit pas à quel replacement. Le dernier travail du ticket,
  // lui, le dit : la pile est à revérifier si c'est un rebase (une QA ou un correctif plus récent l'a déjà dépassé).
  // Un hôte qui ne donne pas `kind` et `startedAt` des passages : on retombe sur la raison seule.
  const runs = live.flatMap((s) => s.runs ?? []).filter((r) => r.kind !== undefined && r.startedAt !== undefined);
  const lastRun = runs.reduce<(typeof runs)[number] | null>((m, r) => (m === null || r.startedAt! > m.startedAt! ? r : m), null);
  const lastIsRebase = runs.length === 0 || lastRun?.kind === "rebase";
  const replaced = live.filter((s) => rebase(s) && s.status === "done");
  // Le dernier replacement : les sous-tâches dont un passage `rebase` est plus récent que tout autre genre de passage.
  // La raison `rebase` d'un tour précédent traîne sur une sous-tâche finie : elle ne dit pas à quel tour. Sans `kind`
  // et `startedAt` (un hôte d'avant), on ne sait pas les distinguer : toutes celles à raison `rebase`.
  const lastOther = runs.reduce<string | null>((m, r) => (r.kind !== "rebase" && (m === null || r.startedAt! > m) ? r.startedAt! : m), null);
  const lastRound = runs.length === 0 ? replaced : replaced.filter((s) => (s.runs ?? []).some((r) => r.kind === "rebase" && r.startedAt !== undefined && (lastOther === null || r.startedAt > lastOther)));
  const none: StackReplacement = { state: "none", current: null, done: [], next: [], waitsForExecutor: false };
  if (current === undefined) {
    // Une sous-tâche replacée, pas encore revérifiée : le ticket est en dev ou en QA, la QA repasse sur toute la pile.
    // Une sous-tâche de correctif encore à faire (la QA a trouvé un défaut après) n'est pas un replacement à revérifier :
    // la raison `rebase` reste sur une sous-tâche finie, seule la pile entière finie le dit.
    const recheck = lastRound.length > 0 && lastIsRebase && live.every((s) => s.status === "done") && (ticketStatus === "dev" || ticketStatus === "qa");
    for (const s of live) {
      if (recheck && lastRound.includes(s)) waits.set(s.id, "recheck");
      else if (neverStarted(s)) waits.set(s.id, "never-started");
    }
    return { waits, replacement: recheck ? { ...none, state: "recheck", done: lastRound.map((s) => s.id) } : none };
  }
  const inDev = current.status === "in-dev";
  waits.set(current.id, inDev ? "replacing" : "replace-waiting");
  // Sous la courante : déjà replacées ; au-dessus : leur tour vient. Une sous-tâche n'est jamais dans les deux.
  const below = (s: ReplaceSubtask) => stackOrder(s, current) < 0;
  const doneBelow = replaced.filter(below);
  const next = live.filter((s) => s.repository === current.repository && s.status === "done" && stackOrder(s, current) > 0);
  for (const s of next) waits.set(s.id, "to-replace");
  for (const s of live) if (!waits.has(s.id) && neverStarted(s)) waits.set(s.id, "never-started");
  return {
    waits,
    replacement: { state: inDev ? "running" : "waiting-executor", current: current.id, done: doneBelow.map((s) => s.id), next: next.map((s) => s.id), waitsForExecutor: !inDev },
  };
}

/** Une ligne pour `forge ticket` : ce que la sous-tâche attend. */
export function waitsLine(w: Waits, executor?: string): string {
  switch (w) {
    case "never-started": return "not started";
    case "to-replace": return "to be replaced on its base (its turn comes)";
    case "replace-waiting": return "to be replaced: waits for an executor";
    case "replacing": return `being replaced on its base${executor ? ` by ${executor}` : ""}`;
    case "recheck": return "replaced on its base: to be rechecked by the QA";
  }
}

/** La ligne du ticket : où en est son replacement. Null quand il n'y en a pas. */
export function replacementLine(r: StackReplacement): string | null {
  if (r.state === "none") return null;
  if (r.state === "recheck") return `replaced on its base (${r.done.join(", ")}): the QA checks it again`;
  const parts = [`replacing ${r.current}`, r.done.length ? `done: ${r.done.join(", ")}` : "", r.next.length ? `next: ${r.next.join(", ")}` : ""].filter(Boolean);
  return `${parts.join(" · ")}${r.waitsForExecutor ? " · waits for an executor" : ""}`;
}
