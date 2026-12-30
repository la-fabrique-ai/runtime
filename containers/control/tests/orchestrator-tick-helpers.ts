import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openMarkdownBase } from "../src/tickets/markdown-base.ts";
import { ConnectorError } from "../../../shared/src/ticket/model.ts";
import type { Connector } from "../src/tickets/connector.ts";
import {
  type HostApi,
  HostError,
  HostTimeout,
  type BriefSynced,
} from "../src/orchestrator/host-client.ts";
import { CI_STATE_CAPABILITY } from "../../../shared/src/container-api/ci-state.ts";
import { NOT_READY_CODE } from "../../../shared/src/container-api/rebuild.ts";
import type { CiState } from "../../../shared/src/container-api/ci.ts";
import type { StackComparison } from "../../../shared/src/ticket/stack-comparison.ts";
import type {
  ExecutorStatus,
  HostEvent,
  MissionSpec,
  SessionState,
  QaReport,
  SessionUsage,
  ReplaceOutcome,
  StackBranch,
  AlignOutcome,
  Arrived,
  Overlap,
  StackState,
} from "../../../shared/src/container-api/missions.ts";
import {
  tick,
  type Problem,
  type Cursor,
} from "../src/orchestrator/tick.ts";

// Un tour : les tests passent leurs dépendances telles quelles.
export const turn = tick;

// Les lignes des problèmes d'un tour, telles que le journal les écrit.
export const texts = (r: { problems: Problem[] }) => r.problems.map((p) => p.text);

