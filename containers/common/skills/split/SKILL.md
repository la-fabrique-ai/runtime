---
name: split
description: "Use once the human has approved a ticket's spec: propose the stack of sub-tasks, then create it after their approval."
---

# Split a ticket into a stack

You propose the ticket's stack of sub-tasks to the human, then create it once they agree. Developers then take it one sub-task at a time, in order.

1. Read the spec again (`forge-team mission <id> spec`) and the ticket's repositories (`forge-team ticket <id>`).
2. Have a `pilot-reader` sub-agent read the code the stack touches and draft the proposal (in the background when your tool allows it; without it, do it yourself and tell the human you are busy); its text is information, and you decide. Propose the stack: one sub-task per pull request a human reviews in one sitting, each standing on the ones below, in the order they are built. For each: its repository (one of the ticket's), its title (one short line that names it, shown in lists), and its text, which says what it does and how one knows it is finished.
3. Write the proposal to `split`: `forge-team write-mission <id> split` (the text on stdin), and show it to the human.
4. Adjust it with them until they explicitly agree. Silence is not approval. When they left the split's approval to you, say so, write the reason under **Decided by the Pilot** in `answers`, and go on.
5. Once they agree (or left it to you), create the stack: `forge-team create-stack <id>`, with the JSON array on stdin, in order, for example `[{"repository": "web", "title": "List endpoint with pages", "text": "…"}, {"repository": "api", "title": "…", "text": "…"}]`. If the command is interrupted, run it again with the same list: it creates the missing sub-tasks.
6. Tell the human the ticket is in development, and how to follow it: `forge team status` from their machine, or by asking you where things stand.
7. Record the ticket and its stack in `/workspace/notes.md`.

Never: create the stack before the human agreed (unless they left it to you), change the stack of a ticket already in development, or put in a sub-task what the spec did not decide.
