// `modified` d'un fichier de brief, lu par le poste (T-196) : règle 2. Un hôte sans le champ ne casse rien, le moteur ne devine rien.
import assert from "node:assert/strict";
import { test } from "node:test";
import { briefReadResult } from "../../shared/src/workstation-api/results.ts";
import { runtime } from "./console-fixture.ts";

test("a reply without modified is read, and with it too; a non-number is refused by the schema", () => {
  assert.equal(briefReadResult.safeParse({ set: "s", files: [{ path: "a.md", bytes: 1, text: true, modified: "x" }] }).success, false);
  assert.equal(briefReadResult.safeParse({ set: "s", files: [{ path: "a.md", bytes: 1, text: true }] }).success, true);
  assert.equal(briefReadResult.safeParse({ set: "s", files: [{ path: "a.md", bytes: 1, text: true, modified: 5 }] }).success, true);
});

test("the engine passes a finite modified as it is, and omits it when the host gives none", async (t) => {
  const r = runtime(t);
  r.put("brief.read", { set: "shop", files: [
    { path: "a.md", bytes: 1, text: true, modified: 1766800000000 },
    { path: "b.md", bytes: 1, text: true },
  ] });
  const files = (await r.action("briefs.list", { set: "shop" })).data.files;
  assert.deepEqual(files, [
    { path: "a.md", bytes: 1, text: true, modified: 1766800000000 },
    { path: "b.md", bytes: 1, text: true },
  ]);
});
