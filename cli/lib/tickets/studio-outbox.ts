import { createHash, randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { createRequire } from "node:module";
import type { DatabaseSync } from "node:sqlite";
import type { Request, Subtask, Ticket, TicketStatus } from "./model.ts";

export type Publication = { seq: number; marker: string; heading: string; text: string; status: TicketStatus | null };
// Charger SQLite seulement pour une base avec publication Studio activée.
const require = createRequire(import.meta.url);
const openDatabase = (file: string): DatabaseSync => new (require("node:sqlite") as typeof import("node:sqlite")).DatabaseSync(file);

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

export function outboxFolder(base: string, origin: string, uuid: string) {
  return join(base, ".studio-outbox", createHash("sha256").update(origin).digest("hex"), uuid);
}

// Les transactions de capture restent synchrones et courtes. Le verrou de livraison
// appartient à un autre fichier SQLite et tombe même si le processus est tué.
export class StudioOutbox {
  readonly db: DatabaseSync;
  readonly folder: string;
  constructor(folder: string) {
    this.folder = folder;
    mkdirSync(folder, { recursive: true, mode: 0o700 });
    this.db = openDatabase(join(folder, "events.sqlite"));
    try {
      this.db.exec(`PRAGMA busy_timeout=5000;
        CREATE TABLE IF NOT EXISTS events (
          seq INTEGER PRIMARY KEY, fact TEXT NOT NULL, version TEXT NOT NULL,
          marker TEXT NOT NULL, heading TEXT NOT NULL, text TEXT NOT NULL, status TEXT, sent INTEGER NOT NULL DEFAULT 0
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

  capture(ticket: Ticket, requests: Request[], subtasks: () => Subtask[]): void {
    const append = (fact: string, version: string, heading: string, text: () => string, status: TicketStatus | null = null) => {
      const last = this.db.prepare("SELECT version FROM events WHERE fact=? ORDER BY seq DESC LIMIT 1").get(fact);
      if (last?.version === version) return;
      this.db.prepare("INSERT INTO events(fact,version,marker,heading,text,status) VALUES (?,?,?,?,?,?)")
        .run(fact, version, randomUUID(), heading, text(), status);
    };
    const trackStatus = () => append("status", ticket.status, labels[ticket.status] + " (" + ticket.status + ")", () =>
      ticket.status === "done" || ticket.status === "cancelled" ? references(subtasks()) : "", ticket.status);
    // Pour les tickets anciens, les dates connues départagent les faits encore présents.
    // L'état terminal constaté à l'installation suit les demandes auxquelles il met fin.
    if (ticket.status !== "done" && ticket.status !== "cancelled") trackStatus();
    const facts: { at: string; record: () => void }[] = [];
    for (const q of requests) {
      const about = q.subtask ? " · " + q.subtask : "";
      facts.push({ at: q.at, record: () => append("request-" + q.id, "1", "Demande " + q.id + about, () =>
        [q.text, q.context && "Contexte · " + q.context, q.recommended && "Choix proposé · " + q.recommended].filter(Boolean).join("\n\n")) });
      if (q.answer !== null) {
        const answer = q.answer;
        const version = q.revision + "-" + createHash("sha256").update(answer).digest("hex");
        facts.push({ at: q.answeredAt ?? q.at, record: () => append("answer-" + q.id, version,
          "Réponse à la demande " + q.id + " · version " + q.revision + about, () => answer + "\n\nQuestion · " + q.text) });
      }
    }
    for (const fact of facts.sort((a, b) => a.at.localeCompare(b.at))) fact.record();
    if (ticket.status === "done" || ticket.status === "cancelled") trackStatus();
  }

  next(): Publication | undefined {
    return this.db.prepare("SELECT seq,marker,heading,text,status FROM events WHERE sent=0 ORDER BY seq LIMIT 1").get() as Publication | undefined;
  }
  acknowledge(seq: number) {
    this.db.prepare("UPDATE events SET sent=1 WHERE seq=?").run(seq);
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
