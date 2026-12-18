// Les outils de la machine de dev. `allPrerequisites` les liste tous, ceux
// d'une première installation jusqu'à la livraison (décision 54) ; forge init
// les montre en un tableau. `checkPrerequisites` garde, pour forge install,
// sa liste et son refus : il dit quoi installer et laisse l'utilisateur le
// faire. Aucune sonde n'ouvre de connexion vers GitHub (chacune serait une
// touche de la clé matérielle) : la clé se voit dans l'agent, pas à l'essai.
import { ForgeError, type Context } from "../../../../shared/src/system/context.ts";
import { AGENT_KINDS, type AgentKind } from "../../../../shared/src/config/agent.ts";
import { HC_MIN_VERSION, compareVersions, parseHcVersion } from "../herdr/hc.ts";
import { githubAgent } from "./keys.ts";

const LIMA_FLOOR = "2.1.2";
const ANSIBLE_FLOOR = "2.20";
const TOFU_FLOOR = "1.10.0";

export type HostKind = "lima" | "remote" | "cloud";
export type Prerequisite = {
  id: string; label: string; state: "present" | "missing" | "old";
  // La version lue, ou ce qui a été trouvé (`1 key`) ; null quand rien.
  found: string | null;
  needs: string | null; required: boolean;
  // La formule Homebrew, quand Homebrew sait l'installer.
  brew: string | null;
  // Ce que l'humain fait lui-même, pour cette plateforme.
  manual: string | null;
};

// Comparaison numérique composante par composante (2.10.0 > 2.9.9).
function atLeast(found: string, floor: string): boolean {
  const a = found.split(".").map(Number);
  const b = floor.split(".").map(Number);
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const x = a[i] ?? 0;
    const y = b[i] ?? 0;
    if (x !== y) return x > y;
  }
  return true;
}

// Ce que forge install vérifie, dans cet ordre ; le reste ne sert qu'à forge init.
const INSTALL_IDS = ["lima", "tofu", "aws", "ansible-playbook", "ansible-galaxy", "herdr", "git", "ssh"];

// Les trois CLI d'agent (spec 2026-12-14-opencode-first-init-design) : celle
// que forge init a choisie est requise ; les deux autres restent listées,
// optionnelles, pour voir ce qui est installé. Codex n'a pas d'entrée binaire
// quand il est choisi : sa connexion est un fichier (auth.json), pas un binaire.
const AGENT_CLIS: Record<AgentKind, { id: string; label: string; manual: string; argv: string[]; re: RegExp }> = {
  claude: { id: "claude", label: "claude (Claude Code)", manual: "Claude Code: https://claude.com/claude-code", argv: ["claude", "--version"], re: /(\d+\.\d+\.\d+)/ },
  codex: { id: "codex", label: "codex (Codex)", manual: "Codex: https://developers.openai.com/codex/cli/", argv: ["codex", "--version"], re: /(\d+\.\d+\.\d+)/ },
  opencode: { id: "opencode", label: "opencode (OpenCode)", manual: "OpenCode: https://opencode.ai", argv: ["opencode", "--version"], re: /(\d+\.\d+\.\d+)/ },
};

