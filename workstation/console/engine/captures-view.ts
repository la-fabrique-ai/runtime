// T-181.2 : les captures du dernier dossier de la QA, telles que l'écran les montre. Le moteur lit le champ `captures` de
// `ticket.read`, met les images au cache du poste (jamais un chemin donné par un agent : le fichier porte le nom de l'identifiant que
// l'hôte a tiré), nettoie les textes d'agents (légende, raison, note) et rend une forme fermée ; l'écran dessine, il ne nettoie pas.
import { isAbsolute, relative } from "node:path";
import { printableText } from "../../../shared/src/safe-text/printable.ts";
import { isBriefPath } from "../../../shared/src/ticket/brief-links.ts";
import { INVISIBLE } from "../../../shared/src/safe-text/title.ts";
import { CAPTION_MAX, LABEL_MAX, NONE_NOTE_MAX, NONE_REASONS, type CaptureFormat } from "../../../shared/src/container-api/qa-captures.ts";
import type { CapturesCache } from "../../src/services/captures/cache.ts";
import { readCapturesField, syncCaptures } from "../../src/services/captures/sync.ts";
import type { CapturesView, MockupRef } from "./contract.ts";

const clean = (t: unknown, max: number): string => [...printableText(String(t)).replace(INVISIBLE, "").replace(/\s+/g, " ").trim()].slice(0, max).join("");
// The cache's file as a path under the app's folder, or null when it is not under it (never a `..`).
export const under = (root: string, file: string): string | null => {
  const rel = relative(root, file);
  return rel === "" || rel.startsWith("..") || isAbsolute(rel) ? null : rel;
};
const refusal = (r: { label: string; reason: string }) => ({ label: clean(r.label, LABEL_MAX), reason: clean(r.reason, 200) });

const MOCKUP_NAME = /^[A-Za-z0-9 ._-]{1,100}$/;
const MOCKUP_IMAGE = /\.(?:png|jpe?g)$/i;
/**
 * T-233.2: the mock-up a capture names, found among the ticket's own brief files (`<set>/<entry>[/…]`, the host's links). The name the QA declared (T-232, kept by the host only when it is
 * one of those files) is compared to the last segment of each link; no path of the QA's is followed. No match, a name that is not an image's, or a link the engine cannot cut into a set
 * and an entry: no mock-up, and the capture is shown alone.
 */
export function mockupOf(name: unknown, briefs: readonly string[] | undefined): MockupRef | undefined {
  if (typeof name !== "string" || !MOCKUP_NAME.test(name) || name.startsWith(".") || !MOCKUP_IMAGE.test(name)) return undefined;
  for (const link of briefs ?? []) {
    const parts = link.split("/");
    if (parts.length < 2 || parts[parts.length - 1] !== name || !isBriefPath(link)) continue;
    return { name, set: parts[0]!, entry: parts[1]!, path: parts.slice(1).join("/") };
  }
  return undefined;
}

/**
 * Ce que l'écran montre des captures d'un ticket, ou rien (undefined) quand il n'y a rien à dire : un ticket terminé ou annulé (son
 * cache est effacé) ou qu'aucune QA n'a encore vu. `announced` : l'hôte annonce-t-il la capacité `ticket.captures` (le contrôle commun) ? Demandé seulement quand le champ manque
 * (un hôte d'avant) : sans elle, la page le dit, elle ne devine rien.
 */
export async function capturesOf(opts: {
  ticket: string; status: string; qaPasses: number; reading: unknown; announced: () => Promise<boolean>; cache: CapturesCache;
  fetchImage: (id: string) => Promise<{ format: CaptureFormat; bytes: Buffer }>; budgetMs?: number;
  /** The folder of the Herdr App: the screen draws an image from a path under it (`image()` resolves there). Null: the screen cannot draw them. */
  appRoot?: string | null;
  /** The ticket's brief files, `<set>/<file>` (T-233.2): the only place a mock-up name is looked for. */
  briefs?: readonly string[] | undefined;
}): Promise<CapturesView | undefined> {
  if (opts.status === "done" || opts.status === "cancelled") { opts.cache.forget(opts.ticket); return undefined; }
  const read = readCapturesField(opts.reading);
  if (read.state === "null" || read.state === "absent") opts.cache.forget(opts.ticket);
  if (opts.qaPasses === 0 && read.state !== "field") return undefined;
  if (read.state === "absent") return { state: "unread", why: await opts.announced() ? "unreadable" : "old-host" };
  if (read.state === "unreadable") return { state: "unread", why: "unreadable" };
  if (read.state === "null") return { state: "none", reason: "not-given", note: "", refused: [] };
  const { field } = read;
  const refused = field.refused.slice(0, 24).map(refusal);
  if (field.items.length === 0) {
    const none = field.none;
    const reason = none !== null && (NONE_REASONS as readonly string[]).includes(none.reason) ? none.reason : "not-given";
    opts.cache.keep(opts.ticket, new Set());
    return { state: "none", reason, note: none === null ? "" : clean(none.note, NONE_NOTE_MAX), refused };
  }
  const synced = await syncCaptures({ cache: opts.cache, ticket: opts.ticket, field, fetchImage: opts.fetchImage, ...(opts.budgetMs === undefined ? {} : { budgetMs: opts.budgetMs }) });
  const named = new Map(field.items.map((i) => [i.id, (i as { mockup?: unknown }).mockup]));
  return {
    state: "shown", missing: synced.missing, refused,
    items: synced.items.map((i) => {
      const mockup = mockupOf(named.get(i.id), opts.briefs);
      return { id: i.id, caption: clean(i.caption, CAPTION_MAX), subtask: i.subtask, bytes: i.bytes, width: i.width, height: i.height,
        image: i.path === null || opts.appRoot == null ? null : under(opts.appRoot, i.path), ...(mockup === undefined ? {} : { mockup }) };
    }),
  };
}
