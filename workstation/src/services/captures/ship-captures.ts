// T-181.3 : ce que `forge ship` fait des captures de la QA : un geste vers l'extérieur, et le seul. Un fichier critique : il décide de
// ce qui quitte la machine de l'humain vers GitHub.
//
// - `ghCanAttach` : `gh --attach` n'existe qu'à partir de gh 2.99 (la vérification de T-181.1). Un gh plus ancien, ou qui ne répond pas :
//   `forge ship` livre sans captures et le dit.
// - `plan` : à quelle pull request va chaque capture (celle de la sous-tâche qu'elle montre, celle du sommet de la pile sinon).
// - `upload` : une pull request à la fois. Le texte de la pull request est lu tel que GitHub le tient (ce que la livraison vient d'y
//   mettre, déjà contrôlé), le programme y ajoute UNE section « Captures », après les quatre contrôles du texte, puis `gh pr edit
//   --attach` téléverse les fichiers du cache (le chemin du corps devient l'adresse que GitHub donne). La section est composée ici,
//   champ par champ : l'image est `![capture N](./<identifiant>.<png|jpg>)` (l'identifiant est celui de l'hôte, 24 hexadécimaux), la
//   légende est un texte d'agent nettoyé (lettres, chiffres et quelques signes), borné, écrit dans un code en ligne : ni lien, ni
//   image, ni mention. L'adresse d'une image est celle que gh a rendue, relue de la pull request et vérifiée (https, github.com) ;
//   jamais un texte d'agent. Si quoi que ce soit n'est pas ce qui est attendu (gh échoue, un chemin local reste dans le texte, une
//   adresse n'est pas de GitHub), le texte d'avant est remis et la pull request reste sans image : la livraison continue.
// Rien n'entre dans git : ni l'image, ni son adresse. Ce qui est dit à GitHub est le texte de la pull request.
import { basename, dirname } from "node:path";
import type { Context } from "../../../../shared/src/system/context.ts";
import { printableText } from "../../../../shared/src/safe-text/printable.ts";
import { AUTHOR_LINE } from "../../../../shared/src/safe-text/pr-text.ts";
import { INVISIBLE } from "../../../../shared/src/safe-text/title.ts";
import { CAPTION_MAX } from "../../../../shared/src/container-api/qa-captures.ts";
import { atLeast, GH_ATTACH_MIN } from "../install/prereqs.ts";
import { openPrText } from "../git/pr.ts";
import type { TicketCapture } from "./ticket-captures.ts";

export type GhAttach = { ok: true } | { ok: false; why: string };

export async function ghCanAttach(ctx: Context, cwd: string): Promise<GhAttach> {
  const r = await ctx.exec(["gh", "--version"], { cwd });
  const v = r.code === 0 ? /gh version (\d+(?:\.\d+)*)/.exec(`${r.stdout}\n${r.stderr}`)?.[1] : undefined;
  if (v === undefined) return { ok: false, why: "gh does not say its version" };
  return atLeast(v, GH_ATTACH_MIN) ? { ok: true } : { ok: false, why: `gh ${v} cannot attach images (gh ${GH_ATTACH_MIN} or newer can)` };
}

export type Upload = { id: string; caption: string; path: string };
/** Les captures d'une pull request : `branch` la nomme (la sous-tâche), `url` est la sienne. */
export type Target = { branch: string; url?: string; uploads: Upload[] };

/**
 * Les captures qui ont leur image, rangées par pull request : celle de la sous-tâche qu'une capture montre quand elle a une pull request
 * à elle dans cette livraison (`prs`, de la sous-tâche vers la branche), sinon celle du sommet de la pile (`top`) ; sans pull request
 * pour le sommet, la capture ne part pas. Une capture sans image n'est pas comptée.
 */
export function plan(items: readonly TicketCapture[], prs: ReadonlyMap<string, string>, top: string | null): Target[] {
  const out = new Map<string, Upload[]>();
  for (const c of items) {
    if (c.path === null) continue;
    const branch = (c.subtask !== null ? prs.get(c.subtask) : undefined) ?? top;
    if (branch === null) continue;
    out.set(branch, [...(out.get(branch) ?? []), { id: c.id, caption: c.caption, path: c.path }]);
  }
  return [...out].map(([branch, uploads]) => ({ branch, uploads }));
}

