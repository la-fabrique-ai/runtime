// `forge connect studio`, sur la machine de l'humain : brancher le pont du
// Studio en donnant seulement l'adresse de l'instance et un jeton d'API. Le
// reste se lit au Studio avec ce jeton (le backlog, l'epic) ou dans le projet
// (le dépôt, quand il n'y en a qu'un), puis l'hôte range le jeton et écrit la
// config (forge team studio-write, le jeton sur stdin), et l'équipe converge.
// Relancée, la commande change le jeton ou l'epic, ou débranche le pont.
import { ForgeError, type Context } from "../context.ts";
import { UsageError } from "../diagnostic.ts";
import { printableText } from "../printable.ts";
import { REPO_NAME } from "../project-config.ts";
import { StudioError, studioRequest, object, type Obj } from "../orchestrator/studio-http.ts";
import { studioKey, studioOrigin } from "../tickets/studio-source.ts";
import { hostLine } from "../laptop/host-line.ts";
import { selectHost, type LaptopHost } from "../laptop/state.ts";
import { cmdTeamLaptop } from "./team-laptop.ts";
import { localCodexAuthPath, storeCodexAuth } from "../laptop/host-steps.ts";

export type StudioLink = { origin: string; backlog: string; epic: string; repository: string };
export type ConnectOptions = {
  host?: string; tty?: boolean;
  // Les tests fixent le Studio et l'équipe.
  fetch?: typeof fetch; teamUp?: (ctx: Context, host: LaptopHost) => Promise<number>;
};

const BACKLOG = /^[A-Z][A-Z0-9]{1,9}$/;
const MAX_EPIC_PAGES = 10;

// Ce que l'humain colle : une adresse avec ou sans https://, même une page du
// Studio ; seule l'origine HTTPS est gardée.
export function originOf(input: string): string | null {
  let s = input.trim();
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(s)) s = `https://${s}`;
  try {
    const u = new URL(s);
    if (u.protocol !== "https:" || u.username !== "" || u.password !== "") return null;
    return studioOrigin(u.origin);
  } catch {
    return null;
  }
}

// Une lecture du Studio ; un refus dit ce qu'il faut vérifier, jamais le jeton.
async function read(origin: string, path: string, token: string, send: typeof fetch, query: Record<string, string> = {}): Promise<Obj> {
  const url = new URL(`/api/v1/${path}`, origin);
  url.search = new URLSearchParams(query).toString();
  try {
    return await studioRequest(url, token, send);
  } catch (e) {
    if (!(e instanceof StudioError)) throw e;
    if (e.status === 401) throw new ForgeError(`${origin} refused this token: check that it is whole, not expired nor revoked.`);
    if (e.kind === "network") throw new ForgeError(`could not reach ${origin}: check the address and your network.`);
    throw new ForgeError(`${origin}: ${e.message}`);
  }
}

// Un seul choix possible : pris sans question, et dit.
async function choose<T>(ctx: Context, label: string, items: T[], show: (t: T) => string): Promise<T | null> {
  if (items.length === 1) { ctx.out(`${label}: ${show(items[0])}`); return items[0]; }
  const i = await ctx.prompt.pick(label, items.map(show));
  return i === null ? null : items[i - 1];
}

// Les epics ouverts d'un backlog, page après page.
async function openEpics(origin: string, backlog: string, token: string, send: typeof fetch): Promise<{ key: string; title: string }[]> {
  const epics: { key: string; title: string }[] = [];
  let cursor: string | null = null;
  for (let page = 0; page < MAX_EPIC_PAGES; page++) {
    const r = await read(origin, "items", token, send, { backlog, type: "epic", limit: "100", ...(cursor === null ? {} : { cursor }) });
    for (const raw of Array.isArray(r.items) ? r.items : []) {
      const it = object(raw);
      if (!studioKey(it.key, backlog) || object(it.status).category === "done") continue;
      epics.push({ key: it.key as string, title: typeof it.title === "string" ? printableText(it.title) : "" });
    }
    cursor = typeof r.nextCursor === "string" && r.nextCursor.length > 0 ? r.nextCursor : null;
    if (cursor === null) break;
  }
  return epics;
}

const yes = async (ctx: Context, q: string) => (await ctx.prompt.pick(q, ["yes", "no"])) === 1;

