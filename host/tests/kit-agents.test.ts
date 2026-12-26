import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fakeContext } from "../../tests/lib/fake-context.ts";
import { ForgeError } from "../../shared/src/system/context.ts";
import { parseAgentSource, renderAgent, type AgentSource, type KitTool } from "../src/services/project/kit-agents.ts";
import { installReferenceKit, referenceDir } from "../src/services/project/reference-kit.ts";

const source = (over: Partial<AgentSource> = {}): AgentSource =>
  ({ name: "probe", description: "Reads.", size: "session", shell: true, write: false, required: [], body: "Body.\n", ...over });
const TOOLS: KitTool[] = ["claude", "opencode", "codex"];

// Règle 1 : la borne d'un sous-agent est tenue par le fichier de l'outil, dans l'en-tête qu'il analyse.
test("a sub-agent without shell or without writing has the bound in each tool's own header", () => {
  const claude = renderAgent("claude", source({ shell: false }))!;
  assert.match(claude, /^tools: Read, Grep, Glob$/m);
  assert.match(renderAgent("claude", source({ shell: true, write: false }))!, /^tools: Read, Grep, Glob, Bash$/m);
  assert.match(renderAgent("claude", source({ shell: true, write: true }))!, /^tools: .*Bash, Edit, Write/m);
  const oc = renderAgent("opencode", source({ shell: false, write: false }))!;
  assert.match(oc, /^permission:\n {2}bash: deny\n {2}edit: deny\n---/m);
  assert.doesNotMatch(renderAgent("opencode", source({ shell: true, write: true }))!, /permission/);
  assert.match(renderAgent("opencode", source({ shell: true, write: false }))!, /^permission:\n {2}edit: deny\n---/m);
  const codex = renderAgent("codex", source({ shell: false }))!;
  assert.match(codex, /^\[features\]\nshell_tool = false$/m);
  assert.doesNotMatch(renderAgent("codex", source({ shell: true }))!, /features/);
});

test("the three renderings carry the same description and text, in the form each tool reads", () => {
  const s = source({ description: 'Says "hi"\nand more.' });
  const claude = renderAgent("claude", s)!, oc = renderAgent("opencode", s)!, codex = renderAgent("codex", s)!;
  assert.ok(claude.startsWith("---\nname: probe\ndescription: "));
  assert.ok(oc.startsWith("---\ndescription: ") && oc.includes("\nmode: subagent\n"));
  // Codex : un rôle TOML avec name, description et developer_instructions.
  assert.match(codex, /^name = "probe"\ndescription = ".*"\ndeveloper_instructions = "Body\."\n$/m);
  for (const f of [claude, oc]) assert.ok(f.endsWith("---\nBody.\n"), f);
  // Un saut de ligne de la description ne fait pas un champ de plus.
  for (const f of [claude, oc, codex]) assert.ok(!/^and more\./m.test(f), f);
});

// Règle 7 : la taille de modèle de Claude Code, sans réglage.
test("under Claude Code a small sub-agent is on haiku and a session one has no model", () => {
  assert.match(renderAgent("claude", source({ size: "small" }))!, /^model: haiku$/m);
  assert.doesNotMatch(renderAgent("claude", source({ size: "session" }))!, /^model:/m);
  for (const t of ["opencode", "codex"] as const) assert.doesNotMatch(renderAgent(t, source({ size: "small" }))!, /^model/m);
});

// Règle 1 : une borne exigée que l'outil ne tient pas = pas de sous-agent ; souhaitée = posé.
test("a required bound the tool cannot hold means no file; a wished one means a file", () => {
  assert.equal(renderAgent("codex", source({ write: false, required: ["write"] })), null);
  assert.equal(renderAgent("codex", source({ shell: false, required: ["shell"] })), null);
  assert.ok(renderAgent("codex", source({ write: false, required: [] })));
  for (const t of ["claude", "opencode"] as const) assert.ok(renderAgent(t, source({ shell: false, write: false, required: ["shell", "write"] })), t);
  // Une borne exigée que la source n'impose pas (le sous-agent peut écrire) ne retient rien.
  assert.ok(renderAgent("codex", source({ write: true, required: ["write"] })));
});

