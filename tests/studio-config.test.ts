import assert from "node:assert/strict";
import { test } from "node:test";
import { parseConfig } from "../host/src/services/config/config.ts";

const settings = { origin: "https://studio.example", backlog: "PLAN", epic: "PLAN-2", repository: "demo", credential: "~/studio/token" };
const parse = (studio: unknown, extra = {}) => parseConfig("/config.json", { project: {
  repositories: { demo: { repo: "owner/repo" } }, executors: { count: 1 }, tickets: { studio, ...extra },
} }).project!.tickets;

test("the optional Studio bridge names one HTTPS origin, backlog, epic and project repository", () => {
  assert.deepEqual(parse({ ...settings, origin: "https://STUDIO.example/", epic: "plan-2", backlog: "plan" }).studio, settings);
  assert.equal(parse(undefined).studio, undefined);
  assert.throws(() => parse(settings, { adapter: { command: "/bin/adapter" } }), /studio.*adapter|adapter.*studio/);
});

test("invalid Studio settings never echo the submitted value", () => {
  const privateValue = "PRIVATE-VALUE";
  for (const raw of [privateValue, { ...settings, credential: privateValue }, { ...settings, token: privateValue },
    ...["http://studio.example", "https://u:PRIVATE-VALUE@host", "https://host/a", "https://host/?PRIVATE-VALUE", "https://host/#x"].map(origin => ({ ...settings, origin })),
    { ...settings, epic: "OTHER-2" }, { ...settings, backlog: "../PLAN" }, { ...settings, repository: "missing" }]) {
    assert.throws(() => parse(raw), (e: Error) => /project\.tickets\.studio/.test(e.message) && !e.message.includes(privateValue));
  }
});

test("the host's Studio diagnostic has its own problem code", async () => {
  const { PROBLEM_CODES } = await import("../containers/control/src/orchestrator/problems.ts");
  assert.ok(PROBLEM_CODES.includes("studio-import"));
});
