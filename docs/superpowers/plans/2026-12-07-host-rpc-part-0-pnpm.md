# Host RPC, part 0: pnpm — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The repository installs with pnpm and its supply-chain protections, and a release sent to a host carries its runtime dependencies, before any dependency exists.

**Architecture:** npm gives way to pnpm everywhere a person or the CI installs the checkout. The Ansible controller (the dev machine) adds the production dependencies to the release archive, so the host never runs a package manager. No dependency is added here: part 1 adds `zod`.

**Tech Stack:** pnpm 12 (through corepack), Node 24, Ansible, GitHub Actions.

**Spec:** `docs/superpowers/specs/2026-12-06-host-rpc-design.md`, §6b and §7 step 0.

## Global Constraints

- Branch `agent/pnpm`, one pull request to `main`. Conventional commit messages. Ask the maintainer before each commit (his signing key needs a touch) unless he said otherwise for this branch.
- `packageManager` pins an exact pnpm version: `pnpm@12.26.0` (the `latest` tag on 2026-12-07).
- `pnpm-workspace.yaml` settings, verbatim from the spec: `minimumReleaseAge: 10080`, `trustPolicy: no-downgrade`, no `allowBuilds` entry, `strictDepBuilds` and `blockExoticSubdeps` left at their defaults, never `dangerouslyAllowAllBuilds`.
- Nothing is installed from the registry on the host; nothing changes inside the containers.
- `README.md` and `README.en.md` change together, same sections, same order.
- No personal value (name, path, host) in the repository.
- Tests stay light: one guard for the security settings, no test of documentation content.

## Review Focus

