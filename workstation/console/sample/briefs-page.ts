// The page of a deposited brief in the test console (T-197): a folder of several files with an image (« exports »), tickets of different stages (one to prepare, one under way, one made from an older
// version), and a brief modified on this machine. Built with the shared rules of the real engine (shared/src/console-engine/), no host and no file read: the image is drawn here (captures.ts) and kept
// through the real engine's own cache, so the screen shows it as it will show a real one.
import { join } from "node:path";
import { homedir } from "node:os";
import { summaryOf } from "../../../shared/src/console-engine/brief-summary.ts";
import { nextToPrepare, optionsCard, versionsCard, waitingForSpec, type PageTicket } from "../../../shared/src/console-engine/brief-page.ts";
import { BriefImageCache, checkImage } from "../../src/services/briefs/image-cache.ts";
import { under } from "../engine/captures-view.ts";
import { CommandError, type BriefPage, type BriefPageRequest, type BriefPageFileRead, type BriefPageTicket, type Results } from "../engine/contract.ts";
import { issueOf } from "../engine/from-runtime.ts";
import { HOST, LINES } from "./data.ts";
import { IMAGES } from "./captures.ts";
import { DEPOSITED } from "./briefs.ts";

const TEXTS: Record<string, string> = {
  "exports/brief.md": "# Export a report as a file\n\nThe person chooses the columns of a report and keeps the result as a file.\n\n## What is asked\n\n- The file is a CSV.\n- The name says what the file holds.\n- The dates keep the person's own format.\n\n## Not asked\n\nSending the file by mail.\n\n```\nname,total\nOrders,12\n```\n",
  "exports/notes.txt": "Columns the person asked for in the interviews:\n  name\n  date\n  total\n",
  "exports/columns.csv": "name,date,total\nOrders,2026-01-02,12\nReturns,2026-01-03,2\n",
};
const FILES = [
  { path: "exports/brief.md", bytes: 4_210, kind: "text" as const }, { path: "exports/columns.csv", bytes: 112, kind: "text" as const },
  { path: "exports/mockup.png", bytes: 41_000, kind: "image" as const }, { path: "exports/notes.txt", bytes: 96, kind: "text" as const },
  { path: "exports/scan.pdf", bytes: 880_000, kind: "other" as const },
];

const ticketOf = (key: string, more: Partial<PageTicket>): BriefPageTicket => {
  const line = LINES.find((l) => l.id === key)!;
  const said = issueOf(line);
  return {
    key, title: said.title, status: line.status, ...(said.ticketStage === undefined ? {} : { ticketStage: said.ticketStage }), ...(said.ticketState === undefined ? {} : { ticketState: said.ticketState }),
    ...(said.waits === undefined ? {} : { waits: said.waits }), problems: [], phase: line.status, options: [], preparing: null, canPrepare: false, version: 2, changingBrief: false, links: [], ...more,
  } as BriefPageTicket;
};

/** The tickets of each entry: « exports » has one under way from an older version (its change of brief is open), one to prepare and one more to prepare. */
function ticketsOf(entry: string): BriefPageTicket[] {
  if (entry === "exports") {
    return [
      ticketOf("T-10", { version: 1, changingBrief: true, options: [], status: "dev" }),
      ticketOf("T-41", { options: ["approve-spec"], canPrepare: true, status: "todo", ticketStage: "request" }),
      ticketOf("T-42", { options: [], canPrepare: true, status: "todo", ticketStage: "request" }),
    ];
  }
  const refs = DEPOSITED.find((d) => d.name === entry)?.tickets ?? [];
  return refs.map((r) => ticketOf(r.key, { status: r.status, options: [], canPrepare: false }));
}

/** The request of each sample brief: one per state (the host's own words are replaced by these fixed ones; the sample asks nothing and sends nothing). */
function requestOf(entry: string): BriefPageRequest {
  const ago = (ms: number) => new Date(Date.now() - ms).toISOString();
  switch (entry) {
    case "search.md": return { supported: true, view: { state: "queued", at: ago(60_000), note: "Tranche dans la spec où garder ce que la mise à jour a laissé.", rank: 2, waits: "ticket", ticket: "T-210" } };
    case "alerts.md": return { supported: true, view: { state: "running", at: ago(150_000), told: ago(120_000), note: "" } };
    case "invoices.md": return { supported: true, view: { state: "done", at: ago(600_000), note: "" } };
    case "refunds.md": return { supported: true, view: { state: "done", at: ago(30_000), note: "" } };
    case "legacy.md": return { supported: false, view: { state: "none" } };
    default: return { supported: true, view: { state: "none" } };
  }
}

export function samplePage(set: unknown, entry: unknown): Results["briefs.page"] {
  const brief = DEPOSITED.find((d) => d.set === set && d.name === entry);
  if (brief === undefined) throw new CommandError("Ce brief n’est plus sur l’hôte : relisez la liste des briefs.");
  const tickets = ticketsOf(brief.name);
  const files = brief.name === "exports" ? FILES.map((f) => ({ ...f, shown: f.path })) : Array.from({ length: brief.files }, (_, i) => {
    const path = brief.kind === "file" ? brief.name : i === 0 ? `${brief.name}/brief.md` : `${brief.name}/notes-${i}.md`;
    return { path, shown: path, bytes: 1_200, kind: "text" as const };
  });
  const page: BriefPage = {
    host: HOST, set: brief.set, entry: brief.name, kind: brief.kind, title: brief.title, files, main: files[0]!.path, version: brief.version, ...(brief.modified === undefined ? {} : { modified: brief.modified }),
    summary: summaryOf(tickets.map((t) => ({ key: t.key, status: t.status, ...(t.ticketStage === undefined ? {} : { ticketStage: t.ticketStage }), ...(t.ticketState === undefined ? {} : { ticketState: t.ticketState }), phase: t.status }))),
    tickets, unread: 0, unreadTickets: 0, options: optionsCard(tickets), next: nextToPrepare(tickets), waiting: waitingForSpec(tickets), versions: versionsCard(brief.version, tickets),
    ...(brief.name === "exports" ? { local: "modified" as const } : {}), removable: brief.name !== "ideas.md", support: { images: true, options: true, protocol: true }, request: requestOf(brief.name),
  };
  return page;
}

export function samplePageFile(set: unknown, entry: unknown, path: unknown): BriefPageFileRead {
  const info = samplePage(set, entry).files.find((f) => f.path === path);
  if (info === undefined || typeof set !== "string") throw new CommandError("Ce fichier n’est pas un fichier de ce brief.");
  const base = { host: HOST, set, path: info.path, shown: info.shown, bytes: info.bytes };
  if (info.path.endsWith(".png")) {
    const bytes = Object.values(IMAGES)[0]!;
    const checked = checkImage({ format: "png", width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20), data: bytes.toString("base64") }, bytes.length)!;
    const appRoot = process.env.HERDR_APP_HOME ?? null;
    const home = process.env.FORGE_CONSOLE_HOME ?? process.env.MISSION_CONTROL_HOME ?? join(homedir(), ".config", "agent-forge", "console");
    const kept = new BriefImageCache(join(appRoot ?? home, "briefs", HOST)).put(checked);
    return { ...base, kind: "image", image: kept === null || appRoot === null ? null : under(appRoot, kept), format: "png", width: checked.width, height: checked.height };
  }
  if (info.kind === "other") return { ...base, kind: "other", why: "not-text" };
  return { ...base, kind: "text", text: TEXTS[info.path] ?? `# ${samplePage(set, entry).title}\n\nThis is a sample text of ${info.path}.\n` };
}
