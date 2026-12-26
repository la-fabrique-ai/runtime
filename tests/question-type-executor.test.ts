// Le type d'une question d'un exécuteur (T-133) : `forge-team ask --type`, puis l'hôte, qui refuse tout ce qui n'est pas
// une valeur de la liste fermée (frontière : un exécuteur ne donne pas un texte libre). Règle 1 et règle 2.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { copyFileSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseMissionRequest } from "../host/src/container-api/missions.ts";

const SOURCE = join(import.meta.dirname, "..", "containers", "common", "forge-team");

// Lance le vrai `forge-team` contre un faux hôte et rend la ligne qu'il a envoyée.
async function sent(args: string[], stdin = "Which limit?"): Promise<{ code: number | null; line: string | null }> {
  const dir = mkdtempSync(join(tmpdir(), "forge-team-type-"));
  const bin = join(dir, "forge-team");
  copyFileSync(SOURCE, bin);
  let line: string | null = null;
  const server = createServer((s) => {
    let buf = "";
    s.on("data", (c) => {
      buf += c;
      if (buf.includes("\n")) {
        if (buf.trimEnd() !== '{"op":"status"}') line = buf.trimEnd();
        s.end('{"ok":true,"id":7}\n');
      }
    });
  });
  await new Promise<void>((r) => server.listen(join(dir, "api.sock"), r));
  try {
    const child = spawn("node", [bin, ...args], {
      env: { ...process.env, FORGE_API_SOCKET: join(dir, "api.sock"), FORGE_CHANNEL_SOCKET: join(dir, "none.sock"), FORGE_API_CONFIG: join(dir, "none.json") },
    });
    const code = await new Promise<number | null>((r) => {
      child.on("close", r);
      child.stdin.end(stdin);
    });
    return { code, line };
  } finally {
    await new Promise((r) => server.close(r));
    rmSync(dir, { recursive: true, force: true });
  }
}

test("forge-team ask sends --type with the question, in any order with --recommended-file, and nothing without it", async () => {
  const dir = mkdtempSync(join(tmpdir(), "forge-team-type-rec-"));
  const file = join(dir, "r.md");
  writeFileSync(file, "100 per page\n");
  try {
    assert.equal((await sent(["ask", "--type", "security"])).line, JSON.stringify({ op: "ask", text: "Which limit?", recommended: null, type: "security" }));
    assert.equal((await sent(["ask", "--type", "technical", "--recommended-file", file])).line,
      JSON.stringify({ op: "ask", text: "Which limit?", recommended: "100 per page", type: "technical" }));
    assert.equal((await sent(["ask"])).line, JSON.stringify({ op: "ask", text: "Which limit?", recommended: null }));
    // A flag given twice, or without its value, is a usage error and sends nothing.
    for (const args of [["ask", "--type"], ["ask", "--type", "security", "--type", "technical"]]) {
      const r = await sent(args);
      assert.deepEqual([r.code, r.line], [64, null], args.join(" "));
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("the host takes a question with a type of the list or none, and refuses any other value", () => {
  const parse = (o: object) => parseMissionRequest(JSON.stringify({ op: "ask", text: "q", ...o }), "executor", []);
  assert.deepEqual(parse({ type: "functional" }), { op: "ask", text: "q", recommended: null, type: "functional" });
  assert.deepEqual(parse({ type: null }), { op: "ask", text: "q", recommended: null });
  assert.deepEqual(parse({}), { op: "ask", text: "q", recommended: null });
  for (const type of ["legal", "SECURITY", "", "security\ninject", 7, ["security"]]) {
    assert.throws(() => parse({ type }), /ask: type must be one of functional, technical, security/, JSON.stringify(type));
  }
});
