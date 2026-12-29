// `briefs.citations` (T-215.1, capacité `briefs.citations`) : règle 1 (un texte de brief est une donnée : aucun motif, aucune commande,
// rien d'autre qu'un nom d'entrée du jeu ne sort ; un lien n'est pas suivi), règle 2 (le verbe, son schéma et sa capacité), règle 7
// (la logique dont le poste dépend : nom exact, soi exclue, bornes). Aucun mot.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { briefsCitationsResult } from "../../shared/src/workstation-api/results.ts";
import { VERBS } from "../../shared/src/workstation-api/verbs.ts";
import { CITATION_BOUNDS, readCitations } from "../src/services/briefs/citations.ts";
import { declaredCapabilities } from "../src/workstation-api/capabilities.ts";
import { HANDLERS } from "../src/workstation-api/handlers.ts";
import { loadConfig } from "../src/services/config/config.ts";
import { configPath } from "../src/services/config/paths.ts";
import { home, inControl, project, useHome } from "../../tests/lib/control-fixture.ts";

useHome();

const store = () => join(home, ".local", "share", "agent-forge", "briefs");
let n = 0;
// Un jeu neuf par test : ses fichiers (un chemin se termine par une barre pour un dossier vide non géré ici : un chemin à barre crée ses dossiers).
const makeSet = (files: Record<string, string | Buffer>): string => {
  const set = `cit${++n}`;
  mkdirSync(join(store(), set), { recursive: true });
  for (const [p, c] of Object.entries(files)) {
    mkdirSync(join(store(), set, p.split("/").slice(0, -1).join("/")), { recursive: true });
    writeFileSync(join(store(), set, p), c);
  }
  return set;
};
const cited = (set: string) => {
  const r = readCitations(store(), set);
  assert.equal(r.computed, true);
  return r.computed ? Object.fromEntries(r.cited.map((c) => [c.entry, c.by])) : {};
};

test("the capability briefs.citations is declared and the verb is a read", async () => {
  assert.ok((await declaredCapabilities()).includes("briefs.citations"));
  assert.equal(VERBS["briefs.citations"]!.kind, "read");
});

test("only the exact file name of an entry counts, by whole name", () => {
  const set = makeSet({
    "ref.md": "the reference", "other.md": "x",
    "a.md": "see ref.md for it.", "b.md": "see xref.md, ref.md.bak and /ref.md and REF.md", "c.md": "`ref.md`, (ref.md)",
  });
  assert.deepEqual(cited(set), { "ref.md": ["a.md", "c.md"] });
});

test("a folder is an entry named with its trailing slash, and its files cite for it", () => {
  const set = makeSet({ "d/spec.md": "uses story.md", "d/pic.png": Buffer.from([0, 1, 2]), "story.md": "see d/ and d/spec.md", "z.md": "z" });
  assert.deepEqual(cited(set), { "d/": ["story.md"], "story.md": ["d/"] });
});

test("an entry never cites itself, and a name found nowhere cites nobody", () => {
  const set = makeSet({ "a.md": "a.md a.md", "b.md": "nothing" });
  assert.deepEqual(cited(set), {});
});

test("a hostile text is data: patterns, paths and commands match nothing and nothing but entry names leaves", () => {
  const set = makeSet({
    "a.md": "target", "b.md": "x",
    "evil.md": ".* ^a.md$ [a-z]+.md ../a.md $(touch a.md) `a.md` ; rm a.md\n\uffff" + "a".repeat(1000),
    "link.md": "a.md",
  });
  const r = readCitations(store(), set);
  assert.equal(r.computed, true);
  // « `a.md` » entre accents graves est un nom entier : une citation ; les autres formes n'en sont pas, et c'est tout ce qui sort.
  assert.deepEqual(r.computed && r.cited.map((c) => [c.entry, c.by]), [["a.md", ["evil.md", "link.md"]]]);
  assert.deepEqual(Object.keys(r).sort(), ["cited", "computed", "set", "skipped"]);
});

test("a link is neither followed nor listed, and a binary or heavy file cites nobody", () => {
  const set = makeSet({ "a.md": "x", "bin.dat": Buffer.concat([Buffer.from("a.md"), Buffer.from([0])]), "big.md": `a.md ${"x".repeat(CITATION_BOUNDS.fileBytes)}` });
  writeFileSync(join(store(), `${set}-outside.md`), "a.md");
  symlinkSync(join(store(), `${set}-outside.md`), join(store(), set, "lnk.md"));
  const r = readCitations(store(), set);
  assert.deepEqual(r.computed && r.cited, []);
  assert.equal(r.computed && r.skipped, 1);
});

test("over a hard bound the answer is « not computed » with its reason, never a partial one", () => {
  const many = makeSet(Object.fromEntries(Array.from({ length: CITATION_BOUNDS.entries + 1 }, (_, i) => [`e${i}.md`, "x"])));
  assert.deepEqual(readCitations(store(), many), { set: many, computed: false, reason: "entries" });
  const deep = makeSet(Object.fromEntries(Array.from({ length: CITATION_BOUNDS.files + 1 }, (_, i) => [`d/f${i}.md`, "x"])));
  assert.deepEqual(readCitations(store(), deep), { set: deep, computed: false, reason: "files" });
  const chunk = "y".repeat(CITATION_BOUNDS.fileBytes);
  const heavy = makeSet(Object.fromEntries(Array.from({ length: CITATION_BOUNDS.totalBytes / CITATION_BOUNDS.fileBytes + 1 }, (_, i) => [`h${i}.md`, chunk])));
  assert.deepEqual(readCitations(store(), heavy), { set: heavy, computed: false, reason: "bytes" });
});

test("a long list of citers is cut to the bound, and count says the real number", () => {
  const files: Record<string, string> = { "ref.md": "r" };
  for (let i = 0; i < CITATION_BOUNDS.names + 10; i++) files[`c${String(i).padStart(3, "0")}.md`] = "ref.md";
  const r = readCitations(store(), makeSet(files));
  assert.ok(r.computed);
  assert.equal(r.cited[0]!.by.length, CITATION_BOUNDS.names);
  assert.equal(r.cited[0]!.count, CITATION_BOUNDS.names + 10);
});

test("a set of two hundred briefs is computed in under a second (budget: 1 s on this host; typical run is a few tens of ms)", () => {
  const files: Record<string, string> = {};
  for (let i = 0; i < 200; i++) {
    const body = `# Brief ${i}\n${"Lorem ipsum dolor sit amet, consectetur adipiscing elit. ".repeat(400)}\nsee story-${(i + 1) % 200}.md and story-${(i * 7) % 200}.md\n`;
    files[`story-${i}.md`] = body;
  }
  const set = makeSet(files);
  const t = performance.now();
  const r = readCitations(store(), set);
  const ms = performance.now() - t;
  assert.ok(r.computed && r.cited.length > 100);
  assert.ok(ms < 1000, `took ${Math.round(ms)} ms`);
});

test("the verb answers the schema, not-found for a set it does not hold", async () => {
  const set = makeSet({ "a.md": "x", "b.md": "a.md" });
  const p = project(inControl());
  const cfg = loadConfig(configPath()).project!;
  const call = (s: string) => HANDLERS["briefs.citations"]!(p.ctx, cfg, { set: s } as never, null, Date.now() + 30_000);
  const r = await call(set);
  assert.equal(briefsCitationsResult.safeParse(r).success, true);
  await assert.rejects(call("nosuchset"), (e: { code?: string }) => e.code === "not-found");
});
