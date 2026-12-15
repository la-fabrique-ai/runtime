# `forge init` with OpenCode (or Codex) instead of Claude Code — design

A human with no Claude account (only a Mistral one) must be able to run
`forge init` end to end and get a forge whose Pilot, development and QA all
run OpenCode on Mistral models. Today `forge init` stops at the Tools step:
the `claude` binary is a required prerequisite on the laptop
(`workstation/src/services/install/prereqs.ts`), and the install's credential
step only knows `claude setup-token`.

## 1. Intent

"Version confort", chosen with the maintainer on 2026-12-14: `forge init` asks
once which agent runs the forge, requires that agent's CLI on the laptop,
stores that agent's login on the host, and writes `agents.json` so
pilot/dev/qa run it from the first mission — no manual `forge add` /
`forge agents set` afterwards. OpenCode with Mistral's provider is the case
that motivated this; Codex gets the same path for free.

## 2. Decisions made by the maintainer (2026-12-14)

- Scope: the full "confort" version, not the minimal one (relax the
  prerequisite only). Approach A (ask once, persist, replay at every step),
  not approach B (silent deduction from the binaries present).
- The agent choice is per laptop, asked at the start of `forge init`, stored
  under `~/.config/agent-forge/` next to `hosts.json`; `forge init --agent
  <kind>` overrides it for the run and updates the stored choice.
- Default when nothing is stored: `claude` (today's behavior, unchanged for
  existing users).
- The install step keeps its id `"claude"` in the host's `done` list (resume
  compatibility for hosts installed before this change); only its label and
  behavior change with the chosen agent.
- The default agent profile on the host (`DEFAULT_PROFILE`,
  `host/src/services/project/agents.ts`) stays `claude`: existing hosts are
  untouched. New installs get an explicit `agents.json` written by init.
- Mistral is reached through OpenCode's native `mistral` provider
  (`mistral/<model>`, `api.mistral.ai/v1`), login via `opencode auth login`
  (Mistral account) or an API key entry in `~/.local/share/opencode/auth.json`.

## 3. Calls made while writing (to check)

- The choice lives in a new small file `~/.config/agent-forge/agent.json`
  (`{"agent": "opencode"}`), not in `hosts.json`: it is asked before any host
  exists, and it is a laptop-level preference. `configPath()`'s
  `config.json` is not reused: on the laptop it is currently only listed by
  `forge destroy`, and its meaning on the host is the project config.
- `forge install` run standalone (not through init) does not ask; its
  credential step reads the stored choice and defaults to `claude`.
- For OpenCode, init asks the model once (`provider/model`, validated with
  `modelFits`, `mistral/devstral-2512` suggested); empty answer leaves the
  model null (OpenCode's own default). Effort is left null.
- `agents.json` is written through the existing `agents.write` rpc verb, once
  per role (pilot, dev, qa); the verb is not extended.
- The Agents step's done-condition needs no protocol change (builder check,
  2026-12-14): `agents.read` already returns the effective settings, so the
  step is done when roles pilot/dev/qa all name the chosen agent — file
  present or not. When not done, init writes each role whose agent differs
  (profile replaced wholesale), so a failure between two writes is resumed
  correctly on the next run. Ticket-level overrides (T-3/...) are never
  touched.
- The other two agent CLIs stay in the prerequisites table as optional
  (informational), so the human sees what is installed.
- `agent.json` is removed by `forge destroy` for free: it lives under
  `laptopStateDir()`, which destroy already deletes wholesale.

## 4. Goals, non-goals, anti-goals

Goals:

- `forge init` on a laptop with only `opencode` installed completes, and the
  resulting forge runs OpenCode (Mistral) for pilot/dev/qa;
- the chosen agent's login reaches the host during install, through the same
  never-printed, ssh-stdin path as the Claude token today;
- strict executors accept an OpenCode mission with a Mistral login
  (`api.mistral.ai` known to the egress allowlist);
- `forge init` re-run resumes correctly: the choice is read from disk, the
  agents step is skipped when `agents.json` exists;
