// What « À vous » knows beyond the lists: the detail of the tickets that wait for the human (for the offers, the version seen and the context
// sentence), the team of the shown host, and the two gestures done here (« Donner le départ », « Reprendre »). No Herdr in it: the engine
// is reached through `Reader` (a read) and `Writer` (a write), so a test drives it with stand-ins.
import type { IssueDetail, IssueSummary, TeamMember } from "../../engine/contract.ts";
import { noRows, rowId, buildRows, isYou, type YouRow, type YouRows } from "../you/rows.ts";
import { Writes } from "../engine/writes.ts";
import { arrived, LOADING, missed, valueOf, type Loadable } from "../state/loadable.ts";
import { WORDS } from "../words.ts";
import { versionOf } from "../you/gestures.ts";
import { stateOf } from "../../../../shared/src/console-engine/ticket-state.ts";
import type { Reader, ShellStore } from "./shell-store.ts";

/** At most this many tickets « à vous » of the shown host have their detail read, the oldest first: the others show their row without a context sentence and with the gestures that only open. */
export const DETAIL_BOUND = 12;
const DETAIL_PARALLEL = 2;
const DETAIL_EVERY_MS = 60_000;
const TEAM_EVERY_MS = 15_000;
const NOTICE_MS = 12_000;
export const GESTURE_NOTICE = "gesture";

type Held = { loadable: Loadable<IssueDetail>; at: number; sig: string };
const failure = (error: unknown): string => (error instanceof Error ? error.message : "Lecture impossible.");

export class YouStore {
  private held = new Map<string, Held>();
  private reading = new Set<string>();
  team = new Map<string, Loadable<TeamMember[]>>();
  private teamAt = new Map<string, number>();
  private shown = { asked: [] as string[], held: [] as string[] };
  private writes = new Writes();
  private noticeAt = new Map<string, number>();
  /** The gesture under way: « host/key » and its kind; the buttons of that row wait for its issue. */
  busy: { id: string; kind: "start" | "resume" } | null = null;

  private shell: ShellStore;
  private read: Reader;
  private write: Reader;
  private now: () => number;
  private changed: () => void;

  constructor(shell: ShellStore, read: Reader, write: Reader, now: () => number, changed: () => void) {
    this.shell = shell;
    this.read = read;
    this.write = write;
    this.now = now;
    this.changed = changed;
  }

  /** The details by row id, as the rows read them. */
  get details(): ReadonlyMap<string, Loadable<IssueDetail>> {
    return new Map([...this.held].map(([id, one]) => [id, one.loadable]));
  }

  /** The rows of the shown host, in the order already shown; none before its list is read. */
  rows(): YouRows {
    const host = this.shell.host;
    const issues = host === null ? undefined : valueOf(this.shell.issues.get(host));
    if (issues === undefined) return noRows;
    // A ticket inside the bound whose detail has not come yet is « reading »: its sentence's place is held by grey shapes.
    const details = new Map(this.details);
    for (const issue of this.oldestYou(issues)) if (!details.has(rowId(host!, issue.key))) details.set(rowId(host!, issue.key), LOADING);
    const rows = buildRows(issues, details, this.now(), this.shown);
    this.shown = rows.order;
    return rows;
  }

  /** A notice for every screen, that goes by itself after a while unless a write is still not confirmed. */
  notice(id: string, text: string, tone: "info" | "warning" = "info"): void {
    this.shell.setMessage(id, text, tone);
    this.noticeAt.set(id, this.now());
  }

  /** One turn of the timer (the shell's lists are read by `ShellStore.tick`): the details due, the team, the notices that expire. */
  tick(): void {
    const host = this.shell.host;
    for (const [id, at] of this.noticeAt) {
      if (this.now() - at >= NOTICE_MS && !this.writes.pending) { this.shell.clearMessage(id); this.noticeAt.delete(id); }
    }
    if (host === null) return;
    const list = valueOf(this.shell.issues.get(host));
    if (list !== undefined) void this.readDetails(host, list);
    if (this.now() - (this.teamAt.get(host) ?? -Infinity) >= TEAM_EVERY_MS) void this.readTeam(host);
  }

  private oldestYou(list: IssueSummary[]): IssueSummary[] {
    const dated = (i: IssueSummary): number => { const since = stateOf(i).since; const at = since ? Date.parse(since) : NaN; return Number.isNaN(at) ? Infinity : at; };
    return list.filter(isYou).map((issue, index) => ({ issue, index })).sort((a, b) => dated(a.issue) - dated(b.issue) || a.index - b.index).map(({ issue }) => issue).slice(0, DETAIL_BOUND);
  }

