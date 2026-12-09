// The proof of the move (plan des sous-projets, tâche 4.4) : between two commits, every changed line is a
// rename, a rewritten import or a listed path literal, nothing else.
//
//   node tests/prove-move.ts <milestone B> <milestone C>
//
// Each commit of the range (first parent) is one of:
// - an empty commit (a milestone);
// - a commit of the plan only (docs/superpowers/plans/);
// - a move: only renames with an unchanged content (R100), each .ts one as FUTURE says
//   (tests/import-rule.test.ts), and the four entries of the links (LINKS below);
// - lines: files changed in place; each removed line pairs with an added line that differs only by its
//   import specifiers, each new specifier naming the file the old one named, after the move; what is left
//   must be in tests/prove-move.literals.json, file by file, removed and added lines verbatim.
// It prints the lines it refuses and exits 1, or prints one summary line and exits 0.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, join, normalize } from "node:path";

type Literals = Record<string, Record<string, { removed: string[]; added: string[] }>>;

const ROOT = join(import.meta.dirname, "..");
const PLAN = "docs/superpowers/plans/";
// The links of the move (design §7.1): the two programs lead to the launcher, and cli/forge stays, a
// link to the workstation's program.
const LINKS: Record<string, { status: string; target?: string }> = {
  "cli/forge": { status: "M", target: "../workstation/forge" },
  "cli/forge-host": { status: "D" },
  "workstation/forge": { status: "A", target: "../shared/launcher.sh" },
  "host/forge-host": { status: "A", target: "../shared/launcher.sh" },
};
// Static imports, `export … from`, side-effect imports and import(): relative specifiers only.
const SPEC = /(?:\bfrom\s*|\bimport\s*\(\s*|^\s*import\s+)(["'])(\.{1,2}\/[^"']+)\1/g;

const git = (...args: string[]): string => execFileSync("git", args, { cwd: ROOT, encoding: "utf8", maxBuffer: 1 << 28 });

function future(commit: string): Record<string, string | null> {
  const s = git("show", `${commit}:tests/import-rule.test.ts`);
  const body = s.slice(s.indexOf("const FUTURE"), s.indexOf("};", s.indexOf("const FUTURE")));
  return Object.fromEntries([...body.matchAll(/^ {2}"([^"]+)": "([^"]*)",$/gm)].map((m) => [m[1], m[2]]));
}

const refused: string[] = [];
const refuse = (line: string): void => { refused.push(line); };

function main(base: string, head: string): void {
  const literals = JSON.parse(readFileSync(join(import.meta.dirname, "prove-move.literals.json"), "utf8")) as Literals;
  const listed = new Map<string, { removed: string[]; added: string[] }>();
  for (const files of Object.values(literals)) for (const [file, l] of Object.entries(files)) listed.set(file, { removed: [...l.removed], added: [...l.added] });
  const commits = git("rev-list", "--first-parent", "--reverse", `${base}..${head}`).split("\n").filter(Boolean);
  const moved = new Map<string, string>(); // old path → new path, from the move commits
  const counts = { empty: 0, plan: 0, renames: 0, imports: 0, literals: 0 };
  for (const c of commits) {
    const status = git("diff-tree", "-r", "--no-commit-id", "-M100%", "--name-status", `${c}^`, c).split("\n").filter(Boolean).map((l) => l.split("\t"));
    if (status.length === 0) { counts.empty++; continue; }
    if (status.every((s) => s.slice(1).every((p) => p.startsWith(PLAN)))) { counts.plan++; continue; }
    if (status.every((s) => s[0] === "R100" || LINKS[s[1]!] !== undefined)) {
      const table = future(c);
      for (const [st, a, b] of status) {
        if (st === "R100") {
          if (a!.endsWith(".ts") && table[a!] !== undefined && table[a!] !== b) refuse(`${c.slice(0, 7)} ${a} → ${b}: FUTURE says ${table[a!]}`);
          moved.set(a!, b!);
          counts.renames++;
        } else {
          const link = LINKS[a!]!;
          if (st !== link.status) refuse(`${c.slice(0, 7)} ${st} ${a}: expected ${link.status}`);
          if (link.target !== undefined && git("cat-file", "-p", `${c}:${a}`) !== link.target) refuse(`${c.slice(0, 7)} ${a}: not a link to ${link.target}`);
        }
      }
      continue;
    }
    lines(c, moved, listed, counts);
  }
  for (const [file, l] of listed) for (const [kind, rest] of [["removed", l.removed], ["added", l.added]] as const) for (const line of rest) refuse(`listed but not changed, ${file} (${kind}): ${line}`);
  if (refused.length > 0) {
    for (const r of refused) console.log(r);
    process.exitCode = 1;
    return;
  }
  console.log(`${base.slice(0, 7)}..${head.slice(0, 7)}: ${commits.length} commits (${counts.empty} empty, ${counts.plan} of the plan), ${counts.renames} renames, ${counts.imports} import lines, ${counts.literals} listed literal lines`);
}

// The files changed in place by commit c: every line an import of the same target, or listed.
function lines(c: string, moved: Map<string, string>, listed: Map<string, { removed: string[]; added: string[] }>, counts: { imports: number; literals: number }): void {
  const back = new Map([...moved].map(([o, n]) => [n, o]));
  const after = (p: string): string => moved.get(p) ?? p;
  const status = git("diff-tree", "-r", "--no-commit-id", "--no-renames", "--name-status", `${c}^`, c).split("\n").filter(Boolean).map((l) => l.split("\t"));
  for (const [st, file] of status) {
    if (file!.startsWith(PLAN)) continue;
    if (st !== "M") { refuse(`${c.slice(0, 7)} ${st} ${file}: only changes in place`); continue; }
    const removed: string[] = [];
    const added: string[] = [];
    for (const l of git("diff", "-U0", "--no-color", `${c}^`, c, "--", file!).split("\n")) {
      if (l.startsWith("---") || l.startsWith("+++")) continue;
      if (l.startsWith("-")) removed.push(l.slice(1));
      else if (l.startsWith("+")) added.push(l.slice(1));
    }
    const oldFile = back.get(file!) ?? file!;
    // An import line: the same line once its specifiers are blanked, each pair naming the same file.
    const shape = (l: string): string => l.replace(SPEC, (_m, q: string) => `${q}§${q}`);
    const specs = (l: string): string[] => [...l.matchAll(SPEC)].map((m) => m[2]!);
    const same = (o: string, n: string): boolean => {
      const so = specs(o);
      const sn = specs(n);
      return so.length > 0 && so.length === sn.length && so.every((s, i) =>
        after(normalize(join(dirname(oldFile), s))) === normalize(join(dirname(file!), sn[i]!)));
    };
    // Task 4.2 (4): a key of FUTURE becomes its value, the path the move gave the file.
    const entry = /^ {2}"([^"]+)": "([^"]*)",$/;
    const key = (o: string, n: string): boolean => {
      const a = entry.exec(o);
      const b = entry.exec(n);
      return file === "tests/import-rule.test.ts" && a !== null && b !== null && a[2] === b[2] && b[1] === b[2] && after(a[1]!) === b[1];
    };
    const left: string[] = [];
    for (const o of removed) {
      const i = added.findIndex((n) => (shape(n) === shape(o) && same(o, n)) || key(o, n));
      if (i < 0) { left.push(o); continue; }
      added.splice(i, 1);
      counts.imports++;
    }
    const l = listed.get(file!);
    for (const [kind, rest, list] of [["removed", left, l?.removed], ["added", added, l?.added]] as const) {
      for (const line of rest) {
        const i = list?.indexOf(line) ?? -1;
        if (i < 0) { refuse(`${c.slice(0, 7)} ${file} (${kind}, not listed): ${line}`); continue; }
        list!.splice(i, 1);
        counts.literals++;
      }
    }
  }
}

const [base, head] = process.argv.slice(2);
if (base === undefined || head === undefined) {
  console.error("Usage: node tests/prove-move.ts <milestone B> <milestone C>");
  process.exitCode = 2;
} else {
  main(git("rev-parse", base).trim(), git("rev-parse", head).trim());
}
