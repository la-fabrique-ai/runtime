// Les sous-tâches d'un ticket du Studio deviennent des `soustache` de sa tâche
// (spec docs/superpowers/specs/2026-12-07-studio-subtasks-design.md). Le pont
// lit les fichiers des sous-tâches sans jamais les écrire : l'identité rendue
// par le Studio, la commande de création en vol, la dernière catégorie
// confirmée et un refus de transition vivent dans le journal de publication du
// ticket (décision 107). Un journal perdu retrouve ses items par le préfixe
// `<id> · ` de leur titre.
import { randomUUID } from "node:crypto";
import { studioText, type StudioOutbox } from "./outbox.ts";
import { studioId, studioKey, type StudioSettings, type StudioSource } from "../../../../shared/src/ticket/studio-source.ts";
import type { Subtask, SubtaskStatus, Ticket } from "../../../../shared/src/ticket/model.ts";
import { object, StudioError } from "../../../../shared/src/studio-http.ts";

const CATEGORIES = ["todo", "in_progress", "done"] as const;
type Category = (typeof CATEGORIES)[number];
const rank = (c: string | null) => CATEGORIES.indexOf(c as Category);
const MAX_WRITES = 20;
const TITLE_MAX = 200;
const DESCRIPTION_MAX = 20_000;

export function subtaskCategory(status: SubtaskStatus): Category {
  return status === "ready" ? "todo" : status === "in-dev" ? "in_progress" : "done";
}

type Row = {
  id: string; studioId: string | null; studioKey: string | null; commandKey: string | null; body: string | null;
  category: string | null; refused: string | null; noted: number;
};
export type Read = (path: string, write?: { method: "POST" | "PATCH"; data: Record<string, unknown> }) => Promise<Record<string, unknown>>;
export type Create = (data: Record<string, unknown>, idempotencyKey: string) => Promise<Record<string, unknown>>;

function journal(box: StudioOutbox): Map<string, Row> {
  box.db.exec(`CREATE TABLE IF NOT EXISTS subtasks (id TEXT PRIMARY KEY, studioId TEXT, studioKey TEXT,
    commandKey TEXT, body TEXT, category TEXT, refused TEXT, noted INTEGER NOT NULL DEFAULT 0)`);
  const rows = box.db.prepare("SELECT * FROM subtasks").all() as Row[];
  return new Map(rows.map(r => [r.id, { ...r }]));
}
function save(box: StudioOutbox, row: Row) {
  box.db.prepare(`INSERT OR REPLACE INTO subtasks(id,studioId,studioKey,commandKey,body,category,refused,noted)
    VALUES (?,?,?,?,?,?,?,?)`).run(row.id, row.studioId, row.studioKey, row.commandKey, row.body, row.category, row.refused, row.noted);
}

const isOpen = (ticket: Ticket) => ticket.status !== "done" && ticket.status !== "cancelled";
const blocked = (row: Row, want: Category) => row.refused !== null && rank(row.refused) >= rank(want);

// Ce qu'une sous-tâche attend encore du Studio, d'après les fichiers et le journal.
function needs(s: Subtask, row: Row | undefined, open: boolean): boolean {
  if (!row?.studioId) return row?.commandKey ? true : open && s.status !== "cancelled";
  const want = subtaskCategory(s.status);
  if (rank(want) > rank(row.category) && !blocked(row, want)) return true;
  return s.status === "cancelled" && !row.noted;
}

const ordered = (subtasks: Subtask[]) => [...subtasks].sort((a, b) =>
  a.position - b.position || a.rank - b.rank || Number(a.id.split(".")[1]) - Number(b.id.split(".")[1]));

export function subtasksDue(box: StudioOutbox, ticket: Ticket, subtasks: Subtask[]): boolean {
  const known = journal(box);
  const open = isOpen(ticket);
  return subtasks.some(s => needs(s, known.get(s.id), open));
}

