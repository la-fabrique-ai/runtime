# First install, plan 3: `forge init` — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A newcomer types one command and is taken from nothing to a Pilot that knows what they want to build: the tools, the machine, its size, the project, the team, the first brief. Each step is also a command of its own.

**Architecture:** `forge init` chains steps that each read the real state (the tools present, the host recorded, the project on the host) and skip what is done. The project is set up by `forge project`, a guide on the human's machine that writes the host's configuration through two host commands, the host validating before it replaces. The size is one choice from which the VM, the containers and the number of executors follow. The Pilot's prompt and skills gain a first meeting and a fast-forward.

**Tech Stack:** TypeScript run by Node 24, `node:test`. Homebrew, `limactl`, `gh`, `ssh-keygen` as external programs. No dependency.

**Spec:** `docs/superpowers/specs/2026-11-30-first-install-and-guards-design.md` (§3, §6.3; decisions 53 to 57, 62, 63, 65 to 68, 70). Last of four pull requests, branch `agent/forge-init`, from `origin/main` once `agent/install-dx` is merged.

## Global Constraints

- Commit messages conventional and in French; code comments in French; messages shown to the human in English; the Pilot's prompt and the skills in the language they are in today.
- **Nothing is installed and no key is created without a yes that shows the command.** Nothing that needs `sudo` is ever run: it is printed.
- **The guide creates no repository and pushes nothing** (decision 63): it says what is missing, shows the commands, waits, checks again.
- **The guide hides no failure**: a step that fails stops there, with the command that resumes.
- **One source of truth**: the host's configuration for the project, the laptop's configuration for what is the laptop's (the clones, the briefs folder). The guide keeps no state of its own.
- **The host validates the whole project configuration before it replaces the old one**, keeps the old one as a copy, and keeps the keys the guide does not know.
- Sizes: 4 GiB offered and 2 GiB at least per executor, 2 GiB for the control container, constants in one file, with the measure they rest on.
- No verb is added to the Pilot's channel.
- Without a terminal nothing is asked. Tests stay lean; no test on documentation nor on the content of a prompt or a skill.

## Review Focus

1. **`forge init` interrupted at any step and run again**: it says what is already done, in one line each, and resumes at the first step that is not (Task 5).
2. **A machine too small for one executor at the minimum**: said before anything is created, with the figures (Task 2).
3. **A project configuration the guide would write is refused by the host** (a repository name already taken, a path of a key that does not exist): nothing is replaced, the old file is the current one, and the guide shows the host's sentence (Task 3).
4. **A project already on the host, with keys the guide does not know** (`adapter`, `specDir`, `plugins`, `env`): shown as kept, and still there after any change made through the guide (Task 3).
5. **A repository the host cannot read** (no access, a typo in its name): said at its declaration, with what to check; the guide does not go on to the team with it (Task 4).

---

### Task 1: The prerequisites, all of them, first

**Files:**
- Modify: `cli/lib/laptop/prereqs.ts`
- Create: `cli/lib/laptop/prereqs-install.ts`
- Test: `tests/laptop-prereqs.test.ts`, `tests/prereqs-install.test.ts`

**Interfaces — Produces:**
- `Prerequisite = { id: string; label: string; state: "present" | "missing" | "old"; found: string | null; needs: string | null; required: boolean; brew: string | null; manual: string | null }`. `allPrerequisites(ctx, kind): Promise<Prerequisite[]>`: git; ssh; a key GitHub accepts loaded in the agent ssh uses for `github.com`; Lima (local only); Ansible (`ansible-playbook`, `ansible-galaxy`); Herdr App's `hc` at the pinned line; `gh`, and `gh` logged in; `gh-stack` (`required: false`); `claude`. `checkPrerequisites` keeps its behaviour for `forge install`, built on it.
- `printPrerequisites(ctx, list)`: one table, a line each: its state, the version found, the one needed.
- `installMissing(ctx, list): Promise<Prerequisite[]>`, at a terminal: for those with a `brew` formula on a machine that has Homebrew, one question showing the whole command (`brew install lima ansible gh`), run on yes; for the others, their `manual` text (where to get Herdr App, `ssh-add <key>`, `gh auth login`, the Ubuntu commands), then `Done? (check again / stop)`, repeated until nothing required is missing or the human stops. It returns the list as it is at the end.
- `--json` (used by `forge init --json`): the list as it is, nothing asked.

- [ ] **Step 1: Write the failing tests**, with fake tools: the list holds every tool with its state, `gh-stack` not required; on a machine with Homebrew and two missing formulae, one question shows `brew install` with both, and a no runs nothing; a missing `gh auth` gives its manual text and is checked again after "check again"; on a machine without Homebrew nothing is run and the commands are printed; without a terminal nothing is asked.
- [ ] **Step 2: Run** the two test files. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the same. Expected: PASS.
- [ ] **Step 5: Commit** `feat: tous les prérequis listés d'abord, et installés par Homebrew après un oui`.