async function probe(ctx: Context, kind: HostKind, platform: NodeJS.Platform, only?: string[], agent: AgentKind = "claude"): Promise<Prerequisite[]> {
  const list: Prerequisite[] = [];
  const mac = platform === "darwin";
  const wanted = (id: string) => !only || only.includes(id);
  // Un binaire absent sort en 127 ; `ssh -V` écrit sa version sur stderr.
  const run = async (argv: string[], env?: Record<string, string>) => {
    const r = await ctx.exec(argv, env ? { env } : undefined);
    return { code: r.code, ok: r.code === 0, text: `${r.stdout}\n${r.stderr}` };
  };
  type Item = Omit<Prerequisite, "state" | "found" | "needs"> & { needs?: string };
  const versioned = async (item: Item, argv: string[], re: RegExp, floor: string) => {
    if (!wanted(item.id)) return;
    const r = await run(argv);
    const v = r.ok ? re.exec(r.text)?.[1] ?? null : null;
    const state = !r.ok ? "missing" : v && atLeast(v, floor) ? "present" : "old";
    list.push({ ...item, state, found: v, needs: floor });
  };
  const present = async (item: Item, argv: string[], re?: RegExp) => {
    if (!wanted(item.id)) return;
    const r = await run(argv);
    list.push({ ...item, state: r.ok ? "present" : "missing", found: r.ok && re ? re.exec(r.text)?.[1] ?? null : null, needs: null });
  };
  // Homebrew sur un Mac ; ailleurs, la ligne des pages d'installation.
  const pkg = (what: string) => `install ${what} with your package manager`;

  await present({ id: "git", label: "git", required: true, brew: null, manual: pkg("git") }, ["git", "--version"], /git version (\S+)/);
  await present({ id: "ssh", label: "ssh", required: true, brew: null, manual: pkg("an OpenSSH client") }, ["ssh", "-V"], /OpenSSH_(\S+?),?\s/);
  if (wanted("ssh-key")) {
    // L'agent que ssh utilise pour github.com : la clé y est, ou non.
    const agent = await githubAgent(ctx);
    const r = await run(["ssh-add", "-L"], agent ? { SSH_AUTH_SOCK: agent } : undefined);
    const keys = r.ok ? r.text.split("\n").filter((l) => l.trim()).length : 0;
    list.push({
      id: "ssh-key", label: "a key GitHub accepts, in the SSH agent", required: true, brew: null,
      state: keys > 0 ? "present" : "missing", found: keys > 0 ? `${keys} key${keys > 1 ? "s" : ""}` : null, needs: null,
      manual: r.code === 1 || r.ok
        ? "add the key GitHub accepts to the SSH agent: ssh-add <path of the key>"
        : "start an SSH agent, then add the key GitHub accepts: ssh-add <path of the key>",
    });
  }
  if (kind === "lima") {
    await versioned({
      id: "lima", label: "limactl", required: true, brew: "lima",
      manual: mac
        ? `brew install lima (Homebrew: https://brew.sh), or Lima ${LIMA_FLOOR} or newer from https://github.com/lima-vm/lima/releases`
        : `Lima ${LIMA_FLOOR} or newer, from its release archive: https://github.com/lima-vm/lima/releases\n` +
          "  (needs qemu-system-x86 and qemu-utils, and your user in the kvm group)",
    }, ["limactl", "--version"], /limactl version (\d+(?:\.\d+)*)/, LIMA_FLOOR);
  }
  if (kind === "cloud") {
    await versioned({
      id: "tofu", label: "OpenTofu (tofu)", required: true, brew: "opentofu",
      manual: `OpenTofu ${TOFU_FLOOR} or newer: https://opentofu.org/docs/intro/install/`,
    }, ["tofu", "version"], /OpenTofu v(\d+(?:\.\d+)*)/, TOFU_FLOOR);
    await versioned({
      id: "aws", label: "AWS CLI v2 (aws)", required: true, brew: "awscli",
      manual: "AWS CLI v2: https://docs.aws.amazon.com/cli/latest/userguide/getting-started-install.html",
    }, ["aws", "--version"], /aws-cli\/(\d+(?:\.\d+)*)/, "2");
  }
  const ansible = mac ? "brew install ansible (Homebrew: https://brew.sh)" : `pipx install ansible-core   # ${ANSIBLE_FLOOR} or newer`;
  await versioned({ id: "ansible-playbook", label: "ansible-playbook (ansible-core)", required: true, brew: "ansible", manual: ansible },
    ["ansible-playbook", "--version"], /\[core (\d+(?:\.\d+)*)/, ANSIBLE_FLOOR);
  await present({ id: "ansible-galaxy", label: "ansible-galaxy", required: true, brew: "ansible", manual: ansible }, ["ansible-galaxy", "--version"]);
  // L'interface terminal a quitté la machine de dev (décision 59) : herdr ne
  // sert plus qu'à l'hôte cloud, dont forge cloud start ouvre l'agent.
  if (kind === "cloud") {
    await present({ id: "herdr", label: "herdr", required: true, brew: "herdr", manual: "herdr: install it from its releases, https://herdr.dev" }, ["herdr", "--version"]);
  }
  if (wanted("hc")) {
    // Le hc de Herdr App, sur la ligne 0.x à partir du minimum (hc.ts).
    const r = await run(["hc", "--version"]);
    const v = r.ok ? parseHcVersion(r.text) : null;
    const ok = v !== null && v[0] === 0 && compareVersions(v, parseHcVersion(HC_MIN_VERSION)!) >= 0;
    list.push({
      id: "hc", label: "hc (Herdr App)", required: true, brew: null, needs: `${HC_MIN_VERSION} (0.x)`,
      state: !r.ok ? "missing" : ok ? "present" : "old", found: v ? v.join(".") : null,
      manual: "Herdr App, which brings hc: https://herdr.dev (read its installer before running it)",
    });
  }
  // forge's own dependencies, installed in the checkout (pnpm-workspace.yaml).
  await present({ id: "pnpm", label: "pnpm", required: true, brew: "pnpm", manual: "corepack enable pnpm (it comes with Node), or https://pnpm.io/installation" },
    ["pnpm", "--version"]);
  await present({ id: "gh", label: "gh (GitHub CLI)", required: true, brew: "gh", manual: mac ? "brew install gh (Homebrew: https://brew.sh)" : "the GitHub CLI: https://cli.github.com" },
    ["gh", "--version"], /gh version (\S+)/);
  // github.com seulement : un ancien login sur un autre hôte ne compte pas.
  await present({ id: "gh-auth", label: "gh logged in to github.com", required: true, brew: null, manual: "gh auth login" },
    ["gh", "auth", "status", "--hostname", "github.com"]);
  await present({ id: "gh-stack", label: "gh-stack (optional: links the pull requests of a ticket)", required: false, brew: null, manual: "gh extension install github/gh-stack" },
    ["gh", "stack", "--help"]);
  for (const cli of AGENT_KINDS) {
    // Le binaire de l'agent choisi est requis même pour codex : l'installation
    // propose `codex login --with-api-key` (clé dédiée à l'hôte), qui a besoin
    // du binaire pour écrire auth.json.
    const c = AGENT_CLIS[cli];
    await present({ id: c.id, label: c.label, required: cli === agent, brew: null, manual: c.manual }, c.argv, c.re);
  }
  // Le navigateur de la console (docs/console.md), cherché comme la console le
  // cherche : aussi là où Homebrew et son propre installeur le posent.
  await present({
    id: "terminal-browser", label: "terminal-browser (the console's browser)", required: true, brew: "terminal-browser",
    manual: mac ? "brew install terminal-browser (Homebrew: https://brew.sh)" : "terminal-browser: https://terminal-browser.com",
  }, ["sh", "-c", 'PATH="$PATH:/opt/homebrew/bin:/usr/local/bin:$HOME/.local/bin"; command -v terminal-browser']);
  return list;
}

export function allPrerequisites(ctx: Context, kind: HostKind, platform: NodeJS.Platform = process.platform, agent: AgentKind = "claude"): Promise<Prerequisite[]> {
  return probe(ctx, kind, platform, undefined, agent);
}

// La phrase d'un outil qui manque ou qui est trop ancien.
export function problemText(p: Prerequisite): string {
  if (p.state === "missing") return p.needs ? `${p.label} is not installed (needs ${p.needs} or newer)` : `${p.label} is not installed`;
  if (p.found === null) return `${p.label}: could not read its version (needs ${p.needs} or newer)`;
  return `${p.label} ${p.found} is too old (needs ${p.needs} or newer)`;
}

export async function checkPrerequisites(
  ctx: Context,
  kind: HostKind,
  platform: NodeJS.Platform = process.platform,
): Promise<void> {
  const problems = (await probe(ctx, kind, platform, INSTALL_IDS)).filter((p) => p.state !== "present");
  if (problems.length === 0) return;

  const lines = ["Prerequisites are missing:", ...problems.map((p) => `  - ${problemText(p)}`)];
  const install: string[] = [];
  const formulae = platform === "darwin" ? [...new Set(problems.flatMap((p) => (p.brew ? [p.brew] : [])))] : [];
  if (formulae.length) install.push(`brew install ${formulae.join(" ")}`);
  for (const p of problems) {
    if (platform === "darwin" && p.brew) continue;
    for (const l of (p.manual ?? "").split("\n")) if (l && !install.includes(l)) install.push(l);
  }
  lines.push("", "To install:", ...install.map((l) => `  ${l}`));
  throw new ForgeError(lines.join("\n"));
}
