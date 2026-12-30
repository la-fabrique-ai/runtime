// T-239 : `forge ticket <id> merged` dit le travail non livré que la lecture de la pull request a noté, même pour une sous-tâche déjà
// prouvée : il ne se ferme pas sans mot.
import { test } from "node:test";
import assert from "node:assert/strict";
import { leftoverText, mergedText } from "../../../shared/src/ticket/merged.ts";
import { handleChannel, type ChannelDeps } from "../src/orchestrator/channel.ts";
import { FakeHost, finished } from "./orchestrator-tick-helpers.ts";

test("merge-ticket: a sub-task already noted merged still shows the team commits recorded as left over", async () => {
  const { tickets } = await finished("pr-review");
  for (const id of ["T-2.1", "T-2.2"]) await tickets.setSubtaskLinks({ id, branch: `agent/${id}`, pr: `https://github.com/o/web/pull/${id === "T-2.1" ? 1 : 2}` });
  await tickets.addComment({ ticket: "T-2", author: "orchestrator", kind: "note", subtask: null, text: mergedText(["T-2.1", "T-2.2"], new Map(), "pr") });
  await tickets.addComment({ ticket: "T-2", author: "orchestrator", kind: "note", subtask: "T-2.1", text: leftoverText("T-2.1", { count: 2, ids: ["aaaaaaaaaaaa", "bbbbbbbbbbbb"] }) });
  const d = { tickets, problems: () => [], log: () => {}, host: new FakeHost(["a"]) } as ChannelDeps;
  const r = (await handleChannel(d, JSON.stringify({ op: "merge-ticket", id: "T-2" }), "human")) as { ok: boolean; undoes: string[] };
  assert.equal(r.ok, true);
  assert.ok(r.undoes.some((u) => u.startsWith("T-2.1: 2 commit(s)") && u.includes("aaaaaaaaaaaa bbbbbbbbbbbb")), r.undoes.join("\n"));
});