export class FakeHost implements HostApi {
  executors: ExecutorStatus[];
  events_: HostEvent[] = [];
  calls: string[] = [];
  assigned: { to: string; mission: MissionSpec }[] = [];
  failAssign: ((m: MissionSpec, to: string) => HostError | null) | null = null;
  // L'hôte enregistre la mission puis sa réponse se perd (délai dépassé).
  loseReply: ((m: MissionSpec) => boolean) | null = null;
  failStatus: Error | null = null;
  failEvents = false;
  // T-189 : les exécuteurs en passage de CI selon l'hôte (nom -> branche, la marque `user.forge.ci`). L'hôte refuse leur assign par la phrase de
  // toujours, avec le code `executor-not-ready` seulement s'il annonce la capacité (`hostCapabilities`) ; il ne dit `ci` de l'état qu'alors.
  ciPass = new Map<string, string>();
  hostCapabilities: string[] = [];
  capabilities(): readonly string[] { return this.hostCapabilities; }
  // L'état de chaque branche que rend `stack` (par défaut : à jour, jamais enregistrée).
  stackStates = new Map<string, { current: boolean; builtOn: string | null; behind?: boolean }>();
  // Le plus grand id du journal ; `null` : celui du dernier évènement.
  last: number | null = null;
  constructor(names: string[]) {
    this.executors = names.map((name) => ({ name, mission: null, session: "none" as SessionState }));
  }
  // Le contrôle des secrets du carnet est celui de l'hôte : ce faux n'en refuse aucun.
  async checkNotebookEntry(): Promise<void> {}
  async status(): Promise<ExecutorStatus[]> {
    this.calls.push("status");
    if (this.failStatus) throw this.failStatus;
    const says = this.hostCapabilities.includes(CI_STATE_CAPABILITY);
    return this.executors.map((e) => ({ ...e, mission: e.mission ? { ...e.mission } : null, ...(says && this.ciPass.has(e.name) ? { ci: { repository: "web", branch: this.ciPass.get(e.name)! } } : {}) }));
  }
  // Les verrous git orphelins que l'hôte dit avoir levés à l'assign.
  cleared: string[] | null = null;
  async assign(to: string, mission: MissionSpec): Promise<{ cleared?: string[] } | void> {
    this.calls.push(`assign ${to} ${mission.subtask}`);
    if (this.ciPass.has(to)) throw new HostError(`${to} runs a CI check of ${this.ciPass.get(to)}: the next tick retries`, this.hostCapabilities.includes(CI_STATE_CAPABILITY) ? NOT_READY_CODE : undefined);
    const err = this.failAssign?.(mission, to);
    if (err) throw err;
    const e = this.executors.find((x) => x.name === to)!;
    if (e.mission && (e.mission.subtask !== mission.subtask || e.mission.kind !== mission.kind || e.mission.base !== mission.base)) {
      throw new HostError(`${to} is busy`);
    }
    const { instruction: _i, files: _f, ...held } = mission;
    e.mission = held;
    e.session = "working";
    this.assigned.push({ to, mission });
    if (this.loseReply?.(mission)) throw new HostTimeout("hôte, assign : délai de 30000 ms dépassé");
    return this.cleared === null ? undefined : { cleared: this.cleared };
  }
  failRelease = false;
  // Faux : l'hôte libère, mais sa réponse n'arrive pas dans le délai du client (T-55).
  slowRelease = false;
  async release(to: string, opts?: { publish?: boolean }): Promise<void> {
    this.calls.push(`release ${to}${opts?.publish ? " publish" : ""}`);
    if (this.failRelease) throw new HostError("hôte, release : refusé");
    const e = this.executors.find((x) => x.name === to)!;
    e.mission = null;
    e.session = "idle";
    if (this.slowRelease) throw new HostTimeout("hôte, release : délai de 30000 ms dépassé");
  }
  // L'arrêt d'une mission (T-132) : l'hôte marque l'exécuteur, qui garde sa mission le temps du délai (`paused`, comme
  // l'hôte le dit) ; `stopped()` en est la fin. Redemandé : un seul arrêt.
  failStop = false;
  async stop(to: string, reason?: "cancelled" | "paused" | "changes" | "priority"): Promise<{ released: boolean }> {
    this.calls.push(`stop ${to}${reason === undefined ? "" : ` ${reason}`}`);
    if (this.failStop) throw new HostError("hôte, stop : refusé");
    const e = this.executors.find((x) => x.name === to)!;
    if (e.mission) e.session = "paused";
    return { released: false };
  }
  async events(after: number): Promise<{ events: HostEvent[]; last: number }> {
    this.calls.push(`events ${after}`);
    if (this.failEvents) throw new HostError("hôte, events : connexion refusée");
    return { events: this.events_.filter((e) => e.id > after), last: this.last ?? this.events_.at(-1)?.id ?? 0 };
  }
  // Ce que fait l'agent : il finit sa mission, l'hôte émet `done`.
  // L'agent rend son travail en cours avec une question pour l'humain.
  ask(name: string, text: string, recommended: string | null = null, type?: "functional" | "technical" | "security"): void {
    const e = this.executors.find((x) => x.name === name)!;
    const m = e.mission!;
    e.session = "done";
    this.events_.push({ id: this.events_.length + 1, kind: "ask", executor: name, ticket: m.ticket, subtask: m.subtask, text, recommended, ...(type === undefined ? {} : { type }), mission: m.kind });
  }
  // L'agent rend sa sous-tâche comme sans objet, avec sa raison (T-48).
  noObject(name: string, text: string): void {
    const e = this.executors.find((x) => x.name === name)!;
    const m = e.mission!;
    e.session = "done";
    this.events_.push({ id: this.events_.length + 1, kind: "no-object", executor: name, ticket: m.ticket, subtask: m.subtask, text, mission: m.kind });
  }
  // L'hôte a arrêté la mission (T-132) : il a libéré l'exécuteur lui-même, puis journalisé `stopped`.
  stopped(name: string, report: string, agentReported: boolean, reason: "cancelled" | "paused" | "changes" | "priority" | null = null): void {
    const e = this.executors.find((x) => x.name === name)!;
    const m = e.mission!;
    e.mission = null;
    e.session = "idle";
    this.events_.push({ id: this.events_.length + 1, kind: "stopped", executor: name, ticket: m.ticket, subtask: m.subtask, report, agentReported, reason, mission: m.kind });
  }
  // T-144 : `done --no-commit`, le compte rendu porte la raison sous `## No commit`.
  finishNoCommit(name: string, report: string): void {
    const e = this.executors.find((x) => x.name === name)!;
    const m = e.mission!;
    e.session = "done";
    this.events_.push({
      id: this.events_.length + 1, kind: "done", executor: name, ticket: m.ticket, subtask: m.subtask, branch: m.branch,
      report, mission: m.kind, qa: null, noCommit: true,
    });
  }
  finish(name: string, o: { report?: string; onTop?: number } = {}): void {
    const e = this.executors.find((x) => x.name === name)!;
    const m = e.mission!;
    e.session = "done";
    this.events_.push({
      id: this.events_.length + 1, kind: "done", executor: name, ticket: m.ticket, subtask: m.subtask, branch: m.branch,
      report: o.report ?? null, mission: m.kind, qa: null, ...(o.onTop === undefined ? {} : { onTop: o.onTop }),
    });
  }
  // L'agent de QA rend son compte rendu.
  // `ran` absent d'un cas de test : une liste vide.
  // `prs` absent d'un ok : un texte pour T-2.1 et T-2.2, la pile de `setup` (T-49).
  qaDone(name: string, given: Omit<QaReport, "ran" | "prs"> & { ran?: string[]; prs?: QaReport["prs"] }, report: string | null = "ran the checks"): void {
    const texts = ["T-2.1", "T-2.2"].map((subtask) => ({ subtask, title: `feat: ${subtask}`, body: `Body of ${subtask}` }));
    const qa: QaReport = { ...given, ran: given.ran ?? [], prs: given.prs ?? (given.verdict === "ok" ? texts : []) };
    const e = this.executors.find((x) => x.name === name)!;
    const m = e.mission!;
    e.session = "done";
    this.events_.push({
      id: this.events_.length + 1, kind: "done", executor: name, ticket: m.ticket, subtask: m.subtask, branch: m.branch,
      report, mission: "qa", qa,
    });
  }
  // Le dossier des briefs n'est pas écrit dans ces tests.
  async writeBrief(): Promise<{ tickets: string[] }> {
    return { tickets: [] };
  }
  async setLinks(): Promise<{ path: string; hash: string | null }[]> {
    return [];
  }
  async spendOptions(e: unknown[]): Promise<number> {
    return e.length;
  }
  async syncBrief(): Promise<BriefSynced> {
    return { outcome: "same", hash: null, change: null };
  }
  async syncBriefFile(): Promise<BriefSynced> {
    return { outcome: "same", hash: null, change: null };
  }
  // Aucune session lue, par défaut (les passages d'agents du Studio).
  // T-109 : le total de jetons que la session « a consommé » ; `null` : aucune session lue.
  consumed: number | null = null;
  usageReads = 0;

