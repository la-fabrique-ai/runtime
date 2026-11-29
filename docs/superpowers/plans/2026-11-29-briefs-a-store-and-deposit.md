# Briefs, plan a: the store and the deposit — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** From a folder on their machine, the human deposits a brief set on the host with one command, gets back what the Pilot wrote with another, and the Pilot reads the sets as files in its container.

**Architecture:** A brief set is a tree of files in a store on the host, beside the ticket base. The laptop sends an archive on standard input over SSH; the host unpacks it in a staging folder, checks every entry, then swaps the set in one move. The store is mounted read-only in the control container, where the Pilot reads it and under the orchestrator's home; the host alone writes it (amended after the review of la-fabrique-ai/runtime#215). Nothing here creates a ticket: that is plan b.

**Tech Stack:** TypeScript run by Node 24, `node:test`. `tar` and `ssh` as external programs. No dependency.

**Spec:** `docs/superpowers/specs/2026-11-29-briefs-and-local-reading-design.md` (§2, §6.1, §6.2, §7; decisions 38, 42, 43, 45). First of three plans of pull request 1 (a, b, c), on the branch `agent/briefs`, from `origin/main`.

## Global Constraints

- One branch for plans a, b and c: `agent/briefs`. Commit messages conventional and in French; code comments in French; messages shown to an agent or to the human in English.
- **The forge never parses a brief.** No code here reads a file's content but to hash it or copy it.
- **A deposited archive is outside text**: every entry is checked before the set is replaced; one bad entry refuses the whole deposit and leaves the set as it was.
- A set's name matches `^[a-z][a-z0-9]*(-[a-z0-9]+)*$` (the repository-name pattern, `REPO_NAME` of `cli/lib/project-config.ts`).
- Bounds (spec §6.1): 5,000 files, 25 MiB per file, 200 MiB per set, a path of at most 400 bytes whose segments match `^[A-Za-z0-9._ -]+$` and are never `.` or `..`, and never start with `.forge`.
- A set holds regular files and folders only: a symbolic link, a hard link, a device or a socket refuses the deposit.
- No file content, path or set name in an argv beyond the set's name, which is validated first: an archive travels on standard input.
- No personal value in the repository; tests stay lean (the cases named in each task).

## Review Focus

1. **An archive entry that leaves the set** (`../x`, an absolute path, a link whose target is outside): the whole deposit is refused and the set is unchanged (Task 2).
2. **A deposit interrupted halfway** (the connection drops): the set is the old one or the new one, never half of each, and no staging folder stays (Task 2).
3. **A push that would delete a file the Pilot wrote and the human never pulled**: it stops and names the file (Task 2; the mark is written in plan b, read here).
4. **A pull onto a local file the human changed since their last push**: it stops, names it, and overwrites nothing (Task 3).
5. **The Pilot's user trying to write the store**: refused by the mount (Task 4).

---

### Task 1: The store and its rules

**Files:**
- Create: `cli/lib/briefs.ts`
- Modify: `cli/lib/project-config.ts`, `cli/lib/paths.ts`
- Test: `tests/briefs.test.ts`, `tests/project-config.test.ts`

**Interfaces — Produces:**
- Config: `project.briefs.dir`, optional, an absolute path or `~/…`; default `~/.local/share/agent-forge/briefs`. `ProjectConfig` gains `briefs: { dir: string }`.
- `briefsDir(p: ProjectConfig): string`: the store on the host, `~/` resolved, created `0700` when missing. Refused when it is inside a repository mirror, a workspace or the ticket base, as `ticketsBase` refuses for the base.
- `isSetName(s: unknown): s is string`; `isBriefPath(s: unknown): s is string` (a relative path under the bounds above).
- `BRIEF_BOUNDS = { files: 5000, fileBytes: 26_214_400, setBytes: 209_715_200, pathBytes: 400 }`.
- `hashFile(path: string): string`: the SHA-256 of the file's bytes, in hex.
- `listSet(store: string, set: string): { path: string; bytes: number; hash: string }[]`, sorted by path; it never follows a link and never lists `.forge`.
- `PILOT_MARKS = ".forge/pilot.json"` in a set's folder: `{ "version": 1, "files": { "<path>": "<hash when written>" } }`, the files the Pilot wrote that the human has not pulled. `readPilotMarks(store, set)`, `writePilotMarks(store, set, files)` (temporary file then rename).

