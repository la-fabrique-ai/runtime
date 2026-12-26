import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";

// T-181.1 : `forge-team done --captures-file`. Règle 1 (frontière de sécurité : l'exécuteur ne suit ni un lien ni un chemin hors du
// dossier du fichier, et ne donne à l'hôte que des octets et une étiquette) et règle 2 (un contrat entre deux côtés : une image par
// requête, `fresh` sur la première, le champ `captures` de `done`, un refus d'image qui ne change pas la sortie).
const SOURCE = join(import.meta.dirname, "..", "containers", "common", "forge-team");
let dir: string;
let server: Server;
let received: Record<string, unknown>[];

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), "forge-team-cap-"));
  copyFileSync(SOURCE, join(dir, "forge-team"));
  received = [];
  server = createServer((socket) => {
    let line = "";
    socket.setEncoding("utf8");
    socket.on("data", (c) => {
      line += c;
      if (!line.includes("\n")) return;
      const req = JSON.parse(line) as Record<string, unknown>;
      received.push(req);
      // The host's side, reduced: an image is kept unless its bytes say "refuse me".
      if (req.op === "capture") {
        const refuse = Buffer.from(String(req.data), "base64").toString() === "refuse me";
        socket.end(`${JSON.stringify(refuse ? { ok: false, error: "image refused: not a PNG or JPEG image" } : { ok: true, capture: `${String(received.length).padStart(24, "0")}` })}\n`);
      } else {
        socket.end('{"ok":true,"id":7}\n');
      }
    });
  });
  await new Promise<void>((resolve) => server.listen(join(dir, "api.sock"), resolve));
});
afterEach(async () => {
  await new Promise((resolve) => server.close(resolve));
  rmSync(dir, { recursive: true, force: true });
});

function run(args: string[]): Promise<{ code: number | null; err: string }> {
  return new Promise((resolve) => {
    const child = spawn("node", [join(dir, "forge-team"), ...args], {
      env: { ...process.env, FORGE_API_SOCKET: join(dir, "api.sock"), FORGE_CHANNEL_SOCKET: join(dir, "none.sock"), FORGE_API_CONFIG: join(dir, "none.json") },
    });
    let err = "";
    child.stderr.on("data", (c) => { err += c; });
    child.on("close", (code) => resolve({ code, err }));
    child.stdin.end("");
  });
}

function folder(manifest: unknown): { qa: string; captures: string } {
  const f = join(dir, "reports");
  rmSync(f, { recursive: true, force: true });
  mkdirSync(f, { recursive: true });
  writeFileSync(join(f, "one.png"), "png bytes");
  writeFileSync(join(f, "two.png"), "refuse me");
  writeFileSync(join(dir, "outside.png"), "secret outside the folder");
  symlinkSync(join(dir, "outside.png"), join(f, "link.png"));
  mkdirSync(join(f, "sub"));
  writeFileSync(join(f, "qa.json"), JSON.stringify({ ticket: "T-1", verdict: "ko", defects: [{ subtask: null, text: "x" }] }));
  writeFileSync(join(f, "captures.json"), JSON.stringify(manifest));
  return { qa: join(f, "qa.json"), captures: join(f, "captures.json") };
}

test("images go one by one before done; a refused image, a link and a path outside the folder never stop the verdict", async () => {
  const f = folder({ captures: [
    { file: "one.png", caption: "the console", subtask: "T-1.1" },
    { file: "two.png", caption: "will be refused" },
    { file: "link.png", caption: "a link" },
    { file: "../outside.png", caption: "outside" },
    { file: "/etc/passwd", caption: "absolute" },
    { file: "sub", caption: "a folder" },
    { file: "missing.png", caption: "gone" },
  ] });
  const r = await run(["done", "--qa-report-file", f.qa, "--captures-file", f.captures]);
  assert.equal(r.code, 0, r.err);
  const uploads = received.filter((q) => q.op === "capture");
  // Only the two plain files of the folder are sent; the first carries `fresh`; no path, only a label and bytes.
  assert.deepEqual(uploads.map((q) => [q.label, q.fresh, Object.keys(q).sort().join()]), [["one.png", true, "data,fresh,label,op"], ["two.png", false, "data,fresh,label,op"]]);
  assert.equal(Buffer.from(String(uploads[0]!.data), "base64").toString(), "png bytes");
  assert.ok(!JSON.stringify(received).includes("secret outside the folder"));
  const done = received.at(-1)!;
  assert.equal(done.op, "done");
  const captures = done.captures as { items: unknown[]; refused: { label: string; reason: string }[] };
  assert.deepEqual(captures.items, [{ id: "000000000000000000000001", caption: "the console", subtask: "T-1.1" }]);
  assert.deepEqual(captures.refused.map((x) => [x.label, x.reason]), [
    ["link.png", "not-a-regular-file"], ["../outside.png", "outside-the-folder"], ["/etc/passwd", "outside-the-folder"], ["sub", "not-a-regular-file"], ["missing.png", "unreadable"],
  ]);
  assert.match(r.err, /two\.png was not kept/);
});

test("without --captures-file the request is the one of before; the option goes with --qa-report-file only", async () => {
  const f = folder({ captures: [] });
  assert.equal((await run(["done", "--qa-report-file", f.qa])).code, 0);
  assert.equal("captures" in received.at(-1)!, false);
  assert.equal((await run(["done", "--report-file", f.qa, "--captures-file", f.captures])).code, 64);
  assert.equal((await run(["done", "--qa-report-file", f.qa, "--captures-file", join(dir, "nothing.json")])).code, 64);
  const none = folder({ none: { reason: "no-interface", note: "no screen" } });
  assert.equal((await run(["done", "--qa-report-file", none.qa, "--captures-file", none.captures])).code, 0);
  assert.deepEqual(received.at(-1)!.captures, { items: [], refused: [], none: { reason: "no-interface", note: "no screen" } });
});
