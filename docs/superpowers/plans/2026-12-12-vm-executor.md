# VM executor Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A project can ask for executors that are Incus VMs on the host, where the agent is root, with nothing changed for a project that keeps containers.

**Architecture:** One more kind of executor, on the same host. Incus drives a VM with the commands it uses for a container, so the orchestrator and the human's side do not change. What is new: the host's Incus package, a second image and profile, an ACL for VMs, a TCP transport for the API with a secret per executor, and bounded calls into an executor.

**Tech Stack:** Node 24 (`node:test`), Ansible roles, Incus 7.0, nftables.

**Spec:** `docs/superpowers/specs/2026-12-11-vm-executor-design.md`. Read it whole first; this plan argues from it and does not repeat its reasons. Also read `docs/security-principles.md`.

## Global Constraints

- A project without `executors.kind` behaves exactly as today. No existing test of a container changes its meaning.
- QEMU is installed only on a host whose inventory asks for it (`incus_vm_support`).
- No credential in a VM beyond what a container receives. `strict: true` with `kind: vm` is refused.
- The host believes nothing inside a VM (spec 5.7). A commit id or a branch name read from an executor never chooses what the host copies.
- One pull request per part, from `origin/main`, in the order of the parts. A part does not start before the previous one is merged.
- Every part touches critical files. Before publishing each pull request: run the `security-reviewer` sub-agent on the branch; its verdict line goes in the report, its findings go to the maintainer, never to GitHub. Each report names the critical files changed.
- Tests follow the rule of `CLAUDE.md`; each task names its reason. Real VMs run only under `FORGE_INTEGRATION=1`, on a host with KVM; say in each report what did not run.
- Nothing on the dev VM's system changes by hand. Where a step needs the system changed, it is marked **maintainer's step**: stop and ask.
- `README.md` and `README.en.md` change together, if they change.

## Review Focus

1. **A request with no secret, a wrong one, or one line over the limit** on the TCP transport: refused, the connection closed, nothing handled (Task 7).
2. **A TCP listener that cannot bind** (the bridge not up at boot): the containers' Unix sockets stay open and the listener is retried (Task 7).
3. **`kind: vm` on a host without QEMU or `/dev/kvm`**: refused before any instance is created, no half-made executor (Tasks 2 and 9).
4. **A VM that never answers or answers without end**: converge and assign end with a refusal that names the executor, within their bound (Tasks 6 and 9).
5. **A host configuration written before this plan** (no `kind`, no `packages`, no `disk`): read as a container project, and written back unchanged (Task 3).

---

## Part A: the host can start VMs

### Task 1: The `incus` role installs QEMU on demand

