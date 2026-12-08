# Sub-projects: the plan

> **For agentic workers:** REQUIRED SUB-SKILL: use superpowers:executing-plans (inline) or superpowers:subagent-driven-development to implement this plan task by task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** the repository becomes one folder per place the code runs (`workstation/`, `host/`, `containers/{common,control,executor}/`, `shared/`, `contributor/`), with two programs (`forge`, `forge-host`), one file per sub-command, and an import rule that a test holds. Nothing else changes, except the four changes named in §7 of the design.

**Architecture:** approach B of the design: cut files in place first (steps 1 and 2), then the second program (step 3), then one pull request that only moves (step 4), then packaging (step 5) and pages (step 6). From step 1 on, a test gives each current file its future path and checks every import against it, so the move in step 4 is the table carried out.

**Tech stack:** TypeScript run by Node 24 (type stripping), pnpm, zod (only under `shared/src/workstation-api/`), Ansible, bash.

**Spec:** `docs/superpowers/specs/2026-12-08-sub-projects-design.md` and its annex `docs/superpowers/specs/2026-12-08-sub-projects-file-map.md` (the map). The map wins on a path, the design on a rule. Paths of the map, names of folders and programs, §7 and the list of critical files are not decided here: where the code does not fit them, this plan says so in "Map and code" and asks (questions at the end).

**Starts after:** the maintainer's OK on this plan and the answers to the questions at the end. Each pull request starts from an up-to-date `origin/main`, after the previous one is merged (the relay refuses stacked tasks).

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
2. **`forge update` across the move** (step 4): the deployed commit is before the move, the checkout after it. Without care, every renamed file of `host/ansible/` reads as "outside the deployment" and `forge update` asks for a full `forge install`. Task 3b.3 makes the comparison ignore pure renames before the move; recette after step 4.
3. **The control converged across the layout change** (step 3b): an old `/opt/forge/lib/` and `/opt/forge/orchestrator.ts` left beside the new files would make `forge-orchestrator` run old code or fail. Task 3b.2 removes them and tests the second converge; integration test on my VM.
4. **The hook of the dev machine** (step 4): `.claude/settings.json` runs `container/pre-bash.sh`, which moves to `containers/common/pre-bash.sh`. A wrong path disables a guard. Task 4.3 checks the hook still blocks a `git push` to `main` after the move.
5. **The program name through links** (steps 3 and 4): `~/.local/bin/forge → <checkout>/cli/forge → ../workstation/forge → ../shared/launcher.sh`, and on the host `/usr/local/bin/forge → …/host/forge-host`. The launcher must run `forge-host` for the host's `forge` link and `forge` on the workstation, and keep `FORGE_INVOKED_AS` the first path. `tests/test-forge-shim.sh` gains one case per chain (Tasks 3a.2 and 4.3).

---

## Map and code: where they do not agree

Each line: what the map or the design assumes, what the code does, my proposal. Those that touch a path, a name or §7 are also questions at the end.