  async usage(): Promise<SessionUsage | null> {
    this.usageReads++;
    if (this.consumed === null) return null;
    return { sessionId: "s", models: [{ model: "m", requests: 0, inputTokens: this.consumed, outputTokens: 0, cacheReadInputTokens: 0, cacheCreationInputTokens: 0 }] };
  }
  // Les lignes que forge a fait taper (T-26) : à qui, quoi, quel ticket, quelles sous-tâches.
  failNotify: HostError | null = null;
  notices: { to: string; what: string; ticket: string; subtasks: string[] }[] = [];
  // Faux : la ligne n'est pas tapée (`told` faux) tant que `typed` est faux.
  typed = true;
  async notify(to: string, what: "qa-stopped" | "unreturned" | "idle" | "fixes-created" | "returned", ticket: string, subtasks: string[] = []): Promise<boolean> {
    // Comme l'hôte : au plus 50 identifiants par ligne, refusés sinon (HostError).
    if (subtasks.length > 50) throw new HostError("tell: subtasks must be up to 50 sub-task ids");
    if (this.failNotify) throw this.failNotify;
    this.notices.push({ to, what, ticket, subtasks });
    return this.typed;
  }
  // Aucune branche vue, par défaut (cancel-subtasks).
  async seen(branches: { repository: string; branch: string }[]): Promise<{ branch: string; seen: boolean }[]> {
    return branches.map((b) => ({ branch: b.branch, seen: false }));
  }
  // Ce que rend `refresh` ; une HostError à lever, sinon.
  refreshReply: { refreshed: string[]; failed: { repository: string; error: string }[] } = { refreshed: [], failed: [] };
  failRefresh: HostError | null = null;
  refreshed = 0;
  async refresh(): Promise<{ refreshed: string[]; failed: { repository: string; error: string }[] }> {
    this.refreshed++;
    if (this.failRefresh) throw this.failRefresh;
    return this.refreshReply;
  }
  // Chaque dépôt a `main`, présente.
  // L'instant du dernier fetch du miroir ; `undefined` : un hôte qui ne le dit pas.
  fetchedAt: number | null | undefined = 0;
  pushedAt: number | null | undefined = undefined;
  // T-28 : les commits de fusion que le miroir contient (parmi ceux qu'on lui demande) ; `undefined` : un hôte qui ne le dit pas.
  mirrorHolds: string[] | undefined = undefined;
  // T-28.2 : ce que l'hôte dit de la clé de déploiement et du délai de son rafraîchissement ; `undefined` : un hôte qui ne le dit pas.
  deployKey: boolean | undefined = undefined;
  refreshWithinMs: number | null = null;
  async base(_repository?: string, _branch?: string, contains?: string[]): Promise<{ base: string | null; present: boolean; fetchedAt?: number | null; pushedAt?: number | null; contains?: string[]; deployKey?: boolean; refreshWithinMs?: number | null }> {
    return {
      base: "main", present: true, ...(this.fetchedAt !== undefined && { fetchedAt: this.fetchedAt }),
      ...(this.pushedAt !== undefined && { pushedAt: this.pushedAt }),
      ...(this.deployKey !== undefined && { deployKey: this.deployKey, refreshWithinMs: this.refreshWithinMs }),
      ...(this.mirrorHolds !== undefined && contains !== undefined && { contains: contains.filter((o) => this.mirrorHolds!.includes(o)) }),
    };
  }
  // Ce que rend `replace`, par branche (T-42) ; par défaut un conflit : un agent.
  // `replacedBranches` : les branches que le programme a replacées.
  replies = new Map<string, ReplaceOutcome>();
  failReplace: HostError | null = null;
  // Si posé, `failReplace` ne touche que cette branche (l'hôte s'arrête au milieu d'une pile).
  failReplaceOn: string | null = null;
  replacedBranches: string[] = [];
  async replace(b: StackBranch): Promise<ReplaceOutcome> {
    this.calls.push(`replace ${b.branch}`);
    if (this.failReplace && (this.failReplaceOn === null || this.failReplaceOn === b.branch)) throw this.failReplace;
    const out = this.replies.get(b.branch) ?? { kind: "needs-agent", reason: "conflict", detail: "abc123def456 conflicts with 0123456789ab" };
    if (out.kind === "replaced") this.replacedBranches.push(b.branch);
    return out;
  }
  // T-154 : la séparation d'un commit par-dessus ; `splits` garde les demandes, `failSplit` un refus de l'hôte.
  splits: { repository: string; branch: string; to: string; onTop: number }[] = [];
  failSplit: HostError | null = null;
  async split(repository: string, branch: string, to: string, onTop: number): Promise<{ kept: string; tip: string }> {
    this.calls.push(`split ${branch} ${to}`);
    if (this.failSplit) throw this.failSplit;
    // Comme l'hôte : un exécuteur qui tient encore la sous-tâche d'une des deux branches refuse la séparation.
    const held = this.executors.find((e) => e.mission !== undefined && e.mission !== null && (`agent/${e.mission.subtask}` === branch || `agent/${e.mission.subtask}` === to));
    if (held !== undefined) throw new HostError(`${held.name} holds ${held.mission!.subtask}, on one of the two branches`);
    this.splits.push({ repository, branch, to, onTop });
    return { kept: "a".repeat(40), tip: "b".repeat(40) };
  }
  // T-118 : ce que l'hôte dit d'un replacement (par défaut, une liste inconnue : la QA entière), par branche.
  comparisons = new Map<string, StackComparison>();
  async compare(b: StackBranch): Promise<StackComparison> {
    this.calls.push(`compare ${b.branch}`);
    return this.comparisons.get(b.branch) ?? { kind: "unknown", reason: "not set by the test" };
  }
  // T-127 : la vérification de CI. Par défaut, un hôte qui ne connaît pas le verbe (rien ne change) ; `ci` donne l'état
  // de chaque branche (clé : la branche), `ciMode` : un hôte sans le verbe, un dépôt sans réglage, ou avec. `ciRuns` : ce qu'on a lancé, et où.
  ciMode: "unsupported" | "unset" | "set" = "unsupported";
  ci = new Map<string, CiState>();
  ciRuns: { to: string; branch: string }[] = [];
  failCiRun: HostError | null = null;
  async ciResult(_repository: string, branch: string): Promise<CiState | "unset" | "unsupported"> {
    this.calls.push(`ci-result ${branch}`);
    if (this.ciMode !== "set") return this.ciMode;
    return this.ci.get(branch) ?? { state: "none" };
  }
  // T-142 : le réglage `ci` que l'hôte donne aux missions (null : sans réglage).
  ciSettingValue: { command: string; timeoutSeconds: number } | null = null;
  async ciSetting(_repository: string): Promise<{ command: string; timeoutSeconds: number } | null> {
    return this.ciSettingValue;
  }
  async ciRun(to: string, _repository: string, branch: string): Promise<CiState> {
    this.calls.push(`ci-run ${to} ${branch}`);
    if (this.failCiRun) throw this.failCiRun;
    this.ciRuns.push({ to, branch });
    this.ci.set(branch, { state: "running" });
    return { state: "running" };
  }
  // T-74.3 : ce que l'hôte répond à `align` (une erreur : un hôte qui ne le sait pas), et ce qu'on lui a présenté.
  alignReply: AlignOutcome | HostError = { kind: "current" };
  alignCalls: { repository: string; branches: { branch: string; pairs: [string, string][] }[] }[] = [];
  async align(repository: string, branches: { branch: string; pairs: [string, string][] }[]): Promise<AlignOutcome> {
    this.calls.push(`align ${repository} ${branches.map((b) => b.branch).join(" ")}`);
    this.alignCalls.push({ repository, branches });
    if (this.alignReply instanceof HostError) throw this.alignReply;
    return this.alignReply;
  }
  // T-72 : ce que dit la lecture « dans le socle » ; par défaut, la branche n'y est pas.
  inBaseReplies = new Map<string, ReplaceOutcome>();
  // T-239 : ce que le dernier appel a demandé (`proof`, `linked`, `pr`).
  inBaseAsked: Parameters<HostApi["inBase"]>[1][] = [];
  async inBase(b: StackBranch, opts?: Parameters<HostApi["inBase"]>[1]): Promise<ReplaceOutcome> {
    this.calls.push(`in-base ${b.branch}`);
    this.inBaseAsked.push(opts);
    return this.inBaseReplies.get(b.branch) ?? { kind: "replaced", onto: "abc", oldTip: "def", tip: "ghi", commits: 1 };
  }
  // T-56 : ce que rend `arrived` (par défaut : la base a avancé d'un commit, sans fichier en commun) ; une HostError à lever, sinon.
  arrivedReply: Partial<Arrived> = {};
  failArrived: HostError | null = null;
  arrivedCalls: { base: string; top: string; since: string }[] = [];
  async arrived(_repository: string, base: string, top: string, since: string): Promise<Arrived> {
    this.arrivedCalls.push({ base, top, since });
    if (this.failArrived) throw this.failArrived;
    return { tip: "9".repeat(40), advanced: true, commits: 1, files: 1, sharedCount: 0, shared: [], ...this.arrivedReply };
  }
  // T-56 : ce que rend `overlap` (les piles que le ticket partage avec d'autres) ; une HostError à lever, sinon.
  overlapReply: Overlap[] = [];
  failOverlap: HostError | null = null;
  overlapCalls: { base: string; top: string; others: string[] }[] = [];
  async overlap(_repository: string, base: string, top: string, others: string[]): Promise<Overlap[]> {
    this.overlapCalls.push({ base, top, others });
    if (this.failOverlap) throw this.failOverlap;
    return this.overlapReply;
  }
  stackCalls: StackBranch[] = [];
  async stack(branches: StackBranch[]): Promise<StackState[]> {
    this.stackCalls.push(...branches);
    this.calls.push(`stack ${branches.map((b) => b.branch).join(" ")}`);
    return branches.map((b) => ({ branch: b.branch, current: true, builtOn: null, behind: false, ...this.stackStates.get(b.branch) }));
  }
}

