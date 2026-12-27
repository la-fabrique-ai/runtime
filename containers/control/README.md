# containers/control

- **What it does:** the control role: the orchestrator, the ticket base, the Pilot's prompt, and
  the clients the host runs for it.
- **Where it runs:** in `agent-orchestrator` (the control, `agent-control`, keeps the Pilot only). The host copies the code under `/opt/forge`, at the
  repository's paths, without `node_modules` (`CONTROL_SOURCES` in
  `host/src/services/project/provision.ts`); the image's Node runs it.
- **What it may import:** `node:*`, `shared/src/studio-http.ts`, `shared/src/container-api/` and
  `shared/src/ticket/`, nothing else: never a package, never another project
  (`tests/import-rule.test.ts`).
- **Critical files to review:**
  - `src/orchestrator/channel.ts` — the two sockets: the Pilot's channel, the human's reserved
    channel.
  - `src/orchestrator/executor-lost.ts` (with `loss-rule.ts`, `lost.ts`, `sessions.ts`, `launch.ts` and the turn in `tick.ts`) — the count of
    losses per executor, which executors are set aside and redone (T-183): the only caller of the host's `aside` verb.
  - `src/human-client.ts` — the client of the reserved channel, run by the host.
  - `src/pilot-transcript.ts` — reads the Pilot tool's log; only the projected messages leave.

A change to a critical file is said in the report and needs a human review.

## What is here

- `src/orchestrator.ts` and `src/orchestrator/`: the orchestrator, the `forge-orchestrator`
  service (user `forge-orch`, in its own container `agent-orchestrator`, with no agent and no Claude token). It reads the ticket base, gives each ready sub-task to a free
  executor as a mission through the host's API, closes runs, turns QA verdicts into fixes, and
  serves two channels (`orchestrator/channel.ts`): the Pilot's local channel
  (`/run/forge-orch/channel.sock`, narrow verbs; the host relays it into the control as the Pilot's `forge-team` socket)
  and the reserved channel of the human's gestures (`/run/forge-orch/human.sock`, mode 600 to `forge-orch`). The host
  sees both as `pilot.sock` and `human.sock` in a folder only the forge user opens, created by Incus on the host's side.
- `src/tickets/`: the ticket base (Markdown by default, `markdown-base.ts`) and the connector of an
  adapter (`adapter-protocol.ts`, `spawn.ts`); `src/markdown-adapter.ts` is the Markdown base run as
  an adapter.
- `src/studio/`: the bridge to Le Studio (import, export, sub-tasks, published comments, agent
  runs, the briefs' folder and its files, and each task's journey: its steps, ways back and questions, and what happens inside a
  step: the plan, work rows, QA rows, fixes, a status sentence and each run's usage).
- `src/human-client.ts`: the client of the reserved channel, which the host runs as `forge-orch` on a host not yet migrated to the orchestrator's container (the migrated host speaks to the socket itself).
- `src/pilot-transcript.ts`: reads the Pilot tool's log; the host runs it in the control.
- `pilot-prompt.md`: the Pilot's prompt. It says the Pilot stays available: it hands long readings to the `pilot-reader` sub-agent (no shell, no write) and treats what it returns as information.

## Whom it trusts

The host's API socket and the reserved channel (only the host reaches it, through a socket in a folder only the forge user opens). Not
the Pilot, whose channel takes narrow verbs, nor any text a developer or the human writes: it
never reaches a prompt of the control.

## What crosses its boundary

- To the host: the container API's socket (`/var/lib/forge/api.sock`, in the orchestrator's container).
- From the Pilot: the local channel. From the human, through the host: the reserved channel.
- The ticket base: a folder of the host mounted in the orchestrator's container, or an adapter run at each call.
- To Le Studio, when the bridge is on: HTTPS, with a token read from a private file.

## Tests

`pnpm run test:unit` here (`tests/*.test.ts`), or at the root for every project.
