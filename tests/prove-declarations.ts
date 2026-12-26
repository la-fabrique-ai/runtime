// The proof of a move of declarations (ticket T-120) : between two commits, every top-level declaration of
// the files under the given paths is found once after, whole, in one piece, character for character
// (indentation, trailing spaces and blank lines included), in the same files or in others.
//
//   node tests/prove-declarations.ts <before> <after> <path>... [--literals <file.json>]
//
// A path is a file or a folder (every .ts under it, at each commit). What is compared is a declaration (a
// function, a constant, a type, a class, a test call…) : its comment right above it, then its text up to its
// end. A comment detached from any declaration (a blank line between) is a unit of its own. Lines in
// between declarations are not compared.
// What may differ, and only that:
// - an `export ` in front of a declaration that was not exported (a declaration must be seen from another file);
// - imports and `export … from` / `export { … }` lines, which belong to no declaration; an import must still
//   be used, and a file that exists on both sides keeps every name it exported;
// - lines listed one by one in --literals (`{ "<file>": { "removed": [...], "added": [...] } }`, verbatim) :
//   a unit left over on one side is paired with the one of the same name and file, and only the lines that
//   differ must be listed; a unit with no pair must be listed whole.
// It prints what it refuses, each with its place, and exits 1, or prints what moved and exits 0.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import ts from "typescript";

export type Unit = {
  file: string;
  line: number; // 1-based, first line of the unit (its comment included)
  name: string | null;
  text: string;
  bare: string; // the text without the `export ` of its declaration line
  exported: boolean;
};
export type Literals = Record<string, { removed?: string[]; added?: string[] }>;
export type Proof = {
  ok: boolean;
  refused: string[];
  moved: { from: Unit; to: Unit }[];
  stayed: number;
  imports: number;
  exports: number;
};

type Parsed = { units: Unit[]; imports: ts.ImportDeclaration[]; exportLines: number; names: Set<string>; used: Set<string>; parseError: string | null };

const lineOf = (sf: ts.SourceFile, pos: number): number => sf.getLineAndCharacterOfPosition(pos).line;

function nameOf(node: ts.Statement): string | null {
  if (ts.isVariableStatement(node)) {
    const d = node.declarationList.declarations[0];
    return d !== undefined && ts.isIdentifier(d.name) ? d.name.text : null;
  }
  if (ts.isFunctionDeclaration(node) || ts.isClassDeclaration(node) || ts.isTypeAliasDeclaration(node) || ts.isInterfaceDeclaration(node) || ts.isEnumDeclaration(node)) return node.name?.text ?? null;
  return null;
}

// The names a declaration statement exports.
function exportedNames(node: ts.Statement): string[] {
  if (ts.isExportDeclaration(node)) {
    const c = node.exportClause;
    if (c === undefined) return [`* from ${ts.isStringLiteral(node.moduleSpecifier!) ? node.moduleSpecifier.text : ""}`];
    return ts.isNamedExports(c) ? c.elements.map((e) => e.name.text) : [c.name.text];
  }
  if (!(ts.canHaveModifiers(node) && (ts.getModifiers(node) ?? []).some((m) => m.kind === ts.SyntaxKind.ExportKeyword))) return [];
  if (ts.isVariableStatement(node)) return node.declarationList.declarations.flatMap((d) => (ts.isIdentifier(d.name) ? [d.name.text] : []));
  const n = nameOf(node);
  return n === null ? ["default"] : [n];
}

