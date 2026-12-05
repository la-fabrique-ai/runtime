import { createHash, randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { createRequire } from "node:module";
import type { DatabaseSync } from "node:sqlite";
import type { StudioSource } from "./studio-source.ts";
import type { Request, Subtask, Ticket, TicketStatus } from "./model.ts";

export type Publication = {
  seq: number; marker: string; heading: string; text: string; status: TicketStatus | null;
  permanentFailures: number; attempts: number; retryAt: number; attemptedBody: string | null; confirming: number; issue: string;
};
// Charger SQLite seulement pour une base avec publication Studio activée.
const require = createRequire(import.meta.url);
const openDatabase = (file: string): DatabaseSync => new (require("node:sqlite") as typeof import("node:sqlite")).DatabaseSync(file);

const withheld = "Texte conservé dans forge pour protéger des données privées.";
const credentials = [
  /-----BEGIN (?:[A-Z0-9 ]+ )?PRIVATE KEY(?: BLOCK)?-----/,
  /\b(?:npm_|AIza|gh[pousr]_|[a-z][a-z0-9]{0,24}_pat_|glpat-|sk_live_|sk_test_|sk-|AKIA|xox[baprs]-)[\w-]{8,}/i,
  /\beyJ[\w-]+\.[\w-]+\.[\w-]+/,
  /(?:^|[\s{"'])(?:authorization|(?:set-)?cookie)["']?[ \t]*:[ \t]*\S/im,
  /(?:^|[^a-z0-9])(?:auth[_-]?token|token|password|passwd|passphrase|pwd|mdp|mot de passe|(?:api|access|private)[_-]?key|secret(?:[_-]key(?:[_-]base)?)?)["']?[ \t]*[:=][ \t]*["']?[^\s"'{};,]{12,}/i,
];

export function studioText(text: string, token: string): string {
  return text.includes(token) || credentials.some(pattern => pattern.test(text)) ? withheld : text;
}

const labels: Record<TicketStatus, string> = {
  todo: "À faire", spec: "En préparation", dev: "En développement", qa: "En test", "human-review": "À valider",
  "pr-review": "En revue de pull request", done: "Travail livré", cancelled: "Travail abandonné",
};

function references(subtasks: Subtask[]): string {
  const refs = new Set<string>();
  for (const s of subtasks) {
    if (s.branch === "agent/" + s.id) refs.add(s.branch);
    if (s.pr && /^https:\/\/github\.com\/[a-z\d_.-]+\/[a-z\d_.-]+\/pull\/[1-9]\d*$/i.test(s.pr)) refs.add(s.pr);
  }
  return [...refs].join("\n");
}

export function outboxFolder(base: string, ticket: string, source: StudioSource) {
  return join(base, ".studio-outbox", ticket, createHash("sha256").update(source.origin).digest("hex"), source.id);
}

// Les transactions de capture restent synchrones et courtes. Le verrou de livraison
// appartient à un autre fichier SQLite et tombe même si le processus est tué.
export class StudioOutbox {
  readonly db: DatabaseSync;
  readonly folder: string;
  constructor(folder: string) {
    this.folder = folder;
    // Le groupe partagé de la base peut traverser le journal pour les sauvegardes.
    mkdirSync(folder, { recursive: true, mode: 0o770 });
    this.db = openDatabase(join(folder, "events.sqlite"));
    try {
      this.db.exec(`PRAGMA busy_timeout=0;
        CREATE TABLE IF NOT EXISTS events (
          seq INTEGER PRIMARY KEY, fact TEXT NOT NULL, version TEXT NOT NULL,
          marker TEXT NOT NULL, heading TEXT NOT NULL, text TEXT NOT NULL, status TEXT, sent INTEGER NOT NULL DEFAULT 0,
          permanentFailures INTEGER NOT NULL DEFAULT 0, attempts INTEGER NOT NULL DEFAULT 0, retryAt INTEGER NOT NULL DEFAULT 0, attemptedBody TEXT,
          confirming INTEGER NOT NULL DEFAULT 0, issue TEXT NOT NULL DEFAULT ''
        );
        CREATE INDEX IF NOT EXISTS fact_history ON events(fact, seq);
        CREATE INDEX IF NOT EXISTS pending ON events(sent, seq);`);
    } catch (error) { this.db.close(); throw error; }
  }

  transaction<T>(action: () => T): T {
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const value = action();
      this.db.exec("COMMIT");
      return value;
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    }
  }

  capture(ticket: Ticket, requests: Request[], subtasks: () => Subtask[], answerMtime: (id: string) => string,
    phaseAt: string, token: string): void {
    // Les journaux du prototype contiennent parfois les textes avant filtrage.
    if (this.db.prepare("PRAGMA user_version").get()?.user_version === 0) {
      for (const row of this.db.prepare("SELECT seq,text,attemptedBody FROM events WHERE text<>'' OR attemptedBody IS NOT NULL").all()) {
        const text = studioText(String(row.text), token);
        const body = typeof row.attemptedBody === "string" && studioText(row.attemptedBody, token) !== row.attemptedBody ? null : row.attemptedBody;
        if (text !== row.text || body !== row.attemptedBody)
          this.db.prepare("UPDATE events SET text=?,attemptedBody=? WHERE seq=?").run(text, body, row.seq);
      }
      this.db.exec("PRAGMA user_version=1");
    }
    const first = !this.db.prepare("SELECT 1 FROM events WHERE fact='status' LIMIT 1").get();
    const closed = ticket.status === "done" || ticket.status === "cancelled";
    const skipHistory = first && closed;
    const append = (fact: string, version: string, heading: string, text: () => string, status: TicketStatus | null = null) => {
      const last = this.db.prepare("SELECT version FROM events WHERE fact=? ORDER BY seq DESC LIMIT 1").get(fact);
      if (last?.version === version) return;
      this.db.prepare("INSERT INTO events(fact,version,marker,heading,text,status,sent) VALUES (?,?,?,?,?,?,?)")
        .run(fact, version, randomUUID(), heading, skipHistory ? "" : studioText(text(), token), last ? status : null, Number(skipHistory));
    };
    const trackStatus = () => append("status", ticket.status, labels[ticket.status] + " (" + ticket.status + ")", () =>
      closed ? references(subtasks()) : "", ticket.status);
    if (first) trackStatus();
    const facts: { at: string; record: () => void }[] = [];
    for (const q of requests) {
      const about = q.subtask ? " · " + q.subtask : "";
      facts.push({ at: q.at, record: () => append("request-" + q.id, "1", "Demande " + q.id + about, () =>
        [q.text, q.context && "Contexte · " + q.context, q.recommended && "Choix proposé · " + q.recommended].filter(Boolean).join("\n\n")) });
      if (q.answer !== null) {
        const answer = q.answer;
        const version = q.revision + "-" + createHash("sha256").update(answer).digest("hex");
        facts.push({ at: q.answeredAt ?? answerMtime(q.id), record: () => append("answer-" + q.id, version,
          "Réponse à la demande " + q.id + " · version " + q.revision + about, () => answer + "\n\nQuestion · " + q.text) });
      }
    }
    // À la même milliseconde, conserver demande, réponse, puis phase.
    if (!first) facts.push({ at: phaseAt, record: trackStatus });
    for (const fact of facts.sort((a, b) => Date.parse(a.at) - Date.parse(b.at))) fact.record();
  }

  next(): Publication | undefined {
    return this.db.prepare("SELECT * FROM events WHERE sent=0 ORDER BY seq LIMIT 1").get() as Publication | undefined;
  }
  acknowledge(seq: number) {
    this.db.prepare("UPDATE events SET sent=1,text='',attemptedBody=NULL,issue='' WHERE seq=?").run(seq);
  }
  sending(seq: number, body: string) {
    this.db.prepare("UPDATE events SET attemptedBody=?,confirming=1 WHERE seq=?").run(body, seq);
  }
  waitForReceipt(seq: number) {
    this.db.prepare("UPDATE events SET confirming=0,retryAt=?,issue=? WHERE seq=?")
      .run(Date.now() + 20_000, "waiting one pass to confirm the comment before retrying.", seq);
  }
  failed(event: Publication, reason: string, delay: number, permanent: boolean, rejected: boolean) {
    const attempts = event.attempts + 1;
    const permanentFailures = permanent ? (event.issue === reason ? event.permanentFailures + 1 : 1) : 0;
    const abandoned = permanentFailures >= 3;
    const issue = abandoned ? "Event " + event.seq + " abandoned after three attempts: " + reason : reason;
    this.db.prepare(`UPDATE events SET sent=?,attempts=?,permanentFailures=?,issue=?,retryAt=?,
      attemptedBody=CASE WHEN ? THEN NULL ELSE attemptedBody END, confirming=CASE WHEN ? THEN 0 ELSE confirming END WHERE seq=?`)
      .run(abandoned ? 2 : 0, attempts, permanentFailures, issue, Date.now() + delay, Number(rejected || abandoned), Number(rejected || abandoned), event.seq);
  }
  problems(): string[] {
    const abandoned = this.db.prepare("SELECT issue FROM events WHERE sent=2 AND seq > (SELECT coalesce(max(seq),0) FROM events WHERE sent=1) ORDER BY seq DESC LIMIT 1").get();
    return [abandoned?.issue, this.next()?.issue].filter((s): s is string => typeof s === "string" && !!s);
  }
  async deliver(action: () => Promise<void>): Promise<void> {
    const lock = openDatabase(join(this.folder, "delivery.sqlite"));
    try {
      try { lock.exec("BEGIN IMMEDIATE"); } catch (error) {
        if ((error as { errcode?: number }).errcode === 5) return;
        throw error;
      }
      await action();
    } finally { lock.close(); }
  }
}