**Files:**
- Modify: `host/ansible/roles/incus/defaults/main.yml`, `host/ansible/roles/incus/tasks/main.yml`
- Modify: `workstation/src/services/install/inventory.ts` (the inventory `forge install` writes), and the question of `forge install` beside the other host questions
- Test: `host/ansible/tests/unit.yml` (the role's unit tests), `workstation/tests/` (the inventory)

**Interfaces:**
- Produces: the Ansible variable `incus_vm_support` (boolean, default `false`). False: `incus_packages` as today (`incus-base`). True: the full `incus` package in its place.

- [ ] Write the failing tests: the role's package list holds `incus` and not `incus-base` when `incus_vm_support` is true, and is unchanged when false (reason 1: what a host can run); the inventory carries `incus_vm_support: true` only when asked (reason 2).
- [ ] Run them, see them fail; implement; run them, see them pass.
- [ ] Update `host/ansible/README.md` and `docs/install.md` (the variable, what it adds to the host).
- [ ] Commit.

### Task 2: The host knows whether it can start a VM

**Files:**
- Modify: `host/src/services/incus/incus.ts`
- Test: `host/tests/` beside the other tests of `incus.ts`

**Interfaces:**
- Produces: `vmSupport(ctx: Context): Promise<{ ok: true } | { ok: false; reason: string }>`. Ok when the server's drivers hold `qemu` and `/dev/kvm` exists. `reason` names what is missing and the fix (`incus_vm_support` in the inventory, then `forge update`).

- [ ] Write the failing tests with the fake `incus`: drivers without `qemu` gives `ok: false`; with `qemu` and no `/dev/kvm` gives `ok: false`; both gives `ok: true` (reason 1).
- [ ] Implement; run; commit.

### Maintainer's step, after Part A is merged

The maintainer runs the playbook on the dev VM with `incus_vm_support: true`. Then measure and report, facts only (spec 6): the start time of an Incus VM at level 2, and Lima inside it at level 3 (`host/ansible/tests/vm-test.sh --lima` from that VM). If level 3 does not start, stop: the plan is reconsidered.

---

## Part B: the project's setting, the profile, the ACL, the image

### Task 3: `kind`, `packages` and `disk` in the project's configuration

**Files:**
- Modify: `shared/src/config/project-config.ts`, `shared/src/config/config-fields.ts`
- Test: the tests of `project-config.ts` in `shared/tests/`

**Interfaces:**
- Produces: `ProjectConfig["executors"]` gains `kind: "container" | "vm"` (absent in a file: `"container"`), `packages: string[]` (absent: `[]`), `disk: string | null` (absent: `null`, a size as `memory` is).
- A package name matches `^[a-z0-9][a-z0-9+.-]{1,63}$`; at most 64 names.

- [ ] Write the failing tests (reason 1 for the refusals, reason 7 for the parsing): a file without the three keys parses as a container project and writes back unchanged; `kind` other than the two values is refused; a package name outside the pattern is refused (try `-o`, `a b`, `x;y`, `../x`); `packages` or `disk` with `kind: container` is refused; `strict: true` with `kind: vm` is refused.
- [ ] Implement; run; commit.

### Task 4: The VM profile and the VM ACL

**Files:**
- Modify: `host/src/services/incus/objects.ts` (critical), `host/src/commands/runtime/setup.ts`
- Test: the tests of `objects.ts` and of `setup` in `host/tests/`

**Interfaces:**
- Consumes: `vmSupport` (Task 2).
- Produces:
  - `VM_PROFILE = "agent-forge-vm"`, `VM_ACL = "forge-egress-vm"`, `VM_API_PORT = 7070`.
  - `desiredVmAcl(bridgeAddress: string): DesiredAcl`: the egress of spec 5.4. The private ranges of `desiredAcl()` with `bridgeAddress` cut out; for `bridgeAddress`, a reject of TCP `1-7069` and `7071-65535`, of UDP and of ICMP; then an allow of TCP `VM_API_PORT`. Ingress as `desiredAcl()`.
  - `desiredVmProfile(cfg: ForgeConfig, ids: Ids): DesiredProfile`: `limits.memory`, `limits.cpu`, `environment.HOME`, `raw.idmap`, the root disk, one NIC on `BRIDGE` with `VM_ACL`, the default actions of `desiredProfile`, and `security.mac_filtering`, `security.ipv4_filtering`, `security.ipv6_filtering` all `"true"`. None of `security.nesting`, `security.syscalls.deny_default`, `raw.lxc`, `limits.memory.swap`.
- `forge setup` creates and reconciles both objects when `vmSupport` is ok, and leaves them alone otherwise.

- [ ] Write the failing tests (reason 1): the ACL's rejects never cover `bridgeAddress:VM_API_PORT` over TCP and cover every other port of it; no private range of `desiredAcl()` is lost except that address; the profile carries the three filtering keys and none of the container-only keys; setup on a host without VM support creates neither.
- [ ] Implement; run; commit.

### Task 5: The VM image

**Files:**
- Modify: `host/ansible/roles/forge_image/defaults/main.yml`, `tasks/main.yml`, `tasks/aiuser.yml`, `tasks/verify.yml`; a new `tasks/vm.yml`
- Modify: `host/ansible/image.yml`, `host/src/commands/runtime/image-build.ts`, `host/src/commands/runtime/image-commit.ts`, `host/src/services/incus/containers.ts`
- Modify: `workstation/src/services/install/host-steps.ts` (which images an install builds)
- Test: `host/ansible/tests/unit.yml`, the tests of `image-build.ts` in `host/tests/`

**Interfaces:**
- Produces:
  - the role variable `forge_image_vm` (default `false`). True adds, and only then: a passwordless rule for `aiuser` in the sudoers drop-in folder; zram swap in the guest (the Ubuntu generator, sized from the guest's memory); a file under `/etc/sysctl.d` that lifts the restriction on unprivileged user namespaces; the Incus agent enabled at boot.
  - `verify.yml`: with `forge_image_vm` false, every check as today, unchanged. True: the sudoers check expects exactly that one rule, and two checks are added (zram is active; the user-namespace check passes after a restart).
  - `BASE_IMAGE_VM = "agent-base-vm"`; `imageOf(kind: "container" | "vm"): string`.
  - `forge image build --vm`: the build instance is launched as a VM with `VM_PROFILE` and `environment.HOME=/root` on the instance, the playbook gets `forge_image_vm=true`, the result is published as `BASE_IMAGE_VM` with its own commit stamp. Refused, before anything is launched, when `vmSupport` is not ok.
  - `forge-host image commit --vm` reads that stamp.
- `forge install` builds `agent-base-vm` as well when the host has VM support; `forge update` says which image is stale, as today.

- [ ] Write the failing tests: with `forge_image_vm` false, the list of checks the verification runs is the one of today (reason 1: the container image's security checks must not move; assert on which checks run, not on their wording); `image build --vm` on a host without VM support launches nothing (reason 1); the two images have two stamps (reason 2).
- [ ] Implement; run.
- [ ] Under `FORGE_INTEGRATION=1` on a host with KVM, build the image once and start a VM from it; report the times. If it cannot run where you are, say so.
- [ ] Commit.

---

## Part C: bounded calls into an executor

### Task 6: A bound on time and on output for every call into an instance

**Files:**
- Modify: `shared/src/system/context.ts` (not critical), `host/src/services/incus/incus.ts`
- Modify: `host/src/services/project/provision.ts`, `agent-files.ts`, `provision-parts.ts`, `reference-kit.ts` (critical: the first two)
- Test: `shared/tests/` for the option, `host/tests/` for the callers

**Interfaces:**
- Produces:
  - `ExecOptions.maxOutputBytes?: number`. Past it, the child is stopped as for a timeout and the result carries `tooLarge: true` (`ExecResult.tooLarge?: boolean`), with what was read so far.
  - In `incus.ts`: `INSTANCE_CALL_MS = 60_000` and `INSTANCE_OUTPUT_MAX = 4 * 1024 * 1024`, applied by default by every helper that runs or reads in an instance (`execAsAgent`, `execAsAgentArgv`, `execArgv`, `writeAsAgent`, `pushText`, `pullText`, and the raw `incus exec` / `incus file` calls of the four files above). A caller may pass a longer time (a clone, an install), never none.
  - A call that times out or is too large becomes a `ForgeError` that names the instance and the step.

- [ ] Write the failing tests: a child that writes without end is stopped at the limit and reported `tooLarge` (reason 1: what an executor can do to the host's process); a converge whose fake `incus exec` never returns ends with a refusal that names the executor (reason 3: converge does not hang).
- [ ] Implement. List in the report every call you found without a bound, and the bound you gave it.
- [ ] Run `pnpm test`; commit.

---

## Part D: the API over TCP for a VM

### Task 7: The secret, the listener and the client

**Files:**
- Create: `host/src/container-api/secrets.ts` (critical folder)
- Modify: `host/src/container-api/server.ts`, `host/src/container-api/access.ts` (critical), `containers/common/forge-team`
- Test: `host/tests/` beside the API's tests, `containers/common/tests/` for the client

**Interfaces:**
- Consumes: `VM_API_PORT` (Task 4), `executors.kind` (Task 3).
- Produces:
  - `secrets.ts`: `ensureSecret(name: string): string` (creates 32 random bytes in hex on first call, in a file of mode 600 under the host's private state, one per executor), `readSecret(name: string): string | null`, `removeSecret(name: string): void`.
  - `server.ts`: when the project's executors are VMs, one TCP listener on the bridge's address and `VM_API_PORT`. A request is one JSON line, at most `REQUEST_MAX` as today, with a field `secret`; the listener finds the executor whose secret equals it (compared in constant time), removes the field, and hands the line to the same `handleMission` as a Unix socket does. No secret, an unknown one, a line too long: one refusal line and the connection closed. A bind that fails is retried every 5 s and never closes the Unix listeners.
  - `access.ts`: `ensureApiAccessVm(ctx: Context, name: string, endpoint: { host: string; port: number }, secret: string): Promise<void>` pushes `/var/lib/forge/api.json` (`{"host", "port", "secret"}`, owner `aiuser`, mode 600) and `forge-team`.
  - `forge-team`: when `/var/lib/forge/api.json` exists, it connects over TCP and adds `secret` to its request; otherwise the Unix socket, as today. Same exits (2 when unreachable).

- [ ] Write the failing tests (reason 1, one per way in): no `secret`; a wrong `secret`; another executor's `secret` acts as that executor and only as it; a line over `REQUEST_MAX`; a control verb sent with an executor's secret is refused as on the socket. Reason 2: the same verb gets the same answer shape on both transports. Reason 3: a failed bind leaves the Unix listeners serving.
- [ ] Implement; run; commit.

### Task 8: The firewall lets the bridge reach that port

**Files:**
- Modify: `host/ansible/roles/firewall/defaults/main.yml`, `templates/nftables.conf.j2` (critical role)
- Test: `host/ansible/tests/unit.yml`; a contract test that the port in the role equals `VM_API_PORT`

**Interfaces:**
- Produces: `firewall_vm_api_port: 7070`. When `incus_vm_support` is true, the input chain accepts new TCP connections to that port from `firewall_bridge`, with a comment that says why (the API of the VM executors; the Incus ACL keeps containers out, the secret names the caller). Not rendered when false.

- [ ] Write the failing tests: the rule is absent without VM support and present with it (reason 1); the two constants are equal (reason 2).
- [ ] Implement; run `pnpm run test:ansible` where it runs; commit.
- [ ] Measure end to end on a throwaway host installed from this branch by the playbook (spec 6): a VM reaches the listener, a container does not, a VM reaches nothing else on the host. Report the facts.

---

## Part E: creating and running a VM executor

### Task 9: Provision and converge

**Files:**
- Modify: `host/src/services/incus/incus.ts`, `host/src/services/project/provision.ts` (critical), `host/src/services/project/project.ts`, `host/src/commands/team/converge.ts`, `host/src/commands/team/status.ts`, `host/src/commands/runtime/egress-log.ts`, `host/src/commands/runtime/setup.ts`
- Test: `host/tests/` beside the tests of provision and converge

**Interfaces:**
- Consumes: Tasks 2 to 8.
- Produces:
  - `Instance.type: "container" | "virtual-machine"`, and the instance's address read from its NIC whatever its name.
  - `waitAgent(ctx: Context, name: string, opts: { timeoutMs: number }): Promise<void>`: waits until `incus exec` answers in a VM; refuses with "still starting" at the bound.
  - `RESTART_KEY = "user.forge.restart"`.
- Behaviour, for a project with `kind: vm`:
  - before anything is created: `vmSupport` ok, the image `agent-base-vm` present, else a refusal with the fix;
  - an executor is launched as a VM from `agent-base-vm` with `VM_PROFILE`, its memory, cpu and `disk`, **every share set before the first start**, then `waitAgent`, then the same steps as a container, with `ensureApiAccessVm` in place of `ensureApiAccess`, then the `packages` (one `apt-get install` of the whole list, as root, bounded at 15 minutes; a failure fails that executor with apt's last line);
  - converge: installs missing packages; a change that needs a restart (a share, memory, cpu, disk) restarts an executor without a mission, and for one with a mission does the rest, sets `RESTART_KEY` and says which executor waits and for what;
  - converge refuses to change the kind of existing executors and names them (`forge team remove`, then `forge team up`);
  - `forge team remove` also removes the executor's secret;
  - `forge team status` and `forge-host list` show the kind.

- [ ] Write the failing tests: no instance is created on a host without VM support (reason 1); the launch of a VM carries its shares before its start (reason 3: assert on the order of the fake's calls); a change of memory restarts a free executor and marks a busy one (reason 3); a change of kind is refused (reason 1); removing an executor removes its secret (reason 4).
- [ ] Implement; run; commit.

### Task 10: Assign on a VM

**Files:**
- Modify: `host/src/container-api/missions.ts` (critical), `host/src/services/incus/session.ts`
- Test: the tests of `missions.ts`

**Interfaces:**
- Consumes: `waitAgent`, `RESTART_KEY`.
- Behaviour: `assign` refuses an executor that carries `RESTART_KEY`, with that reason. When it finds a VM stopped, it starts it and waits with `waitAgent` inside the mission lock's delay; past it, the assignment is refused as "starting", nothing is written, and the orchestrator's next tick tries again.

- [ ] Write the failing tests (reason 3): a marked executor is not assigned; a VM that does not answer in time gives a refusal and leaves no mission; a second assign after the VM answers succeeds.
- [ ] Implement; run.
- [ ] For each place in `missions.ts` and in the mirrors where the host acts on a commit id or a branch name read from an executor: write down, in the report to the maintainer (not on GitHub), where the value comes from and what stops an executor from choosing what the host copies.
- [ ] Commit.

---

## Part F: the human's side, and the documents

### Task 11: `forge project`, the protocol, the documents

**Files:**
- Modify: `shared/src/workstation-api/results.ts` and the host's handler of the project's read; `workstation/src/commands/project/project.ts`
- Modify: `docs/project.md`, `docs/executors.md` (a row of the security model for a VM executor, and the known limits), `docs/install.md`, `docs/security-principles.md` if a principle's "held by" moved
- Test: `workstation/tests/project-command.test.ts`, the contract tests of the protocol

**Interfaces:**
- Produces: the project's read answer gains `vm: boolean` (the host's `vmSupport`). An older host answers without it: read as false.
- `forge project` asks the kind only when `vm` is true, and says what a VM costs (minutes to start, memory held, a restart for a change). With `kind: vm` it asks the disk size and the packages.

- [ ] Write the failing tests: the question does not appear when the host answers `vm: false` or nothing (reason 5); the answer's shape with and without the field (reason 2).
- [ ] Implement; run; update the documents; commit.

---

## Acceptance, with the maintainer

Not the bot's alone. On the machine that develops Runtime, once Part F is merged: a project with `kind: vm`, a real ticket taken to `human-review`, an `hc` session reached from Herdr App, the agent installing and running Incus in its VM. What is found goes in a list; the maintainer sorts it.