- no regression for Claude users: default choice, default profile and the
  `claude setup-token` flow are unchanged.

Non-goals (later work, each its own change):

- changing `DEFAULT_PROFILE` on the host or migrating existing hosts;
- supporting Mistral as a provider of Claude Code or Codex (out of scope:
  those tools' own provider configs);
- a `forge init` question for effort, or per-role models;
- the console (macOS) — it is agent-agnostic already.

Anti-goals:

- no new secret on the laptop: the choice file holds no credential;
- no widening of the egress allowlist beyond `api.mistral.ai`, and only as a
  commented line in the default list, like the other providers;
- no change to the `agents.write`/`agents.read` protocol (the Studio and the
  console read it).

## 5. Approaches

Three were laid out with the maintainer on 2026-12-14:

- **A (chosen) — ask once, persist, replay.** `forge init` asks the agent at
  its start, stores it in `~/.config/agent-forge/agent.json`, and every later
  step (prerequisites, credential, agents.json) reads it. Cost: one small
  state file on the laptop. Benefit: each step of a re-run `forge init` sees
  the same choice, and the credential step of a standalone `forge install`
  can read it too.
- **B — deduce from what is installed.** Require "at least one agent CLI",
  pick the one present (ask only if several). Rejected: ambiguous when several
  CLIs are installed, and it cannot drive the credential step or the model
  question — not "confort".
- **Minimal — relax only.** Make `claude` optional when another CLI is
  present, generalize the "none" answer, add Mistral to the allowlist; the
  human then runs `forge add opencode` and `forge agents set` by hand.
  Rejected by the maintainer: that is the version that was on the table
  before "confort" was asked for.

## 6. Design

### 6.1 The choice on the laptop

- `workstation/src/services/install/paths.ts`: add `agentChoicePath()` =
  `join(configDir(), "agent.json")`.
- New `workstation/src/services/config/agent-choice.ts`:
  `readAgentChoice(): AgentKind | null` (absent or invalid → null),
  `writeAgentChoice(kind: AgentKind): void` (atomic write, mode 600).
- `forge init [--agent <claude|codex|opencode>]`: with the flag, validate and
  store; without, read the stored choice; if none, ask once
  ("Which agent runs the forge?" — claude (default), codex, opencode) and
  store. The choice is resolved before the Tools step and passed down.

### 6.2 Prerequisites (`workstation/src/services/install/prereqs.ts`)

- `probe(ctx, kind, platform, only?, agent: AgentKind = "claude")`.
- The agent CLI entries become: chosen agent's binary `required: true`
  (`claude` → `claude --version`; `opencode` → `opencode --version` with
  manual hint `https://opencode.ai`; `codex` → no binary entry at all, the
  login is a file). The other two CLIs are listed `required: false`.
- `checkPrerequisites` (forge install) is unchanged: its `INSTALL_IDS` never
  contained `claude`.

### 6.3 The credential step of the install (`install.ts`, `host-steps.ts`)

- The step keeps id `"claude"` in `STEPS`/`done`; its label becomes
  `credential: <agent>`. `install.ts` dispatches on the stored choice
  (default claude):
  - claude: `ensureClaudeToken` unchanged (setup-token flow, "none" option
    kept as today).
  - opencode: new `ensureOpencodeAuth(ctx, host)` — host already has
    `~/.config/agent-forge/opencode-auth.json` → already; else local
    `~/.local/share/opencode/auth.json` exists → `storeOpencodeAuth`; else
    offer to run `opencode auth login` attached in the human's terminal
    (same `ctx.attach` pattern as `captureSetupToken`, no parsing), then
    re-check and store; or "none: this host runs OpenCode's free models
    (opencode/...) — forge add opencode later for your providers".
  - codex: same shape with `~/.codex/auth.json`, `codex login`, and the
    existing "none: this host runs Codex only" wording.
- `storeClaudeToken`'s `codexOnly` option generalizes to a per-agent skip
  label; "stop here" behavior unchanged.
- `forge add claude|codex|opencode` is unchanged.

### 6.4 Writing `agents.json` from init (`workstation/src/commands/machine/init.ts`)

- New step "Agents" after "Team" (and in `survey()`): done when the
  `agents.read` result shows roles pilot/dev/qa all naming the chosen agent
  (no protocol change; a missing file reads as the claude defaults, which is
  "done" for a claude choice and preserves the no-file state).
- When not done: for each of pilot, dev, qa whose agent differs,
  `request(ctx, host, "agents.write", { target: role, profile: { agent, model,
  effort: null } })`. For opencode, ask the model once first (`provider/model`,
  `modelFits` validation, `mistral/devstral-2512` as the suggestion; empty →
  null) and use it for the roles being written.
- The Pilot is started after this step, so its first session already runs the
  chosen agent.

### 6.5 Host: Mistral in the egress allowlist (`host/src/services/egress/allowlist.ts`)

- `OPENCODE_PROVIDER_HOSTS` gains `mistral: ["api.mistral.ai"]`.
- `DEFAULT_ALLOWLIST` gains a commented `#api.mistral.ai` in the OpenCode
  block, with a one-line comment (Mistral login of `forge add opencode`).
- `requireOpencodeEgress` (`missions.ts`) then passes on strict executors
  with a Mistral login; no change to `requireAgentCredential` (OpenCode needs
  no credential).

### 6.6 Docs and help

- `docs/install.md`: the Tools list names the chosen agent's CLI instead of
  a hard `claude`; the token paragraph becomes the chosen agent's login.
- `docs/project.md` "Choose the agent": Mistral as an OpenCode provider
  example (`mistral/devstral-2512`, `opencode auth login` → Mistral or an API
  key in `auth.json`; `api.mistral.ai` for strict executors).
- `docs/commands.md` and `workstation/src/ui/help.ts`: `forge init [--agent
  <claude|codex|opencode>]`.
- The 2026-11-30 spec is history and is not edited; this spec supersedes its
  §6.3 prerequisite list.

### 6.7 Tests

- `workstation/tests/laptop-prereqs.test.ts`: with agent=opencode, `opencode`
  is required and `claude` optional; agent=codex requires no agent binary;
  default keeps `claude` required.
- `tests/init.test.ts`: the agent question and `--agent`, the stored choice
  read on re-run, the new Agents step (done when the three roles name the
  chosen agent, per-role `agents.write` otherwise, model question for
  opencode, partial-write resume), survey JSON.
- `host/tests/allowlist.test.ts`: a `mistral` entry in auth.json yields
  `api.mistral.ai` from `opencodeHosts`.
- New tests for `ensureOpencodeAuth`/`ensureCodexAuth` (file present, login
  run attached, "none"), and for the agent-choice read/write.
- `tests/paths.test.ts` only if a host-side path formula changes (it does
  not).

## 7. Security

- The OpenCode/Codex `auth.json` copies travel exactly like the Claude token
  today: read on the laptop, written on the host through ssh's stdin, mode
  600, never in an argv, a printed line or a laptop file (`storeToolLogin`).
- `opencode auth login` / `codex login` run attached in the human's own
  terminal, like `claude setup-token`; forge parses nothing from their output.
- The allowlist addition opens `api.mistral.ai` on strict executors only when
  a Mistral login exists — the same rule as every other provider entry.
- The choice file holds no secret; mode 600 anyway, like the other
  `agent-forge` files.

## 8. Delivery

One pull request: workstation (choice, prereqs, credential step, init step),
host (allowlist), docs, tests as listed in §6.7. The spec is committed by
path first, as every spec here is.

## 9. Left to the builder

- Exact function names and prompt wording (French UI, matching the existing
  prompts).
- Whether `survey()`'s JSON gains an `agent` field on the tools step.
- Whether `forge install` standalone prints the stored choice it uses.
- The atomic-write helper for `agent.json` (mirror how `hosts.json` is
  written).
