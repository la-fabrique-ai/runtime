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

test("the Studio bridge may name the organisation its token belongs to, by slug", () => {
  assert.deepEqual(parse({ ...settings, organisation: "la-fabrique" }).studio, { ...settings, organisation: "la-fabrique" });
  for (const organisation of ["La Fabrique", "la_fabrique", "-la", "", 7, null]) {
    assert.throws(() => parse({ ...settings, organisation }), /project\.tickets\.studio\.organisation/);
  }
});

test("the token's organisation is read from GET /me, absent on a Studio from before organisations", async () => {
  const { studioOrganisation } = await import("../shared/src/ticket/studio-source.ts");
  assert.deepEqual(studioOrganisation({ organisation: { id: "x", slug: "la-fabrique", name: "La Fabrique" } }), { slug: "la-fabrique", name: "La Fabrique" });
  assert.equal(studioOrganisation({ user: { name: "Alice" } }), null);
  assert.equal(studioOrganisation({ organisation: null }), null);
  for (const organisation of ["la-fabrique", { name: "La Fabrique" }, { slug: "../x" }, []]) {
    assert.throws(() => studioOrganisation({ organisation }), /organisation/);
  }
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
