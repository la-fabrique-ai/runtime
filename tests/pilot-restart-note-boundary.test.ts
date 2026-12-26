// T-167.1 : la note « à relancer » n'est écrite que par l'hôte (la mise à jour, un démarrage de session) ou par le geste de l'humain
// (le verbe `pilot.restart-drop`, sur le protocole du poste). Aucun verbe du contrôle ni d'un exécuteur ne la pose, ne la retire ni
// ne retarde la relance, et le dossier qui la porte n'est monté dans aucun container. Une frontière de sécurité (raison 1).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { VERBS } from "../shared/src/workstation-api/verbs.ts";

const ROOT = resolve(import.meta.dirname, "..");
const sources = (dir: string): string[] => readdirSync(join(ROOT, dir), { recursive: true, encoding: "utf8" })
  .filter((f) => f.endsWith(".ts") && !f.includes("node_modules")).map((f) => join(dir, f));
const read = (f: string): string => readFileSync(join(ROOT, f), "utf8");

test("only the host's own code writes or removes the note: the update, a session start, the human's verb; never a verb of the control or of an executor", () => {
  const writers = /\b(markPilotInstructionsStale|dropPilotRestartNote|noteFreshStart)\b/;
  const found = sources("host/src").filter((f) => writers.test(read(f))).map((f) => relative("host/src", f)).sort();
  assert.deepEqual(found, [
    "commands/team/converge.ts", "services/sessions/pilot-stale.ts", "services/sessions/pilot.ts", "workstation-api/pilot.ts",
  ]);
  // The mission API (assign, done, ask, tell, status…) and the control's channel never reach them.
  assert.ok(!found.some((f) => f.startsWith("container-api/")));
});

test("the files of the note are named nowhere on the control's or the executors' side, nor in what is copied there", () => {
  for (const dir of ["containers", "shared/src"]) {
    for (const f of sources(dir)) {
      if (f.includes("/tests/")) continue;
      assert.ok(!/pilot-instructions-stale|pilot-last-fresh/.test(read(f)), `${f} names the host's note`);
    }
  }
});

test("the host's data folder of the API is no source of any device mounted in a container", () => {
  for (const f of ["host/src/services/project/provision.ts", "host/src/services/project/provision-parts.ts", "host/src/services/incus/containers.ts"]) {
    // The one use is the refusal: the tickets base may not hold the API's data (ticketsBase), so no device can be it either.
    const uses = read(f).split("\n").filter((l) => /apiDataDir\(\)/.test(l) && !l.includes("forge's API data"));
    assert.deepEqual(uses, [], `${f} reaches the API's data folder`);
  }
});

test("'do not restart' is a verb of the human's protocol, a write; the mission verbs of the host API carry nothing of the note", () => {
  assert.equal(VERBS["pilot.restart-drop"].kind, "write");
  const missions = read("host/src/container-api/missions.ts");
  assert.ok(!/pilot-stale|PilotRestartNote|restart-drop/.test(missions.replace(/restartPilotIfDue/g, "")), "a mission verb touches the note");
});
