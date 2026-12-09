// The peer comments of one pull request, read with the human's GitHub access
// (gh): the review comments (inline), the reviews that have a body, and the
// conversation comments. Who writes to the Pilot (recette of PR 206): the human
// themself (the account gh is logged in with), and the accounts with write
// access or more on this repository (their role on the repository, which
// author_association does not say: it holds for the whole organization).
// Bots and everyone else are left out, counted login by login, and nothing of
// theirs leaves the human's machine. A comment is outside text: capped here,
// never interpreted.
import { ForgeError, type Context } from "../../../../shared/src/system/context.ts";

export type PeerComment = {
  // author null: the human themself.
  key: string; author: string | null; subtask: string; where: string | null; text: string;
  // When GitHub says it was written: the order of the import, oldest first.
  at: string;
};

export type LeftOut = { login: string; why: "a bot" | "read access only" | "no access"; count: number };

// A repository role reader: `admin`, `write`, `read` or `none` for a login
// (GitHub maps maintain to write and triage to read), read once per login.
export type RoleOf = (login: string) => Promise<string>;

// The role of a login on `ownerRepo`, from GitHub's collaborator permission
// (docs/superpowers/spikes/2026-11-28-gh-stack-link.md, "Repository roles").
// An account GitHub does not know as a collaborator (404, or the permission
// none) has none. Any other failure (the network, a rate limit, a right the
// human lacks) stops the command, naming the account and the reason: a
// colleague's comment is never left out because a call failed.
export function repoRoles(ctx: Context, root: string, ownerRepo: string): RoleOf {
  const known = new Map<string, Promise<string>>();
  return (login) => {
    let p = known.get(login);
    if (!p) {
      p = ctx.exec(["gh", "api", `repos/${ownerRepo}/collaborators/${login}/permission`, "--jq", ".permission"], { cwd: root })
        .then((r) => {
          const v = r.stdout.trim();
          if (r.code === 0 && /^[a-z]+$/.test(v)) return v;
          const why = r.stderr.trim().split("\n")[0] ?? "";
          if (r.code !== 0 && /\(HTTP 404\)|\bNot Found\b/.test(why)) return "none";
          const reason = why.replace(/[\u0000-\u001f\u007f-\u009f]/g, "").slice(0, 300) ||
            (r.code === 0 ? `an unreadable answer: ${v.slice(0, 60)}` : `exit code ${r.code}`);
          throw new ForgeError(`cannot read the role of ${login} on ${ownerRepo}: ${reason}. Nothing was imported: run forge comments again`);
        });
      known.set(login, p);
    }
    return p;
  };
}

// The login gh is logged in with: the human.
export async function humanLogin(ctx: Context, root: string): Promise<string> {
  const r = await ctx.exec(["gh", "api", "user", "--jq", ".login"], { cwd: root });
  const login = r.stdout.trim();
  if (r.code !== 0 || !LOGIN.test(login)) throw new ForgeError("cannot read the GitHub account the GitHub CLI is logged in with: gh auth status");
  return login;
}

const WRITERS = ["admin", "write"];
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
  ctx: Context, root: string, ownerRepo: string, pr: { url: string; subtask: string }, who: { human: string; role: RoleOf },
): Promise<{ comments: PeerComment[]; left: LeftOut[] }> {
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
  const left = new Map<string, LeftOut>();
  const leave = (login: string, why: LeftOut["why"]) => {
    const l = left.get(login) ?? { login, why, count: 0 };
    l.count++;
    left.set(login, l);
  };
  for (const [path, kind, where] of sources) {
    for (const c of await read(path)) {
      const body = typeof c.body === "string" ? c.body : "";
      // A review without a body (an approval, a request for changes alone) says nothing to sort.
      if (body.trim() === "") continue;
      const raw = typeof c.user?.login === "string" ? c.user.login : "";
      // A login is printed in the report: no control character, a bounded length.
      const login = raw.replace(/[\u0000-\u001f\u007f-\u009f]/g, "").slice(0, 60) || "unknown";
      if (c.user?.type === "Bot" || raw.endsWith("[bot]")) { leave(login, "a bot"); continue; }
      const human = raw === who.human;
      if (!human) {
        if (!LOGIN.test(raw)) { leave(login, "no access"); continue; }
        const role = await who.role(raw);
        if (!WRITERS.includes(role)) { leave(login, role === "read" ? "read access only" : "no access"); continue; }
      }
      if (typeof c.id !== "number" && typeof c.id !== "string") throw new ForgeError(`gh answered a comment without an id for ${pr.url}: nothing imported`);
      const w = where(c);
      comments.push({
        key: `${pr.url}#${kind}-${c.id}`, author: human ? null : raw, subtask: pr.subtask,
        where: w !== null && w.length <= 500 && !/[\u0000-\u001f\u007f-\u009f]/.test(w) ? w : null,
        text: capBody(body),
        at: typeof c.created_at === "string" ? c.created_at : typeof c.submitted_at === "string" ? c.submitted_at : "",
      });
    }
  }
  return { comments, left: [...left.values()] };
}
