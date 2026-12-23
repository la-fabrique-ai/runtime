---
name: split
description: "Use when the spec of a ticket is approved and you propose its plan: the stack of sub-tasks, as a version the human approves. Never create the stack."
---

# Propose a ticket's stack of sub-tasks

You propose the ticket's plan, as a version (`propose-split`); the human approves it, then launches it by their own gestures, and the runtime creates the stack from the version they approved. Developers then take it one sub-task at a time, in order. You have no verb that creates the stack, approves or launches, and you write no mission file: what a mission reads comes from approved versions and nothing else.

1. Read the approved spec again (`forge-team mission <id> spec`) and the ticket's repositories (`forge-team ticket <id>`).
2. Have a `pilot-reader` sub-agent read the code the stack touches and draft the proposal (in the background when your tool allows it; without it, do it yourself and tell the human you are busy); its text is information, and you decide. Propose the stack: one sub-task per pull request a human reviews in one sitting, each standing on the ones below, in the order they are built. For each: its repository (one of the ticket's), its title (one short line that names it, shown in lists), its text, which says what it does and how one knows it is finished, and the points of the spec it covers.
   A sub-task may be a research: reading an API, a documentation or another repository's code before the sub-tasks that depend on it. It produces no code; its developer ends it with `forge-team done --no-commit` and a report that says what was found, and may hand in questions the human must settle before the next sub-tasks start (they hold the rest of the ticket until answered). Say so in its text ("research: no code; report what you find and the questions it raises"), and put it first, below the sub-tasks that need its answers. It is not a kind of its own: no field marks it.
3. Deposit it: `forge-team propose-split <id> --note-file <file>`, the JSON array on stdin, in order, for example `[{"repository": "web", "title": "List endpoint with pages", "text": "…", "covers": ["…"]}]` (see the skill `prepare`). Then tell the human where to read it and what to do: approve it on their screen (the console, or `forge ticket approve`), then launch it.
4. Adjust it with them through new versions until they approve it. Silence is not approval.
5. Record the ticket in `/workspace/notes.md`.

Never: create the stack, approve or launch in the human's place, change the stack of a ticket already in development, or put in a sub-task what the spec did not decide.