// `value` : le dernier évènement traité sans trou ; `seen` : ceux traités au-delà.
export const memCursor = (): Cursor & { value: number; seen: number[] } => {
  const c = {
    value: 0, seen: [] as number[],
    read: () => ({ after: c.value, seen: c.seen }),
    write: (s: { after: number; seen: number[] }) => void ((c.value = s.after), (c.seen = s.seen)),
  };
  return c;
};

// T-1 (priorité 1) : deux sous-tâches dans web ; T-2 (priorité 2) : une seule.
export async function setup(): Promise<{ dir: string; tickets: Connector }> {
  const dir = mkdtempSync(join(tmpdir(), "forge-tick-"));
  const tickets = openMarkdownBase(dir);
  for (const [priority, count] of [[2, 1], [1, 2]] as const) {
    const t = await tickets.createTicket({ title: `t${priority}`, description: "d", priority, repositories: [{ name: "web", base: "main" }] });
    await tickets.setTicketStatus({ id: t.id, status: "dev" });
    for (let n = 1; n <= count; n++) {
      await tickets.createSubtask({ ticket: t.id, repository: "web", position: n, rank: n, kind: "implementation", title: "A sub-task", text: `s${n}` });
    }
  }
  return { dir, tickets };
}

// Avec setup(), T-1 est le ticket de priorité 2, T-2 celui de priorité 1.

