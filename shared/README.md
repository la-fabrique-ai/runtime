# shared

- **What it does:** what several projects read — the contracts between the machines, a ticket's
  vocabulary, safe text — and the launcher of the three programs.
- **Where it runs:** everywhere: on the human's machine, on the host, on the relay, and in the
  control, which gets a copy of `src/studio-http.ts`, `src/container-api/` and `src/ticket/`
  without `node_modules`.
- **What it may import:** `node:*` and itself; `zod` only under `src/workstation-api/`, since the
  rest is copied into the control (`tests/import-rule.test.ts`).
- **Critical files to review:**
  - `launcher.sh` — it chooses the binary that runs `forge` and `forge-host` (the embedded `node/bin/node` before the PATH's).
  - `src/contributor/app-link.ts` — the closed list of the App's permissions and the creation link.
  - `src/contributor/ready.ts`, `src/contributor/relay-ready-main.ts` — what runs inside the relay container: the App's token, the reading of GitHub, the closed answer.
  - `src/safe-text/` — the whole folder: the text boundaries.
  - `src/ticket/brief-files.ts` — what a file received from Le Studio may be (its path, size, fingerprint and type).
  - `src/ticket/file-links.ts` — when two texts of a brief differ only by how a file link is written: such a rewrite is not a change, and stops no ticket.
  - `src/workstation-api/briefs-archive.ts` — the hardened reader of a briefs archive.
  - `src/workstation-api/preview-env.ts` — what a preview environment file may be named, and its variables.
  - `src/workstation-api/pilot-checks.ts` — `checkPilotMessage` decides what is typed in the
    Pilot's terminal.

A change to a critical file is said in the report and needs a human review.

## What is here

- `launcher.sh`: `forge` and `forge-host` are links to it. It runs the Node embedded
  at the root (`node/bin/node`, posed by `forge init` in a checkout) before the PATH's node — an
  embedded node that does not run is refused, with no fallback to the PATH's — then checks Node
  24, then that the dependencies of the projects the program runs resolve (`zod`, which `shared`
  declares; `forge` also runs `workstation`), and runs `src/<its own name>.ts` beside the last link.
- The technical side:
  - `src/workstation-api/`: the contract between the human's machine and the host (the verbs, the
    envelope, the results, the Pilot's checks).
  - `src/container-api/`: the contract between the host and the containers (missions, the reserved
    channel's address).
  - `src/safe-text/`: text that crosses a boundary (`validate`, `printable`, `shell`, `pr-text`).
  - `src/system/`: `context`, `ipv4`, `table`, `prompt`.
  - `src/studio-http.ts`: Le Studio's HTTP client (provisional).
- The domain side:
  - `src/ticket/`: a ticket — its fields, its format, its cycle.
  - `src/config/`: a project's configuration.

## Whom it trusts

Its callers. The contracts are where each side checks what the other sends.

## Tests

`pnpm run test:unit` and `test:bash` here (`tests/`), or at the root for every project.
