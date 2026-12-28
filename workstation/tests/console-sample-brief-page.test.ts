// T-197: the test console's sample serves the page of a deposited brief (a folder of several files with an image, tickets of different stages, a brief modified on this machine) and its files,
// through the real engine's own shared rules and image cache, with no host: what a capture of the page looks at.
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { command } from "../console/sample/sample-engine.ts";

const ask = async (action: string, payload: object): Promise<any> => command(action, JSON.stringify(payload));

test("the sample's « exports » page: tickets of several stages, the next to prepare, an older version, a brief modified here, and files of every kind", async () => {
  const { data } = await ask("briefs.page", { set: "notes", entry: "exports" });
  assert.deepEqual(data.tickets.map((t: any) => t.key), ["T-10", "T-41", "T-42"]);
  assert.deepEqual([data.next, data.local, data.options.state], [{ state: "ready", key: "T-41" }, "modified", "ready"]);
  assert.deepEqual(data.versions.older.map((v: any) => [v.version, v.tickets.map((x: any) => x.key)]), [[1, ["T-10"]]]);
  assert.deepEqual([...new Set(data.files.map((f: any) => f.kind))].sort(), ["image", "other", "text"]);
});

test("the sample's files: a text, an image kept under the app's folder, a file that is neither; an unknown entry or file is refused", async () => {
  const app = mkdtempSync(join(tmpdir(), "sample-app-"));
  try {
    process.env.HERDR_APP_HOME = app;
    const text = (await ask("briefs.pageFile", { set: "notes", entry: "exports", path: "exports/brief.md" })).data;
    assert.deepEqual([text.kind, text.text.startsWith("# Export a report")], ["text", true]);
    const image = (await ask("briefs.pageFile", { set: "notes", entry: "exports", path: "exports/mockup.png" })).data;
    assert.deepEqual([image.kind, existsSync(join(app, image.image))], ["image", true]);
    assert.equal((await ask("briefs.pageFile", { set: "notes", entry: "exports", path: "exports/scan.pdf" })).data.kind, "other");
    assert.ok((await ask("briefs.pageFile", { set: "notes", entry: "exports", path: "exports/none.md" })).error);
    assert.ok((await ask("briefs.page", { set: "notes", entry: "nothing.md" })).error);
  } finally { delete process.env.HERDR_APP_HOME; rmSync(app, { recursive: true, force: true }); }
});