export const status = async (c: Connector, id: string): Promise<string> =>
  (await c.listSubtasks({ ticket: id.split(".")[0] })).find((s) => s.id === id)!.status;

// T-2 : ses deux sous-tâches finies, en qa, et `a` qui tient sa QA.
export async function inQa(names = ["a"]): Promise<{ tickets: Connector; host: FakeHost; cursor: Cursor & { value: number; seen: number[] } }> {
  const { tickets } = await setup();
  for (const id of ["T-2.1", "T-2.2"]) await tickets.setSubtaskStatus({ id, status: "done" });
  await tickets.setTicketStatus({ id: "T-2", status: "qa" });
  const host = new FakeHost(names);
  host.executors[0].mission = { kind: "qa", ticket: "T-2", subtask: "T-2.2", repository: "web", branch: "agent/T-2.2", base: "agent/T-2.1" };
  host.executors[0].session = "working";
  return { tickets, host, cursor: memCursor() };
}

export const allTexts = async (tickets: Connector) => (await tickets.listSubtasks({ ticket: "T-2" })).filter((x) => x.status !== "cancelled").map((x) => ({ subtask: x.id, title: `feat: ${x.id}`, body: `Body of ${x.id}` }));

export const sub2 = async (c: Connector, id: string) => (await c.listSubtasks({ ticket: id.split(".")[0] })).find((s) => s.id === id)!;