// La commande de création d'une sous-tâche. Le texte passe le filtre des commentaires.
export function subtaskBody(settings: StudioSettings, source: StudioSource, s: Subtask, token: string,
  statusId: string | undefined): Record<string, unknown> {
  const line = s.title ?? s.text.split("\n").map(l => l.trim()).find(l => l !== "") ?? "";
  const filtered = line === "" ? "" : studioText(line, token);
  const title = (filtered === line && line !== "" ? s.id + " · " + line : s.id).slice(0, TITLE_MAX);
  const text = (s.kind === "fix" && s.fixes ? "Correctif de " + s.fixes + ".\n\n" : "") + s.text;
  const description = studioText(text, token).slice(0, DESCRIPTION_MAX);
  return {
    backlogKey: settings.backlog, type: "soustache", parentKey: source.key, title,
    ...(description.trim() === "" ? {} : { description }),
    ...(s.kind === "fix" ? { kind: "bug" } : {}),
    ...(statusId === undefined ? {} : { statusId }),
  };
}

const cancelHead = (id: string) => "Forge · " + id + " · Annulée dans forge";
const cancelTail = (id: string) => "\n\n[forge " + id + " · annulée]";

type Child = { id: string; key: string; title: string; statusId: string };

// Une passe sur les sous-tâches d'un ticket. Les erreurs d'authentification,
// de portée et de quota remontent à l'appelant, qui suspend la publication ;
// les autres deviennent des problèmes de la passe.
export async function syncSubtasks(ticket: Ticket, subtasks: Subtask[], source: StudioSource, settings: StudioSettings,
  box: StudioOutbox, read: Read, create: Create, token: string): Promise<string[]> {
  const known = journal(box);
  const open = isOpen(ticket);
  const due = ordered(subtasks).filter(s => needs(s, known.get(s.id), open));
  if (due.length === 0) return [];

  const { statuses } = await read("backlogs/" + settings.backlog + "/statuses");
  if (!Array.isArray(statuses)) throw new StudioError("cannot read the backlog’s status categories.");
  const categoryOf = new Map<string, string>();
  const first = new Map<string, string>();
  for (const raw of statuses) {
    const st = object(raw);
    if (!studioId(st.id) || typeof st.category !== "string") throw new StudioError("cannot verify the backlog’s statuses.");
    categoryOf.set(st.id, st.category);
    if (!first.has(st.category)) first.set(st.category, st.id);
  }
  const task = object((await read("items/" + source.key)).item);
  if (task.id !== source.id || task.key !== source.key || task.type !== "tache" || object(task.backlog).key !== settings.backlog) {
    throw new StudioError("task moved or identity changed. Restore the original task to resume its sub-tasks.");
  }
  if (!Array.isArray(task.children)) throw new StudioError("cannot read the task’s sub-tasks.");
  const children: Child[] = task.children.map(object).map(c => {
    if (!studioId(c.id) || !studioKey(c.key, settings.backlog) || typeof c.title !== "string" || typeof c.statusId !== "string") {
      throw new StudioError("cannot verify the task’s sub-tasks.");
    }
    return { id: c.id, key: c.key as string, title: c.title, statusId: c.statusId };
  });

  const problems: string[] = [];
  let writes = 0;
  for (const s of due) {
    if (writes >= MAX_WRITES) break;
    const row: Row = known.get(s.id) ??
      { id: s.id, studioId: null, studioKey: null, commandKey: null, body: null, category: null, refused: null, noted: 0 };
    try {
      if (!row.studioId) {
        if (!row.commandKey) {
          // Un journal perdu : les items déjà créés portent l'id en tête de leur titre.
          const mine = children.filter(c => c.title === s.id || c.title.startsWith(s.id + " · "));
          if (mine.length > 1) { problems.push(s.id + ": several Studio sub-tasks carry this id. Keep one in the Studio."); continue; }
          if (mine.length === 1) {
            Object.assign(row, { studioId: mine[0].id, studioKey: mine[0].key, category: categoryOf.get(mine[0].statusId) ?? null });
            save(box, row);
          }
        }
        if (!row.studioId) {
          if (!row.commandKey) {
            const body = subtaskBody(settings, source, s, token, first.get(subtaskCategory(s.status)));
            Object.assign(row, { commandKey: "runtime-" + randomUUID(), body: JSON.stringify(body) });
            save(box, row);
          }
          writes++;
          let answer: Record<string, unknown>;
          try {
            answer = await create(JSON.parse(row.body!) as Record<string, unknown>, row.commandKey!);
          } catch (error) {
            // Un refus certain n'a rien créé : la commande part, la passe suivante en refait une.
            if (error instanceof StudioError && error.kind !== "scope" && [400, 403, 404, 413, 422].includes(error.status)) {
              Object.assign(row, { commandKey: null, body: null });
              save(box, row);
            }
            throw error;
          }
          const item = object(answer.item);
          if (!studioId(item.id) || !studioKey(item.key, settings.backlog) || item.type !== "soustache" || item.parentId !== source.id) {
            throw new StudioError("the Studio returned a sub-task without a valid identity.");
          }
          const category = object(item.status).category;
          Object.assign(row, { studioId: item.id, studioKey: item.key, commandKey: null, body: null,
            category: typeof category === "string" ? category : null });
          save(box, row);
        }
      } else {
        const child = children.find(c => c.id === row.studioId);
        if (!child) { problems.push(s.id + ": its Studio sub-task " + row.studioKey + " was deleted or moved. It is left alone."); continue; }
        row.category = categoryOf.get(child.statusId) ?? row.category;
        save(box, row);
      }

      const want = subtaskCategory(s.status);
      if (rank(want) > rank(row.category) && !blocked(row, want)) {
        const target = first.get(want);
        if (!target) throw new StudioError("the backlog has no status in category " + want + ".");
        writes++;
        try {
          const changed = object((await read("items/" + row.studioKey, { method: "PATCH", data: { statusId: target } })).item);
          if (changed.id !== row.studioId || object(changed.status).category !== want) {
            throw new StudioError("cannot confirm the sub-task’s status change.");
          }
          Object.assign(row, { category: want, refused: null });
          save(box, row);
        } catch (error) {
          if (!(error instanceof StudioError && error.kind !== "scope" && [403, 409, 422].includes(error.status))) throw error;
          row.refused = want;
          save(box, row);
          problems.push(s.id + ": the Studio refused to move its sub-task " + row.studioKey + " (HTTP " + error.status +
            "). Check the workflow and permissions.");
        }
      }

      if (s.status === "cancelled" && !row.noted) {
        const detail = object((await read("items/" + row.studioKey)).item);
        const comments = Array.isArray(detail.comments) ? detail.comments.map(c => object(c).body) : null;
        if (detail.id !== row.studioId || comments === null) throw new StudioError("cannot verify the sub-task’s comments.");
        const head = cancelHead(s.id), tail = cancelTail(s.id);
        if (!comments.some(b => typeof b === "string" && b.startsWith(head) && b.endsWith(tail))) {
          writes++;
          const body = head + "\n\nCette sous-tâche ne sera pas développée." + tail;
          const saved = object((await read("items/" + row.studioKey + "/comments", { method: "POST", data: { body } })).comment);
          if (!studioId(saved.id)) throw new StudioError("cannot confirm the sub-task’s comment.");
        }
        row.noted = 1;
        save(box, row);
      }
    } catch (error) {
      if (error instanceof StudioError && (error.status === 401 || error.status === 429 || error.kind === "scope")) throw error;
      if (error instanceof StudioError && error.status === 409 && error.method === "POST") {
        problems.push(s.id + ": the Studio refused to create its sub-task again (its first item was deleted). " +
          "Remove its row from the ticket’s publication journal to create a new one.");
      } else problems.push(s.id + ": " + (error instanceof StudioError ? error.message : "cannot record the sub-task in the publication journal."));
      // Le réseau ou un Studio en panne : la suite attend la prochaine passe.
      if (!(error instanceof StudioError) || error.status === 0 || error.status >= 500) break;
    }
  }
  return problems;
}