- [ ] **Step 1: Write the failing tests**: `isBriefPath` accepts `epics/epic 1/tickets.toml` and refuses `../x`, `/abs`, `a//b`, `a/./b`, `.forge/x`, a path of 401 bytes and a segment holding a newline; `listSet` on a tree with a symbolic link does not list it nor follow it; the config refuses a relative `briefs.dir`; `briefsDir` refuses a folder inside the ticket base.
- [ ] **Step 2: Run** `node --test tests/briefs.test.ts tests/project-config.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the same. Expected: PASS.
- [ ] **Step 5: Commit** `feat: le dossier des briefs sur l'hôte et ses règles`.

### Task 2: The host receives and sends a set

**Files:**
- Create: `cli/lib/briefs-transfer.ts`
- Modify: `cli/lib/commands/team.ts` (three sub-commands, in the usage as "called by forge briefs")
- Test: `tests/briefs-transfer.test.ts`, `tests/team-command.test.ts`

**Interfaces — Consumes:** Task 1. **Produces**, on the host:
- `forge team briefs-receive <set>`: reads a tar archive on standard input and replaces the set. In order: the name is checked; the archive is listed and every entry checked (type, path, size, the bounds) before anything is unpacked; it is unpacked in a staging folder of the store (`.staging-<random>`, `0700`), without preserving owners or modes; the result is checked again by walking it (a regular file or a folder, nothing else); a file of `PILOT_MARKS` that the new tree does not hold, or holds with another content than the Pilot's, stops the deposit (`<path> was written by the Pilot and never pulled: forge briefs pull first`); the set's `.forge` folder moves into the new tree; the new tree replaces the old by renames. It prints one JSON line: `{"added":[…],"changed":[…],"removed":[…]}` (paths, by comparing hashes with the set as it was). Any failure removes the staging folder and leaves the set as it was.
- `forge team briefs-send <set>`: writes on standard output a tar archive of the files of `PILOT_MARKS`, then, once the laptop confirmed (`forge team briefs-sent <set>`, with the list of paths and hashes on standard input), removes those marks whose hash still matches. A set that does not exist: exit 1, `no brief set <set>`.
- `forge team briefs-list`: one JSON line, `[{"set","files","bytes","modified","pilot":<n marks>}…]`.

- [ ] **Step 1: Write the failing tests**, with real archives built in a temporary folder: a clean deposit replaces the set and prints what was added, changed and removed; an archive with `../escape`, one with a symbolic link, one with a file over the bound and one with 5,001 files are each refused, the set unchanged and no staging folder left; a deposit that drops a file marked as the Pilot's is refused naming it; `briefs-send` archives only the marked files, and `briefs-sent` clears a mark only when the hash matches.
- [ ] **Step 2: Run** `node --test tests/briefs-transfer.test.ts tests/team-command.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.** `tar` is run with an argv, never through a shell; its listing is parsed with a format that cannot be confused by a file name (a NUL-separated or one-entry-per-call form).
- [ ] **Step 4: Run** the same. Expected: PASS.
- [ ] **Step 5: Commit** `feat: l'hôte reçoit un jeu de briefs en vérifiant chaque entrée, et rend ce que le Pilote a écrit`.

### Task 3: `forge briefs` on the human's machine

**Files:**
- Create: `cli/lib/commands/briefs.ts`
- Modify: `cli/forge.ts`, `cli/lib/side.ts`, `cli/lib/commands/completion.ts`
- Test: `tests/briefs-command.test.ts`