// Un évènement qui échoue à chaque tour (sa sous-tâche illisible) bloque le
// curseur : les évènements d'après sont relus à chaque tour. Ils restent sans
// effet, par leur id.
export const stuck = (tickets: Connector, ticket: string): Connector => ({
  ...tickets,
  listSubtasks: async (a) => {
    if (a.ticket === ticket) throw new ConnectorError(`${ticket}: unreadable`);
    return tickets.listSubtasks(a);
  },
});

// ------------------------------------------------- la borne de la boucle QA/correctifs

// Le ticket revient en qa : ses correctifs faits, `a` tient sa nouvelle QA.
export async function backInQa(tickets: Connector, host: FakeHost): Promise<void> {
  for (const s of await tickets.listSubtasks({ ticket: "T-2" })) if (s.status !== "done") await tickets.setSubtaskStatus({ id: s.id, status: "done" });
  await tickets.setTicketStatus({ id: "T-2", status: "qa" });
  host.executors[0].mission = { kind: "qa", ticket: "T-2", subtask: "T-2.2", repository: "web", branch: "agent/T-2.2", base: "agent/T-2.1" };
  host.executors[0].session = "working";
}

// ------------------------------------------------- conflits et rafraîchissement, tâche 2 (décision 48)

// T-2, ses deux sous-tâches finies, dans le statut donné ; personne ne tient rien.
export async function finished(status: "qa" | "human-review" | "pr-review") {
  const { tickets } = await setup();
  await tickets.setTicketStatus({ id: "T-1", status: "todo" });
  for (const id of ["T-2.1", "T-2.2"]) await tickets.setSubtaskStatus({ id, status: "done" });
  await tickets.setTicketStatus({ id: "T-2", status });
  return { tickets, host: new FakeHost(["a"]), cursor: memCursor() };
}

// ------------------------------------------------- replacement par le programme (T-42.2)

export const replayedOut = (n: number): ReplaceOutcome => ({ kind: "replaced", onto: "a".repeat(40), oldTip: "b".repeat(40), tip: "c".repeat(40), commits: n });

// T-115 : les vérifications exigées (#380) ne sont plus lues (règle 3, une machine à états).
// Une spec écrite avec la section la garde comme du texte que plus rien ne lit.
export const SPEC = "# Spec\n\n## Vérifications exigées\n- V1 [équipe] pnpm test\n- V2 [QA] the full run\n- V3 [humain] a real key — à essayer : sign a commit\n\n## Autre\n";

export async function inQaWithSpec(spec: string | null) {
  const c = await inQa();
  if (spec !== null) await c.tickets.writeMission({ ticket: "T-2", file: "spec", text: spec });
  await c.tickets.openRun({ ticket: "T-2", subtask: "T-2.1", executor: "b", kind: "dev" });
  await c.tickets.openRun({ ticket: "T-2", subtask: "T-2.2", executor: "a", kind: "qa" });
  return c;
}

export const pause = () => new Promise((r) => setTimeout(r, 5));