  private async readDetails(host: string, list: IssueSummary[]): Promise<void> {
    const wanted = this.oldestYou(list);
    const ids = new Set(wanted.map((i) => rowId(host, i.key)));
    for (const id of [...this.held.keys()]) if (id.startsWith(`${host}/`) && !ids.has(id)) this.held.delete(id); // a ticket that left the list drops its detail
    const due = wanted.filter((issue) => {
      const id = rowId(host, issue.key);
      const one = this.held.get(id);
      return !this.reading.has(id) && (one === undefined || one.sig !== sigOf(issue) || this.now() - one.at >= DETAIL_EVERY_MS);
    }).slice(0, Math.max(0, DETAIL_PARALLEL - this.reading.size));
    await Promise.all(due.map((issue) => this.readDetail(host, issue)));
  }

  private async readDetail(host: string, issue: IssueSummary): Promise<void> {
    const id = rowId(host, issue.key);
    this.reading.add(id);
    try {
      const reply = await this.read("issues.show", { host, key: issue.key });
      this.hold(id, "data" in reply ? arrived(reply.data as IssueDetail) : missed(this.held.get(id)?.loadable, reply.error.message), sigOf(issue));
    } catch (error) {
      this.hold(id, missed(this.held.get(id)?.loadable, failure(error)), sigOf(issue));
    } finally {
      this.reading.delete(id);
    }
    this.changed();
  }

  private hold(id: string, loadable: Loadable<IssueDetail>, sig: string): void {
    this.held.set(id, { loadable, at: this.now(), sig });
  }

  private async readTeam(host: string): Promise<void> {
    this.teamAt.set(host, this.now());
    try {
      const reply = await this.read("team.list", { host });
      this.team.set(host, "data" in reply ? arrived(reply.data as TeamMember[]) : missed(this.team.get(host), reply.error.message));
    } catch (error) {
      this.team.set(host, missed(this.team.get(host), failure(error)));
    }
    this.changed();
  }

  /**
   * « Donner le départ » or « Reprendre », for the version the row shows. The ticket is read again first: a ticket that no longer offers the
   * gesture, or whose plan version is no longer the one shown, sends nothing. One gesture at a time; an unknown outcome is read back before
   * the next one goes.
   */
  async gesture(row: YouRow, kind: "start" | "resume"): Promise<void> {
    if (this.busy !== null) return this.notice(GESTURE_NOTICE, WORDS.gesture.busy, "warning");
    this.busy = { id: row.id, kind };
    this.changed();
    try {
      const reread = await this.reread(row.host, row.key).catch(() => null);
      if (reread === null) return this.notice(GESTURE_NOTICE, WORDS.gesture.unreadable, "warning");
      if (!offers(kind, reread) || versionOf(reread) !== row.version) {
        this.hold(row.id, arrived(reread), this.held.get(row.id)?.sig ?? "");
        return this.notice(GESTURE_NOTICE, WORDS.gesture.changed, "warning");
      }
      const action = kind === "start" ? "plan.start" : "tickets.resume";
      const outcome = await this.writes.send({
        send: () => this.write(action, { host: row.host, issueKey: row.key }),
        settle: async () => {
          const again = await this.reread(row.host, row.key).catch(() => null);
          return again === null ? null : !offers(kind, again);
        },
      });
      const text = (() => {
        switch (outcome.kind) {
          case "done": return { text: WORDS.gesture.done(kind === "start" ? WORDS.gesture.started : WORDS.gesture.resumed, row.key), tone: "info" as const };
          case "refused": return { text: WORDS.gesture.refused(outcome.message), tone: "warning" as const };
          case "unknown": return { text: WORDS.gesture.unknown, tone: "warning" as const };
          case "busy": return { text: WORDS.gesture.busy, tone: "warning" as const };
          case "settled": return { text: outcome.happened ? WORDS.gesture.settledYes : WORDS.gesture.settledNo, tone: "info" as const };
        }
      })();
      this.notice(GESTURE_NOTICE, text.text, text.tone);
      // The lists move on at once: the ticket that was started or resumed is no longer « à vous ».
      if (outcome.kind === "done") void this.shell.refresh();
    } finally {
      this.busy = null;
      this.changed();
    }
  }

  private async reread(host: string, key: string): Promise<IssueDetail | null> {
    // A reading for a gesture: the engine starts its own, joined to no read under way (T-209.2).
    const reply = await this.read("issues.show", { host, key, fresh: true });
    return "data" in reply ? (reply.data as IssueDetail) : null;
  }
}

const sigOf = (issue: IssueSummary): string => { const view = stateOf(issue); return `${view.reason?.code ?? ""}|${view.reason?.id ?? ""}|${view.since ?? ""}`; };

function offers(kind: "start" | "resume", detail: IssueDetail): boolean {
  return kind === "start" ? detail.mission?.offers?.launch === true : detail.mission?.ticketOffers?.resume === true;
}
