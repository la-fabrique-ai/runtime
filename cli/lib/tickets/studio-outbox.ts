import { createHash, randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { createRequire } from "node:module";
import type { DatabaseSync } from "node:sqlite";
import type { StudioSource } from "./studio-source.ts";
import type { Request, Subtask, Ticket, TicketStatus } from "./model.ts";

export type Publication = {
  seq: number; marker: string; heading: string; text: string; status: TicketStatus | null;
  permanentFailures: number; attempts: number; retryAt: number; attemptedHash: string | null; confirming: number; issue: string;
};
// Charger SQLite seulement pour une base avec publication Studio activée.
const require = createRequire(import.meta.url);
const openDatabase = (file: string): DatabaseSync => new (require("node:sqlite") as typeof import("node:sqlite")).DatabaseSync(file);

const withheld = "Texte conservé dans forge pour protéger des données privées.";
const credentials = [
  /-----BEGIN (?:[A-Z0-9 ]+ )?PRIVATE KEY(?: BLOCK)?-----/,
  /\b(?:AIza|gh[pousr]_|[a-z][a-z0-9]{0,24}_pat_|glpat-|[sr]k_(?:live|test)_|whsec_|sk-|AKIA|xox[baprs]-)[\w-]{8,}/i,
  /\bnpm_[a-z0-9]{8,}\b/i,
  /\.(?<=\beyJ[\w-]+\.)[\w-]+\.[\w-]+/,
  // Chercher le séparateur avant de vérifier le schéma, une fois par URL candidate.
  /(?=:\/\/)(?<=\b[a-z][\w+.-]*):\/\/[^\s/?#@"'<>:]*:[^\s/?#@"'<>]+@/i,
  /\b(?:set-)?cookie["']?[ \t]*:[ \t]*["']?[\w.-]+=\S+/i,
];
const authValue = /\b(?:authorization["']?[ \t]*:[ \t]*["']?(?:([\w!#$%&'*+.^|~-]+)[ \t]+)?|Bearer[ \t]+)([\w.~+/-]+=*)/gi;
// Consommer le nom entier même s'il ne précède pas une affectation.
const assignment = /\b(mot de passe(?=["']?[ \t]*[:=])|[a-z_][\w-]*)(?:["']?[ \t]*([:=])[ \t]*)?/gi;
const sensitiveWord = /(?:^|[_-])(?:token|secret|password|passwd|passphrase|pwd|mdp|apikey|key|mot de passe)(?:$|[_-])/i;
const typeName = /^(?:string|number|boolean|bigint|symbol|unknown|never|void|object|any|undefined|null)$/i;

// Les candidats d'une passe arrivent dans l'ordre. Des clés imbriquées peuvent
// partager une fin de valeur ou de question : chaque recherche conserve sa position.
function nextPosition(text: string, pattern: RegExp) {
  let from = -1, next = -1;
  return (start: number) => {
    if (start > next || start < from) {
      pattern.lastIndex = start;
      next = pattern.exec(text)?.index ?? text.length;
    }
    from = start;
    return next;
  };
}

export function studioText(text: string, token: string): string {
  if (text.includes(token) || credentials.some(pattern => pattern.test(text))) return withheld;
  const punctuation = nextPosition(text, /[?;\n]/g);
  const questionWord = (value: string, end: number) => /^\p{L}+\?$/u.test(value) ||
    (/^\p{L}+$/u.test(value) && text[punctuation(end)] === "?");
  const trimmedEnd = text.trimEnd().length;
  for (const match of text.matchAll(authValue)) {
    const end = match.index + match[0].length;
    const [, scheme, value] = match;
    if (scheme && end >= trimmedEnd) return withheld;
    const prose = scheme ? /^\p{Lu}?\p{Ll}+$/u.test(value) && /^[ \t]*\?/.test(text.slice(end)) : questionWord(value, end);
    if (value.length >= 8 && !prose) return withheld;
  }
  const bareEnd = nextPosition(text, /[\s"',;}]/g);
  const code = nextPosition(text, /[()<>]|\$\{/g);
  for (const match of text.matchAll(assignment)) {
    if (!match[2]) continue;
    const words = match[1].replace(/([A-Z])([A-Z][a-z])/g, "$1_$2").replace(/([a-z0-9])([A-Z])/g, "$1_$2");
    if (!sensitiveWord.test(words)) continue;
    const start = match.index + match[0].length;
    if (text[start] === '"' || text[start] === "'") {
      const literal = /^(?:"([^"\n]*)"|'([^'\n]*)')/.exec(text.slice(start));
      if (literal) {
        const value = literal[1] ?? literal[2];
        if (value.length >= 8 && !/[\s()<>]|\$\{/.test(value)) return withheld;
      }
      continue;
    }
    const end = bareEnd(start);
    if (end - start < 8 || code(start) < end) continue;
    const value = text.slice(start, end);
    if (!typeName.test(value) && !/^(?:[a-z_$][\w$]*\??\.)+[a-z_$][\w$]*!?$/i.test(value) &&
        !(match[2] === ":" && questionWord(value, end))) return withheld;
  }
  return text;
}

export function commentHash(body: string): string {
  return createHash("sha256").update(body).digest("hex");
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

  migrate(token: string) {
    const version = () => Number(this.db.prepare("PRAGMA user_version").get()?.user_version);
    if (version() >= 7) return;
    this.transaction(() => {
      const from = version();
      if (from >= 7) return;
      this.db.exec("CREATE TABLE IF NOT EXISTS read_pause (id INTEGER PRIMARY KEY, retryAt INTEGER NOT NULL, issue TEXT NOT NULL)");
      if (from === 6) {
        // En v6, une pause de lecture pouvait être enfouie dans le recul du PATCH.
        const refusal = this.transitionRefusal();
        if (refusal?.issue) {
          const quota = /^rate limit reached\. Publication will retry in (\d+) seconds\.$/.exec(refusal.issue);
          if (quota) {
            const wait = Number(quota[1]) * 1000;
            const at = refusal.retryAt - Math.max(refusal.delay, wait);
            this.pauseReads(at + Math.max(20_000, wait), null);
          } else if (refusal.issue.startsWith("token refused or expired.") || refusal.issue.includes("token’s write scope")) {
            this.pauseReads(Math.min(refusal.retryAt, Date.now() + 20_000), refusal.issue);
          }
          if (this.readPause()) this.clearStatusReadError();
        }
        this.db.exec("PRAGMA user_version=7");
        return;
      }
      this.db.exec(`CREATE TABLE IF NOT EXISTS transition_refusal (id INTEGER PRIMARY KEY, status INTEGER NOT NULL,
        category TEXT, delay INTEGER NOT NULL DEFAULT 20000, retryAt INTEGER NOT NULL DEFAULT 0, issue TEXT NOT NULL DEFAULT '');`);
      if (!this.db.prepare("SELECT 1 FROM pragma_table_info('transition_refusal') WHERE name='category'").get()) {
        this.db.exec(`ALTER TABLE transition_refusal ADD COLUMN category TEXT;
          ALTER TABLE transition_refusal ADD COLUMN delay INTEGER NOT NULL DEFAULT 20000;
          ALTER TABLE transition_refusal ADD COLUMN retryAt INTEGER NOT NULL DEFAULT 0;
          ALTER TABLE transition_refusal ADD COLUMN issue TEXT NOT NULL DEFAULT '';`);
      }
      if (from === 5) { this.db.exec("PRAGMA user_version=7"); return; }
      if (from === 4) return;
      if (!this.db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='events'").get()) {
        this.db.exec(`CREATE TABLE events (
          seq INTEGER PRIMARY KEY, fact TEXT NOT NULL, version TEXT NOT NULL,
          marker TEXT NOT NULL, heading TEXT NOT NULL, text TEXT NOT NULL, status TEXT, sent INTEGER NOT NULL DEFAULT 0,
          permanentFailures INTEGER NOT NULL DEFAULT 0, attempts INTEGER NOT NULL DEFAULT 0, retryAt INTEGER NOT NULL DEFAULT 0, attemptedHash TEXT,
          confirming INTEGER NOT NULL DEFAULT 0, issue TEXT NOT NULL DEFAULT ''
        );
        CREATE INDEX fact_history ON events(fact, seq);
        CREATE INDEX pending ON events(sent, seq);
        PRAGMA user_version=7;`);
        return;
      }
      if (from < 2) {
        // Ces compteurs mélangeaient lectures, authentification et refus de POST.
        this.db.exec(`ALTER TABLE events RENAME COLUMN attemptedBody TO attemptedHash;
          UPDATE events SET attempts=0,permanentFailures=0,retryAt=0,issue='' WHERE sent=0;
          UPDATE events SET issue=replace(issue,' Publication will retry.','') WHERE sent=2;`);
      }
      for (const row of this.db.prepare("SELECT seq,text,attemptedHash FROM events WHERE text<>'' OR attemptedHash IS NOT NULL").all()) {
        const hash = from < 2 && typeof row.attemptedHash === "string" ? commentHash(row.attemptedHash) : row.attemptedHash;
        this.db.prepare("UPDATE events SET text=?,attemptedHash=? WHERE seq=?").run(studioText(String(row.text), token), hash, row.seq);
      }
      // confirming=2 atteste de la signature. Seule une empreinte conservée prouve l’édition.
      this.db.exec(`UPDATE events SET sent=CASE WHEN attemptedHash IS NULL THEN 1 ELSE 3 END,
        text='',attemptedHash=NULL,issue='',confirming=0 WHERE sent=0 AND confirming=2;
        PRAGMA user_version=4;`);
    });
    // Après un arrêt, reprendre la réécriture physique avant de livrer le journal.
    if (version() === 4) this.db.exec("VACUUM; PRAGMA user_version=7");
  }

  capture(ticket: Ticket, requests: Request[], subtasks: () => Subtask[], answerMtime: (id: string) => string,
    phaseAt: string, token: string): void {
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
  acknowledge(seq: number, edited = false) {
    this.db.prepare("UPDATE events SET sent=?,text='',attemptedHash=NULL,confirming=0,issue='' WHERE seq=?").run(edited ? 3 : 1, seq);
  }
  edited(limit: number) {
    return this.db.prepare("SELECT seq,marker FROM events WHERE sent=3 ORDER BY seq LIMIT ?").all(limit) as { seq: number; marker: string }[];
  }
  static confirmEdited(folder: string, events: { seq: number; marker: string }[]) {
    const journal = openDatabase(join(folder, "events.sqlite"));
    try {
      const confirm = journal.prepare("UPDATE events SET sent=1 WHERE sent=3 AND seq=? AND marker=?");
      for (const event of events) confirm.run(event.seq, event.marker);
    } finally { journal.close(); }
  }
  sending(seq: number, body: string) {
    this.db.prepare("UPDATE events SET attemptedHash=?,confirming=1 WHERE seq=?").run(commentHash(body), seq);
  }
  waitForReceipt(seq: number) {
    this.db.prepare("UPDATE events SET confirming=0,retryAt=?,issue=? WHERE seq=?")
      .run(Date.now() + 20_000, "waiting one pass to confirm the comment before retrying.", seq);
  }
  transitionRefused(status: number, category: string) {
    this.db.prepare("INSERT OR REPLACE INTO transition_refusal(id,status,category,delay,retryAt) VALUES (1,?,?,20000,?)")
      .run(status, category, Date.now() + 20_000);
  }
  transitionRefusal() {
    return this.db.prepare("SELECT status,category,delay,retryAt,issue FROM transition_refusal WHERE id=1").get() as
      { status: number; category: string | null; delay: number; retryAt: number; issue: string } | undefined;
  }
  pauseReads(retryAt: number, authError: string | null) {
    const issue = authError ?? `rate limit reached. Publication can retry at ${new Date(retryAt).toISOString()}.`;
    this.db.prepare("INSERT OR REPLACE INTO read_pause(id,retryAt,issue) VALUES (1,?,?)").run(retryAt, issue);
  }
  readPause() {
    return this.db.prepare("SELECT retryAt,issue FROM read_pause WHERE id=1").get() as { retryAt: number; issue: string } | undefined;
  }
  resumeReads() {
    this.db.exec("DELETE FROM read_pause");
  }
  nextReadAt(event: Publication | undefined): number | undefined {
    const pause = this.readPause();
    if (event) return Math.max(event.retryAt, pause?.retryAt ?? 0);
    const refusal = this.transitionRefusal();
    if (!refusal?.category) return;
    const phase = this.db.prepare("SELECT version FROM events WHERE fact='status' ORDER BY seq DESC LIMIT 1").get()?.version;
    if (phase === "done" || phase === "cancelled") {
      this.clearTransitionRefusal();
      if (pause) this.resumeReads();
      return;
    }
    return pause?.retryAt ?? refusal.retryAt;
  }
  deferStatusRead(issue = "") {
    this.db.prepare(`UPDATE transition_refusal SET delay=min(2*delay,3600000),
      retryAt=?+min(2*delay,3600000),issue=? WHERE id=1`).run(Date.now(), issue);
  }
  clearStatusReadError() {
    this.db.exec("UPDATE transition_refusal SET issue='' WHERE id=1");
  }
  clearTransitionRefusal() {
    this.db.exec("DELETE FROM transition_refusal");
  }
  rejectedPost(seq: number) {
    this.db.prepare("UPDATE events SET confirming=0 WHERE seq=?").run(seq);
  }
  failed(event: Publication, reason: string, delay: number, permanentStatus: number, rejected: boolean) {
    const attempts = event.attempts + 1;
    const permanentFailures = permanentStatus ? (event.issue === reason ? event.permanentFailures + 1 : 1) : 0;
    const abandoned = permanentFailures >= 3;
    const issue = abandoned ? "Event " + event.seq + " abandoned after three identical comment refusals (HTTP " + permanentStatus + "). The local ticket retains the text." : reason;
    this.db.prepare(`UPDATE events SET sent=?,attempts=?,permanentFailures=?,issue=?,retryAt=?,
      attemptedHash=CASE WHEN ? THEN NULL ELSE attemptedHash END, confirming=CASE WHEN ? THEN 0 ELSE confirming END WHERE seq=?`)
      .run(abandoned ? 2 : 0, attempts, permanentFailures, issue, Date.now() + delay, Number(rejected || abandoned), Number(rejected || abandoned), event.seq);
  }
  problems(): string[] {
    const pause = this.readPause();
    if (pause) return [pause.issue];
    const abandoned = this.db.prepare("SELECT issue FROM events WHERE sent=2 AND seq > (SELECT coalesce(max(seq),0) FROM events WHERE sent IN (1,3)) ORDER BY seq DESC LIMIT 1").get();
    const refused = this.transitionRefusal();
    // Un refus antérieur au stockage de la catégorie reste visible une dernière passe.
    if (refused?.category === null) this.db.exec("DELETE FROM transition_refusal WHERE category IS NULL");
    const warning = refused && (refused.issue || "status transition refused (HTTP " + refused.status + "). Check the task’s workflow and permissions.");
    return [warning, abandoned?.issue, this.next()?.issue].filter((s): s is string => typeof s === "string" && !!s);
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