### Task 2: The size

**Files:**
- Create: `cli/lib/sizing.ts`
- Modify: `cli/lib/project-config.ts`, `cli/lib/team-memory.ts`, `cli/lib/project-provision.ts` (the control container's limit), `cli/lib/laptop/lima.ts`, `ansible/lima/forge.yaml`
- Test: `tests/sizing.test.ts`, `tests/project-config.test.ts`, `tests/team-memory.test.ts`, `tests/laptop-lima.test.ts`

**Interfaces — Produces:**
- `sizing.ts`: `EXECUTOR_OFFERED = 4 GiB`, `EXECUTOR_MIN = 2 GiB`, `CONTROL = 2 GiB`, `LAPTOP_KEEPS = 6 GiB` (what a local VM leaves to the machine), each with a comment giving the one measure the spec holds (§6.3, step 3) and saying a larger project needs its own.
- `sizeLines(machine: { memoryBytes: number; cpus: number; local: boolean }, hostReserveBytes: number): SizeLine[]`, `SizeLine = { executors: number; executorBytes: number; controlBytes: number; vmBytes: number | null; vmCpus: number | null }`: at most three lines, built with the offered size, each fitting the machine: one executor first (the default, decision 72), then the largest the machine holds, then one in between when there is room; empty when even one executor at the minimum does not fit. `lineFor(machine, executorBytes, executors)`: the same arithmetic for a size the human typed, refused under the minimum (`an executor needs at least 2 GiB`).
- Config: `project.control.memory`, optional, a size; `null`: the profile's limit, as today. `memoryWarning` and the control container's provisioning use it.
- `ensureLimaVm` takes `{ memory, cpus }` for a new VM (the template's values become defaults), and `resizeLimaVm(ctx, name, { memory, cpus })`: `limactl stop`, `limactl edit --memory --cpus`, `limactl start`.

- [ ] **Step 1: Write the failing tests**: a local machine of 32 GiB gives a first line of one executor at 4 GiB, a line of 4 executors in a VM that leaves it 6 GiB, and no line that does not fit; a machine of 8 GiB gives one executor; a machine of 6 GiB gives no line; `lineFor` at 1 GiB is refused, at 2 GiB accepted; `project.control.memory` of `2GiB` is the control container's limit and enters the warning's sum; a new Lima VM is created with the memory asked.
- [ ] **Step 2: Run** the four test files. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the same. Expected: PASS.
- [ ] **Step 5: Commit** `feat: une taille d'où sortent la VM, les containers et le nombre d'exécuteurs`.

### Task 3: The host reads and writes its project

**Files:**
- Modify: `cli/lib/commands/team.ts`, `cli/lib/config.ts`
- Create: `cli/lib/project-write.ts`
- Test: `tests/project-write.test.ts`, `tests/team-command.test.ts`

**Interfaces — Produces**, on the host, listed in the usage as "called by forge project":
- `forge team project-read` → one line, `{"version":1,"project":<the project as configured, without any key's path: `deployKey` is a boolean> | null,"kept":[<names of the project keys the guide does not know>],"host":{"memoryBytes","cpus","reserveBytes"},"bases":{<repository>:<branch|null>}}`.
- `forge team project-write` (the new project on standard input, the same shape as read, a `deployKey` being `true`, `false`, or `"create"`): merges it into the configuration file (the keys of `kept` and everything outside `project` untouched), validates the result with `parseProject` and the rest of `loadConfig`, writes it by temporary file and rename, the old file kept as `config.json.before`. A validation failure: exit 1, the sentence, nothing written.
- `deployKey: "create"`: `ssh-keygen -t ed25519 -N "" -C forge-deploy-<name>` into forge's configuration folder (`deploy-keys/<name>`, mode 600), the path written in the configuration; the reply gains `"publicKeys":{<name>:<the public half>}`. A key file already there is kept and its public half returned.
- `forge team repo-check <name>`: fetches the repository's origin mirror with what the configuration says (the deploy key, or the forwarded agent) and prints `{"version":1,"readable":<boolean>,"base":<branch|null>,"error":<string|null>}`.

- [ ] **Step 1: Write the failing tests**, with a temporary configuration folder: read gives `null` with no project, and a project with `kept: ["adapter"]` when it has one; write adds a repository and keeps `adapter`, `specDir` and a top-level `limits`; a project the validation refuses (two repositories of the same `repo`) writes nothing and leaves the file byte for byte; `config.json.before` holds the old file; `"create"` makes a key of mode 600 and returns its public half, and a second write keeps the same key; no reply ever holds a key's path.
- [ ] **Step 2: Run** the two test files. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the same. Expected: PASS.
- [ ] **Step 5: Commit** `feat: l'hôte rend et écrit la config de son projet, validée avant d'être remplacée`.

### Task 4: `forge project`

**Files:**
- Create: `cli/lib/commands/project.ts`
- Modify: `cli/lib/laptop/state.ts`, `cli/lib/commands/briefs.ts`, `cli/forge.ts`, `cli/lib/side.ts`
- Test: `tests/project-command.test.ts`, `tests/briefs-command.test.ts`

**Interfaces — Consumes:** Task 2's `sizeLines` and `lineFor`, Task 3's host commands, plan 1's `setClone` and `forge team repositories`. **Produces:**
- `LaptopHost` gains `briefs?: { folder: string; set: string }`.
- `forge project [--json] [--host <name>]`. `--json`: the host's `project-read` line. Otherwise, at a terminal:
  - **no project**: (1) repositories, in a loop: `owner/repo` (the current directory's `origin` offered first), a short name derived from it (shown, editable, checked against `REPO_NAME`); `forge team repo-check` once it is written (step 4), and before that a check with `gh` when `gh` is ready, that the repository exists and has a commit: when it does not, the sentence of plan 1 with the two commands that create a first commit, then `Done? (check again / skip this repository / stop)`; the working clone's path (the current directory offered when it is a clone of it; else a path, or `git clone` into a folder the human names, after a yes); how it is refreshed (`from this machine` / `a deploy key the host uses by itself`); (2) the size: the lines of `sizeLines` from the host's figures, a menu; then `Each executor gets <n> GiB. Keep it? (yes / another size)`; (3) the briefs: `a folder of <clone> (docs/briefs)`, `a folder of its own`, or `later`; the set's name derived from the folder, editable; (4) a summary of everything, `Write this project on <host>?`, then `project-write`; for each deploy key created: its public half, `https://github.com/<owner/repo>/settings/keys/new`, "read-only, do not allow write access", `Added? (check / stop)` and `repo-check` until readable;
  - **a project**: it is shown (the repositories with their base, their clone and how they are refreshed; the size; the briefs folder; the kept keys named as kept), then a menu: add a repository, change the size, change how a repository is refreshed, change a clone's path, change the briefs folder, nothing.
  - It ends on `Next: forge team up --host <host>`.
- `forge briefs push` and `forge briefs pull` without a folder use `host.briefs` (`<folder>`, `--name <set>`), and say so; with none configured, today's usage plus `or set the folder with forge project`.

- [ ] **Step 1: Write the failing tests**, with a fake host and a fake prompt: a first run with one repository, the default size line (one executor) and a briefs folder in the clone sends a `project-write` holding the repository, `executors.count` and `executors.memory` of that line, `control.memory`, and records the clone and the briefs folder locally; an empty repository shows the sentence and, on "skip", is not written; a size of 1 GiB is refused and asked again; a deploy key shows the public half and the keys page, and "check" calls `repo-check`; an existing project with `adapter` shows it as kept and a change of size sends it back unchanged; `forge briefs push` without a folder uses the configured one; without a terminal nothing is asked.
- [ ] **Step 2: Run** the two test files. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the same, then `npm run check`. Expected: PASS.
- [ ] **Step 5: Commit** `feat: forge project, un guide pour déclarer un projet depuis sa machine`.

### Task 5: `forge init`

**Files:**
- Create: `cli/lib/commands/init.ts`
- Modify: `cli/lib/commands/install.ts` (the host kind and the size passed in), `cli/lib/commands/pilot.ts` (a session on no ticket), `cli/forge.ts`, `cli/lib/side.ts`
- Test: `tests/init.test.ts`, `tests/pilot.test.ts`

**Interfaces — Consumes:** Tasks 1 to 4, `cmdInstall`, the team's converge, `forge briefs push`. **Produces:**
- `forge init [--host <name>] [--json]`. Each step first reads whether it is done and, when it is, prints `<step>: already done (<what it found>)`. In order:
  1. **Tools**: `allPrerequisites`, the table, `installMissing`. A required tool still missing stops here.
  2. **Machine**: no host recorded: `A VM on this machine` / `Another machine (its address)`; the questions `forge install` asks for that kind.
  3. **Size**: `sizeLines` (this machine for a local VM; for a remote, asked after the first connection, from its `free` and `nproc`); a menu; the confirmation of the executors' size. An existing local VM smaller than the line: `Resize forge-local to <n> GiB? It is stopped and started.`
  4. **Install**: `cmdInstall` for that host, with the VM's size.
  5. **Project**: `forge project`'s first run, the size already chosen.
  6. **Team**: what `forge team up` does.
  7. **What to build**: `What do you want to build? (a few lines; empty to write it with the Pilot)`, ended as `forge answer` ends its input. Typed, with a briefs folder configured: written there as `<folder>/first-brief.md` (never over an existing file), deposited (`forge briefs push`), and the Pilot's session started on no ticket with one line telling it which brief to read; with no briefs folder, or left empty: the Pilot started on no ticket. Then where to find it: `Open Herdr App, machine <host>-control, terminal agent.`
- `forge pilot [--host <name>]` without a ticket and with `--fresh` or no session running: starts the Pilot's session on no ticket (today it needs one); plan 1's menu applies only when a session is running.
- `--json`, or no terminal: nothing asked; one line, `{"version":1,"steps":[{"id","done":<boolean>,"detail":<string>}…]}`.

- [ ] **Step 1: Write the failing tests**, with every step faked: a first run goes through the seven steps in order; a second run prints seven `already done` lines and asks nothing but step 7's question; a run whose install step fails stops there with the resume command, and the next run starts at the install; a typed answer is written to `first-brief.md`, pushed, and named to the Pilot; an existing `first-brief.md` is not overwritten (the file gets a numbered name); `--json` prints the steps and asks nothing; `forge pilot` without a ticket starts a session on none.
- [ ] **Step 2: Run** the two test files. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the same, then `npm run test:unit`. Expected: PASS.
- [ ] **Step 5: Commit** `feat: forge init, de rien à un Pilote qui sait quoi construire`.

### Task 6: The Pilot's first meeting, and the fast-forward

**Files:**
- Modify: `teams/reference/prompts/control.md`, `teams/reference/skills/import/SKILL.md`, `teams/reference/skills/design/SKILL.md`, `teams/reference/skills/split/SKILL.md`

No test (repository rule: no test on the content of a prompt or a skill).

- [ ] **Step 1: The first meeting**, in `control.md`: when the Pilot's memory holds nothing about this human and `forge-team tickets` lists none, it starts with a hello, the flow in at most eight lines (a brief says what is wanted; tickets come from it; for each ticket a spec and a split, written together; the executors develop; a QA tests; the human reviews, then ships from their machine), what can be skipped (below), and one question: what do you want to do? It notes in its memory that the meeting took place.
- [ ] **Step 2: The fast-forward**, in `control.md` and the three skills: when a ticket is opened, one question, `What do you leave me to decide? (my own questions / the spec's approval / the split's approval / everything / nothing)`, unless the human already said it for this ticket or for a group of tickets. What is given is not asked: the Pilot takes the answer it would recommend, writes the spec, writes the split, creates the stack, as far as what was given allows. Each decision taken in the human's place goes into `answers.md` under a heading **Decided by the Pilot**, with its reason. A doubt neither the brief nor the code settles is still asked. "Just do it" on one small request is read as everything, for that ticket. The human can take a part back at any time. Review and shipping are never part of it.
- [ ] **Step 3: A request with no brief**, in `import`: the Pilot writes a brief of a few lines from the human's words (`write-brief`), then creates the ticket from it; it never creates a ticket with no brief.
- [ ] **Step 4: Read the three skills and the prompt again** for a sentence that contradicts the fast-forward (an approval called mandatory): each such sentence says "unless the human left it to you".
- [ ] **Step 5: Commit** `feat: le Pilote se présente à la première rencontre, et demande ce que l'humain lui laisse décider`.

### Task 7: Integration and docs

**Files:**
- Modify: `tests/integration/project.test.ts`, `README.md`, `docs/install.md`, `docs/project.md`, `docs/briefs.md`, `docs/tickets.md`, `docs/commands.md`, `docs/reading.md`, `CLAUDE.md`, `SECURITY.md`

- [ ] **Step 1: Integration**, on a real Incus: `project-write` of a project with `control.memory` and two executors of 2 GiB, then converge: the control container's limit is 2 GiB, each executor's 2 GiB, and no memory warning is printed; a write the validation refuses leaves the running project untouched.
- [ ] **Step 2: `README.md`**: the quick start is `git clone`, `./cli/forge init`, and what it will ask, in five lines.
- [ ] **Step 3: The pages**: `docs/install.md` starts with `forge init` and keeps `forge install` as the command it runs; `docs/project.md` starts with `forge project`, the JSON becoming the reference, with `control.memory`, the sizes and their minimum; `docs/briefs.md` the configured folder; `docs/tickets.md` the first meeting and the fast-forward; `docs/commands.md` `init` and `project`; `docs/reading.md` the two JSON forms; `CLAUDE.md` the CLI line; `SECURITY.md` the project written from the human's machine, the deploy key created on the host, and that nothing is installed without a yes.
- [ ] **Step 4: Run** `npm test` (all but the `test:bash` cases of #178 on the dev VM), `npm run check`, `FORGE_INTEGRATION=1 npm run test:integration`, and `ansible/tests/vm-test.sh --lima` (the Lima template changed). Expected: PASS.
- [ ] **Step 5: Commit** `docs: une première installation par forge init`.