- A machine whose global pnpm is older than 12 (the image installs it with `npm install -g pnpm`, the maintainer's Mac has 10.32.1): `pnpm install` must switch to the pinned version or say how to, never install silently with the old one and ignore the settings. Checked by hand in Task 1 Step 6.
- A controller without pnpm running `forge update`: the playbook must fail on the packing task with a line that names pnpm, before anything changes on the host. Guarded by the order of tasks in Task 2.
- A release already on the host (same commit): the packing must not run at all. Guarded by keeping the new tasks inside the existing `when: not forge_users_release_stat.stat.exists` block.
- A container in strict egress mode running `pnpm install`: the registry must be on the allowlist or the install fails. Not tested here; say it in the pull request so the maintainer checks one strict executor.
- A contributor who still types `npm ci`: it must fail loudly rather than write a `package-lock.json`. Guarded by Task 1 Step 3 (`engines` and `only-allow` are not used; the absence of `package-lock.json` and the docs are the guard). Mention it in the pull request.

---

### Task 1: pnpm in the repository and the CI

**Files:**
- Modify: `package.json`
- Create: `pnpm-workspace.yaml`, `pnpm-lock.yaml` (generated)
- Delete: `package-lock.json`
- Modify: `.github/workflows/ci.yml:26-42`
- Test: `tests/supply-chain.test.ts`

**Interfaces:**
- Produces: the commands `pnpm install --frozen-lockfile`, `pnpm test`, `pnpm run check`, `pnpm run test:unit`, `pnpm run test:contract`, `pnpm run test:integration`, `pnpm run test:ansible`, `pnpm run hooks:install`, `pnpm run secrets:triage`, which Tasks 2 to 4 name.

- [ ] **Step 1: Write the failing test**

`tests/supply-chain.test.ts`, with `node:test` and `node:assert/strict`, reading the two files as text from the repository root (no YAML library: match lines):

```ts
test("pnpm-workspace.yaml keeps the supply-chain settings", () => {
  const y = readFileSync(join(root, "pnpm-workspace.yaml"), "utf8");
  assert.match(y, /^minimumReleaseAge: 10080$/m);
  assert.match(y, /^trustPolicy: no-downgrade$/m);
  assert.doesNotMatch(y, /dangerouslyAllowAllBuilds/);
  assert.doesNotMatch(y, /^strictDepBuilds: false$/m);
  assert.doesNotMatch(y, /^blockExoticSubdeps: false$/m);
  // allowBuilds is absent, or present and empty.
  assert.doesNotMatch(y, /^allowBuilds:\s*\n\s+\S/m);
});

test("package.json pins pnpm and every runtime dependency exactly", () => {
  const p = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
  assert.match(p.packageManager, /^pnpm@\d+\.\d+\.\d+$/);
  for (const v of Object.values(p.dependencies ?? {})) assert.match(v as string, /^\d+\.\d+\.\d+$/);
  assert.equal(existsSync(join(root, "package-lock.json")), false);
});
```

- [ ] **Step 2: Run it to see it fail**

Run: `node --test tests/supply-chain.test.ts`
Expected: FAIL, `ENOENT … pnpm-workspace.yaml`.

- [ ] **Step 3: Move to pnpm**

- `package.json`: add `"packageManager": "pnpm@12.26.0"`; in `scripts.test`, `npm run` becomes `pnpm run` (three times). Nothing else changes.
- `pnpm-workspace.yaml`:

```yaml
# Supply-chain settings (docs/superpowers/specs/2026-12-06-host-rpc-design.md, §6b).
# No version younger than a week (minutes).
minimumReleaseAge: 10080
# A package whose publishing trust dropped since its earlier releases is refused.
trustPolicy: no-downgrade
# allowBuilds stays empty: no dependency runs an install script.
```

- `git rm package-lock.json`, then `corepack enable pnpm && pnpm install` to write `pnpm-lock.yaml`.

- [ ] **Step 4: Check pnpm reads the settings**

Run: `pnpm --version` — expected `12.26.0`.
Run: `pnpm config get minimumReleaseAge` and `pnpm config get trustPolicy` — expected `10080` and `no-downgrade`. If pnpm 12.26.0 names a setting differently, stop and tell the maintainer: the spec's names come from <https://pnpm.io/supply-chain-security>.

- [ ] **Step 5: Run the whole suite with pnpm**

Run: `pnpm install --frozen-lockfile && pnpm test && pnpm run check`
Expected: the same result as `npm test && npm run check` on `main` before the change, plus the two new tests passing.

- [ ] **Step 6: Check an older global pnpm**

On a machine (or with `npx pnpm@10.32.1 install --frozen-lockfile` in a scratch copy of the checkout): expected, either pnpm switches to 12.26.0 by itself or it stops with a message that names the version to use. If it installs with 10.32.1, add `engines: { "pnpm": ">=12" }` to `package.json` and run it again until it refuses.

- [ ] **Step 7: The CI**

In `.github/workflows/ci.yml`, job `cli`: after `setup-node`, add a step `run: corepack enable pnpm`; replace `npm ci` by `pnpm install --frozen-lockfile`, `npm test` by `pnpm test`, `npm run check` by `pnpm run check`.

- [ ] **Step 8: Commit**

```bash
git add package.json pnpm-workspace.yaml pnpm-lock.yaml tests/supply-chain.test.ts .github/workflows/ci.yml
git rm --cached package-lock.json 2>/dev/null || true
git commit -m "chore: pnpm à la place de npm, avec ses protections de la chaîne d'approvisionnement"
```

---

### Task 2: the release carries its dependencies

**Files:**
- Modify: `ansible/roles/forge_users/tasks/forge.yml` (inside the `Install this release` block, between `Archive HEAD on the controller` and `Remove a staging directory left by an interrupted run`)
- Modify: `ansible/tests/unit/site_structure.yml:74-89`

**Interfaces:**
- Consumes: `pnpm install --prod --frozen-lockfile` (Task 1).
- Produces: a release directory on the host that contains `node_modules/` when `package.json` has `dependencies`; part 1 relies on it for `zod`.

- [ ] **Step 1: Extend the unit test of the deploy tag**

In the assertion `Check the tag selects the deployment and nothing of the system`, add:

```yaml
          - "'forge_users : Add the runtime dependencies on the controller' in unit_provisioned"
```

- [ ] **Step 2: Run it to see it fail**

Run: `pnpm run test:ansible`
Expected: FAIL on that assertion.

- [ ] **Step 3: Pack on the controller**

Replace the single task `Archive HEAD on the controller` by five tasks, all `delegate_to: localhost`, `become: false`, `run_once: true`, in this order:

1. `Archive HEAD on the controller`: unchanged, but its output is `{{ forge_users_scratch.path }}/head.tar.gz`.
2. `Unpack HEAD on the controller`: `ansible.builtin.unarchive` of `head.tar.gz` into `{{ forge_users_scratch.path }}/tree` (create the directory first with `ansible.builtin.file`, mode `0755`), `remote_src: true`.
3. `Add the runtime dependencies on the controller`: `ansible.builtin.command` with `argv: [pnpm, install, --prod, --frozen-lockfile, --config.node-linker=hoisted]`, `chdir: "{{ forge_users_scratch.path }}/tree"`, `changed_when: true`. Comment above it: the host never runs a package manager (the release is root-owned); `hoisted` gives plain directories, no symlink into the controller's store; dependencies are pure JavaScript (`allowBuilds` is empty).
4. `Drop group and other write bits on the controller`: `ansible.builtin.command`, `chmod -R go-w "{{ forge_users_scratch.path }}/tree"`, `changed_when: true`. Comment: what `tar.umask=0022` guaranteed for the archive of `HEAD` alone, now for the dependencies too, whatever the controller's umask.
5. `Archive the release on the controller`: `ansible.builtin.command`, `tar -C "{{ forge_users_scratch.path }}/tree" -czf "{{ forge_users_scratch.path }}/forge.tar.gz" .`, `changed_when: true`. No ownership flag (GNU and BSD tar differ): `Unpack the release` already sets `owner: root`, `group: root`.

The `Unpack the release` task and everything after it stay as they are.

- [ ] **Step 4: Run the unit tests and the linter**

Run: `pnpm run test:ansible` — expected PASS.
Run: `ansible-lint ansible/` — expected no new finding (skip and say so if `ansible-lint` is not installed).

- [ ] **Step 5: Say what did not run**

`ansible/tests/vm-test.sh --lima` is the real test of this task: a release unpacked root-owned, `forge --help` answering on the host. If it cannot run where you are, write in the pull request that it did not, for the maintainer to run.

- [ ] **Step 6: Commit**

```bash
git add ansible/roles/forge_users/tasks/forge.yml ansible/tests/unit/site_structure.yml
git commit -m "feat: la release porte ses dépendances, ajoutées sur le contrôleur"
```

---

### Task 3: pnpm among the tools of the dev machine

**Files:**
- Modify: `cli/lib/laptop/prereqs.ts` (next to the `gh` entry, line ~121)
- Modify: `ansible/roles/forge_contributor/` where it provides the repository's test tools
- Test: `tests/laptop-prereqs.test.ts`

**Interfaces:**
- Produces: a prerequisite `{ id: "pnpm", label: "pnpm", required: true, brew: "pnpm", manual: "corepack enable pnpm (it comes with Node), or https://pnpm.io/installation" }`, probed with `["pnpm", "--version"]`.

- [ ] **Step 1: Write the failing test**

In `tests/laptop-prereqs.test.ts`, following the file's existing cases for `gh`: one test where `pnpm --version` exits 127 and the report lists the problem `pnpm` with the manual line above and, on `darwin`, the formula `pnpm`.

- [ ] **Step 2: Run it to see it fail**

Run: `node --test tests/laptop-prereqs.test.ts`
Expected: FAIL, no `pnpm` problem reported.

- [ ] **Step 3: Add the prerequisite** in `prereqs.ts`, with the `present(...)` helper the neighbours use.

- [ ] **Step 4: Run the tests**

Run: `node --test tests/laptop-prereqs.test.ts tests/prereqs-install.test.ts` — expected PASS.

- [ ] **Step 5: The contributor's VM**

Read `ansible/roles/forge_contributor/tasks/` and `defaults/main.yml`. Where the role installs what the repository's tests need, add a task that runs `corepack enable --install-directory <the contributor's ~/.local/bin> pnpm` as the contributor (not root), and update the comment in `defaults/main.yml:18` that says `npm test`. Run `pnpm run test:ansible`.

- [ ] **Step 6: Commit**

```bash
git add cli/lib/laptop/prereqs.ts tests/laptop-prereqs.test.ts ansible/roles/forge_contributor
git commit -m "feat: pnpm parmi les outils que forge init vérifie"
```

---

### Task 4: the words

**Files:**
- Modify: `CLAUDE.md` (lines that say `npm test`, `npm ci`, `npm run …`: the contributor VM rules, "Dans un container forge", the stack line of the image if needed)
- Modify: `CONTRIBUTING.md:32-87`, `README.md:116-121`, `README.en.md:112-117`, `docs/console.md:163-166`, `docs/connector.md:390`, `ansible/README.md:248`
- Modify: `.githooks/install.sh:50`, `.githooks/pre-commit:54`, `.github/scripts/scan-secrets.sh:63`, `.github/scripts/triage-secrets.sh:2`

- [ ] **Step 1: Replace the commands**

`npm ci` → `pnpm install --frozen-lockfile`; `npm test` → `pnpm test`; `npm run <x>` → `pnpm run <x>`. `npm run hooks:install -- --force` → `pnpm run hooks:install --force` (pnpm passes the flag without `--`; check by running it and reading the script's own usage message, and keep `--` if pnpm 12 needs it). Leave `docs/reading.md:243` (`"ran": ["npm test"]` is an example of an executor's report on someone else's project).

- [ ] **Step 2: Say why, once**

In `CONTRIBUTING.md`, under the install commands, two sentences: dependencies are few, each alive (a release in the last twelve months) and exact; pnpm refuses a version younger than a week, a package whose publishing trust dropped, and every install script. Link to `pnpm-workspace.yaml`.

- [ ] **Step 3: Check nothing is left**

Run: `grep -rnE "npm (ci|test|run|install)" --exclude-dir=node_modules --exclude-dir=.git . | grep -v "docs/superpowers/" | grep -v "install -g"`
Expected: only `docs/reading.md:243`.

- [ ] **Step 4: Run the bash tests** (the hooks' messages changed)

Run: `pnpm run test:bash` — expected PASS (on the maintainer's machine; it fails by construction inside a forge container, say so if that is where you are).

- [ ] **Step 5: Commit**

```bash
git add -A
git commit -m "docs: pnpm dans les consignes et les messages"
```
