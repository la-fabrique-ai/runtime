# Sub-projects: the plan

> **For agentic workers:** REQUIRED SUB-SKILL: use superpowers:executing-plans (inline) or superpowers:subagent-driven-development to implement this plan task by task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** the repository becomes one folder per place the code runs (`workstation/`, `host/`, `containers/{common,control,executor}/`, `shared/`, `contributor/`), with two programs (`forge`, `forge-host`), one file per sub-command, and an import rule that a test holds. Nothing else changes, except the four changes named in §7 of the design.

**Architecture:** approach B of the design: cut files in place first (steps 1 and 2), then the second program (step 3), then one pull request that only moves (step 4), then packaging (step 5) and pages (step 6). From step 1 on, a test gives each current file its future path and checks every import against it, so the move in step 4 is the table carried out.

**Tech stack:** TypeScript run by Node 24 (type stripping), pnpm, zod (only under `shared/src/workstation-api/`), Ansible, bash.

**Spec:** `docs/superpowers/specs/2026-12-08-sub-projects-design.md` and its annex `docs/superpowers/specs/2026-12-08-sub-projects-file-map.md` (the map). The map wins on a path, the design on a rule. Paths of the map, names of folders and programs, §7 and the list of critical files are not decided here: where the code does not fit them, this plan says so in "Map and code" and asks (questions at the end).

**Starts after:** the maintainer's OK on this corrected plan. The maintainer answered the questions on #313 (2026-12-08): their answers are the section "Decisions" at the end, and the plan follows them. Each pull request starts from an up-to-date `origin/main`, after the previous one is merged (the relay refuses stacked tasks).

## Global constraints

- No behaviour changes outside §7 of the design: messages, exit codes, JSON lines, files written, commands accepted stay as they are. A behaviour change this plan needs and §7 does not name is a question at the end, never a decision.
- No change to the security architecture: no port, daemon, privilege, nftables rule or Incus ACL; no identifier changes (`~/.config/agent-forge`, `~/.local/share/agent-forge`, `/opt/agent-forge`, the Incus project `agent-forge` and profile, the systemd units, the sockets `/run/forge-orch/*.sock` and `/run/user/<uid>/forge-api`, `/opt/forge` in the control).
- Tests follow their code. A test changes only (a) its import paths, (b) the path of a file it spawns or reads, or (c) where this plan names it, with the reason. A test that goes goes with the code it tested, named in the pull request.
- The console (`herdr/console`, `herdr/mods/forge`) is moved, never re-cut: only its import paths and repository paths change.
- No dependency added; pnpm's supply-chain settings (`pnpm-workspace.yaml`) unchanged.
- Each pull request: `pnpm test`, `pnpm run check` green on my VM and in CI; `FORGE_INTEGRATION=1 pnpm run test:integration` and `ansible/tests/vm-test.sh --lima` where the task says; the description says what ran, what did not, the deviations, and what the maintainer checks by hand (the "Recette" list of each step). The description is right the first time (the relay cannot edit it).
- Commit messages are conventional, in French like the history (`refactor:` for a cut, `feat:` for `forge-host`, `chore:` for the move and packaging, `docs:` for the pages).
- `README.md` and `README.en.md` change together.

## Review focus

The conditions no unit test of a task exercises and that are most likely to bite someone using Runtime, most likely first. Each one has a check in the task that owns it.

1. **A workstation newer than its host** (step 3): every way the workstation reaches the host (`remoteExec`, `remoteAttach`, `remoteAttachForwarding`, `remoteExecFiles`, `callHost`) must end in "this host is to be updated", never in a bare `forge-host: command not found`. Checked by unit tests (Task 3a.4) and by hand against a host left at the commit before step 3 (Task 3a.7).
2. **A host updated across 3a or the move, with units written by an older release** (steps 3a and 4): `forge update` deploys only the `forge-deploy` tag. The memory watchdog's unit is outside it and names `/opt/agent-forge/current/cli/forge`, which the repository makes the workstation's program. Task 3a.8 keeps every entry path an older release wrote (`cli/forge`, then `cli/forge-host`) as a link to the host program inside each host release, so no unit can reach the workstation's program; Tasks 3a.8 and 4.5 say what `forge update` prints and what the maintainer runs and checks.
3. **The control converged across any past layout** (steps 3b and 4): a file left under `/opt/forge` by an older layout would make `forge-orchestrator` run old code. Converge already removes the whole of `/opt/forge` whenever the manifest changes, and the manifest hashes every destination path; Task 3b.2 pins it for the two past layouts with a test.
4. **The hook of the dev machine** (step 4): `.claude/settings.json` runs `container/pre-bash.sh`, which moves to `containers/common/pre-bash.sh`. A wrong path disables a guard. Task 4.3 checks the hook still blocks a `git push` to `main` after the move.
5. **The program name through links** (steps 3 and 4): `~/.local/bin/forge → <checkout>/cli/forge → ../workstation/forge → ../shared/launcher.sh`, and on the host `/usr/local/bin/forge → …/host/forge-host`. The launcher must run `forge-host` for the host's `forge` link and `forge` on the workstation, and keep `FORGE_INVOKED_AS` the first path. `tests/test-forge-shim.sh` gains one case per chain (Tasks 3a.2 and 4.3).

---

## Map and code: where they do not agree

Each line: what the map or the design assumes, what the code does, my proposal. Those that touched a path, a name or §7 were questions; the maintainer's answers are in "Decisions" at the end.

