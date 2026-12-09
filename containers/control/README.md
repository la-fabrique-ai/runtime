# containers/control

The control role, in `agent-control`: the orchestrator, the ticket base, the Pilot's prompt, and the
two clients the host runs in it.

## What it does

- `src/orchestrator.ts` and `src/orchestrator/`: the orchestrator, the `forge-orchestrator`
  service (user `forge-orch`). It reads the ticket base, gives each ready sub-task to a free executor
  as a mission through the host's API, closes runs, turns QA verdicts into fixes, and serves two
  channels (`orchestrator/channel.ts`): the Pilot's local channel (`/run/forge-orch/channel.sock`,
  narrow verbs, `forge-team` in the control) and the reserved channel of the human's gestures
  (`/run/forge-orch/human.sock`, mode 600 to `forge-orch`).
- `src/tickets/`: the ticket base (Markdown by default, `markdown-base.ts`) and the connector of an
  adapter (`adapter-protocol.ts`, `spawn.ts`); `src/markdown-adapter.ts` is the Markdown base run as
  an adapter.
- `src/studio/`: the bridge to Le Studio (import, export, sub-tasks, published comments).
- `src/human-client.ts`: the client of the reserved channel, which the host runs as `forge-orch`.
- `src/pilot-transcript.ts`: reads the Pilot tool's log; only the projected messages leave it. The
  host runs it in the control.
- `pilot-prompt.md`: the Pilot's prompt.

## Where it runs, and whom it trusts

In the control container. The host copies the code (`CONTROL_SOURCES` in
`host/src/services/project/provision.ts`) under `/opt/forge` at the repository's paths, without
`node_modules`, and the image's Node runs it. The orchestrator trusts the host's API socket and the
reserved channel (only the host reaches it, as `forge-orch`). It does not trust the Pilot, whose
channel takes narrow verbs, nor any text a developer or the human writes: it never reaches a prompt
of the control.

## What crosses its boundary

- To the host: the container API's socket (`/var/lib/forge/api.sock`).
- From the Pilot: the local channel. From the human (through the host): the reserved channel.
- The ticket base: a folder of the host mounted in the control, or an adapter run at each call.
- To Le Studio, when the bridge is on: HTTPS with a token read from a private file.

## Imports

`shared/` only, and only the parts the copy holds (`shared/src/studio-http.ts`,
`shared/src/container-api/`, `shared/src/ticket/`); `node:*`; never a package (`tests/import-rule.test.ts`).

## Critical files

A change to one of these needs a human review, and the report says so.

- `src/orchestrator/channel.ts` — the two sockets: the Pilot's channel, the human's reserved channel.
- `src/human-client.ts` — the client of the reserved channel, run by the host.
- `src/pilot-transcript.ts` — reads the Pilot tool's log; only the projected messages leave.

## Tests

`pnpm run test:unit` here (`tests/*.test.ts`), or at the root for every project.