test("a malformed source is refused", () => {
  const ok = '---\nname: a\ndescription: "d"\nsize: small\nshell: true\nwrite: false\nrequired: none\n---\nx\n';
  assert.equal(parseAgentSource("f", ok).name, "a");
  for (const bad of [ok.replace("name: a", "name: ../a"), ok.replace("size: small", "size: tiny"), ok.replace("shell: true", "shell: yes"),
    ok.replace("required: none", "required: net"), ok.replace("required: none\n", ""), ok.replace('description: "d"', "description: d"),
    ok.replace("size: small", "size: small\nmodel: haiku"), "no header"]) {
    assert.throws(() => parseAgentSource("f", bad), ForgeError, bad);
  }
});

test("the repository's sub-agents: every one parses and has a file for each tool", () => {
  for (const n of ["scout", "spec-reader", "branch-reviewer", "stack-reviewer"]) {
    const s = parseAgentSource(n, readFileSync(join(referenceDir(), "agents", `${n}.md`), "utf8"));
    assert.equal(s.name, n);
    assert.equal(s.shell, true);
    assert.equal(s.write, false);
    assert.equal(s.size, n === "scout" ? "small" : "session");
    for (const t of TOOLS) assert.ok(renderAgent(t, s), `${n} under ${t}`);
  }
});

// L'installation : où chaque outil lit, et ce qui ne reste pas.
function kitRoot(agents: Record<string, string>): string {
  const root = mkdtempSync(join(tmpdir(), "forge-kit-agents-"));
  const dir = join(root, "containers", "common");
  mkdirSync(join(dir, "agents"), { recursive: true });
  for (const [n, c] of Object.entries(agents)) writeFileSync(join(dir, "agents", `${n}.md`), c);
  process.env.FORGE_REPO_DIR = root;
  return root;
}
const src = (name: string, extra: string) => `---\nname: ${name}\ndescription: "d"\nsize: session\nshell: true\nwrite: false\nrequired: ${extra}\n---\ntext\n`;
const kit = (names: string[]) => ({ name: "agent-x", reference: { skills: [], agents: names, memory: true } });
const joined = (c: ReturnType<typeof fakeContext>) => c.calls.map((x) => x.join(" "));

test("each tool's sub-agents go where the tool reads them; Codex's old description folder is removed", async () => {
  const root = kitRoot({ a: src("a", "none") });
  try {
    for (const [agent, dest] of [["claude", "/home/aiuser/.claude/agents/a.md"], ["opencode", "/home/aiuser/.config/opencode/agents/a.md"],
      ["codex", "/home/aiuser/.codex/agents/a.toml"]] as const) {
      const c = fakeContext();
      assert.equal(await installReferenceKit(c, { ...kit(["a"]), agent }), true);
      const l = joined(c);
      assert.ok(l.some((x) => x.includes("node -e") && x.includes(` ${dest} 644 `)), `${agent}\n${l.join("\n")}`);
      assert.equal(l.some((x) => x.includes("rm -rf") && x.includes("/home/aiuser/.codex/forge-agents")), agent === "codex", agent);
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("a sub-agent whose required bound the tool cannot hold is not pushed, and its old file goes", async () => {
  const root = kitRoot({ a: src("a", "write") });
  try {
    const c = fakeContext();
    await installReferenceKit(c, { ...kit(["a"]), agent: "codex" });
    const l = joined(c);
    assert.ok(!l.some((x) => x.includes("node -e") && x.includes("/home/aiuser/.codex/agents/a.toml")), l.join("\n"));
    assert.ok(l.some((x) => x.includes("rm -rf") && x.includes("/home/aiuser/.codex/agents")), l.join("\n"));
    // Sous Claude Code, la même source est posée.
    const d = fakeContext();
    await installReferenceKit(d, kit(["a"]));
    assert.ok(joined(d).some((x) => x.includes("node -e") && x.includes("/home/aiuser/.claude/agents/a.md")));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("a render that fails leaves no old, less bounded sub-agent file behind", async () => {
  const root = kitRoot({ a: "not a source" });
  try {
    const c = fakeContext();
    await assert.rejects(() => installReferenceKit(c, kit(["a"])), ForgeError);
    const l = joined(c);
    assert.ok(l.some((x) => x.includes("rm -rf /home/aiuser/.claude/agents")), l.join("\n"));
    assert.ok(!l.some((x) => x.includes("node -e")), l.join("\n"));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
