// T-206.2 (rule 4, an irreversible gesture): `prepare.send` sends the clone's `.runtime/prepare/` folder as the project's preparation script, by `forge project prepare send`. Without `confirm` it
// only says what would go and runs nothing (a « no » is no call). With `confirm` it reads the folder again and refuses when its version is no longer the one the maintainer confirmed.
// It reads the folder: nothing under `.runtime/` is written.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, readdirSync, renameSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { readLocalScript } from "../src/commands/project/prepare.ts";
import { runtime } from "./console-fixture.ts";

const hello = (capabilities: string[]) => ({ protocol: 1, commit: "a".repeat(40), verbs: [], capabilities });
const SENT = { version: 1, fingerprint: "ab".repeat(32), previous: null, files: 2, executors: [{ executor: "e1", effect: "redone" }, { executor: "e2", effect: "marked" }] };

function setup(t: Parameters<typeof runtime>[0], files: Record<string, string> = { "prepare.sh": "#!/bin/sh\necho hi\n", "lib/tools.sh": "echo tools\n" }) {
  const r = runtime(t);
  const clone = join(r.path("."), "clone");
  const folder = join(clone, ".runtime", "prepare");
  for (const [name, text] of Object.entries(files)) { mkdirSync(join(folder, name, ".."), { recursive: true }); writeFileSync(join(folder, name), text); }
  const hostsFile = r.path("config", "agent-forge", "hosts.json");
  const [first] = JSON.parse(readFileSync(hostsFile, "utf8"));
  writeFileSync(hostsFile, JSON.stringify([{ ...first, clones: { web: clone } }]));
  r.put("hello", hello(["project.prepare"]));
  writeFileSync(r.path("forge-project.json"), JSON.stringify({ stdout: JSON.stringify(SENT) }));
  const tree = () => Object.fromEntries(readdirSync(join(clone, ".runtime"), { recursive: true, withFileTypes: true }).filter((e) => e.isFile())
    .map((e) => [join(e.parentPath, e.name), createHash("sha256").update(readFileSync(join(e.parentPath, e.name))).digest("hex")]));
  return { r, clone, folder, fingerprint: readLocalScript(folder).fingerprint, tree };
}

test("without confirm it says the folder, the version and the number of files, and runs nothing", async (t) => {
  const s = setup(t);
  const { data } = await s.r.action("prepare.send", { repository: "web" });
  assert.deepEqual([data.sent, data.fingerprint, data.files], [false, s.fingerprint, 2]);
  assert.ok(data.folder.endsWith("/clone/.runtime/prepare"));
  assert.deepEqual(s.r.forgeCalls(), []);
});

test("with confirm and the version that was shown, the command runs on that folder and says what the host did; nothing under .runtime changes", async (t) => {
  const s = setup(t);
  const before = s.tree();
  const { data } = await s.r.action("prepare.send", { repository: "web", confirm: true, fingerprint: s.fingerprint });
  assert.deepEqual([data.sent, data.fingerprint, data.files], [true, s.fingerprint, 2]);
  assert.deepEqual(data.executors, [{ executor: "e1", effect: "redone" }, { executor: "e2", effect: "marked" }]);
  assert.deepEqual(s.r.forgeCalls(), [["project", "prepare", "send", s.folder, "--json", "--host", "forge-dev"]]);
  assert.deepEqual(s.tree(), before);
});

test("a folder that changed after the maintainer confirmed is not sent", async (t) => {
  const s = setup(t);
  writeFileSync(join(s.folder, "prepare.sh"), "#!/bin/sh\necho changed\n");
  const reply = await s.r.action("prepare.send", { repository: "web", confirm: true, fingerprint: s.fingerprint });
  assert.equal(reply.error?.code, "stale");
  assert.deepEqual(s.r.forgeCalls(), []);
});

test("confirm without a version, a version that is not one, an unknown repository, a missing clone or folder, and a link are all refused with no command run", async (t) => {
  const s = setup(t);
  for (const body of [{ repository: "web", confirm: true }, { repository: "web", confirm: true, fingerprint: "zz" }, { repository: "api", confirm: true, fingerprint: s.fingerprint },
    { repository: "__proto__", confirm: true, fingerprint: s.fingerprint }, { repository: "web", confirm: "yes", fingerprint: s.fingerprint }]) {
    assert.ok((await s.r.action("prepare.send", body)).error, JSON.stringify(body));
  }
  const bare = runtime(t);
  bare.put("hello", hello(["project.prepare"]));
  assert.ok((await bare.action("prepare.send", { repository: "web" })).error);
  // A link at `.runtime`, or at the folder, is not followed.
  const linked = setup(t);
  const elsewhere = join(linked.r.path("."), "elsewhere");
  renameSync(join(linked.clone, ".runtime"), elsewhere);
  symlinkSync(elsewhere, join(linked.clone, ".runtime"));
  assert.ok((await linked.r.action("prepare.send", { repository: "web" })).error, "a link at .runtime");
  assert.deepEqual([...s.r.forgeCalls(), ...bare.forgeCalls(), ...linked.r.forgeCalls()], []);
});

test("a host without project.prepare is never sent to", async (t) => {
  const s = setup(t);
  s.r.put("hello", hello([]));
  assert.equal((await s.r.action("prepare.send", { repository: "web", confirm: true, fingerprint: s.fingerprint })).error?.code, "host_outdated");
  assert.deepEqual(s.r.forgeCalls(), []);
});

test("a command that says nothing readable is an unknown outcome; one that failed an executor still gives the line", async (t) => {
  const s = setup(t);
  writeFileSync(s.r.path("forge-project.json"), JSON.stringify({ stdout: "boom", code: 2 }));
  assert.equal((await s.r.action("prepare.send", { repository: "web", confirm: true, fingerprint: s.fingerprint })).error?.code, "outcome_unknown");
  writeFileSync(s.r.path("forge-project.json"), JSON.stringify({ stdout: JSON.stringify({ ...SENT, executors: [{ executor: "e1", effect: "failed" }] }), code: 1 }));
  const { data } = await s.r.action("prepare.send", { repository: "web", confirm: true, fingerprint: s.fingerprint });
  assert.deepEqual(data.executors, [{ executor: "e1", effect: "failed" }]);
});