export function parse(file: string, source: string): Parsed {
  const sf = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  const lines = source.split("\n");
  const units: Unit[] = [];
  const imports: ts.ImportDeclaration[] = [];
  const names = new Set<string>();
  const used = new Set<string>();
  let exportLines = 0;
  const diag = (sf as unknown as { parseDiagnostics: { start?: number; messageText: unknown }[] }).parseDiagnostics[0];
  const parseError = diag === undefined ? null : `line ${diag.start === undefined ? "?" : lineOf(sf, diag.start) + 1}: ${typeof diag.messageText === "string" ? diag.messageText : "syntax error"}`;
  const unit = (first: number, last: number, node: ts.Statement | null, declLine: number): void => {
    const text = lines.slice(first, last + 1).join("\n");
    const own = node !== null && exportedNames(node).length > 0 && !ts.isExportDeclaration(node);
    const startCol = node === null ? -1 : sf.getLineAndCharacterOfPosition(node.getStart(sf)).character;
    let bare = text;
    if (own && startCol === 0 && lines[declLine]!.startsWith("export ")) {
      const l = lines.slice(first, last + 1);
      l[declLine - first] = l[declLine - first]!.slice("export ".length);
      bare = l.join("\n");
    }
    units.push({ file, line: first + 1, name: node === null ? null : nameOf(node), text, bare, exported: own && bare !== text });
  };
  const comments = (pos: number): { first: number; last: number }[] =>
    (ts.getLeadingCommentRanges(source, pos) ?? []).map((r) => ({ first: lineOf(sf, r.pos), last: lineOf(sf, r.end) }));
  // The leading comments of a node: the ones in a chain touching it are its own, the others stand alone.
  const around = (fullStart: number, startLine: number | null): number => {
    const cs = comments(fullStart);
    let attachedFrom = startLine ?? Number.POSITIVE_INFINITY;
    let i = cs.length;
    while (i > 0 && cs[i - 1]!.last >= attachedFrom - 1) { i--; attachedFrom = cs[i]!.first; }
    const loose = cs.slice(0, i);
    let g = 0;
    while (g < loose.length) {
      let h = g;
      while (h + 1 < loose.length && loose[h + 1]!.first <= loose[h]!.last + 1) h++;
      unit(loose[g]!.first, loose[h]!.last, null, loose[g]!.first);
      g = h + 1;
    }
    return startLine === null ? 0 : attachedFrom;
  };
  for (const node of sf.statements) {
    const startLine = lineOf(sf, node.getStart(sf));
    const first = around(node.getFullStart(), startLine);
    if (ts.isImportDeclaration(node)) { imports.push(node); continue; }
    for (const n of exportedNames(node)) names.add(n);
    if (ts.isExportDeclaration(node)) { exportLines++; continue; }
    unit(first, lineOf(sf, node.getEnd()), node, startLine);
  }
  around(sf.endOfFileToken.getFullStart(), null);
  // Every identifier outside the imports, to tell an import nobody uses.
  const visit = (n: ts.Node): void => {
    if (ts.isImportDeclaration(n)) return;
    if (ts.isIdentifier(n)) used.add(n.text);
    ts.forEachChild(n, visit);
  };
  visit(sf);
  return { units, imports, exportLines, names, used, parseError };
}

const head = (u: Unit): string => `${u.file}:${u.line}: ${u.text.split("\n").find((l) => l.trim() !== "" && !/^\s*(\/\/|\/\*|\*)/.test(l)) ?? u.text.split("\n")[0]!}`;

// The lines of b that a (in order) does not keep : a plain longest-common-subsequence diff.
function diffLines(a: string[], b: string[]): { removed: string[]; added: string[] } {
  const t: number[][] = Array.from({ length: a.length + 1 }, () => new Array<number>(b.length + 1).fill(0));
  for (let i = a.length - 1; i >= 0; i--) for (let j = b.length - 1; j >= 0; j--) t[i]![j] = a[i] === b[j] ? t[i + 1]![j + 1]! + 1 : Math.max(t[i + 1]![j]!, t[i]![j + 1]!);
  const removed: string[] = [];
  const added: string[] = [];
  let i = 0;
  let j = 0;
  while (i < a.length || j < b.length) {
    if (i < a.length && j < b.length && a[i] === b[j]) { i++; j++; }
    else if (j >= b.length || (i < a.length && t[i + 1]![j]! >= t[i]![j + 1]!)) removed.push(a[i++]!);
    else added.push(b[j++]!);
  }
  return { removed, added };
}

// What an import binds: the local name, and what it takes from the module (so a rebinding is not "already imported").
function boundNames(imp: ts.ImportDeclaration): { local: string; from: string }[] {
  const c = imp.importClause;
  if (c === undefined) return [];
  const nb = c.namedBindings;
  return [
    ...(c.name ? [{ local: c.name.text, from: "default" }] : []),
    ...(nb === undefined ? [] : ts.isNamespaceImport(nb) ? [{ local: nb.name.text, from: "*" }] : nb.elements.map((e) => ({ local: e.name.text, from: (e.propertyName ?? e.name).text }))),
  ];
}

