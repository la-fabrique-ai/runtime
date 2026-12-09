# shared

What several projects read, and the launcher of the three programs.

## What it holds

- `launcher.sh`: `forge`, `forge-host` and `forge-relay` are links to it. It checks Node 24, then
  that the dependencies of the projects the program runs resolve (`zod`, which `shared` declares; none
  for `forge-relay`), and runs `src/<its own name>.ts` beside the last link.
- The technical side:
  - `src/workstation-api/`: the contract between the human's machine and the host (the verbs, the
    envelope, the results, the Pilot's checks). The only place that imports `zod`.
  - `src/container-api/`: the contract between the host and the containers (missions, the reserved
    channel's address).
  - `src/safe-text/`: text that crosses a boundary (`validate`, `printable`, `shell`).
  - `src/system/`: `context`, `ipv4`, `table`, `prompt`.
  - `src/studio-http.ts`: Le Studio's HTTP client (provisional).
- The domain side:
  - `src/ticket/`: a ticket — its fields, its format, its cycle.
  - `src/config/`: a project's configuration.

## Where it runs, and whom it trusts

Everywhere: on the human's machine, on the host, in the control (copied without `node_modules`:
`src/studio-http.ts`, `src/container-api/`, `src/ticket/`), on the relay. It trusts its callers;
the contracts are where each side checks what the other sends.

## Imports

`node:*`, itself, and `zod` under `src/workstation-api/` only: the rest is copied into the control,
which has no `node_modules` (`tests/import-rule.test.ts`).

## Critical files

A change to one of these needs a human review, and the report says so.

- `src/safe-text/` — the whole folder: the text boundaries.
- `src/workstation-api/briefs-archive.ts` — the hardened reader of a briefs archive.
- `src/workstation-api/pilot-checks.ts` — `checkPilotMessage` decides what is typed in the Pilot's
  terminal.

## Tests

`pnpm run test:unit` and `test:bash` here (`tests/`), or at the root for every project.
