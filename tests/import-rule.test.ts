// La règle des imports (design des sous-projets, docs/superpowers/specs/2026-12-08-sub-projects-design.md, §3 règle 6) :
// un projet n'importe que lui-même et `shared/`, `shared/` n'importe que `node:*`, lui-même et zod (sous
// `workstation-api/` seulement). Le projet d'un fichier est son premier dossier (les deux premiers sous
// `containers/`) ; la table qui donnait son chemin futur à chaque fichier avant le déplacement est partie
// avec lui (étape 5 du plan). Elle succède à orchestrator-imports.test.ts, dont la règle est la (d).
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { CONTROL_SOURCES } from "../host/src/services/project/provision.ts";

const ROOT = resolve(import.meta.dirname, "..");

// Ce que l'hôte copie dans le contrôle, sans node_modules (CONTROL_SOURCES, lu là où la copie le lit) :
// ces fichiers n'importent que node:* et eux-mêmes.
const CONTROL_COPY = CONTROL_SOURCES;

// Les dossiers des sources de chaque projet.
const SCANNED = ["workstation/src", "workstation/console", "host/src", "host/ansible/roles/forge_memory_watchdog/files", "shared/src", "containers/control/src"];

function listTs(dir: string): string[] {
  if (!existsSync(join(ROOT, dir))) return [];
  return readdirSync(join(ROOT, dir), { withFileTypes: true }).flatMap((e) => {
    const rel = `${dir}/${e.name}`;
    if (e.isDirectory()) return e.name === "node_modules" ? [] : listTs(rel);
    return e.name.endsWith(".ts") && !e.name.endsWith(".d.ts") ? [rel] : [];
  });
}

// import … from "x", import type … from "x", export … from "x", import("x"), import "x"
const SPECIFIER = /(?:\b(?:import|export)\b[^"';]*?\bfrom\s*|\bimport\s*\(\s*|^\s*import\s*)["']([^"']+)["']/gm;

const key = (a: string, b: string) => `${a} -> ${b}`;

type Import = { from: string; spec: string; target: string | null };

function importsOf(file: string): Import[] {
  const source = readFileSync(join(ROOT, file), "utf8");
  return [...source.matchAll(SPECIFIER)].map((m) => {
    const spec = m[1]!;
    const target = spec.startsWith(".") ? relative(ROOT, resolve(dirname(join(ROOT, file)), spec)) : null;
    return { from: file, spec, target };
  });
}

export function projectOf(file: string): string {
  const parts = file.split("/");
  return parts[0] === "containers" ? `${parts[0]}/${parts[1]}` : parts[0]!;
}

const files = SCANNED.flatMap(listTs).sort();
const imports = files.flatMap(importsOf);
// Les passages d'une frontière que la règle refuse.
function crossings(): string[] {
  const out: string[] = [];
  for (const i of imports) {
    if (i.target === null) continue;
    const a = projectOf(i.from), b = projectOf(i.target);
    if (a === b || b === "shared") continue;
    out.push(key(i.from, i.target));
  }
  return [...new Set(out)];
}

test("un projet n'importe que lui-même et shared (règle 6)", () => {
  const refused = crossings();
  assert.deepEqual(refused, [], "des imports traversent une frontière");
});

test("shared n'importe que node:*, shared, et zod sous workstation-api", () => {
  const refused: string[] = [];
  for (const i of imports) {
    const from = i.from;
    const inShared = projectOf(from) === "shared";
    if (i.spec === "zod") {
      if (!from.startsWith("shared/src/workstation-api/")) refused.push(key(i.from, "zod"));
      continue;
    }
    if (!inShared) continue;
    if (i.spec.startsWith("node:")) continue;
    if (i.target === null) refused.push(key(i.from, i.spec));
    else if (projectOf(i.target) !== "shared") refused.push(key(i.from, i.target));
  }
  assert.deepEqual(refused, []);
});

// Les questions de forge (plan de la petite CLI, tâche 1) : un seul fichier importe @clack/prompts.
test("seul workstation/src/ui/clack-prompt.ts importe @clack/prompts", () => {
  const importers = [...new Set(imports.filter((i) => i.spec === "@clack/prompts" || i.spec.startsWith("@clack/")).map((i) => i.from))];
  assert.deepEqual(importers, ["workstation/src/ui/clack-prompt.ts"]);
});

// La recherche floue de la console : trois fichiers du moteur importent fuse.js, jamais un écran, ni l'hôte, ni le contrôle (T-213).
test("seuls les trois fichiers de recherche du moteur de la console importent fuse.js", () => {
  const importers = [...new Set(imports.filter((i) => i.spec === "fuse.js").map((i) => i.from))].sort();
  assert.deepEqual(importers, ["workstation/console/engine/briefs-search.ts", "workstation/console/engine/notebook-search.ts", "workstation/console/engine/ticket-search.ts"]);
});

test("ce que l'hôte copie dans le contrôle n'importe que node:* et ce qui est copié", () => {
  const copied = (f: string) => CONTROL_COPY.some((c) => (c.endsWith("/") ? f.startsWith(c) : f === c));
  const refused = imports
    .filter((i) => copied(i.from) && !i.spec.startsWith("node:") && (i.target === null || !copied(i.target)))
    .map((i) => key(i.from, i.target ?? i.spec));
  assert.ok(files.some(copied), "les fichiers copiés existent");
  assert.deepEqual(refused, []);
});