1. **`briefs-transfer.ts`**: the map gives "writing an archive" to `shared` and "receiving" to the host. But `forge briefs pull` also receives: it unpacks the host's archive through `receiveSet` into a scratch store (`cli/lib/commands/briefs.ts:187`). Proposal: the hardened tar reader goes to `shared/src/workstation-api/briefs-archive.ts` as `unpackArchive`, beside `writeArchive`; the host's `receiveSet` keeps the store logic (leftovers, set aside, Pilot marks, `recordChange`) on top of it; `pull` calls `unpackArchive` directly. Same checks, same messages (decision 8).
2. **`forge briefs` with no sub-command** lists the host's sets (`listCommand`, `cli/lib/commands/briefs.ts:39`). The map has `push`, `pull`, `show` only. Proposal: `workstation/src/commands/briefs/list.ts` (decision 9).
3. **`diagnostic.ts`** is in `workstation/src/ui/` in the map, but `cli/forge.ts` wraps every command in `runWithDiagnostic`, host commands included: `forge team status --json` on the host ends its stderr with a diagnostic line that the workstation reads back (`isDiagnostic`, `team-laptop.ts`). Proposal: the line's format (`UsageError`, `FailureCode`, `diagnosticLine`, `readDiagnostic`, `isDiagnostic`) goes to `shared/src/workstation-api/envelope.ts`; `forge-host.ts` gets its own small runner with today's exit codes (decision 3).
4. **`help.ts`**: on the workstation, `forge help host` and `forge help internal` print the host's lists today, and the `internal` list mixes both programs (`hc-via`, `call`, `pilot send` are the workstation's). Cutting the file as the map says changes `forge help host` on the workstation (decision 4).
5. **`commands/completion.ts`**: the map cuts it in two, but there is one command today, the same on both sides: it prints a script that completes the host's commands (`setup stop delete list …`), and `completion repos` asks Incus. On the workstation it prints that script with the workstation's path (decision 5).
6. **`studio-credential.ts`**: the design says only "the path of the Studio token file" crosses; the code has no path there. The host runs the whole `readStudioCredential` to check the token file before pushing it (`project-provision.ts:139`, `studio-write.ts:80`), and the control runs it to read it. Proposal: `readStudioCredential` goes to `shared/src/studio-http.ts` (provisional, like the rest of the Studio); the map's `containers/control/src/studio/credential.ts` is not created (decision 6).
7. **`pilot-notice.ts`**: the map describes it as "the fixed line typed in the Pilot's terminal". The file holds the delivery receipts (`noticeReceipt`, `noticeProblem`, `PEER_COMMENT_BATCH`, `PilotDelivery`); the fixed line is `PILOT_INSTRUCTION` in `cli/lib/pilot.ts`. Proposal, following §5 ("the fixed lines of `pilot-notice.ts`" to `shared`): `noticeProblem`, `PEER_COMMENT_BATCH` and `PilotDelivery` go to `shared/src/workstation-api/pilot-diagnostics.ts`; `noticeReceipt` stays in the host's `pilot-notice.ts`. No question: the map's path is kept.
8. **The control's copy and the move**: the host copies `cli/orchestrator.ts`, `cli/lib/orchestrator/*` and `cli/lib/tickets/*` flat into `/opt/forge/lib/<folder>/` (`project-provision.ts:743-757`). After the move, the control's files import `../../../shared/src/…`, which that flat layout cannot resolve, so the move would break converge unless the move pull request also rewrites the copy. Step 3b makes the copy follow the repository's layout before the move (§7.2 says it will), so the move only changes its path literals (decision 11). The clean-up of any past layout already exists: `installOrchestrator` runs `rm -rf /opt/forge` before every install whose manifest changed (`project-provision.ts:783`), and nothing else lives there (`studio.json` and `.manifest` are rewritten each time).
9. **The relay's launcher**: rule 8 makes `forge-relay` a link to the one launcher, "which keeps today's two checks". Today `cli/forge-relay` checks Node only, and the relay's release has no `node_modules` (`ansible/roles/forge_relay/tasks/release.yml`): a zod check would stop the relay. Proposal: `forge-relay` joins the launcher in step 5, when the dependency check reads the program's own `package.json` (the contributor declares none) (decision 12).
10. **The relay command on a host without `contributor/`**: the host program imports the relay command from `contributor/` (§7.4) and a host receives no `contributor/` (§7.2). A static import makes `forge-host` fail to start on every host. Proposal: the import becomes `await import(…)` inside `case "relay"`, and on a host without it `forge-host relay` says "forge relay runs on the contributor's dev VM" (exit 1) instead of today's relay error (decision 13).
11. **`list`, `stop`, `delete`**: the design puts them under `host/src/commands/runtime/` (§7.3); the map draws them under `internal/` and notes "resolve.ts (to file under runtime/)" (decision 1).
12. **Repository path literals**: §10 says the move changes "`git mv` and import paths only". The code also names repository paths as data, and the move must change them or the program breaks: `repoRoot()`'s depth (`paths.ts:25`), `container/…` (`agent-files.ts:58,73,91,188`, `api/access.ts:37`, `project-provision.ts:265`), `teams/reference` and its prompts (`reference-kit.ts:48`, `project-provision.ts:69,73`), `herdr/…` (`laptop/console.ts:49`, `commands/preview.ts:135`, `commands/install.ts:770`), `ansible/…` and `infra/` (`commands/install.ts:481,644,648`, `commands/image.ts:126`, `commands/update.ts:24-34`, `laptop/host-steps.ts:284`), `new URL("../pilot-transcript.ts", import.meta.url)` (`pilot.ts:175`, `rpc/pilot.ts:217`), the console engine's `../../../cli/forge` (`engine.ts:61`, unchanged since `cli/forge` stays), the root `package.json` scripts, `tsconfig.json`, `.github/workflows/ci.yml`, `.claude/settings.json`, the Ansible roles (`forge_users_repo_root`, `forge_users_cli_entrypoint`, the watchdog's path, `forge_relay_repo_root`), and the shell tests' `$(dirname "$0")/..`. Proposal: the move pull request changes import specifiers and these path literals, listed exhaustively in Task 4.2, nothing else; a script proves it (Task 4.4) (decision 15).
13. **The prompts split in two folders**: `teams/reference/prompts/control.md` goes to `containers/control/pilot-prompt.md`, `executor.md` to `containers/executor/executor-prompt.md`, while `roles.json`, `agents/`, `skills/` go to `containers/common/`. `project-provision.ts:69,73` builds both prompt paths from one `referenceDir()`. Two path literals change in the move (`controlPrompt`, `executorPrompt` each name their own file); no logic change. No question.
14. **Test helpers**: `tests/lib/fake-context.ts` (used by about 120 tests of every project) imports `tests/lib/fake-incus.ts` (the host's Incus). They cannot follow one project. Proposal: `tests/lib/` stays at the root as the test kit of every project; the import rule holds for `src/` (decision 2).
15. **Helpers of a multi-command file with no home in the map**: after cutting `commands/team.ts`, `gestures.ts` and `briefs.ts`, some helpers serve several sub-commands. Proposals in Task 2a/2b tables; the three without a map file are decision 10.
16. **`forge update` and the units outside its tag**: `DEPLOYED` (`update.ts:23-27`) covers neither `ansible/roles/forge_users/defaults/main.yml` nor `ansible/roles/forge_memory_watchdog/`, and the tag `forge-deploy` does not run the watchdog's role (`ansible/tests/unit/site_structure.yml:64-91` pins that it selects `forge_users` tasks only). 3a and the move change both. See Tasks 3a.8 and 4.5.

---

## Step 1 — cut in place: two-sided files, wrong-way imports, the vocabulary (two pull requests)

Files stay where they are; a cut puts each half in a file of its own, at an in-place path chosen so that step 4 is one `git mv` per file. Where a half lands in a new in-place file, the table below names it and its future path.

**In-place files created in step 1:**

| In-place file (new) | Future path (map) | Holds |
|---|---|---|
| `cli/lib/orchestrator/missions.ts` | `shared/src/container-api/missions.ts` | the mission types of `orchestrator/host.ts`, `INSTRUCTION_MAX` |
| `cli/lib/briefs-archive.ts` | `shared/src/workstation-api/briefs-archive.ts` | the archive both ways, the set's bounds and names |
| `cli/lib/laptop/paths.ts` | `workstation/src/services/install/paths.ts` | the workstation's paths |
| `cli/lib/laptop/pilot-deadline.ts` | `workstation/src/services/host/pilot-deadline.ts` | `remotePilotEnv` |
| `cli/lib/laptop/help.ts` | `workstation/src/ui/help.ts` | the workstation's help |
| `cli/lib/laptop/completion.ts` | `workstation/src/commands/completion.ts` | the workstation's copy of today's `forge completion`, unchanged (decision 5) |
| `cli/lib/orchestrator/reserved-channel.ts` | `shared/src/container-api/reserved-channel.ts` | `HUMAN_SOCKET` (decision 7) |
| `cli/lib/commands/pilot-host.ts` | `host/src/commands/pilot.ts` | `cmdPilot` (the host's `forge pilot`) |

In-place files that keep their path and become one side: `cli/lib/paths.ts` (host, `host/src/services/config/paths.ts`), `cli/lib/pilot-deadline.ts` (host, `host/src/services/sessions/pilot-deadline.ts`), `cli/lib/help.ts` (host, `host/src/services/help.ts`), `cli/lib/briefs-transfer.ts` (host, `host/src/services/briefs/receive.ts`), `cli/lib/commands/agents.ts` (workstation), `cli/lib/commands/pilot.ts` (workstation, `workstation/src/commands/pilot/open.ts` + `send.ts` in step 2a), `cli/lib/commands/completion.ts` (host), `cli/lib/orchestrator/host.ts` (control, `containers/control/src/orchestrator/host-client.ts`). `cli/lib/orchestrator/studio-credential.ts` disappears (decision 6). `cli/forge.ts` and `cli/lib/side.ts` stay two-sided until step 3: they are the only entries of the import rule's pending list after PR 1b.

### PR 1a — `agent/sub-projects-1a`: the import rule, the control's side, the ticket vocabulary

#### Task 1a.1: the import rule over a table

**Files:**
- Create: `tests/import-rule.test.ts`
- Delete: `tests/orchestrator-imports.test.ts` (its rule becomes rule (d) below; the design names the new test its successor)

**The table.** `const FUTURE: Record<string, string>` maps every current `.ts` file under `cli/`, `herdr/console/` (`.d.ts` excluded) and `ansible/roles/forge_memory_watchdog/files/` to its path in the map. It is the table of "Annex A" at the end of this plan, written as data. A file being cut maps to the path of the half it keeps. `cli/lib/side.ts` maps to `null` (it disappears in step 3). The project of a path is its first segment, or its first two for `containers/…`.

**The rules, one `test()` each:**

- (a) every `.ts` file of those folders is in the table, and every key of the table exists: a new file must be given its future path.
- (b) for each relative import (static, `import type`, `export … from`, `import()`): the target's project is the importer's, or `shared`. One exception: `cli/forge.ts` → `cli/lib/commands/relay.ts` (§7.4), checked by name.
- (c) a file whose future path is under `shared/` imports only `node:*` and other `shared` files; `zod` is imported only by files whose future path is under `shared/src/workstation-api/`, and by no file of another project.
- (d) the files the host copies into the control (today `cli/orchestrator.ts`, `cli/lib/orchestrator/**`, `cli/lib/tickets/**`) import only `node:*` and those same files: the rule of `orchestrator-imports.test.ts`, kept until step 3b changes the copy, where it becomes "only the copied set".
- (e) `PENDING: [importer, target][]`: the crossings not yet cut, allowed while listed. The test fails if a listed crossing is no longer in the code, so the list only shrinks. In PR 1a it holds the crossings PR 1b removes (generated by the test's own walk, then frozen); after PR 1b, only those of `cli/forge.ts`, `cli/lib/side.ts` and `cli/lib/help.ts` → `side.ts` (deviation 2); after step 3, it is gone.

The specifier regex is the one of `orchestrator-imports.test.ts` (it already reads `import type`, `export … from` and `import()`).

- [ ] **Step 1:** write the test with the table and `PENDING` empty; run `node --test tests/import-rule.test.ts`: it fails and lists 156 crossings (110 outside `cli/forge.ts`), those of "Annex B".
- [ ] **Step 2:** put into `PENDING` every crossing that PR 1b removes, and those of `cli/forge.ts`/`side.ts`; leave out those Tasks 1a.2 to 1a.5 remove: the test still fails on exactly those.
- [ ] **Step 3:** delete `tests/orchestrator-imports.test.ts`. Commit after Task 1a.5 makes the test pass.

#### Task 1a.2: `orchestrator/host.ts` — the contract out, the client stays

**Files:** create `cli/lib/orchestrator/missions.ts`, `cli/lib/orchestrator/reserved-channel.ts`; modify `cli/lib/orchestrator/host.ts`, `cli/lib/api/protocol.ts`, `cli/lib/orchestrator/human-client.ts`, and the importers below.

- To `missions.ts` (shared, the contract between a container and the host), unchanged: `MissionKind`, `MissionSpec`, `MissionFiles`, `HeldMission`, `SessionState`, `ExecutorStatus`, `QaDefect`, `QaReport`, `DoneEvent`, `AskEvent`, `HostEvent`, `StackBranch`, `StackState` (today `host.ts:43-101`, with the `BriefLink` import they need from `./links.ts`); `INSTRUCTION_MAX` (from `api/protocol.ts:11`, which re-imports it).
- To `reserved-channel.ts` (shared, decision 7: the reserved channel is not a mission): `HUMAN_SOCKET` (from `human-client.ts:10`, which re-imports it). It lives under `cli/lib/orchestrator/` so that the control's copy still holds it.
- Stays in `host.ts` (control): `KINDS`, `HostApi`, `BriefSynced`, `Refreshed`, `HostError`, `HostTimeout`, every `parse*`, `call`, `socketHost`; it imports the types from `./missions.ts`.
- Importers switched to `missions.ts`: `api/journal.ts`, `api/missions.ts`, `commands/team.ts` (`HeldMission`), `rpc/reads.ts`, `orchestrator/verdicts.ts` (`QaReport`), `orchestrator/instruction.ts`, `orchestrator/rule.ts`, `orchestrator/tick.ts` (its types; `HostError`, `HostTimeout`, `HostApi` stay from `host.ts`), `commands/team-laptop.ts` (`INSTRUCTION_MAX`); `project-provision.ts` reads `HUMAN_SOCKET` from `reserved-channel.ts`.
- Tests: `tests/orchestrator-host.test.ts`, `orchestrator-tick.test.ts`, `api-missions.test.ts`, `orchestrator-channel.test.ts` — import paths only.

#### Task 1a.3: the Studio credential

**Files:** modify `cli/lib/orchestrator/studio-http.ts`; delete `cli/lib/orchestrator/studio-credential.ts`; modify `studio.ts`, `studio-briefs.ts`, `studio-publish.ts`, `project-provision.ts`, `studio-write.ts`.

`readStudioCredential(path: string): string` moves whole into `studio-http.ts` (decision 6). Its test cases follow (import path).

#### Task 1a.4: the ticket vocabulary

**Files:** modify `cli/lib/tickets/model.ts`, `cli/lib/orchestrator/rule.ts`, `cli/lib/rpc/reads.ts`, `cli/lib/project-config.ts`, `cli/lib/project.ts`, and importers of `ProjectMember`.

- `stackOf` and the private `live` it uses move from `rule.ts` to `tickets/model.ts` (a ticket's stack is the ticket's vocabulary); `rule.ts` imports both; `rpc/reads.ts` imports `stackOf` from `tickets/model.ts`.
- The eight files of §5 (`orchestrator/model`… i.e. `tickets/model.ts`, `orchestrator/verdicts.ts`, `waiting.ts`, `preparation.ts`, `merged.ts`, `links.ts`, `base-messages.ts`, `tickets/studio-source.ts`) do not change: the table gives them their `shared/src/ticket/` path. Rule (c) checks they import only `shared` (today true once `verdicts.ts` reads `missions.ts`, Task 1a.2).
- `ProjectMember` (type, `project.ts:22`) moves to `project-config.ts` (shared): `ProjectMemberStatus` needs it in PR 1b. `project.ts` re-imports it.

#### Task 1a.5: the Pilot's conversation id and text

**Files:** modify `cli/lib/pilot-conversation.ts` and the importers below; test in `tests/pilot-messages.test.ts`.

- `pilot-transcript.ts` stays self-contained (§5): it keeps its `isConversationId` and `isConversationText`.
- `pilot-conversation.ts` (shared) gains copies of both, character for character, with a comment naming the twin.
- Importers switched to `pilot-conversation.ts`: `pilot-reading.ts`, `pilot-deadline.ts`, `pilot.ts`, `rpc/pilot.ts`, `commands/pilot.ts`, `herdr/console/engine/forge.ts`.
- New test (allowed: it pins the copy): `the shared copies of isConversationId and isConversationText agree with pilot-transcript's` — the same 12 samples (a UUID, an OpenCode `ses_…`, an empty string, a 35-char string, a text with `<Tag>`, one with `</b>`, one with `a < b`, …) give the same answers from both modules.

- [ ] **Run** `pnpm test`, `pnpm run check`; `node --test tests/import-rule.test.ts` passes with `PENDING` as frozen in Task 1a.1 step 2.
- [ ] **Commit** per task: `refactor: le contrat des missions hors du client de l'orchestrateur`, `refactor: le jeton du Studio lu au même endroit des deux côtés`, `refactor: la pile d'un ticket dans son vocabulaire`, `refactor: l'identifiant d'une conversation du Pilote partagé, le transcript garde sa copie`, then `test: la règle des imports, sur la table des chemins futurs`.
- [ ] **Integration** on my VM: `FORGE_INTEGRATION=1 pnpm run test:integration` (the control runs the copied files; `missions.ts` is now among them).

**Recette 1a (the maintainer):** nothing beyond CI; a converge on a real host is optional (the control receives two more files, `missions.ts` and `reserved-channel.ts`).

### PR 1b — `agent/sub-projects-1b`: the two-sided files

#### Task 1b.1: `paths.ts`

**Files:** create `cli/lib/laptop/paths.ts`; modify `cli/lib/paths.ts`, `cli/lib/relay/paths.ts`, `cli/lib/relay/client.ts`, and importers.

- Workstation half (`laptop/paths.ts`): `forgeHome`, `forgeCommand`, `repoRoot` (its own depth: `cli/lib/laptop/` is three levels down), `herdrAppDir`, `herdrAppModsDir`, `configPath`, `laptopStateDir`, `laptopDataDir`, `sshDir`, `limaHome`, `mirrorsDir` (read by `forge destroy` to tell a host on the same machine), and the private `configDir`, `dataDir`.
- Host half (`paths.ts`): `forgeHome`, `forgeCommand`, `repoRoot`, `workspacesDir`, `memoriesDir`, `configPath`, `allowlistPath`, `herdrConfigPath`, `orchestratorDataDir`, `apiDataDir`, `apiRuntimeDir`, `mirrorsDir`, `mirrorPath`, and the private `configDir`, `dataDir`.
- The formulas that both halves hold (`forgeHome`, `configDir`, `dataDir`, `configPath`, `mirrorsDir`, `forgeCommand`, `repoRoot`) are copied, not shared: each program owns its paths, and the map has no shared paths file. Same environment variables, same defaults.
- A new test (allowed: it pins the copy, like Task 1a.5's): `the workstation's and the host's path formulas agree` — for `forgeHome`, `configDir` (compared through `configPath()` on both sides) and `dataDir` (the workstation's `laptopDataDir()` against the parent of the host's `apiDataDir()`), both halves give the same path under three environments: none of the variables set; `FORGE_HOME`, `XDG_CONFIG_HOME` and `XDG_DATA_HOME` set; the two `XDG_*` set but empty. In `tests/paths.test.ts`, which imports both halves for this one test (it stays a host test; the workstation half is imported read-only).
- Contributor: `relay/client.ts:17` reads `join(dirname(configPath()), "relay.json")`; `relay/paths.ts` gains `relayClientConfigPath()` with the same formula, so `contributor` imports neither half.
- Importers by side: workstation — `commands/briefs.ts`, `cloud.ts`, `destroy.ts`, `install.ts`, `preview.ts`, `update.ts`, `laptop/console.ts`, `herdr-bar.ts`, `lima.ts`, `machines.ts`, `ssh-config.ts`, `state.ts`; host — every other importer of "Annex B".
- Tests: `paths.test.ts` keeps testing the host half; `laptop-state.test.ts`, `hc.test.ts`, `team-laptop.test.ts` import the workstation half; `stop-delete`, `upload-pack`, `protocol`, `team-command`, `contract/hostile-git`, `integration/incus`, `integration/lib` the host half. Import paths only.

#### Task 1b.2: `pilot-deadline.ts`

**Files:** create `cli/lib/laptop/pilot-deadline.ts`, `cli/lib/pilot-checks.ts`; modify `cli/lib/pilot-deadline.ts`.

- To `pilot-checks.ts` (shared, the Pilot's contract across SSH; deviation 1 of 2026-12-09, below): `PILOT_CLOCK_FAILURE`, `PILOT_CLOCK` (today's `CLOCK` argv), `readHostClock(result: ExecResult): { boot: string; ms: number } | null` (today's `hostClock` without its `throw`: `null` where it threw), `pilotDeadlineFromEnv(): number | undefined` (today's `engineDeadline`). `ExecResult` comes from `context.ts` (shared).
- Workstation half: `remotePilotEnv` and `monotonicMs`; it throws `new HostUnreachable(PILOT_CLOCK_FAILURE)` on `null`, as today.
- Host half: `hostUptimeMs`, `hostPilotDeadline`, `PROBE_MS`, `monotonicMs`; on `null` it throws `new PilotClockUnreadable(PILOT_CLOCK_FAILURE)`, a `ForgeError` subclass declared in `pilot-checks.ts` (shared, so both runners can read it). Today the host threw `HostUnreachable` (a workstation class), which made `forge pilot` exit 2 on the host: `runWithDiagnostic` treats `PilotClockUnreadable` as it treats `HostUnreachable` (exit 2, code `unreachable` with `--json`) — one added `instanceof` in `diagnostic.ts`, no change of behaviour; `forge-host.ts`'s runner does the same in step 3. The tests of `pilot.test.ts` that pin the workstation's exit 2 on a bad clock (`:718`, `:747`) keep passing; no test pins the host's exit 2 today: a new one does, written and seen green before the cut, then kept green (`forge pilot T-3 --bounded-pilot` with `FORGE_SIDE=host`, a boot id set and a fake `cat` that fails → exit 2, `Error: pilot_host_unreachable: …`).

#### Task 1b.3: `commands/pilot.ts`

**Files:** create `cli/lib/commands/pilot-host.ts`; modify `cli/lib/commands/pilot.ts`, `cli/lib/pilot.ts`, `cli/lib/rpc/pilot.ts`, `cli/lib/pilot-checks.ts`, `cli/lib/pilot-diagnostics.ts`, `cli/lib/briefs-archive.ts` (created in 1b.4; do 1b.4 first if preferred), `cli/forge.ts`, `cli/lib/commands/init.ts`.

- To `pilot-checks.ts` (shared, deviation 1): `PilotRefusal` (from `pilot.ts:28`; it extends `ForgeError` from `context.ts`), `checkPilotMessage` (from `rpc/pilot.ts:36`, reading `isConversationText` from `pilot-conversation.ts` and `printableText` from `printable.ts`), one copy only. To `pilot-diagnostics.ts` (shared, no import): `PILOT_RUNNING` (from `commands/pilot.ts:23`: the host's exit code the workstation reads).
- To `briefs-archive.ts` (shared): `isBriefName` (from `rpc/pilot.ts:29`).
- Workstation (`commands/pilot.ts`): `USAGE`, `PilotOptions`, `freshArgs`, `briefArg`, `ticketArg`, `pilotStartupCommand`, `cmdPilotLaptop`, `cmdPilotSend`, `sendOutcome`.
- Host (`commands/pilot-host.ts`): `cmdPilot`, with its own copies of `USAGE`, `PilotOptions`, `briefArg`, `ticketArg` (eight lines; each program checks its own argv, as today both did through one file).
- `cli/forge.ts` imports `cmdPilot` from `pilot-host.ts`; `init.ts` keeps `PILOT_RUNNING` (now from `pilot-diagnostics.ts`) and `pilotStartupCommand`.
- Tests: `pilot.test.ts` and `init.test.ts` (dynamic imports of `commands/pilot.ts`: those of `cmdPilot` point at `pilot-host.ts`). Import paths only.

#### Task 1b.4: the brief set — `briefs-transfer.ts`, `briefs.ts`, `pilot-notice.ts`

**Files:** create `cli/lib/briefs-archive.ts`; modify `cli/lib/briefs-transfer.ts`, `cli/lib/briefs.ts`, `cli/lib/pilot-notice.ts`, `cli/lib/pilot-diagnostics.ts`, `cli/lib/commands/briefs.ts`, `commands/comments.ts`, `commands/team.ts`, `commands/project.ts`, `laptop/state.ts`, `herdr/console/engine/forge.ts`, `rpc/pilot.ts`, `rpc/reads.ts`, `api/missions.ts`, `briefs-changes.ts`.

- To `briefs-archive.ts` (shared, decision 8): from `briefs-transfer.ts` — `BLOCK`, `MIB`, `META_MAX`, `refuse`, `Entry`, `text`, `octal`, `checksumOk`, `paxPath`, `readAt`, `entries`, `unpack`, `walkCheck`, `header`, `paxRecord`, `pad`, `writeArchive`, the types `SetDiff`, `SentFile`, and a new export `unpackArchive(archive: string, dest: string): void` = `openSync`, `entries`, `mkdirSync(dest, 0o755)`, `unpack`, `walkCheck`, `closeSync` (the four lines `receiveSet` runs today, lifted out); from `briefs.ts` — `BRIEF_BOUNDS`, `hashFile`, `listSet`; and `isBriefName` (Task 1b.3).
- Host (`briefs-transfer.ts`): `LEFTOVER_MS`, `dropLeftovers`, `diff`, `restoreAside`, `receiveSet` (calls `unpackArchive` where it ran those lines), `sendSet`, `confirmSent`, `listSets`, `Received`.
- `forge briefs pull` (`commands/briefs.ts:177-188`): `receiveSet(store, set, archive)` into a fresh scratch store becomes `unpackArchive(archive, join(store, set))` after the same `isSetName` check `receiveSet` made. In a fresh store, `receiveSet` did nothing else (no leftovers, nothing set aside, no Pilot marks, no `recordChange` since the set did not exist): same checks, same messages. `tests/briefs-command.test.ts`'s pull cases pin it: run green before the cut and after it, unchanged (decision 8); the PR shows both runs.
- `isSetName`, `isBriefPath` are defined in `orchestrator/links.ts` (shared) and re-exported by `briefs.ts`: the workstation's and the console's importers (`commands/briefs.ts`, `commands/project.ts`, `laptop/state.ts`, `engine/forge.ts`) import them from `links.ts`. The re-export stays for the host's importers.
- `pilot-notice.ts`: `PEER_COMMENT_BATCH`, `PilotDelivery`, `noticeProblem` (and its private `Receipt` type) to `pilot-diagnostics.ts`; `noticeReceipt` stays (host). Importers: `commands/briefs.ts`, `comments.ts` (workstation), `commands/team.ts`, `pilot.ts` (host).
- Tests: `briefs-transfer.test.ts`, `briefs-changes.test.ts`, `briefs.test.ts`, `briefs-command.test.ts`, `team-command.test.ts` — import paths only.

#### Task 1b.5: `commands/agents.ts` and the agents' vocabulary

**Files:** modify `cli/lib/commands/agents.ts`, `cli/lib/agent-settings.ts`, `cli/lib/agent.ts`, `cli/lib/protocol/results.ts`, `cli/lib/rpc/agents.ts`.

- To `agent.ts` (shared, "the three agent tools"): from `agent-settings.ts` — `ROLES`, `Role`, `TICKET_ROLES`, `TicketRole`, `EFFORTS`, `Effort`, `EFFORTS_OF`, `AgentProfile`, `AgentSettings`, `MODEL`, `OPENCODE_MODEL`, `modelFits`, `Target`, `parseTarget`, `describeProfile`; and the host's token file names `CLAUDE_TOKEN_FILE`, `CODEX_AUTH_FILE`, `OPENCODE_AUTH_FILE` (from `laptop/host-steps.ts:59,106` and its OpenCode twin; `commands/provision.ts` reads them on the host).
- To `protocol/results.ts` (shared): the type `AgentsRead` (the `agents.read` answer the workstation prints).
- Host (`agent-settings.ts`, future `host/src/services/project/agents.ts` "← agent-settings.ts + commands/agents.ts"): what stays of it (`DEFAULT_PROFILE`, `defaultSettings`, `agentSettingsPath`, `parseProfile`, `parseSettings`, `AgentSettingsUnreadable`, `readAgentSettings`, `writeAgentSettings`, `resolveProfile`, `roleOfMission`, `applyChange`, `isDefaultProfile`, `profileArgs`) plus, from `commands/agents.ts`: `CLAUDE_MODELS`, `codexModels`, `opencodeModels`, `parseOpencodeModels`, `agentsRead`, `agentsChange`.
- Workstation (`commands/agents.ts`): `AgentsOptions`, `cmdAgents`, `printSettings`, `printModels`.
- `rpc/agents.ts` imports `agentsRead`, `agentsChange` from `agent-settings.ts` (the wrong-way import of §5 goes).
- Tests: `agents-command.test.ts` (`parseOpencodeModels` from `agent-settings.ts`), `agent-settings.test.ts`, `api-missions.test.ts`, `laptop-host-steps.test.ts` — import paths only.

#### Task 1b.6: the rest of §5

**Files:** modify `cli/lib/commands/team.ts`, `cli/lib/protocol/results.ts`, `cli/lib/project.ts`, `cli/lib/project-config.ts`, `cli/lib/project-provision.ts`, `cli/lib/rpc/pilot.ts`, `cli/lib/rpc/reads.ts`, `cli/lib/commands/team-laptop.ts`, `cli/lib/commands/project.ts`, `herdr/console/engine/forge.ts`.

- To `protocol/results.ts` (shared, "the result types of `commands/team.ts`"): `ProjectMemberStatus`, `StatusTicketLine` (the `team status` one, today `TicketLine` in `commands/team.ts:90`: renamed on arrival, so that two exported types are not both named `TicketLine`; `laptop/reading.ts`'s keeps its name), `ProjectStatus`, and `OrchestratorState` (from `project-provision.ts:798`). Importers: `commands/team.ts`, `team-laptop.ts`, `rpc/reads.ts`, `engine/forge.ts`, `project-provision.ts`.
- `refreshOriginMirror` (`commands/team.ts:527`) moves to `project.ts` (host, "the names: the control, the executors, the mirrors"; it already imports `mirror.ts` and `repo-base.ts`). `rpc/pilot.ts` imports it from there: the `rpc/pilot.ts` ↔ `commands/team.ts` cycle and `rpc/reads.ts` → `commands/team.ts` go.
- `cloneDir` (`project-provision.ts:43`) moves to `project-config.ts` (shared). Importers: `project-provision.ts`, `rpc/pilot.ts`, `api/missions.ts`, `commands/project.ts`.

#### Task 1b.7: `help.ts`, `completion.ts`, `diagnostic.ts` (decisions 3, 4, 5)

Moved to step 3 (deviation 2 of 2026-12-09, below): `diagnostic.ts` and `completion.ts` in PR 3a-0, `help.ts` with Task 3a.1. The text below stays as the task's content.

**Files:** create `cli/lib/laptop/help.ts`, `cli/lib/laptop/completion.ts`; modify `cli/lib/help.ts`, `cli/lib/commands/completion.ts`, `cli/lib/diagnostic.ts`, `cli/lib/protocol/envelope.ts`, `cli/forge.ts`.

As decided:

- `help.ts`: workstation half — `LAPTOP` and the workstation's part of `INTERNAL` (`hc-via`, `call`, the screen's gestures, `ticket <id> revision`, `pilot send`, `pilot messages`); host half — `HOST` and the host's part of `INTERNAL` (`api serve`, `notify`, `upload-pack`, `hc-exec`, `image commit`, `completion repos`, `team …`, `relay …`). Until step 3, `cli/forge.ts`'s `help` case assembles `internal` from both halves, so `forge help internal` prints today's text on both sides. Step 3 applies decision 4 (Task 3a.1).
- `completion.ts`: today's file stays the host's; `cli/lib/laptop/completion.ts` is a copy of it with the workstation's `FORGE_BIN` (`cli/forge`), its script and `repos` unchanged, until the small-CLI work (decision 5). Until step 3, `cli/forge.ts` calls the side's own.
- `diagnostic.ts`: `UsageError`, `FailureCode`, the line's format and `readDiagnostic`, `isDiagnostic` to `envelope.ts` (decision 3); `VersionMismatch`, `runWithDiagnostic`, `failureOf`, `protocolFailure` stay (workstation). Step 3 gives `forge-host.ts` its own runner.

- [ ] **Run** `pnpm test`, `pnpm run check`; `import-rule.test.ts` passes with `PENDING` reduced to the crossings of `cli/forge.ts` and `cli/lib/side.ts`.
- [ ] **Integration** on my VM: `FORGE_INTEGRATION=1 pnpm run test:integration`; `forge briefs push`/`pull` against the Lima test host (the archive code moved).
- [ ] **Commit** per task: `refactor: les chemins de chaque côté`, `refactor: l'échéance du Pilote, ce que lit chaque côté`, `refactor: forge pilot coupé en deux, le geste de l'hôte à part`, `refactor: l'archive des briefs partagée, la réception reste à l'hôte`, `refactor: forge agents, l'affichage d'un côté, la lecture de l'autre`, `refactor: les types de team status et les petits partages de §5`, `refactor: l'aide, la complétion et la ligne de diagnostic de chaque côté`.

**Recette 1b:** `forge briefs push` and `pull` on a real macOS workstation (my VM is Linux, the archive is written by the workstation); `forge agents` and `forge agents models` against a host with Codex and OpenCode logins (I have none to test `codexModels`/`opencodeModels` with).

---

## Step 2 — cut in place: one file per sub-command (two pull requests)

In-place folders mirror the future ones so that step 4 is one `git mv` per file. Folders whose future name collides with the other program's (`team/`) get a project suffix in place. Each new file is added to `FUTURE` of `import-rule.test.ts`, and the cut file's line is removed. Each sub-command's function keeps its name and signature; `cli/forge.ts` imports each one from its file. A helper used by one sub-command goes with it; one used by several goes where the tables say.

**The `index.ts` rule (the maintainer, 2026-12-09, deviation 4):** a group of commands that has a folder in the map has an `index.ts`, which holds the switch over its sub-commands and the checks shared by several of them, nothing else; each sub-command stays in its own file. Top-level commands that are not sub-commands of a group (`tell`, `approve`, the other gestures) have none.

### PR 2a — `agent/sub-projects-2a`: the workstation's commands

| Created (in place) | Future path | From | Holds |
|---|---|---|---|
| `cli/lib/commands/ticket/workflow/new.ts` | `workstation/src/commands/ticket/workflow/new.ts` | `gestures.ts` | `ticket new`, `titleOf` |
| `…/ticket/workflow/prepare.ts` | `…/workflow/prepare.ts` | `gestures.ts` | `prepare` |
| `…/ticket/workflow/note.ts` | `…/workflow/note.ts` | `gestures.ts` | `ticket note` |
| `…/ticket/workflow/tell.ts` | `…/workflow/tell.ts` | `gestures.ts` | `tell` |
| `…/ticket/workflow/spec-request.ts` | `…/workflow/spec-request.ts` | `gestures.ts` | `spec request` |
| `…/ticket/workflow/request-change.ts` | `…/workflow/request-change.ts` | `gestures.ts` | `request-change` |
| `…/ticket/workflow/approve.ts` | `…/workflow/approve.ts` | `gestures.ts` | `approve` |
| `cli/lib/commands/ticket/list.ts` | `workstation/src/commands/ticket/list.ts` | `tickets.ts` | `cmdTickets` |
| `cli/lib/commands/ticket/show.ts` | `workstation/src/commands/ticket/show.ts` | `tickets.ts` | `cmdTicket` (with `revision`) |
| `cli/lib/commands/briefs/index.ts` | `workstation/src/commands/briefs/index.ts` | `briefs.ts` | `cmdBriefs` (the `index.ts` rule) |
| `cli/lib/commands/briefs/push.ts` | `workstation/src/commands/briefs/push.ts` | `briefs.ts` | `push` |
| `cli/lib/commands/briefs/pull.ts` | `…/briefs/pull.ts` | `briefs.ts` | `pull` |
| `cli/lib/commands/briefs/show.ts` | `…/briefs/show.ts` | `briefs.ts` | `show` |
| `cli/lib/commands/briefs/list.ts` | `…/briefs/list.ts` (decision 9) | `briefs.ts` | `listCommand` |
| `cli/lib/commands/team-laptop/index.ts` | `workstation/src/commands/team/index.ts` | `team-laptop.ts` | `cmdTeamLaptop` (the `index.ts` rule) |
| `cli/lib/commands/team-laptop/up.ts` | `workstation/src/commands/team/up.ts` | `team-laptop.ts` | `up`, `presentContainers`, `parseMembers`, `hasProject`, `teamReady` |
| `…/team-laptop/status.ts` | `…/team/status.ts` | `team-laptop.ts` | `status` |
| `…/team-laptop/assign.ts` | `…/team/assign.ts` | `team-laptop.ts` | `assign`, its `readStdin` (the instruction, `INSTRUCTION_MAX`) |
| `…/team-laptop/release.ts` | `…/team/release.ts` | `team-laptop.ts` | `release` |
| `…/team-laptop/sync.ts` | `…/team/sync.ts` | `team-laptop.ts` | `team sync` |
| `…/team-laptop/summary.ts` | `…/team/summary.ts` | `team-laptop.ts` | `summary`, `Summary` |
| `cli/lib/commands/pilot/send.ts` | `workstation/src/commands/pilot/send.ts` | `commands/pilot.ts` | `cmdPilotSend`, `sendOutcome` |

The other workstation commands are already one per file; the table of step 4 renames them (`commands/answer.ts` → `ticket/workflow/answer.ts`, `cancel.ts`, `retry.ts`, `ticket-prs.ts` → `ticket/prs.ts`, `pilot-messages.ts` → `pilot/messages.ts`, `commands/pilot.ts` → `pilot/open.ts`, `connect.ts` → `project/connect-studio.ts`, …). `cmdGesture` disappears: its callers in `cli/forge.ts` already name the gesture. `cmdBriefs` and `cmdTeamLaptop` stay, each in its group's `index.ts` (deviation 4): they are not mere switches (the folder `forge project` set, the set's name, the option checks across sub-commands), and their tests and callers (`init`, `start`, `add`, `connect`) change their import paths only.

Shared helpers of these commands:

| Helper | Home | Why |
|---|---|---|
| `request`, `sendRequest`, `said` (`gestures.ts`) | `cli/lib/laptop/answered.ts` (`services/host/answered.ts`: "what a command does with an answer") | used by the seven workflow files, `answer`, `cancel`, `retry`, `agents` |
| `bodyOf`, `revisionOf`, `byOf`, `gestureOf`, `GestureOptions` | `cli/lib/commands/ticket/workflow/options.ts` (`workstation/src/commands/ticket/workflow/options.ts`, decision 10) | read the options of several workflow commands |
| `waitsFor`, `baseNote`, `stuckLines`, `guarded`, `ReadingOptions` (`tickets.ts`) | `cli/lib/laptop/reading.ts` (`services/host/reading.ts`) | `list` and `show` |
| `RECORD`, `recordPath`, `setName`, `readRecord`, `writeRecord`, `filesOf`, `checkBounds`, `BriefsOptions`, `USAGE` (`briefs.ts`) | `cli/lib/laptop/briefs-local.ts` (`workstation/src/services/briefs/local.ts`, decision 10) | `push`, `pull`, `show`, `list` |
| `relayed`, `TeamLaptopOptions` (`team-laptop.ts`) | `cli/lib/laptop/remote.ts` (`services/host/remote.ts`) | print a relayed host answer: `assign`, `release`, `status`, `sync` |

Tests: `tickets-command.test.ts`, `briefs-command.test.ts`, `team-laptop.test.ts`, `pilot.test.ts`, `update.test.ts`, `init.test.ts` — import paths only. `gestures.test.ts` calls `cmdGesture(ctx, "<kind>", …)` ten times: each call becomes the kind's own function (`cmdTell(ctx, …)`…), same arguments, same assertions — named in the pull request as the only test edit of the step.

- [ ] Per source file: the failing state is `import-rule.test.ts` (a new file not in the table) → add the table lines → `pnpm test`, `pnpm run check` green → commit `refactor: forge <sujet>, un fichier par sous-commande`.
- [ ] `forge --help`, `forge tickets --json`, `forge ticket new` against the Lima host on my VM: same output as before the PR (diff of the two outputs, attached to the PR).

**Recette 2a:** the console's screens (they spawn `forge` for gestures): one gesture of each kind from Herdr App on macOS.

### PR 2b — `agent/sub-projects-2b`: the host's commands

| Created (in place) | Future path | From |
|---|---|---|
| `cli/lib/commands/team/converge.ts` | `host/src/commands/team/converge.ts` | `team.ts`: `converge`, `pilotSession` |
| `…/team/status.ts` | `…/team/status.ts` | `status`, `orchestratorProblems`, `ticketsUnderWay`, `UNDER_WAY`, `PROBLEMS_MS` |
| `…/team/assign.ts`, `release.ts` | idem | `assignCommand`, `releaseCommand` |
| `…/team/sync.ts` | idem | `sync` |
| `…/team/for-repo.ts`, `task-base.ts` | idem | `forRepo`, `taskBase` |
| `…/team/ticket.ts` | idem | `ticketCommand`, `ReplySubtask`, `ReplyTicket` |
| `…/team/shipped.ts`, `merged.ts` | idem | the two `humanGesture` cases, `readPrs` (shipped) |
| `…/team/peer-comments.ts`, `pr-states.ts` | idem | `peerCommentsCommand`, `prStatesCommand` |
| `…/team/project-read.ts`, `project-write.ts`, `studio-write.ts`, `studio-sync.ts`, `repositories.ts`, `repo-check.ts` | idem | the matching branches of `cmdTeam` and functions |
| `…/team/upload-pack.ts` | idem | `uploadPack` |
| `…/team/briefs-receive.ts` | idem | `briefsReceive`, `stdinBytes`, `ARCHIVE_MAX` |
| `…/team/briefs-send.ts`, `briefs-sent.ts`, `briefs-list.ts`, `briefs-changed.ts` | idem | `briefsSend`, `briefsSent`, the `listSets` case, `briefsChangedCommand` |
| `cli/lib/commands/image-build.ts`, `image-commit.ts` | `host/src/commands/runtime/image-build.ts`, `image-commit.ts` | `image.ts` |
| `cli/lib/commands/egress-log.ts` | `host/src/commands/runtime/egress-log.ts` | `egress.ts`: `LogEntry`, `resultOf`, `parseSquidLine`, `cmdLog` |

`cmdTeam` (the dispatch over 24 verbs, its option checks and `USAGE`) goes to `cli/lib/commands/team/index.ts` → `host/src/commands/team/index.ts` (the `index.ts` rule, deviation 4), instead of staying in `team.ts` and melting into `forge-host.ts` in step 3. `cmdImage` and `egress` have no folder in the map (`image-build.ts`, `image-commit.ts`, `egress.ts`, `egress-log.ts` under `runtime/`), and their tests call the switch directly: `cmdImage` stays in `image-build.ts` with its usage check and hands `commit` to `image-commit.ts`; `cmdEgress` stays in `egress.ts` and hands `log` to `cmdLog` in `egress-log.ts` (deviation 6). `forge team`'s usage, read by `requireRepository` and `requireTicketId`, goes to `project.ts` as `TEAM_USAGE`, with `TeamOptions`.

Shared helpers:

| Helper | Home |
|---|---|
| `requireRepository` | `cli/lib/project.ts` (`services/project/project.ts`) |
| `missionLabel`, `printTable` | `cli/lib/project.ts` (`converge` and `status` print the members) |
| `safeRef` | `cli/lib/branch-records.ts` (`services/git/branch-records.ts`: a ref read from a record) |
| `tellChange` | `cli/lib/briefs-changes.ts` (`services/briefs/changes.ts`) |
| `humanClient`, `humanGesture`, `requireTicketId`, `TICKET_MS` | `cli/lib/rpc/control.ts` (`workstation-api/control.ts`: "reach the control from the host"), beside `humanCall` — not merged with it |
| `readStdin` (host) | `cli/lib/context.ts` (`shared/src/system/context.ts`, decision 10) |
| `buildCommit`, `BUILD_INSTANCE`, `SOURCE_IMAGE`, `ansibleArgv`, `ImageOptions` (`image.ts`) | `image-build.ts`; `buildCommit` read by `image-commit.ts` from there would be a command importing a command: `cli/lib/containers.ts` (`services/incus/containers.ts`, "the image stamp") |

`imageDecision` (`laptop/host-steps.ts:284`) names the files that build the image, `cli/lib/commands/image.ts` among them: 2b adds `image-build.ts` to that list, so the image's freshness keeps following the code that builds it; `image.ts` stays in it for the history. `cli/lib/containers.ts` is not in it (the maintainer, 2026-12-09): `buildCommit` reads the current commit and does not change the image's content, and `containers.ts` changes often, each change would rebuild agent-base for nothing.

Tests: `team-command.test.ts`, `image.test.ts`, `egress.test.ts`, `setup.test.ts` — import paths only.

- [ ] Same cycle as 2a; plus `FORGE_INTEGRATION=1 pnpm run test:integration` (converge, status, assign, briefs on the Lima host) and `ansible/tests/vm-test.sh --lima` (the image build).
- [ ] Test (`tests/laptop-host-steps.test.ts`): `imageDecision` reads the new list (a commit touching only `image-build.ts` after the image's → `build`), seen red first.
- [ ] Commit per source file: `refactor: forge team (hôte), un fichier par verbe`, `refactor: forge image build et commit`, `refactor: forge egress et egress log`.

**Recette 2b:** none beyond CI and my VM's integration run.

---

## Step 3 — `forge-host` (three pull requests)

### PR 3a-0 — `agent/sub-projects-3a-0`: the diagnostic line and the completion (Task 1b.7, deviation 2)

- `diagnostic.ts` as Task 1b.7 says (decision 3): `UsageError`, `FailureCode`, the line's format, `readDiagnostic`, `isDiagnostic` to `envelope.ts`; `VersionMismatch`, `runWithDiagnostic`, `failureOf`, `protocolFailure` stay. No output changes.
- `completion.ts` as Task 1b.7 says (decision 5): `cli/lib/laptop/completion.ts`, the workstation's copy; `cli/forge.ts` calls the side's own. No output changes.
- `help.ts` is not in it: its cut goes with Task 3a.1, where decision 4 changes the help outputs as `forge-host` appears. Cut earlier, `forge help internal` would be reassembled from interleaved pieces of both halves to stay identical until 3a.
- Verify: `pnpm test`, `pnpm run check`; `diagnostic.test.ts`, `completion` tests and `forge-help.test.ts` unchanged and green.


### PR 3a — `agent/forge-host`: the second program, the launcher, the callers

#### Task 3a.1: two entries

**Files:** create `cli/forge-host.ts`; modify `cli/forge.ts`; delete `cli/lib/side.ts`, `tests/side.test.ts`.

- `cli/forge-host.ts` (future `host/src/forge-host.ts`): argv → the host's commands: `setup`, `stop`, `delete`, `list`, `egress` (and `egress log`), `upload-pack`, `relay`, `team` (the host's 24 verbs), `api`, `rpc`, `notify`, `hc-exec`, `pilot` (the host's), `image build|commit`, `completion`, `help`. It keeps the option checks of `parseCommandLine` that concern these commands, word for word. Its runner: `Error: <message>` and exit 1 for a `ForgeError`, exit 2 for `PilotClockUnreadable`, the diagnostic line of `envelope.ts` with `--json` (decision 3).
- `cli/forge.ts`: the workstation's commands only, `runWithDiagnostic` as today.
- The "wrong machine" sentences of `side.ts` stay: `forge-host` keeps `LAPTOP_COMMANDS` and answers `forge <cmd> runs on your laptop, in the agent-forge checkout.`; `forge` keeps `HOST_COMMANDS` and `FROM_HERE`, and the generic pointer becomes `ssh <host> forge-host <cmd>` (§7.1). `tests/side.test.ts` goes with `side.ts`; its two cases that pin these sentences become one test per entry in `tests/forge-help.test.ts` (new tests, named in the PR).
- `help.ts` (Task 1b.7's cut, deviation 2): the workstation's half in `cli/lib/laptop/help.ts`, the host's stays. Help (decision 4): on the workstation, `forge help` prints the `LAPTOP` list, `forge help internal` the workstation's own internal commands, and `forge help host` one line, `The host's commands: ssh <host> forge-host help`; on the host, `forge-host help` prints `HOST`, `forge-host help internal` the host's own, and `forge-host help laptop` one line, `The computer's commands: forge help, in the agent-forge checkout`. The PR's description names this change (two help outputs that §7 does not list, decided on #313). `tests/forge-help.test.ts` pins the four.
- `FORGE_SIDE` disappears. Tests that set it run the right entry instead (path of the spawned file only): `pilot.test.ts:441,724`, `api-missions.test.ts`, `api-server.test.ts`, `diagnostic.test.ts`, `e2e.test.ts`, `forge-help.test.ts`, `integration/lib.ts`, `integration/project-lib.ts`, `integration/incus.test.ts`, `integration/project.test.ts`, `integration/rpc.test.ts`.
- `import-rule.test.ts`: `PENDING` empties and goes; `cli/forge-host.ts` maps to `host/src/forge-host.ts`, `cli/forge.ts` to `workstation/src/forge.ts`.

#### Task 3a.2: the launcher

**Files:** create `cli/launcher.sh`; replace `cli/forge` and create `cli/forge-host` as links to `launcher.sh`; `cli/forge-relay` unchanged until step 5 (decision 12); modify `tests/test-forge-shim.sh`.

The launcher (bash, `set -e`):
1. Node 24 or more, else `<name> requires Node 24+ (…)`, exit 1 — today's text with the program's name.
2. The program's name: from `${BASH_SOURCE[0]}`, follow links one at a time (`readlink`, not `-f`) until the next target is `launcher.sh`; the basename of that last link is the name. So `/usr/local/bin/forge → …/cli/forge-host → launcher.sh` runs `forge-host`, and `~/.local/bin/forge → …/cli/forge → launcher.sh` runs `forge`.
3. `node_modules/zod` under the repository root (the launcher's directory's parent), else today's message.
4. `export FORGE_INVOKED_AS="${BASH_SOURCE[0]}"`; `exec node "<dir of that last link>/<name>.ts" "$@"`. Step 4 changes `<name>.ts` to `src/<name>.ts` (a path literal).

`tests/test-forge-shim.sh` (structural, kept light): the two cases it has, plus one for the host chain (`forge` → `forge-host` → launcher runs `forge-host.ts`), one for the workstation chain through two links.

#### Task 3a.3: the callers (§7.1)

Each line: today's text → `forge-host`.

| Caller | File:line |
|---|---|
| the protocol client's command | `cli/lib/laptop/rpc-client.ts:22` (`RPC`) and the message of `:51-52` |
| the stack of a ticket | `cli/lib/laptop/ticket.ts:74` |
| the `uploadpack` line written in a clone | `cli/lib/laptop/clone.ts:85` (`forge team upload-pack` → `forge-host team upload-pack`; `ensureForgeRemote` already rewrites a differing value at each `forge fetch`) |
| `forge setup`, `image commit`, `image build` from install | `cli/lib/laptop/host-steps.ts:269,280,300` |
| the guide's host line | `cli/lib/laptop/host-line.ts:14` |
| Herdr App's transport | `cli/lib/commands/hc-via.ts:20` |
| fetch | `cli/lib/commands/fetch.ts:30,40,84,122` |
| init | `cli/lib/commands/init.ts:115,129` |
| comments | `cli/lib/commands/comments.ts:74,93` |
| team (workstation) | `cli/lib/commands/team-laptop.ts:62,68,70,74,128,176` (their files after 2a) |
| sync | `cli/lib/commands/sync.ts:151,175,190` |
| ship | `cli/lib/commands/ship.ts:142` |
| start | `cli/lib/commands/start.ts:55` |
| briefs | `cli/lib/commands/briefs.ts:144,182,218,232` (their files after 2a) |
| the Pilot's startup | `cli/lib/commands/pilot.ts:45` (`pilotStartupCommand`) |
| the host calling itself | `cli/lib/api/missions.ts:1217` (`FORGE_SIDE=host` dropped; `forgeCommand()` of the host) |
| the host's default command | `cli/lib/paths.ts:18` (`cli/forge` → `cli/forge-host`) |
| the completion's path | `cli/lib/commands/completion.ts:13` (`FORGE_BIN` → `cli/forge-host`); `complete -F _forge_completions forge forge-host` (decision 14) |
| the entry point and links | `ansible/roles/forge_users/defaults/main.yml:10` (`forge_users_cli_entrypoint: cli/forge-host`); `tasks/forge.yml:208-213`: `/usr/local/bin/forge-host` and `/usr/local/bin/forge` both link to `current/cli/forge-host` |
| the completion handler | `ansible/roles/forge_users/handlers/main.yml:4` (`/usr/local/bin/forge-host completion bash`) |
| the container API's unit | `ansible/roles/forge_users/templates/forge-api.service.j2:7` (`cli/forge-host api serve`) |
| the memory watchdog | `ansible/roles/forge_memory_watchdog/defaults/main.yml:29` (`cli/forge-host`), `files/memory-watchdog.ts:227` (fallback `"forge-host"`) |
| the verify tests | `ansible/tests/verify/forge_users.yml:63-84` (both links, `…/cli/forge-host$`) |
| the docs | the pages that show a command typed on the host (`docs/commands.md`, `docs/troubleshooting.md`, `docs/executors.md`, `docs/updating.md`, `ansible/README.md`): `forge-host <cmd>`, and one sentence that `forge` still works there |

Tests that pin these lines change their expected text only: `laptop-ticket`, `laptop-clone`, `laptop-host-steps`, `fetch`, `init`, `comments`, `team-laptop`, `sync-command`, `ship`, `start`, `briefs-command`, `pilot`, `api-missions`, `paths`, `completion`, `hc-transport`, `rpc-client`.

#### Task 3a.4: a host older than the workstation

`olderHost` (`cli/lib/laptop/remote.ts:31`) gains the case: `argv[0] === "forge-host"` and exit 127 → stderr `<host> runs an older forge, without forge-host: forge update --host <host>`; and its usage test accepts `Usage: forge(-host)? team`. `remoteAttach`, `remoteAttachForwarding` and `remoteExecFiles` do not pass through `olderHost` today: each gains the same 127 case (they cannot rewrite the shell's line, already on the terminal, so they add the sentence after it). `callHost` already maps 127 to `host-outdated` (`rpc-client.ts:51`).

- [ ] **Failing tests first** (`tests/laptop-remote.test.ts`): a fake `ssh` exiting 127 with `bash: line 1: forge-host: command not found` → `remoteExec` stderr is the update sentence; same for `remoteAttach` (the sentence printed after); `callHost` with the same fake → `host-outdated` (existing test, kept).
- [ ] Then the code; `pnpm test` green.

#### Task 3a.5: a newer host and an older workstation

Nothing to do: on the host `forge` links to `forge-host`. Checked by an integration case: `ssh <lima host> forge team status --json` and `forge rpc` still answer after the deploy (`tests/integration/rpc.test.ts` gains this case).

#### Task 3a.6: the contributor's VM

On the dev VM, `/usr/local/bin/forge` links to `forge-host`: the bot's `forge relay`, `forge setup`, `forge image build` keep working. From the clone, `cli/forge setup` now answers "runs on the host" (the clone's `cli/forge` is the workstation); the bot types `cli/forge-host` there. Root `CLAUDE.md`'s contributor section says so in this PR (one line), the rest in step 6.

#### Task 3a.7: verify

- [ ] `pnpm test`, `pnpm run check`, `FORGE_INTEGRATION=1 pnpm run test:integration`, `ansible/tests/vm-test.sh --lima` (a whole playbook: links, units, watchdog, completion).
- [ ] **Older host, by hand on my VM:** a Lima host deployed from `origin/main` before this PR; the branch's workstation runs `forge tickets`, `forge fetch <ticket>`, `forge team status`, `forge pilot`, `forge team sync <repo>`, `forge call hello`: each prints the update sentence (exit as today for an unreachable verb). Outputs attached to the PR.
- [ ] **That host updated, by hand on my VM:** Task 3a.8's sequence, its output and its checks attached to the PR.

#### Task 3a.8: updating a host across 3a

What `forge update` does today (`cli/lib/commands/update.ts`): it runs the playbook with `--tags forge-deploy` (preflight, the forge user's account, `forge_users`'s `forge.yml` and `api.yml`, the deployment's handlers; `ansible/tests/unit/site_structure.yml:64-91` pins this list), then `forge setup`, the image check and `forge team up`. It never stops on what the tag does not deploy: it prints one line naming it and goes on.

What 3a changes that the tag does not deploy: `ansible/roles/forge_memory_watchdog/defaults/main.yml` (`forge_memory_watchdog_forge`, the path in the watchdog's unit) and `files/memory-watchdog.ts` (its fallback name). `ansible/roles/forge_users/defaults/main.yml` (`forge_users_cli_entrypoint`) is not in `DEPLOYED` either, though the tag applies it (a role's defaults are loaded whatever the tags; the link task reads it). It stays out of `DEPLOYED`: other variables of that file feed untagged tasks (the tools).

**The broken state, and how 3a prevents it.** Without care, a host updated with `forge update` alone keeps a watchdog unit with `FORGE_WATCHDOG_FORGE=/opt/agent-forge/current/cli/forge`. In the 3a release, `cli/forge` is the workstation's program: the watchdog's `forge notify` would answer "runs on the host" and the agent's session would never hear of the kill. The same holds, during the play, for the forge-api process started from the old unit: until the deployment's handlers restart it, its `upload-pack` calls go through `current/cli/forge`. Prevention, with no change to the security architecture (no unit added, no privilege, the same root-owned release):

- `forge.yml` gains one task, after unpacking and before "Move the release into place": every entry path an older release wrote, `forge_users_legacy_entrypoints` (3a: `[cli/forge]`; step 4 adds `cli/forge-host`), is replaced inside the release by a link to the host program (`forge-host` in 3a, `../host/forge-host` after the move). On a host the release never holds the workstation's program under a name a unit, a link or a running process may still call. Removing these links is a later decision, like the `forge` link (§7.1).
- `/usr/local/bin/forge` and `/usr/local/bin/forge-host` link to `current/cli/forge-host` (Task 3a.3), in the same task as today's link.
- The verify test (`ansible/tests/verify/forge_users.yml`) checks that `current/cli/forge` resolves to the host program, and `site_structure.yml` still finds only `forge_users` tasks under the tag (the new task is one of them).

With these links, no unit outside the tag needs rewriting for forge to work: the watchdog's `current/cli/forge` runs `forge-host notify`. The watchdog's unit names `cli/forge-host` once the whole playbook runs.

**What `forge update --host <h>` prints** on a host deployed before 3a, the whole playbook last run before 3a: the playbook's output, then `forge-host setup`'s, then `team up`'s, then these lines, and exit 0:

```
<h>: forge <old> → <new>
this release also changes what forge update does not deploy (ansible/roles/forge_memory_watchdog, ansible/roles/forge_users): forge install --host <h> deploys it
```

(the roles in git's order; plus today's line on the system's age when it applies). It does not stop and does not ask. The PR shows the line as printed on my Lima host.

**What the maintainer runs:** `forge update --host <h>`, then `forge install --host <h>` (the whole playbook, as the line says; it rewrites the watchdog's unit and script). Checks after `forge update`, on the host:

- as the forge user, `systemctl --user cat forge-api`: `ExecStart=/opt/agent-forge/current/cli/forge-host api serve`; `systemctl --user is-active forge-api`: `active`;
- `readlink -f /usr/local/bin/forge /usr/local/bin/forge-host /opt/agent-forge/current/cli/forge`: all three end in `/cli/launcher.sh`, and `forge --help` on the host prints the host's help;
- `systemctl cat forge-memory-watchdog`: `FORGE_WATCHDOG_FORGE=…/current/cli/forge` (until `forge install`), which `/opt/agent-forge/current/cli/forge help` shows to be the host program;
- `grep complete /etc/bash_completion.d/forge`: `complete -F _forge_completions forge forge-host`.

After `forge install`: the watchdog's unit says `…/current/cli/forge-host`, and `forge update --host <h>` no longer prints the line above.

- [ ] **Failing tests first:** `ansible/tests/unit/` renders `forge.yml`'s new task (each legacy entry becomes a link to the host program); `tests/update.test.ts` pins the line above for a fixture history where those two roles' files change.
- [ ] On my VM, the sequence above on the Lima host of Task 3a.7, outputs attached.

**Recette 3a:** on the maintainer's real host, Task 3a.8's sequence from macOS (`forge update`, the checks, `forge install`, the checks); the `uploadpack` lines of their real clones rewritten by the next `forge fetch`; Herdr App's machines still open, through `forge-host hc-exec`; a hardware-key touch count unchanged for `forge fetch` (I have no hardware key).

### PR 3b — `agent/control-layout`: the control's copy follows the repository (decision 11)

#### Task 3b.1: the copy by repository paths

**Files:** modify `cli/lib/project-provision.ts`, `cli/lib/rpc/control.ts:68`, `cli/lib/commands/team.ts:764` (its file after 2b), `tests/import-rule.test.ts`.

- `CONTROL_SOURCES: readonly string[]` (repository-relative): `cli/orchestrator.ts`, `cli/lib/orchestrator/`, `cli/lib/tickets/`. Each `.ts` file under them is copied to `${ORCH_DIR}/<its repository path>` (so `/opt/forge/cli/lib/orchestrator/tick.ts`). The folders are created with today's owner and mode (`project-provision.ts:785`).
- `HUMAN_CLIENT = `${ORCH_DIR}/cli/lib/orchestrator/human-client.ts``, exported; the two callers use it. The orchestrator's unit runs `${ORCH_DIR}/cli/orchestrator.ts`.
- `import-rule.test.ts` rule (d) reads `CONTROL_SOURCES` itself (imported from `project-provision.ts`): the copied set imports only `node:*` and the copied set.

#### Task 3b.2: any past layout goes

Already true today: when the manifest changed, `installOrchestrator` runs `rm -rf /opt/forge` in the control, as root, then creates the folders and pushes every file, `studio.json` included, and the manifest last (`project-provision.ts:769-795`). The manifest hashes each destination path, so a layout change changes it, and the next converge clears `/opt/forge` whatever an older release left there (`lib/` and `orchestrator.ts` before 3b, `cli/` after the move). Nothing else lives under `/opt/forge`: the adapter is under `/var/lib/forge-orch/adapter`, the mission files under `/etc/forge/mission`, the state under `/var/lib/forge-orch/state`; `studio.json` and `.manifest` are rewritten by each install. So the list of what must stay is empty, and 3b adds no clean-up of its own: it pins the existing one.

- [ ] **Test** (`tests/project-provision.test.ts`), for each past layout (today's `lib/…` and `orchestrator.ts`; the 3b layout `cli/…`, as it will be left by the move): a control whose manifest is an older one → the fake Incus records `rm -rf /opt/forge` before any push, then pushes exactly the copied set, `studio.json` when the project has the Studio, and `.manifest` last; the unit's `ExecStart` names `/opt/forge/cli/orchestrator.ts`. It should pass at once on the clean-up (the PR says so); the layout's assertions fail first.
- [ ] The folders created (`install -d`) are the parents of the copied files, from `CONTROL_SOURCES`, no longer the fixed `lib/<folder>` list.
- [ ] Integration on my VM: converge a project converged before the PR; `forge-orchestrator` active, `/opt/forge/lib` absent, a ticket goes `todo` → `spec` through the channel; `forge ticket` and `forge answer` (the reserved channel, through `HUMAN_CLIENT`) work.

#### Task 3b.3: `forge update` reads a moved file as unchanged

`outsideDeploy` (`cli/lib/commands/update.ts:33`) lists `git diff --name-status -M <from> <to> -- <ANSIBLE_DIRS> <INFRA_DIRS>` and skips `R100` lines (a file moved without change), keeping today's filters on the others. `DEPLOYED`, `CLOUD_ONLY` and `area()` read paths relative to `ANSIBLE_DIR` (`"ansible"`) and `INFRA_DIR` (`"infra"`), so that step 4 changes two literals (to `host/ansible`, `contributor/infra`, keeping the old ones in the pathspec so that a rename across them is seen as one) and the line keeps naming `…/roles/<role>`. Before the move this changes nothing (today's history of `ansible/` has no renames). It does not make the move a `forge update` alone: the move also changes files outside the tag (Task 4.5); it keeps the line to those, instead of every file of `host/ansible/`.

- [ ] **Failing test** (`tests/update.test.ts`): a fixture repository where `ansible/roles/base/x.yml` moves unchanged to `host/ansible/roles/base/x.yml` and `ansible/roles/forge_memory_watchdog/defaults/main.yml` moves with a change → the line names `host/ansible/roles/forge_memory_watchdog` only. Then the code.

**Recette 3b:** converge on the maintainer's real host, a project with the Studio bridge (`studio.json` stays at `${ORCH_DIR}/studio.json`, read by path from the unit's arguments): `/opt/forge` holds `cli/…`, `studio.json`, `.manifest` and nothing else; `forge-orchestrator` active.

---

## Step 4 — the move (one pull request, `agent/sub-projects-move`)

Announced to the other contributors before it is opened (the maintainer says when). Nothing in it but what Tasks 4.1 and 4.2 list.

#### Task 4.1: `git mv`, file by file

- Every `.ts` file: `git mv <key> <value>` of `FUTURE` (`import-rule.test.ts`). A script reads the table and prints the commands; the PR shows the script's run.
- Not TypeScript (from the map): `container/forge-agent`, `forge-team`, `settings.json`, `claude.json`, `opencode-status.js`, `pre-bash.sh` → `containers/common/`; `container/CLAUDE.md` → `containers/common/agent-instructions.md`; `teams/reference/roles.json`, `agents/`, `skills/` → `containers/common/`; `teams/reference/prompts/control.md` → `containers/control/pilot-prompt.md`; `teams/reference/prompts/executor.md` → `containers/executor/executor-prompt.md`; `ansible/` → `host/ansible/`; `infra/aws/` → `contributor/infra/aws/`; `herdr/console/` → `workstation/console/` (same names); `herdr/mods/forge/` → `workstation/console/forge-bar/`; `cli/launcher.sh` → `shared/launcher.sh`; `cli/forge` → `workstation/forge`, `cli/forge-host` → `host/forge-host`, `cli/forge-relay` and `cli/forge-relay.ts` → `contributor/forge-relay`, `contributor/src/forge-relay.ts`.
- One file added: `cli/forge`, a link to `../workstation/forge` (§7.1: `~/.local/bin/forge`, Herdr App's machines and the console name it).
- Tests, Annex C; `tests/fixtures/fake-betterleaks` → `contributor/tests/fixtures/` (the relay's tests are its only users; deviation 19).

#### Task 4.2: the lines that change

Only these, in the moved files and the files listed:

1. Import specifiers (static, `import type`, `export … from`, `import()`), in `src/` and `tests/`.
2. Repository path literals, each listed: `paths.ts` and `laptop/paths.ts` `repoRoot()` depth; `forgeCommand()` defaults (`cli/forge` stays for the workstation, `host/forge-host` for the host); `agent-files.ts:58,73,91,188`, `api/access.ts:37`, `project-provision.ts:265` (`containers/common/…`, `agent-instructions.md`); `reference-kit.ts:48` (`containers/common`); `project-provision.ts:69,73` (the two prompts); `CONTROL_SOURCES` and `HUMAN_CLIENT` (`containers/control/src/`, and the `shared/src/` folders the control imports, Task 5b.3); `pilot.ts:175`, `rpc/pilot.ts:217` (`new URL(…)` of `pilot-transcript.ts`); `laptop/console.ts:12,49`, `commands/preview.ts:135`, `commands/install.ts:481,644,648,770` (`workstation/console/…`, `host/ansible/…`, `workstation/console/forge-bar`); `commands/image.ts:126`; `commands/update.ts` `ANSIBLE_DIRS` and `INFRA_DIRS` (Task 3b.3, deviation 12: `host/ansible` and `contributor/infra` added first, `ansible` and `infra` kept, so that a rename across them is one file; `DEPLOYED` and `CLOUD_ONLY` are relative to them and do not change); `laptop/host-steps.ts:284` (`imageDecision`'s pathspecs: `cli/lib/commands/image-build.ts` becomes `host/src/commands/runtime/image-build.ts`, and the old paths `cli/lib/commands/image.ts` and `cli/lib/commands/image-build.ts` stay in the list for the history); `commands/completion.ts:13` (`FORGE_BIN`); `herdr/console/engine/cli.ts:6` and `engine.ts:61` (same depth after the move: verified, expected unchanged); `shared/launcher.sh` (`src/<name>.ts`, the root's depth).
3. Configuration: root `package.json` scripts (the test globs of every project: `{workstation,host,shared,contributor,containers/control}/tests/*.test.ts`, `tests/*.test.ts`, contract and integration paths, shell tests, `test:ansible`); `tsconfig.json` `include`; `.github/workflows/ci.yml` (Ansible paths); `.claude/settings.json` (`containers/common/pre-bash.sh`); `.ansible-lint`, `.betterleaksignore`, `.gitignore`, `.githooks/*` where they name a moved path; Ansible: `forge_users_repo_root: "{{ playbook_dir | dirname | dirname }}"`, `forge_users_cli_entrypoint: host/forge-host`, `forge_users_legacy_entrypoints: [cli/forge, cli/forge-host]` and their target `../host/forge-host` (Task 3a.8), the watchdog's path, `forge_relay_repo_root`, the relay's entry; `update.ts`'s `ANSIBLE_DIR`, `INFRA_DIR` (Task 3b.3); every shell test's `$(dirname "$0")/..`.
4. `import-rule.test.ts`: the table's keys become the new paths (the values are already them).
5. Added at step C (deviation 18), found by the sweep of what neither `tsc` nor the tests read: `cloud.ts` `tofuArgs` (`contributor/infra/aws`, and its test in `laptop-cloud.test.ts` and `install.test.ts`); `forge_contributor/tasks/agent.yml` (`host/ansible/requirements.yml` in the dev VM's clone); `forge-api.service.j2` (`current/host/forge-host api serve`: a unit names the real program, not a legacy link).
6. The tests' path literals (deviation 15): the programs and files a test launches or reads, the imports inside code a test runs with `node -e` (resolved from the root), and the layouts the launcher's and Ansible's tests build. Each line is in `tests/prove-move.literals.json`, by family (programs, tests, configuration), which `tests/prove-move.ts` reads (Task 4.4).

Not changed here: comments and docs that quote an old path (step 6).

#### Task 4.3: verify

- [ ] `pnpm install --frozen-lockfile`, `pnpm test`, `pnpm run check`, `FORGE_INTEGRATION=1 pnpm run test:integration`, `ansible/tests/vm-test.sh --lima` (with the new path, `host/ansible/tests/vm-test.sh --lima`).
- [ ] The hook: in a Claude Code session of this repository after the move, `git push origin main` is blocked by `containers/common/pre-bash.sh` (Review focus 4).
- [ ] The launcher chains: `~/.local/bin/forge` → `cli/forge` → `workstation/forge` runs `workstation/src/forge.ts`; on the Lima host `/usr/local/bin/forge` runs `forge-host`.
- [ ] Task 4.5's sequence on a Lima host deployed from the commit before the move.

#### Task 4.4: prove the move

- [ ] `git diff -M --stat origin/main...HEAD` shows every moved file as `{old => new}`, and `git diff -M --name-status origin/main...HEAD` has only `R` lines, plus `A cli/forge` and the `M` of the configuration files of Task 4.2 (3).
- [ ] Every `R` line has a similarity of 90 % or more (`R090`+); the PR lists those under 100 %.
- [ ] A script checks every changed line of a renamed file: it matches an import specifier (`from "…"`, `import("…")`, `import "…"`) or is one of the literals of Task 4.2 (2), by file and line; the script prints nothing else. Its output is in the PR.

#### Task 4.5: updating a host across the move

What the move changes outside the tag, once `R100` lines are skipped (Task 3b.3), as far as the greps of Task 4.2 show (the PR shows the line as printed): `host/ansible/roles/forge_users/defaults/main.yml` (repository root, entry point, legacy entries) and `host/ansible/roles/forge_memory_watchdog/defaults/main.yml` (the watchdog's path); for a cloud host also `host/ansible/roles/forge_relay/…`. The units: forge-api's is rewritten by the tag (`current/host/forge-host api serve`); the watchdog's still names `current/cli/forge` or `current/cli/forge-host`, both kept in the release as links to `../host/forge-host` (Task 3a.8, list extended in Task 4.2). No unit can reach the workstation's program, and none points at a path the release lacks.

**What `forge update --host <h>` prints** on a host deployed before the move: the playbook's, `forge-host setup`'s and `team up`'s output, then, exit 0:

```
<h>: forge <old> → <new>
this release also changes what forge update does not deploy (host/ansible/roles/forge_memory_watchdog, host/ansible/roles/forge_users): forge install --host <h> deploys it
```

**What the maintainer runs:** `forge update --host <h>`, then `forge install --host <h>`. Checks after `forge update`: `ExecStart=/opt/agent-forge/current/host/forge-host api serve`, forge-api `active`; `readlink -f /usr/local/bin/forge /usr/local/bin/forge-host /opt/agent-forge/current/cli/forge /opt/agent-forge/current/cli/forge-host`: all end in `/shared/launcher.sh`, and each prints the host's help; the watchdog's unit names `current/cli/forge-host` (or `cli/forge`), which runs the host program; the completion handler lists `forge forge-host`. After `forge install`: the watchdog's unit names `current/host/forge-host`, and the line is gone.

- [ ] On my VM: the sequence on a Lima host deployed from the commit before the move, outputs attached to the PR.

**Recette 4:** a contributor's rebase over the move (their branch from before, `git rebase origin/main`: git follows the renames); Task 4.5's sequence from macOS on the real host, with its checks; Herdr App's machines and the console after `forge update` (the paths they store go through `cli/forge`); `forge install` of a fresh Lima host from macOS.

---

## Step 5 — packaging (two pull requests)

### PR 5a — `agent/sub-projects-packages`: a `package.json` per project

- `workstation/`, `host/`, `containers/control/`, `shared/`, `contributor/` each get a `package.json`: `"private": true`, `"type": "module"`, `"license": "AGPL-3.0-only"`, their scripts (`test:unit`: `node --test tests/*.test.ts`; `test:contract` where `tests/contract/` exists; `test:bash` where shell tests are). `shared` declares `zod` (`4.6.7`, exact, as today); the others declare no dependency (imports between projects are relative paths, not packages). `typescript` and `@types/node` stay root `devDependencies`.
- `pnpm-workspace.yaml` gains `packages:` (the five folders); its supply-chain settings are untouched. `pnpm-lock.yaml` regenerated: the PR shows its diff is the importers only (no version changes).
- Root `package.json`: `test`, `test:unit`, `test:contract`, `test:bash` run every project then the root `tests/` (`pnpm -r --workspace-concurrency=1 run <script> && node --test tests/*.test.ts`); `test:integration`, `check`, `test:ansible` keep their names.
- One root `tsconfig.json` (design §11: left to the builder; one file keeps `pnpm run check` one command); the console keeps its own.
- `import-rule.test.ts` drops the table: a file's project is its first folder (two for `containers/…`); rules (b) to (d) unchanged.
- The launcher's dependency check: for each project whose code the program runs and that declares `dependencies` (for `forge` and `forge-host`: `shared`, which declares `zod`), Node resolves each dependency from that project, `createRequire(<project>/package.json).resolve(<name>)` in one `node -e` (Node being checked first). It works whether pnpm put `zod` under `shared/node_modules` (a checkout, pnpm's isolated layout) or under the root `node_modules` (a release, `node-linker=hoisted`). A failure prints today's sentence. `forge-relay` becomes a link to `shared/launcher.sh` (decision 12): `contributor` declares nothing and imports nothing that does, so it checks nothing, as today.
- `forge-relay` joins the launcher (decision 12, Map and code 9; deviation 14): `contributor/forge-relay` becomes a link to `../shared/launcher.sh`, its program `contributor/src/forge-relay.ts`. The relay's release has no `node_modules`: `contributor` declares no dependency, so the check finds nothing to resolve for it, and the release keeps working. The role `forge_relay` installs its release apart (`ansible/roles/forge_relay/tasks/release.yml`): it must hold `shared/launcher.sh` beside `contributor/`, and `/usr/local/bin/forge-relay` runs the program through the link. Covered by the role's Ansible unit test (a release tree laid out as the archive, the link followed to the launcher, the program's name `forge-relay`) and by `tests/test-forge-shim.sh` (the relay's chain, without `zod`: it runs).
- The console engine's `deps.ts` (`missingDependencies`) checks the same way: Node's resolution of `zod` from `shared/`, instead of `<root>/node_modules/zod`; same sentence.
- [ ] Tests: `tests/test-forge-shim.sh` and `tests/console-engine.test.ts` (its `deps` case), each for two installs built in a temporary directory: a checkout (`pnpm install`, zod under `shared/node_modules`) and a release (`pnpm install --prod --config.node-linker=hoisted`, zod under the root); and one without `zod`, which prints the sentence.
- [ ] `pnpm install --frozen-lockfile` on a clean clone, `pnpm test`, `pnpm run check`, integration, vm-test.

### PR 5b — `agent/host-receives`: what each machine receives

#### Task 5b.1: `forge_users` chooses the projects

- `forge_users_projects` (defaults: `[host, containers, shared]`); `contributor.yml` sets `[host, containers, shared, contributor]` for the dev VM (it imports `site.yml`, so the same role runs).
- The archive: `git archive HEAD -- package.json pnpm-workspace.yaml pnpm-lock.yaml {{ forge_users_projects }}` (today: `HEAD` whole, `tasks/forge.yml:65-72`). The release then has no `cli/`: the task of Task 3a.8 creates it to hold the legacy entries (`cli/forge`, `cli/forge-host` → `../host/forge-host`), and the verify test checks them.
- The dependencies on the controller: `pnpm install --prod --frozen-lockfile --config.node-linker=hoisted --filter "./<project>"…` for each received project that has a `package.json`. **Measured first** on my VM: whether pnpm accepts a workspace whose `workstation/` and `contributor/` are absent with `--frozen-lockfile`. If it refuses, I stop and ask (the fallback I would propose: archive the whole tree, install filtered, then remove the folders not received before packing the release).
- `forge update` chooses through the same variable: it runs the same playbook (`site.yml`, or `contributor.yml` for a cloud host) with `--tags forge-deploy`; no change in `update.ts`.
- The verify tests (`host/ansible/tests/verify/forge_users.yml`) check that a host's release has `host/`, `containers/`, `shared/`, no `workstation/`, and `contributor/` only on the dev VM.

#### Task 5b.2: the relay

`forge_relay`'s archive (`tasks/release.yml:89-99`): `contributor shared` and the root files; no `pnpm install` (none today; the contributor declares no dependency).

#### Task 5b.3: what the control receives

No `node_modules` and no `package.json`: `CONTROL_SOURCES` is `containers/control/src/` and the `shared/src/` folders it imports (`ticket/`, `container-api/`, and those the import walk finds; never `workstation-api/`, which holds zod), copied at their repository paths under `/opt/forge`, run by the image's `/usr/bin/node`. Rule (d) of `import-rule.test.ts` checks the walk: from `orchestrator.ts` and `human-client.ts`, every import resolves inside `CONTROL_SOURCES`, and no file there imports a bare specifier.

#### Task 5b.4: the relay command on a host

`forge-host.ts` loads the relay command by `await import("../../contributor/src/commands/relay.ts")` inside `case "relay"`; when the folder is absent, `forge relay runs on the contributor's dev VM` (exit 1) (decision 13; the PR's description names this message, which replaces the relay's own error on a plain host). Test: `tests/forge-help.test.ts` with a copy of the tree without `contributor/`.

- [ ] `ansible/tests/vm-test.sh --lima` (a plain host); `FORGE_INTEGRATION=1 pnpm run test:integration`; on my dev VM, a redeploy of its own release through `contributor.yml` is not run (it would replace the release I work from): the verify test runs on the Lima host with `forge_users_projects` set as `contributor.yml` sets it.

**Recette 5:** `forge update` on the maintainer's dev VM (`forge cloud start`, `contributor.yml`): `forge relay read` works there; `forge cloud rebuild-relay` (the relay's release from `contributor/` and `shared/`); `forge update` on a plain host: no `workstation/` in `/opt/agent-forge/current/`.

---

## Step 6 — the pages (one pull request, `agent/sub-projects-pages`)

- `README.md` (human: what it does, where it runs, whom it trusts, what crosses its boundary, its critical files from §8, word for word, plus `shared/src/workstation-api/briefs-archive.ts`, which now holds the hardened archive reader, and `shared/src/workstation-api/pilot-checks.ts`, whose `checkPilotMessage` decides what is typed in the Pilot's terminal, in `shared`'s list) in `workstation/`, `host/`, `containers/common/`, `containers/control/`, `containers/executor/`, `shared/`, `contributor/`.
- `CLAUDE.md` (agent, short: read the README; what may be imported; which tests to run; a critical file in the report needs a human review) and `AGENTS.md` (one line pointing to it) in `workstation/`, `host/`, `containers/control/`, `shared/`, `contributor/` (the map gives none to `common` and `executor`).
- Root `CLAUDE.md` rewritten around the map: common rules (git, security, documentation), one pointer per project; root `AGENTS.md`. `CONTRIBUTING.md` gains §3's rules.
- `docs/`: every path quoted; the comments in code and Ansible that quote an old path (the greps of Task 4.2 over comments).
- The messages and names that quote an old path without breaking anything (left by step C, the maintainer's decision): all corrected at step E (9ca5b2c, deviation 29); the list is empty.
- [ ] `pnpm test` (no test reads documentation, per `CLAUDE.md`); a grep for `cli/lib/`, `container/`, `teams/reference`, `herdr/` across the tree returns only history (specs and plans, which stay as written).

**Recette 6:** the maintainer reads the READMEs (they are what a human reviewer reads first).

---

## What I cannot check on my VM, step by step

My VM is the contributor's Linux dev VM: it runs the unit and contract tests, the integration tests against a Lima/Incus test host, and `vm-test.sh --lima`. It has no macOS, no Herdr App, no hardware key, no real host of the maintainer, no Codex/OpenCode login, no Studio token.

| Step | For the maintainer |
|---|---|
| 1a | nothing beyond CI |
| 1b | `forge briefs push`/`pull` from macOS; `forge agents`, `forge agents models` with Codex and OpenCode logins |
| 2a | each screen gesture from Herdr App (the console spawns `forge`) |
| 2b | nothing beyond CI and my integration run |
| 3a | Task 3a.8 on the real host from macOS (`forge update`, checks, `forge install`, checks); real clones' `uploadpack` rewritten by `forge fetch`; Herdr App's machines (`forge-host hc-exec`); hardware-key touches unchanged |
| 3b | converge on the real host with the Studio bridge; `/opt/forge` holds only the copied set |
| 4 | a contributor's rebase over the move; Task 4.5 on the real host from macOS; Herdr App and the console after it; `forge install` of a fresh Lima host from macOS |
| 5 | `forge update` on the dev VM (`contributor.yml`) and `forge relay read`; `forge cloud rebuild-relay`; a plain host's release without `workstation/` |
| 6 | reading the READMEs |

---

## Decisions (the maintainer, on #313, 2026-12-08)

1. `list`, `stop`, `delete`, `resolve` go under `host/src/commands/runtime/`.
2. `tests/lib/` stays at the root; the import rule holds for `src/`.
3. The diagnostic line's format, `UsageError`, `readDiagnostic`, `isDiagnostic` go to `shared/src/workstation-api/envelope.ts`; `forge-host` has its own runner.
4. On the workstation, `forge help host` prints one line pointing to `ssh <host> forge-host help`, and `forge help internal` lists its own commands. The PR names this change.
5. The workstation's completion stays as it is, with its copy, until the small-CLI work.
6. `readStudioCredential` goes to `shared/src/studio-http.ts`; no `studio/credential.ts`.
7. `HUMAN_SOCKET` has a file of its own: `shared/src/container-api/reserved-channel.ts` (in place: `cli/lib/orchestrator/reserved-channel.ts`). `INSTRUCTION_MAX` stays in `missions.ts`.
8. `unpackArchive` with `writeArchive` in `briefs-archive.ts`; the store's reception stays on the host. Same checks, same messages, and the pull cases of `briefs-command.test.ts` green before and after.
9. `workstation/src/commands/briefs/list.ts`.
10. `workstation/src/services/briefs/local.ts` for the local briefs folder; the host's `readStdin` in `shared/src/system/context.ts`; the option readers (`bodyOf`, `revisionOf`, `byOf`, `gestureOf`, `GestureOptions`) in `workstation/src/commands/ticket/workflow/options.ts` (in place: `cli/lib/commands/ticket/workflow/options.ts`); `request`, `sendRequest`, `said` in `answered.ts`.
11. The control's copy at its repository paths in 3b, with the clean-up of any past layout (Task 3b.2).
12. `forge-relay` keeps its own launcher until 5a.
13. `forge-host relay` without `contributor/`: the lazy import and its message; the PR names the message.
14. The completion covers `forge` and `forge-host`.
15. The move changes import specifiers, the path literals listed in Task 4.2 and the configuration files naming a moved path, nothing else, and a script proves it.

## Deviations during execution

1. **2026-12-09, PR 1b — `pilot-checks.ts`, a shared file the map does not list** (the maintainer agreed). `pilot-diagnostics.ts` must import nothing: the console's screen reads it through `engine/contract.ts` and is type-checked with Herdr App's types alone, where `context.ts`, `process` and `node:*` do not exist (`pnpm run check` fails otherwise). The Pilot's boot clock (`PILOT_CLOCK_FAILURE`, `PILOT_CLOCK`, `readHostClock`, `pilotDeadlineFromEnv`, `PilotClockUnreadable`), `PilotRefusal` and `checkPilotMessage` go to `shared/src/workstation-api/pilot-checks.ts` (in place `cli/lib/pilot-checks.ts`), one copy of the check; `PILOT_RUNNING` and the receipt sentences stay in `pilot-diagnostics.ts`. Annex A and `import-rule.test.ts` list it; it joins `shared`'s critical files in step 6.
2. **2026-12-09, PR 1b — Task 1b.7 moves to step 3** (the maintainer agreed). Its cuts only serve once there are two programs, and 3a changes the help outputs anyway (decision 4); done in 1b, `forge help internal` would be reassembled from interleaved pieces to stay identical until 3a. `diagnostic.ts` and `completion.ts` go in PR 3a-0, before the rest of 3a; `help.ts` with Task 3a.1. Until then `cli/lib/help.ts` → `side.ts` stays in `PENDING`.
3. **2026-12-09, PR 1b — `relayClientConfigPath` stays in `relay/client.ts`**, not in `relay/paths.ts` as Task 1b.1 said: `relay/paths.ts` holds the relay's own paths (its token, GitHub over SSH), and `client.ts` is the formula's only reader. It is a third copy of the configuration folder's formula, so `tests/paths.test.ts` checks it against the host's and the workstation's, in the same three environments.

4. **2026-12-09, step 2 — the `index.ts` rule** (the maintainer agreed). `cmdBriefs` and `cmdTeamLaptop` check more than they switch (the folder `forge project` set, the set's name, the options shared by several sub-commands), and 31 test calls use them: moving them to `cli/forge.ts` would rewrite tests. A group of commands with a folder in the map has an `index.ts` holding its switch and the checks shared by several sub-commands, nothing else: `cli/lib/commands/briefs/index.ts` → `workstation/src/commands/briefs/index.ts`, `cli/lib/commands/team-laptop/index.ts` → `workstation/src/commands/team/index.ts`, and in 2b `cli/lib/commands/team/index.ts` → `host/src/commands/team/index.ts`. `cmdGesture` disappears as planned (the gestures are top-level commands). `forge team`'s usage, read by each sub-command, goes to `laptop/remote.ts` as `TEAM_USAGE`, with `relayed` and `TeamLaptopOptions`; `team up`'s argument check is `upCommand` in `up.ts` (`up` keeps its signature, `forge update` calls it).
5. **2026-12-09, after PR 1b — one branch and one pull request for steps 2 to 6** (the maintainer's decision). The steps are A (step 2, one file per sub-command), B (step 3, `forge-host`), C (step 4, the move), D (step 5, packaging), E (step 6, the pages), on `agent/sub-projects-2a`, without waiting for a merge. Each ends with an empty milestone commit, `chore: fin de l'étape <X> (<subject>)`; commits stay one per cut file or task. C holds only `git mv`, imports and the path literals of Task 4.2, with the script proving it on the range from milestone B to milestone C. At each milestone: unit, contract, check, integration, and `vm-test.sh --lima` when the step touches Ansible, the result posted on the pull request. `origin/main` is merged in (never rebased), and each merge is reported. The pull request is merged without squash; contributors rebase in two steps, onto milestone B, then onto `main` (the description gives both commands). The "Recette finale" below is the maintainer's single list of manual checks, completed at each milestone.

6. **2026-12-09, step A — `forge image` and `forge egress` keep their switch** (the maintainer agreed). Their tests call `cmdImage` (7 times, 4 of them on its usage refusal) and `cmdEgress` (32 times, 11 through `log`) directly. `cmdImage` stays in `image-build.ts` with its usage check and hands `commit` to `image-commit.ts`; `cmdEgress` stays in `egress.ts` and hands `log` to `cmdLog` in `egress-log.ts`; the tests change their import paths only. A command may import a file of the same command, in the same folder; importing a command of another group stays forbidden (`buildCommit` goes to `containers.ts`). On the host, `forge team`'s usage goes to `project.ts` as `TEAM_USAGE` with `TeamOptions`, beside `requireRepository`, which reads it, as `TEAM_USAGE` went to `laptop/remote.ts` on the workstation.

7. **2026-12-09, step B — the workstation's completion lists no repository.** Task 1b.7 says its copy keeps `repos` unchanged, but `repos` reads the containers through `forgeRepos` (`containers.ts`, the host's), which the workstation may not import. On the human's machine there is no Incus: today `forge completion repos` prints nothing there and exits 0 (checked with a `PATH` without `incus`). The copy's `repos` does the same without the host's code; `bash` prints the same script with its own `cli/forge`. A test pins both.

8. **2026-12-09, step B — the launcher before `forge-host`.** Task 3a.2's launcher is committed before Task 3a.1, with `cli/forge` as its only link; `cli/forge-host`, the link, comes with `cli/forge-host.ts` (3a.1). Each commit keeps its tests green: a `cli/forge-host` link without its program would have broken the spawned tests in between.
9. **2026-12-09, step B — what `forge-host` keeps of the one program.** Its option checks are `cli/forge.ts`'s, all of them, word for word (each can fire for a host command). A command of the human's machine typed on the host with `--json` still answers by a line of the protocol, as it did: `forge-host`'s runner keeps `ON_PROTOCOL` for that. The host's list, `HOST`, keeps its text (`Usage: forge <command> …`: on the host, `forge` leads to `forge-host`). `INTERNAL` is split by machine; `team summary --json` is the workstation's (the Herdr App bar reads it).
10. **2026-12-09, step B — the protocol client's 127.** A host without `forge-host` answers 127: `callHost` says `<host> runs an older forge, without forge-host: forge update --host <host>`; a host without `forge rpc` keeps today's sentence.
11. **2026-12-09, step B — the legacy entry points in a task file of their own.** `ansible/roles/forge_users/tasks/legacy_entrypoints.yml`, imported by `forge.yml` before the release moves into place, so that the Ansible unit test plays it on a release tree; `forge update` counts it as deployed (`DEPLOYED`). The link is `relpath` from the entry point's folder (`forge-host` now, `../host/forge-host` after the move).
12. **2026-12-09, step B — `forge update`'s roots as a parameter.** `outsideAreas(nameStatus, cloud, ansibleDirs, infraDirs)` is a pure function, tested with the move's roots (`host/ansible`, `contributor/infra`) before the move; the program passes `ANSIBLE_DIRS` and `INFRA_DIRS`, the two literals step C completes (Task 4.2).
13. **2026-12-09, step B — the pages.** The commands a human types on the host read `forge-host` in `commands.md`, `troubleshooting.md`, `executors.md`, `updating.md` (its release notes of past releases unchanged) and `ansible/README.md`.

14. **2026-12-09, before step C — `forge-relay` and the launcher, in step D** (the maintainer's question). Decision 12 keeps `forge-relay`'s own launcher until 5a and Map and code 9 says it joins the launcher in step 5, but Task 5a had no line for it: it gets one, with the role `forge_relay`'s unit test and `test-forge-shim.sh` covering it. Step C only changes the path of its `.ts` (`src/forge-relay.ts`), a literal of Task 4.2.

15. **2026-12-09, step C — the tests' paths follow the move** (the maintainer's decision). A test that launches or reads a file of the repository names its path: the programs (`workstation/src/forge.ts`, `host/src/forge-host.ts`, `host/forge-host`, the control's `orchestrator.ts` and `markdown-adapter.ts`), the containers' files, `HUMAN_CLIENT`, the playbooks as `forge install`, `forge update` and `forge image build` name them, the imports of code run by `node -e` (resolved from the root, not from the test), the fake checkout of `test-forge-shim.sh` and the release of `tests/unit/forge_users.yml` (the archive's new layout), and the root of each shell test. Task 4.2 lists them (point 6), line by line in `tests/prove-move.literals.json`. In `project-provision.test.ts`, the expected copy of the control is built from its five folders (`COPIED`), the same 32 files as before the move.
16. **2026-12-09, step C — the links in git's status.** Git does not pair a link with a file it moved: the move commit shows `M cli/forge` (now `../workstation/forge`), `D cli/forge-host`, `A host/forge-host` and `A workstation/forge` (both `../shared/launcher.sh`), beside 573 `R100`. `tests/prove-move.ts` names these four entries and their targets.
17. **2026-12-09, step C — `CONTROL_SOURCES` names files and folders of two projects** (`containers/control/src/human-client.ts`, `orchestrator.ts`, `orchestrator/`, `studio/`, `tickets/`; `shared/src/studio-http.ts`, `container-api/`, `ticket/`): the control's copy is the same 32 files as before the move, checked file by file against the move's table.
18. **2026-12-09, step C — three path literals outside Task 4.2** (the maintainer's decision): `cloud.ts`'s `tofu -chdir` (without it `forge cloud` runs tofu in a folder that no longer exists, and its test pinned the old path), `forge_contributor/tasks/agent.yml`'s requirements (the dev VM's rebuild), and forge-api's unit (`current/host/forge-host`). Added to Task 4.2 (point 5). The messages that only quote an old path go to step E, listed there.
19. **2026-12-09, step C — `tests/fixtures/fake-betterleaks` moves to `contributor/tests/fixtures/`**: the map sends `tests/fixtures/` with the code it tests, and the relay's tests are its only users.
20. **2026-12-09, step C — two commits and the proof.** The move is two commits: `git mv` alone (Task 4.1, every file `R100`, the links), then the imports and literals (Task 4.2). `tests/prove-move.ts <B> <C>`, committed after milestone C with its list, accepts in the range only empty commits, the plan's commits, renames `R100` (each `.ts` as `FUTURE` says) with the four link entries, an import whose new specifier names the moved file the old one named, a key of `FUTURE` that becomes its value (Task 4.2, point 4), and the listed lines; it refuses any other changed line, and a listed line that did not change.
21. **2026-12-09, step D — no `--filter` in the host's install** (Task 5b.1). Measured on my VM: in a tree holding only `host/`, `containers/`, `shared/` and the root files, `pnpm install --prod --frozen-lockfile --config.node-linker=hoisted` accepts the absent `workstation/` and `contributor/`, with or without `--filter ./<project>`, and installs the same `node_modules` (zod at the root). The tree holds only the projects the host receives, so the role runs the install unfiltered.
22. **2026-12-09, step D — the order of Task 5a's commits.** The root keeps `zod` for one commit (the `package.json` of each project), then the launcher and the engine resolve it from `shared/` and the root drops it: the tree runs at each commit. The projects' `package.json` have no `name` (pnpm accepts it, and no new identifier).
23. **2026-12-09, step D — the tests run from their project's folder.** `pnpm -r run test:unit` runs each project's suite in its folder: the tests that took the repository's root from the current folder (`process.cwd()`, `resolve("…")`, imports of code run by `node -e`) take it from their own path. `containers/common/` has shell tests but no `package.json` (Task 5a names five projects): the root's `test:bash` runs them, after `tests/test-*.sh`.
24. **2026-12-09, step D — the dependency check's tests use stand-in packages** (`node_modules/zod` with a `package.json` and an `index.js`, under `shared/` for a checkout, at the root for a release) instead of a `pnpm install` in each test: Node's resolution is what they test, and a suite stays light. The real installs, once on my VM: a checkout after `pnpm install` (zod only under `shared/node_modules`) runs `cli/forge`; a release made like the role's (`git archive`, then `pnpm install --prod --frozen-lockfile --config.node-linker=hoisted`) has zod at the root and runs `host/forge-host` and `cli/forge`.
25. **2026-12-09, step D — Task 5b.3 was done in step C.** `CONTROL_SOURCES` names the control's files and folders and the `shared/src/` paths they import (deviation 17), not `containers/control/src/` whole: `markdown-adapter.ts` and `pilot-transcript.ts` were never copied, and copying them would change the control's copy. Rule (d) of `import-rule.test.ts` checks that every copied file imports only `node:*` and copied files.
26. **2026-12-09, step D — the launcher's message for a direct call** (`launcher.sh` run without a link) names `forge-relay` beside `forge` and `forge-host`, now that the three programs are its links.
27. **2026-12-09, step D — a release is one per commit.** The role builds `releases/<commit>` once (`creates:`): a run with another `forge_users_projects` on a commit already deployed changes nothing. On my VM, the dev VM's projects were verified on a release of a new (local, empty) commit. A dev VM always runs `contributor.yml`, so its releases always hold `contributor/`.
28. **2026-12-09, step D — `verify.yml` checks both legacy entries** (`cli/forge` and `cli/forge-host` → `../host/forge-host`), not `cli/forge` alone: a release no longer holds `cli/`, the role creates it (Task 5b.1).
29. **2026-12-09, step E — how a quote follows the move.** A quote of an old path in a comment, a page, a test's name or a listed message names the path the move's table gave it; a file cut into a folder (`team.ts`) names its folder. Unchanged: `cli/forge` and `cli/forge-host` where they name the links that still exist (§7.1, the legacy entries), the test data that names an old path on purpose (`update.test.ts`, `laptop-host-steps.test.ts`), `imageDecision`'s old paths, `tests/prove-move.ts` and its list, and `project-provision.test.ts`'s older control layouts.
30. **2026-12-09, step E — two links the move had broken**: `host/ansible/README.md`'s links to `../docs/` (one folder deeper, `../../docs/`), and `docs/console.md`'s link to the engine's contract. No relative link of a Markdown file outside `docs/superpowers/` leads to a missing file.
31. **2026-12-09, step E — the root `CLAUDE.md`'s line for the dev VM**: a host command is typed `host/forge-host <command>` from the clone; `cli/forge-host` is no longer in the checkout since step C.
32. **2026-12-09, step E — the projects' `CLAUDE.md` are in French**, like the root's; their `README.md` are in English, like the pages of `docs/`. The root `CLAUDE.md` says so in its documentation rules.
33. **2026-12-09, step E — `verify.yml`'s legacy entries, rewritten by the quotes' commit.** Step E's first vm-test failed in `verify.yml`, on the condition `verify_forge_legacy.results | map(attribute='stat.lnk_target') | list == ['../host/forge-host'] * 2`; its message, added for the rerun, printed the legacy targets `["../host/forge-host", "../shared/launcher.sh"]`, the projects `["host", "containers", "shared"]`, and `/usr/local/bin/forge-host` and `forge` → `/opt/agent-forge/current/host/forge-host`. On the host, `cli/forge` and `cli/forge-host` both pointed at `../host/forge-host`: the role was right. The quotes' commit (9ca5b2c) had taken the verify loop's value `cli/forge-host` for a quote and rewritten it `host/forge-host`, so the check read `host/forge-host` (a link to the launcher). A fresh host did not differ from the passage from C to D: the replay at D ran D's `verify.yml`, with the right loop. 8161b07 restores the value; `verify.yml` then passes on the same fresh host. Milestone D's vm-test ran on c00bb99, before 615ddb4 added the check of both legacy entries: on a fresh host, that check first ran at step E. The role's unit test already lays out a release without `cli/` and checks both links.

## Recette finale

What the maintainer checks by hand, on macOS, Herdr App and the real host (my VM has none of them). Completed at each milestone.

- [ ] **A (step 2):** one gesture of each kind from Herdr App's console on macOS (`ticket new`, `prepare`, `ticket note`, `tell`, `spec request`, `request-change`, `approve`, `answer`); `forge briefs push`, `pull` and `forge briefs` from macOS; `forge team up` from macOS (Herdr App's machines).
- [ ] **A and C — the image:** updating an existing host rebuilds agent-base once for the cut of `image.ts` (step A), then once for the move (step C), and not again after.
- [ ] **B (step 3), not run on my VM (it has no host deployed from `origin/main` and no macOS):** Task 3a.7's older host by hand (a host deployed from `origin/main` before B, the branch's workstation: `forge tickets`, `forge fetch <ticket>`, `forge team status`, `forge pilot`, `forge team sync <repo>`, `forge call hello` each print the update sentence), then Task 3a.8's sequence on it (`forge update`, the line, the checks, `forge install`, the checks); Task 3b.2's converge of a project converged before B (`forge-orchestrator` active, `/opt/forge/lib` absent, `forge ticket` and `forge answer` through `HUMAN_CLIENT`).
- [ ] **B (step 3):** Task 3a.8 on the real host from macOS (`forge update`, checks, `forge install`, checks); real clones' `uploadpack` rewritten by `forge fetch`; Herdr App's machines (`forge-host hc-exec`); hardware-key touches unchanged; converge with the Studio bridge, `/opt/forge` holding only the copied set.
- [ ] **C (step 4):** a contributor's rebase over the move in two steps; Task 4.5 on the real host from macOS; Herdr App and the console after it; `forge install` of a fresh Lima host from macOS.
- [ ] **C (step 4), not run on my VM:** Task 4.5's sequence on a host deployed from before the move (`forge update`, the line, the checks, `forge install`, the checks); the integration suite (at the end of the work); `forge cloud` from the moved `contributor/infra/aws` (`tofu plan` of the dev VM) and the dev VM's rebuild through `contributor.yml` (`host/ansible/requirements.yml` in the clone).
- [ ] **D (step 5) — a host deployed at C, then `forge update --host <h>`:** the new release (`releases/<D>`) holds `host/`, `containers/`, `shared/`, the root files, `node_modules/` (zod) and `cli/` (the role's legacy links), no `workstation/`; `current` → it, `previous` → C's release (whole, `workstation/` inside), removed at the next update; `readlink /opt/agent-forge/current/cli/forge /opt/agent-forge/current/cli/forge-host`: `../host/forge-host` both; `forge help` on the host prints the host's help; forge-api `active` (`systemctl --user is-active forge-api`); the watchdog's unit names `current/host/forge-host` (since C). Replayed on my VM's Lima host (C's release deployed by `--tags forge-deploy --skip-tags always`, then D's), `verify.yml` green; on the real host from macOS it is the maintainer's.
- [ ] **D (step 5), not run on my VM:** `forge update` of a dev VM through `contributor.yml` (it would replace the release I work from: the verify test ran instead on the Lima host with `forge_users_projects` as `contributor.yml` sets it); `forge cloud rebuild-relay` and `forge relay read` (the relay's release from `contributor/` and `shared/`, through the launcher); the integration suite (at the end of the work).
- [ ] **D (step 5):** `forge relay read` on the dev VM after `forge cloud rebuild-relay` (the relay's release runs `forge-relay` through the launcher);
   `forge update` on the dev VM (`contributor.yml`) and `forge relay read`; `forge cloud rebuild-relay`; a plain host's release without `workstation/`.
- [ ] **E (step 6):** reading the READMEs (the seven projects'), the projects' `CLAUDE.md`, the root `CLAUDE.md` around the map and `CONTRIBUTING.md`'s layout section; the messages that now quote a new path (step 6's list).

## Annex A — the table (current file → future path)

Every `.ts` file of `cli/` today. `herdr/console/**` → `workstation/console/**` (same names), `herdr/mods/forge/*` → `workstation/console/forge-bar/*`, `ansible/**` → `host/ansible/**`. A file marked † is cut in step 1 or 2: the path is the half it keeps.

**`cli/`**: `forge.ts`† → `workstation/src/forge.ts`; `forge-relay.ts` → `contributor/src/forge-relay.ts`; `orchestrator.ts` → `containers/control/src/orchestrator.ts`; `markdown-adapter.ts` → `containers/control/src/markdown-adapter.ts`.

**`cli/lib/` → `host/src/services/…`**: `agent-files.ts` → `project/agent-files.ts`; `agent-settings.ts` → `project/agents.ts`; `allowlist.ts` → `egress/allowlist.ts`; `branch-records.ts` → `git/branch-records.ts`; `briefs-changes.ts` → `briefs/changes.ts`; `briefs-host.ts` → `briefs/write.ts`; `briefs-transfer.ts`† → `briefs/receive.ts`; `briefs.ts` → `briefs/store.ts`; `config.ts` → `config/config.ts`; `containers.ts` → `incus/containers.ts`; `converge.ts` → `incus/converge.ts`; `deploy-key.ts` → `project/deploy-key.ts`; `dotenv.ts` → `project/dotenv.ts`; `hc-session.ts` → `sessions/hc-session.ts`; `help.ts`† → `help.ts`; `host-paths.ts` → `config/host-paths.ts`; `host.ts` → `incus/host-contract.ts`; `incus.ts` → `incus/incus.ts`; `mirror.ts` → `git/mirror.ts`; `objects.ts` → `incus/objects.ts`; `paths.ts`† → `config/paths.ts`; `pilot-deadline.ts`† → `sessions/pilot-deadline.ts`; `pilot-notice.ts`† → `sessions/pilot-notice.ts`; `pilot.ts` → `sessions/pilot.ts`; `project-provision.ts` → `project/provision.ts`; `project-write.ts` → `project/write.ts`; `project.ts` → `project/project.ts`; `proxy.ts` → `egress/proxy.ts`; `reference-kit.ts` → `project/reference-kit.ts`; `repo-base.ts` → `git/repo-base.ts`; `session.ts` → `incus/session.ts`; `strict.ts` → `egress/strict.ts`; `studio-write.ts` → `project/studio-write.ts`; `team-memory.ts` → `project/team-memory.ts`; `wip.ts` → `incus/wip.ts`; `worktrees.ts` → `incus/worktrees.ts`; `commands/provision.ts` → `project/provision-parts.ts`.

**`cli/lib/` → `shared/src/…`**: `agent.ts` → `config/agent.ts`; `config-fields.ts` → `config/config-fields.ts`; `project-config.ts` → `config/project-config.ts`; `context.ts` → `system/context.ts`; `prompt.ts` → `system/prompt.ts`; `ipv4.ts` → `system/ipv4.ts`; `table.ts` → `system/table.ts`; `printable.ts`, `shell.ts`, `validate.ts` → `safe-text/`; `pilot-conversation.ts`, `pilot-diagnostics.ts`, `pilot-reading.ts`, `protocol/envelope.ts`, `protocol/results.ts`, `protocol/verbs.ts` → `workstation-api/`; `orchestrator/base-messages.ts`, `merged.ts`, `preparation.ts`, `verdicts.ts`, `waiting.ts` → `ticket/`; `orchestrator/links.ts` → `ticket/brief-links.ts`; `tickets/model.ts`, `tickets/studio-source.ts` → `ticket/`; `orchestrator/studio-http.ts` → `studio-http.ts`. New in step 1: `orchestrator/missions.ts` → `container-api/missions.ts`; `orchestrator/reserved-channel.ts` → `container-api/reserved-channel.ts`; `briefs-archive.ts` → `workstation-api/briefs-archive.ts`; `pilot-checks.ts` → `workstation-api/pilot-checks.ts` (deviation 1).

**`cli/lib/` → `workstation/src/…`**: `diagnostic.ts` → `ui/diagnostic.ts`; `hc.ts` → `services/herdr/hc.ts`; `sizing.ts` → `services/install/sizing.ts`; `laptop/answered.ts`, `host-line.ts`, `reading.ts`, `remote.ts`, `rpc-client.ts`, `state.ts` → `services/host/`; `laptop/ticket.ts` → `services/host/stack.ts`; `laptop/clone.ts`, `clones.ts`, `github-comments.ts`, `pr.ts`, `preview.ts`, `replay.ts`, `ship-plan.ts` → `services/git/`; `laptop/cloud.ts`, `host-steps.ts`, `inventory.ts`, `keys.ts`, `lima.ts`, `prereqs.ts`, `prereqs-install.ts`, `ssh-config.ts` → `services/install/`; `laptop/console.ts`, `machines.ts` → `services/herdr/`; `laptop/herdr-bar.ts` → `services/herdr/bar.ts`; `laptop/pick-ticket.ts` → `ui/pick-ticket.ts`. New in step 1: `laptop/paths.ts` → `services/install/paths.ts`; `laptop/pilot-deadline.ts` → `services/host/pilot-deadline.ts`; `laptop/help.ts` → `ui/help.ts`.

**`cli/lib/commands/` → `workstation/src/commands/…`**: `add.ts` → `project/add.ts`; `agents.ts`† → `project/agents.ts`; `answer.ts`, `cancel.ts`, `retry.ts` → `ticket/workflow/`; `call.ts` → `call.ts`; `cloud.ts`, `destroy.ts`, `hosts.ts`, `init.ts`, `install.ts`, `remove.ts`, `start.ts`, `update.ts` → `machine/`; `comments.ts`, `fetch.ts`, `preview.ts`, `ship.ts`, `sync.ts` → `git/`; `connect.ts` → `project/connect-studio.ts`; `hc-via.ts` → `team/hc-via.ts`; `pilot-messages.ts` → `pilot/messages.ts`; `pilot.ts`† → `pilot/open.ts`; `project.ts` → `project/project.ts`; `ticket-prs.ts` → `ticket/prs.ts`; `gestures.ts`, `tickets.ts`, `briefs.ts`, `team-laptop.ts` → cut in step 2a (its table, with `briefs/index.ts` → `briefs/index.ts` and `team-laptop/index.ts` → `team/index.ts`, deviation 4).

New in step 2a: `commands/ticket/workflow/options.ts` → `commands/ticket/workflow/options.ts`; `laptop/briefs-local.ts` → `services/briefs/local.ts`.

**`cli/lib/commands/` → `host/src/commands/…`**: `api.ts` → `internal/api-serve.ts`; `notify.ts`, `hc-exec.ts`, `upload-pack.ts` → `internal/`; `setup.ts`, `egress.ts`† → `runtime/`; `list.ts`, `stop.ts`, `delete.ts`, `resolve.ts` → `runtime/` (decision 1); `completion.ts`† → `completion.ts`; `relay.ts` → `contributor/src/commands/relay.ts`; `team.ts`, `image.ts` → cut in step 2b (its table). New in step 1: `pilot-host.ts` → `pilot.ts`.

**`cli/lib/api/` → `host/src/container-api/`**: same names; `protocol.ts` → `limits.ts`. **`cli/lib/rpc/` → `host/src/workstation-api/`**: same names; `gestures.ts` → `ticket-workflow.ts`. **`cli/lib/relay/` → `contributor/src/relay/`**: same names.

**`cli/lib/orchestrator/` → `containers/control/src/…`**: `brief-change.ts`, `channel.ts`, `fixes.ts`, `instruction.ts`, `problems.ts`, `rule.ts`, `tick.ts` → `orchestrator/`; `host.ts`† → `orchestrator/host-client.ts`; `human-client.ts` → `human-client.ts`; `studio.ts` → `studio/bridge.ts`; `studio-briefs.ts`, `studio-export.ts`, `studio-publish.ts`, `studio-subtasks.ts` → `studio/briefs.ts`, `export.ts`, `publish.ts`, `subtasks.ts`; `studio-credential.ts` → gone (decision 6). **`cli/lib/tickets/`**: `connector.ts`, `header.ts`, `markdown-base.ts`, `spawn.ts` → `tickets/`; `protocol.ts` → `tickets/adapter-protocol.ts`; `studio-outbox.ts` → `studio/outbox.ts`. `cli/lib/pilot-transcript.ts` → `containers/control/src/pilot-transcript.ts`.

**Gone in step 3:** `cli/lib/side.ts`.

## Annex B — the crossings today

156 imports cross a future boundary (measured on `origin/main` at 8f57a5e with this plan's table): 46 from `cli/forge.ts` (every command; step 3), the other 110 removed by step 1. By task: 1a.2 — the importers of `orchestrator/host.ts`'s types, `team-laptop.ts` → `INSTRUCTION_MAX`, `project-provision.ts` → `HUMAN_SOCKET` (`reserved-channel.ts`); 1a.3 — the importers of `readStudioCredential`; 1a.4 — `rpc/reads.ts` → `stackOf`; 1a.5 — the importers of `isConversationId`/`isConversationText`; 1b.1 — the importers of `paths.ts`, and `relay/client.ts`; 1b.2–1b.3 — `pilot-deadline.ts` and `commands/pilot.ts`; 1b.4 — the brief set's; 1b.5 — `commands/agents.ts`, `commands/provision.ts` → token names; 1b.6 — `team.ts`'s types (3), `cloneDir`, `refreshOriginMirror`; 1b.7 — `help.ts` → `side.ts`, `completion.ts` → `containers.ts`. The test's output on the first run is attached to PR 1a.

## Annex C — the tests and their destination

Destination rule: a test that imports one project (and `shared`) goes to `<project>/tests/` under the same name; one that imports two projects, every integration test, and the tests of the repository itself stay in the root `tests/`. Computed from today's imports, with the cuts of steps 1 and 2 applied.

- **`host/tests/`**: `agent-settings`, `allowlist`, `api-access`, `api-journal`, `api-protocol`, `api-server`, `branch-records`, `briefs`, `briefs-changes`, `briefs-transfer`, `config`, `containers`, `converge`, `dotenv`, `egress-attach`, `egress`, `hc-session`, `host`, `image`, `incus`, `list`, `mirror`, `mission-lock`, `notify`, `objects`, `project-config`, `project-provision`, `project-write`, `project`, `provision`, `proxy`, `protocol`, `reference-kit`, `repo-base`, `resolve`, `rpc-actions`, `session`, `setup`, `stop-delete`, `strict`, `team-command`, `team-memory`, `upload-pack`, `wip`, `worktrees` (`.test.ts`); `contract/agents-mirror`, `contract/git`, `contract/lfs`, `contract/hostile-git` → `host/tests/contract/`; `memory-watchdog.test.ts` → `host/tests/` (it tests `host/ansible/roles/forge_memory_watchdog/files/memory-watchdog.ts`); `lib/fake-host.ts` → `host/tests/lib/`; shell: `test-lima-files.sh`, `test-vm-test.sh`.
- **`workstation/tests/`**: `agents-command`, `answer`, `cancel`, `cloud`, `comments`, `connect`, `console-engine`, `console-install`, `console-screen`, `console-screen-gestes`, `destroy`, `diagnostic`, `fetch`, `forge-mod`, `gestures`, `hc`, `herdr-bar`, `hosts-command`, `install`, `laptop-clone`, `laptop-clones`, `laptop-cloud`, `laptop-github-comments`, `laptop-host-steps`, `laptop-inventory`, `laptop-keys`, `laptop-lima`, `laptop-pr`, `laptop-prereqs`, `laptop-remote`, `laptop-replay`, `laptop-ship-plan`, `laptop-ssh-config`, `laptop-state`, `laptop-ticket`, `machines`, `pick-ticket`, `prereqs-install`, `preview`, `project-command`, `remove`, `retry`, `rpc-client`, `ship`, `sizing`, `start`, `sync-command`, `team-laptop`, `ticket-prs`, `tickets-command`, `update` (`.test.ts`); `console-fixture.ts`.
- **`containers/control/tests/`**: `orchestrator-fixes`, `orchestrator-host`, `orchestrator-main`, `orchestrator-preparation`, `orchestrator-rule`, `orchestrator-tick`, `orchestrator-ticket-new`, `pilot-actions-agents`, `pilot-transcript-codex`, `pilot-transcript-opencode`, `studio-export`, `studio-import`, `studio-publish`, `studio-receipt`, `studio-subtasks`, `tickets-conformance`, `tickets-header`, `tickets-markdown-base`, `tickets-protocol`, `tickets-spawn` (`.test.ts`); `lib/connector-conformance.ts` → `containers/control/tests/lib/`.
- **`shared/tests/`**: `context`, `ipv4`, `orchestrator-links`, `orchestrator-merged`, `orchestrator-waiting`, `prompt`, `shell`, `table`, `tickets-model`, `validate`, `verdicts` (`.test.ts`); shell: `test-forge-shim.sh` (the launcher).
- **`containers/common/tests/`** (shell): `test-claude-container-settings.sh`, `test-claude-onboarding-state.sh`, `test-forge-agent.sh`, `test-pre-bash.sh`.
- **`contributor/tests/`**: `relay-client`, `relay-github`, `relay-main`, `relay-publish`, `relay-replay`, `relay-serve`, `relay-text` (`.test.ts`).
- **root `tests/`**: two projects — `agent-files` (host, control), `api-missions` (host, control), `briefs-command` (workstation, host), `hc-transport` (workstation, host), `orchestrator-channel` (control, host), `pilot` (workstation, host), `pilot-messages` (workstation, host, control), `studio-briefs` (control, host), `studio-config` (control, host), `completion` (host, workstation: the workstation's copy, deviation 7), `paths` (host, workstation, contributor: the agreement of the copied formulas, PR 1b), `init` (workstation, host: `pilot-host.ts`, Task 1b.3); the programs and the repository — `e2e`, `forge-help`, `forge-team`, `fake-incus`, `supply-chain`, `contract/retrieval`, `import-rule`; `integration/` whole (`lib.ts`, `project-lib.ts` included); `lib/` whole (`fake-context`, `fake-incus`, `fake-incus-bin`, `fake-known-hosts`, `fake-rpc`, `control-fixture`, `git-layout`, `host-git`, `hostile-repo`; decision 2) except `fake-host.ts` and `connector-conformance.ts`, which serve one project; `fixtures/`; shell: `test-git-hooks.sh`, `test-secrets-scan.sh`, `test-secrets-triage.sh`.
- **gone with their code**: `orchestrator-imports.test.ts` (step 1a, replaced by `import-rule.test.ts`), `side.test.ts` (step 3a).

The final list is regenerated by the script of Task 4.1 from the imports at the time of the move; the PR shows its diff against this annex. Updated on 2026-12-09, before step C: `completion`, `paths` and `init` import two projects since steps 1b and B, and stay in the root `tests/` (design §9).
