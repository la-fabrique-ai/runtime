// T-209.2: the reads under way, joined. Two identical reads asked together send one request to the host; a gesture, a read asked `fresh`, other
// parameters, another host or another `pilot` send their own; the entry goes when the read arrives; each asker has its own data and its own error.
import assert from "node:assert/strict";
import { test } from "node:test";
import { call } from "../console/engine/rpc.ts";
import { command, forgetEngineState } from "../console/engine/engine.ts";
import { runtime, whole } from "./console-fixture.ts";

const reads = (r: ReturnType<typeof runtime>, verb: string) => r.calls().filter((c) => c.verb === verb);
const ticketRead = (r: ReturnType<typeof runtime>) => r.put("ticket-T-3", whole("dev"));

test("two identical reads at the same time send one request", async (t) => {
  const r = runtime(t); ticketRead(r);
  const [a, b] = await r.together(() => Promise.all([call("forge-dev", "ticket.read", { id: "T-3" }), call("forge-dev", "ticket.read", { id: "T-3" })]));
  assert.equal(reads(r, "ticket.read").length, 1);
  assert.deepEqual(a, b);
});

test("other parameters send their own, equal ones are joined", async (t) => {
  const r = runtime(t);
  await r.together(() => Promise.all([call("forge-dev", "tickets.list", { statuses: ["dev"] } as never), call("forge-dev", "tickets.list", { statuses: ["qa"] } as never), call("forge-dev", "tickets.list", { statuses: ["qa"] } as never)]));
  assert.equal(reads(r, "tickets.list").length, 2);
});

test("other hosts send their own", async (t) => {
  const r = runtime(t, ["forge-a", "forge-b"]);
  r.put("forge-a/ticket-T-3", whole("dev")); r.put("forge-b/ticket-T-3", whole("dev"));
  await r.together(() => Promise.all([call("forge-a", "ticket.read", { id: "T-3" }), call("forge-b", "ticket.read", { id: "T-3" })]));
  assert.deepEqual(reads(r, "ticket.read").map((c) => c.host).sort(), ["forge-a", "forge-b"]);
});

test("`pilot` is part of the key", async (t) => {
  const r = runtime(t);
  await r.together(() => Promise.all([call("forge-dev", "status", {}), call("forge-dev", "status", {}, { pilot: true })]));
  assert.equal(reads(r, "status").length, 2);
});

test("two identical gestures send two requests", async (t) => {
  const r = runtime(t);
  await r.together(() => Promise.all([call("forge-dev", "ticket.pause", { id: "T-3" }), call("forge-dev", "ticket.pause", { id: "T-3" })]));
  assert.equal(reads(r, "ticket.pause").length, 2);
});

test("a read asked fresh starts its own and joins none, whether it comes first or second", async (t) => {
  const r = runtime(t); ticketRead(r);
  await r.together(() => Promise.all([call("forge-dev", "ticket.read", { id: "T-3" }), call("forge-dev", "ticket.read", { id: "T-3" }, { fresh: true }), call("forge-dev", "ticket.read", { id: "T-3" })]));
  assert.equal(reads(r, "ticket.read").length, 2);
  await r.together(() => Promise.all([call("forge-dev", "ticket.read", { id: "T-3" }, { fresh: true }), call("forge-dev", "ticket.read", { id: "T-3" }, { fresh: true })]));
  assert.equal(reads(r, "ticket.read").length, 4);
});

test("the page's re-reading before a gesture (issues.show fresh) reads the ticket on its own, beside a read already under way", async (t) => {
  const r = runtime(t); ticketRead(r);
  await r.together(() => Promise.all([command("issues.show", JSON.stringify({ key: "T-3" })), command("issues.show", JSON.stringify({ key: "T-3", fresh: true })),
    command("issues.show", JSON.stringify({ key: "T-3" }))]));
  assert.equal(reads(r, "ticket.read").length, 2);
});

test("a read that has arrived is not kept: the next one is sent, after an answer and after an error", async (t) => {
  const r = runtime(t); ticketRead(r);
  await r.together(async () => {
    await call("forge-dev", "ticket.read", { id: "T-3" });
    await call("forge-dev", "ticket.read", { id: "T-3" });
    await call("forge-dev", "ticket.read", { id: "T-9" }).catch(() => {});
    await call("forge-dev", "ticket.read", { id: "T-9" }).catch(() => {});
  });
  assert.equal(reads(r, "ticket.read").length, 4);
});

test("an error is given to each asker, its own, with the same message and fields", async (t) => {
  const r = runtime(t);
  const [a, b] = await r.together(() => Promise.all([0, 1].map(() => call("forge-dev", "ticket.read", { id: "T-9" }).then(() => null, (e: Error) => e))));
  assert.equal(reads(r, "ticket.read").length, 1);
  assert.ok(a && b && a !== b);
  assert.equal(a.message, b.message);
  const fields = (e: unknown) => ({ ...(e as object), message: (e as Error).message });
  assert.deepEqual(fields(a), fields(b));
  assert.equal((a as any).protocol, "not-found");
  assert.equal(typeof (a as any).hostMessage, "string");
  assert.equal((a as any).code, (b as any).code);
});

test("each asker has its own copy of the data", async (t) => {
  const r = runtime(t); ticketRead(r);
  const [a, b] = await r.together(() => Promise.all([call("forge-dev", "ticket.read", { id: "T-3" }), call("forge-dev", "ticket.read", { id: "T-3" })]));
  delete (a.data as any).ticket;
  (a.data as any).requests.push("x");
  assert.equal((b.data as any).ticket.id, "T-3");
  assert.deepEqual((b.data as any).requests, []);
});

test("forgetEngineState() empties the table: a read asked after it is sent", async (t) => {
  const r = runtime(t); ticketRead(r);
  await r.together(async () => {
    const first = call("forge-dev", "ticket.read", { id: "T-3" });
    forgetEngineState();
    await Promise.all([first, call("forge-dev", "ticket.read", { id: "T-3" })]);
  });
  assert.equal(reads(r, "ticket.read").length, 2);
});