// What a legend may keep: letters, digits, spaces and a few signs that act on nothing. Anything else (a link, an image, a mention, a
// reference, a tag, a backtick, an escape) is dropped; the text is bounded and written in an inline code.
const KEPT = /[^\p{L}\p{N} .,;:'"+=?&%/-]/gu;
export function legend(caption: string): string {
  const text = [...printableText(caption).replace(INVISIBLE, "").replace(KEPT, " ").replace(/:\/\//g, " ").replace(/\s+/g, " ").trim()].slice(0, CAPTION_MAX).join("").trim();
  return text === "" ? "capture" : text;
}

const OPEN = "<!-- forge:captures -->";
const CLOSE = "<!-- /forge:captures -->";
const EXT = (path: string) => (path.endsWith(".jpg") ? "jpg" : "png");
const placeholder = (u: Upload) => `./${u.id}.${EXT(u.path)}`;

/** La section ajoutée au texte : les images (chemins du cache, que gh réécrit) et leurs légendes. */
export function section(uploads: readonly Upload[]): string {
  const lines = uploads.map((u, i) => `![capture ${i + 1}](${placeholder(u)})\n\n\`${legend(u.caption)}\``);
  return `${OPEN}\n### Captures\n\n${lines.join("\n\n")}\n${CLOSE}`;
}

const hasSection = (body: string) => body.includes(OPEN);
/** Le texte et la section, la ligne d'auteur restant la dernière. */
export function withSection(body: string, block: string): string {
  const t = body.trimEnd();
  const own = t.split("\n").at(-1) === AUTHOR_LINE ? t.slice(0, -AUTHOR_LINE.length).trimEnd() : t;
  const author = t.split("\n").at(-1) === AUTHOR_LINE ? `\n\n${AUTHOR_LINE}` : "";
  return `${own === "" ? "" : `${own}\n\n`}${block}${author}`;
}
/** Un texte de GitHub sans la section : pour savoir si une pull request ouverte a déjà le texte proposé (une comparaison, rien n'en part). */
export function withoutSection(body: string): string {
  const a = body.indexOf(OPEN), b = body.indexOf(CLOSE);
  if (a < 0 || b < a) return body;
  return `${body.slice(0, a)}${body.slice(b + CLOSE.length)}`.replace(/\n{3,}/g, "\n\n");
}

// The address GitHub gave an image, as read back: https, on github.com or githubusercontent.com, no space, no quote.
const GITHUB_ADDRESS = /^https:\/\/(?:[a-z0-9-]+\.)*(?:github|githubusercontent)\.com\/[^\s"'<>()]+$/;

export type UploadOutcome = { ok: true; count: number } | { ok: false; reason: string; kept: boolean };

/** Téléverse `uploads` dans la pull request `url`. Ne lève jamais : un échec rend ce qui s'est passé, et le texte d'avant est remis. */
export async function upload(ctx: Context, ownerRepo: string, url: string, uploads: readonly Upload[]): Promise<UploadOutcome> {
  if (uploads.length === 0) return { ok: true, count: 0 };
  const cwd = dirname(uploads[0]!.path);
  if (uploads.some((u) => dirname(u.path) !== cwd || basename(u.path) !== `${u.id}.${EXT(u.path)}`)) return { ok: false, reason: "an image is not where the cache keeps it", kept: false };
  let before;
  try {
    before = await openPrText(ctx, cwd, ownerRepo, url);
  } catch (e) {
    return { ok: false, reason: printableText(e instanceof Error ? e.message : String(e)), kept: false };
  }
  // A text that already holds one of the two markers (a section from an earlier ship, or a marker an agent wrote in a fenced block) cannot
  // take a second section reliably: nothing is uploaded, and the human is told so.
  if (before.body.includes(OPEN) || before.body.includes(CLOSE)) return { ok: false, reason: "the text of the pull request already holds the marker of a captures section (an earlier ship, or the text itself)", kept: true };
  const body = withSection(before.body, section(uploads));
  const argv = ["gh", "pr", "edit", url, "--repo", ownerRepo, "--body", body, ...uploads.flatMap((u) => ["--attach", placeholder(u)])];
  const r = await ctx.exec(argv, { cwd });
  const why = r.code !== 0 ? `gh pr edit failed: ${printableText(r.stderr.trim()) || `exit code ${r.code}`}` : await verify(ctx, ownerRepo, url, cwd, uploads);
  if (why === null) return { ok: true, count: uploads.length };
  // What GitHub holds now may carry a local path or a half-written section: the text of before is put back.
  const back = await ctx.exec(["gh", "pr", "edit", url, "--repo", ownerRepo, "--body", before.body], { cwd });
  return { ok: false, kept: false, reason: back.code === 0 ? why : `${why}; its text could not be put back (${printableText(back.stderr.trim()) || `exit code ${back.code}`}): check ${url}` };
}

// After gh: the text GitHub holds has the section, no local path is left in it, and every image has an address of GitHub's.
async function verify(ctx: Context, ownerRepo: string, url: string, cwd: string, uploads: readonly Upload[]): Promise<string | null> {
  let now;
  try {
    now = await openPrText(ctx, cwd, ownerRepo, url);
  } catch (e) {
    return `the pull request could not be read back (${printableText(e instanceof Error ? e.message : String(e))})`;
  }
  if (!hasSection(now.body)) return "the section of the captures is not in the text GitHub holds";
  const inside = now.body.slice(now.body.indexOf(OPEN), now.body.indexOf(CLOSE));
  const addresses = [...inside.matchAll(/!\[capture \d+\]\(([^)\s]*)\)/g)].map((m) => m[1]!);
  if (addresses.length !== uploads.length) return "the images in the text GitHub holds are not the ones that were attached";
  if (uploads.some((u) => inside.includes(placeholder(u)))) return "gh left a local path in the text (it did not upload that image)";
  if (!addresses.every((a) => GITHUB_ADDRESS.test(a))) return "an image address is not one of GitHub's";
  return null;
}