export function prove(before: Record<string, string>, after: Record<string, string>, literals: Literals = {}): Proof {
  const refused: string[] = [];
  const parsed = (side: Record<string, string>, label: string): Map<string, Parsed> => {
    const m = new Map<string, Parsed>();
    for (const [f, s] of Object.entries(side)) {
      const p = parse(f, s);
      if (p.parseError !== null) refused.push(`${f}: does not parse (${label}) ${p.parseError}`);
      m.set(f, p);
    }
    return m;
  };
  const B = parsed(before, "before");
  const A = parsed(after, "after");
  const bUnits = [...B.values()].flatMap((p) => p.units);
  const aUnits = [...A.values()].flatMap((p) => p.units);

  // Whole units: the same bare text, as many times after as before.
  const byText = (us: Unit[]): Map<string, Unit[]> => {
    const m = new Map<string, Unit[]>();
    for (const u of us) m.set(u.bare, [...(m.get(u.bare) ?? []), u]);
    return m;
  };
  const bt = byText(bUnits);
  const at = byText(aUnits);
  const moved: { from: Unit; to: Unit }[] = [];
  let stayed = 0;
  const leftB: Unit[] = [];
  const leftA: Unit[] = [];
  const twice: string[] = [];
  for (const [text, bs] of bt) {
    const as = at.get(text) ?? [];
    // A unit that stays in its file is paired first, the others in order.
    const free = [...as];
    const pairs: [Unit, Unit][] = [];
    const unpaired: Unit[] = [];
    for (const b of bs) {
      const i = free.findIndex((a) => a.file === b.file);
      if (i >= 0) pairs.push([b, free.splice(i, 1)[0]!]); else unpaired.push(b);
    }
    for (const b of unpaired) if (free.length > 0) pairs.push([b, free.shift()!]); else leftB.push(b);
    leftA.push(...free);
    for (const [b, a] of pairs) {
      if (b.exported && !a.exported) refused.push(`${head(b)} was exported, ${a.file}:${a.line} no longer exports it`);
      if (a.file === b.file) stayed++; else moved.push({ from: b, to: a });
    }
    if (bs.length !== as.length && as.length > 0) twice.push(`${head(bs[0]!)} is found ${as.length} time(s) after (${as.map((a) => `${a.file}:${a.line}`).join(", ")}), ${bs.length} time(s) before`);
  }
  for (const a of aUnits) if (!bt.has(a.bare)) leftA.push(a);
  refused.push(...twice);

  // What is left: paired by file and name, only the differing lines are to be listed; the rest whole.
  const listed = new Map<string, { removed: string[]; added: string[] }>();
  for (const [f, l] of Object.entries(literals)) listed.set(f, { removed: [...(l.removed ?? [])], added: [...(l.added ?? [])] });
  const take = (file: string, kind: "removed" | "added", line: string): boolean => {
    const l = listed.get(file)?.[kind];
    const i = l?.indexOf(line) ?? -1;
    if (i < 0) return false;
    l!.splice(i, 1);
    return true;
  };
  const stillA = [...leftA];
  for (const b of leftB) {
    const i = b.name === null ? -1 : stillA.findIndex((a) => a.file === b.file && a.name === b.name);
    const a = i >= 0 ? stillA.splice(i, 1)[0]! : null;
    const d = a === null ? { removed: b.text.split("\n"), added: [] } : diffLines(b.text.split("\n"), a.text.split("\n"));
    const bad = [...d.removed.filter((l) => !take(b.file, "removed", l)).map((l) => `- ${l}`), ...d.added.filter((l) => !take(a!.file, "added", l)).map((l) => `+ ${l}`)];
    if (bad.length > 0) refused.push(`${head(b)} ${a === null ? "is not found after, whole" : `differs after (${a.file}:${a.line})`}:\n${bad.map((l) => `      ${l}`).join("\n")}`);
    else if (a !== null) stayed++;
  }
  for (const a of stillA) {
    const bad = a.text.split("\n").filter((l) => !take(a.file, "added", l));
    if (bad.length > 0) refused.push(`${head(a)} is new after (not a declaration of before, not listed):\n${bad.map((l) => `      + ${l}`).join("\n")}`);
  }
  for (const [f, l] of listed) for (const [kind, rest] of [["removed", l.removed], ["added", l.added]] as const) for (const line of rest) refused.push(`listed but not used, ${f} (${kind}): ${line}`);

  // Imports: each name newly imported is used (one the file already imported from the same module is not
  // judged: it is not this move's), and none is a bare side effect.
  const had = new Set<string>();
  for (const [f, p] of B) for (const imp of p.imports) for (const n of boundNames(imp)) had.add(`${f}|${(imp.moduleSpecifier as ts.StringLiteral).text}|${n.from}|${n.local}`);
  let imports = 0;
  let exports = 0;
  for (const [f, p] of A) {
    exports += p.exportLines;
    for (const imp of p.imports) {
      imports++;
      if (imp.importClause === undefined) { refused.push(`${f}:${lineOf(imp.getSourceFile(), imp.getStart()) + 1}: import for its side effect`); continue; }
      for (const n of boundNames(imp)) if (!p.used.has(n.local) && !had.has(`${f}|${(imp.moduleSpecifier as ts.StringLiteral).text}|${n.from}|${n.local}`)) refused.push(`${f}:${lineOf(imp.getSourceFile(), imp.getStart()) + 1}: import ${n.local} is not used`);
    }
  }
  // A file that exists on both sides keeps every name it exported (its importers do not change).
  for (const [f, p] of B) {
    const q = A.get(f);
    if (q === undefined) continue;
    for (const n of p.names) if (!q.names.has(n)) refused.push(`${f}: no longer exports ${n}`);
  }
  return { ok: refused.length === 0, refused, moved, stayed, imports, exports };
}