**Interfaces — Consumes:** Task 2, `remoteExec` and `selectHost` (`cli/lib/laptop/`). **Produces:**
- `forge briefs push <folder> [--name <set>] [--host <name>]`: the set's name is `--name`, else the folder's base name in lower case, refused when it is not a set name (`give it a name: forge briefs push <folder> --name <set>`). The folder is archived without `.git` and without what a `.gitignore` at its root ignores (when the folder is a git work tree: the files `git ls-files --cached --others --exclude-standard` lists; otherwise every regular file). The laptop checks the bounds before sending, so a refusal names the file locally. After the host's reply it prints the counts and up to twenty paths of each kind, then records what it sent, `{ "set", "host", "files": { "<path>": "<hash>" } }`, in forge's data on the human's machine, per host and set (`~/.local/share/agent-forge/briefs/<host>/<set>.json`), never in the folder, where a `git add .` would commit it (amended after the recette of the briefs; a `.forge-briefs.json` left at the folder's root by an earlier forge is read once, then removed, and never sent).
- `forge briefs pull <folder> [--name <set>] [--host <name>]`: receives the archive of `briefs-send` into a temporary folder, checks every entry as the host does, then for each file: written when the local file is absent or has the hash the record of the last push holds for it; otherwise the pull stops (`<path> changed here since your last push: keep or move it, then pull again`) and writes nothing at all. It then confirms to the host (`briefs-sent`) and prints the files written. It never deletes a local file.
- `forge briefs [--host <name>]`: the sets on the host, one line each: name, files, size, date, and `(<n> written by the Pilot, not pulled)`.
- `briefs` joins the laptop commands and takes `--host`.

- [ ] **Step 1: Write the failing tests**, with a fake host: a push of a git work tree sends the tracked and untracked files but not an ignored one nor `.git`; a folder named `Mes Specs` without `--name` is refused with the hint; a file of 26 MiB is refused locally and nothing is sent; a pull writes a new file and refuses to overwrite one whose hash differs from the record, writing nothing; no path appears in an argv of the `ssh` call.
- [ ] **Step 2: Run** `node --test tests/briefs-command.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the same, then `npm run check`. Expected: PASS.
- [ ] **Step 5: Commit** `feat: forge briefs dépose un dossier de briefs et rapporte ce que le Pilote a écrit`.

### Task 4: The store in the control container

**Files:**
- Modify: `cli/lib/project-provision.ts`
- Test: `tests/project-provision.test.ts`, `tests/integration/project.test.ts`

**Interfaces — Produces:**
- `BRIEFS_MOUNT = "/workspace/briefs"` (for the Pilot's user) and `BRIEFS_ORCH_MOUNT = "/var/lib/forge-orch/briefs"` (for the orchestrator), two disk devices of the control container on the same host folder, `briefs` and `briefs-orch`, both added with `readonly=true`. **The host alone writes the store** (amended after the review of la-fabrique-ai/runtime#215): no group, mode or ACL is set from the container; the host folder is `0750`, its group read by the orchestrator's user (group 1001 in the container), and a deposit unpacks in `0755` and `0644`. A control container that has the writable device of an earlier converge (`briefs-rw`) loses it at the next converge.
- `provisionControl` and `convergeControl` create the store and both devices; a control container that already exists gets them at the next converge.
- The orchestrator's unit passes `--briefs /var/lib/forge-orch/briefs` (the argument is read in plan b; `parseArgs` accepts it here and keeps it).
- The execution containers get neither device.

- [ ] **Step 1: Write the failing tests**: converge adds the two read-only devices to a control container that lacks them, and removes a `briefs-rw`; an executor gets none; the unit holds `--briefs`. Integration: in the control container, `aiuser` and the orchestrator's user read a file of the store and neither can create one under `/workspace/briefs` nor under `/var/lib/forge-orch/briefs`.
- [ ] **Step 2: Run** `node --test tests/project-provision.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the same, then `npm run test:unit`. Expected: PASS.
- [ ] **Step 5: Commit** `feat: le contrôle monte le dossier des briefs, en lecture seule pour le Pilote`.