// Le parcours lui-même, aussi appelé par forge project. Rend ce qui a changé.
export async function connectStudio(ctx: Context, host: LaptopHost, current: StudioLink | null, repositories: string[],
  send: typeof fetch = fetch): Promise<"connected" | "disconnected" | "unchanged"> {
  if (current !== null) {
    ctx.out(`${host.name} imports the tasks of ${current.epic} from ${current.origin} into ${current.repository}.`);
    const i = await ctx.prompt.pick("Studio", ["change it (another URL, token or epic)", "disconnect", "keep it"]);
    if (i === null || i === 3) return "unchanged";
    if (i === 2) {
      await hostLine(ctx, host, ["studio-write"], JSON.stringify({ remove: true }));
      ctx.out(`Disconnected: ${host.name} no longer reads the Studio. The tickets already imported stay.`);
      return "disconnected";
    }
  }

  let origin: string | null = null;
  while (origin === null) {
    const a = await ctx.prompt.ask("Studio URL");
    if (a === null || a.trim() === "") return "unchanged";
    origin = originOf(a);
    if (origin === null) ctx.err("An HTTPS address is expected, such as https://studio.example");
  }
  const token = (await ctx.prompt.askSecret("Studio API token"))?.trim() ?? "";
  if (token === "") return "unchanged";
  if (!/^[\x21-\x7e]{1,4096}$/.test(token)) throw new ForgeError("the token must be one line of printable characters: copy it again from the Studio.");

  const me = await read(origin, "me", token, send);
  const owner = object(me.user).name;
  ctx.out(`Token accepted${typeof owner === "string" ? `, for ${printableText(owner)}` : ""}.`);
  if (object(me.token).scope === "read") {
    ctx.err("This token only reads: tasks are imported, but Runtime cannot comment on them nor move their status.");
    if (!(await yes(ctx, "Keep this read-only token?"))) return "unchanged";
  }

  const listed = (await read(origin, "backlogs", token, send)).backlogs;
  const backlogs = (Array.isArray(listed) ? listed : []).map(object)
    .filter((b) => typeof b.key === "string" && BACKLOG.test(b.key) && (b.archivedAt === null || b.archivedAt === undefined))
    .map((b) => ({ key: b.key as string, name: typeof b.name === "string" ? printableText(b.name) : "" }));
  if (backlogs.length === 0) throw new ForgeError(`this token reads no backlog on ${origin}: check its owner's permissions.`);
  const backlog = await choose(ctx, "Backlog", backlogs, (b) => `${b.key}  ${b.name}`.trim());
  if (backlog === null) return "unchanged";

  const epics = await openEpics(origin, backlog.key, token, send);
  if (epics.length === 0) throw new ForgeError(`${backlog.key} has no open epic: create one in the Studio, then run forge connect studio again.`);
  const epic = await choose(ctx, "Epic to import", epics, (e) => `${e.key}  ${e.title}`.trim());
  if (epic === null) return "unchanged";

  const repository = await choose(ctx, "Repository of its tickets", repositories, (r) => r);
  if (repository === null) return "unchanged";

  await hostLine(ctx, host, ["studio-write"], JSON.stringify({ origin, backlog: backlog.key, epic: epic.key, repository, token }));
  ctx.out(`Connected: the tasks of ${epic.key} become tickets of ${repository}.`);
  return "connected";
}

// Le projet de l'hôte, juste ce que le parcours en lit.
export function linkOf(host: LaptopHost, v: Record<string, unknown>): { repositories: string[]; studio: StudioLink | null } {
  const bad = () => new ForgeError(`${host.name} described something that is not a forge project`);
  if (v.project === null) throw new ForgeError(`${host.name} has no project yet: declare it first (forge project --host ${host.name}).`);
  const repositories = Object.keys(object(object(v.project).repositories));
  if (repositories.length === 0 || !repositories.every((n) => REPO_NAME.test(n))) throw bad();
  // Un hôte d'avant le pont ne dit rien du Studio.
  if (v.studio === undefined || v.studio === null) return { repositories, studio: null };
  const s = object(v.studio);
  const origin = studioOrigin(s.origin);
  if (origin === null || typeof s.backlog !== "string" || !BACKLOG.test(s.backlog) || !studioKey(s.epic, s.backlog) ||
      typeof s.repository !== "string" || !REPO_NAME.test(s.repository)) throw bad();
  return { repositories, studio: { origin, backlog: s.backlog, epic: s.epic as string, repository: s.repository } };
}

export async function cmdConnect(ctx: Context, args: string[], opts: ConnectOptions = {}): Promise<number> {
  if (args.length !== 1 || (args[0] !== "studio" && args[0] !== "codex")) throw new UsageError("forge connect studio|codex [--host <name>]");
  const host = await selectHost(ctx, opts.host);
  if (args[0] === "codex") return connectCodex(ctx, host, opts);
  if (!(opts.tty ?? process.stdin.isTTY === true)) {
    ctx.err("forge connect studio asks its questions at a terminal: run it in one.");
    return 1;
  }
  const { value } = await hostLine(ctx, host, ["project-read"]);
  const { repositories, studio } = linkOf(host, value);
  const done = await connectStudio(ctx, host, studio, repositories, opts.fetch ?? fetch);
  if (done === "unchanged") return 0;
  // Converge copie le jeton dans le contrôle, ou l'en retire.
  const code = await (opts.teamUp ?? ((c, h) => cmdTeamLaptop(c, ["up"], { host: h.name })))(ctx, host);
  if (code !== 0) {
    ctx.err(`The Studio settings are written, not applied yet: run forge team up --host ${host.name}.`);
    return code;
  }
  if (done === "connected") ctx.out(`Its tasks appear in forge tickets --host ${host.name} within a minute.`);
  return 0;
}

// `forge connect codex` : la connexion Codex de cette machine (le auth.json de
// `codex login`) va sur l'hôte, puis l'équipe converge. Les containers qui font
// tourner Codex (`"agent": "codex"` dans le projet) la reçoivent à leur création,
// ou au converge s'ils n'en ont pas (Codex la rafraîchit sur place) : pour
// remplacer celle d'un container, recrée-le ou retire son ~/.codex/auth.json.
async function connectCodex(ctx: Context, host: LaptopHost, opts: ConnectOptions): Promise<number> {
  const path = localCodexAuthPath();
  await storeCodexAuth(ctx, host, path);
  ctx.out(`Codex login (${path}) stored on ${host.name}.`);
  const { value } = await hostLine(ctx, host, ["project-read"]);
  if ((value as { project?: unknown } | null)?.project == null) {
    ctx.out(`Set "agent": "codex" in the project of ${host.name}, then run forge team up --host ${host.name}.`);
    return 0;
  }
  const code = await (opts.teamUp ?? ((c, h) => cmdTeamLaptop(c, ["up"], { host: h.name })))(ctx, host);
  if (code !== 0) ctx.err(`The Codex login is stored, not applied yet: run forge team up --host ${host.name}.`);
  return code;
}
