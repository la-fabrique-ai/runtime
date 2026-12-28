// What the Project page knows (T-205.3): whether it is the page shown, what the engine read for the host on the rail (its size and settings, the preparation, the team) and what
// the human opened (a folded repository, « Voir la sortie » and the executor whose output is read). This store only reads; the writes are `edits` (T-206.3). A read never empties the
// page (the earlier value stays until the new one arrives, marked old when a read fails), and what is open stays open across a refresh. No Herdr in it.
import type { HostSize, PrepareOverview, TeamMember } from "../../engine/contract.ts";
import { arrived, missed, type Loadable } from "../state/loadable.ts";
import { projectModel, summaryOf } from "../project/project-model.ts";
import type { OutputState, PrepareOutput, ProjectModel } from "../project/types.ts";
import { ProjectEdits } from "./project-edits-store.ts";
import type { Reader, ShellStore } from "./shell-store.ts";

const READ_EVERY_MS = 6_000;
const failure = (error: unknown): string => (error instanceof Error ? error.message : "Lecture impossible.");

type HostState = {
  size?: Loadable<HostSize>; prepare?: Loadable<PrepareOverview>; team?: Loadable<TeamMember[]>;
  expanded: Set<string>; outputOpen: boolean; executor: string | null; reads: Map<string, Loadable<PrepareOutput>>;
  readAt: number; reading: boolean; outputAt: Map<string, number>;
};

export class ProjectStore {
  /** The page shown (else another one of the menu). */
  active: boolean;
  private hosts = new Map<string, HostState>();
  private shell: ShellStore;
  private read: Reader;
  private now: () => number;
  private changed: () => void;
  private keep: (active: boolean) => void;
  /** What the human has open and the writes it leads to (T-206.3). */
  readonly edits: ProjectEdits;

  constructor(shell: ShellStore, read: Reader, write: Reader, now: () => number, changed: () => void, active = false, keep: (active: boolean) => void = () => {}) {
    this.shell = shell; this.read = read; this.now = now; this.changed = changed; this.active = active; this.keep = keep;
    this.edits = new ProjectEdits(shell, read, write, changed, {
      ciOf: (host, repository) => {
        const size = this.hosts.get(host)?.size;
        if (size?.phase !== "ready" || size.value.ciWrite !== true) return undefined;
        const one = size.value.repositories.find((r) => r.name === repository);
        return one === undefined ? undefined : one.ci === undefined ? null : { command: one.ci.command, ...(one.ci.timeoutSeconds === undefined ? {} : { timeoutSeconds: one.ci.timeoutSeconds }) };
      },
      reload: () => { const host = shell.host; if (host !== null) { this.of(host).readAt = -Infinity; this.refresh(); } },
    });
  }

  private of(host: string): HostState {
    let one = this.hosts.get(host);
    if (one === undefined) { one = { expanded: new Set(), outputOpen: false, executor: null, reads: new Map(), readAt: -Infinity, reading: false, outputAt: new Map() }; this.hosts.set(host, one); }
    return one;
  }

  open(): void { this.active = true; this.keep(true); this.changed(); this.refresh(); }
  close(): void { if (!this.active) return; this.active = false; this.keep(false); this.changed(); }
  /** One turn of the timer: while the page is shown, the readings are made again when they are due. */
  tick(): void { if (this.active) this.refresh(); }

  private refresh(): void {
    const host = this.shell.host;
    if (host === null) return;
    const one = this.of(host);
    if (one.reading || this.now() - one.readAt < READ_EVERY_MS) return;
    void this.readAll(host, one);
  }

  private async readAll(host: string, one: HostState): Promise<void> {
    one.reading = true; one.readAt = this.now();
    const take = async <T>(action: string, earlier: Loadable<T> | undefined, payload: object = {}): Promise<Loadable<T>> => {
      try {
        const reply = await this.read(action, { host, ...payload });
        return "data" in reply ? arrived(reply.data as T) : missed(earlier, reply.error.message);
      } catch (error) { return missed(earlier, failure(error)); }
    };
    // Three readings at once: they are the host's reads, one after the other on its own channel (the engine spaces them).
    [one.size, one.prepare, one.team] = await Promise.all([take<HostSize>("host.size", one.size), take<PrepareOverview>("prepare.state", one.prepare), take<TeamMember[]>("team.list", one.team)]);
    one.reading = false;
    this.changed();
    await this.readOutput(host, one);
  }

  /** The output of the executor shown, when « Voir la sortie » is open and the reading is due. */
  private async readOutput(host: string, one: HostState, force = false): Promise<void> {
    if (!one.outputOpen) return;
    const selected = this.modelOf(host, one).executors.output?.selected ?? null;
    if (selected === null) return;
    if (!force && this.now() - (one.outputAt.get(selected) ?? -Infinity) < READ_EVERY_MS) return;
    one.outputAt.set(selected, this.now());
    try {
      const reply = await this.read("prepare.output", { host, executor: selected });
      one.reads.set(selected, "data" in reply ? arrived(reply.data as PrepareOutput) : missed(one.reads.get(selected), reply.error.message));
    } catch (error) { one.reads.set(selected, missed(one.reads.get(selected), failure(error))); }
    this.changed();
  }

  private outputState(one: HostState): OutputState { return { open: one.outputOpen, executor: one.executor, reads: one.reads }; }

  private modelOf(host: string, one: HostState): ProjectModel {
    const project = this.shell.projects.phase === "ready" ? this.shell.projects.value.find((p) => p.host === host)?.name ?? null : null;
    return projectModel({ size: one.size, prepare: one.prepare, team: one.team, output: this.outputState(one), expanded: one.expanded, project, edits: this.edits.edits() });
  }

  /** What the page draws: the model of the host on the rail. */
  model(): ProjectModel {
    const host = this.shell.host;
    return host === null ? projectModel({ size: undefined, prepare: undefined, team: undefined, output: { open: false, executor: null, reads: new Map() }, expanded: new Set(), project: null, edits: this.edits.edits() }) : this.modelOf(host, this.of(host));
  }

  /** The line under the header's title; null until the size is read. */
  summary(): string | null {
    const host = this.shell.host, size = host === null ? undefined : this.hosts.get(host)?.size;
    if (size?.phase !== "ready") return null;
    const project = this.shell.projects.phase === "ready" ? this.shell.projects.value.find((p) => p.host === host)?.name ?? null : null;
    return summaryOf(size.value, project);
  }

  /** « Voir la sortie » / « Masquer la sortie »: opening reads the output of the executor shown at once. */
  toggleOutput(): void {
    const host = this.shell.host;
    if (host === null) return;
    const one = this.of(host);
    one.outputOpen = !one.outputOpen;
    this.changed();
    if (one.outputOpen) void this.readOutput(host, one, true);
  }

  /** The executor whose output is shown: one at a time. */
  pickExecutor(name: string): void {
    const host = this.shell.host;
    if (host === null) return;
    const one = this.of(host);
    one.executor = name;
    this.changed();
    void this.readOutput(host, one, true);
  }

  /** A folded repository opens or folds back. */
  toggleRepository(name: string): void {
    const host = this.shell.host;
    if (host === null) return;
    const one = this.of(host);
    if (!one.expanded.delete(name)) one.expanded.add(name);
    this.changed();
  }
}