const git = (...args: string[]): string => execFileSync("git", args, { cwd: join(import.meta.dirname, ".."), encoding: "utf8", maxBuffer: 1 << 28 });

function read(commit: string, paths: string[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (const f of git("ls-tree", "-r", "--name-only", commit, "--", ...paths).split("\n")) {
    if (f.endsWith(".ts") && !f.endsWith(".d.ts")) out[f] = git("show", `${commit}:${f}`);
  }
  return out;
}

export function main(argv: string[]): number {
  const i = argv.indexOf("--literals");
  const literals = i >= 0 ? (JSON.parse(readFileSync(argv[i + 1]!, "utf8")) as Literals) : {};
  const [b, a, ...paths] = i >= 0 ? [...argv.slice(0, i), ...argv.slice(i + 2)] : argv;
  if (b === undefined || a === undefined || paths.length === 0) {
    console.error("Usage: node tests/prove-declarations.ts <before> <after> <path>... [--literals <file.json>]");
    return 2;
  }
  const before = read(b, paths);
  const after = read(a, paths);
  const p = prove(before, after, literals);
  const short = (c: string): string => git("rev-parse", "--short", c).trim();
  if (!p.ok) {
    for (const r of p.refused) console.log(r);
    console.log(`REFUSED ${short(b)}..${short(a)}: ${p.refused.length} refusal(s)`);
    return 1;
  }
  const by = new Map<string, string[]>();
  for (const m of p.moved) by.set(`${m.from.file} → ${m.to.file}`, [...(by.get(`${m.from.file} → ${m.to.file}`) ?? []), m.from.name ?? `(unnamed, line ${m.from.line})`]);
  for (const [k, names] of [...by].sort()) console.log(`${k}: ${names.length} (${names.join(", ")})`);
  console.log(`PROVEN ${short(b)}..${short(a)}: ${Object.keys(before).length} file(s) before, ${Object.keys(after).length} after; ${p.moved.length} declaration(s) moved whole, ${p.stayed} kept in place, ${p.imports} import(s) and ${p.exports} export line(s) outside the declarations`);
  return 0;
}

if (import.meta.main) process.exitCode = main(process.argv.slice(2));
