// T-181.3 : de quoi tester les commandes qui portent les captures de la QA sans hôte ni GitHub : la réponse de l'hôte pour la lecture d'un
// ticket et d'une image, et un faux `gh` à état (les textes des pull requests qu'il tient, le réécrit du chemin d'une image en adresse).
import type { ExecRule } from "../../tests/lib/fake-context.ts";
import { RPC } from "../../tests/lib/fake-rpc.ts";

export const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from("fake image bytes")]);
export const idOf = (n: number): string => n.toString(16).padStart(24, "a");

export type Shot = { n: number; caption: string; subtask: string | null; png?: boolean };
const item = (s: Shot) => ({ id: idOf(s.n), format: "png", caption: s.caption, subtask: s.subtask, bytes: PNG.length, width: 1280, height: 820 });

/** The host's answer to `ticket.read` for `ticket`, with the captures of the last QA folder (`null`: none kept; `undefined`: a host from before). */
export function readsTicket(ticket: string, shots: Shot[] | null | undefined): ExecRule {
  const captures = shots === undefined ? {} : { captures: shots === null ? null : { round: 1, at: "2026-12-26T10:00:00Z", items: shots.map(item), refused: [], none: null } };
  return {
    match: RPC, input: '"verb":"ticket.read"',
    stdout: `${JSON.stringify({ v: 1, ok: true, data: { ticket: { id: ticket, title: "t", status: "human-review" }, subtasks: [], requests: [], comments: [], actions: [], ...captures } })}\n`,
  };
}
/** `capture.read`: the image asked for, unless it is one of `missing` (the host refuses). */
export function readsImages(missing: number[] = []): ExecRule {
  return {
    match: RPC, input: '"verb":"capture.read"',
    reply: (_argv, opts) => {
      const id = /"capture":"([0-9a-f]{24})"/.exec(opts?.input ?? "")?.[1] ?? "";
      if (missing.some((n) => idOf(n) === id)) return { stdout: `${JSON.stringify({ v: 1, ok: false, error: { code: "capture-unknown", message: "gone" } })}\n` };
      return { stdout: `${JSON.stringify({ v: 1, ok: true, data: { id, format: "png", bytes: PNG.length, width: 1280, height: 820, data: PNG.toString("base64") } })}\n` };
    },
  };
}

export type FakeGh = { rules: ExecRule[]; bodies: Map<string, string>; edits: string[][]; set(url: string, body: string): void };
/**
 * A gh that keeps the pull requests it creates: `gh --version`, `pr create`, `pr view`, `pr edit` (title and body, and `--attach`,
 * which rewrites the path written in the body to an address of GitHub, unless `attach` says it fails or rewrites nothing).
 */
export function fakeGh(opts: { version?: string; ownerRepo: string; urls: Record<string, string>; attach?: "rewrites" | "fails" | "leaves-path" | "foreign-address" }): FakeGh {
  const bodies = new Map<string, string>();
  const edits: string[][] = [];
  const arg = (argv: string[], flag: string) => argv[argv.indexOf(flag) + 1] ?? "";
  const rules: ExecRule[] = [
    { match: "gh --version", stdout: `gh version ${opts.version ?? "2.99.0"} (2026-09-01)\n` },
    {
      match: `gh pr create --repo ${opts.ownerRepo} --base`,
      reply: (argv) => {
        const url = opts.urls[arg(argv, "--head")];
        if (url === undefined) return { code: 1, stderr: "no such branch" };
        bodies.set(url, arg(argv, "--body"));
        return { stdout: `${url}\n` };
      },
    },
    {
      match: "gh pr view",
      reply: (argv) => ({ stdout: JSON.stringify({ title: "t", body: bodies.get(argv[3]!) ?? "" }) }),
    },
    {
      match: "gh pr edit",
      reply: (argv) => {
        edits.push(argv);
        const url = argv[3]!;
        const attached = argv.flatMap((a, i) => (argv[i - 1] === "--attach" ? [a] : []));
        if (attached.length > 0 && opts.attach === "fails") return { code: 1, stderr: "HTTP 422: upload refused" };
        let body = arg(argv, "--body");
        if (attached.length > 0) {
          for (const p of attached) {
            if (opts.attach === "leaves-path") continue;
            const to = opts.attach === "foreign-address" ? "https://evil.example/x.png" : `https://github.com/user-attachments/assets/${p.slice(2, 10)}`;
            body = body.split(`(${p})`).join(`(${to})`);
          }
        }
        bodies.set(url, body);
        return {};
      },
    },
  ];
  return { rules, bodies, edits, set: (u, b) => void bodies.set(u, b) };
}