1. **`briefs-transfer.ts`**: the map gives "writing an archive" to `shared` and "receiving" to the host. But `forge briefs pull` also receives: it unpacks the host's archive through `receiveSet` into a scratch store (`cli/lib/commands/briefs.ts:187`). Proposal: the hardened tar reader goes to `shared/src/workstation-api/briefs-archive.ts` as `unpackArchive`, beside `writeArchive`; the host's `receiveSet` keeps the store logic (leftovers, set aside, Pilot marks, `recordChange`) on top of it; `pull` calls `unpackArchive` directly. Same checks, same messages (question 8).
2. **`forge briefs` with no sub-command** lists the host's sets (`listCommand`, `cli/lib/commands/briefs.ts:39`). The map has `push`, `pull`, `show` only. Proposal: `workstation/src/commands/briefs/list.ts` (question 9).
3. **`diagnostic.ts`** is in `workstation/src/ui/` in the map, but `cli/forge.ts` wraps every command in `runWithDiagnostic`, host commands included: `forge team status --json` on the host ends its stderr with a diagnostic line that the workstation reads back (`isDiagnostic`, `team-laptop.ts`). Proposal: the line's format (`UsageError`, `FailureCode`, `diagnosticLine`, `readDiagnostic`, `isDiagnostic`) goes to `shared/src/workstation-api/envelope.ts`; `forge-host.ts` gets its own small runner with today's exit codes (question 3).
4. **`help.ts`**: on the workstation, `forge help host` and `forge help internal` print the host's lists today, and the `internal` list mixes both programs (`hc-via`, `call`, `pilot send` are the workstation's). Cutting the file as the map says changes `forge help host` on the workstation (question 4).
5. **`commands/completion.ts`**: the map cuts it in two, but there is one command today, the same on both sides: it prints a script that completes the host's commands (`setup stop delete list …`), and `completion repos` asks Incus. On the workstation it prints that script with the workstation's path (question 5).
6. **`studio-credential.ts`**: the design says only "the path of the Studio token file" crosses; the code has no path there. The host runs the whole `readStudioCredential` to check the token file before pushing it (`project-provision.ts:139`, `studio-write.ts:80`), and the control runs it to read it. Proposal: `readStudioCredential` goes to `shared/src/studio-http.ts` (provisional, like the rest of the Studio); the map's `containers/control/src/studio/credential.ts` is not created (question 6).
7. **`pilot-notice.ts`**: the map describes it as "the fixed line typed in the Pilot's terminal". The file holds the delivery receipts (`noticeReceipt`, `noticeProblem`, `PEER_COMMENT_BATCH`, `PilotDelivery`); the fixed line is `PILOT_INSTRUCTION` in `cli/lib/pilot.ts`. Proposal, following §5 ("the fixed lines of `pilot-notice.ts`" to `shared`): `noticeProblem`, `PEER_COMMENT_BATCH` and `PilotDelivery` go to `shared/src/workstation-api/pilot-diagnostics.ts`; `noticeReceipt` stays in the host's `pilot-notice.ts`. No question: the map's path is kept.
8. **The control's copy and the move**: the host copies `cli/orchestrator.ts`, `cli/lib/orchestrator/*` and `cli/lib/tickets/*` flat into `/opt/forge/lib/<folder>/` (`project-provision.ts:743-757`). After the move, the control's files import `../../../shared/src/…`, which that flat layout cannot resolve, so the move would break converge unless the move pull request also rewrites the copy. Proposal: step 3b makes the copy follow the repository's layout before the move (§7.2 says it will), so the move only changes its path literals (question 11).
9. **The relay's launcher**: rule 8 makes `forge-relay` a link to the one launcher, "which keeps today's two checks". Today `cli/forge-relay` checks Node only, and the relay's release has no `node_modules` (`ansible/roles/forge_relay/tasks/release.yml`): a zod check would stop the relay. Proposal: `forge-relay` joins the launcher in step 5, when the dependency check reads the program's own `package.json` (the contributor declares none) (question 12).
10. **The relay command on a host without `contributor/`**: the host program imports the relay command from `contributor/` (§7.4) and a host receives no `contributor/` (§7.2). A static import makes `forge-host` fail to start on every host. Proposal: the import becomes `await import(…)` inside `case "relay"`, and on a host without it `forge-host relay` says "forge relay runs on the contributor's dev VM" (exit 1) instead of today's relay error (question 13).
11. **`list`, `stop`, `delete`**: the design puts them under `host/src/commands/runtime/` (§7.3); the map draws them under `internal/` and notes "resolve.ts (to file under runtime/)" (question 1).
12. **Repository path literals**: §10 says the move changes "`git mv` and import paths only". The code also names repository paths as data, and the move must change them or the program breaks: `repoRoot()`'s depth (`paths.ts:25`), `container/…` (`agent-files.ts:58,73,91,188`, `api/access.ts:37`, `project-provision.ts:265`), `teams/reference` and its prompts (`reference-kit.ts:48`, `project-provision.ts:69,73`), `herdr/…` (`laptop/console.ts:49`, `commands/preview.ts:135`, `commands/install.ts:770`), `ansible/…` and `infra/` (`commands/install.ts:481,644,648`, `commands/image.ts:126`, `commands/update.ts:24-34`, `laptop/host-steps.ts:284`), `new URL("../pilot-transcript.ts", import.meta.url)` (`pilot.ts:175`, `rpc/pilot.ts:217`), the console engine's `../../../cli/forge` (`engine.ts:61`, unchanged since `cli/forge` stays), the root `package.json` scripts, `tsconfig.json`, `.github/workflows/ci.yml`, `.claude/settings.json`, the Ansible roles (`forge_users_repo_root`, `forge_users_cli_entrypoint`, the watchdog's path, `forge_relay_repo_root`), and the shell tests' `$(dirname "$0")/..`. Proposal: the move pull request changes import specifiers and these path literals, listed exhaustively in Task 4.2, nothing else; a script proves it (Task 4.4) (question 15).
13. **The prompts split in two folders**: `teams/reference/prompts/control.md` goes to `containers/control/pilot-prompt.md`, `executor.md` to `containers/executor/executor-prompt.md`, while `roles.json`, `agents/`, `skills/` go to `containers/common/`. `project-provision.ts:69,73` builds both prompt paths from one `referenceDir()`. Two path literals change in the move (`controlPrompt`, `executorPrompt` each name their own file); no logic change. No question.
14. **Test helpers**: `tests/lib/fake-context.ts` (used by about 120 tests of every project) imports `tests/lib/fake-incus.ts` (the host's Incus). They cannot follow one project. Proposal: `tests/lib/` stays at the root as the test kit of every project; the import rule holds for `src/` (question 2).
15. **Helpers of a multi-command file with no home in the map**: after cutting `commands/team.ts`, `gestures.ts` and `briefs.ts`, some helpers serve several sub-commands. Proposals in Task 2a/2b tables; the three without a map file are question 10.

---

## Step 1 — cut in place: two-sided files, wrong-way imports, the vocabulary (two pull requests)

Files stay where they are; a cut puts each half in a file of its own, at an in-place path chosen so that step 4 is one `git mv` per file. Where a half lands in a new in-place file, the table below names it and its future path.

**In-place files created in step 1:**

| In-place file (new) | Future path (map) | Holds |
|---|---|---|
| `cli/lib/orchestrator/missions.ts` | `shared/src/container-api/missions.ts` | the mission types of `orchestrator/host.ts`, `INSTRUCTION_MAX`, `HUMAN_SOCKET` |
| `cli/lib/briefs-archive.ts` | `shared/src/workstation-api/briefs-archive.ts` | the archive both ways, the set's bounds and names |
| `cli/lib/laptop/paths.ts` | `workstation/src/services/install/paths.ts` | the workstation's paths |
| `cli/lib/laptop/pilot-deadline.ts` | `workstation/src/services/host/pilot-deadline.ts` | `remotePilotEnv` |
| `cli/lib/laptop/help.ts` | `workstation/src/ui/help.ts` | the workstation's help |
| `cli/lib/laptop/completion.ts` | `workstation/src/commands/completion.ts` | depends on question 5 |
| `cli/lib/commands/pilot-host.ts` | `host/src/commands/pilot.ts` | `cmdPilot` (the host's `forge pilot`) |

In-place files that keep their path and become one side: `cli/lib/paths.ts` (host, `host/src/services/config/paths.ts`), `cli/lib/pilot-deadline.ts` (host, `host/src/services/sessions/pilot-deadline.ts`), `cli/lib/help.ts` (host, `host/src/services/help.ts`), `cli/lib/briefs-transfer.ts` (host, `host/src/services/briefs/receive.ts`), `cli/lib/commands/agents.ts` (workstation), `cli/lib/commands/pilot.ts` (workstation, `workstation/src/commands/pilot/open.ts` + `send.ts` in step 2a), `cli/lib/commands/completion.ts` (host), `cli/lib/orchestrator/host.ts` (control, `containers/control/src/orchestrator/host-client.ts`). `cli/lib/orchestrator/studio-credential.ts` disappears (question 6). `cli/forge.ts` and `cli/lib/side.ts` stay two-sided until step 3: they are the only entries of the import rule's pending list after PR 1b.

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
- (e) `PENDING: [importer, target][]`: the crossings not yet cut, allowed while listed. The test fails if a listed crossing is no longer in the code, so the list only shrinks. In PR 1a it holds the crossings PR 1b removes (generated by the test's own walk, then frozen); after PR 1b, only those of `cli/forge.ts` and `cli/lib/side.ts`; after step 3, it is gone.

The specifier regex is the one of `orchestrator-imports.test.ts` (it already reads `import type`, `export … from` and `import()`).

- [ ] **Step 1:** write the test with the table and `PENDING` empty; run `node --test tests/import-rule.test.ts`: it fails and lists 156 crossings (110 outside `cli/forge.ts`), those of "Annex B".
- [ ] **Step 2:** put into `PENDING` every crossing that PR 1b removes, and those of `cli/forge.ts`/`side.ts`; leave out those Tasks 1a.2 to 1a.5 remove: the test still fails on exactly those.
- [ ] **Step 3:** delete `tests/orchestrator-imports.test.ts`. Commit after Task 1a.5 makes the test pass.

#### Task 1a.2: `orchestrator/host.ts` — the contract out, the client stays

**Files:** create `cli/lib/orchestrator/missions.ts`; modify `cli/lib/orchestrator/host.ts`, `cli/lib/api/protocol.ts`, `cli/lib/orchestrator/human-client.ts`, and the importers below.

- To `missions.ts` (shared, the contract between a container and the host), unchanged: `MissionKind`, `MissionSpec`, `MissionFiles`, `HeldMission`, `SessionState`, `ExecutorStatus`, `QaDefect`, `QaReport`, `DoneEvent`, `AskEvent`, `HostEvent`, `StackBranch`, `StackState` (today `host.ts:43-101`, with the `BriefLink` import they need from `./links.ts`); `INSTRUCTION_MAX` (from `api/protocol.ts:11`, which re-imports it); `HUMAN_SOCKET` (from `human-client.ts:10`, which re-imports it; question 7).
- Stays in `host.ts` (control): `KINDS`, `HostApi`, `BriefSynced`, `Refreshed`, `HostError`, `HostTimeout`, every `parse*`, `call`, `socketHost`; it imports the types from `./missions.ts`.
- Importers switched to `missions.ts`: `api/journal.ts`, `api/missions.ts`, `commands/team.ts` (`HeldMission`), `rpc/reads.ts`, `orchestrator/verdicts.ts` (`QaReport`), `orchestrator/instruction.ts`, `orchestrator/rule.ts`, `orchestrator/tick.ts` (its types; `HostError`, `HostTimeout`, `HostApi` stay from `host.ts`), `project-provision.ts` (`HUMAN_SOCKET`), `commands/team-laptop.ts` (`INSTRUCTION_MAX`).
- Tests: `tests/orchestrator-host.test.ts`, `orchestrator-tick.test.ts`, `api-missions.test.ts`, `orchestrator-channel.test.ts` — import paths only.

#### Task 1a.3: the Studio credential

**Files:** modify `cli/lib/orchestrator/studio-http.ts`; delete `cli/lib/orchestrator/studio-credential.ts`; modify `studio.ts`, `studio-briefs.ts`, `studio-publish.ts`, `project-provision.ts`, `studio-write.ts`.

`readStudioCredential(path: string): string` moves whole into `studio-http.ts` (question 6). Its test cases follow (import path).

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

**Recette 1a (the maintainer):** nothing beyond CI; a converge on a real host is optional (the control receives one more file, `missions.ts`).

### PR 1b — `agent/sub-projects-1b`: the two-sided files

#### Task 1b.1: `paths.ts`

**Files:** create `cli/lib/laptop/paths.ts`; modify `cli/lib/paths.ts`, `cli/lib/relay/paths.ts`, `cli/lib/relay/client.ts`, and importers.

- Workstation half (`laptop/paths.ts`): `forgeHome`, `forgeCommand`, `repoRoot` (its own depth: `cli/lib/laptop/` is three levels down), `herdrAppDir`, `herdrAppModsDir`, `configPath`, `laptopStateDir`, `laptopDataDir`, `sshDir`, `limaHome`, `mirrorsDir` (read by `forge destroy` to tell a host on the same machine), and the private `configDir`, `dataDir`.
- Host half (`paths.ts`): `forgeHome`, `forgeCommand`, `repoRoot`, `workspacesDir`, `memoriesDir`, `configPath`, `allowlistPath`, `herdrConfigPath`, `orchestratorDataDir`, `apiDataDir`, `apiRuntimeDir`, `mirrorsDir`, `mirrorPath`, and the private `configDir`, `dataDir`.
- The formulas that both halves hold (`forgeHome`, `configDir`, `dataDir`, `configPath`, `mirrorsDir`, `forgeCommand`, `repoRoot`) are copied, not shared: each program owns its paths, and the map has no shared paths file. Same environment variables, same defaults.
- Contributor: `relay/client.ts:17` reads `join(dirname(configPath()), "relay.json")`; `relay/paths.ts` gains `relayClientConfigPath()` with the same formula, so `contributor` imports neither half.
- Importers by side: workstation — `commands/briefs.ts`, `cloud.ts`, `destroy.ts`, `install.ts`, `preview.ts`, `update.ts`, `laptop/console.ts`, `herdr-bar.ts`, `lima.ts`, `machines.ts`, `ssh-config.ts`, `state.ts`; host — every other importer of "Annex B".
- Tests: `paths.test.ts` keeps testing the host half; `laptop-state.test.ts`, `hc.test.ts`, `team-laptop.test.ts` import the workstation half; `stop-delete`, `upload-pack`, `protocol`, `team-command`, `contract/hostile-git`, `integration/incus`, `integration/lib` the host half. Import paths only.

#### Task 1b.2: `pilot-deadline.ts`

**Files:** create `cli/lib/laptop/pilot-deadline.ts`; modify `cli/lib/pilot-deadline.ts`, `cli/lib/pilot-diagnostics.ts`.

- To `pilot-diagnostics.ts` (shared, the Pilot's contract across SSH): `PILOT_CLOCK_FAILURE`, `PILOT_CLOCK` (today's `CLOCK` argv), `readHostClock(result: ExecResult): { boot: string; ms: number } | null` (today's `hostClock` without its `throw`: `null` where it threw), `pilotDeadlineFromEnv(): number | undefined` (today's `engineDeadline`). `ExecResult` comes from `context.ts` (shared).
- Workstation half: `remotePilotEnv` and `monotonicMs`; it throws `new HostUnreachable(PILOT_CLOCK_FAILURE)` on `null`, as today.
- Host half: `hostUptimeMs`, `hostPilotDeadline`, `PROBE_MS`, `monotonicMs`; on `null` it throws `new PilotClockUnreadable(PILOT_CLOCK_FAILURE)`, a `ForgeError` subclass declared in `pilot-diagnostics.ts` (shared, so both runners can read it). Today the host threw `HostUnreachable` (a workstation class), which made `forge pilot` exit 2 on the host: `runWithDiagnostic` treats `PilotClockUnreadable` as it treats `HostUnreachable` (exit 2, code `unreachable` with `--json`) — one added `instanceof` in `diagnostic.ts`, no change of behaviour; `forge-host.ts`'s runner does the same in step 3. The tests of `pilot.test.ts` that pin the workstation's exit 2 on a bad clock (`:718`, `:747`) keep passing; no test pins the host's exit 2 today: a new one does, written and seen green before the cut, then kept green (`forge pilot T-3 --bounded-pilot` with `FORGE_SIDE=host`, a boot id set and a fake `cat` that fails → exit 2, `Error: pilot_host_unreachable: …`).

#### Task 1b.3: `commands/pilot.ts`

**Files:** create `cli/lib/commands/pilot-host.ts`; modify `cli/lib/commands/pilot.ts`, `cli/lib/pilot.ts`, `cli/lib/rpc/pilot.ts`, `cli/lib/pilot-diagnostics.ts`, `cli/lib/briefs-archive.ts` (created in 1b.4; do 1b.4 first if preferred), `cli/forge.ts`, `cli/lib/commands/init.ts`.

- To `pilot-diagnostics.ts` (shared): `PilotRefusal` (from `pilot.ts:28`; it extends `ForgeError` from `context.ts`), `checkPilotMessage` (from `rpc/pilot.ts:36`, reading `isConversationText` from `pilot-conversation.ts` and `printableText` from `printable.ts`), `PILOT_RUNNING` (from `commands/pilot.ts:23`: the host's exit code the workstation reads).
- To `briefs-archive.ts` (shared): `isBriefName` (from `rpc/pilot.ts:29`).
- Workstation (`commands/pilot.ts`): `USAGE`, `PilotOptions`, `freshArgs`, `briefArg`, `ticketArg`, `pilotStartupCommand`, `cmdPilotLaptop`, `cmdPilotSend`, `sendOutcome`.
- Host (`commands/pilot-host.ts`): `cmdPilot`, with its own copies of `USAGE`, `PilotOptions`, `briefArg`, `ticketArg` (eight lines; each program checks its own argv, as today both did through one file).
- `cli/forge.ts` imports `cmdPilot` from `pilot-host.ts`; `init.ts` keeps `PILOT_RUNNING` (now from `pilot-diagnostics.ts`) and `pilotStartupCommand`.
- Tests: `pilot.test.ts` and `init.test.ts` (dynamic imports of `commands/pilot.ts`: those of `cmdPilot` point at `pilot-host.ts`). Import paths only.

#### Task 1b.4: the brief set — `briefs-transfer.ts`, `briefs.ts`, `pilot-notice.ts`

**Files:** create `cli/lib/briefs-archive.ts`; modify `cli/lib/briefs-transfer.ts`, `cli/lib/briefs.ts`, `cli/lib/pilot-notice.ts`, `cli/lib/pilot-diagnostics.ts`, `cli/lib/commands/briefs.ts`, `commands/comments.ts`, `commands/team.ts`, `commands/project.ts`, `laptop/state.ts`, `herdr/console/engine/forge.ts`, `rpc/pilot.ts`, `rpc/reads.ts`, `api/missions.ts`, `briefs-changes.ts`.

- To `briefs-archive.ts` (shared, question 8): from `briefs-transfer.ts` — `BLOCK`, `MIB`, `META_MAX`, `refuse`, `Entry`, `text`, `octal`, `checksumOk`, `paxPath`, `readAt`, `entries`, `unpack`, `walkCheck`, `header`, `paxRecord`, `pad`, `writeArchive`, the types `SetDiff`, `SentFile`, and a new export `unpackArchive(archive: string, dest: string): void` = `openSync`, `entries`, `mkdirSync(dest, 0o755)`, `unpack`, `walkCheck`, `closeSync` (the four lines `receiveSet` runs today, lifted out); from `briefs.ts` — `BRIEF_BOUNDS`, `hashFile`, `listSet`; and `isBriefName` (Task 1b.3).
- Host (`briefs-transfer.ts`): `LEFTOVER_MS`, `dropLeftovers`, `diff`, `restoreAside`, `receiveSet` (calls `unpackArchive` where it ran those lines), `sendSet`, `confirmSent`, `listSets`, `Received`.
- `forge briefs pull` (`commands/briefs.ts:177-188`): `receiveSet(store, set, archive)` into a fresh scratch store becomes `unpackArchive(archive, join(store, set))` after the same `isSetName` check `receiveSet` made. In a fresh store, `receiveSet` did nothing else (no leftovers, nothing set aside, no Pilot marks, no `recordChange` since the set did not exist): same checks, same messages. `tests/briefs-command.test.ts`'s pull cases pin it.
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

- To `protocol/results.ts` (shared, "the result types of `commands/team.ts`"): `ProjectMemberStatus`, `TicketLine` (the `team status` one; same name, another module than `laptop/reading.ts`'s), `ProjectStatus`, and `OrchestratorState` (from `project-provision.ts:798`). Importers: `commands/team.ts`, `team-laptop.ts`, `rpc/reads.ts`, `engine/forge.ts`, `project-provision.ts`.
- `refreshOriginMirror` (`commands/team.ts:527`) moves to `project.ts` (host, "the names: the control, the executors, the mirrors"; it already imports `mirror.ts` and `repo-base.ts`). `rpc/pilot.ts` imports it from there: the `rpc/pilot.ts` ↔ `commands/team.ts` cycle and `rpc/reads.ts` → `commands/team.ts` go.
- `cloneDir` (`project-provision.ts:43`) moves to `project-config.ts` (shared). Importers: `project-provision.ts`, `rpc/pilot.ts`, `api/missions.ts`, `commands/project.ts`.

#### Task 1b.7: `help.ts`, `completion.ts`, `diagnostic.ts` (after questions 3, 4, 5)

**Files:** create `cli/lib/laptop/help.ts`, `cli/lib/laptop/completion.ts`; modify `cli/lib/help.ts`, `cli/lib/commands/completion.ts`, `cli/lib/diagnostic.ts`, `cli/lib/protocol/envelope.ts`, `cli/forge.ts`.

As proposed (answers may change it):

- `help.ts`: workstation half — `LAPTOP` and the workstation's part of `INTERNAL` (`hc-via`, `call`, the screen's gestures, `ticket <id> revision`, `pilot send`, `pilot messages`); host half — `HOST` and the host's part of `INTERNAL` (`api serve`, `notify`, `upload-pack`, `hc-exec`, `image commit`, `completion repos`, `team …`, `relay …`). Until step 3, `cli/forge.ts`'s `help` case assembles `internal` from both halves, so `forge help internal` prints today's text on both sides; question 4 decides what step 3 prints.
- `completion.ts`: today's file stays the host's; the workstation's copy per question 5. Until step 3, `cli/forge.ts` calls the side's own.
- `diagnostic.ts`: `UsageError`, `FailureCode`, the line's format and `readDiagnostic`, `isDiagnostic` to `envelope.ts` (question 3); `VersionMismatch`, `runWithDiagnostic`, `failureOf`, `protocolFailure` stay (workstation). Step 3 gives `forge-host.ts` its own runner.

- [ ] **Run** `pnpm test`, `pnpm run check`; `import-rule.test.ts` passes with `PENDING` reduced to the crossings of `cli/forge.ts` and `cli/lib/side.ts`.
- [ ] **Integration** on my VM: `FORGE_INTEGRATION=1 pnpm run test:integration`; `forge briefs push`/`pull` against the Lima test host (the archive code moved).
- [ ] **Commit** per task: `refactor: les chemins de chaque côté`, `refactor: l'échéance du Pilote, ce que lit chaque côté`, `refactor: forge pilot coupé en deux, le geste de l'hôte à part`, `refactor: l'archive des briefs partagée, la réception reste à l'hôte`, `refactor: forge agents, l'affichage d'un côté, la lecture de l'autre`, `refactor: les types de team status et les petits partages de §5`, `refactor: l'aide, la complétion et la ligne de diagnostic de chaque côté`.

**Recette 1b:** `forge briefs push` and `pull` on a real macOS workstation (my VM is Linux, the archive is written by the workstation); `forge agents` and `forge agents models` against a host with Codex and OpenCode logins (I have none to test `codexModels`/`opencodeModels` with).

---

## Step 2 — cut in place: one file per sub-command (two pull requests)

In-place folders mirror the future ones so that step 4 is one `git mv` per file. Folders whose future name collides with the other program's (`team/`) get a project suffix in place. Each new file is added to `FUTURE` of `import-rule.test.ts`, and the cut file's line is removed. Each sub-command's function keeps its name and signature; `cli/forge.ts` imports each one from its file. A helper used by one sub-command goes with it; one used by several goes where the tables say.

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
| `cli/lib/commands/briefs/push.ts` | `workstation/src/commands/briefs/push.ts` | `briefs.ts` | `push` |
| `cli/lib/commands/briefs/pull.ts` | `…/briefs/pull.ts` | `briefs.ts` | `pull` |
| `cli/lib/commands/briefs/show.ts` | `…/briefs/show.ts` | `briefs.ts` | `show` |
| `cli/lib/commands/briefs/list.ts` | `…/briefs/list.ts` (question 9) | `briefs.ts` | `listCommand` |
| `cli/lib/commands/team-laptop/up.ts` | `workstation/src/commands/team/up.ts` | `team-laptop.ts` | `up`, `presentContainers`, `parseMembers`, `hasProject`, `teamReady` |
| `…/team-laptop/status.ts` | `…/team/status.ts` | `team-laptop.ts` | `status` |
| `…/team-laptop/assign.ts` | `…/team/assign.ts` | `team-laptop.ts` | `assign`, its `readStdin` (the instruction, `INSTRUCTION_MAX`) |
| `…/team-laptop/release.ts` | `…/team/release.ts` | `team-laptop.ts` | `release` |
| `…/team-laptop/sync.ts` | `…/team/sync.ts` | `team-laptop.ts` | `team sync` |
| `…/team-laptop/summary.ts` | `…/team/summary.ts` | `team-laptop.ts` | `summary`, `Summary` |
| `cli/lib/commands/pilot/send.ts` | `workstation/src/commands/pilot/send.ts` | `commands/pilot.ts` | `cmdPilotSend`, `sendOutcome` |

The other workstation commands are already one per file; the table of step 4 renames them (`commands/answer.ts` → `ticket/workflow/answer.ts`, `cancel.ts`, `retry.ts`, `ticket-prs.ts` → `ticket/prs.ts`, `pilot-messages.ts` → `pilot/messages.ts`, `commands/pilot.ts` → `pilot/open.ts`, `connect.ts` → `project/connect-studio.ts`, …). `cmdGesture`, `cmdBriefs`, `cmdTeamLaptop` disappear: each was a `switch` over the sub-commands, which moves to `cli/forge.ts` (where `cmdGesture`'s callers already name the kind).

Shared helpers of these commands:

| Helper | Home | Why |
|---|---|---|
| `request`, `sendRequest`, `said` (`gestures.ts`) | `cli/lib/laptop/answered.ts` (`services/host/answered.ts`: "what a command does with an answer") | used by the seven workflow files, `answer`, `cancel`, `retry`, `agents` |
| `bodyOf`, `revisionOf`, `byOf`, `gestureOf`, `GestureOptions` | proposal `answered.ts` too (question 10) | read the options of several workflow commands |
| `waitsFor`, `baseNote`, `stuckLines`, `guarded`, `ReadingOptions` (`tickets.ts`) | `cli/lib/laptop/reading.ts` (`services/host/reading.ts`) | `list` and `show` |
| `RECORD`, `recordPath`, `setName`, `readRecord`, `writeRecord`, `filesOf`, `checkBounds`, `BriefsOptions`, `USAGE` (`briefs.ts`) | no map file: proposal `workstation/src/services/briefs/local.ts`, in place `cli/lib/laptop/briefs-local.ts` (question 10) | `push`, `pull`, `show`, `list` |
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

`cli/lib/commands/team.ts` keeps `cmdTeam` until step 3 (the dispatch over 24 verbs, its option checks and `USAGE`); in step 3 it becomes the `team` case of `forge-host.ts` (`host/src/forge-host.ts` holds argv → command; a `team/` sub-folder has one file per verb, no `team.ts`). Same for `cmdImage`.

Shared helpers:

| Helper | Home |
|---|---|
| `requireRepository` | `cli/lib/project.ts` (`services/project/project.ts`) |
| `missionLabel`, `printTable` | `cli/lib/project.ts` (`converge` and `status` print the members) |
| `safeRef` | `cli/lib/branch-records.ts` (`services/git/branch-records.ts`: a ref read from a record) |
| `tellChange` | `cli/lib/briefs-changes.ts` (`services/briefs/changes.ts`) |
| `humanClient`, `humanGesture`, `requireTicketId`, `TICKET_MS` | `cli/lib/rpc/control.ts` (`workstation-api/control.ts`: "reach the control from the host"), beside `humanCall` — not merged with it |
| `readStdin` (host) | proposal `cli/lib/context.ts` (`shared/src/system/context.ts`: everything forge does to the outside world) (question 10) |
| `buildCommit`, `BUILD_INSTANCE`, `SOURCE_IMAGE`, `ansibleArgv`, `ImageOptions` (`image.ts`) | `image-build.ts`; `buildCommit` read by `image-commit.ts` from there would be a command importing a command: proposal `cli/lib/containers.ts` (`services/incus/containers.ts`, "the image stamp") |

Tests: `team-command.test.ts`, `image.test.ts`, `egress.test.ts`, `setup.test.ts` — import paths only.

- [ ] Same cycle as 2a; plus `FORGE_INTEGRATION=1 pnpm run test:integration` (converge, status, assign, briefs on the Lima host) and `ansible/tests/vm-test.sh --lima` (the image build).
- [ ] Commit per source file: `refactor: forge team (hôte), un fichier par verbe`, `refactor: forge image build et commit`, `refactor: forge egress et egress log`.

**Recette 2b:** none beyond CI and my VM's integration run.

---

## Step 3 — `forge-host` (two pull requests)

### PR 3a — `agent/forge-host`: the second program, the launcher, the callers

#### Task 3a.1: two entries

**Files:** create `cli/forge-host.ts`; modify `cli/forge.ts`; delete `cli/lib/side.ts`, `tests/side.test.ts`.

- `cli/forge-host.ts` (future `host/src/forge-host.ts`): argv → the host's commands: `setup`, `stop`, `delete`, `list`, `egress` (and `egress log`), `upload-pack`, `relay`, `team` (the host's 24 verbs), `api`, `rpc`, `notify`, `hc-exec`, `pilot` (the host's), `image build|commit`, `completion`, `help`. It keeps the option checks of `parseCommandLine` that concern these commands, word for word. Its runner: `Error: <message>` and exit 1 for a `ForgeError`, exit 2 for `PilotClockUnreadable`, the diagnostic line of `envelope.ts` with `--json` (question 3).
- `cli/forge.ts`: the workstation's commands only, `runWithDiagnostic` as today.
- The "wrong machine" sentences of `side.ts` stay: `forge-host` keeps `LAPTOP_COMMANDS` and answers `forge <cmd> runs on your laptop, in the agent-forge checkout.`; `forge` keeps `HOST_COMMANDS` and `FROM_HERE`, and the generic pointer becomes `ssh <host> forge-host <cmd>` (§7.1). `tests/side.test.ts` goes with `side.ts`; its two cases that pin these sentences become one test per entry in `tests/forge-help.test.ts` (new tests, named in the PR).
- `FORGE_SIDE` disappears. Tests that set it run the right entry instead (path of the spawned file only): `pilot.test.ts:441,724`, `api-missions.test.ts`, `api-server.test.ts`, `diagnostic.test.ts`, `e2e.test.ts`, `forge-help.test.ts`, `integration/lib.ts`, `integration/project-lib.ts`, `integration/incus.test.ts`, `integration/project.test.ts`, `integration/rpc.test.ts`.
- `import-rule.test.ts`: `PENDING` empties and goes; `cli/forge-host.ts` maps to `host/src/forge-host.ts`, `cli/forge.ts` to `workstation/src/forge.ts`.

#### Task 3a.2: the launcher

**Files:** create `cli/launcher.sh`; replace `cli/forge` and create `cli/forge-host` as links to `launcher.sh`; `cli/forge-relay` unchanged until step 5 (question 12); modify `tests/test-forge-shim.sh`.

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
| the completion's path | `cli/lib/commands/completion.ts:13` (`FORGE_BIN` → `cli/forge-host`); `complete -F _forge_completions forge forge-host` (question 14) |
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

- [ ] `pnpm test`, `pnpm run check`, `FORGE_INTEGRATION=1 pnpm run test:integration`, `ansible/tests/vm-test.sh --lima` (deploys the release: links, unit, watchdog, completion).
- [ ] **Older host, by hand on my VM:** a Lima host deployed from `origin/main` before this PR; the branch's workstation runs `forge tickets`, `forge fetch <ticket>`, `forge team status`, `forge pilot`, `forge team sync <repo>`, `forge call hello`: each prints the update sentence (exit as today for an unreachable verb). Then `forge update` on it: the deploy installs `forge-host`, and the same commands work. Outputs attached to the PR.

**Recette 3a:** `forge update` from the maintainer's macOS on their real host (the `uploadpack` lines of their real clones rewritten by the next `forge fetch`; Herdr App's machines still open, through `forge-host hc-exec`); the bash completion on the host for `forge` and `forge-host`; a hardware-key touch count unchanged for `forge fetch` (I have no hardware key).

### PR 3b — `agent/control-layout`: the control's copy follows the repository (question 11)

#### Task 3b.1: the copy by repository paths

**Files:** modify `cli/lib/project-provision.ts`, `cli/lib/rpc/control.ts:68`, `cli/lib/commands/team.ts:764` (its file after 2b), `tests/import-rule.test.ts`.

- `CONTROL_SOURCES: readonly string[]` (repository-relative): `cli/orchestrator.ts`, `cli/lib/orchestrator/`, `cli/lib/tickets/`. Each `.ts` file under them is copied to `${ORCH_DIR}/<its repository path>` (so `/opt/forge/cli/lib/orchestrator/tick.ts`). The folders are created with today's owner and mode (`project-provision.ts:785`).
- `HUMAN_CLIENT = `${ORCH_DIR}/cli/lib/orchestrator/human-client.ts``, exported; the two callers use it. The orchestrator's unit runs `${ORCH_DIR}/cli/orchestrator.ts`.
- `import-rule.test.ts` rule (d) reads `CONTROL_SOURCES` itself (imported from `project-provision.ts`): the copied set imports only `node:*` and the copied set.

#### Task 3b.2: the old layout goes

Converge removes `${ORCH_DIR}/lib` and `${ORCH_DIR}/orchestrator.ts` when present (`rm -rf` by argv in the control, as root, like today's `STUDIO_DIR` clean-up), then restarts `forge-orchestrator` as it does when a file changed.

- [ ] **Failing test** (`tests/project-provision.test.ts`): the fake Incus records the pushes under `/opt/forge/cli/…` and an `rm` of the old paths; the unit's `ExecStart` names `/opt/forge/cli/orchestrator.ts`. Then the code.
- [ ] Integration on my VM: converge a project converged before the PR; `forge-orchestrator` active, `/opt/forge/lib` absent, a ticket goes `todo` → `spec` through the channel; `forge ticket` and `forge answer` (the reserved channel, through `HUMAN_CLIENT`) work.

#### Task 3b.3: `forge update` reads renames as unchanged

`outsideDeploy` (`cli/lib/commands/update.ts:33`) lists `git diff --name-status -M <from> <to> -- ansible infra` and skips `R100` lines (a file moved without change), keeping today's filters on the others. Before the move this changes nothing (no renames in today's history of `ansible/`); after it, a host deployed before the move updates with `forge update` alone. Step 4 adds the new pathspecs (`host/ansible`, `contributor/infra`) beside the old ones, so that a rename from `ansible/x` to `host/ansible/x` is one `R100` line, skipped.

- [ ] **Failing test** (`tests/update.test.ts`): a fixture repository where `ansible/roles/base/x.yml` moves unchanged to `host/ansible/roles/base/x.yml` → `forge update` does not ask for `forge install`. Then the code.

**Recette 3b:** converge on the maintainer's real host (a project with the Studio bridge: `studio.json` stays at `${ORCH_DIR}/studio.json`, read by path from the unit's arguments).

---

## Step 4 — the move (one pull request, `agent/sub-projects-move`)

Announced to the other contributors before it is opened (the maintainer says when). Nothing in it but what Tasks 4.1 and 4.2 list.

#### Task 4.1: `git mv`, file by file

- Every `.ts` file: `git mv <key> <value>` of `FUTURE` (`import-rule.test.ts`). A script reads the table and prints the commands; the PR shows the script's run.
- Not TypeScript (from the map): `container/forge-agent`, `forge-team`, `settings.json`, `claude.json`, `opencode-status.js`, `pre-bash.sh` → `containers/common/`; `container/CLAUDE.md` → `containers/common/agent-instructions.md`; `teams/reference/roles.json`, `agents/`, `skills/` → `containers/common/`; `teams/reference/prompts/control.md` → `containers/control/pilot-prompt.md`; `teams/reference/prompts/executor.md` → `containers/executor/executor-prompt.md`; `ansible/` → `host/ansible/`; `infra/aws/` → `contributor/infra/aws/`; `herdr/console/` → `workstation/console/` (same names); `herdr/mods/forge/` → `workstation/console/forge-bar/`; `cli/launcher.sh` → `shared/launcher.sh`; `cli/forge` → `workstation/forge`, `cli/forge-host` → `host/forge-host`, `cli/forge-relay` and `cli/forge-relay.ts` → `contributor/forge-relay`, `contributor/src/forge-relay.ts`.
- One file added: `cli/forge`, a link to `../workstation/forge` (§7.1: `~/.local/bin/forge`, Herdr App's machines and the console name it).
- Tests, Annex C.

#### Task 4.2: the lines that change

Only these, in the moved files and the files listed:

1. Import specifiers (static, `import type`, `export … from`, `import()`), in `src/` and `tests/`.
2. Repository path literals, each listed: `paths.ts` and `laptop/paths.ts` `repoRoot()` depth; `forgeCommand()` defaults (`cli/forge` stays for the workstation, `host/forge-host` for the host); `agent-files.ts:58,73,91,188`, `api/access.ts:37`, `project-provision.ts:265` (`containers/common/…`, `agent-instructions.md`); `reference-kit.ts:48` (`containers/common`); `project-provision.ts:69,73` (the two prompts); `CONTROL_SOURCES` and `HUMAN_CLIENT` (`containers/control/src/`, and the `shared/src/` folders the control imports, Task 5b.3); `pilot.ts:175`, `rpc/pilot.ts:217` (`new URL(…)` of `pilot-transcript.ts`); `laptop/console.ts:12,49`, `commands/preview.ts:135`, `commands/install.ts:481,644,648,770` (`workstation/console/…`, `host/ansible/…`, `workstation/console/forge-bar`); `commands/image.ts:126`; `commands/update.ts:24-34` (both the old and the new pathspecs in the diff, Task 3b.3; `DEPLOYED` and `CLOUD_ONLY` under `host/ansible/`, `contributor/infra/`); `laptop/host-steps.ts:284`; `commands/completion.ts:13` (`FORGE_BIN`); `herdr/console/engine/cli.ts:6` and `engine.ts:61` (same depth after the move: verified, expected unchanged); `shared/launcher.sh` (`src/<name>.ts`, the root's depth).
3. Configuration: root `package.json` scripts (the test globs of every project: `{workstation,host,shared,contributor,containers/control}/tests/*.test.ts`, `tests/*.test.ts`, contract and integration paths, shell tests, `test:ansible`); `tsconfig.json` `include`; `.github/workflows/ci.yml` (Ansible paths); `.claude/settings.json` (`containers/common/pre-bash.sh`); `.ansible-lint`, `.betterleaksignore`, `.gitignore`, `.githooks/*` where they name a moved path; Ansible: `forge_users_repo_root: "{{ playbook_dir | dirname | dirname }}"`, `forge_users_cli_entrypoint: host/forge-host`, the watchdog's path, `forge_relay_repo_root`, the relay's entry; every shell test's `$(dirname "$0")/..`.
4. `import-rule.test.ts`: the table's keys become the new paths (the values are already them).

Not changed here: comments and docs that quote an old path (step 6).

#### Task 4.3: verify

- [ ] `pnpm install --frozen-lockfile`, `pnpm test`, `pnpm run check`, `FORGE_INTEGRATION=1 pnpm run test:integration`, `ansible/tests/vm-test.sh --lima` (with the new path, `host/ansible/tests/vm-test.sh --lima`).
- [ ] The hook: in a Claude Code session of this repository after the move, `git push origin main` is blocked by `containers/common/pre-bash.sh` (Review focus 4).
- [ ] The launcher chains: `~/.local/bin/forge` → `cli/forge` → `workstation/forge` runs `workstation/src/forge.ts`; on the Lima host `/usr/local/bin/forge` runs `forge-host`.

#### Task 4.4: prove the move

- [ ] `git diff -M --stat origin/main...HEAD` shows every moved file as `{old => new}`, and `git diff -M --name-status origin/main...HEAD` has only `R` lines, plus `A cli/forge` and the `M` of the configuration files of Task 4.2 (3).
- [ ] Every `R` line has a similarity of 90 % or more (`R090`+); the PR lists those under 100 %.
- [ ] A script checks every changed line of a renamed file: it matches an import specifier (`from "…"`, `import("…")`, `import "…"`) or is one of the literals of Task 4.2 (2), by file and line; the script prints nothing else. Its output is in the PR.

**Recette 4:** a contributor's rebase over the move (their branch from before, `git rebase origin/main`: git follows the renames); `forge update` from macOS onto a host deployed before the move (Review focus 2); Herdr App's machines and the console after `forge update` (the paths they store go through `cli/forge`); `forge install` of a fresh Lima host from macOS.

---

## Step 5 — packaging (two pull requests)

### PR 5a — `agent/sub-projects-packages`: a `package.json` per project

- `workstation/`, `host/`, `containers/control/`, `shared/`, `contributor/` each get a `package.json`: `"private": true`, `"type": "module"`, `"license": "AGPL-3.0-only"`, their scripts (`test:unit`: `node --test tests/*.test.ts`; `test:contract` where `tests/contract/` exists; `test:bash` where shell tests are). `shared` declares `zod` (`4.6.7`, exact, as today); the others declare no dependency (imports between projects are relative paths, not packages). `typescript` and `@types/node` stay root `devDependencies`.
- `pnpm-workspace.yaml` gains `packages:` (the five folders); its supply-chain settings are untouched. `pnpm-lock.yaml` regenerated: the PR shows its diff is the importers only (no version changes).
- Root `package.json`: `test`, `test:unit`, `test:contract`, `test:bash` run every project then the root `tests/` (`pnpm -r --workspace-concurrency=1 run <script> && node --test tests/*.test.ts`); `test:integration`, `check`, `test:ansible` keep their names.
- One root `tsconfig.json` (design §11: left to the builder; one file keeps `pnpm run check` one command); the console keeps its own.
- `import-rule.test.ts` drops the table: a file's project is its first folder (two for `containers/…`); rules (b) to (d) unchanged.
- The launcher's dependency check reads the program's project `package.json` (`dependencies`, through `node -e`, Node being checked first) and checks each under the root `node_modules`. `forge-relay` becomes a link to `shared/launcher.sh` (question 12): its project declares nothing, so it checks nothing, as today.
- [ ] `pnpm install --frozen-lockfile` on a clean clone, `pnpm test`, `pnpm run check`, integration, vm-test.

### PR 5b — `agent/host-receives`: what each machine receives

#### Task 5b.1: `forge_users` chooses the projects

- `forge_users_projects` (defaults: `[host, containers, shared]`); `contributor.yml` sets `[host, containers, shared, contributor]` for the dev VM (it imports `site.yml`, so the same role runs).
- The archive: `git archive HEAD -- package.json pnpm-workspace.yaml pnpm-lock.yaml {{ forge_users_projects }}` (today: `HEAD` whole, `tasks/forge.yml:65-72`).
- The dependencies on the controller: `pnpm install --prod --frozen-lockfile --config.node-linker=hoisted --filter "./<project>"…` for each received project that has a `package.json`. **Measured first** on my VM: whether pnpm accepts a workspace whose `workstation/` and `contributor/` are absent with `--frozen-lockfile`. If it refuses, I stop and ask (the fallback I would propose: archive the whole tree, install filtered, then remove the folders not received before packing the release).
- `forge update` chooses through the same variable: it runs the same playbook (`site.yml`, or `contributor.yml` for a cloud host) with `--tags forge-deploy`; no change in `update.ts`.
- The verify tests (`host/ansible/tests/verify/forge_users.yml`) check that a host's release has `host/`, `containers/`, `shared/`, no `workstation/`, and `contributor/` only on the dev VM.

#### Task 5b.2: the relay

`forge_relay`'s archive (`tasks/release.yml:89-99`): `contributor shared` and the root files; no `pnpm install` (none today; the contributor declares no dependency).

#### Task 5b.3: what the control receives

No `node_modules` and no `package.json`: `CONTROL_SOURCES` is `containers/control/src/` and the `shared/src/` folders it imports (`ticket/`, `container-api/`, and those the import walk finds; never `workstation-api/`, which holds zod), copied at their repository paths under `/opt/forge`, run by the image's `/usr/bin/node`. Rule (d) of `import-rule.test.ts` checks the walk: from `orchestrator.ts` and `human-client.ts`, every import resolves inside `CONTROL_SOURCES`, and no file there imports a bare specifier.

#### Task 5b.4: the relay command on a host

`forge-host.ts` loads the relay command by `await import("../../contributor/src/commands/relay.ts")` inside `case "relay"`; when the folder is absent, `forge relay runs on the contributor's dev VM` (exit 1) (question 13). Test: `tests/forge-help.test.ts` with a copy of the tree without `contributor/`.

- [ ] `ansible/tests/vm-test.sh --lima` (a plain host); `FORGE_INTEGRATION=1 pnpm run test:integration`; on my dev VM, a redeploy of its own release through `contributor.yml` is not run (it would replace the release I work from): the verify test runs on the Lima host with `forge_users_projects` set as `contributor.yml` sets it.

**Recette 5:** `forge update` on the maintainer's dev VM (`forge cloud start`, `contributor.yml`): `forge relay read` works there; `forge cloud rebuild-relay` (the relay's release from `contributor/` and `shared/`); `forge update` on a plain host: no `workstation/` in `/opt/agent-forge/current/`.

---

## Step 6 — the pages (one pull request, `agent/sub-projects-pages`)

- `README.md` (human: what it does, where it runs, whom it trusts, what crosses its boundary, its critical files from §8, word for word) in `workstation/`, `host/`, `containers/common/`, `containers/control/`, `containers/executor/`, `shared/`, `contributor/`.
- `CLAUDE.md` (agent, short: read the README; what may be imported; which tests to run; a critical file in the report needs a human review) and `AGENTS.md` (one line pointing to it) in `workstation/`, `host/`, `containers/control/`, `shared/`, `contributor/` (the map gives none to `common` and `executor`).
- Root `CLAUDE.md` rewritten around the map: common rules (git, security, documentation), one pointer per project; root `AGENTS.md`. `CONTRIBUTING.md` gains §3's rules.
- `docs/`: every path quoted; the comments in code and Ansible that quote an old path (the greps of Task 4.2 over comments).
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
| 3a | `forge update` from macOS on the real host; real clones' `uploadpack` rewritten by `forge fetch`; Herdr App's machines (`forge-host hc-exec`); bash completion of `forge` and `forge-host` on the host; hardware-key touches unchanged |
| 3b | converge on the real host with the Studio bridge |
| 4 | a contributor's rebase over the move; `forge update` across the move from macOS; Herdr App and the console after it; `forge install` of a fresh Lima host from macOS |
| 5 | `forge update` on the dev VM (`contributor.yml`) and `forge relay read`; `forge cloud rebuild-relay`; a plain host's release without `workstation/` |
| 6 | reading the READMEs |

---

## Questions for the maintainer

Each with my proposal; nothing in them is decided by this plan.

1. **`list`, `stop`, `delete`, `resolve`**: `host/src/commands/runtime/` (design §7.3) or `internal/` (the map's drawing)? Proposal: `runtime/`, as §7.3 says and the map's note on `resolve.ts`.
2. **Test helpers** (`tests/lib/`): they serve every project and `fake-context.ts` imports `fake-incus.ts`. Proposal: `tests/lib/` stays at the root; the import rule holds for `src/`.
3. **`diagnostic.ts`** serves both entries. Proposal: the line's format, `UsageError`, `readDiagnostic`, `isDiagnostic` in `shared/src/workstation-api/envelope.ts`; the rest stays in `workstation/src/ui/diagnostic.ts`; `forge-host.ts` has its own runner with today's exit codes.
4. **`forge help host` and `forge help internal` on the workstation**: today they print the host's lists. After the split the workstation no longer holds them. Proposal: on the workstation, `forge help host` prints one line, `The host's commands: ssh <host> forge-host help`, and `forge help internal` lists the workstation's own; on the host, `forge-host help laptop` the reverse. This changes two help outputs, which §7 does not name: your call.
5. **`forge completion` on the workstation**: today it prints a script completing the host's commands, with the workstation's path; `completion repos` fails there (no Incus). Proposal: keep it as it is, with a copy of the script in `workstation/src/commands/completion.ts`, until the small-CLI work; or drop the workstation's (a change §7 does not name).
6. **`readStudioCredential`** is run by the host and the control. Proposal: `shared/src/studio-http.ts`; the map's `containers/control/src/studio/credential.ts` is not created.
7. **`HUMAN_SOCKET`** (the reserved channel's path, read by the host). Proposal: `shared/src/container-api/missions.ts`, the only shared contract file between the host and a container.
8. **The brief archive**: the workstation also receives (pull). Proposal: the tar reader `unpackArchive` with `writeArchive`, `BRIEF_BOUNDS`, `hashFile`, `listSet`, `isBriefName` in `shared/src/workstation-api/briefs-archive.ts`; `host/src/services/briefs/receive.ts` keeps the store's logic.
9. **`forge briefs`** (the list) has no file in the map. Proposal: `workstation/src/commands/briefs/list.ts`.
10. **Helpers with no map file**: the workflow commands' option readers (`bodyOf`, `revisionOf`, `byOf`, `gestureOf`) — proposal `workstation/src/services/host/answered.ts`; the local briefs folder's helpers (record, set name, bounds check) — proposal a new `workstation/src/services/briefs/local.ts`; the host's `readStdin` — proposal `shared/src/system/context.ts`.
11. **Order**: the control's copy at its repository paths (§7.2) done in step 3 (PR 3b) instead of step 5, so the move stays a move. Proposal: yes.
12. **`forge-relay` and the launcher**: the relay's release has no `node_modules`. Proposal: `forge-relay` keeps its own shim until step 5, then joins `shared/launcher.sh`, whose dependency check reads the program's own `package.json`.
13. **`forge-host relay` on a host without `contributor/`**: proposal, a lazy import and the line `forge relay runs on the contributor's dev VM` (exit 1), instead of today's relay error there.
14. **Completion on the host**: the handler completes both `forge` and `forge-host`. Proposal: yes (the `forge` link stays).
15. **What the move may change**: import specifiers, the repository path literals listed in Task 4.2, and the configuration files naming moved paths; no other line, a script proving it. Proposal: this is "`git mv` and import paths only" in practice; the alternative (a move that breaks converge, install and CI until the next PR) is worse.

---

## Annex A — the table (current file → future path)

Every `.ts` file of `cli/` today. `herdr/console/**` → `workstation/console/**` (same names), `herdr/mods/forge/*` → `workstation/console/forge-bar/*`, `ansible/**` → `host/ansible/**`. A file marked † is cut in step 1 or 2: the path is the half it keeps.

**`cli/`**: `forge.ts`† → `workstation/src/forge.ts`; `forge-relay.ts` → `contributor/src/forge-relay.ts`; `orchestrator.ts` → `containers/control/src/orchestrator.ts`; `markdown-adapter.ts` → `containers/control/src/markdown-adapter.ts`.

**`cli/lib/` → `host/src/services/…`**: `agent-files.ts` → `project/agent-files.ts`; `agent-settings.ts` → `project/agents.ts`; `allowlist.ts` → `egress/allowlist.ts`; `branch-records.ts` → `git/branch-records.ts`; `briefs-changes.ts` → `briefs/changes.ts`; `briefs-host.ts` → `briefs/write.ts`; `briefs-transfer.ts`† → `briefs/receive.ts`; `briefs.ts` → `briefs/store.ts`; `config.ts` → `config/config.ts`; `containers.ts` → `incus/containers.ts`; `converge.ts` → `incus/converge.ts`; `deploy-key.ts` → `project/deploy-key.ts`; `dotenv.ts` → `project/dotenv.ts`; `hc-session.ts` → `sessions/hc-session.ts`; `help.ts`† → `help.ts`; `host-paths.ts` → `config/host-paths.ts`; `host.ts` → `incus/host-contract.ts`; `incus.ts` → `incus/incus.ts`; `mirror.ts` → `git/mirror.ts`; `objects.ts` → `incus/objects.ts`; `paths.ts`† → `config/paths.ts`; `pilot-deadline.ts`† → `sessions/pilot-deadline.ts`; `pilot-notice.ts`† → `sessions/pilot-notice.ts`; `pilot.ts` → `sessions/pilot.ts`; `project-provision.ts` → `project/provision.ts`; `project-write.ts` → `project/write.ts`; `project.ts` → `project/project.ts`; `proxy.ts` → `egress/proxy.ts`; `reference-kit.ts` → `project/reference-kit.ts`; `repo-base.ts` → `git/repo-base.ts`; `session.ts` → `incus/session.ts`; `strict.ts` → `egress/strict.ts`; `studio-write.ts` → `project/studio-write.ts`; `team-memory.ts` → `project/team-memory.ts`; `wip.ts` → `incus/wip.ts`; `worktrees.ts` → `incus/worktrees.ts`; `commands/provision.ts` → `project/provision-parts.ts`.

**`cli/lib/` → `shared/src/…`**: `agent.ts` → `config/agent.ts`; `config-fields.ts` → `config/config-fields.ts`; `project-config.ts` → `config/project-config.ts`; `context.ts` → `system/context.ts`; `prompt.ts` → `system/prompt.ts`; `ipv4.ts` → `system/ipv4.ts`; `table.ts` → `system/table.ts`; `printable.ts`, `shell.ts`, `validate.ts` → `safe-text/`; `pilot-conversation.ts`, `pilot-diagnostics.ts`, `pilot-reading.ts`, `protocol/envelope.ts`, `protocol/results.ts`, `protocol/verbs.ts` → `workstation-api/`; `orchestrator/base-messages.ts`, `merged.ts`, `preparation.ts`, `verdicts.ts`, `waiting.ts` → `ticket/`; `orchestrator/links.ts` → `ticket/brief-links.ts`; `tickets/model.ts`, `tickets/studio-source.ts` → `ticket/`; `orchestrator/studio-http.ts` → `studio-http.ts`. New in step 1: `orchestrator/missions.ts` → `container-api/missions.ts`; `briefs-archive.ts` → `workstation-api/briefs-archive.ts`.

**`cli/lib/` → `workstation/src/…`**: `diagnostic.ts` → `ui/diagnostic.ts`; `hc.ts` → `services/herdr/hc.ts`; `sizing.ts` → `services/install/sizing.ts`; `laptop/answered.ts`, `host-line.ts`, `reading.ts`, `remote.ts`, `rpc-client.ts`, `state.ts` → `services/host/`; `laptop/ticket.ts` → `services/host/stack.ts`; `laptop/clone.ts`, `clones.ts`, `github-comments.ts`, `pr.ts`, `preview.ts`, `replay.ts`, `ship-plan.ts` → `services/git/`; `laptop/cloud.ts`, `host-steps.ts`, `inventory.ts`, `keys.ts`, `lima.ts`, `prereqs.ts`, `prereqs-install.ts`, `ssh-config.ts` → `services/install/`; `laptop/console.ts`, `machines.ts` → `services/herdr/`; `laptop/herdr-bar.ts` → `services/herdr/bar.ts`; `laptop/pick-ticket.ts` → `ui/pick-ticket.ts`. New in step 1: `laptop/paths.ts` → `services/install/paths.ts`; `laptop/pilot-deadline.ts` → `services/host/pilot-deadline.ts`; `laptop/help.ts` → `ui/help.ts`.

**`cli/lib/commands/` → `workstation/src/commands/…`**: `add.ts` → `project/add.ts`; `agents.ts`† → `project/agents.ts`; `answer.ts`, `cancel.ts`, `retry.ts` → `ticket/workflow/`; `call.ts` → `call.ts`; `cloud.ts`, `destroy.ts`, `hosts.ts`, `init.ts`, `install.ts`, `remove.ts`, `start.ts`, `update.ts` → `machine/`; `comments.ts`, `fetch.ts`, `preview.ts`, `ship.ts`, `sync.ts` → `git/`; `connect.ts` → `project/connect-studio.ts`; `hc-via.ts` → `team/hc-via.ts`; `pilot-messages.ts` → `pilot/messages.ts`; `pilot.ts`† → `pilot/open.ts`; `project.ts` → `project/project.ts`; `ticket-prs.ts` → `ticket/prs.ts`; `gestures.ts`, `tickets.ts`, `briefs.ts`, `team-laptop.ts` → cut in step 2a (its table).

**`cli/lib/commands/` → `host/src/commands/…`**: `api.ts` → `internal/api-serve.ts`; `notify.ts`, `hc-exec.ts`, `upload-pack.ts` → `internal/`; `setup.ts`, `egress.ts`† → `runtime/`; `list.ts`, `stop.ts`, `delete.ts`, `resolve.ts` → `runtime/` (question 1); `completion.ts`† → `completion.ts`; `relay.ts` → `contributor/src/commands/relay.ts`; `team.ts`, `image.ts` → cut in step 2b (its table). New in step 1: `pilot-host.ts` → `pilot.ts`.

**`cli/lib/api/` → `host/src/container-api/`**: same names; `protocol.ts` → `limits.ts`. **`cli/lib/rpc/` → `host/src/workstation-api/`**: same names; `gestures.ts` → `ticket-workflow.ts`. **`cli/lib/relay/` → `contributor/src/relay/`**: same names.

**`cli/lib/orchestrator/` → `containers/control/src/…`**: `brief-change.ts`, `channel.ts`, `fixes.ts`, `instruction.ts`, `problems.ts`, `rule.ts`, `tick.ts` → `orchestrator/`; `host.ts`† → `orchestrator/host-client.ts`; `human-client.ts` → `human-client.ts`; `studio.ts` → `studio/bridge.ts`; `studio-briefs.ts`, `studio-export.ts`, `studio-publish.ts`, `studio-subtasks.ts` → `studio/briefs.ts`, `export.ts`, `publish.ts`, `subtasks.ts`; `studio-credential.ts` → gone (question 6). **`cli/lib/tickets/`**: `connector.ts`, `header.ts`, `markdown-base.ts`, `spawn.ts` → `tickets/`; `protocol.ts` → `tickets/adapter-protocol.ts`; `studio-outbox.ts` → `studio/outbox.ts`. `cli/lib/pilot-transcript.ts` → `containers/control/src/pilot-transcript.ts`.

**Gone in step 3:** `cli/lib/side.ts`.

## Annex B — the crossings today

156 imports cross a future boundary (measured on `origin/main` at 8f57a5e with this plan's table): 46 from `cli/forge.ts` (every command; step 3), the other 110 removed by step 1. By task: 1a.2 — the importers of `orchestrator/host.ts`'s types, `team-laptop.ts` → `INSTRUCTION_MAX`, `project-provision.ts` → `HUMAN_SOCKET`; 1a.3 — the importers of `readStudioCredential`; 1a.4 — `rpc/reads.ts` → `stackOf`; 1a.5 — the importers of `isConversationId`/`isConversationText`; 1b.1 — the importers of `paths.ts`, and `relay/client.ts`; 1b.2–1b.3 — `pilot-deadline.ts` and `commands/pilot.ts`; 1b.4 — the brief set's; 1b.5 — `commands/agents.ts`, `commands/provision.ts` → token names; 1b.6 — `team.ts`'s types (3), `cloneDir`, `refreshOriginMirror`; 1b.7 — `help.ts` → `side.ts`, `completion.ts` → `containers.ts`. The test's output on the first run is attached to PR 1a.

## Annex C — the tests and their destination

Destination rule: a test that imports one project (and `shared`) goes to `<project>/tests/` under the same name; one that imports two projects, every integration test, and the tests of the repository itself stay in the root `tests/`. Computed from today's imports, with the cuts of steps 1 and 2 applied.

- **`host/tests/`**: `agent-settings`, `allowlist`, `api-access`, `api-journal`, `api-protocol`, `api-server`, `branch-records`, `briefs`, `briefs-changes`, `briefs-transfer`, `completion`, `config`, `containers`, `converge`, `dotenv`, `egress-attach`, `egress`, `hc-session`, `host`, `image`, `incus`, `list`, `mirror`, `mission-lock`, `notify`, `objects`, `paths`, `project-config`, `project-provision`, `project-write`, `project`, `provision`, `proxy`, `protocol`, `reference-kit`, `repo-base`, `resolve`, `rpc-actions`, `session`, `setup`, `stop-delete`, `strict`, `team-command`, `team-memory`, `upload-pack`, `wip`, `worktrees` (`.test.ts`); `contract/agents-mirror`, `contract/git`, `contract/lfs`, `contract/hostile-git` → `host/tests/contract/`; `memory-watchdog.test.ts` → `host/tests/` (it tests `host/ansible/roles/forge_memory_watchdog/files/memory-watchdog.ts`); `lib/fake-host.ts` → `host/tests/lib/`; shell: `test-lima-files.sh`, `test-vm-test.sh`.
- **`workstation/tests/`**: `agents-command`, `answer`, `cancel`, `cloud`, `comments`, `connect`, `console-engine`, `console-install`, `console-screen`, `console-screen-gestes`, `destroy`, `diagnostic`, `fetch`, `forge-mod`, `gestures`, `hc`, `herdr-bar`, `hosts-command`, `init`, `install`, `laptop-clone`, `laptop-clones`, `laptop-cloud`, `laptop-github-comments`, `laptop-host-steps`, `laptop-inventory`, `laptop-keys`, `laptop-lima`, `laptop-pr`, `laptop-prereqs`, `laptop-remote`, `laptop-replay`, `laptop-ship-plan`, `laptop-ssh-config`, `laptop-state`, `laptop-ticket`, `machines`, `pick-ticket`, `prereqs-install`, `preview`, `project-command`, `remove`, `retry`, `rpc-client`, `ship`, `sizing`, `start`, `sync-command`, `team-laptop`, `ticket-prs`, `tickets-command`, `update` (`.test.ts`); `console-fixture.ts`.
- **`containers/control/tests/`**: `orchestrator-fixes`, `orchestrator-host`, `orchestrator-main`, `orchestrator-preparation`, `orchestrator-rule`, `orchestrator-tick`, `orchestrator-ticket-new`, `pilot-actions-agents`, `pilot-transcript-codex`, `pilot-transcript-opencode`, `studio-export`, `studio-import`, `studio-publish`, `studio-receipt`, `studio-subtasks`, `tickets-conformance`, `tickets-header`, `tickets-markdown-base`, `tickets-protocol`, `tickets-spawn` (`.test.ts`); `lib/connector-conformance.ts` → `containers/control/tests/lib/`.
- **`shared/tests/`**: `context`, `ipv4`, `orchestrator-links`, `orchestrator-merged`, `orchestrator-waiting`, `prompt`, `shell`, `table`, `tickets-model`, `validate`, `verdicts` (`.test.ts`); shell: `test-forge-shim.sh` (the launcher).
- **`containers/common/tests/`** (shell): `test-claude-container-settings.sh`, `test-claude-onboarding-state.sh`, `test-forge-agent.sh`, `test-pre-bash.sh`.
- **`contributor/tests/`**: `relay-client`, `relay-github`, `relay-main`, `relay-publish`, `relay-replay`, `relay-serve`, `relay-text` (`.test.ts`).
- **root `tests/`**: two projects — `agent-files` (host, control), `api-missions` (host, control), `briefs-command` (workstation, host), `hc-transport` (workstation, host), `orchestrator-channel` (control, host), `pilot` (workstation, host), `pilot-messages` (workstation, host, control), `studio-briefs` (control, host), `studio-config` (control, host); the programs and the repository — `e2e`, `forge-help`, `forge-team`, `fake-incus`, `supply-chain`, `contract/retrieval`, `import-rule`; `integration/` whole (`lib.ts`, `project-lib.ts` included); `lib/` whole (`fake-context`, `fake-incus`, `fake-incus-bin`, `fake-known-hosts`, `fake-rpc`, `control-fixture`, `git-layout`, `host-git`, `hostile-repo`; question 2) except `fake-host.ts` and `connector-conformance.ts`, which serve one project; `fixtures/`; shell: `test-git-hooks.sh`, `test-secrets-scan.sh`, `test-secrets-triage.sh`.
- **gone with their code**: `orchestrator-imports.test.ts` (step 1a, replaced by `import-rule.test.ts`), `side.test.ts` (step 3a).

The final list is regenerated by the script of Task 4.1 from the imports at the time of the move; the PR shows its diff against this annex.
