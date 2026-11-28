// The peer comments of one pull request, read with the human's GitHub access
// (gh): the review comments (inline), the reviews that have a body, and the
// conversation comments. Only a member of the repository writes to the Pilot:
// a comment is kept when GitHub says its author is the repository's OWNER, a
// MEMBER or a COLLABORATOR, and is not a bot. The others are counted, never
// imported. A comment is outside text: capped here, never interpreted.
import { ForgeError, type Context } from "../context.ts";

export type PeerComment = {
  key: string; author: string; subtask: string; where: string | null; text: string;
  // When GitHub says it was written: the order of the import, oldest first.
  at: string;
};

const MEMBERS = ["OWNER", "MEMBER", "COLLABORATOR"];
const TEXT_MAX = 16_384;
const CUT = "\n\n[cut: read it on GitHub]";
const LOGIN = /^[A-Za-z0-9-]{1,39}$/;

// A body over the cap, cut on a character boundary, the marker at its end.
export function capBody(body: string): string {
  if (Buffer.byteLength(body, "utf8") <= TEXT_MAX) return body;
  const room = TEXT_MAX - Buffer.byteLength(CUT, "utf8");
  let out = "";
  let size = 0;
  for (const ch of body) {
    const n = Buffer.byteLength(ch, "utf8");
    if (size + n > room) break;
    out += ch;
    size += n;
  }
  return out + CUT;
}

type Raw = {
  id?: unknown; body?: unknown; author_association?: unknown; created_at?: unknown; submitted_at?: unknown;
  path?: unknown; line?: unknown; original_line?: unknown; user?: { login?: unknown; type?: unknown } | null;
};

// The pull request's number, when its URL is a pull request of `ownerRepo`.
function prNumber(url: string, ownerRepo: string): string {
  const m = /^https:\/\/github\.com\/([^/]+\/[^/]+)\/pull\/([1-9][0-9]{0,9})$/.exec(url);
  if (!m || m[1]!.toLowerCase() !== ownerRepo.toLowerCase()) {
    throw new ForgeError(`${url} is not a pull request of ${ownerRepo}`);
  }
  return m[2]!;
}

export async function readPeerComments(
  ctx: Context, root: string, ownerRepo: string, pr: { url: string; subtask: string },
): Promise<{ comments: PeerComment[]; skipped: { strangers: number; bots: number } }> {
  const n = prNumber(pr.url, ownerRepo);
  // One JSON object per line (@json), every page (--paginate), the repository always named.
  const read = async (path: string): Promise<Raw[]> => {
    const r = await ctx.exec(["gh", "api", "--paginate", `repos/${ownerRepo}/${path}`, "--jq", ".[] | @json"], { cwd: root });
    if (r.code !== 0) throw new ForgeError(`reading the comments of ${pr.url} failed: ${r.stderr.trim().split("\n")[0] || `exit code ${r.code}`}`);
    try {
      return r.stdout.split("\n").filter((l) => l.trim() !== "").map((l) => {
        const v = JSON.parse(l) as unknown;
        if (typeof v !== "object" || v === null || Array.isArray(v)) throw new Error("not an object");
        return v as Raw;
      });
    } catch {
      throw new ForgeError(`gh answered something unreadable for the comments of ${pr.url}: nothing imported`);
    }
  };
  const sources: [string, string, (c: Raw) => string | null][] = [
    [`pulls/${n}/comments`, "review-comment", (c) => {
      const line = typeof c.line === "number" ? c.line : typeof c.original_line === "number" ? c.original_line : null;
      return typeof c.path === "string" ? `${c.path}${line === null ? "" : `:${line}`}` : null;
    }],
    [`pulls/${n}/reviews`, "review", () => null],
    [`issues/${n}/comments`, "comment", () => null],
  ];
  const comments: PeerComment[] = [];
  const skipped = { strangers: 0, bots: 0 };
  for (const [path, kind, where] of sources) {
    for (const c of await read(path)) {
      const body = typeof c.body === "string" ? c.body : "";
      // A review without a body (an approval, a request for changes alone) says nothing to sort.
      if (body.trim() === "") continue;
      const login = typeof c.user?.login === "string" ? c.user.login : "";
      if (c.user?.type === "Bot" || login.endsWith("[bot]")) { skipped.bots++; continue; }
      if (typeof c.author_association !== "string" || !MEMBERS.includes(c.author_association) || !LOGIN.test(login)) {
        skipped.strangers++;
        continue;
      }
      if (typeof c.id !== "number" && typeof c.id !== "string") throw new ForgeError(`gh answered a comment without an id for ${pr.url}: nothing imported`);
      const w = where(c);
      comments.push({
        key: `${pr.url}#${kind}-${c.id}`, author: login, subtask: pr.subtask,
        where: w !== null && w.length <= 500 && !/[\u0000-\u001f\u007f-\u009f]/.test(w) ? w : null,
        text: capBody(body),
        at: typeof c.created_at === "string" ? c.created_at : typeof c.submitted_at === "string" ? c.submitted_at : "",
      });
    }
  }
  return { comments, skipped };
}
